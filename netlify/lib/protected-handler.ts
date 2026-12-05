import { measure } from './monitoring'
import { checkWorkspaceRate } from './resource-controls'
import type { Client } from './phase-three'
import { getUser } from '@netlify/identity'
import type {
  PlatformFeature,
  PlatformStatus,
} from '../../src/lib/platform-operations'
import { platformRestriction, platformStatus } from './platform-operations'
import {
  pool,
  requireActive,
  syncAccount,
  errorResponse,
  HttpError,
} from './admin-core'

export function protectedHandler(
  handler: (
    req: Request,
    actor: Awaited<ReturnType<typeof requireActive>>,
    status: PlatformStatus,
    client: Client,
  ) => Promise<Response>,
  feature?: PlatformFeature,
) {
  return async (req: Request) => {
    const started = performance.now()
    const path = new URL(req.url).pathname
    const endpoint = [
      '/api/workspace',
      '/api/documents',
      '/api/study-ai',
      '/api/session-event',
      '/api/engagement',
    ].includes(path)
      ? path.slice(5)
      : 'protected-api'
    const report = async (response: Response, userId?: string) => {
      await measure({
        userId,
        category: 'api',
        feature: endpoint,
        status: response.ok ? 'success' : 'failure',
        httpStatus: response.status,
        durationMs: performance.now() - started,
      })
      return response
    }
    const user = await getUser()
    if (!user)
      return report(errorResponse(new HttpError(401, 'Please sign in.')))
    let client
    try {
      client = await pool().connect()
    } catch (error) {
      return report(errorResponse(error), user.id)
    }
    try {
      // A per-user session lock drains in-flight operations before account deletion.
      await client.query('SELECT pg_advisory_lock(hashtext($1))', [
        `account:${user.id}`,
      ])
      const actor = await requireActive(user)
      const status = await platformStatus(actor, client)
      const restriction = platformRestriction(status, feature)
      if (restriction) return restriction
      await checkWorkspaceRate(actor.id, client)
      await syncAccount(user)
      return report(await handler(req, actor, status, client), user.id)
    } catch (error) {
      return report(errorResponse(error), user.id)
    } finally {
      try {
        await client.query('SELECT pg_advisory_unlock(hashtext($1))', [
          `account:${user.id}`,
        ])
        client.release()
      } catch {
        client.release(true)
      }
    }
  }
}
