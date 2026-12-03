import { useEffect, useState, type FormEvent } from 'react'
import { ArrowDown, CircleAlert, SlidersHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { ownerEndpoint, ownerPost } from '@/lib/phase-three-api'
import {
  featureIds,
  platformFeatures,
  type ControlCenterData,
  type PlatformChange,
} from '@/lib/platform-operations'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { Badge, Empty, Panel } from './admin-ui'

export const controlCenterSection = {
  id: 'control-center',
  label: 'Owner Control Center',
  icon: SlidersHorizontal,
  description:
    'Manage feature availability and maintenance without deleting student data.',
} as const

const endpoint = `${ownerEndpoint}?view=control-center`
const utcTime = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    timeZone: 'UTC',
    timeZoneName: 'short',
  })
const utcInput = (value: string) => (value ? `${value}:00Z` : null)

function LastChanged({ at, by }: { at?: string; by?: string }) {
  return (
    <p className="text-xs text-muted-foreground">
      {at ? (
        <>
          Last changed <time dateTime={at}>{utcTime(at)}</time>
          {by && (
            <>
              {' '}
              · <span className="break-all">Owner {by}</span>
            </>
          )}
        </>
      ) : (
        'Default configuration · no changes recorded'
      )}
    </p>
  )
}

function MaintenanceForm({
  data,
  busy,
  onConfirm,
}: {
  data: ControlCenterData
  busy: boolean
  onConfirm: (change: PlatformChange) => void
}) {
  const { maintenance, version } = data.configuration
  const [enabled, setEnabled] = useState(
    maintenance.enabled && data.maintenanceStatus !== 'ended',
  )
  const [message, setMessage] = useState(maintenance.message)
  const [start, setStart] = useState(maintenance.startsAt?.slice(0, 16) ?? '')
  const [end, setEnd] = useState(maintenance.endsAt?.slice(0, 16) ?? '')
  function submit(event: FormEvent) {
    event.preventDefault()
    onConfirm({
      action: 'platform.maintenance',
      version,
      maintenance: {
        enabled,
        message,
        startsAt: enabled ? utcInput(start) : null,
        endsAt: enabled ? utcInput(end) : null,
      },
    })
  }
  return (
    <form className="space-y-5 p-5" onSubmit={submit}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge value={data.maintenanceStatus} />
          {data.maintenanceStatus === 'scheduled' && maintenance.startsAt && (
            <p className="text-sm">Starts {utcTime(maintenance.startsAt)}</p>
          )}
          {data.maintenanceStatus === 'active' && maintenance.endsAt && (
            <p className="text-sm">Ends {utcTime(maintenance.endsAt)}</p>
          )}
        </div>
        <LastChanged at={maintenance.updatedAt} by={maintenance.updatedBy} />
      </div>
      <fieldset className="space-y-4" disabled={busy}>
        <label className="flex w-fit items-center gap-2 font-medium">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={enabled}
            onChange={(event) => {
              setEnabled(event.target.checked)
              if (data.maintenanceStatus === 'ended') {
                setStart('')
                setEnd('')
              }
            }}
          />
          Enable maintenance
        </label>
        <label className="grid gap-2 text-sm font-medium">
          User-facing message
          <Textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            maxLength={500}
            rows={3}
            placeholder="Leave blank for the default maintenance message."
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid min-w-0 gap-2 text-sm font-medium">
            Starts at (UTC)
            <Input
              type="datetime-local"
              value={start}
              onChange={(event) => setStart(event.target.value)}
              disabled={!enabled}
            />
            <span className="text-xs font-normal text-muted-foreground">
              Leave blank to start immediately.
            </span>
          </label>
          <label className="grid min-w-0 gap-2 text-sm font-medium">
            Ends at (UTC)
            <Input
              type="datetime-local"
              value={end}
              onChange={(event) => setEnd(event.target.value)}
              disabled={!enabled}
            />
            <span className="text-xs font-normal text-muted-foreground">
              Leave blank to end maintenance manually.
            </span>
          </label>
        </div>
        <Button type="submit">Review maintenance change</Button>
      </fieldset>
    </form>
  )
}

function changeDescription(change: PlatformChange) {
  if (change.action === 'platform.feature')
    return change.enabled
      ? 'This restores access to preserved records for all users.'
      : 'This pauses access for all users, including the Owner in their workspace. Existing data is not deleted.'
  if (change.action === 'platform.restore')
    return 'This ends maintenance and enables all managed features. It replaces the invalid configuration, not student data.'
  if (!change.maintenance.enabled)
    return 'This turns off maintenance and clears its schedule. Separately paused features stay paused.'
  return `Students and delegated Admins lose workspace access ${change.maintenance.startsAt ? `from ${utcTime(change.maintenance.startsAt)}` : 'immediately'} ${change.maintenance.endsAt ? `until ${utcTime(change.maintenance.endsAt)}` : 'until you turn maintenance off'}. Owner recovery and sign-in stay available.`
}

export function ControlCenter({ refresh }: { refresh: number }) {
  const [data, setData] = useState<ControlCenterData | null>(null)
  const [readError, setReadError] = useState('')
  const [writeError, setWriteError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [pending, setPending] = useState<PlatformChange | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const next = await api<ControlCenterData>(endpoint, {
          signal: controller.signal,
        })
        if (!controller.signal.aborted) {
          setData(next)
          setReadError('')
        }
      } catch (error) {
        if (!controller.signal.aborted) setReadError((error as Error).message)
      }
    }
    void load()
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void load()
    }, 60000)
    return () => {
      window.clearInterval(interval)
      controller.abort()
    }
  }, [refresh, reload])

  async function save(change: PlatformChange) {
    setBusy(true)
    setWriteError('')
    try {
      await ownerPost(change)
      toast.success('Platform configuration saved.')
      setReload((previous) => previous + 1)
    } catch (error) {
      setWriteError((error as Error).message)
      setReload((previous) => previous + 1)
    } finally {
      setBusy(false)
    }
  }

  if (readError)
    return (
      <div role="alert" className="rounded-xl border bg-card p-4 text-sm">
        <p>{readError}</p>
        <Button
          className="mt-2"
          size="sm"
          variant="outline"
          onClick={() => setReload((previous) => previous + 1)}
        >
          Retry loading controls
        </Button>
      </div>
    )
  if (!data)
    return (
      <div aria-label="Loading platform operations" role="status">
        <Skeleton className="h-48 w-full" />
      </div>
    )
  const { configuration, invalid, maintenanceStatus, recent } = data
  const enabledCount = featureIds.filter(
    (id) => configuration.features[id]?.enabled !== false,
  ).length
  const title =
    pending?.action === 'platform.feature'
      ? `${pending.enabled ? 'Enable' : 'Disable'} ${platformFeatures[pending.feature].label}?`
      : pending?.action === 'platform.restore'
        ? 'Restore safe defaults?'
        : 'Apply maintenance change?'

  return (
    <div className="space-y-6">
      <section
        className="rounded-2xl border border-primary/20 bg-accent/40 p-5 sm:p-6"
        aria-labelledby="platform-overview"
      >
        <p className="text-xs font-semibold tracking-widest text-primary">
          PLATFORM OPERATIONS
        </p>
        <h2 id="platform-overview" className="mt-2 text-xl font-bold">
          {invalid ? 'Configuration needs recovery' : 'Availability overview'}
        </h2>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {!invalid && (
            <p>
              <strong>
                {enabledCount} of {featureIds.length}
              </strong>{' '}
              managed features enabled
            </p>
          )}
          <p className="flex items-center gap-2">
            Maintenance <Badge value={maintenanceStatus} />
          </p>
          {recent[0] && (
            <p className="text-muted-foreground">
              Last recorded operation:{' '}
              <time dateTime={recent[0].created_at}>
                {utcTime(recent[0].created_at)}
              </time>
            </p>
          )}
        </div>
        <nav
          className="mt-4 flex flex-wrap gap-4 text-sm font-semibold text-primary"
          aria-label="Platform operations sections"
        >
          <a
            href="#platform-maintenance"
            className="inline-flex items-center gap-1 hover:underline"
          >
            {invalid ? 'Recovery' : 'Maintenance'}{' '}
            <ArrowDown className="size-3" />
          </a>
          {!invalid && (
            <a
              href="#platform-features"
              className="inline-flex items-center gap-1 hover:underline"
            >
              Feature controls <ArrowDown className="size-3" />
            </a>
          )}
          <a
            href="#platform-history"
            className="inline-flex items-center gap-1 hover:underline"
          >
            Recent changes <ArrowDown className="size-3" />
          </a>
        </nav>
      </section>
      {writeError && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"
        >
          {writeError}
        </p>
      )}
      <div id="platform-maintenance" className="scroll-mt-24">
        <Panel
          title={invalid ? 'Configuration recovery' : 'Maintenance mode'}
          description="Schedule in UTC. The server checks the window on each protected request."
        >
          <div className="mx-5 mt-5 flex items-start gap-2 rounded-xl border bg-accent/40 p-3 text-sm">
            <CircleAlert
              className="mt-0.5 size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <p>
              {invalid
                ? 'Normal traffic is blocked because the stored configuration could not be read. Restore safe defaults to reopen StudySphere.'
                : 'Active maintenance pauses workspace access for students and delegated Admins. Sign-in, password recovery and Owner administration stay available.'}
            </p>
          </div>
          {invalid ? (
            <div className="p-5">
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  setPending({
                    action: 'platform.restore',
                    version: configuration.version,
                  })
                }
              >
                Review recovery
              </Button>
            </div>
          ) : (
            <MaintenanceForm
              key={configuration.version}
              data={data}
              busy={busy}
              onConfirm={setPending}
            />
          )}
        </Panel>
      </div>
      {!invalid && (
        <div id="platform-features" className="scroll-mt-24">
          <Panel
            title="Feature controls"
            description="Changes apply platform-wide. Independent features and stored data are preserved."
          >
            <ul className="divide-y">
              {featureIds.map((id) => {
                const feature = configuration.features[id]
                const enabled = feature?.enabled !== false
                return (
                  <li
                    key={id}
                    className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <h3 className="flex flex-wrap items-center gap-2 font-semibold">
                        {platformFeatures[id].label}{' '}
                        <Badge value={enabled ? 'enabled' : 'disabled'} />
                      </h3>
                      <p className="text-sm text-muted-foreground">
                        {platformFeatures[id].description}
                      </p>
                      <LastChanged
                        at={feature?.updatedAt}
                        by={feature?.updatedBy}
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-fit shrink-0"
                      disabled={busy}
                      onClick={() =>
                        setPending({
                          action: 'platform.feature',
                          version: configuration.version,
                          feature: id,
                          enabled: !enabled,
                        })
                      }
                    >
                      {enabled ? 'Disable' : 'Enable'}{' '}
                      {platformFeatures[id].label}
                    </Button>
                  </li>
                )
              })}
            </ul>
          </Panel>
        </div>
      )}
      <div id="platform-history" className="scroll-mt-24">
        <Panel
          title="Recent configuration changes"
          description="The latest 10 recorded operations. Full history is available in Audit logs."
        >
          {!recent.length ? (
            <Empty text="No platform configuration changes have been recorded." />
          ) : (
            <ul className="divide-y">
              {recent.map((event) => (
                <li
                  key={event.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium">
                      {event.metadata.feature
                        ? (platformFeatures[event.metadata.feature]?.label ??
                          'Feature control')
                        : event.action === 'platform.maintenance'
                          ? 'Maintenance'
                          : event.action === 'platform.restore'
                            ? 'Configuration recovery'
                            : 'Feature control'}
                      {event.metadata.state && ` · ${event.metadata.state}`}
                    </p>
                    <p className="break-all text-xs text-muted-foreground">
                      <time dateTime={event.created_at}>
                        {utcTime(event.created_at)}
                      </time>{' '}
                      · Owner {event.admin_id}
                    </p>
                  </div>
                  <Badge value={event.result} />
                </li>
              ))}
            </ul>
          )}
          <a
            href="/admin/audit"
            className="inline-block p-5 text-sm font-semibold text-primary hover:underline"
          >
            Open audit logs
          </a>
        </Panel>
      </div>
      {busy && (
        <p role="status" className="text-sm text-muted-foreground">
          Saving configuration…
        </p>
      )}
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(open) => {
          if (!open) setPending(null)
        }}
        title={title}
        description={pending ? changeDescription(pending) : ''}
        confirmLabel="Confirm change"
        destructive={pending?.action !== 'platform.feature' || !pending.enabled}
        onConfirm={() => {
          if (pending && !busy) void save(pending)
        }}
      />
    </div>
  )
}
