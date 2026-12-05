import { z } from 'zod'
import { getUser } from '@netlify/identity'
import {
  errorResponse,
  HttpError,
  pageNumber,
  rateLimit,
  requireActive,
  sameOrigin,
} from '../lib/admin-core'
import { protectedHandler } from '../lib/protected-handler'
import { checkWorkspaceRate } from '../lib/resource-controls'
import {
  addSupport,
  addSupportReply,
  banners,
  markSupportRead,
  recordBanner,
  studentSupportList,
  submitSupport,
  supportRead,
  supportReply,
  supportThread,
} from '../lib/engagement'
import { reply, requestBody } from '../lib/phase-three'
import { platformRestriction, platformStatus } from '../lib/platform-operations'

const mutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('support'), data: submitSupport }),
  z.object({ action: z.literal('support-reply'), data: supportReply }),
  z.object({ action: z.literal('support-read'), data: supportRead }),
  z.object({ action: z.enum(['seen', 'dismiss']), id: z.uuid() }),
])

const write = protectedHandler(async (req, actor) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
  sameOrigin(req)
  await rateLimit(actor.id, true)
  const body = mutation.safeParse(await requestBody(req))
  if (!body.success)
    throw new HttpError(400, 'Check your request and try again.')
  const data = body.data
  if (data.action === 'support') {
    await addSupport(actor.id, data.data)
    return reply({ ok: true }, 201)
  }
  const viewer = { id: actor.id, side: 'student' } as const
  if (data.action === 'support-reply') {
    await addSupportReply(viewer, data.data)
    return reply({ ok: true }, 201)
  }
  if (data.action === 'support-read') {
    await markSupportRead(viewer, data.data)
    return reply({ ok: true })
  }
  await recordBanner(actor, data.id, data.action === 'dismiss')
  return reply({ ok: true })
})

export default async (req: Request) => {
  if (req.method !== 'GET') return write(req)
  try {
    const identity = await getUser()
    if (!identity) throw new HttpError(401, 'Please sign in.')
    const actor = await requireActive(identity)
    const restriction = platformRestriction(await platformStatus(actor))
    if (restriction) return restriction
    await checkWorkspaceRate(actor.id)
    await rateLimit(actor.id)
    const p = new URL(req.url).searchParams
    if (p.get('view') === 'support')
      return reply(await studentSupportList(actor.id, pageNumber(p)))
    if (p.get('view') === 'support-thread')
      return reply(await supportThread({ id: actor.id, side: 'student' }, p))
    return reply({ rows: await banners(actor) })
  } catch (error) {
    return errorResponse(error)
  }
}

export const config = { path: '/api/engagement' }
