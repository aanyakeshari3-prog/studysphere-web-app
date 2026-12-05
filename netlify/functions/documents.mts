import { measure } from '../lib/monitoring'
import { transactionEvent } from '../lib/transaction-event'
import { protectedHandler } from '../lib/protected-handler'
import { HttpError, errorResponse, recordEvent } from '../lib/admin-core'
import {
  lockResources,
  readResources,
  storageBytes,
} from '../lib/resource-controls'
import { transaction } from '../lib/phase-three'
import {
  matchesUploadType,
  maxUploadBytes,
  uploadTypes,
} from '../../src/lib/resource-policy'
import { getUser } from '@netlify/identity'
import { getStore } from '@netlify/blobs'
import { and, eq, desc } from 'drizzle-orm'
import { database } from '../../db/index'
import { documents } from '../../db/schema'
export default protectedHandler(async (req, _actor, _platform, client) => {
  const user = await getUser()
  if (!user) return Response.json({ error: 'Please sign in.' }, { status: 401 })
  if (
    req.method !== 'GET' &&
    req.headers.get('origin') &&
    req.headers.get('origin') !== new URL(req.url).origin
  )
    return new Response(null, { status: 403 })
  const started = performance.now()
  const feature =
    req.method === 'POST'
      ? 'upload'
      : req.method === 'DELETE'
        ? 'delete'
        : 'document'
  const report = (
    status: string,
    httpStatus: number,
    bytes?: number,
    fileType?: string,
    code?: string,
  ) =>
    measure({
      userId: user.id,
      category: 'storage',
      provider: 'netlify-blobs',
      feature,
      status,
      httpStatus,
      bytes,
      fileType,
      code,
      durationMs: performance.now() - started,
    })
  try {
    const db = database()
    const url = new URL(req.url)
    const id = url.searchParams.get('id')
    if (req.method === 'GET' && !id)
      return Response.json(
        await db
          .select()
          .from(documents)
          .where(eq(documents.userId, user.id))
          .orderBy(desc(documents.createdAt)),
        { headers: { 'Cache-Control': 'private, no-store' } },
      )
    if (req.method === 'POST') {
      const form = await req.formData()
      const file = form.get('file')
      if (
        !(file instanceof File) ||
        file.size > maxUploadBytes ||
        file.size === 0
      ) {
        await report('failure', 400, undefined, undefined, 'invalid_size')
        return Response.json(
          { error: 'Choose a file between 1 byte and 4 MB.' },
          { status: 400 },
        )
      }
      const extension = file.name
        .split('.')
        .pop()
        ?.toLowerCase() as keyof typeof uploadTypes
      if (!extension || !Object.hasOwn(uploadTypes, extension)) {
        await report('failure', 400, undefined, undefined, 'unsupported_type')
        return Response.json(
          { error: 'Supported files: PDF, DOCX, TXT, PNG, JPEG and WebP.' },
          { status: 400 },
        )
      }
      const type = uploadTypes[extension]
      const bytes = await file.arrayBuffer()
      if (!matchesUploadType(extension, new Uint8Array(bytes)))
        throw new HttpError(
          400,
          'The file contents do not match its extension.',
        )
      const fileId = crypto.randomUUID()
      const key = `${user.id}/${fileId}`
      const saved = await transaction(async (client) => {
        await lockResources(client)
        const { value } = await readResources(client)
        if (file.size > value.uploadBytes)
          throw new HttpError(
            413,
            `This upload exceeds the ${value.uploadBytes.toLocaleString('en-US')} byte limit.`,
          )
        if (!value.fileTypes.includes(type))
          throw new HttpError(
            415,
            'This file type is currently disabled for uploads.',
          )
        if (
          value.storagePerUser &&
          (await storageBytes(client, user.id)) + file.size >
            value.storagePerUser
        )
          throw new HttpError(
            409,
            'Your document storage limit is reached. Remove an unneeded file or contact the Owner.',
          )
        if (
          value.storageGlobal &&
          (await storageBytes(client)) + file.size > value.storageGlobal
        )
          throw new HttpError(
            409,
            'StudySphere document storage is at capacity. Please contact the Owner.',
          )
        const store = getStore('study-documents')
        await store.set(key, bytes)
        try {
          const { rows } = await client.query(
            `INSERT INTO documents(id,user_id,name,type,size,notebook_id,extracted_text)
            VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,user_id AS "userId",name,type,size,notebook_id AS "notebookId",extracted_text AS "extractedText",created_at AS "createdAt"`,
            [
              fileId,
              user.id,
              file.name.slice(0, 200),
              type,
              file.size,
              String(form.get('notebookId') || '').slice(0, 100),
              String(form.get('text') || '').slice(0, 200000),
            ],
          )
          await recordEvent(
            user.id,
            'document.uploaded',
            'documents',
            'success',
            { bytes: file.size },
            undefined,
            client,
          )
          return rows[0]
        } catch (error) {
          await store.delete(key)
          throw error
        }
      }, client)
      await report('success', 200, file.size, type)
      return Response.json(saved)
    }
    if (!id) return new Response(null, { status: 400 })
    const condition = and(eq(documents.id, id), eq(documents.userId, user.id))
    const [row] = await db.select().from(documents).where(condition)
    if (!row) return new Response(null, { status: 404 })
    if (req.method === 'GET') {
      const bytes = await getStore('study-documents').get(`${user.id}/${id}`, {
        type: 'arrayBuffer',
      })
      if (!bytes) return new Response(null, { status: 404 })
      if (url.searchParams.has('download'))
        await recordEvent(user.id, 'document.download.initiated', 'documents')
      return new Response(bytes, {
        headers: {
          'Content-Type': row.type,
          'Content-Disposition': `${url.searchParams.has('download') ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "sandbox; default-src 'none'",
        },
      })
    }
    if (req.method === 'PATCH') {
      const { name, notebookId } = await req.json()
      if (
        typeof name !== 'string' ||
        !name.trim() ||
        name.length > 200 ||
        typeof notebookId !== 'string'
      )
        return new Response('Invalid document', { status: 400 })
      const updated = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(documents)
          .set({ name: name.trim(), notebookId: notebookId.slice(0, 100) })
          .where(condition)
          .returning()
        await transactionEvent(tx, user.id, 'document.updated', 'documents')
        return updated
      })
      return Response.json(updated)
    }
    if (req.method === 'DELETE') {
      await getStore('study-documents').delete(`${user.id}/${id}`)
      await db.transaction(async (tx) => {
        await tx.delete(documents).where(condition)
        await transactionEvent(tx, user.id, 'document.deleted', 'documents')
      })
      await report('success', 200, row.size, row.type)
      return Response.json({ ok: true })
    }
    return new Response(null, { status: 405 })
  } catch (error) {
    if (error instanceof HttpError) {
      await report(
        'failure',
        error.status,
        undefined,
        undefined,
        'upload_rejected',
      )
      return errorResponse(error)
    }
    await report('failure', 503, undefined, undefined, 'storage_unavailable')
    return Response.json(
      { error: 'Document storage is unavailable. Please retry.' },
      { status: 503 },
    )
  }
}, 'documents')
export const config = { path: '/api/documents' }
