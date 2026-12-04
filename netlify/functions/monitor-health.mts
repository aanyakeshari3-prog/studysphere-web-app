import { getSettings } from '@netlify/identity'
import { getStore } from '@netlify/blobs'
import type { Context } from '@netlify/functions'
import { pool } from '../lib/admin-core'
import { environment, measure, evaluateAlerts } from '../lib/monitoring'
import { evaluateOwnerAlerts } from '../lib/owner-alerts'
export default async (_req: Request, context: Context) => {
  let failed = false
  const stage = async (name: string, run: () => Promise<unknown>) => {
    try {
      await run()
    } catch {
      failed = true
      console.error(`Health monitor stage failed: ${name}`)
    }
  }
  const check = async (feature: string, run: () => Promise<unknown>) => {
    const started = performance.now()
    let status = 'success'
    try {
      await run()
    } catch {
      status = 'failure'
      console.warn(`Health probe failed: ${feature}`)
    }
    await stage(`${feature} telemetry`, () =>
      measure(
        {
          category: 'health',
          feature,
          status,
          durationMs: performance.now() - started,
        },
        { strict: true },
      ),
    )
  }
  await Promise.all([
    check('database', async () => {
      await pool().query('SELECT 1')
    }),
    check('authentication', async () => {
      await getSettings()
    }),
    check('storage', async () => {
      await getStore('study-documents').list({ prefix: '__health_probe__' })
    }),
    check('application', async () => {
      const res = await fetch(new URL('/', context.site.url), {
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      })
      if (!res.ok) throw new Error('Probe failed')
      await res.body?.cancel()
    }),
    stage('AI provider telemetry', async () => {
      const { rows } = await pool().query(
        "SELECT status,duration_ms FROM monitor_events WHERE environment=$1 AND category='ai' AND created_at>now()-interval '15 minutes' ORDER BY created_at DESC LIMIT 1",
        [environment()],
      )
      await measure(
        {
          category: 'health',
          feature: 'ai-provider',
          status: rows[0]?.status || 'unknown',
          durationMs: rows[0]?.duration_ms,
        },
        { strict: true },
      )
    }),
    stage('backend functions telemetry', () =>
      measure(
        {
          category: 'health',
          feature: 'backend-functions',
          status: 'success',
        },
        { strict: true },
      ),
    ),
    stage('storage inventory', async () => {
      const inventory = await pool().query(
        'SELECT coalesce(sum(size),0)::float8 AS bytes FROM documents',
      )
      await measure(
        {
          category: 'health',
          feature: 'storage-inventory',
          status: 'success',
          bytes: Number(inventory.rows[0].bytes),
        },
        { strict: true },
      )
    }),
  ])
  await Promise.all([
    stage('operational alert evaluation', evaluateAlerts),
    stage('Owner alert evaluation', () => evaluateOwnerAlerts()),
  ])
  return new Response(null, { status: failed ? 500 : 204 })
}
export const config = { schedule: '*/15 * * * *' }
