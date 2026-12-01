import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { it, expect, vi } from 'vitest'
import { Reports } from './reports'
import { type Report, type ReportRow } from '@/lib/phase-three'

const { api } = vi.hoisted(() => ({ api: vi.fn() }))
vi.mock('@/lib/api', () => ({ api }))

it('prints a generated report only after authorizing the displayed range', async () => {
  const current: ReportRow = {
    series: 'current',
    summary: true,
    start: '2026-11-01T00:00:00.000Z',
    end: '2026-12-01T00:00:00.000Z',
    registrations: 4,
    active: 3,
    returning: null,
    ai_requests: null,
    ai_tokens: null,
    estimated_usd: null,
    priced_requests: null,
    storage_bytes: null,
    api_errors: null,
    errors: null,
    api_p95_ms: null,
    features: { notes: 2 },
  }
  const report: Report = {
    group: 'week',
    retainedSince: '2026-09-02T00:00:00.000Z',
    rows: [
      current,
      { ...current, summary: false },
      {
        ...current,
        series: 'previous',
        start: '2026-10-02T00:00:00.000Z',
        end: current.start,
      },
      {
        ...current,
        series: 'previous',
        summary: false,
        start: '2026-10-02T00:00:00.000Z',
        end: current.start,
      },
    ],
  }
  api
    .mockResolvedValueOnce(report)
    .mockRejectedValueOnce(new Error('Owner access required.'))
    .mockResolvedValueOnce({ ok: true })
  const print = vi.spyOn(window, 'print').mockImplementation(() => {})
  const user = userEvent.setup()
  render(<Reports />)
  expect(
    screen.queryByRole('button', { name: 'Print / Save as PDF' }),
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Generate report' }))
  expect(
    await screen.findByRole('heading', {
      name: 'StudySphere analytics report',
    }),
  ).toBeVisible()
  expect(
    screen.getByRole('table', { name: 'Period summary (UTC, end exclusive)' }),
  ).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Print / Save as PDF' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Owner access required.',
  )
  expect(print).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Print / Save as PDF' }))
  await waitFor(() => expect(print).toHaveBeenCalledOnce())
  expect(api).toHaveBeenLastCalledWith(
    '/api/owner-operations?range=custom&from=2026-11-01&to=2026-11-30&group=week',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ action: 'print' }),
    }),
  )
  print.mockRestore()
})
