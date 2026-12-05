export const assignableRoles = [
  'student',
  'admin',
  'support',
  'analyst',
] as const

export const rolePermissions = {
  student: [],
  admin: [
    'analytics',
    'activity',
    'accounts',
    'audit',
    'feedback',
    'announcements',
    'usageReports',
  ],
  support: ['feedback'],
  analyst: ['analytics', 'usageReports'],
} as const

export type Permission =
  | (typeof rolePermissions)[keyof typeof rolePermissions][number]
  | 'features'
  | 'maintenance'
  | 'limits'
  | 'roles'
  | 'governance'

export const roleLabels = {
  student: 'Student',
  admin: 'Admin',
  support: 'Support Manager',
  analyst: 'Analyst',
  owner: 'Owner',
} as const

export function hasPermission(
  role: string | undefined,
  permission: Permission,
) {
  if (role === 'owner') return true
  if (!assignableRoles.includes(role as (typeof assignableRoles)[number]))
    return false
  const permissions: readonly Permission[] =
    rolePermissions[role as keyof typeof rolePermissions]
  return permissions.includes(permission)
}

export function adminViewPermission(view: string): Permission | undefined {
  switch (view) {
    case 'overview':
    case 'analytics':
      return 'analytics'
    case 'users':
    case 'user':
      return 'accounts'
    case 'audit':
      return 'audit'
    case 'events':
      return 'activity'
  }
}
