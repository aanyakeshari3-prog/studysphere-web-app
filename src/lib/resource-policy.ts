import { z } from 'zod'

export const uploadTypes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
} as const

export const maxUploadBytes = 4_000_000
export const resourceSchema = z
  .object({
    aiPeriod: z.enum(['day', 'month']),
    aiGlobal: z.number().int().min(0).max(10_000_000),
    aiPerUser: z.number().int().min(0).max(10_000_000),
    uploadBytes: z.number().int().min(1).max(maxUploadBytes),
    fileTypes: z.array(z.enum(uploadTypes)).min(1).max(6),
    storagePerUser: z.number().int().min(0).max(1e15),
    storageGlobal: z.number().int().min(0).max(1e15),
    apiPerMinute: z.number().int().min(0).max(600),
  })
  .strict()
  .refine((value) => new Set(value.fileTypes).size === value.fileTypes.length)

export type ResourcePolicy = z.infer<typeof resourceSchema>
export const defaultResources: ResourcePolicy = {
  aiPeriod: 'day',
  aiGlobal: 0,
  aiPerUser: 0,
  uploadBytes: maxUploadBytes,
  fileTypes: [...new Set(Object.values(uploadTypes))],
  storagePerUser: 0,
  storageGlobal: 0,
  apiPerMinute: 0,
}

export const governanceSchema = z
  .object({
    activityDays: z.number().int().min(90).max(3650),
    auditDays: z.number().int().min(365).max(3650),
    privacyVersion: z
      .string()
      .max(40)
      .regex(/^[a-zA-Z0-9._-]*$/),
  })
  .strict()
export type GovernancePolicy = z.infer<typeof governanceSchema>
export const defaultGovernance: GovernancePolicy = {
  activityDays: 90,
  auditDays: 365,
  privacyVersion: '',
}

export function usageWindow(period: ResourcePolicy['aiPeriod'], now: Date) {
  const year = now.getUTCFullYear(),
    month = now.getUTCMonth(),
    day = now.getUTCDate()
  const start = new Date(Date.UTC(year, month, period === 'day' ? day : 1))
  const end = new Date(
    period === 'day'
      ? Date.UTC(year, month, day + 1)
      : Date.UTC(year, month + 1, 1),
  )
  return { bucket: start.toISOString().slice(0, 10), end: end.toISOString() }
}

export function matchesUploadType(
  extension: keyof typeof uploadTypes,
  bytes: Uint8Array,
) {
  const starts = (signature: number[], offset = 0) =>
    signature.every((byte, index) => bytes[offset + index] === byte)
  switch (extension) {
    case 'pdf':
      return starts([37, 80, 68, 70, 45])
    case 'docx':
      return starts([80, 75, 3, 4])
    case 'png':
      return starts([137, 80, 78, 71, 13, 10, 26, 10])
    case 'jpg':
    case 'jpeg':
      return starts([255, 216, 255])
    case 'webp':
      return starts([82, 73, 70, 70]) && starts([87, 69, 66, 80], 8)
    case 'txt':
      try {
        return !/\p{Cc}/u.test(
          new TextDecoder('utf-8', { fatal: true })
            .decode(bytes)
            .replace(/[\n\r\t]/g, ''),
        )
      } catch {
        return false
      }
  }
}
