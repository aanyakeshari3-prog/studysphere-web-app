import { HttpError, pool } from './admin-core'

export type Client = Awaited<ReturnType<ReturnType<typeof pool>['connect']>>
export async function transaction<T>(
  run: (client: Client) => Promise<T>,
  existing?: Client,
) {
  const client = existing ?? (await pool().connect())
  try {
    await client.query('BEGIN')
    const result = await run(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    if (!existing) client.release()
  }
}

export async function audit(
  db: Client | ReturnType<typeof pool>,
  actor: string,
  action: string,
  target: string | null = null,
  metadata: Record<string, string> = {},
) {
  await db.query(
    "INSERT INTO admin_audit(id,admin_id,action,target_id,result,metadata) VALUES($1,$2,$3,$4,'success',$5)",
    [crypto.randomUUID(), actor, action, target, JSON.stringify(metadata)],
  )
}

export const privateHeaders = { 'Cache-Control': 'private, no-store' }
export const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: privateHeaders })
export const listSize = 20
export const listResult = <T>(rows: T[]) => ({
  rows: rows.slice(0, listSize),
  more: rows.length > listSize,
})
export async function requestBody(req: Request) {
  const reader = req.body?.getReader()
  if (!reader) throw new HttpError(400, 'Missing request body.')
  const decoder = new TextDecoder()
  let body = '',
    size = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > 24000) {
      await reader.cancel()
      throw new HttpError(413, 'Request is too large.')
    }
    body += decoder.decode(value, { stream: true })
  }
  try {
    return JSON.parse(body + decoder.decode()) as unknown
  } catch {
    throw new HttpError(400, 'Invalid request body.')
  }
}
