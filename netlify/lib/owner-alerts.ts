import { z } from 'zod'
import {
  alertDefinitions,
  intervals,
  severities,
  type AlertRule,
  type RuleConfig,
  type RuleKey,
} from '../../src/lib/phase-three'
import { HttpError, pool } from './admin-core'
import { environment, settings } from './monitoring'
import {
  audit,
  type Client,
  listResult,
  listSize,
  transaction,
} from './phase-three'

const keys = Object.keys(alertDefinitions) as RuleKey[]
const ruleKey = z.enum(keys)
const maxThreshold: Record<RuleKey, number> = {
  'ai-usage': 10_000_000,
  'storage-quota': 100,
  'error-spike': 10000,
  'failed-logins': 1_000_000,
  'access-denials': 1_000_000,
  'api-latency': 600000,
  'health-check': 5,
}
export const ruleChange = z
  .object({
    key: ruleKey,
    config: z
      .object({
        enabled: z.boolean(),
        severity: z.enum(severities),
        threshold: z.number().min(1),
        interval: z
          .number()
          .refine((value) => intervals.some((interval) => interval === value)),
        cooldown: z.number().int().min(15).max(10080),
      })
      .nullable(),
  })
  .refine(
    ({ key, config }) =>
      !config ||
      (config.threshold <= maxThreshold[key] &&
        (key === 'storage-quota' || Number.isInteger(config.threshold))),
    'Threshold is out of range.',
  )
export const alertAction = z.enum(['read', 'unread', 'resolve', 'dismiss'])
const stateKey = () => `phase3:alert-rules:${environment()}`
type RuleState = Partial<
  Record<RuleKey, { config?: RuleConfig; lastEvaluated?: string }>
>

async function rules(db: Client | ReturnType<typeof pool>) {
  const [legacy, saved] = await Promise.all([
    settings(db),
    db.query('SELECT value FROM admin_state WHERE key=$1', [stateKey()]),
  ])
  const state = (saved.rows[0]?.value ?? {}) as RuleState
  const thresholds: Record<RuleKey, number> = {
    'ai-usage': legacy.aiDailyRequests,
    'storage-quota': legacy.storageWarningPercent,
    'error-spike': 100,
    'failed-logins': legacy.failedLogins,
    'access-denials': legacy.authorizationFailures,
    'api-latency': legacy.slowMs,
    'health-check': 1,
  }
  const entries: AlertRule[] = keys.map((key) => ({
    key,
    enabled: true,
    severity: key === 'health-check' ? 'critical' : 'warning',
    threshold: thresholds[key],
    interval: 15,
    cooldown: 60,
    ...state[key]?.config,
    lastEvaluated: state[key]?.lastEvaluated ?? null,
    inherited: !state[key]?.config,
  }))
  return { entries, state, quota: legacy.storageQuotaBytes }
}

async function lock(client: Client) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [stateKey()])
}
async function saveState(client: Client, state: RuleState) {
  await client.query(
    'INSERT INTO admin_state(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    [stateKey(), JSON.stringify(state)],
  )
}

export async function updateRule(
  actor: string,
  { key, config }: z.infer<typeof ruleChange>,
) {
  await transaction(async (client) => {
    await lock(client)
    const { state } = await rules(client)
    state[key] = config ? { config } : {}
    await saveState(client, state)
    if (config && !config.enabled) await markRecovered(client, key)
    await audit(
      client,
      actor,
      config ? 'alert.rule.update' : 'alert.rule.reset',
      key,
    )
  })
}

export async function alertList(page: number, status: string) {
  const [config, result, unread] = await Promise.all([
    rules(pool()),
    pool().query(
      `SELECT id,rule_key,feature,severity,message,occurrences,created_at,last_seen,read_at,resolved_at,dismissed_at
      FROM monitor_issues WHERE environment=$1 AND rule_key IS NOT NULL AND (
        $2='all' OR ($2='open' AND resolved_at IS NULL AND dismissed_at IS NULL) OR
        ($2='unread' AND read_at IS NULL AND dismissed_at IS NULL) OR
        ($2='resolved' AND resolved_at IS NOT NULL) OR ($2='dismissed' AND dismissed_at IS NOT NULL))
      ORDER BY last_seen DESC,id LIMIT $3 OFFSET $4`,
      [environment(), status, listSize + 1, (page - 1) * listSize],
    ),
    unreadAlerts(),
  ])
  return {
    ...listResult(result.rows),
    rules: config.entries,
    quota: config.quota,
    unread,
  }
}

export async function unreadAlerts() {
  const { rows } = await pool().query(
    `SELECT count(*)::int AS count FROM monitor_issues
    WHERE rule_key IS NOT NULL AND environment=$1 AND read_at IS NULL AND dismissed_at IS NULL`,
    [environment()],
  )
  return Number(rows[0].count)
}

export async function changeAlert(
  actor: string,
  id: string,
  action: z.infer<typeof alertAction>,
) {
  const changes = {
    read: 'read_at=coalesce(read_at,now())',
    unread: 'read_at=NULL',
    resolve: 'resolved_at=now(),read_at=coalesce(read_at,now())',
    dismiss: 'dismissed_at=now(),read_at=coalesce(read_at,now())',
  }
  await transaction(async (client) => {
    const result = await client.query(
      `UPDATE monitor_issues SET ${changes[action]}
      WHERE id=$1 AND environment=$2 AND rule_key IS NOT NULL
      ${action === 'resolve' || action === 'dismiss' ? 'AND resolved_at IS NULL AND dismissed_at IS NULL' : ''}
      RETURNING id`,
      [id, environment()],
    )
    if (!result.rows.length)
      throw new HttpError(404, 'Alert is not available for that action.')
    await audit(client, actor, `alert.${action}`, id)
  })
}

export function errorIncrease(current: number, previous: number) {
  if (current < 5) return 0
  return previous === 0
    ? Infinity
    : Math.max(0, (100 * (current - previous)) / previous)
}

async function markRecovered(
  client: Client,
  key: RuleKey,
  feature: string | null = null,
) {
  await client.query(
    `UPDATE monitor_issues SET recovered_at=now(),
      resolved_at=CASE WHEN dismissed_at IS NULL THEN coalesce(resolved_at,now()) ELSE resolved_at END
    WHERE environment=$1 AND rule_key=$2 AND ($3::text IS NULL OR feature=$3) AND recovered_at IS NULL`,
    [environment(), key, feature],
  )
}

async function observeRule(
  client: Client,
  rule: AlertRule,
  feature: string,
  observed: number | null,
  detail: string,
) {
  if (observed === null) return
  if (observed < rule.threshold) return markRecovered(client, rule.key, feature)
  const recent = await client.query(
    `SELECT id, recovered_at IS NULL AS ongoing,
      greatest(last_seen,coalesce(resolved_at,last_seen),coalesce(dismissed_at,last_seen)) > now()-($4::int*interval '1 minute') AS cooling
    FROM monitor_issues WHERE environment=$1 AND rule_key=$2 AND feature=$3 ORDER BY last_seen DESC,id DESC LIMIT 1`,
    [environment(), rule.key, feature, rule.cooldown],
  )
  if (recent.rows[0]?.ongoing) {
    await client.query(
      'UPDATE monitor_issues SET last_seen=now(),occurrences=occurrences+1 WHERE id=$1',
      [recent.rows[0].id],
    )
  } else if (!recent.rows[0]?.cooling) {
    const id = crypto.randomUUID()
    await client.query(
      `INSERT INTO monitor_issues(id,fingerprint,kind,category,feature,severity,message,environment,rule_key)
      VALUES($1,$1,'notification','owner-alert',$2,$3,$4,$5,$6)`,
      [id, feature, rule.severity, detail, environment(), rule.key],
    )
  }
}

export async function evaluateOwnerAlerts(actor?: string) {
  return transaction(async (client) => {
    await lock(client)
    const { entries, state, quota } = await rules(client)
    const now = Date.now()
    const due = entries.filter(
      (rule) =>
        rule.enabled &&
        (!rule.lastEvaluated ||
          now - Date.parse(rule.lastEvaluated) >=
            rule.interval * 60000 - (actor ? 0 : 60000)),
    )
    if (actor) await audit(client, actor, 'alert.evaluate')
    if (!due.length) return 0
    const stats = await client.query(
      `SELECT
      (SELECT count(*) FROM activity_events WHERE type='login.failed' AND created_at>now()-interval '15 minutes')::int AS logins,
      count(*) FILTER (WHERE http_status=403 AND created_at>now()-interval '15 minutes')::int AS denials,
      count(*) FILTER (WHERE http_status>=500 AND created_at>now()-interval '15 minutes')::int AS errors,
      count(*) FILTER (WHERE http_status>=500 AND created_at<=now()-interval '15 minutes')::int AS prior_errors,
      CASE WHEN count(duration_ms) FILTER (WHERE status='success' AND created_at>now()-interval '15 minutes')>=5
        THEN percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) FILTER (WHERE status='success' AND created_at>now()-interval '15 minutes') END AS latency,
      (SELECT count(*)::int FROM monitor_events WHERE environment=$1 AND category='ai'
        AND created_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS ai,
      (SELECT coalesce(sum(size),0)::float8 FROM documents) AS storage
      FROM monitor_events WHERE environment=$1 AND category='api' AND created_at>now()-interval '30 minutes'`,
      [environment()],
    )
    const record = stats.rows[0]
    const probes = due.some(({ key }) => key === 'health-check')
      ? await client.query(
          `SELECT feature, array_agg(status ORDER BY created_at DESC,id DESC) AS checks
      FROM (SELECT feature,status,created_at,id,row_number() OVER(PARTITION BY feature ORDER BY created_at DESC,id DESC) AS ordinal
        FROM monitor_events WHERE environment=$1 AND category='health' AND feature<>'storage-inventory'
          AND created_at>now()-interval '2 hours') AS observed WHERE ordinal<=5 GROUP BY feature
        HAVING max(created_at)>now()-interval '25 minutes'`,
          [environment()],
        )
      : { rows: [] }
    for (const rule of due) {
      const { key, threshold } = rule
      switch (key) {
        case 'ai-usage':
          await observeRule(
            client,
            rule,
            key,
            record.ai,
            `${record.ai} AI requests today (threshold: ${threshold}).`,
          )
          break
        case 'storage-quota': {
          const percent = quota > 0 ? (100 * record.storage) / quota : null
          if (percent === null) await markRecovered(client, key)
          else
            await observeRule(
              client,
              rule,
              key,
              percent,
              `${percent.toFixed(1)}% of the document storage planning quota used (threshold: ${threshold}%).`,
            )
          break
        }
        case 'error-spike':
          await observeRule(
            client,
            rule,
            key,
            errorIncrease(record.errors, record.prior_errors),
            `${record.errors} API server errors in 15 minutes, versus ${record.prior_errors} in the prior 15 minutes (increase threshold: ${threshold}%).`,
          )
          break
        case 'failed-logins':
          await observeRule(
            client,
            rule,
            key,
            record.logins,
            `${record.logins} failed sign-ins in 15 minutes (threshold: ${threshold}). Review before drawing conclusions.`,
          )
          break
        case 'access-denials':
          await observeRule(
            client,
            rule,
            key,
            record.denials,
            `${record.denials} API access denials in 15 minutes (threshold: ${threshold}).`,
          )
          break
        case 'api-latency':
          await observeRule(
            client,
            rule,
            key,
            record.latency,
            `Successful API p95 latency was ${Math.round(record.latency)} ms (threshold: ${threshold} ms).`,
          )
          break
        case 'health-check':
          for (const { feature, checks } of probes.rows as {
            feature: string
            checks: string[]
          }[]) {
            if (!['success', 'failure'].includes(checks[0])) continue
            const firstOther = checks.findIndex((check) => check !== 'failure')
            const failures = firstOther === -1 ? checks.length : firstOther
            await observeRule(
              client,
              rule,
              feature,
              failures,
              `${feature}: ${failures} consecutive recorded failed checks (threshold: ${threshold}).`,
            )
          }
      }
      state[key] = {
        ...state[key],
        lastEvaluated: new Date(now).toISOString(),
      }
    }
    await saveState(client, state)
    return due.length
  })
}
