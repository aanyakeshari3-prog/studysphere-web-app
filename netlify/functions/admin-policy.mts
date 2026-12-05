import { getUser } from '@netlify/identity'
import { z } from 'zod'
import { governanceSchema, resourceSchema } from '../../src/lib/resource-policy'
import {
  errorResponse,
  HttpError,
  pageNumber,
  pool,
  rateLimit,
  requireActive,
  requirePermission,
  sameOrigin,
} from '../lib/admin-core'
import { governanceKey, readGovernance, savePolicy } from '../lib/governance'
import {
  audit,
  listResult,
  listSize,
  reply,
  requestBody,
  transaction,
} from '../lib/phase-three'
import { platformRestriction, platformStatus } from '../lib/platform-operations'
import {
  lockResources,
  readResources,
  resourceKey,
  resourceUsage,
} from '../lib/resource-controls'

const version = z.union([z.iso.datetime(), z.literal('invalid'), z.null()])
const changes = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('limits'),
    value: resourceSchema,
    version,
    confirmation: z.literal('CONFIRM'),
  }),
  z.strictObject({
    action: z.literal('retention'),
    value: governanceSchema,
    version,
    confirmation: z.literal('CONFIRM'),
  }),
  z.strictObject({
    action: z.literal('review'),
    id: z.uuid(),
    decision: z.enum(['approved', 'rejected']),
    confirmation: z.literal('CONFIRM'),
  }),
])

export default async (req: Request) => {
  let attempted:
    { actor: string; action: string; target: string | null } | undefined
  try {
    const identity = await getUser()
    if (!identity) throw new HttpError(401, 'Please sign in.')
    const actor = await requireActive(identity)
    if (actor.role === 'student')
      throw new HttpError(403, 'Administrator access required.')
    if (actor.role !== 'owner') {
      const restriction = platformRestriction(await platformStatus(actor))
      if (restriction) return restriction
    }
    await rateLimit(actor.id, req.method !== 'GET')
    if (req.method === 'GET') {
      const params = new URL(req.url).searchParams
      const view = params.get('view') || 'limits'
      if (view === 'limits') {
        requirePermission(actor, 'usageReports')
        const id = params.get('user')?.trim() || undefined
        if (id) requirePermission(actor, 'limits')
        if (id && !/^[\w-]{1,150}$/.test(id))
          throw new HttpError(400, 'Enter a valid account ID.')
        return reply(await resourceUsage(id, actor.role === 'owner'))
      }
      if (view === 'governance') {
        requirePermission(actor, 'governance')
        const page = pageNumber(params)
        const status = z
          .enum([
            'all',
            'pending',
            'approved',
            'rejected',
            'completed',
            'cancelled',
          ])
          .safeParse(params.get('status') || 'all')
        if (!status.success) throw new HttpError(400, 'Invalid request status.')
        const [policy, requests] = await Promise.all([
          readGovernance(pool(), true),
          pool().query(
            `SELECT id,user_id,kind,status,created_at,updated_at FROM privacy_requests
            WHERE ($1='all' OR status=$1) ORDER BY created_at DESC,id LIMIT $2 OFFSET $3`,
            [status.data, listSize + 1, (page - 1) * listSize],
          ),
        ])
        return reply({ ...policy, ...listResult(requests.rows) })
      }
      throw new HttpError(404, 'Unknown administration section.')
    }
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    attempted = {
      actor: actor.id,
      action: 'request.policy.update',
      target: null,
    }
    sameOrigin(req)
    const parsed = changes.safeParse(await requestBody(req))
    if (!parsed.success)
      throw new HttpError(400, 'Check the settings and confirmation.')
    const change = parsed.data
    attempted.target = change.action === 'review' ? change.id : change.action
    if (change.action === 'limits') requirePermission(actor, 'limits')
    else requirePermission(actor, 'governance')
    await transaction(async (db) => {
      if (change.action === 'review') {
        await db.query(
          "SELECT pg_advisory_xact_lock(hashtext('studysphere-admin-mutations'))",
        )
        const result = await db.query(
          `UPDATE privacy_requests r SET status=$2,updated_at=now()
          FROM admin_accounts u WHERE r.id=$1 AND r.user_id=u.id AND u.status='active'
          AND (r.status='pending' OR (r.status='approved' AND $2='rejected')) RETURNING r.kind`,
          [change.id, change.decision],
        )
        if (!result.rows.length)
          throw new HttpError(
            409,
            'This request is no longer eligible for review.',
          )
        await audit(
          db,
          actor.id,
          `privacy.${result.rows[0].kind}.${change.decision}`,
          change.id,
        )
      } else if (change.action === 'retention') {
        await db.query(
          "SELECT pg_advisory_xact_lock(hashtext('studysphere-retention-policy'))",
        )
        if ((await readGovernance(db, true)).updatedAt !== change.version)
          throw new HttpError(
            409,
            'Settings changed. Refresh and review the latest policy.',
          )
        await savePolicy(db, governanceKey, change.value)
        await audit(
          db,
          actor.id,
          'governance.policy.updated',
          'retention-and-privacy',
          {
            activityDays: String(change.value.activityDays),
            auditDays: String(change.value.auditDays),
          },
        )
      } else {
        await lockResources(db)
        if ((await readResources(db, true)).updatedAt !== change.version)
          throw new HttpError(
            409,
            'Settings changed. Refresh and review the latest limits.',
          )
        await savePolicy(db, resourceKey, change.value)
        await audit(
          db,
          actor.id,
          'resources.limits.updated',
          'workspace-resources',
          { period: change.value.aiPeriod },
        )
      }
    })
    return reply({ ok: true })
  } catch (error) {
    if (attempted)
      await pool()
        .query(
          "INSERT INTO admin_audit(id,admin_id,action,target_id,result,metadata) VALUES($1,$2,$3,$4,'failure',$5)",
          [
            crypto.randomUUID(),
            attempted.actor,
            attempted.action,
            attempted.target,
            JSON.stringify({
              httpStatus: error instanceof HttpError ? error.status : 503,
            }),
          ],
        )
        .catch(() => {})
    return errorResponse(error)
  }
}
export const config = { path: '/api/admin-policy' }
