import { z } from 'zod'
import {
  defaultMaintenanceMessage,
  featureIds,
  platformFeatures,
  workspaceFields,
  type MaintenanceSettings,
  type PlatformChange,
  type PlatformConfiguration,
  type PlatformFeature,
  type PlatformStatus,
} from '../../src/lib/platform-operations'
import { HttpError, pool } from './admin-core'
import { audit, reply, transaction, type Client } from './phase-three'

const configKey = 'platform:operations'
const defaultConfiguration: PlatformConfiguration = {
  version: 'initial',
  features: {},
  maintenance: {
    enabled: false,
    message: '',
    startsAt: null,
    endsAt: null,
  },
}
const iso = z.iso
  .datetime()
  .refine((value) => Number.isFinite(Date.parse(value)))
const maintenanceFields = z.strictObject({
  enabled: z.boolean(),
  message: z.string().trim().max(500),
  startsAt: iso.nullable(),
  endsAt: iso.nullable(),
})
const lastChangeFields = {
  updatedAt: iso.optional(),
  updatedBy: z.string().optional(),
}
const ordered = (value: MaintenanceSettings) =>
  !value.startsAt ||
  !value.endsAt ||
  Date.parse(value.startsAt) < Date.parse(value.endsAt)
const storedConfiguration = z.strictObject({
  version: z.union([z.literal('initial'), z.uuid()]),
  features: z.partialRecord(
    z.enum(featureIds),
    z.strictObject({ enabled: z.boolean(), ...lastChangeFields }),
  ),
  maintenance: maintenanceFields.extend(lastChangeFields).refine(ordered),
})
const version = z.union([z.literal('initial'), z.literal('invalid'), z.uuid()])
const platformMutation = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('platform.feature'),
    version,
    feature: z.enum(featureIds),
    enabled: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('platform.maintenance'),
    version,
    maintenance: maintenanceFields,
  }),
  z.strictObject({ action: z.literal('platform.restore'), version }),
])

const platformAction = z.enum([
  'platform.feature',
  'platform.maintenance',
  'platform.restore',
])

export function isPlatformChange(
  input: unknown,
): input is { action: PlatformChange['action'] } {
  return (
    !!input &&
    typeof input === 'object' &&
    'action' in input &&
    platformAction.safeParse(input.action).success
  )
}

type ReadConfiguration = {
  configuration: PlatformConfiguration
  invalid: boolean
}

function decode(row?: { value: unknown }): ReadConfiguration {
  if (!row) return { configuration: defaultConfiguration, invalid: false }
  const parsed = storedConfiguration.safeParse(row.value)
  return parsed.success
    ? { configuration: parsed.data, invalid: false }
    : {
        configuration: { ...defaultConfiguration, version: 'invalid' },
        invalid: true,
      }
}

async function readConfiguration(
  db: Client | ReturnType<typeof pool>,
  lock = false,
) {
  const { rows } = await db.query(
    `SELECT value FROM admin_state WHERE key=$1${lock ? ' FOR UPDATE' : ''}`,
    [configKey],
  )
  return decode(rows[0])
}

export function maintenanceState(value: MaintenanceSettings, now = Date.now()) {
  if (!value.enabled) return 'off'
  if (value.endsAt && now >= Date.parse(value.endsAt)) return 'ended'
  if (value.startsAt && now < Date.parse(value.startsAt)) return 'scheduled'
  return 'active'
}

type PolicyActor = { role: string }

export async function platformStatus(
  actor: PolicyActor,
  db: Client | ReturnType<typeof pool> = pool(),
): Promise<PlatformStatus> {
  const { configuration, invalid } = await readConfiguration(db)
  const { maintenance } = configuration
  const active = maintenanceState(maintenance) === 'active'
  const enabled = (id: PlatformFeature) =>
    configuration.features[id]?.enabled !== false
  const features = {
    ai: enabled('ai'),
    documents: enabled('documents'),
    notes: enabled('notes'),
    flashcards: enabled('flashcards'),
    tasks: enabled('tasks'),
  }
  return {
    features,
    workspaceProjection: workspaceFields
      .filter(
        (field) =>
          !(field === 'cards'
            ? features.flashcards
            : field === 'notebooks'
              ? features.notes
              : features[field]),
      )
      .join(','),
    maintenance: {
      blocked: invalid || (actor.role !== 'owner' && active),
      message: invalid
        ? 'StudySphere is temporarily unavailable while platform settings are being recovered.'
        : active
          ? maintenance.message || defaultMaintenanceMessage
          : '',
      endsAt: active && !invalid ? maintenance.endsAt : null,
    },
  }
}

export function platformRestriction(
  status: PlatformStatus,
  feature?: PlatformFeature,
) {
  if (status.maintenance.blocked)
    return reply(
      {
        error: status.maintenance.message,
        code: 'maintenance',
        platform: status,
      },
      503,
    )
  if (feature && !status.features[feature])
    return reply(
      {
        error: `${platformFeatures[feature].label} is temporarily unavailable.`,
        code: 'feature_disabled',
        platform: status,
      },
      503,
    )
  return null
}

export async function controlCenter() {
  const db = pool()
  const [{ configuration, invalid }, { rows }] = await Promise.all([
    readConfiguration(db),
    db.query(`SELECT id,admin_id,action,result,created_at,metadata FROM admin_audit
      WHERE action IN ('platform.feature','platform.maintenance','platform.restore')
      ORDER BY created_at DESC,id DESC LIMIT 10`),
  ])
  return {
    configuration,
    invalid,
    maintenanceStatus: invalid
      ? 'unavailable'
      : maintenanceState(configuration.maintenance),
    recent: rows,
  }
}

function changeMetadata(change: PlatformChange) {
  if (change.action === 'platform.feature')
    return {
      feature: change.feature,
      state: change.enabled ? 'enabled' : 'disabled',
    }
  return {
    state:
      change.action === 'platform.restore'
        ? 'defaults'
        : change.maintenance.enabled
          ? 'enabled'
          : 'disabled',
  }
}

export async function changePlatform(
  actor: string,
  input: { action: PlatformChange['action'] },
) {
  const parsed = platformMutation.safeParse(input)
  const metadata = parsed.success ? changeMetadata(parsed.data) : {}
  const target =
    parsed.success && parsed.data.action === 'platform.feature'
      ? parsed.data.feature
      : input.action === 'platform.maintenance'
        ? 'maintenance'
        : 'platform-configuration'
  try {
    if (!parsed.success)
      throw new HttpError(400, 'Check the configuration fields and UTC dates.')
    const change = parsed.data
    await transaction(async (client) => {
      await client.query(
        'INSERT INTO admin_state(key,value) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [configKey, JSON.stringify(defaultConfiguration)],
      )
      const { configuration, invalid } = await readConfiguration(client, true)
      if (change.version !== configuration.version)
        throw new HttpError(
          409,
          'Platform settings changed. Refresh and confirm again.',
        )
      if (invalid !== (change.action === 'platform.restore'))
        throw new HttpError(
          409,
          invalid
            ? 'Restore the invalid configuration before making changes.'
            : 'The current configuration does not need recovery.',
        )

      const now = new Date()
      const lastChange = { updatedAt: now.toISOString(), updatedBy: actor }
      const next = { ...configuration, version: crypto.randomUUID() }
      if (change.action === 'platform.feature') {
        next.features = {
          ...next.features,
          [change.feature]: { enabled: change.enabled, ...lastChange },
        }
      } else if (change.action === 'platform.maintenance') {
        const value = change.maintenance
        if (
          value.enabled &&
          (!ordered(value) ||
            (value.endsAt && Date.parse(value.endsAt) <= now.getTime()))
        )
          throw new HttpError(
            400,
            'The end must be in the future and after the start (UTC).',
          )
        next.maintenance = {
          ...(value.enabled
            ? value
            : { ...value, startsAt: null, endsAt: null }),
          ...lastChange,
        }
      } else {
        next.maintenance = {
          ...defaultConfiguration.maintenance,
          ...lastChange,
        }
      }
      await client.query('UPDATE admin_state SET value=$2 WHERE key=$1', [
        configKey,
        JSON.stringify(next),
      ])
      await audit(client, actor, change.action, target, { ...metadata })
    })
  } catch (error) {
    await pool()
      .query(
        "INSERT INTO admin_audit(id,admin_id,action,target_id,result,metadata) VALUES($1,$2,$3,$4,'failure',$5)",
        [
          crypto.randomUUID(),
          actor,
          input.action,
          target,
          JSON.stringify(metadata),
        ],
      )
      .catch(() => {})
    throw error
  }
}
