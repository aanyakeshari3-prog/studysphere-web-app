// @vitest-environment node
import type { Context } from '@netlify/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  measure: vi.fn(),
  evaluateAlerts: vi.fn(),
  evaluateOwnerAlerts: vi.fn(),
  getSettings: vi.fn(),
  list: vi.fn(),
}))
vi.mock('@netlify/identity', () => ({ getSettings: mocks.getSettings }))
vi.mock('@netlify/blobs', () => ({ getStore: () => ({ list: mocks.list }) }))
vi.mock('../../netlify/lib/admin-core', () => ({
  pool: () => ({ query: mocks.query }),
}))
vi.mock('../../netlify/lib/monitoring', () => ({
  environment: () => 'test-context',
  measure: mocks.measure,
  evaluateAlerts: mocks.evaluateAlerts,
}))
vi.mock('../../netlify/lib/owner-alerts', () => ({
  evaluateOwnerAlerts: mocks.evaluateOwnerAlerts,
}))

import monitorHealth, {
  config,
} from '../../netlify/functions/monitor-health.mts'

const url = 'https://studysphere.test'
const invoke = () =>
  monitorHealth(new Request(url), { site: { url } } as Context)

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 204 })),
  )
  mocks.query.mockResolvedValue({ rows: [{ bytes: 5 }] })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('runs the existing evaluators on the 15-minute schedule using environment-scoped AI data', async () => {
  expect(config.schedule).toBe('*/15 * * * *')
  expect((await invoke()).status).toBe(204)
  expect(mocks.query).toHaveBeenCalledWith(
    expect.stringContaining("environment=$1 AND category='ai'"),
    ['test-context'],
  )
  expect(mocks.evaluateAlerts).toHaveBeenCalledOnce()
  expect(mocks.evaluateOwnerAlerts).toHaveBeenCalledOnce()
})

it('records a failed probe, logs failed stages without exception text, and still runs both evaluators', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.getSettings.mockRejectedValue(new Error('raw probe exception'))
  mocks.measure.mockImplementation(async ({ feature }) => {
    if (feature === 'storage-inventory')
      throw new Error('raw telemetry exception')
  })
  mocks.evaluateAlerts.mockRejectedValue(new Error('raw evaluator exception'))
  expect((await invoke()).status).toBe(500)
  expect(mocks.measure).toHaveBeenCalledWith(
    expect.objectContaining({ feature: 'authentication', status: 'failure' }),
    { strict: true },
  )
  expect(warn.mock.calls).toEqual([['Health probe failed: authentication']])
  expect(error.mock.calls).toEqual([
    ['Health monitor stage failed: storage inventory'],
    ['Health monitor stage failed: operational alert evaluation'],
  ])
  expect(mocks.evaluateOwnerAlerts).toHaveBeenCalledOnce()
})
