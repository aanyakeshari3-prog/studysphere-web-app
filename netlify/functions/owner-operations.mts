import { getUser } from '@netlify/identity'
import { z } from 'zod'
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
import {
  generateReport,
  reportCsv,
  reportSelection,
} from '../lib/admin-reports'
import { reportPdf } from '../lib/report-pdf'
import {
  addSupportReply,
  announcementArchive,
  announcementEdit,
  announcementList,
  archiveAnnouncement,
  markSupportRead,
  saveAnnouncement,
  supportList,
  supportRead,
  supportReply,
  supportThread,
  supportUpdate,
  updateSupport,
} from '../lib/engagement'
import { observe } from '../lib/monitoring'
import { platformRestriction, platformStatus } from '../lib/platform-operations'
import type { Client } from '../lib/phase-three'
import {
  alertAction,
  alertList,
  changeAlert,
  evaluateOwnerAlerts,
  ruleChange,
  unreadAlerts,
  updateRule,
} from '../lib/owner-alerts'
import { audit, privateHeaders, reply, requestBody } from '../lib/phase-three'
import {
  changePlatform,
  controlCenter,
  isPlatformChange,
} from '../lib/platform-operations'

const actions = z.discriminatedUnion('action', [
  z.object({ action: z.literal('rule'), data: ruleChange }),
  z.object({
    action: z.literal('alert'),
    id: z.uuid(),
    change: alertAction,
  }),
  z.object({ action: z.literal('evaluate') }),
  z.object({ action: z.literal('support'), data: supportUpdate }),
  z.object({ action: z.literal('support-reply'), data: supportReply }),
  z.object({ action: z.literal('support-read'), data: supportRead }),
  z.object({
    action: z.literal('save-announcement'),
    data: announcementEdit,
  }),
  z.object({
    action: z.literal('archive-announcement'),
    data: announcementArchive,
  }),
  z.object({ action: z.enum(['report', 'csv', 'pdf', 'print']) }),
])

const alertStatuses = z.enum(['all', 'open', 'unread', 'resolved', 'dismissed'])
const announcementStatuses = z.enum([
  'all',
  'draft',
  'scheduled',
  'published',
  'expired',
  'archived',
])

function requireOperation(role: string, operation: unknown) {
  if (role === 'owner') return
  if (
    ['support', 'support-thread', 'support-reply', 'support-read'].includes(
      String(operation),
    )
  )
    requirePermission({ role }, 'feedback')
  else if (
    ['announcements', 'save-announcement', 'archive-announcement'].includes(
      String(operation),
    )
  )
    requirePermission({ role }, 'announcements')
  else throw new HttpError(403, 'Owner access required.')
}

async function handler(req: Request) {
  let lock: Client | undefined
  try {
    const identity = await getUser()
    if (!identity) throw new HttpError(401, 'Please sign in.')
    let actor = await requireActive(identity)
    if (!['owner', 'admin', 'support'].includes(actor.role))
      throw new HttpError(403, 'Administrator access required.')
    const viewer = { id: actor.id, side: 'owner' } as const
    const p = new URL(req.url).searchParams
    if (req.method === 'GET') {
      requireOperation(actor.role, p.get('view'))
      if (actor.role !== 'owner') {
        const restriction = platformRestriction(await platformStatus(actor))
        if (restriction) return restriction
      }
      await rateLimit(actor.id)
      const page = pageNumber(p)
      const status = p.get('status') ?? 'all'
      switch (p.get('view')) {
        case 'control-center':
          return reply(await controlCenter())
        case 'alerts-unread':
          return reply({ unread: await unreadAlerts() })
        case 'alerts': {
          const filter = alertStatuses.safeParse(status)
          if (!filter.success) throw new HttpError(400, 'Invalid alert status.')
          return reply(await alertList(page, filter.data))
        }
        case 'support':
          return reply(await supportList(p, page))
        case 'support-thread':
          return reply(await supportThread(viewer, p))
        case 'announcements': {
          const filter = announcementStatuses.safeParse(status)
          if (!filter.success)
            throw new HttpError(400, 'Invalid announcement status.')
          return reply(await announcementList(page, filter.data))
        }
        default:
          throw new HttpError(400, 'Unknown Owner section.')
      }
    }
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    sameOrigin(req)
    await rateLimit(actor.id, true)
    const input = await requestBody(req)
    requireOperation(
      actor.role,
      typeof input === 'object' && input && 'action' in input
        ? input.action
        : undefined,
    )
    if (isPlatformChange(input)) {
      if (actor.role !== 'owner')
        throw new HttpError(403, 'Owner access required.')
      await changePlatform(actor.id, input)
      return reply({ ok: true })
    }
    const parsed = actions.safeParse(input)
    if (!parsed.success)
      throw new HttpError(400, 'Check the required fields and allowed values.')
    const action = parsed.data
    if (actor.role !== 'owner') {
      lock = await pool().connect()
      await lock.query(
        "SELECT pg_advisory_lock(hashtext('studysphere-admin-mutations'))",
      )
      actor = await requireActive(identity)
      requireOperation(actor.role, action.action)
      const restriction = platformRestriction(await platformStatus(actor, lock))
      if (restriction) return restriction
    }
    switch (action.action) {
      case 'rule':
        await updateRule(actor.id, action.data)
        break
      case 'alert':
        await changeAlert(actor.id, action.id, action.change)
        break
      case 'evaluate':
        return reply({ evaluated: await evaluateOwnerAlerts(actor.id) })
      case 'support':
        await updateSupport(actor.id, action.data)
        break
      case 'support-reply':
        await addSupportReply(viewer, action.data)
        return reply({ ok: true }, 201)
      case 'support-read':
        await markSupportRead(viewer, action.data)
        break
      case 'save-announcement':
        return reply({ id: await saveAnnouncement(actor.id, action.data) })
      case 'archive-announcement':
        await archiveAnnouncement(actor.id, action.data)
        break
      case 'report':
      case 'csv':
      case 'pdf':
      case 'print': {
        const selection = reportSelection(p)
        const result =
          action.action !== 'print' ? await generateReport(selection) : null
        await audit(
          pool(),
          actor.id,
          action.action === 'report'
            ? 'report.generate'
            : `report.${action.action}`,
          null,
          selection,
        )
        if ((action.action === 'csv' || action.action === 'pdf') && result)
          return new Response(
            action.action === 'pdf' ? reportPdf(result) : reportCsv(result),
            {
              headers: {
                ...privateHeaders,
                'Content-Type':
                  action.action === 'pdf'
                    ? 'application/pdf'
                    : 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="studysphere-report.${action.action}"`,
                'X-Content-Type-Options': 'nosniff',
              },
            },
          )
        return reply(result ?? { ok: true })
      }
    }
    return reply({ ok: true })
  } catch (error) {
    return errorResponse(error)
  } finally {
    if (lock) {
      try {
        await lock.query(
          "SELECT pg_advisory_unlock(hashtext('studysphere-admin-mutations'))",
        )
        lock.release()
      } catch {
        lock.release(true)
      }
    }
  }
}

const measured = observe('owner-operations', handler)
export default (req: Request) =>
  req.method === 'GET' &&
  new URL(req.url).searchParams.get('view') === 'alerts-unread'
    ? handler(req)
    : measured(req)
export const config = { path: '/api/owner-operations' }
