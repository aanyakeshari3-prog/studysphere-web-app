import {
  defaultGovernance,
  governanceSchema,
} from '../../src/lib/resource-policy'
import { HttpError, pool } from './admin-core'
import type { Client } from './phase-three'

export const governanceKey = 'governance_policy:v1'
export async function readGovernance(
  db: Client | ReturnType<typeof pool> = pool(),
  recover = false,
) {
  const { rows } = await db.query(
    'SELECT value FROM admin_state WHERE key=$1',
    [governanceKey],
  )
  if (!rows.length) return { value: defaultGovernance, updatedAt: null }
  const policy = governanceSchema.safeParse(rows[0].value?.value)
  if (!policy.success || typeof rows[0].value.updatedAt !== 'string') {
    if (recover) return { value: defaultGovernance, updatedAt: 'invalid' }
    throw new HttpError(
      503,
      'Retention configuration is unavailable. No retention cleanup was run.',
    )
  }
  return { value: policy.data, updatedAt: rows[0].value.updatedAt as string }
}

export async function savePolicy(db: Client, key: string, value: unknown) {
  await db.query(
    'INSERT INTO admin_state(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    [key, JSON.stringify({ value, updatedAt: new Date().toISOString() })],
  )
}
