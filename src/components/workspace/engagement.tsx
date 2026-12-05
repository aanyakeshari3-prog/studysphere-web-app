import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Megaphone, MessageSquare, X } from 'lucide-react'
import { api } from '@/lib/api'
import {
  engagementEndpoint as endpoint,
  ownerPostOptions,
} from '@/lib/phase-three-api'
import {
  supportCategories,
  type Banner,
  type ListResult,
  type SupportSummary,
} from '@/lib/phase-three'
import { SupportConversation } from '@/components/support-conversation'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

const post = (data: object) =>
  api<{ ok: boolean }>(endpoint, ownerPostOptions(data))

export function FeedbackForm() {
  const [category, setCategory] = useState<string>('feedback')
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const [revision, refresh] = useState(0)
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(
    null,
  )
  async function submit(event: FormEvent) {
    event.preventDefault()
    setPending(true)
    setNotice(null)
    try {
      await post({ action: 'support', data: { category, title, message } })
      refresh((value) => value + 1)
      setTitle('')
      setMessage('')
      setNotice({
        error: false,
        text: 'Your request was sent to the StudySphere owner.',
      })
    } catch (error) {
      setNotice({ error: true, text: (error as Error).message })
    } finally {
      setPending(false)
    }
  }

  return (
    <Card className="rounded-2xl shadow-soft">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 font-display text-lg">
          <MessageSquare className="size-5 text-primary" />
          Feedback & Support
        </CardTitle>
        <CardDescription>
          Share a suggestion or report an issue. The owner sees only what you
          submit here. Don’t include passwords, tokens, notes, file contents, or
          AI conversations.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3 text-sm"
          onSubmit={(event) => void submit(event)}
        >
          <label className="grid gap-1">
            Category
            <select
              className="h-9 rounded-md border bg-background px-3"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              {supportCategories.map((key, index) => (
                <option key={key} value={key}>
                  {['Feedback', 'Bug report', 'Account help', 'Other'][index]}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            Subject
            <Input
              required
              minLength={3}
              maxLength={140}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="grid gap-1">
            Message
            <Textarea
              required
              minLength={3}
              maxLength={4000}
              rows={4}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
          </label>
          {notice && (
            <p
              role={notice.error ? 'alert' : 'status'}
              className={notice.error ? 'text-destructive' : 'text-success'}
            >
              {notice.text}
            </p>
          )}
          <Button disabled={pending}>
            {pending ? 'Sending…' : 'Send to support'}
          </Button>
        </form>
        <SupportRequests revision={revision} />
      </CardContent>
    </Card>
  )
}

function SupportRequests({ revision }: { revision: number }) {
  const [page, setPage] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const [selected, select] = useState<SupportSummary | null>(null)
  const [result, setResult] = useState<{
    key: string
    data?: ListResult<SupportSummary>
    error?: string
  } | null>(null)
  const key = `${revision}:${refresh}:${page}`
  const current = result?.key === key ? result : null
  const reload = () => setRefresh((value) => value + 1)
  useEffect(() => {
    const abort = new AbortController()
    void api<ListResult<SupportSummary>>(
      `${endpoint}?view=support&page=${page}`,
      { signal: abort.signal },
    )
      .then((data) => {
        if (!abort.signal.aborted) setResult({ key, data })
      })
      .catch((error: Error) => {
        if (!abort.signal.aborted) setResult({ key, error: error.message })
      })
    return () => abort.abort()
  }, [key, page])

  return (
    <section
      className="mt-5 space-y-3 border-t pt-4"
      aria-label="Your support requests"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Your support requests</h3>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!current}
          onClick={reload}
        >
          Refresh requests
        </Button>
      </div>
      {!current && (
        <Skeleton aria-label="Loading support requests" className="h-12" />
      )}
      {current?.error && (
        <p role="alert" className="text-sm text-destructive">
          {current.error}
        </p>
      )}
      {current?.data &&
        (current.data.rows.length ? (
          <ul className="divide-y rounded-lg border px-3">
            {current.data.rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="font-semibold break-words">{row.title}</p>
                  <p className="text-xs text-muted-foreground capitalize">
                    {row.status.replaceAll('-', ' ')} ·{' '}
                    <time dateTime={row.updated_at}>
                      {new Date(row.updated_at).toLocaleDateString()}
                    </time>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {row.unread && (
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                      Unread reply
                    </span>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Open ${row.title}`}
                    onClick={() => select(row)}
                  >
                    Open conversation
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            No support requests on this page.
          </p>
        ))}
      {(page > 1 || current?.data?.more) && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span>Page {page}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!current?.data?.more}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
      {selected && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              select(null)
              reload()
            }
          }}
        >
          <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto p-4 sm:max-w-xl sm:p-6">
            <DialogHeader className="pr-6">
              <DialogTitle className="wrap-anywhere">{selected.title}</DialogTitle>
              <DialogDescription>
                Messages between you and the StudySphere Owner.
              </DialogDescription>
            </DialogHeader>
            <SupportConversation id={selected.id} />
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}

function AnnouncementBanner({
  banner,
  remove,
}: {
  banner: Banner
  remove: () => void
}) {
  const element = useRef<HTMLElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (
      banner.seen ||
      !element.current ||
      typeof IntersectionObserver === 'undefined'
    )
      return
    const observer = new IntersectionObserver((entries) => {
      if (
        document.visibilityState !== 'visible' ||
        !entries.some((entry) => entry.isIntersecting)
      )
        return
      observer.disconnect()
      void post({ action: 'seen', id: banner.id }).catch(() => {})
    })
    observer.observe(element.current)
    return () => observer.disconnect()
  }, [banner.id, banner.seen])

  async function dismiss() {
    setPending(true)
    setError('')
    try {
      await post({ action: 'dismiss', id: banner.id })
      remove()
    } catch (error) {
      setError((error as Error).message)
      setPending(false)
    }
  }
  return (
    <article
      ref={element}
      className="flex items-start gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3"
    >
      <Megaphone
        className="mt-0.5 size-5 shrink-0 text-primary"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold break-words">{banner.title}</h2>
        <p className="mt-1 text-sm break-words whitespace-pre-wrap text-muted-foreground">
          {banner.message}
        </p>
        {error && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
      <Button
        size="icon-sm"
        variant="ghost"
        disabled={pending}
        aria-label={`Dismiss ${banner.title}`}
        onClick={() => void dismiss()}
      >
        <X />
      </Button>
    </article>
  )
}

const unexpired = (banner: Banner) =>
  !banner.expires_at || Date.parse(banner.expires_at) > Date.now()
export function AnnouncementBanners() {
  const [rows, setRows] = useState<Banner[]>([])
  const dismissed = useRef(new Set<string>())
  useEffect(() => {
    const controller = new AbortController()
    let refreshing = false
    async function refresh() {
      if (document.visibilityState === 'hidden' || refreshing) return
      refreshing = true
      try {
        const result = await api<{ rows: Banner[] }>(endpoint, {
          signal: controller.signal,
        })
        if (!controller.signal.aborted)
          setRows(
            result.rows.filter(
              (row) => unexpired(row) && !dismissed.current.has(row.id),
            ),
          )
      } catch {
        if (!controller.signal.aborted) setRows([])
      } finally {
        refreshing = false
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 120000)
    window.addEventListener('focus', refresh)
    return () => {
      controller.abort()
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  useEffect(() => {
    const next = Math.min(
      ...rows.flatMap((row) =>
        row.expires_at ? [Date.parse(row.expires_at)] : [],
      ),
    )
    if (!Number.isFinite(next) || next - Date.now() >= 2147483647) return
    const timer = window.setTimeout(
      () => setRows((current) => current.filter(unexpired)),
      Math.max(0, next - Date.now()) + 1,
    )
    return () => clearTimeout(timer)
  }, [rows])
  if (!rows.length) return null
  return (
    <section aria-label="StudySphere announcements" className="mb-5 space-y-2">
      {rows.map((banner) => (
        <AnnouncementBanner
          key={banner.id}
          banner={banner}
          remove={() => {
            dismissed.current.add(banner.id)
            setRows((current) => current.filter((row) => row.id !== banner.id))
          }}
        />
      ))}
    </section>
  )
}
