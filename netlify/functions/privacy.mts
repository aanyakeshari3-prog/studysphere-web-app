import { z } from 'zod'
import { applyWorkspaceProjection } from '../../src/lib/platform-operations'
import { HttpError, pageNumber, rateLimit, sameOrigin } from '../lib/admin-core'
import { readGovernance } from '../lib/governance'
import {
  audit,
  listResult,
  listSize,
  reply,
  requestBody,
  transaction,
} from '../lib/phase-three'
import { protectedHandler } from '../lib/protected-handler'

const intake = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('export') }),
  z.strictObject({
    action: z.literal('deletion'),
    confirmation: z.literal('REQUEST DELETION'),
  }),
  z.strictObject({ action: z.enum(['cancel', 'download']), id: z.uuid() }),
])

export default protectedHandler(async (req, actor, platform, client) => {
  await rateLimit(`privacy:${actor.id}`, req.method !== 'GET')
  if (req.method === 'GET') {
    const page = pageNumber(new URL(req.url).searchParams)
    return transaction(async (db) => {
      const { value } = await readGovernance(db)
      const { rows } = await db.query(
        `SELECT id,kind,status,created_at,updated_at FROM privacy_requests
        WHERE user_id=$1 ORDER BY created_at DESC,id LIMIT $2 OFFSET $3`,
        [actor.id, listSize + 1, (page - 1) * listSize],
      )
      return reply({
        privacyVersion: value.privacyVersion,
        ...listResult(rows),
      })
    }, client)
  }
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
  sameOrigin(req)
  const parsed = intake.safeParse(await requestBody(req))
  if (!parsed.success)
    throw new HttpError(400, 'Check the privacy request and confirmation.')
  const input = parsed.data
  return transaction(async (db) => {
    const account = await db.query(
      'SELECT status FROM admin_accounts WHERE id=$1 FOR SHARE',
      [actor.id],
    )
    if (account.rows[0]?.status !== 'active')
      throw new HttpError(403, 'This account is unavailable.')
    if (input.action === 'export' || input.action === 'deletion') {
      if (input.action === 'deletion' && actor.role === 'owner')
        throw new HttpError(
          403,
          'The designated Owner account cannot request deletion.',
        )
      const id = crypto.randomUUID()
      const inserted = await db.query(
        'INSERT INTO privacy_requests(id,user_id,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',
        [id, actor.id, input.action],
      )
      if (!inserted.rows.length)
        throw new HttpError(
          409,
          'You already have an open request of this type.',
        )
      await audit(db, actor.id, `privacy.${input.action}.requested`, id)
      return reply({ id }, 201)
    }
    if (input.action === 'cancel') {
      const cancelled = await db.query(
        "UPDATE privacy_requests SET status='cancelled',updated_at=now() WHERE id=$1 AND user_id=$2 AND status IN ('pending','approved') RETURNING kind",
        [input.id, actor.id],
      )
      if (!cancelled.rows.length)
        throw new HttpError(409, 'This request cannot be cancelled.')
      await audit(
        db,
        actor.id,
        `privacy.${cancelled.rows[0].kind}.cancelled`,
        input.id,
      )
      return reply({ ok: true })
    }
    if (input.action !== 'download')
      throw new HttpError(400, 'Invalid privacy request.')
    const approved = await db.query(
      "UPDATE privacy_requests SET status='completed',updated_at=now() WHERE id=$1 AND user_id=$2 AND kind='export' AND status IN ('approved','completed') RETURNING id",
      [input.id, actor.id],
    )
    if (!approved.rows.length)
      throw new HttpError(404, 'Approved export not found.')
    const [profile, workspace, documents] = await Promise.all([
      db.query(
        'SELECT id,name,email,registered_at,verified_at FROM admin_accounts WHERE id=$1',
        [actor.id],
      ),
      db.query('SELECT data FROM workspaces WHERE user_id=$1', [actor.id]),
      platform.features.documents
        ? db.query(
            'SELECT id,name,type,size,created_at,notebook_id FROM documents WHERE user_id=$1',
            [actor.id],
          )
        : { rows: [] },
    ])
    await audit(db, actor.id, 'privacy.export.generated', input.id)
    return reply({
      exportedAt: new Date().toISOString(),
      account: profile.rows[0],
      workspace: workspace.rows[0]
        ? applyWorkspaceProjection(
            workspace.rows[0].data,
            platform.workspaceProjection,
          )
        : null,
      documents: documents.rows,
      workspaceProjection: platform.workspaceProjection,
    })
  }, client)
})
export const config = { path: '/api/privacy' }
