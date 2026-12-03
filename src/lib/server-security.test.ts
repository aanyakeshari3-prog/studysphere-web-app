// @vitest-environment node
import { PgDialect } from 'drizzle-orm/pg-core'
import { vi, it, expect, beforeEach } from 'vitest'
const { user, query, insert, update, set, policyQuery, mockDb, aiCreate } =
  vi.hoisted(() => {
    const query = vi.fn()
    const insert = vi.fn()
    const update = vi.fn()
    const set = vi.fn().mockImplementation(() => ({
      where: () => ({ returning: update }),
    }))
    const policyQuery = vi.fn()
    const mockDb = {
      select: () => ({ from: () => ({ where: query }) }),
      insert: () => ({ values: () => ({ onConflictDoNothing: insert }) }),
      update: () => ({ set }),
      transaction: async (
        fn: (tx: unknown) => Promise<unknown>,
      ): Promise<unknown> => fn(mockDb),
    }
    return {
      user: vi.fn(),
      query,
      insert,
      update,
      set,
      policyQuery,
      aiCreate: vi.fn(),
      mockDb,
    }
  })
vi.mock('@netlify/database', () => ({
  getDatabase: () => ({
    pool: {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      connect: async () => ({
        query: policyQuery,
        release: vi.fn(),
      }),
    },
  }),
}))
vi.mock('@netlify/identity', () => ({ getUser: user }))
vi.mock('../../db/index', () => ({ database: () => mockDb }))
vi.mock('openai', () => {
  class APIError extends Error {
    status = 429
  }
  return {
    default: class {
      static APIError = APIError
      chat = { completions: { create: aiCreate } }
    },
  }
})
import workspace from '../../netlify/functions/workspace.mts'
import documents from '../../netlify/functions/documents.mts'
import ai from '../../netlify/functions/study-ai.mts'
beforeEach(() => {
  vi.clearAllMocks()
  query.mockResolvedValue([])
  policyQuery.mockResolvedValue({ rows: [] })
  user.mockResolvedValue(null)
})
it('rejects anonymous reads, uploads, saves and AI requests before accessing storage', async () => {
  for (const handler of [workspace, documents, ai]) {
    const response = await handler(
      new Request('https://study.test/api/test', {
        method: 'POST',
        body: '{}',
      }),
    )
    expect(response.status).toBe(401)
  }
  expect(query).not.toHaveBeenCalled()
  expect(insert).not.toHaveBeenCalled()
  expect(aiCreate).not.toHaveBeenCalled()
})
it('scopes database reads to the authenticated account and disables caching', async () => {
  user.mockResolvedValue({ id: 'student-one' })
  query.mockResolvedValue([])
  const response = await workspace(
    new Request('https://study.test/api/workspace?userId=someone-else'),
  )
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toContain('no-store')
  // SQL condition is generated using the verified account, never the URL's claimed owner.
  const condition = query.mock.calls[0][0]
  expect(
    JSON.stringify(new PgDialect().sqlToQuery(condition).params),
  ).toContain('student-one')
  expect(
    JSON.stringify(new PgDialect().sqlToQuery(condition).params),
  ).not.toContain('someone-else')
})
function emptyWorkspace() {
  return {
    tasks: [],
    notes: [],
    subjects: [],
    classes: [],
    focusSessions: [],
    notebooks: [],
    cards: [],
    activities: [],
    prefs: {
      displayName: '',
      theme: 'light',
      sidebarCollapsed: false,
      dailyFocusGoal: 4,
    },
  }
}

it('rejects stale revision writes instead of overwriting a newer workspace', async () => {
  user.mockResolvedValue({ id: 'student-one' })
  update.mockResolvedValue([])
  const response = await workspace(
    new Request('https://study.test/api/workspace', {
      method: 'PUT',
      body: JSON.stringify({
        data: emptyWorkspace(),
        revision: 3,
        workspaceProjection: '',
      }),
    }),
  )
  expect(response.status).toBe(409)
})
it('rejects cross-origin mutations', async () => {
  user.mockResolvedValue({ id: 'student-one' })
  for (const handler of [workspace, documents, ai]) {
    const response = await handler(
      new Request('https://study.test/api/test', {
        method: handler === workspace ? 'PUT' : 'POST',
        headers: { origin: 'https://other.test' },
        body: '{}',
      }),
    )
    expect(response.status).toBe(403)
  }
})
it('reports AI failure without returning fake study content', async () => {
  user.mockResolvedValue({ id: 'student-one' })
  aiCreate.mockRejectedValue(new Error('Unavailable'))
  const response = await ai(
    new Request('https://study.test/api/study-ai', {
      method: 'POST',
      body: JSON.stringify({
        action: 'Summarize',
        content: 'Mitosis produces two cells.',
      }),
    }),
  )
  expect(response.status).toBe(503)
  expect(await response.json()).toHaveProperty('error')
})
it('passes actual source text to the AI provider', async () => {
  user.mockResolvedValue({ id: 'student-one' })
  aiCreate.mockResolvedValue({
    choices: [
      { message: { content: 'Two genetically identical cells result.' } },
    ],
  })
  const response = await ai(
    new Request('https://study.test/api/study-ai', {
      method: 'POST',
      body: JSON.stringify({
        action: 'Summarize',
        content: 'Mitosis produces two genetically identical daughter cells.',
      }),
    }),
  )
  expect(response.status).toBe(200)
  expect(aiCreate.mock.calls[0][0].messages[1].content).toContain(
    'Mitosis produces two genetically identical daughter cells.',
  )
})

it('does not disclose another account document even with a supplied document ID', async () => {
  user.mockResolvedValue({ id: 'student-one' })
  query.mockResolvedValue([])
  const response = await documents(
    new Request('https://study.test/api/documents?id=other-private-file'),
  )
  expect(response.status).toBe(404)
  const params = new PgDialect().sqlToQuery(query.mock.calls[0][0]).params
  expect(params).toContain('student-one')
  expect(params).toContain('other-private-file')
})

function configure(features: Record<string, { enabled: boolean }>) {
  policyQuery.mockImplementation(async (sql: string) => ({
    rows: sql.startsWith('SELECT value')
      ? [
          {
            value: {
              version: 'initial',
              features,
              maintenance: {
                enabled: false,
                message: '',
                startsAt: null,
                endsAt: null,
              },
            },
          },
        ]
      : [],
  }))
}

it('blocks disabled document operations and AI provider calls before storage or inference', async () => {
  user.mockResolvedValue({ id: 'student-one' })
  configure({ documents: { enabled: false }, ai: { enabled: false } })
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    const response = await documents(
      new Request('https://study.test/api/documents?id=file&download=1', {
        method,
      }),
    )
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toMatchObject({
      code: 'feature_disabled',
    })
  }
  const summarize = () =>
    new Request('https://study.test/api/study-ai', {
      method: 'POST',
      body: JSON.stringify({ action: 'Summarize', content: 'Study notes' }),
    })
  expect((await ai(summarize())).status).toBe(503)
  expect(aiCreate).not.toHaveBeenCalled()
  expect(query).not.toHaveBeenCalled()
  configure({ flashcards: { enabled: false } })
  expect(
    (
      await ai(
        new Request('https://study.test/api/study-ai', {
          method: 'POST',
          body: JSON.stringify({
            action: 'Flashcards',
            content: 'Study notes',
          }),
        }),
      )
    ).status,
  ).toBe(503)
  expect(aiCreate).not.toHaveBeenCalled()
  aiCreate.mockResolvedValue({ choices: [{ message: { content: 'Summary' } }] })
  expect((await ai(summarize())).status).toBe(200)
})

it('redacts disabled workspace slices, rejects writes to them, and restores preserved data', async () => {
  user.mockResolvedValue({ id: 'student-one' })
  const stored = {
    ...emptyWorkspace(),
    notes: [{ id: 'n', content: 'Preserved note' }],
    notebooks: [{ id: 'b', title: 'Preserved notebook' }],
    cards: [{ id: 'c', front: 'Preserved card' }],
    tasks: [{ id: 't', title: 'Preserved task' }],
  }
  query.mockResolvedValue([{ revision: 3, data: stored }])
  configure({
    notes: { enabled: false },
    flashcards: { enabled: false },
    tasks: { enabled: false },
  })
  const url = 'https://study.test/api/workspace'
  const projection = 'notes,notebooks,cards,tasks'
  const read = await workspace(new Request(url))
  await expect(read.json()).resolves.toMatchObject({
    data: emptyWorkspace(),
    platform: { workspaceProjection: projection },
  })
  const save = (data: unknown, workspaceProjection: string) =>
    workspace(
      new Request(url, {
        method: 'PUT',
        body: JSON.stringify({ revision: 3, data, workspaceProjection }),
      }),
    )
  expect((await save(emptyWorkspace(), '')).status).toBe(409)
  const attempted = {
    ...emptyWorkspace(),
    notebooks: [{ id: 'new', title: 'Forbidden', parentId: '', subjectId: '' }],
  }
  expect((await save(attempted, projection)).status).toBe(503)
  expect(set).not.toHaveBeenCalled()
  update.mockResolvedValue([{ revision: 4 }])
  const visible = {
    ...emptyWorkspace(),
    prefs: { ...emptyWorkspace().prefs, theme: 'dark' },
  }
  expect((await save(visible, projection)).status).toBe(200)
  expect(set.mock.calls[0]?.[0]).toMatchObject({
    data: { ...stored, prefs: visible.prefs },
  })
  configure({})
  const restored = await workspace(new Request(url))
  await expect(restored.json()).resolves.toMatchObject({ data: stored })
  expect((await save(visible, projection)).status).toBe(409)
})
