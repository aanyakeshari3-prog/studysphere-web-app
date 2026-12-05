import { HttpError, pool } from './admin-core'
import { transaction, type Client } from './phase-three'
import {
  defaultResources,
  resourceSchema,
  usageWindow,
} from '../../src/lib/resource-policy'

export const resourceKey = 'resource_policy:v1'
export async function readResources(
  db: Client | ReturnType<typeof pool> = pool(),
  recover = false,
) {
  const { rows } = await db.query(
    'SELECT value FROM admin_state WHERE key=$1',
    [resourceKey],
  )
  if (!rows.length) return { value: defaultResources, updatedAt: null }
  const policy = resourceSchema.safeParse(rows[0].value?.value)
  if (!policy.success || typeof rows[0].value.updatedAt !== 'string') {
    if (recover) return { value: defaultResources, updatedAt: 'invalid' }
    throw new HttpError(
      503,
      'Resource configuration is unavailable. Please contact the Owner.',
    )
  }
  return { value: policy.data, updatedAt: rows[0].value.updatedAt as string }
}

export async function lockResources(db: Client) {
  await db.query(
    "SELECT pg_advisory_xact_lock(hashtext('studysphere-resource-policy'))",
  )
}

async function sharedResources(db: Client) {
  await db.query(
    "SELECT pg_advisory_xact_lock_shared(hashtext('studysphere-resource-policy'))",
  )
  return (await readResources(db)).value
}

async function take(
  db: Client | ReturnType<typeof pool>,
  key: string,
  limit: number,
  expires: string,
) {
  const result = await db.query(
    `INSERT INTO admin_rate_limits(key,count,expires_at) VALUES($1,1,$2)
    ON CONFLICT(key) DO UPDATE SET count=admin_rate_limits.count+1
    WHERE $3=0 OR admin_rate_limits.count<$3 RETURNING count`,
    [key, expires, limit],
  )
  return result.rows.length > 0
}

const apiKey = (minute: number, id: string) => `resource-api:${minute}:${id}`
export async function checkWorkspaceRate(
  id: string,
  db: Client | ReturnType<typeof pool> = pool(),
) {
  const { value } = await readResources(db)
  if (!value.apiPerMinute) return
  const minute = Math.floor(Date.now() / 60_000)
  if (
    !(await take(
      db,
      apiKey(minute, id),
      value.apiPerMinute,
      new Date((minute + 2) * 60_000).toISOString(),
    ))
  )
    throw new HttpError(
      429,
      'Workspace request limit reached. Please try again next minute.',
    )
}

const aiKey = (period: string, bucket: string, id?: string) =>
  `resource-ai:${period}:${bucket}:${id ? `user:${id}` : 'all'}`

export async function reserveAiRequest(id: string, existing?: Client) {
  await transaction(async (db) => {
    const policy = await sharedResources(db)
    const now = new Date()
    for (const period of ['day', 'month'] as const) {
      const { bucket, end } = usageWindow(period, now)
      const current = period === policy.aiPeriod
      if (
        !(await take(
          db,
          aiKey(period, bucket, id),
          current ? policy.aiPerUser : 0,
          end,
        ))
      )
        throw new HttpError(
          429,
          `Your AI request quota is reached. It resets at ${end}.`,
        )
      if (
        !(await take(
          db,
          aiKey(period, bucket),
          current ? policy.aiGlobal : 0,
          end,
        ))
      )
        throw new HttpError(
          429,
          `The StudySphere AI request quota is reached. It resets at ${end}.`,
        )
    }
  }, existing)
}

export async function storageBytes(
  db: Client | ReturnType<typeof pool>,
  id?: string,
) {
  const { rows } = await db.query(
    `SELECT COALESCE(sum(size),0)::text AS bytes FROM documents${id ? ' WHERE user_id=$1' : ''}`,
    id ? [id] : [],
  )
  return Number(rows[0].bytes)
}

export async function resourceUsage(id?: string, recover = false) {
  return transaction(async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const configuration = await readResources(db, recover)
    const { bucket, end } = usageWindow(
      configuration.value.aiPeriod,
      new Date(),
    )
    if (configuration.updatedAt === 'invalid')
      return { ...configuration, resetsAt: null, usage: null }
    if (
      id &&
      !(
        await db.query(
          "SELECT id FROM admin_accounts WHERE id=$1 AND status<>'deleted'",
          [id],
        )
      ).rows.length
    )
      throw new HttpError(404, 'Account not found.')
    const keys = [
      aiKey(configuration.value.aiPeriod, bucket),
      ...(id
        ? [
            aiKey(configuration.value.aiPeriod, bucket, id),
            apiKey(Math.floor(Date.now() / 60_000), id),
          ]
        : []),
    ]
    const counts = await db.query(
      'SELECT key,count FROM admin_rate_limits WHERE key=ANY($1::text[])',
      [keys],
    )
    const count = (key: string) =>
      counts.rows.find((row: { key: string; count: number }) => row.key === key)
        ?.count ?? 0
    return {
      ...configuration,
      resetsAt: end,
      usage: {
        ai: count(keys[0]),
        storage: await storageBytes(db),
        ...(id
          ? {
              userAi: count(keys[1]),
              userStorage: await storageBytes(db, id),
              userApi: configuration.value.apiPerMinute ? count(keys[2]) : null,
            }
          : {}),
      },
    }
  })
}
