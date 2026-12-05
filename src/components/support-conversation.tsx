import { useEffect, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import {
  engagementEndpoint,
  ownerEndpoint,
  ownerPostOptions,
} from '@/lib/phase-three-api'
import type { SupportThreadData } from '@/lib/phase-three'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'

export function SupportConversation({
  id,
  owner = false,
}: {
  id: string
  owner?: boolean
}) {
  const endpoint = owner ? ownerEndpoint : engagementEndpoint
  const url = `${endpoint}?view=support-thread&id=${encodeURIComponent(id)}`
  const [thread, setThread] = useState<SupportThreadData | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [revision, refresh] = useState(0)

  useEffect(() => {
    const abort = new AbortController()
    async function load() {
      try {
        const result = await api<SupportThreadData>(url, {
          signal: abort.signal,
        })
        if (abort.signal.aborted) return
        setThread(result)
        await api(endpoint, {
          ...ownerPostOptions({
            action: 'support-read',
            data: { id, through: result.rows[0]?.id ?? 0 },
          }),
          signal: abort.signal,
        })
      } catch (error) {
        if (!abort.signal.aborted) setError((error as Error).message)
      } finally {
        if (!abort.signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => abort.abort()
  }, [endpoint, id, revision, url])

  function reload() {
    setError('')
    setLoading(true)
    refresh((value) => value + 1)
  }

  async function loadOlder() {
    const before = thread?.rows.at(-1)?.id
    if (!before) return
    setError('')
    setLoading(true)
    try {
      const older = await api<SupportThreadData>(`${url}&before=${before}`)
      setThread(
        (current) =>
          current && {
            ...current,
            rows: [...current.rows, ...older.rows],
            more: older.more,
          },
      )
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setLoading(false)
    }
  }

  async function send(event: FormEvent) {
    event.preventDefault()
    setError('')
    setSending(true)
    try {
      await api(
        endpoint,
        ownerPostOptions({
          action: 'support-reply',
          data: { id, message: draft.trim() },
        }),
      )
      setDraft('')
      toast.success('Reply sent')
      reload()
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setSending(false)
    }
  }

  const messages = thread && [
    { ...thread.request, id: 0, sender: 'student' },
    ...[...thread.rows].reverse(),
  ]

  return (
    <section aria-label="Support conversation" className="grid grid-cols-1 gap-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="font-semibold">Conversation</h3>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={loading || sending}
          onClick={reload}
        >
          Refresh conversation
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!thread && loading && (
        <Skeleton aria-label="Loading conversation" className="h-24" />
      )}
      {thread && messages && (
        <>
          <ol className="grid gap-2">
            {messages.map((message, index) => (
              <li key={message.id}>
                {index === 1 && thread.more && (
                  <Button
                    className="mb-2"
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loading || sending}
                    onClick={() => void loadOlder()}
                  >
                    Load older replies
                  </Button>
                )}
                <div
                  className={`rounded-lg border p-3 ${message.sender === 'owner' ? 'bg-primary/5' : 'bg-muted/50'}`}
                >
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs">
                    <span className="font-semibold">
                      {message.sender === 'owner'
                        ? owner
                          ? 'You (Owner)'
                          : 'Owner'
                        : owner
                          ? 'Student'
                          : 'You'}
                    </span>
                    <time
                      className="text-muted-foreground"
                      dateTime={message.created_at}
                    >
                      {new Date(message.created_at).toLocaleString()}
                    </time>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap wrap-anywhere">
                    {message.message}
                  </p>
                </div>
              </li>
            ))}
          </ol>
          <form className="grid gap-2" onSubmit={(event) => void send(event)}>
            <label className="grid gap-1">
              {owner ? 'Reply visible to the student' : 'Follow-up message'}
              <Textarea
                required
                minLength={3}
                maxLength={4000}
                rows={3}
                value={draft}
                disabled={sending}
                onChange={(event) => setDraft(event.target.value)}
              />
            </label>
            <Button
              className="justify-self-end"
              disabled={loading || sending || draft.trim().length < 3}
            >
              {sending ? 'Sending…' : 'Send reply'}
            </Button>
          </form>
        </>
      )}
    </section>
  )
}
