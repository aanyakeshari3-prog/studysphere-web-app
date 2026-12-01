import { z } from 'zod'
import {
  reportGroups,
  reportMetrics,
  reportNotes,
  type Metric,
  type Report,
  type ReportRow,
} from '../../src/lib/phase-three'
import { dateRange, HttpError, pool } from './admin-core'
import { csvCell, settings } from './monitoring'

const day = 86400000
const groupSchema = z.enum(reportGroups)
type Group = z.infer<typeof groupSchema>
type Bucket = Pick<ReportRow, 'series' | 'start' | 'end' | 'summary'>

export function reportBuckets(start: string, end: string, group: Group) {
  const lower = Date.parse(start),
    upper = Date.parse(end)
  const buckets: Bucket[] = []
  for (const [series, from, until] of [
    ['current', lower, upper],
    ['previous', lower - (upper - lower), lower],
  ] as const) {
    buckets.push({
      series,
      start: new Date(from).toISOString(),
      end: new Date(until).toISOString(),
      summary: true,
    })
    for (let cursor = from; cursor < until;) {
      const date = new Date(cursor)
      const boundary =
        group === 'day'
          ? cursor + day
          : group === 'week'
            ? cursor + (7 - ((date.getUTCDay() + 6) % 7)) * day
            : date.setUTCMonth(date.getUTCMonth() + 1, 1)
      const next = Math.min(boundary, until)
      buckets.push({
        series,
        start: new Date(cursor).toISOString(),
        end: new Date(next).toISOString(),
        summary: false,
      })
      cursor = next
    }
  }
  return buckets
}

export function reportSelection(params: URLSearchParams) {
  const group = groupSchema.safeParse(params.get('group') ?? 'day')
  if (!group.success)
    throw new HttpError(400, 'Choose daily, weekly or monthly grouping.')
  const range = dateRange(params)
  if (Date.parse(range.end) > Math.floor(Date.now() / day) * day + day)
    throw new HttpError(400, 'Choose an end date no later than today (UTC).')
  return { ...range, group: group.data }
}

export async function generateReport(
  selection: ReturnType<typeof reportSelection>,
): Promise<Report> {
  const { start, end, group } = selection
  const config = await settings()
  const retainedSince = new Date(Date.now() - 90 * day).toISOString()
  const { rows } = await pool().query(
    `WITH buckets AS (
    SELECT * FROM jsonb_to_recordset($1::jsonb) AS b(series text,start timestamptz,"end" timestamptz,summary boolean)
  ), prices AS (
    SELECT * FROM jsonb_to_recordset($2::jsonb) AS p(provider text,model text,input numeric,output numeric,cached numeric)
  ) SELECT b.series,b.start,b."end",b.summary,
    registrations.count AS registrations,
    CASE WHEN b."end">$3 THEN activity.active END AS active,
    CASE WHEN b."end">$3 THEN activity.returning END AS returning,
    CASE WHEN b."end">$3 THEN features.counts END AS features,
    CASE WHEN b."end">$3 THEN monitored.ai_requests END AS ai_requests,
    monitored.ai_tokens,monitored.estimated_usd,
    CASE WHEN b."end">$3 THEN monitored.priced_requests END AS priced_requests,
    inventory.bytes AS storage_bytes,
    CASE WHEN b."end">$3 THEN monitored.api_errors END AS api_errors,
    CASE WHEN b."end">$3 THEN monitored.errors END AS errors, monitored.api_p95_ms
  FROM buckets b
  CROSS JOIN LATERAL (SELECT count(*)::int FROM admin_accounts a
    WHERE a.registered_at>=b.start AND a.registered_at<b."end" AND a.status<>'deleted') registrations
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS active, count(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM activity_events older WHERE older.user_id=u.user_id AND older.status='success'
      AND older.feature<>'account' AND older.type<>'password.reset.requested'
      AND older.created_at>=greatest(b.start-interval '30 days',$3) AND older.created_at<b.start
    ))::int AS returning FROM (
      SELECT DISTINCT e.user_id FROM activity_events e WHERE e.created_at>=greatest(b.start,$3) AND e.created_at<b."end"
        AND e.user_id IS NOT NULL AND e.status='success' AND e.feature<>'account' AND e.type<>'password.reset.requested'
    ) u
  ) activity
  CROSS JOIN LATERAL (
    SELECT coalesce(jsonb_object_agg(feature,actions),'{}'::jsonb) AS counts FROM (
      SELECT feature,count(*)::int AS actions FROM activity_events e
      WHERE e.created_at>=greatest(b.start,$3) AND e.created_at<b."end" AND e.status='success'
        AND e.feature IN ('notes','documents','ai','flashcards','tasks','search','study-tools','settings') GROUP BY feature
    ) f
  ) features
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE e.category='ai')::int AS ai_requests,
      sum(e.input_tokens::bigint+e.output_tokens) FILTER (WHERE e.category='ai')::float8 AS ai_tokens,
      sum((greatest(0,e.input_tokens-coalesce(e.cached_tokens,0))*p.input+least(e.input_tokens,coalesce(e.cached_tokens,0))*p.cached
        +e.output_tokens*p.output)/1000000) FILTER (WHERE e.category='ai' AND e.input_tokens IS NOT NULL AND e.output_tokens IS NOT NULL)::float8 AS estimated_usd,
      count(*) FILTER (WHERE e.category='ai' AND p.model IS NOT NULL AND e.input_tokens IS NOT NULL AND e.output_tokens IS NOT NULL)::int AS priced_requests,
      count(*) FILTER (WHERE e.category='api' AND e.http_status>=500)::int AS api_errors,
      count(*) FILTER (WHERE e.status='failure')::int AS errors,
      round(percentile_cont(0.95) WITHIN GROUP (ORDER BY e.duration_ms) FILTER (WHERE e.category='api' AND e.status='success'))::int AS api_p95_ms
    FROM monitor_events e LEFT JOIN prices p ON e.category='ai' AND p.provider=e.provider AND p.model=e.model
    WHERE e.created_at>=greatest(b.start,$3) AND e.created_at<b."end"
  ) monitored
  LEFT JOIN LATERAL (SELECT e.bytes::float8 AS bytes FROM monitor_events e
    WHERE e.category='health' AND e.feature='storage-inventory' AND e.status='success' AND e.bytes IS NOT NULL
     AND e.created_at>=greatest(b.start,$3) AND e.created_at<b."end" ORDER BY e.created_at DESC,e.id DESC LIMIT 1) inventory ON TRUE
  ORDER BY b.series,b.summary DESC,b.start`,
    [
      JSON.stringify(reportBuckets(start, end, group)),
      JSON.stringify(config.pricing),
      retainedSince,
    ],
  )
  return { rows: rows as ReportRow[], retainedSince, group }
}

export function reportCsv(report: Report) {
  const metrics = Object.keys(reportMetrics) as Metric[]
  const features = [
    ...new Set(report.rows.flatMap((row) => Object.keys(row.features ?? {}))),
  ].sort()
  return (
    [
      [
        'Period',
        'Row type',
        'Start (UTC)',
        'End exclusive (UTC)',
        ...Object.values(reportMetrics),
        ...features.map((feature) => `Feature: ${feature}`),
      ],
      ...report.rows.map((row) => [
        row.series,
        row.summary ? 'Summary' : report.group,
        new Date(row.start).toISOString(),
        new Date(row.end).toISOString(),
        ...metrics.map((metric) => row[metric]),
        ...features.map((feature) =>
          row.features === null ? null : (row.features[feature] ?? 0),
        ),
      ]),
      [],
      ['Telemetry retention cutoff (UTC)', report.retainedSince],
      ...reportNotes.map((note) => [note]),
    ]
      .map((row) => row.map(csvCell).join(','))
      .join('\r\n') + '\r\n'
  )
}
