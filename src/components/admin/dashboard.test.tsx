import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, it, expect, vi } from 'vitest'
const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  signOut: vi.fn(),
  updatePrefs: vi.fn(),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/lib/api', () => ({ api: mocks.api }))
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ signOut: mocks.signOut }) }))
vi.mock('@/lib/store', () => ({
  useStore: () => ({
    prefs: { theme: 'light' },
    updatePrefs: mocks.updatePrefs,
  }),
}))
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }))
import { AdminDashboard } from './dashboard'
beforeEach(() => {
  vi.resetAllMocks()
  window.history.replaceState(null, '', '/')
})
it('shows access rejection without rendering administrative data', async () => {
  window.history.replaceState(null, '', '/admin?section=control-center')
  mocks.api.mockRejectedValue(new Error('Administrator access required.'))
  render(<AdminDashboard />)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Administrator access required.',
  )
  expect(
    screen.queryByRole('button', { name: 'Sync accounts' }),
  ).not.toBeInTheDocument()
})
it('renders empty real analytics and sends date and user filters to the API', async () => {
  mocks.api.mockImplementation(async (url: string) => {
    if (url.includes('view=me'))
      return {
        id: 'owner',
        role: 'owner',
        name: 'Owner',
        email: 'owner@example.test',
      }
    if (url.includes('view=users')) return { rows: [], total: 0 }
    return {
      stats: { total_users: 0 },
      days: [],
      features: [],
      recent: [],
      sync: null,
    }
  })
  render(<AdminDashboard />)
  expect(await screen.findByText('Registered users')).toBeInTheDocument()
  expect(screen.getAllByText('No recorded data for this period.')).toHaveLength(
    2,
  )
  await userEvent.selectOptions(screen.getByLabelText('Report date range'), '7')
  await waitFor(() =>
    expect(
      mocks.api.mock.calls.some(
        ([url]) => url.includes('view=overview') && url.includes('range=7'),
      ),
    ).toBe(true),
  )
  await userEvent.click(screen.getByRole('button', { name: 'User management' }))
  expect(
    await screen.findByText('No records match these filters.'),
  ).toBeInTheDocument()
  await userEvent.selectOptions(
    screen.getByLabelText('Account filter'),
    'suspended',
  )
  await waitFor(() =>
    expect(
      mocks.api.mock.calls.some(
        ([url]) =>
          url.includes('view=users') && url.includes('filter=suspended'),
      ),
    ).toBe(true),
  )
})

it('lets the Owner review and confirm a feature change from the Control Center', async () => {
  window.history.replaceState(null, '', '/admin?section=control-center')
  let enabled = true
  mocks.api.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.includes('view=me'))
      return { id: 'owner', role: 'owner', name: 'Owner' }
    if (url.includes('view=control-center'))
      return {
        configuration: {
          version: 'initial',
          features: { notes: { enabled } },
          maintenance: {
            enabled: false,
            message: '',
            startsAt: null,
            endsAt: null,
          },
        },
        invalid: false,
        maintenanceStatus: 'off',
        recent: [],
      }
    if (
      url === '/api/owner-operations' &&
      init?.method === 'POST' &&
      JSON.parse(String(init.body)).action === 'platform.feature'
    ) {
      enabled = JSON.parse(String(init.body)).enabled
    }
    return { ok: true }
  })
  render(<AdminDashboard />)
  expect(
    await screen.findByRole('heading', { name: 'Owner Control Center' }),
  ).toBeInTheDocument()
  await userEvent.click(
    await screen.findByRole('button', { name: 'Disable Notes & notebooks' }),
  )
  expect(screen.getByRole('dialog')).toHaveTextContent(
    'Existing data is not deleted',
  )
  await userEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
  expect(
    await screen.findByRole('button', { name: 'Enable Notes & notebooks' }),
  ).toBeInTheDocument()
  expect(mocks.api).toHaveBeenCalledWith(
    '/api/owner-operations',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        action: 'platform.feature',
        version: 'initial',
        feature: 'notes',
        enabled: false,
      }),
    }),
  )
  await userEvent.click(screen.getByLabelText('Enable maintenance'))
  fireEvent.change(screen.getByLabelText(/Starts at/), {
    target: { value: '2030-01-03T10:15' },
  })
  fireEvent.change(screen.getByLabelText(/Ends at/), {
    target: { value: '2030-01-03T10:45' },
  })
  await userEvent.click(
    screen.getByRole('button', { name: 'Review maintenance change' }),
  )
  expect(screen.getByRole('dialog')).toHaveTextContent('UTC')
  await userEvent.click(screen.getByRole('button', { name: 'Confirm change' }))
  expect(mocks.api).toHaveBeenCalledWith(
    '/api/owner-operations',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        action: 'platform.maintenance',
        version: 'initial',
        maintenance: {
          enabled: true,
          message: '',
          startsAt: '2030-01-03T10:15:00Z',
          endsAt: '2030-01-03T10:45:00Z',
        },
      }),
    }),
  )
})

it('does not show or fetch controls for a delegated admin deep link', async () => {
  window.history.replaceState(null, '', '/admin?section=control-center')
  mocks.api.mockImplementation(async (url: string) =>
    url.includes('view=me')
      ? { id: 'admin', role: 'admin', name: 'Admin' }
      : { ok: true },
  )
  render(<AdminDashboard />)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Owner access required.',
  )
  expect(
    screen.queryByRole('button', { name: 'Owner Control Center' }),
  ).not.toBeInTheDocument()
  expect(
    mocks.api.mock.calls.some(([url]) => url.includes('owner-operations')),
  ).toBe(false)
})
