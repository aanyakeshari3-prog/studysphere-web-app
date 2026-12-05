import { useEffect, useState, type FormEvent } from 'react'
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  FileBarChart,
  Megaphone,
  MessagesSquare,
} from 'lucide-react'
import { toast } from 'sonner'
import { SupportConversation } from '@/components/support-conversation'
import { api } from '@/lib/api'
import { ownerEndpoint, ownerPost } from '@/lib/phase-three-api'
import {
  alertDefinitions,
  audiences,
  audienceGroups,
  intervals,
  severities,
  supportCategories,
  supportPriorities,
  supportStatuses,
  type AlertRow,
  type AlertRule,
  type Announcement,
  type ListResult,
  type SupportRequest,
} from '@/lib/phase-three'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Badge, Empty, Panel, Select, date, pretty } from './admin-ui'
import { Reports } from './reports'

export const ownerSections = [
  {
    id: 'alerts',
    label: 'Alerts',
    icon: Bell,
    description: 'Review operating conditions and tune when they notify you.',
  },
  {
    id: 'reports',
    label: 'Reports',
    icon: FileBarChart,
    description: 'Compare recorded usage and service trends over time.',
  },
  {
    id: 'support',
    label: 'Feedback & Support',
    icon: MessagesSquare,
    description:
      'Triage requests submitted from Settings, without opening student workspaces.',
  },
  {
    id: 'announcements',
    label: 'Announcements',
    icon: Megaphone,
    description: 'Publish targeted notices in the StudySphere workspace.',
  },
] as const
export type OwnerSection = (typeof ownerSections)[number]['id']
function useList<T extends { more: boolean }>(
  view: OwnerSection,
  refresh: number,
  filter: string,
) {
  const [page, setPage] = useState(1)
  const [version, reload] = useState(0)
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>(
    { key: '' },
  )
  const key = `${view}:${refresh}:${version}:${page}:${filter}`
  useEffect(() => {
    const controller = new AbortController()
    void api<T>(`${ownerEndpoint}?view=${view}&page=${page}&${filter}`, {
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) setState({ key, data })
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setState({ key, error: error.message })
      })
    return () => controller.abort()
  }, [filter, key, page, view])
  return {
    page,
    setPage,
    data: state.key === key ? state.data : undefined,
    error: state.key === key ? state.error : undefined,
    reload: () => reload((value) => value + 1),
  }
}

const options = (values: readonly string[]): [string, string][] =>
  values.map((value) => [value, pretty(value)])
const filtered = (values: readonly string[]): [string, string][] =>
  options(['all', ...values])

function ListBody({
  loading,
  error,
  retry,
  children,
}: {
  loading: boolean
  error?: string
  retry: () => void
  children: React.ReactNode
}) {
  if (error)
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 p-5 text-sm text-destructive"
      >
        {error}
        <Button variant="outline" size="sm" onClick={retry}>
          Retry
        </Button>
      </div>
    )
  if (loading)
    return (
      <div role="status" className="space-y-3 p-5">
        <span className="sr-only">Loading records</span>
        <Skeleton className="h-12" />
        <Skeleton className="h-12" />
      </div>
    )
  return children
}

function Pager({
  page,
  more,
  setPage,
}: {
  page: number
  more?: boolean
  setPage: (page: number) => void
}) {
  if (!more && page === 1) return null
  return (
    <div className="flex items-center justify-end gap-3 border-t p-4 text-sm">
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label="Previous page"
        disabled={page === 1}
        onClick={() => setPage(page - 1)}
      >
        <ChevronLeft />
      </Button>
      <span>Page {page}</span>
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label="Next page"
        disabled={!more}
        onClick={() => setPage(page + 1)}
      >
        <ChevronRight />
      </Button>
    </div>
  )
}

function Editor({
  title,
  description,
  close,
  children,
}: {
  title: string
  description: string
  close: () => void
  children: React.ReactNode
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto p-4 sm:max-w-xl sm:p-6">
        <DialogHeader className="pr-6">
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

function useSave(saved: () => void) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function save(data: object, notice: string) {
    setPending(true)
    setError('')
    try {
      await ownerPost(data)
      toast.success(notice)
      saved()
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setPending(false)
    }
  }
  return { pending, error, save }
}

function RuleEditor({
  rule,
  close,
  saved,
}: {
  rule: AlertRule
  close: () => void
  saved: () => void
}) {
  const [fields, setFields] = useState({
    enabled: rule.enabled,
    severity: rule.severity,
    threshold: rule.threshold,
    interval: rule.interval,
    cooldown: rule.cooldown,
  })
  const { pending, error, save } = useSave(saved)
  return (
    <Editor
      title={alertDefinitions[rule.key][0]}
      description={alertDefinitions[rule.key][1]}
      close={close}
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void save(
            { action: 'rule', data: { key: rule.key, config: fields } },
            'Alert rule saved',
          )
        }}
      >
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={fields.enabled}
            onChange={(event) =>
              setFields({ ...fields, enabled: event.target.checked })
            }
          />{' '}
          Rule enabled
        </label>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <label className="grid gap-1">
            Threshold
            <Input
              type="number"
              required
              min={1}
              step={rule.key === 'storage-quota' ? 'any' : 1}
              value={fields.threshold || ''}
              onChange={(event) =>
                setFields({ ...fields, threshold: Number(event.target.value) })
              }
            />
          </label>
          <label className="grid gap-1">
            Cooldown (minutes)
            <Input
              type="number"
              required
              min={15}
              max={10080}
              value={fields.cooldown || ''}
              onChange={(event) =>
                setFields({ ...fields, cooldown: Number(event.target.value) })
              }
            />
          </label>
          <div className="grid gap-1">
            <span>Severity</span>
            <Select
              label="Severity"
              value={fields.severity}
              options={options(severities)}
              onChange={(value) =>
                setFields({
                  ...fields,
                  severity: value as AlertRule['severity'],
                })
              }
            />
          </div>
          <div className="grid gap-1">
            <span>Evaluate every</span>
            <Select
              label="Evaluation interval"
              value={String(fields.interval)}
              options={intervals.map((value) => [
                String(value),
                `${value} minutes`,
              ])}
              onChange={(value) =>
                setFields({ ...fields, interval: Number(value) })
              }
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {!rule.inherited && (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() =>
                void save(
                  { action: 'rule', data: { key: rule.key, config: null } },
                  'Alert rule reset',
                )
              }
            >
              Use defaults
            </Button>
          )}
          <Button disabled={pending}>
            {pending ? 'Saving…' : 'Save rule'}
          </Button>
        </div>
      </form>
    </Editor>
  )
}

function Alerts({
  refresh,
  onUnread,
}: {
  refresh: number
  onUnread: (count?: number) => void
}) {
  const [status, setStatus] = useState('all')
  const list = useList<
    ListResult<AlertRow> & { rules: AlertRule[]; unread: number; quota: number }
  >('alerts', refresh, `status=${status}`)
  const [selected, select] = useState<AlertRule | null>(null)
  const [working, setWorking] = useState(false)
  const unread = list.data?.unread
  useEffect(() => {
    if (unread !== undefined) onUnread(unread)
  }, [unread, onUnread])
  async function mutate(action: object, message: string) {
    setWorking(true)
    try {
      const result = await ownerPost<{ evaluated?: number }>(action)
      toast.success(
        result.evaluated === 0
          ? 'No rules are due for evaluation yet'
          : message,
      )
      list.reload()
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setWorking(false)
    }
  }
  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Panel
        title="Alert history"
        description="One alert per ongoing condition. After recovery, the cooldown limits repeat notifications."
      >
        <div className="flex flex-wrap justify-between gap-2 px-5 pt-4">
          <Select
            label="Alert status"
            value={status}
            options={filtered(['open', 'unread', 'resolved', 'dismissed'])}
            onChange={(value) => {
              setStatus(value)
              list.setPage(1)
            }}
          />
          <Button
            variant="outline"
            disabled={working}
            onClick={() =>
              void mutate({ action: 'evaluate' }, 'Due rules evaluated')
            }
          >
            Evaluate due rules
          </Button>
        </div>
        <ListBody loading={!list.data} error={list.error} retry={list.reload}>
          {list.data?.rows.length ? (
            <ul className="divide-y px-5">
              {list.data.rows.map((row) => {
                const state = row.dismissed_at
                  ? 'dismissed'
                  : row.resolved_at
                    ? 'resolved'
                    : row.read_at
                      ? 'open'
                      : 'unread'
                return (
                  <li key={row.id} className="space-y-2 py-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold">
                        {alertDefinitions[row.rule_key][0]}
                      </h3>
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-medium ${row.severity === 'critical' ? 'bg-destructive/10 text-destructive' : row.severity === 'warning' ? 'bg-warning/10 text-warning' : 'bg-primary/10 text-primary'}`}
                      >
                        {pretty(row.severity)}
                      </span>
                      <Badge value={state} />
                      {row.resolved_at && !row.read_at && (
                        <Badge value="unread" />
                      )}
                    </div>
                    <p className="text-sm wrap-anywhere">{row.message}</p>
                    <p className="text-xs text-muted-foreground">
                      First {date(row.created_at)} · Last {date(row.last_seen)}{' '}
                      · {row.occurrences} breaching evaluations
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={working}
                        onClick={() =>
                          void mutate(
                            {
                              action: 'alert',
                              id: row.id,
                              change: row.read_at ? 'unread' : 'read',
                            },
                            row.read_at ? 'Marked unread' : 'Marked read',
                          )
                        }
                      >
                        {row.read_at ? 'Mark unread' : 'Mark read'}
                      </Button>
                      {!row.resolved_at && !row.dismissed_at && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={working}
                            onClick={() =>
                              void mutate(
                                {
                                  action: 'alert',
                                  id: row.id,
                                  change: 'resolve',
                                },
                                'Alert resolved',
                              )
                            }
                          >
                            Resolve
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={working}
                            onClick={() =>
                              void mutate(
                                {
                                  action: 'alert',
                                  id: row.id,
                                  change: 'dismiss',
                                },
                                'Alert dismissed',
                              )
                            }
                          >
                            Dismiss
                          </Button>
                        </>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : (
            <Empty text="No alerts match this status. Alerts appear when recorded metrics cross a rule threshold." />
          )}
          <Pager
            page={list.page}
            more={list.data?.more}
            setPage={list.setPage}
          />
        </ListBody>
      </Panel>
      <Panel
        title="Alert rules"
        description="Scheduled checks run every 15 minutes. Change a rule’s threshold, severity, evaluation interval, or cooldown."
      >
        <ListBody loading={!list.data} error={list.error} retry={list.reload}>
          <ul className="divide-y px-5">
            {list.data?.rules.map((rule) => (
              <li
                key={rule.key}
                className="flex items-start justify-between gap-3 py-4"
              >
                <div>
                  <h3 className="text-sm font-semibold">
                    {alertDefinitions[rule.key][0]}
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {rule.enabled
                      ? `${pretty(rule.severity)} · Every ${rule.interval} min`
                      : 'Disabled'}
                    {rule.key === 'storage-quota' && !list.data?.quota
                      ? ' · No quota set'
                      : ''}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Last evaluated: {date(rule.lastEvaluated)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Edit ${alertDefinitions[rule.key][0]} rule`}
                  onClick={() => select(rule)}
                >
                  Edit
                </Button>
              </li>
            ))}
          </ul>
        </ListBody>
      </Panel>
      {selected && (
        <RuleEditor
          rule={selected}
          close={() => select(null)}
          saved={() => {
            select(null)
            list.reload()
          }}
        />
      )}
    </div>
  )
}

function SupportEditor({
  row,
  close,
  saved,
}: {
  row: SupportRequest
  close: () => void
  saved: () => void
}) {
  const [category, setCategory] = useState<string>(row.category)
  const [priority, setPriority] = useState<string>(row.priority)
  const [status, setStatus] = useState<string>(row.status)
  const [internalNote, setInternalNote] = useState(row.internal_note)
  const { pending, error, save } = useSave(saved)
  return (
    <Editor
      title={row.title}
      description={`Submitted ${date(row.created_at)} · Updated ${date(row.updated_at)}`}
      close={close}
    >
      <SupportConversation id={row.id} owner />
      <form
        className="grid gap-4 border-t pt-4"
        onSubmit={(event) => {
          event.preventDefault()
          void save(
            {
              action: 'support',
              data: {
                id: row.id,
                revision: row.revision,
                category,
                priority,
                status,
                internalNote,
              },
            },
            'Support request updated',
          )
        }}
      >
        <h3 className="text-sm font-semibold">Owner-only triage</h3>
        <div className="flex flex-wrap gap-2">
          <Select
            label="Category"
            value={category}
            options={options(supportCategories)}
            onChange={setCategory}
          />
          <Select
            label="Priority"
            value={priority}
            options={options(supportPriorities)}
            onChange={setPriority}
          />
          <Select
            label="Status"
            value={status}
            options={options(supportStatuses)}
            onChange={setStatus}
          />
        </div>
        <label className="grid gap-1 text-sm">
          Internal note{' '}
          <Textarea
            rows={4}
            maxLength={4000}
            value={internalNote}
            onChange={(event) => setInternalNote(event.target.value)}
          />
          <span className="text-xs text-muted-foreground">
            Not visible to the student. Don’t add passwords or private student
            work.
          </span>
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button className="justify-self-end" disabled={pending}>
          {pending ? 'Saving…' : 'Save changes'}
        </Button>
      </form>
    </Editor>
  )
}

function Support({ refresh }: { refresh: number }) {
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState({
    q: '',
    status: 'all',
    category: 'all',
    priority: 'all',
    sort: 'updated',
  })
  const list = useList<ListResult<SupportRequest>>(
    'support',
    refresh,
    new URLSearchParams(filters).toString(),
  )
  const [selected, select] = useState<SupportRequest | null>(null)
  function filter(key: keyof typeof filters, value: string) {
    setFilters({ ...filters, [key]: value })
    list.setPage(1)
  }
  return (
    <Panel
      title="Support inbox"
      description="Only the text explicitly submitted for support is shown. Account identifiers and workspace contents are not included."
    >
      <div className="flex flex-wrap items-center gap-2 p-4">
        <form
          className="flex w-full min-w-0 gap-2 sm:w-auto"
          onSubmit={(event) => {
            event.preventDefault()
            filter('q', search)
          }}
        >
          <Input
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              if (!event.target.value) filter('q', '')
            }}
            maxLength={100}
            aria-label="Search support requests"
            placeholder="Search requests"
          />
          <Button variant="outline">Search</Button>
        </form>
        <Select
          label="Filter by status"
          options={filtered(supportStatuses)}
          value={filters.status}
          onChange={(value) => filter('status', value)}
        />
        <Select
          label="Filter by category"
          options={filtered(supportCategories)}
          value={filters.category}
          onChange={(value) => filter('category', value)}
        />
        <Select
          label="Filter by priority"
          options={filtered(supportPriorities)}
          value={filters.priority}
          onChange={(value) => filter('priority', value)}
        />
        <Select
          label="Sort requests"
          options={options(['updated', 'newest', 'oldest', 'priority'])}
          value={filters.sort}
          onChange={(value) => filter('sort', value)}
        />
      </div>
      <ListBody loading={!list.data} error={list.error} retry={list.reload}>
        {list.data?.rows.length ? (
          <ul className="divide-y px-5">
            {list.data.rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div className="min-w-0">
                  <h3 className="font-semibold break-words">{row.title}</h3>
                  <p className="my-2 flex flex-wrap gap-2">
                    <Badge value={row.status} />
                    <Badge value={row.priority} />
                    <Badge value={row.category} />
                    {row.unread && (
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                        Unread
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Submitted {date(row.created_at)} · Updated{' '}
                    {date(row.updated_at)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Review ${row.title}`}
                  onClick={() => select(row)}
                >
                  Review request
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty text="No matching support requests. Students can submit feedback from Settings & About." />
        )}
        <Pager page={list.page} more={list.data?.more} setPage={list.setPage} />
      </ListBody>
      {selected && (
        <SupportEditor
          row={selected}
          close={() => {
            select(null)
            list.reload()
          }}
          saved={() => {
            select(null)
            list.reload()
          }}
        />
      )}
    </Panel>
  )
}

function localDate(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(+date - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16)
}

function AnnouncementEditor({
  row,
  close,
  saved,
}: {
  row: Announcement | null
  close: () => void
  saved: () => void
}) {
  const [title, setTitle] = useState(row?.title ?? '')
  const [message, setMessage] = useState(row?.message ?? '')
  const [audience, setAudience] = useState<string>(row?.audience ?? 'all')
  const [groups, setGroups] = useState(row?.groups ?? [])
  const [publication, setPublication] = useState(localDate(row?.publish_at))
  const [expiration, setExpiration] = useState(localDate(row?.expires_at))
  const [archiving, setArchiving] = useState(false)
  const { pending, error, save } = useSave(saved)
  const identity = row ? { id: row.id, revision: row.revision } : undefined
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const button = (event.nativeEvent as SubmitEvent)
      .submitter as HTMLButtonElement | null
    const status = button?.value === 'published' ? 'published' : 'draft'
    void save(
      {
        action: 'save-announcement',
        data: {
          identity,
          title,
          message,
          audience,
          groups,
          status,
          publishAt: publication ? new Date(publication).toISOString() : null,
          expiresAt: expiration ? new Date(expiration).toISOString() : null,
        },
      },
      status === 'draft' ? 'Draft saved' : 'Publication saved',
    )
  }
  return (
    <Editor
      title={row ? 'Edit announcement' : 'New announcement'}
      description="Use plain text. Only published announcements within their publication window are visible."
      close={close}
    >
      <form onSubmit={submit} className="grid grid-cols-1 gap-4 text-sm">
        <label className="grid gap-1">
          Title
          <Input
            minLength={3}
            maxLength={140}
            required
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="grid gap-1">
          Message
          <Textarea
            minLength={3}
            maxLength={4000}
            rows={4}
            required
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </label>
        <div className="grid grid-cols-1 gap-1">
          <span>Audience</span>
          <Select
            label="Audience"
            value={audience}
            options={audiences.map((audience, index) => [
              audience,
              [
                'All users',
                'New users (registered in the past 7 days)',
                'Active users (active in the past 30 days)',
                'Selected account roles',
              ][index],
            ])}
            onChange={setAudience}
          />
        </div>
        {audience === 'groups' && (
          <fieldset className="flex flex-wrap gap-3">
            <legend className="mb-1">Permitted account roles</legend>
            {audienceGroups.map((group) => (
              <label key={group} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={groups.includes(group)}
                  onChange={(event) =>
                    setGroups(
                      event.target.checked
                        ? [...groups, group]
                        : groups.filter((value) => value !== group),
                    )
                  }
                />
                {pretty(group)}
              </label>
            ))}
          </fieldset>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            Publish at (local)
            <Input
              type="datetime-local"
              value={publication}
              onChange={(event) => setPublication(event.target.value)}
            />
          </label>
          <label className="grid gap-1">
            Expires at (local)
            <Input
              type="datetime-local"
              value={expiration}
              onChange={(event) => setExpiration(event.target.value)}
            />
          </label>
        </div>
        <p className="text-xs text-muted-foreground">
          Leave publication blank to publish now and expiry blank for no
          expiration. Dismissals stay in effect after edits.
        </p>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {archiving ? (
          <div
            className="flex flex-wrap items-center justify-end gap-2"
            role="group"
            aria-label="Confirm archive"
          >
            <span>Remove this announcement from all workspaces?</span>
            <Button
              type="button"
              variant="outline"
              onClick={() => setArchiving(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              onClick={() =>
                void save(
                  { action: 'archive-announcement', data: identity },
                  'Announcement archived',
                )
              }
            >
              Confirm archive
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2">
            {row && (
              <Button
                type="button"
                variant="ghost"
                className="mr-auto"
                onClick={() => setArchiving(true)}
                disabled={pending}
              >
                Archive
              </Button>
            )}
            <Button
              type="submit"
              value="draft"
              variant="outline"
              disabled={pending}
            >
              Save draft
            </Button>
            <Button
              type="submit"
              value="published"
              disabled={pending || (audience === 'groups' && !groups.length)}
            >
              {pending ? 'Saving…' : 'Save and publish'}
            </Button>
          </div>
        )}
      </form>
    </Editor>
  )
}

function Announcements({ refresh }: { refresh: number }) {
  const [status, setStatus] = useState('all')
  const list = useList<ListResult<Announcement>>(
    'announcements',
    refresh,
    `status=${status}`,
  )
  const [selected, select] = useState<Announcement | null | undefined>(
    undefined,
  )
  return (
    <Panel
      title="Platform notices"
      description="Seen and dismissed counts are recorded per signed-in account, not estimates of delivery."
    >
      <div className="flex flex-wrap justify-between gap-2 p-4">
        <Select
          label="Announcement status"
          value={status}
          options={filtered([
            'draft',
            'scheduled',
            'published',
            'expired',
            'archived',
          ])}
          onChange={(value) => {
            setStatus(value)
            list.setPage(1)
          }}
        />
        <Button onClick={() => select(null)}>New announcement</Button>
      </div>
      <ListBody loading={!list.data} error={list.error} retry={list.reload}>
        {list.data?.rows.length ? (
          <ul className="divide-y px-5">
            {list.data.rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-start justify-between gap-3 py-4"
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold break-words">{row.title}</h3>
                    <Badge value={row.display_status} />
                  </div>
                  <p className="line-clamp-2 max-w-3xl text-sm break-words whitespace-pre-wrap text-muted-foreground">
                    {row.message}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Audience:{' '}
                    {row.audience === 'groups'
                      ? row.groups.map(pretty).join(', ')
                      : `${pretty(row.audience)} users`}{' '}
                    · Seen {row.seen_count} · Dismissed {row.dismissed_count}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Publication: {date(row.publish_at)} · Expires:{' '}
                    {row.expires_at ? date(row.expires_at) : 'Never'}
                  </p>
                </div>
                {row.status !== 'archived' && (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Edit ${row.title}`}
                    onClick={() => select(row)}
                  >
                    Edit
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <Empty text="No announcements match this status. Create a draft to get started." />
        )}
        <Pager page={list.page} more={list.data?.more} setPage={list.setPage} />
      </ListBody>
      {selected !== undefined && (
        <AnnouncementEditor
          row={selected}
          close={() => select(undefined)}
          saved={() => {
            select(undefined)
            list.reload()
          }}
        />
      )}
    </Panel>
  )
}

export function OwnerOperations({
  section,
  refresh,
  onUnread,
}: {
  section: OwnerSection
  refresh: number
  onUnread: (count?: number) => void
}) {
  if (section === 'alerts')
    return <Alerts refresh={refresh} onUnread={onUnread} />
  if (section === 'reports') return <Reports />
  if (section === 'support') return <Support refresh={refresh} />
  return <Announcements refresh={refresh} />
}
