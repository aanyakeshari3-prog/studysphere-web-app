import { useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { ShieldCheck } from 'lucide-react'
import { api } from '@/lib/api'
import {
  defaultGovernance,
  defaultResources,
  governanceSchema,
  resourceSchema,
  uploadTypes,
} from '@/lib/resource-policy'
import {
  hasPermission,
  roleLabels,
  rolePermissions,
} from '@/lib/admin-permissions'
import type { AdminUser } from '@/lib/admin-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge, date, num, Panel, Select } from './admin-ui'

export const policySections = [
  { id: 'resources', label: 'Resource Limits', icon: ShieldCheck },
  { id: 'permissions', label: 'Admin Permissions', icon: ShieldCheck },
  { id: 'governance', label: 'Data Governance', icon: ShieldCheck },
] as const
export type PolicySection = (typeof policySections)[number]['id']

export type PrivacyRow = {
  id: string
  user_id?: string
  kind: 'export' | 'deletion'
  status: string
  created_at: string
  updated_at: string
}
type Snapshot<T> = { value: T; updatedAt: string | null }
type Resources = Snapshot<typeof defaultResources> & {
  resetsAt: string | null
  usage: {
    ai: number
    storage: number
    userAi?: number
    userStorage?: number
    userApi?: number | null
  } | null
}
type Governance = Snapshot<typeof defaultGovernance> & {
  rows: PrivacyRow[]
  more: boolean
}

function usePolicy<T>(path: string, refresh: number) {
  const [state, setState] = useState<{
    path: string
    refresh: number
    data?: T
    error?: string
  }>()
  useEffect(() => {
    const abort = new AbortController()
    void api<T>(path, { signal: abort.signal })
      .then((data) => {
        if (!abort.signal.aborted) setState({ path, refresh, data })
      })
      .catch((error: Error) => {
        if (!abort.signal.aborted)
          setState({ path, refresh, error: error.message })
      })
    return () => abort.abort()
  }, [path, refresh])
  return state?.path === path && state.refresh === refresh ? state : undefined
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (value: number) => void
}) {
  return (
    <label className="grid gap-1 text-sm font-medium">
      {label}
      <Input
        type="number"
        min="0"
        step="1"
        value={Number.isNaN(value) ? '' : value}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
    </label>
  )
}

function Feedback({ error, loading }: { error?: string; loading?: boolean }) {
  if (error)
    return (
      <p role="alert" className="rounded-xl border p-4 text-destructive">
        {error}
      </p>
    )
  return loading ? (
    <p role="status" className="p-4 text-muted-foreground">
      Loading…
    </p>
  ) : null
}

function PolicyEditor({
  action,
  updatedAt,
  value,
  valid,
  onSaved,
  children,
}: {
  action: 'limits' | 'retention'
  updatedAt: string | null
  value: unknown
  valid: boolean
  onSaved: () => void
  children: ReactNode
}) {
  const [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  async function save() {
    setBusy(true)
    setError('')
    try {
      await api('/api/admin-policy', {
        method: 'POST',
        body: JSON.stringify({
          action,
          value,
          version: updatedAt,
          confirmation: 'CONFIRM',
        }),
      })
      toast.success('Settings saved')
      onSaved()
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : 'Settings could not be saved.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-4 p-4">
      {updatedAt === 'invalid' ? (
        <Feedback error="Stored settings are invalid. Review and save these replacement settings to recover." />
      ) : (
        <p className="text-sm text-muted-foreground">
          {updatedAt
            ? `Last updated ${date(updatedAt)}`
            : 'Default settings · not yet customized'}
        </p>
      )}
      {children}
      <Feedback error={error} />
      {!valid && (
        <p className="text-sm text-destructive">
          Check the allowed values before saving.
        </p>
      )}
      <Button disabled={!valid || busy} onClick={() => setConfirm(true)}>
        {busy ? 'Saving…' : 'Review changes'}
      </Button>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Apply these settings?"
        description={
          action === 'limits'
            ? 'New requests use these limits. Existing files and workspace records stay intact.'
            : 'The next scheduled cleanup uses this retention policy. Protected records are excluded.'
        }
        confirmLabel="Apply settings"
        onConfirm={() => void save()}
        destructive={false}
      />
    </div>
  )
}

function LimitsEditor({
  data,
  onSaved,
}: {
  data: Resources
  onSaved: () => void
}) {
  const [value, setValue] = useState(data.value)
  const fields = [
    ['aiGlobal', 'Platform AI requests per period'],
    ['aiPerUser', 'AI requests per user per period'],
    ['uploadBytes', 'Maximum upload bytes (1–4,000,000)'],
    ['storagePerUser', 'Document storage bytes per user'],
    ['storageGlobal', 'Platform document storage limit (bytes)'],
    ['apiPerMinute', 'Workspace API requests per user per minute (max 600)'],
  ] as const
  return (
    <Panel
      title="Configured limits"
      description="0 means no additional StudySphere limit, except for the required upload maximum. Provider limits still apply."
    >
      <PolicyEditor
        action="limits"
        updatedAt={data.updatedAt}
        value={value}
        valid={resourceSchema.safeParse(value).success}
        onSaved={onSaved}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="AI quota reset"
            value={value.aiPeriod}
            onChange={(period) =>
              setValue({
                ...value,
                aiPeriod: period === 'month' ? 'month' : 'day',
              })
            }
            options={[
              ['day', 'Daily at 00:00 UTC'],
              ['month', 'First of the month at 00:00 UTC'],
            ]}
          />
          {fields.map(([key, label]) => (
            <NumberField
              key={key}
              label={label}
              value={value[key]}
              onChange={(next) => setValue({ ...value, [key]: next })}
            />
          ))}
        </div>
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <legend className="mb-2 font-medium">Allowed upload formats</legend>
          {Object.entries(uploadTypes)
            .filter(([extension]) => extension !== 'jpeg')
            .map(([extension, type]) => (
              <label
                key={extension}
                className="flex items-center gap-1.5 uppercase"
              >
                <input
                  type="checkbox"
                  checked={value.fileTypes.includes(type)}
                  onChange={(event) =>
                    setValue({
                      ...value,
                      fileTypes: event.target.checked
                        ? [...value.fileTypes, type]
                        : value.fileTypes.filter((item) => item !== type),
                    })
                  }
                />
                {extension}
              </label>
            ))}
        </fieldset>
      </PolicyEditor>
    </Panel>
  )
}

function ResourceLimits({ refresh, role }: { refresh: number; role: string }) {
  const [version, reload] = useState(0),
    [input, setInput] = useState(''),
    [id, setId] = useState('')
  const state = usePolicy<Resources>(
    `/api/admin-policy?view=limits&user=${encodeURIComponent(id)}`,
    refresh + version,
  )
  const editable = hasPermission(role, 'limits'),
    data = state?.data
  return (
    <div className="space-y-4">
      {editable && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            setId(input.trim())
          }}
        >
          <label className="grid gap-1 text-sm">
            Per-user usage lookup
            <Input
              value={input}
              placeholder="Account ID (optional)"
              maxLength={150}
              onChange={(event) => setInput(event.target.value)}
            />
          </label>
          <Button type="submit" variant="outline">
            Look up
          </Button>
        </form>
      )}
      <Feedback error={state?.error} loading={!state} />
      {data && (
        <>
          {data.usage && (
            <Panel
              title="Measured usage"
              description="Counts are separate from configured limits. AI counts are admitted requests since quota tracking began, not provider invoices; document bytes cover the app inventory only."
            >
              <dl className="grid gap-4 p-4 sm:grid-cols-2">
                <div>
                  <dt>AI requests this {data.value.aiPeriod}</dt>
                  <dd className="text-xl font-bold">
                    {num(data.usage.ai)}
                    {data.value.aiGlobal
                      ? ` / ${num(data.value.aiGlobal)}`
                      : ''}
                  </dd>
                  <dd className="text-sm text-muted-foreground">
                    Resets {date(data.resetsAt || undefined)} · UTC schedule
                  </dd>
                </div>
                <div>
                  <dt>Document inventory</dt>
                  <dd className="text-xl font-bold">
                    {num(data.usage.storage)}
                    {data.value.storageGlobal
                      ? ` / ${num(data.value.storageGlobal)}`
                      : ''}{' '}
                    bytes
                  </dd>
                  {data.value.storageGlobal > 0 &&
                    data.usage.storage >= data.value.storageGlobal && (
                      <Badge value="At capacity" />
                    )}
                </div>
                {id && (
                  <div className="break-all">
                    <dt>Account {id}</dt>
                    <dd>
                      {num(data.usage.userAi ?? 0)} AI requests ·{' '}
                      {num(data.usage.userStorage ?? 0)} stored bytes
                    </dd>
                    <dd>
                      {data.usage.userApi == null
                        ? 'Minute limit disabled; count unavailable.'
                        : `${num(data.usage.userApi)} of ${num(data.value.apiPerMinute)} workspace requests admitted this minute.`}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Provider capacity and invoiced cost</dt>
                  <dd>
                    Unavailable here. See AI usage for token telemetry and
                    estimated costs.
                  </dd>
                </div>
                <div>
                  <dt>Workspace API volume</dt>
                  <dd>
                    The Owner can look up a user’s active minute window.
                    Performance shows recorded request history and rate-limit
                    responses.
                  </dd>
                </div>
              </dl>
            </Panel>
          )}
          {editable ? (
            <LimitsEditor
              key={`${data.updatedAt}:${refresh}:${version}`}
              data={data}
              onSaved={() => reload(version + 1)}
            />
          ) : (
            <Panel
              title="Configured limits"
              description={
                data.updatedAt
                  ? `Last updated ${date(data.updatedAt)}`
                  : 'Default settings'
              }
            >
              <p className="p-4 text-sm">
                AI per user: {data.value.aiPerUser || 'not capped'} · upload:{' '}
                {num(data.value.uploadBytes)} bytes · storage per user:{' '}
                {data.value.storagePerUser || 'not capped'} · workspace API per
                user/min: {data.value.apiPerMinute || 'not capped'}
              </p>
            </Panel>
          )}
        </>
      )}
    </div>
  )
}

const accessLabels = {
  analytics: 'View analytics',
  activity: 'View activity logs',
  accounts: 'View accounts and suspend/reactivate students',
  audit: 'View audit records',
  feedback: 'Manage support and feedback',
  announcements: 'Manage announcements',
  usageReports: 'View usage reports',
}
const accountPath = (id: string) => `/admin/users/${encodeURIComponent(id)}`

function Permissions({ refresh }: { refresh: number }) {
  const [page, setPage] = useState(1)
  const state = usePolicy<{ rows: AdminUser[]; total: number }>(
    `/api/admin?view=users&filter=admin&page=${page}`,
    refresh,
  )
  return (
    <div className="space-y-4">
      <Panel
        title="Administrative roles"
        description="Permissions are checked on the server. Sign-in never grants a staff role. Only the designated Owner can change roles."
      >
        <div className="grid gap-3 p-4 sm:grid-cols-2">
          <div className="rounded-xl border p-3">
            <strong>Owner</strong>
            <p className="text-sm">
              All permissions, including feature controls, maintenance, limits,
              role assignment and governance. Designated outside the app and
              cannot be demoted here.
            </p>
          </div>
          {Object.entries(rolePermissions).map(([role, grants]) => (
            <div className="rounded-xl border p-3" key={role}>
              <strong>
                {roleLabels[role as keyof typeof rolePermissions]}
              </strong>
              <p className="text-sm">
                {grants.length
                  ? grants.map((grant) => accessLabels[grant]).join(' · ')
                  : 'No administrative permissions'}
              </p>
            </div>
          ))}
        </div>
      </Panel>
      <Panel
        title="Current assignments"
        description="Open an account to review or change its role. Find new staff in User Management."
      >
        <div className="space-y-3 p-4">
          <a
            className="text-sm font-medium text-primary underline"
            href="/admin/users"
          >
            Find an account
          </a>
          <Feedback error={state?.error} loading={!state} />
          {state?.data?.rows.length === 0 && (
            <p>No delegated staff accounts.</p>
          )}
          {state?.data?.rows.map((row) => (
            <div
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm"
            >
              <a
                className="min-w-0 break-all text-primary underline"
                href={accountPath(row.id)}
              >
                {row.name || row.email || row.id}
              </a>
              <Badge
                value={
                  roleLabels[row.role as keyof typeof roleLabels] ?? row.role
                }
              />
            </div>
          ))}
          <Pager
            page={page}
            more={!!state?.data && page * 25 < state.data.total}
            onChange={setPage}
          />
        </div>
      </Panel>
    </div>
  )
}

export function Pager({
  page,
  more,
  onChange,
}: {
  page: number
  more: boolean
  onChange: (page: number) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button
        size="sm"
        variant="outline"
        disabled={page === 1}
        onClick={() => onChange(page - 1)}
      >
        Previous
      </Button>
      <span>Page {page}</span>
      <Button
        size="sm"
        variant="outline"
        disabled={!more}
        onClick={() => onChange(page + 1)}
      >
        Next
      </Button>
    </div>
  )
}

function RetentionEditor({
  data,
  onSaved,
}: {
  data: Governance
  onSaved: () => void
}) {
  const [value, setValue] = useState(data.value)
  return (
    <Panel
      title="Retention and privacy policy"
      description="Cleanup runs daily at 03:00 UTC. Authentication/account activity keeps at least 365 days; critical audit records are excluded from scheduled expiry."
    >
      <PolicyEditor
        action="retention"
        updatedAt={data.updatedAt}
        value={value}
        valid={governanceSchema.safeParse(value).success}
        onSaved={onSaved}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField
            label="Activity retention (90–3,650 days)"
            value={value.activityDays}
            onChange={(activityDays) => setValue({ ...value, activityDays })}
          />
          <NumberField
            label="Audit retention (365–3,650 days)"
            value={value.auditDays}
            onChange={(auditDays) => setValue({ ...value, auditDays })}
          />
          <label className="grid gap-1 text-sm">
            Privacy policy version
            <Input
              value={value.privacyVersion}
              maxLength={40}
              placeholder="e.g. 2026-12"
              onChange={(event) =>
                setValue({ ...value, privacyVersion: event.target.value })
              }
            />
          </label>
        </div>
        <p className="text-sm text-muted-foreground">
          The version appears in account settings. Tracking a version does not
          record consent.
        </p>
      </PolicyEditor>
    </Panel>
  )
}

function DataGovernance({ refresh }: { refresh: number }) {
  const [version, reload] = useState(0),
    [page, setPage] = useState(1),
    [status, setStatus] = useState('all')
  const state = usePolicy<Governance>(
    `/api/admin-policy?view=governance&page=${page}&status=${status}`,
    refresh + version,
  )
  const [review, setReview] = useState<{
      row: PrivacyRow
      decision: 'approved' | 'rejected'
    }>(),
    [busy, setBusy] = useState(false)
  async function applyReview(selection: NonNullable<typeof review>) {
    setBusy(true)
    try {
      await api('/api/admin-policy', {
        method: 'POST',
        body: JSON.stringify({
          action: 'review',
          id: selection.row.id,
          decision: selection.decision,
          confirmation: 'CONFIRM',
        }),
      })
      toast.success('Request updated')
      reload(version + 1)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Review failed.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-4">
      <Feedback error={state?.error} loading={!state} />
      {state?.data && (
        <RetentionEditor
          key={`${state.data.updatedAt}:${refresh}:${version}`}
          data={state.data}
          onSaved={() => reload(version + 1)}
        />
      )}
      <Panel
        title="Privacy requests"
        description="Only request metadata is shown. Export approval enables the requester’s own download. Deletion approval does not delete the account."
      >
        <div className="space-y-3 p-4">
          <Select
            label="Request status"
            value={status}
            options={[
              'all',
              'pending',
              'approved',
              'rejected',
              'completed',
              'cancelled',
            ].map((item) => [item, item])}
            onChange={(item) => {
              setStatus(item)
              setPage(1)
            }}
          />
          {state?.data?.rows.length === 0 && <p>No matching requests.</p>}
          {state?.data?.rows.map((row) => (
            <article key={row.id} className="space-y-2 rounded-xl border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="capitalize">{row.kind} request</strong>
                <Badge value={row.status} />
              </div>
              <p className="break-all text-sm text-muted-foreground">
                Request {row.id} · Account {row.user_id}
                <br />
                Opened {date(row.created_at)} · Updated {date(row.updated_at)}
              </p>
              <div className="flex flex-wrap gap-2">
                {row.status === 'pending' && (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => setReview({ row, decision: 'approved' })}
                  >
                    Approve
                  </Button>
                )}
                {['pending', 'approved'].includes(row.status) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setReview({ row, decision: 'rejected' })}
                  >
                    Reject
                  </Button>
                )}
                {row.kind === 'deletion' &&
                  row.status === 'approved' &&
                  row.user_id && (
                    <Button asChild size="sm" variant="outline">
                      <a
                        href={`${accountPath(row.user_id)}?privacyRequest=${encodeURIComponent(row.id)}`}
                      >
                        Open account to process deletion
                      </a>
                    </Button>
                  )}
              </div>
            </article>
          ))}
          <Pager page={page} more={!!state?.data?.more} onChange={setPage} />
        </div>
      </Panel>
      <ConfirmDialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open) setReview(undefined)
        }}
        title={
          review?.decision === 'approved'
            ? 'Approve privacy request?'
            : 'Reject privacy request?'
        }
        description={
          review?.row.kind === 'deletion'
            ? 'This only records a review decision. Deleting the account requires a separate Owner confirmation.'
            : 'This sets whether the requester can generate their private export.'
        }
        confirmLabel="Record decision"
        destructive={false}
        onConfirm={() => {
          if (review) void applyReview(review)
        }}
      />
    </div>
  )
}

export function PolicySectionView({
  section,
  role,
  refresh,
}: {
  section: PolicySection
  role: string
  refresh: number
}) {
  if (
    !hasPermission(
      role,
      section === 'resources'
        ? 'usageReports'
        : section === 'permissions'
          ? 'roles'
          : 'governance',
    )
  )
    return (
      <Feedback error="You do not have permission to access this section." />
    )
  if (section === 'resources')
    return <ResourceLimits role={role} refresh={refresh} />
  if (section === 'permissions') return <Permissions refresh={refresh} />
  return <DataGovernance refresh={refresh} />
}
