import { getUser } from '@netlify/identity'
import { errorResponse, HttpError, requireActive } from '../lib/admin-core'
import { reply } from '../lib/phase-three'
import { platformStatus } from '../lib/platform-operations'

export default async (req: Request) => {
  try {
    if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
    const identity = await getUser()
    if (!identity) throw new HttpError(401, 'Please sign in.')
    return reply(await platformStatus(await requireActive(identity)))
  } catch (error) {
    return errorResponse(error)
  }
}

export const config = { path: '/api/platform-status' }
