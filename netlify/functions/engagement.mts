import { z } from 'zod'
import { getUser } from '@netlify/identity'
import {
  errorResponse,
  HttpError,
  rateLimit,
  requireActive,
  sameOrigin,
} from '../lib/admin-core'
import { protectedHandler } from '../lib/protected-handler'
import {
  addSupport,
  banners,
  recordBanner,
  submitSupport,
} from '../lib/engagement'
import { reply, requestBody } from '../lib/phase-three'
import { platformRestriction, platformStatus } from '../lib/platform-operations'

const mutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('support'), data: submitSupport }),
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
    await rateLimit(actor.id)
    return reply({ rows: await banners(actor) })
  } catch (error) {
    return errorResponse(error)
  }
}

export const config = { path: '/api/engagement' }
