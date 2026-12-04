import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { AnnouncementBanners, FeedbackForm } from './engagement'

const { api } = vi.hoisted(() => ({ api: vi.fn() }))
vi.mock('@/lib/api', () => ({ api }))
beforeEach(() => {
  api.mockReset()
})

it('submits feedback with only explicitly entered text', async () => {
  api.mockImplementation(async (url: string) =>
    url.includes('?') ? { rows: [], more: false } : { ok: true },
  )
  const user = userEvent.setup()
  render(<FeedbackForm />)
  await user.selectOptions(screen.getByLabelText('Category'), 'bug')
  await user.type(screen.getByLabelText('Subject'), 'Calendar display')
  await user.type(screen.getByLabelText('Message'), 'The toolbar is too narrow')
  await user.click(screen.getByRole('button', { name: 'Send to support' }))
  expect(await screen.findByText(/Your request was sent/)).toHaveTextContent(
    'Your request was sent',
  )
  expect(api).toHaveBeenCalledWith(
    '/api/engagement',
    expect.objectContaining({
      body: JSON.stringify({
        action: 'support',
        data: {
          category: 'bug',
          title: 'Calendar display',
          message: 'The toolbar is too narrow',
        },
      }),
    }),
  )
})

it('opens an unread support conversation, records its read cursor, and sends a follow-up', async () => {
  const created_at = '2026-12-04T12:00:00Z'
  const summary = {
    id: 'thread',
    title: 'Calendar help',
    status: 'in-progress',
    updated_at: created_at,
    unread: true,
  }
  api.mockImplementation(async (url: string) => {
    if (url.includes('view=support-thread'))
      return {
        request: { ...summary, message: 'My question', created_at },
        rows: [
          {
            id: 3,
            sender: 'owner',
            message: 'Try the weekly view',
            created_at,
          },
        ],
        more: false,
      }
    if (url.includes('view=support')) return { rows: [summary], more: false }
    return { ok: true }
  })
  const user = userEvent.setup()
  render(<FeedbackForm />)
  expect(await screen.findByText('Unread reply')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Open Calendar help' }))
  expect(await screen.findByText('Try the weekly view')).toBeVisible()
  expect(screen.getByText('Owner', { exact: true })).toBeVisible()
  expect(api).toHaveBeenCalledWith(
    '/api/engagement',
    expect.objectContaining({
      body: JSON.stringify({
        action: 'support-read',
        data: { id: 'thread', through: 3 },
      }),
    }),
  )
  await user.type(screen.getByLabelText('Follow-up message'), 'That worked!')
  await user.click(screen.getByRole('button', { name: 'Send reply' }))
  expect(api).toHaveBeenCalledWith(
    '/api/engagement',
    expect.objectContaining({
      body: JSON.stringify({
        action: 'support-reply',
        data: { id: 'thread', message: 'That worked!' },
      }),
    }),
  )
  await waitFor(() =>
    expect(screen.getByLabelText('Follow-up message')).toHaveValue(''),
  )
})

it('omits expired banners and persists dismissal of a visible one', async () => {
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('visible')
  api
    .mockResolvedValueOnce({
      rows: [
        {
          id: 'expired',
          title: 'Expired banner',
          message: 'Old copy',
          expires_at: new Date(Date.now() - 10000).toISOString(),
          seen: false,
        },
        {
          id: 'live',
          title: 'Live banner',
          message: 'New copy',
          expires_at: null,
          seen: true,
        },
      ],
    })
    .mockResolvedValueOnce({ ok: true })
  render(<AnnouncementBanners />)
  expect(await screen.findByText('Live banner')).toBeVisible()
  expect(screen.queryByText('Expired banner')).not.toBeInTheDocument()
  await userEvent.click(
    screen.getByRole('button', { name: 'Dismiss Live banner' }),
  )
  await waitFor(() =>
    expect(screen.queryByText('Live banner')).not.toBeInTheDocument(),
  )
  expect(api).toHaveBeenLastCalledWith(
    '/api/engagement',
    expect.objectContaining({
      body: JSON.stringify({ action: 'dismiss', id: 'live' }),
    }),
  )
  visibility.mockRestore()
})
