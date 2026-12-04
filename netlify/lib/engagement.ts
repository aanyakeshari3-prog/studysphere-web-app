import { z } from 'zod'
import {
  audiences,
  audienceGroups,
  supportCategories,
  supportPriorities,
  supportStatuses,
} from '../../src/lib/phase-three'
import { HttpError, pool } from './admin-core'
import { audit, listResult, listSize, transaction } from './phase-three'

const id = z.uuid()
const revision = z.number().int().min(0)
const title = z.string().trim().min(3).max(140)
const message = z.string().trim().min(3).max(4000)
export const submitSupport = z.object({
  title,
  message,
  category: z.enum(supportCategories),
})
export const supportReply = z.object({ id, message })
const cursor = z.number().int().min(0).max(2147483647)
export const supportRead = z.object({ id, through: cursor })
type SupportViewer = { id: string; side: 'owner' | 'student' }
export const supportUpdate = z.object({
  id,
  revision,
  category: z.enum(supportCategories),
  priority: z.enum(supportPriorities),
  status: z.enum(supportStatuses),
  internalNote: z.string().trim().max(4000),
})
export const announcementEdit = z
  .object({
    identity: z.object({ id, revision }).optional(),
    title,
    message,
    audience: z.enum(audiences),
    groups: z.array(z.enum(audienceGroups)).max(3),
    status: z.enum(['draft', 'published']),
    publishAt: z.iso.datetime().nullable(),
    expiresAt: z.iso.datetime().nullable(),
  })
  .refine(
    ({ audience, groups }) => audience !== 'groups' || groups.length > 0,
    'Select at least one group.',
  )
export const announcementArchive = z.object({ id, revision })

export async function addSupport(
  user: string,
  data: z.infer<typeof submitSupport>,
) {
  const db = pool()
  const recent = await db.query(
    `SELECT 1 FROM support_requests WHERE user_id=$1
    AND created_at>now()-interval '1 hour' LIMIT 1 OFFSET 4`,
    [user],
  )
  if (recent.rows.length)
    throw new HttpError(
      429,
      'You have submitted five requests in the last hour. Please try again later.',
    )
  await transaction(async (client) => {
    const requestId = crypto.randomUUID()
    await client.query(
      'INSERT INTO support_requests(id,user_id,title,message,category) VALUES($1,$2,$3,$4,$5)',
      [requestId, user, data.title, data.message, data.category],
    )
    await audit(client, user, 'support.submit', requestId)
  })
}

const studentUnread = `EXISTS (SELECT 1 FROM support_messages m
  WHERE m.request_id=r.id AND m.sender='owner' AND m.id>r.student_read_through)`
const ownerUnread = `(r.owner_read_through IS NULL OR EXISTS (SELECT 1 FROM support_messages m
  WHERE m.request_id=r.id AND m.sender='student' AND m.id>r.owner_read_through))`

export async function studentSupportList(user: string, page: number) {
  const { rows } = await pool().query(
    `SELECT id,title,status,updated_at,${studentUnread} AS unread
    FROM support_requests r WHERE user_id=$1
    ORDER BY updated_at DESC,id LIMIT $2 OFFSET $3`,
    [user, listSize + 1, (page - 1) * listSize],
  )
  return listResult(rows)
}

export async function supportThread(viewer: SupportViewer, p: URLSearchParams) {
  const threadId = id.safeParse(p.get('id'))
  const before = cursor.safeParse(Number(p.get('before') ?? 0))
  if (!threadId.success || !before.success)
    throw new HttpError(400, 'Invalid conversation or page.')
  const db = pool()
  const { rows } = await db.query(
    `SELECT id,title,message,created_at FROM support_requests
    WHERE id=$1 AND ($2='owner' OR user_id=$3)`,
    [threadId.data, viewer.side, viewer.id],
  )
  if (!rows.length) throw new HttpError(404, 'Support request not found.')
  const messages = await db.query(
    `SELECT id,sender,message,created_at FROM support_messages
    WHERE request_id=$1 AND ($2::int=0 OR id<$2) ORDER BY id DESC LIMIT $3`,
    [threadId.data, before.data, listSize + 1],
  )
  return { request: rows[0], ...listResult(messages.rows) }
}

export async function addSupportReply(
  viewer: SupportViewer,
  data: z.infer<typeof supportReply>,
) {
  await transaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE support_requests SET updated_at=clock_timestamp()
      WHERE id=$1 AND ($2='owner' OR user_id=$3) RETURNING id`,
      [data.id, viewer.side, viewer.id],
    )
    if (!rows.length) throw new HttpError(404, 'Support request not found.')
    await client.query(
      'INSERT INTO support_messages(request_id,sender,message,created_at) VALUES($1,$2,$3,clock_timestamp())',
      [data.id, viewer.side, data.message],
    )
    await audit(client, viewer.id, 'support.reply', data.id, {
      sender: viewer.side,
    })
  })
}

export async function markSupportRead(
  viewer: SupportViewer,
  data: z.infer<typeof supportRead>,
) {
  const field =
    viewer.side === 'owner' ? 'owner_read_through' : 'student_read_through'
  const { rows } = await pool().query(
    `UPDATE support_requests SET ${field}=greatest(${field},$4::int)
    WHERE id=$1 AND ($2='owner' OR user_id=$3) AND ($4=0 OR EXISTS (
      SELECT 1 FROM support_messages WHERE request_id=$1 AND id=$4
    )) RETURNING id`,
    [data.id, viewer.side, viewer.id, data.through],
  )
  if (!rows.length) throw new HttpError(404, 'Support request not found.')
}

export async function supportList(p: URLSearchParams, page: number) {
  const query = z
    .object({
      q: z.string().trim().max(100),
      status: z.enum(['all', ...supportStatuses]),
      category: z.enum(['all', ...supportCategories]),
      priority: z.enum(['all', ...supportPriorities]),
      sort: z.enum(['updated', 'newest', 'oldest', 'priority']),
    })
    .safeParse({
      q: p.get('q') ?? '',
      status: p.get('status') ?? 'all',
      category: p.get('category') ?? 'all',
      priority: p.get('priority') ?? 'all',
      sort: p.get('sort') ?? 'updated',
    })
  if (!query.success) throw new HttpError(400, 'Check the support filters.')
  const { q, sort, category, priority, status } = query.data
  const order = {
    updated: 'updated_at DESC',
    newest: 'created_at DESC',
    oldest: 'created_at ASC',
    priority: `CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,updated_at DESC`,
  }[sort]
  const result = await pool().query(
    `SELECT id,title,message,category,priority,status,internal_note,revision,created_at,updated_at,${ownerUnread} AS unread
    FROM support_requests r WHERE ($1='all' OR status=$1) AND ($2='all' OR category=$2) AND ($3='all' OR priority=$3)
    AND ($4='' OR strpos(lower(title),lower($4))>0 OR strpos(lower(message),lower($4))>0)
    ORDER BY ${order},id LIMIT $5 OFFSET $6`,
    [status, category, priority, q, listSize + 1, (page - 1) * listSize],
  )
  return listResult(result.rows)
}

export async function updateSupport(
  actor: string,
  data: z.infer<typeof supportUpdate>,
) {
  await transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE support_requests SET status=$3,priority=$4,category=$5,internal_note=$6,
      updated_at=now(),revision=revision+1 WHERE id=$1 AND revision=$2 RETURNING id`,
      [
        data.id,
        data.revision,
        data.status,
        data.priority,
        data.category,
        data.internalNote,
      ],
    )
    if (!rows.length)
      throw new HttpError(
        409,
        'This request changed or was removed. Refresh and try again.',
      )
    await audit(db, actor, 'support.update', data.id, {
      status: data.status,
      priority: data.priority,
      category: data.category,
    })
  })
}

const displayStatus = `CASE WHEN a.status<>'published' THEN a.status
  WHEN a.expires_at<=now() THEN 'expired' WHEN a.publish_at>now() THEN 'scheduled' ELSE 'published' END`

export async function announcementList(page: number, status: string) {
  const { rows } = await pool().query(
    `WITH selected AS (
      SELECT a.*,${displayStatus} AS display_status FROM announcements a
      WHERE $1='all' OR (${displayStatus})=$1 ORDER BY updated_at DESC,id LIMIT $2 OFFSET $3)
    SELECT a.*,receipts.seen_count,receipts.dismissed_count FROM selected a
    CROSS JOIN LATERAL (SELECT count(*)::int AS seen_count,count(dismissed_at)::int AS dismissed_count
      FROM announcement_receipts WHERE announcement_id=a.id) AS receipts ORDER BY a.updated_at DESC,a.id`,
    [status, listSize + 1, (page - 1) * listSize],
  )
  return listResult(rows)
}

export async function saveAnnouncement(
  actor: string,
  data: z.infer<typeof announcementEdit>,
) {
  return transaction(async (db) => {
    const old =
      data.identity &&
      (
        await db.query(
          'SELECT status,publish_at FROM announcements WHERE id=$1 AND revision=$2 FOR UPDATE',
          [data.identity.id, data.identity.revision],
        )
      ).rows[0]
    if (data.identity && (!old || old.status === 'archived'))
      throw new HttpError(
        409,
        'This announcement changed or is archived. Refresh and try again.',
      )
    const publishAt =
      data.publishAt ??
      (data.status === 'published'
        ? ((old?.status === 'published' ? old.publish_at : null) ?? new Date())
        : null)
    const expiration = data.expiresAt && new Date(data.expiresAt)
    if (
      expiration &&
      ((publishAt && +expiration <= +new Date(publishAt)) ||
        (data.status === 'published' && +expiration <= Date.now()))
    )
      throw new HttpError(
        400,
        'Expiration must follow publication and be in the future when publishing.',
      )
    const announcementId = data.identity?.id ?? crypto.randomUUID()
    const values = [
      announcementId,
      data.title,
      data.message,
      data.audience,
      data.audience === 'groups' ? [...new Set(data.groups)] : [],
      data.status,
      publishAt,
      data.expiresAt,
    ]
    if (data.identity)
      await db.query(
        `UPDATE announcements SET title=$2,message=$3,audience=$4,"groups"=$5,status=$6,
      publish_at=$7,expires_at=$8,updated_at=now(),revision=revision+1 WHERE id=$1`,
        values,
      )
    else
      await db.query(
        `INSERT INTO announcements(id,title,message,audience,"groups",status,publish_at,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        values,
      )
    await audit(
      db,
      actor,
      data.status === 'published'
        ? 'announcement.publish'
        : 'announcement.draft',
      announcementId,
      { audience: data.audience, mode: data.identity ? 'edit' : 'create' },
    )
    return announcementId
  })
}

export async function archiveAnnouncement(
  actor: string,
  data: z.infer<typeof announcementArchive>,
) {
  await transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE announcements SET status='archived',revision=revision+1,updated_at=now()
      WHERE id=$1 AND revision=$2 AND status<>'archived' RETURNING id`,
      [data.id, data.revision],
    )
    if (!rows.length)
      throw new HttpError(
        409,
        'This announcement changed or is already archived.',
      )
    await audit(db, actor, 'announcement.archive', data.id)
  })
}

type Actor = { id: string; role: string }
const eligible = `a.status='published' AND a.publish_at<=now() AND (a.expires_at IS NULL OR a.expires_at>now()) AND (
  a.audience='all' OR (a.audience='new' AND account.registered_at>now()-interval '7 days') OR
  (a.audience='active' AND account.last_active>now()-interval '30 days') OR (a.audience='groups' AND $2=ANY(a."groups")))`

export async function banners(actor: Actor) {
  const { rows } = await pool().query(
    `SELECT a.id,a.title,a.message,a.expires_at,r.seen_at IS NOT NULL AS seen
    FROM admin_accounts account CROSS JOIN announcements a
    LEFT JOIN announcement_receipts r ON r.announcement_id=a.id AND r.user_id=$1
    WHERE account.id=$1 AND ${eligible} AND r.dismissed_at IS NULL ORDER BY a.publish_at DESC,a.id LIMIT 5`,
    [actor.id, actor.role],
  )
  return rows
}

export async function recordBanner(actor: Actor, id: string, dismiss: boolean) {
  const { rows } = await pool().query(
    `INSERT INTO announcement_receipts(announcement_id,user_id,dismissed_at)
    SELECT a.id,account.id,CASE WHEN $4::boolean THEN now() ELSE NULL END FROM announcements a CROSS JOIN admin_accounts account
    WHERE a.id=$3 AND account.id=$1 AND ${eligible}
    ON CONFLICT(announcement_id,user_id) DO UPDATE SET dismissed_at=coalesce(announcement_receipts.dismissed_at,excluded.dismissed_at)
    WHERE $4::boolean AND announcement_receipts.dismissed_at IS NULL RETURNING announcement_id`,
    [actor.id, actor.role, id, dismiss],
  )
  return rows.length > 0
}
