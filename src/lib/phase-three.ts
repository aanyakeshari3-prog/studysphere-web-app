export const alertDefinitions = {
  'ai-usage': ['Daily AI requests', 'Requests recorded since midnight UTC.'],
  'storage-quota': [
    'Document storage',
    'Percent of the planning quota set in Admin settings. No quota means no evaluation.',
  ],
  'error-spike': [
    'API error increase',
    'Percent increase in HTTP 5xx responses over the prior 15 minutes. Requires at least five current errors; a zero baseline with five errors also triggers.',
  ],
  'failed-logins': [
    'Failed sign-ins',
    'Recorded failed sign-ins in the last 15 minutes.',
  ],
  'access-denials': [
    'Access denials',
    'Recorded HTTP 403 responses in the last 15 minutes.',
  ],
  'api-latency': [
    'Slow API requests',
    '95th-percentile successful API latency in milliseconds over 15 minutes, with at least five measured requests.',
  ],
  'health-check': [
    'Failed service checks',
    'Consecutive failed probes for each service. Unknown or unobserved checks do not count as failures.',
  ],
} as const
export type RuleKey = keyof typeof alertDefinitions
export const severities = ['info', 'warning', 'critical'] as const
export const intervals = [15, 30, 60, 120, 240, 1440] as const
export type RuleConfig = {
  enabled: boolean
  severity: (typeof severities)[number]
  threshold: number
  interval: number
  cooldown: number
}
export type AlertRule = RuleConfig & {
  key: RuleKey
  lastEvaluated: string | null
  inherited: boolean
}
export type AlertRow = {
  id: string
  rule_key: RuleKey
  message: string
  severity: string
  feature: string
  occurrences: number
  created_at: string
  last_seen: string
  read_at: string | null
  resolved_at: string | null
  dismissed_at: string | null
}
export const supportCategories = [
  'feedback',
  'bug',
  'account',
  'other',
] as const
export const supportStatuses = [
  'new',
  'in-progress',
  'resolved',
  'closed',
] as const
export const supportPriorities = ['low', 'normal', 'high', 'urgent'] as const
export type SupportSummary = {
  id: string
  title: string
  status: (typeof supportStatuses)[number]
  updated_at: string
  unread: boolean
}
export type SupportRequest = SupportSummary & {
  message: string
  category: (typeof supportCategories)[number]
  priority: (typeof supportPriorities)[number]
  internal_note: string
  revision: number
  created_at: string
}
export type SupportThreadData = {
  request: Pick<SupportRequest, 'id' | 'title' | 'message' | 'created_at'>
  rows: {
    id: number
    sender: 'owner' | 'student'
    message: string
    created_at: string
  }[]
  more: boolean
}
export const audiences = ['all', 'new', 'active', 'groups'] as const
export const audienceGroups = ['student', 'admin', 'owner'] as const
export type Banner = {
  id: string
  title: string
  message: string
  expires_at: string | null
  seen: boolean
}
export type Announcement = Omit<Banner, 'seen'> & {
  audience: (typeof audiences)[number]
  groups: (typeof audienceGroups)[number][]
  status: 'draft' | 'published' | 'archived'
  display_status: 'draft' | 'published' | 'archived' | 'scheduled' | 'expired'
  publish_at: string | null
  updated_at: string
  revision: number
  seen_count: number
  dismissed_count: number
}
export type ListResult<T> = { rows: T[]; more: boolean }

export const reportGroups = ['day', 'week', 'month'] as const
export const reportMetrics = {
  registrations: 'Registrations',
  active: 'Active users',
  returning: 'Returning users',
  ai_requests: 'AI requests',
  ai_tokens: 'Reported AI tokens',
  estimated_usd: 'Estimated AI cost (USD)',
  priced_requests: 'Priced AI requests',
  storage_bytes: 'Stored document bytes',
  api_errors: 'API server errors (5xx)',
  errors: 'Recorded operation failures',
  api_p95_ms: 'Successful API p95 (ms)',
} as const
export type Metric = keyof typeof reportMetrics
export type ReportRow = Record<Metric, number | null> & {
  series: 'current' | 'previous'
  start: string
  end: string
  summary: boolean
  features: Record<string, number> | null
}
export type Report = {
  rows: ReportRow[]
  retainedSince: string
  group: (typeof reportGroups)[number]
}
export const reportNotes = [
  'Dates use UTC; end dates are exclusive. Weeks begin on Monday. The comparison is the immediately preceding period of equal length.',
  'Registrations count indexed Identity accounts; account sync can improve coverage. Active users are unique accounts with recorded successful activity; returning users also had a recorded success in the 30 days before the bucket. Summary user counts are not sums of buckets.',
  'Activity and monitoring have up to 90 days of retention. Figures near the cutoff may be partial. Feature trends count recorded successful actions, not page views.',
  'AI costs are USD estimates from configured rates and recorded tokens, not invoices. Unpriced requests are excluded from cost; missing measurements are blank.',
  'Storage uses the latest recorded private-document inventory snapshot within each bucket, not a reconstruction or account-wide quota. Operation failures count recorded telemetry events, not unique incidents.',
] as const
