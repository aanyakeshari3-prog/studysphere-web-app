import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { api, exportJson } from '@/lib/api'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import type { PrivacyRow } from './admin/policy-sections'

type PrivacyData = {
  privacyVersion: string
  rows: PrivacyRow[]
  more: boolean
}

export function AccountPrivacy() {
  const [page, setPage] = useState(1),
    [version, reload] = useState(0)
  const [state, setState] = useState<{
    page: number
    version: number
    data?: PrivacyData
    error?: string
  }>()
  const [pending, setPending] = useState<{
    action: 'deletion' | 'cancel'
    id?: string
  }>()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    void api<PrivacyData>(`/api/privacy?page=${page}`, { signal: abort.signal })
      .then((data) => {
        if (!abort.signal.aborted) setState({ page, version, data })
      })
      .catch((error: Error) => {
        if (!abort.signal.aborted)
          setState({ page, version, error: error.message })
      })
    return () => abort.abort()
  }, [page, version])
  const current =
    state?.page === page && state.version === version ? state : undefined
  const data = current?.data
  async function update(
    action: 'export' | 'deletion' | 'cancel' | 'download',
    id?: string,
  ) {
    setBusy(true)
    try {
      const result = await api('/api/privacy', {
        method: 'POST',
        body: JSON.stringify({
          action,
          id,
          ...(action === 'deletion'
            ? { confirmation: 'REQUEST DELETION' }
            : {}),
        }),
      })
      if (action === 'download')
        exportJson(result, 'studysphere-account-export.json')
      toast.success(
        action === 'download'
          ? 'Export generated'
          : action === 'cancel'
            ? 'Request cancelled'
            : 'Request sent for review',
      )
      setPage(1)
      reload(version + 1)
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'The request could not be completed.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="rounded-2xl shadow-soft">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 font-display text-lg">
          <ShieldCheck className="size-5 text-primary" /> Account privacy
        </CardTitle>
        <CardDescription>
          Request an account export or deletion and track the Owner’s review. An
          export contains available cloud workspace data, account profile and
          document metadata. Download original files individually from
          Documents.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!current && (
          <p role="status" className="text-sm text-muted-foreground">
            Loading requests…
          </p>
        )}
        {current?.error && (
          <div className="flex items-center gap-2">
            <p role="alert" className="text-sm text-destructive">
              {current.error}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => reload(version + 1)}
            >
              Retry
            </Button>
          </div>
        )}
        {data && (
          <>
            <p className="text-sm text-muted-foreground">
              Privacy policy version:{' '}
              {data.privacyVersion || 'not published in StudySphere'}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void update('export')}
              >
                Request data export
              </Button>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => setPending({ action: 'deletion' })}
              >
                Request account deletion
              </Button>
            </div>
            {data.rows.length === 0 && (
              <p className="text-sm text-muted-foreground">No requests yet.</p>
            )}
            {data.rows.map((row) => (
              <article
                className="space-y-2 rounded-xl border p-3 text-sm"
                key={row.id}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="capitalize">{row.kind} request</strong>
                  <span className="rounded bg-muted px-2 py-0.5 capitalize">
                    {row.status}
                  </span>
                </div>
                <p className="text-muted-foreground">
                  Opened {new Date(row.created_at).toLocaleString()} · Updated{' '}
                  {new Date(row.updated_at).toLocaleString()}
                </p>
                <div className="flex flex-wrap gap-2">
                  {row.kind === 'export' &&
                    ['approved', 'completed'].includes(row.status) && (
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void update('download', row.id)}
                      >
                        Download account export
                      </Button>
                    )}
                  {['pending', 'approved'].includes(row.status) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        setPending({ action: 'cancel', id: row.id })
                      }
                    >
                      Cancel request
                    </Button>
                  )}
                </div>
              </article>
            ))}
            {(page > 1 || data.more) && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </Button>
                <span>Page {page}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!data.more}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </>
        )}
        <ConfirmDialog
          open={!!pending}
          onOpenChange={(open) => {
            if (!open) setPending(undefined)
          }}
          title={
            pending?.action === 'cancel'
              ? 'Cancel privacy request?'
              : 'Request account deletion?'
          }
          description={
            pending?.action === 'cancel'
              ? 'The Owner will no longer be able to process this request.'
              : 'Nothing is deleted now. The Owner reviews the request and must explicitly confirm any deletion. Download what you need before submitting.'
          }
          confirmLabel={
            pending?.action === 'cancel' ? 'Cancel request' : 'Submit request'
          }
          destructive={false}
          onConfirm={() => {
            if (pending) void update(pending.action, pending.id)
          }}
        />
      </CardContent>
    </Card>
  )
}
