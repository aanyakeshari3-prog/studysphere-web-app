// @vitest-environment node
import { readdir, readFile } from 'node:fs/promises'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  query: vi.fn(),
  connect: vi.fn(),
  deleteUser: vi.fn(),
  deleteBlob: vi.fn(),
}))
vi.mock('@netlify/identity', () => ({
  getUser: mocks.user,
  admin: { deleteUser: mocks.deleteUser },
}))
vi.mock('@netlify/blobs', () => ({
  getStore: () => ({
    async *list() {
      yield { blobs: [{ key: 'fixture-student/fixture-document' }] }
    },
    delete: mocks.deleteBlob,
  }),
}))
vi.mock('@netlify/database', () => ({
  getDatabase: () => ({ pool: { query: mocks.query, connect: mocks.connect } }),
}))

import ownerOperations from '../../netlify/functions/owner-operations.mts'
import engagement from '../../netlify/functions/engagement.mts'
import platformStatus from '../../netlify/functions/platform-status.mts'
import sessionEvent from '../../netlify/functions/session-event.mts'
import adminApi from '../../netlify/functions/admin.mts'
import adminPolicy from '../../netlify/functions/admin-policy.mts'
import privacy from '../../netlify/functions/privacy.mts'
import retention from '../../netlify/functions/admin-retention.mts'
import {
  checkWorkspaceRate,
  reserveAiRequest,
} from '../../netlify/lib/resource-controls'
import {
  defaultGovernance,
  defaultResources,
  matchesUploadType,
  usageWindow,
} from './resource-policy'
import { reportBuckets, reportSelection } from '../../netlify/lib/admin-reports'
import { reportPdf } from '../../netlify/lib/report-pdf'
import { errorIncrease } from '../../netlify/lib/owner-alerts'
import { environment } from '../../netlify/lib/monitoring'

const owner = { id: 'fixture-owner' }
const student = {
  id: 'fixture-student',
  roles: ['owner'],
  userMetadata: { role: 'owner' },
}
const admin = { id: 'fixture-admin' }
const origin = 'https://studysphere.test'
const request = (path: string, payload?: object, source = origin) =>
  new Request(
    origin + path,
    payload
      ? {
          method: 'POST',
          headers: { origin: source, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      : undefined,
  )
const ownerRequest = (query: string, payload?: object) =>
  ownerOperations(request(`/api/owner-operations?${query}`, payload))

describe('Phase 3A authorization and calculations', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubEnv('STUDYSPHERE_OWNER_USER_ID', owner.id)
    mocks.query.mockResolvedValue({ rows: [] })
    mocks.user.mockResolvedValue(null)
  })

  it('rejects anonymous sessions before reading features or exporting', async () => {
    expect((await ownerRequest('view=alerts')).status).toBe(401)
    expect((await ownerRequest('range=7', { action: 'csv' })).status).toBe(401)
    expect((await ownerRequest('range=7', { action: 'pdf' })).status).toBe(401)
    expect((await engagement(request('/api/engagement'))).status).toBe(401)
    expect(
      mocks.query.mock.calls.every(([sql]) =>
        sql.startsWith('INSERT INTO monitor_'),
      ),
    ).toBe(true)
  })

  it('uses UTC calendar windows and validates allowed upload signatures', () => {
    const now = new Date('2026-12-31T23:59:59Z')
    expect(usageWindow('day', now)).toEqual({
      bucket: '2026-12-31',
      end: '2027-01-01T00:00:00.000Z',
    })
    expect(usageWindow('month', now)).toEqual({
      bucket: '2026-12-01',
      end: '2027-01-01T00:00:00.000Z',
    })
    const text = new TextEncoder().encode('Study notes\n')
    expect(matchesUploadType('txt', text)).toBe(true)
    expect(matchesUploadType('pdf', text)).toBe(false)
    expect(
      matchesUploadType(
        'png',
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      ),
    ).toBe(true)
  })

  it('keeps platform controls, alerts and report exports Owner-only', async () => {
    for (const identity of [student, admin]) {
      mocks.user.mockResolvedValue(identity)
      mocks.query.mockImplementation(async (sql: string) => ({
        rows: sql.startsWith('SELECT id,role,status')
          ? [
              {
                role: identity === admin ? 'admin' : 'student',
                status: 'active',
              },
            ]
          : sql.includes('INSERT INTO admin_rate_limits')
            ? [{ count: 1 }]
            : [],
      }))
      mocks.connect.mockResolvedValue({ query: mocks.query, release: vi.fn() })
      for (const view of [
        'control-center',
        'alerts',
        'alerts-unread',
        ...(identity === student
          ? ['support', 'support-thread', 'announcements']
          : []),
      ])
        expect((await ownerRequest(`view=${view}&role=owner`)).status).toBe(403)
      for (const action of [
        'platform.feature',
        'platform.maintenance',
        'platform.restore',
        'rule',
        'alert',
        'evaluate',
        ...(identity === student
          ? [
              'support',
              'support-reply',
              'support-read',
              'save-announcement',
              'archive-announcement',
            ]
          : []),
        'report',
        'csv',
        'pdf',
        'print',
      ])
        expect((await ownerRequest('', { action })).status).toBe(403)
    }
  })

  it('creates a readable PDF even when no measurements are available', async () => {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const pdf = getDocument({
      data: new TextEncoder().encode(
        reportPdf(
          {
            rows: [],
            group: 'week',
            retainedSince: '2026-09-01T00:00:00Z',
          },
          new Date('2026-12-05T12:00:00Z'),
        ),
      ),
      useSystemFonts: true,
    })
    try {
      const doc = await pdf.promise
      const pages = await Promise.all(
        Array.from({ length: doc.numPages }, async (_, index) => {
          const page = await doc.getPage(index + 1)
          const { items } = await page.getTextContent()
          return items
            .flatMap((item) => ('str' in item ? [item.str] : []))
            .join(' ')
        }),
      )
      expect(pages.join(' ')).toContain('Generated: 2026-12-05 12:00 UTC')
      expect(pages.join(' ')).toContain('Selected range: Unavailable')
      expect(pages.join(' ')).toContain('No feature actions recorded')
      expect(pages.join(' ')).toContain('N/A')
    } finally {
      await pdf.destroy()
    }
  })

  it('denies suspended owners and cross-origin authenticated mutations', async () => {
    mocks.user.mockResolvedValue(owner)
    mocks.query.mockResolvedValue({
      rows: [{ role: 'student', status: 'suspended' }],
    })
    expect((await ownerRequest('view=alerts')).status).toBe(403)
    mocks.query.mockResolvedValue({
      rows: [{ role: 'student', status: 'active' }],
    })
    expect(
      (
        await ownerOperations(
          request(
            '/api/owner-operations',
            { action: 'print' },
            'https://unrelated.test',
          ),
        )
      ).status,
    ).toBe(403)
    expect(mocks.connect).not.toHaveBeenCalled()
  })

  it('builds contiguous UTC buckets with Monday weeks and equal comparison dates', () => {
    const buckets = reportBuckets(
      '2026-11-27T00:00:00Z',
      '2026-12-03T00:00:00Z',
      'week',
    )
    expect(
      buckets
        .filter((row) => row.series === 'current' && !row.summary)
        .map((row) => row.start.slice(0, 10)),
    ).toEqual(['2026-11-27', '2026-11-30'])
    expect(
      buckets.find((row) => row.series === 'previous' && row.summary)?.start,
    ).toBe('2026-11-21T00:00:00.000Z')
    expect(
      reportBuckets('2026-10-31T00:00:00Z', '2026-12-03T00:00:00Z', 'month')
        .filter((row) => row.series === 'current' && !row.summary)
        .map((row) => row.end.slice(0, 10)),
    ).toEqual(['2026-11-01', '2026-12-01', '2026-12-03'])
    expect(() =>
      reportSelection(
        new URLSearchParams('range=custom&from=2025-02-30&to=2025-03-01'),
      ),
    ).toThrow('Invalid calendar date')
    expect(errorIncrease(4, 0)).toBe(0)
    expect(errorIncrease(6, 0)).toBe(Infinity)
    expect(errorIncrease(6, 4)).toBe(50)
  })
})

type TestDatabase = {
  exec: (sql: string) => Promise<unknown>
  query: (
    sql: string,
    params?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[] }>
  close: () => Promise<void>
}
const postgresModule = process.env.PHASE3_TEST_POSTGRES_MODULE
describe.skipIf(!postgresModule)('Phase 3A with migrated PostgreSQL', () => {
  let db: TestDatabase
  beforeAll(async () => {
    const { PGlite } = (await import(postgresModule!)) as {
      PGlite: new () => TestDatabase
    }
    db = new PGlite()
    const migrations = new URL(
      '../../netlify/database/migrations/',
      import.meta.url,
    )
    for (const migration of (await readdir(migrations)).sort())
      await db.exec(
        await readFile(
          new URL(`${migration}/migration.sql`, migrations),
          'utf8',
        ),
      )
  }, 30000)
  afterAll(async () => {
    await db?.close()
  })
  beforeEach(async () => {
    vi.resetAllMocks()
    vi.stubEnv('STUDYSPHERE_OWNER_USER_ID', owner.id)
    mocks.user.mockResolvedValue(owner)
    mocks.query.mockImplementation((sql: string, params?: unknown[]) =>
      db.query(sql, params),
    )
    mocks.connect.mockResolvedValue({ query: mocks.query, release: vi.fn() })
    await db.exec(`TRUNCATE admin_accounts, admin_state, admin_audit, admin_rate_limits, monitor_events, monitor_issues,
      activity_events, announcements, announcement_receipts, support_requests, support_messages, privacy_requests, documents, workspaces`)
    await db.query(
      `INSERT INTO admin_accounts(id,role,registered_at,last_active)
      VALUES ($1,'student',now(),now()),($2,'student',now()-interval '1 day',null),($3,'admin',now()-interval '12 days',now())`,
      [owner.id, student.id, admin.id],
    )
  })

  it('enforces delegated permissions and protects the designated Owner', async () => {
    const action = (id: string, role: string) =>
      adminApi(
        request('/api/admin', { action: 'role', id, role, confirmation: id }),
      )
    const view = (section: string) =>
      adminApi(request(`/api/admin?view=${section}`))
    expect((await action(owner.id, 'student')).status).toBe(403)
    expect((await action(student.id, 'owner')).status).toBe(400)
    expect((await action(student.id, 'support')).status).toBe(200)
    mocks.user.mockResolvedValue(student)
    expect((await ownerRequest('view=support')).status).toBe(200)
    expect((await ownerRequest('view=announcements')).status).toBe(403)
    expect((await view('audit')).status).toBe(403)
    expect((await view('analytics')).status).toBe(403)
    expect((await action(student.id, 'admin')).status).toBe(403)
    expect(
      (await adminPolicy(request('/api/admin-policy?view=governance'))).status,
    ).toBe(403)
    mocks.user.mockResolvedValue(owner)
    expect((await action(student.id, 'analyst')).status).toBe(200)
    mocks.user.mockResolvedValue(student)
    expect((await view('analytics')).status).toBe(200)
    expect((await view('events')).status).toBe(403)
    expect((await view('users')).status).toBe(403)
    expect((await ownerRequest('view=support')).status).toBe(403)
    expect(
      (await adminPolicy(request('/api/admin-policy?view=limits'))).status,
    ).toBe(200)
    expect(
      (
        await adminPolicy(
          request(`/api/admin-policy?view=limits&user=${admin.id}`),
        )
      ).status,
    ).toBe(403)
    mocks.user.mockResolvedValue(admin)
    expect((await ownerRequest('view=announcements')).status).toBe(200)
    expect((await view('audit')).status).toBe(200)
    expect((await action(student.id, 'admin')).status).toBe(403)
    expect(
      (
        await adminPolicy(
          request('/api/admin-policy', {
            action: 'limits',
            value: defaultResources,
            version: null,
            confirmation: 'CONFIRM',
          }),
        )
      ).status,
    ).toBe(403)
    mocks.user.mockResolvedValue(owner)
    const found = await (
      await view('audit&q=account.role&status=success')
    ).json()
    expect(found.rows).toHaveLength(2)
    expect(found.rows[0]).toMatchObject({
      admin_id: owner.id,
      target_id: student.id,
      action: 'account.role',
    })
  })

  it('counts admitted requests, rolls back rejected AI reservations, and rejects stale quota edits', async () => {
    const save = (value: typeof defaultResources, version: string | null) =>
      adminPolicy(
        request('/api/admin-policy', {
          action: 'limits',
          value,
          version,
          confirmation: 'CONFIRM',
        }),
      )
    const limits = {
      ...defaultResources,
      aiGlobal: 2,
      aiPerUser: 1,
      apiPerMinute: 1,
    }
    expect((await save(limits, null)).status).toBe(200)
    expect((await save(defaultResources, null)).status).toBe(409)
    await reserveAiRequest(student.id)
    await expect(reserveAiRequest(student.id)).rejects.toMatchObject({
      status: 429,
    })
    await reserveAiRequest(admin.id)
    await expect(reserveAiRequest(owner.id)).rejects.toMatchObject({
      status: 429,
    })
    await db.query(
      'INSERT INTO documents(id,user_id,name,type,size) VALUES($1,$2,$3,$4,20)',
      ['fixture-document', student.id, 'private.txt', 'text/plain'],
    )
    await checkWorkspaceRate(student.id)
    await expect(checkWorkspaceRate(student.id)).rejects.toMatchObject({
      status: 429,
    })
    const usage = await (
      await adminPolicy(request(`/api/admin-policy?user=${student.id}`))
    ).json()
    expect(usage).toMatchObject({
      value: limits,
      usage: { ai: 2, userAi: 1, storage: 20, userStorage: 20, userApi: 1 },
    })
    expect(JSON.stringify(usage)).not.toContain('private.txt')
    expect(
      (await save({ ...limits, aiPeriod: 'month' }, usage.updatedAt)).status,
    ).toBe(200)
    const month = await (
      await adminPolicy(request(`/api/admin-policy?user=${owner.id}`))
    ).json()
    expect(month.usage).toMatchObject({ ai: 2, userAi: 0, storage: 20 })
  })

  it('keeps exports self-only and requires approved and confirmed deletion', async () => {
    const privacyRequest = (input?: object) =>
      privacy(request('/api/privacy', input))
    const review = (id: string, decision: string) =>
      adminPolicy(
        request('/api/admin-policy', {
          action: 'review',
          id,
          decision,
          confirmation: 'CONFIRM',
        }),
      )
    const deletion = (id: string, confirmation: string) =>
      adminApi(
        request('/api/admin', {
          action: 'delete',
          id: student.id,
          confirmation,
          privacyRequestId: id,
        }),
      )
    await db.query('INSERT INTO workspaces(user_id,data) VALUES($1,$2)', [
      student.id,
      JSON.stringify({ notes: ['student private note'] }),
    ])
    mocks.user.mockResolvedValue(student)
    const { id: exportId } = await (
      await privacyRequest({ action: 'export' })
    ).json()
    expect((await privacyRequest({ action: 'export' })).status).toBe(409)
    expect(
      (await privacyRequest({ action: 'download', id: exportId })).status,
    ).toBe(404)
    expect((await privacyRequest({ action: 'deletion' })).status).toBe(400)
    const { id: deletionId } = await (
      await privacyRequest({
        action: 'deletion',
        confirmation: 'REQUEST DELETION',
      })
    ).json()
    mocks.user.mockResolvedValue(owner)
    expect(
      (
        await privacyRequest({
          action: 'deletion',
          confirmation: 'REQUEST DELETION',
        })
      ).status,
    ).toBe(403)
    expect((await deletion(deletionId, student.id)).status).toBe(409)
    const adminQueue = await (
      await adminPolicy(request('/api/admin-policy?view=governance'))
    ).json()
    expect(adminQueue.rows).toHaveLength(2)
    expect(JSON.stringify(adminQueue)).not.toContain('student private note')
    expect((await review(exportId, 'approved')).status).toBe(200)
    expect((await review(deletionId, 'approved')).status).toBe(200)
    expect((await deletion(deletionId, 'wrong')).status).toBe(400)
    expect(
      (await privacyRequest({ action: 'download', id: exportId })).status,
    ).toBe(404)
    mocks.user.mockResolvedValue(student)
    expect(
      await (await privacyRequest({ action: 'download', id: exportId })).json(),
    ).toMatchObject({ workspace: { notes: ['student private note'] } })
    expect(
      (await privacyRequest({ action: 'cancel', id: deletionId })).status,
    ).toBe(200)
    mocks.user.mockResolvedValue(owner)
    expect((await deletion(deletionId, student.id)).status).toBe(409)
    expect((await db.query('SELECT user_id FROM workspaces')).rows).toEqual([
      { user_id: student.id },
    ])
    const auditRows = (
      await db.query('SELECT action FROM admin_audit')
    ).rows.map((row) => row.action)
    expect(auditRows).toEqual(
      expect.arrayContaining([
        'privacy.export.requested',
        'privacy.export.approved',
        'privacy.export.generated',
        'privacy.deletion.cancelled',
        'request.delete',
      ]),
    )
    expect(mocks.deleteUser).not.toHaveBeenCalled()
    mocks.user.mockResolvedValue(student)
    const { id: approvedId } = await (
      await privacyRequest({
        action: 'deletion',
        confirmation: 'REQUEST DELETION',
      })
    ).json()
    mocks.user.mockResolvedValue(owner)
    expect((await review(approvedId, 'approved')).status).toBe(200)
    mocks.deleteUser.mockRejectedValueOnce(new Error('Identity unavailable'))
    expect((await deletion(approvedId, student.id)).status).toBe(503)
    expect(
      (
        await db.query('SELECT status FROM admin_accounts WHERE id=$1', [
          student.id,
        ])
      ).rows,
    ).toEqual([{ status: 'deleting' }])
    expect((await deletion(approvedId, student.id)).status).toBe(200)
    expect(mocks.deleteUser).toHaveBeenCalledWith(student.id)
    expect(mocks.deleteBlob).toHaveBeenCalledWith(
      'fixture-student/fixture-document',
    )
    expect(
      (
        await db.query('SELECT status FROM privacy_requests WHERE id=$1', [
          approvedId,
        ])
      ).rows,
    ).toEqual([{ status: 'completed' }])
    expect((await db.query('SELECT user_id FROM workspaces')).rows).toEqual([])
  })

  it('expires ordinary records but keeps protected security evidence and private data', async () => {
    const save = (days: number) =>
      adminPolicy(
        request('/api/admin-policy', {
          action: 'retention',
          value: {
            ...defaultGovernance,
            activityDays: days,
            privacyVersion: '2026-12',
          },
          version: null,
          confirmation: 'CONFIRM',
        }),
      )
    expect((await save(30)).status).toBe(400)
    expect((await save(120)).status).toBe(200)
    await db.exec(`INSERT INTO activity_events(id,type,feature,status,created_at) VALUES
      ('normal','visited','notes','success',now()-interval '130 days'),
      ('recent','visited','notes','success',now()-interval '100 days'),
      ('security','login.failed','authentication','failure',now()-interval '130 days');
      INSERT INTO admin_audit(id,admin_id,action,result,created_at) VALUES
      ('audit-normal','actor','admin.login','success',now()-interval '400 days'),
      ('audit-critical','actor','privacy.deletion.completed','success',now()-interval '400 days');
      INSERT INTO workspaces(user_id,data) VALUES('student','{}')`)
    expect((await retention()).status).toBe(204)
    expect(
      (await db.query('SELECT id FROM activity_events ORDER BY id')).rows,
    ).toEqual([{ id: 'recent' }, { id: 'security' }])
    expect(
      (await db.query("SELECT id FROM admin_audit WHERE id LIKE 'audit-%'"))
        .rows,
    ).toEqual([{ id: 'audit-critical' }])
    expect(
      (await db.query('SELECT count(*)::int AS count FROM workspaces')).rows,
    ).toEqual([{ count: 1 }])
  })

  it('saves versioned platform controls and audits successes, rejected writes, and rollback', async () => {
    const configuration = async () =>
      (await (await ownerRequest('view=control-center')).json()).configuration
    const enable = (version: string, enabled: boolean) =>
      ownerRequest('', {
        action: 'platform.feature',
        version,
        feature: 'documents',
        enabled,
      })
    expect((await configuration()).version).toBe('initial')
    expect(
      (
        await ownerOperations(
          request(
            '/api/owner-operations',
            {
              action: 'platform.feature',
              version: 'initial',
              feature: 'documents',
              enabled: false,
            },
            'https://unrelated.test',
          ),
        )
      ).status,
    ).toBe(403)
    expect((await enable('initial', false)).status).toBe(200)
    expect((await enable('initial', true)).status).toBe(409)
    const saved = await configuration()
    expect(saved.features.documents).toMatchObject({
      enabled: false,
      updatedBy: owner.id,
    })
    mocks.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("'success'") && sql.includes('INSERT INTO admin_audit'))
        throw new Error('Audit write failed')
      return db.query(sql, params)
    })
    expect((await enable(saved.version, true)).status).toBe(503)
    expect(await configuration()).toEqual(saved)
    mocks.query.mockImplementation((sql: string, params?: unknown[]) =>
      db.query(sql, params),
    )
    expect((await enable(saved.version, true)).status).toBe(200)
    const { recent } = await (await ownerRequest('view=control-center')).json()
    expect(recent).toHaveLength(4)
    expect(
      recent.filter((event: { result: string }) => event.result === 'success'),
    ).toHaveLength(2)
    for (const event of recent)
      expect(event).toMatchObject({
        admin_id: owner.id,
        action: 'platform.feature',
        metadata: { feature: 'documents' },
      })
  })

  it('enforces the UTC maintenance window and keeps the Owner recovery route available', async () => {
    const start = Date.now() + 300_000
    const end = start + 900_000
    const maintenance = {
      enabled: true,
      message: 'StudySphere is updating.',
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(end).toISOString(),
    }
    const mutation = {
      action: 'platform.maintenance',
      version: 'initial',
      maintenance,
    }
    expect(
      (
        await ownerRequest('', {
          ...mutation,
          maintenance: { ...maintenance, startsAt: '2026-12-05T10:00' },
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await ownerRequest('', {
          ...mutation,
          maintenance: { ...maintenance, endsAt: maintenance.startsAt },
        })
      ).status,
    ).toBe(400)
    expect((await ownerRequest('', mutation)).status).toBe(200)
    expect(
      (await (await ownerRequest('view=control-center')).json())
        .maintenanceStatus,
    ).toBe('scheduled')
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
    try {
      mocks.user.mockResolvedValue(student)
      const status = await platformStatus(request('/api/platform-status'))
      expect(status.headers.get('cache-control')).toContain('no-store')
      await expect(status.json()).resolves.toMatchObject({
        maintenance: { blocked: true, message: maintenance.message },
      })
      expect(
        (await sessionEvent(request('/api/session-event', {}))).status,
      ).toBe(503)
      expect((await engagement(request('/api/engagement'))).status).toBe(503)
      expect(
        (await engagement(request('/api/engagement', { action: 'seen' })))
          .status,
      ).toBe(503)
      mocks.user.mockResolvedValue(admin)
      expect((await adminApi(request('/api/admin?view=me'))).status).toBe(503)
      expect((await ownerRequest('view=control-center')).status).toBe(403)
      mocks.user.mockResolvedValue(owner)
      expect((await adminApi(request('/api/admin?view=me'))).status).toBe(200)
      expect(
        (await (await ownerRequest('view=control-center')).json())
          .maintenanceStatus,
      ).toBe('active')
      clock.mockReturnValue(end)
      mocks.user.mockResolvedValue(student)
      expect((await engagement(request('/api/engagement'))).status).toBe(200)
      mocks.user.mockResolvedValue(owner)
      const { maintenanceStatus, configuration } = await (
        await ownerRequest('view=control-center')
      ).json()
      expect(maintenanceStatus).toBe('ended')
      expect(
        (
          await ownerRequest('', {
            ...mutation,
            version: configuration.version,
            maintenance: { ...maintenance, enabled: false },
          })
        ).status,
      ).toBe(200)
    } finally {
      clock.mockRestore()
    }
    const { recent } = await (await ownerRequest('view=control-center')).json()
    expect(
      recent.filter((event: { result: string }) => event.result === 'success'),
    ).toHaveLength(2)
    expect(
      recent.filter((event: { result: string }) => event.result === 'failure'),
    ).toHaveLength(2)
    expect(JSON.stringify(recent)).not.toContain(maintenance.message)
  })

  it('keeps invalid configuration recoverable without weakening Owner authorization', async () => {
    await db.query(
      "INSERT INTO admin_state(key,value) VALUES('platform:operations','{\"unknown\":true}')",
    )
    const recovery = { action: 'platform.restore', version: 'invalid' }
    mocks.user.mockResolvedValue(student)
    expect((await engagement(request('/api/engagement'))).status).toBe(503)
    expect((await ownerRequest('', recovery)).status).toBe(403)
    mocks.user.mockResolvedValue(owner)
    const broken = await (await ownerRequest('view=control-center')).json()
    expect(broken).toMatchObject({
      invalid: true,
      maintenanceStatus: 'unavailable',
    })
    expect((await ownerRequest('', recovery)).status).toBe(200)
    const restored = await (await ownerRequest('view=control-center')).json()
    expect(restored).toMatchObject({
      invalid: false,
      maintenanceStatus: 'off',
      recent: [{ action: 'platform.restore', result: 'success' }],
    })
  })

  it('creates episodes with real measurements, deduplicates, resolves, and respects recovery and cooldown', async () => {
    const seed = (id: string) =>
      db.query(
        `INSERT INTO monitor_events(id,category,feature,status,environment)
      VALUES($1,'ai','summarize','success',$2)`,
        [id, environment()],
      )
    const due = () =>
      db.exec(
        `UPDATE admin_state SET value=value #- '{ai-usage,lastEvaluated}' WHERE key LIKE 'phase3:alert-rules:%'`,
      )
    const evaluate = () => ownerRequest('', { action: 'evaluate' })
    const alerts = async () =>
      (await (await ownerRequest('view=alerts')).json()).rows
    const change = (id: string, change: string) =>
      ownerRequest('', { action: 'alert', id, change })
    expect(
      (
        await ownerRequest('', {
          action: 'rule',
          data: {
            key: 'ai-usage',
            config: {
              enabled: true,
              threshold: 1,
              severity: 'critical',
              interval: 15,
              cooldown: 60,
            },
          },
        })
      ).status,
    ).toBe(200)
    await seed('ai-sample')
    expect((await evaluate()).status).toBe(200)
    const [first] = await alerts()
    expect(first).toMatchObject({
      rule_key: 'ai-usage',
      severity: 'critical',
      read_at: null,
      occurrences: 1,
    })
    expect(
      (await (await ownerRequest('view=alerts-unread')).json()).unread,
    ).toBe(1)
    await due()
    expect((await evaluate()).status).toBe(200)
    expect(await alerts()).toMatchObject([{ id: first.id, occurrences: 2 }])
    expect((await change(first.id, 'read')).status).toBe(200)
    expect((await change(first.id, 'unread')).status).toBe(200)
    expect((await change(first.id, 'resolve')).status).toBe(200)
    await due()
    await evaluate()
    expect(await alerts()).toMatchObject([
      { id: first.id, resolved_at: expect.any(String) },
    ])
    await db.exec("DELETE FROM monitor_events WHERE category='ai'")
    await due()
    await evaluate()
    await seed('ai-returned')
    await due()
    await evaluate()
    expect(await alerts()).toHaveLength(1)
    await db.exec(
      "UPDATE monitor_issues SET last_seen=now()-interval '2 hours',resolved_at=now()-interval '2 hours' WHERE rule_key='ai-usage'",
    )
    await due()
    await evaluate()
    const [second] = await alerts()
    expect(second.id).not.toBe(first.id)
    expect((await change(second.id, 'dismiss')).status).toBe(200)
    expect(
      (await (await ownerRequest('view=alerts&status=dismissed')).json())
        .rows[0].id,
    ).toBe(second.id)
  })

  it('separates support submissions from management and audits changes without message contents', async () => {
    mocks.user.mockResolvedValue(student)
    expect(
      (
        await engagement(
          request('/api/engagement', {
            action: 'support',
            data: {
              title: 'Calendar issue',
              message: 'The preview title is clipped',
              category: 'bug',
              priority: 'urgent',
            },
          }),
        )
      ).status,
    ).toBe(201)
    expect((await ownerRequest('view=support')).status).toBe(403)
    mocks.user.mockResolvedValue(owner)
    const [row] = (
      await (await ownerRequest('view=support&q=calendar&status=new')).json()
    ).rows
    expect(row).not.toHaveProperty('user_id')
    expect(row.priority).toBe('normal')
    const data = {
      id: row.id,
      revision: row.revision,
      status: 'in-progress',
      internalNote: 'Internal triage',
      category: 'bug',
      priority: 'high',
    }
    expect((await ownerRequest('', { action: 'support', data })).status).toBe(
      200,
    )
    expect((await ownerRequest('', { action: 'support', data })).status).toBe(
      409,
    )
    const result = await (
      await ownerRequest('view=support&status=in-progress&priority=high')
    ).json()
    expect(result.rows[0]).toMatchObject({
      status: 'in-progress',
      internal_note: 'Internal triage',
    })
    const audit = await db.query(
      "SELECT metadata FROM admin_audit WHERE action='support.update'",
    )
    expect(audit.rows).toEqual([
      {
        metadata: { status: 'in-progress', priority: 'high', category: 'bug' },
      },
    ])
  })

  it('scopes support conversations, tracks each side’s read cursor, and deletes replies with the request', async () => {
    const studentRequest = (query: string, payload?: object, source = origin) =>
      engagement(request(`/api/engagement?${query}`, payload, source))
    const submit = {
      action: 'support',
      data: {
        title: 'Support thread',
        message: 'My original report',
        category: 'bug',
      },
    }
    mocks.user.mockResolvedValue(student)
    expect((await studentRequest('', submit)).status).toBe(201)
    const studentList = async () =>
      (await (await studentRequest('view=support')).json()).rows
    const [summary] = await studentList()
    expect(summary).toMatchObject({ unread: false })
    expect(summary).not.toHaveProperty('user_id')
    const id = summary.id as string
    const thread = `view=support-thread&id=${id}`
    const reply = (message: string) => ({
      action: 'support-reply',
      data: { id, message, sender: 'owner' },
    })
    const read = (through: number) => ({
      action: 'support-read',
      data: { id, through },
    })

    mocks.user.mockResolvedValue(admin)
    expect(await studentList()).toEqual([])
    expect((await studentRequest(thread)).status).toBe(404)
    expect((await studentRequest('', reply('Can I access this?'))).status).toBe(
      404,
    )
    expect((await studentRequest('', read(0))).status).toBe(404)

    mocks.user.mockResolvedValue(owner)
    const ownerList = async () =>
      (await (await ownerRequest('view=support')).json()).rows
    const [ownerRow] = await ownerList()
    expect(ownerRow.unread).toBe(true)
    expect((await ownerRequest('', read(0))).status).toBe(200)
    expect((await ownerList())[0].unread).toBe(false)
    expect(
      (
        await ownerRequest('', {
          action: 'support',
          data: {
            id,
            revision: 0,
            category: 'bug',
            priority: 'normal',
            status: 'in-progress',
            internalNote: 'Private note',
          },
        })
      ).status,
    ).toBe(200)
    expect((await ownerRequest('', reply('First Owner reply'))).status).toBe(
      201,
    )

    mocks.user.mockResolvedValue(student)
    expect((await studentList())[0].unread).toBe(true)
    const firstThread = await (await studentRequest(thread)).json()
    expect(firstThread.request).toMatchObject({
      message: 'My original report',
      created_at: expect.any(String),
    })
    expect(firstThread.rows).toMatchObject([
      {
        sender: 'owner',
        message: 'First Owner reply',
        created_at: expect.any(String),
      },
    ])
    expect(JSON.stringify(firstThread)).not.toMatch(
      /internal_note|Private note|user_id/,
    )
    const first = firstThread.rows[0].id
    expect(
      (await studentRequest('', read(first), 'https://unrelated.test')).status,
    ).toBe(403)

    mocks.user.mockResolvedValue(owner)
    expect((await ownerRequest('', reply('Newer Owner reply'))).status).toBe(
      201,
    )
    mocks.user.mockResolvedValue(student)
    expect((await studentRequest('', read(first))).status).toBe(200)
    expect((await studentList())[0].unread).toBe(true)
    const latest = (await (await studentRequest(thread)).json()).rows[0].id
    expect((await studentRequest('', read(latest))).status).toBe(200)
    expect((await studentRequest('', read(first))).status).toBe(200)
    expect((await studentList())[0].unread).toBe(false)
    expect(
      (
        await (await studentRequest(`${thread}&before=${latest}`)).json()
      ).rows.map((row: { id: number }) => row.id),
    ).toEqual([first])
    expect((await studentRequest('', reply('Student follow-up'))).status).toBe(
      201,
    )
    expect((await studentList())[0].unread).toBe(false)

    mocks.user.mockResolvedValue(owner)
    expect((await ownerList())[0].unread).toBe(true)
    expect((await (await ownerRequest(thread)).json()).rows[0]).toMatchObject({
      sender: 'student',
      message: 'Student follow-up',
    })
    const audit = await db.query(
      "SELECT action,metadata FROM admin_audit WHERE target_id=$1 AND action IN ('support.submit','support.reply') ORDER BY created_at",
      [id],
    )
    expect(audit.rows).toEqual([
      { action: 'support.submit', metadata: {} },
      { action: 'support.reply', metadata: { sender: 'owner' } },
      { action: 'support.reply', metadata: { sender: 'owner' } },
      { action: 'support.reply', metadata: { sender: 'student' } },
    ])
    await db.query('DELETE FROM support_requests WHERE id=$1', [id])
    expect(
      (
        await db.query('SELECT id FROM support_messages WHERE request_id=$1', [
          id,
        ])
      ).rows,
    ).toEqual([])
  })

  it('publishes scheduled, targeted announcements, scopes receipts, and excludes expired or archived notices', async () => {
    const data = {
      title: 'Study space update',
      message: 'Scheduled notice',
      audience: 'groups',
      groups: ['student'],
      publishAt: new Date(Date.now() + 3600000).toISOString(),
      expiresAt: new Date(Date.now() + 7200000).toISOString(),
    }
    const save = (data: object) =>
      ownerRequest('', { action: 'save-announcement', data })
    const inbox = async () =>
      (await (await engagement(request('/api/engagement'))).json()).rows
    const draft = await save({ ...data, status: 'draft' })
    expect(draft.status).toBe(200)
    const { id } = await draft.json()
    expect(
      (
        await save({
          ...data,
          identity: { id, revision: 0 },
          status: 'published',
        })
      ).status,
    ).toBe(200)
    mocks.user.mockResolvedValue(student)
    expect(await inbox()).toEqual([])
    await db.query(
      "UPDATE announcements SET publish_at=now()-interval '1 minute' WHERE id=$1",
      [id],
    )
    expect(await inbox()).toMatchObject([{ id, seen: false }])
    mocks.user.mockResolvedValue(admin)
    expect(await inbox()).toEqual([])
    await engagement(request('/api/engagement', { action: 'seen', id }))
    mocks.user.mockResolvedValue(student)
    await engagement(request('/api/engagement', { action: 'seen', id }))
    await engagement(request('/api/engagement', { action: 'seen', id }))
    expect(await inbox()).toMatchObject([{ id, seen: true }])
    await engagement(request('/api/engagement', { action: 'dismiss', id }))
    expect(await inbox()).toEqual([])
    mocks.user.mockResolvedValue(owner)
    const { rows } = await (await ownerRequest('view=announcements')).json()
    expect(rows[0]).toMatchObject({ id, seen_count: 1, dismissed_count: 1 })
    const shown = await save({
      ...data,
      status: 'published',
      audience: 'all',
      publishAt: null,
    })
    const live = await shown.json()
    expect(await inbox()).toMatchObject([{ id: live.id }])
    await db.query(
      "UPDATE announcements SET expires_at=now()-interval '1 second' WHERE id=$1",
      [live.id],
    )
    expect(await inbox()).toEqual([])
    expect(
      (
        await ownerRequest('', {
          action: 'archive-announcement',
          data: { id: live.id, revision: 0 },
        })
      ).status,
    ).toBe(200)
    expect(
      (await (await ownerRequest('view=announcements&status=archived')).json())
        .rows,
    ).toMatchObject([{ id: live.id }])
  })

  it('calculates distinct user and telemetry metrics, exports CSV and PDF, and authorizes print', async () => {
    await db.query(
      `INSERT INTO activity_events(id,user_id,type,feature,status,created_at) VALUES
      ('prior',$1,'note.created','notes','success',date_trunc('day',now())-interval '1 hour'),
      ('repeat',$1,'note.created','notes','success',now()),('repeat2',$1,'task.completed','tasks','success',now()),
      ('new',$2,'note.created','notes','success',now())`,
      [student.id, owner.id],
    )
    await db.exec(`INSERT INTO monitor_events(id,category,feature,status,environment,duration_ms,http_status,bytes,provider,model,input_tokens,output_tokens,cached_tokens) VALUES
      ('metered','ai','summary','success','test',NULL,NULL,NULL,'openai','fixture-model',1000,300,200),
      ('unmetered','ai','summary','failure','test',NULL,NULL,NULL,'openai','fixture-model',NULL,NULL,NULL),
      ('api-ok','api','workspace','success','test',250,200,NULL,NULL,NULL,NULL,NULL,NULL),
      ('api-error','api','workspace','failure','test',300,503,NULL,NULL,NULL,NULL,NULL,NULL),
      ('inventory','health','storage-inventory','success','test',NULL,NULL,8500000000,NULL,NULL,NULL,NULL,NULL);
      INSERT INTO admin_state(key,value) VALUES('monitor_settings','{"pricing":[{"provider":"openai","model":"fixture-model","input":2,"cached":1,"output":4}]}')`)
    const response = await ownerRequest('range=1&group=day', {
      action: 'report',
    })
    expect(response.status).toBe(200)
    const report = await response.json()
    const [current] = report.rows
    expect(current).toMatchObject({
      summary: true,
      series: 'current',
      active: 2,
      returning: 1,
      ai_requests: 2,
      ai_tokens: 1300,
      priced_requests: 1,
      storage_bytes: 8500000000,
      api_errors: 1,
      errors: 2,
      api_p95_ms: 250,
      features: { notes: 2, tasks: 1 },
    })
    expect(current.estimated_usd).toBeCloseTo(0.003)
    const csv = await ownerRequest('range=1&group=day', { action: 'csv' })
    expect(csv.headers.get('content-type')).toContain('text/csv')
    expect(csv.headers.get('cache-control')).toContain('no-store')
    expect(await csv.text()).toContain('"8500000000"')
    const pdf = await ownerRequest('range=1&group=day', { action: 'pdf' })
    expect(pdf.status).toBe(200)
    expect(pdf.headers.get('content-type')).toBe('application/pdf')
    expect(pdf.headers.get('cache-control')).toContain('no-store')
    expect(pdf.headers.get('content-disposition')).toBe(
      'attachment; filename="studysphere-report.pdf"',
    )
    const body = await pdf.text()
    expect(body).toMatch(/^%PDF-/)
    for (const text of [
      'Period comparison',
      'Estimated AI cost',
      '8,500,000,000',
      '$0.003',
      'Feature usage',
      'notes',
      'Error and performance trends: previous period',
    ])
      expect(body).toContain(text)
    expect(body).not.toContain(student.id)
    expect(body).not.toContain(owner.id)
    expect(
      (await ownerRequest('range=1&group=day', { action: 'print' })).status,
    ).toBe(200)
    const audit = await db.query(
      "SELECT action FROM admin_audit WHERE action LIKE 'report.%' ORDER BY action",
    )
    expect(audit.rows).toEqual([
      { action: 'report.csv' },
      { action: 'report.generate' },
      { action: 'report.pdf' },
      { action: 'report.print' },
    ])
  })
})
