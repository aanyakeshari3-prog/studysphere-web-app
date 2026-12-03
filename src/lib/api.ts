import type { PlatformStatus } from './platform-operations'

export class ApiError extends Error {
  constructor(
    message: string,
    public code?: string,
    public platform?: PlatformStatus,
  ) {
    super(message)
  }
}

export async function api<T = unknown>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(url, { credentials: 'same-origin', ...init })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new ApiError(
      body?.error || `Request failed (${response.status}). Please try again.`,
      body?.code,
      body?.platform,
    )
  }
  return response.json()
}
export function exportJson(value: unknown, name = 'studysphere-backup.json') {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], {
      type: 'application/json',
    }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}
