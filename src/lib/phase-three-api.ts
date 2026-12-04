import { api } from './api'

export const ownerEndpoint = '/api/owner-operations'
export const engagementEndpoint = '/api/engagement'
export function ownerPostOptions(data: object): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  }
}
export function ownerPost<T = { ok: boolean }>(data: object, query = '') {
  return api<T>(`${ownerEndpoint}${query}`, ownerPostOptions(data))
}
