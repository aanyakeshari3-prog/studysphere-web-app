import { pool } from '../lib/admin-core'
import { readGovernance } from '../lib/governance'
import { transaction } from '../lib/phase-three'
export default async () => {
  const db = pool()
  await transaction(async (client) => {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('studysphere-retention-policy'))",
    )
    const { value } = await readGovernance(client)
    await client.query(
      `DELETE FROM activity_events WHERE created_at < now()-make_interval(days => $1)
        AND (feature NOT IN ('authentication','account') OR created_at < now()-interval '365 days')`,
      [value.activityDays],
    )
    await client.query(
      `DELETE FROM admin_audit WHERE created_at < now()-make_interval(days => $1)
        AND action NOT LIKE 'privacy.%' AND action NOT LIKE 'platform.%' AND action NOT LIKE 'account.%'
        AND action NOT LIKE 'governance.%' AND action NOT LIKE 'resources.%'
        AND action NOT LIKE 'request.%'`,
      [value.auditDays],
    )
  })
  await db.query(
    "DELETE FROM monitor_events WHERE created_at < now()-interval '90 days'",
  )
  await db.query(
    "DELETE FROM monitor_issues WHERE last_seen < now()-interval '90 days'",
  )
  await db.query(
    "DELETE FROM admin_state WHERE key LIKE 'security-resolution:%' AND (value->>'at')::timestamptz < now()-interval '90 days'",
  )
  await db.query('DELETE FROM admin_rate_limits WHERE expires_at < now()')
  await db.query(
    "DELETE FROM admin_state WHERE key LIKE 'admin-login:%' AND (value->>'at')::timestamptz < now()-interval '90 days'",
  )
  return new Response(null, { status: 204 })
}
export const config = { schedule: '0 3 * * *' }
