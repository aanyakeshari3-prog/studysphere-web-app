export const featureIds = [
  'ai',
  'documents',
  'notes',
  'flashcards',
  'tasks',
] as const
export type PlatformFeature = (typeof featureIds)[number]

export const platformFeatures = {
  ai: {
    label: 'AI Assistant',
    description:
      'Pause AI generation across StudySphere, including AI search expansion.',
  },
  documents: {
    label: 'Documents',
    description:
      'Pause listing, previews, downloads, uploads and edits. Originals stay private and intact.',
  },
  notes: {
    label: 'Notes & notebooks',
    description:
      'Hide and protect notes, notebooks, favorites and trash until re-enabled.',
  },
  flashcards: {
    label: 'Flashcards',
    description:
      'Pause flashcard access, creation and review. Decks and progress stay intact.',
  },
  tasks: {
    label: 'Tasks & homework',
    description:
      'Pause task access and editing, including task reminders and tasks on the calendar.',
  },
} satisfies Record<PlatformFeature, { label: string; description: string }>

export const workspaceFields = ['notes', 'notebooks', 'cards', 'tasks'] as const
type WorkspaceField = (typeof workspaceFields)[number]

export function isHidden(projection: string, field: WorkspaceField) {
  return projection.split(',').includes(field)
}

export function applyWorkspaceProjection<
  T extends Partial<Record<WorkspaceField, unknown>>,
>(
  data: T,
  projection: string,
  preserved?: Partial<Record<WorkspaceField, unknown>> | null,
): T {
  if (!projection) return data
  return {
    ...data,
    ...Object.fromEntries(
      workspaceFields
        .filter((field) => isHidden(projection, field))
        .map((field) => [field, preserved?.[field] ?? []]),
    ),
  }
}

export type MaintenanceSettings = {
  enabled: boolean
  message: string
  startsAt: string | null
  endsAt: string | null
}

export const defaultMaintenanceMessage =
  'StudySphere is temporarily unavailable for maintenance. Please check back soon.'

export type PlatformStatus = {
  features: Record<PlatformFeature, boolean>
  workspaceProjection: string
  maintenance: { blocked: boolean; message: string; endsAt: string | null }
}

type LastChange = { updatedAt: string; updatedBy: string }
type FeatureSettings = { enabled: boolean } & Partial<LastChange>

export type PlatformConfiguration = {
  version: string
  features: Partial<Record<PlatformFeature, FeatureSettings>>
  maintenance: MaintenanceSettings & Partial<LastChange>
}

type Versioned = { version: string }
export type PlatformChange = Versioned &
  (
    | {
        action: 'platform.feature'
        feature: PlatformFeature
        enabled: boolean
      }
    | { action: 'platform.maintenance'; maintenance: MaintenanceSettings }
    | { action: 'platform.restore' }
  )

export type ControlCenterData = {
  configuration: PlatformConfiguration
  invalid: boolean
  maintenanceStatus: 'off' | 'scheduled' | 'active' | 'ended' | 'unavailable'
  recent: {
    id: string
    admin_id: string
    action: PlatformChange['action']
    result: string
    created_at: string
    metadata: { feature?: PlatformFeature; state?: string }
  }[]
}
