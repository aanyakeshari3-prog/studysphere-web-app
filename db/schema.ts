import {
  pgTable,
  text,
  integer,
  bigint,
  jsonb,
  timestamp,
  index,
  primaryKey,
  check,
  uniqueIndex,
} from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
export const workspaces = pgTable('workspaces', {
  userId: text('user_id').primaryKey(),
  revision: integer('revision').notNull().default(0),
  data: jsonb('data').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
})
export const documents = pgTable(
  'documents',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    name: text('name').notNull(),
    type: text('type').notNull(),
    size: integer('size').notNull(),
    notebookId: text('notebook_id').notNull().default(''),
    extractedText: text('extracted_text').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('documents_user_id_idx').on(table.userId)],
)

// Identity remains the authentication source. These rows index the same Identity IDs.
export const adminAccounts = pgTable(
  'admin_accounts',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull().default(''),
    name: text('name').notNull().default(''),
    role: text('role').notNull().default('student'),
    status: text('status').notNull().default('active'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    registeredAt: timestamp('registered_at', { withTimezone: true }),
    lastLogin: timestamp('last_login', { withTimezone: true }),
    lastActive: timestamp('last_active', { withTimezone: true }),
  },
  (t) => [
    index('admin_accounts_registered_idx').on(t.registeredAt),
    index('admin_accounts_status_role_idx').on(t.status, t.role),
    index('admin_accounts_email_idx').on(t.email),
    index('admin_accounts_active_idx').on(t.lastActive),
  ],
)
export const activityEvents = pgTable(
  'activity_events',
  {
    id: text('id').primaryKey(),
    userId: text('user_id'),
    type: text('type').notNull(),
    feature: text('feature').notNull(),
    status: text('status').notNull(),
    metadata: jsonb('metadata').notNull().default({}),
    correlationId: text('correlation_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('activity_events_time_idx').on(t.createdAt),
    index('activity_events_user_time_idx').on(t.userId, t.createdAt),
    index('activity_events_feature_time_idx').on(t.feature, t.createdAt),
    index('activity_events_type_time_idx').on(t.type, t.createdAt),
  ],
)
export const adminAudit = pgTable(
  'admin_audit',
  {
    id: text('id').primaryKey(),
    adminId: text('admin_id').notNull(),
    action: text('action').notNull(),
    targetId: text('target_id'),
    result: text('result').notNull(),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('admin_audit_time_idx').on(t.createdAt),
    index('admin_audit_admin_time_idx').on(t.adminId, t.createdAt),
  ],
)
export const adminRateLimits = pgTable('admin_rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
})
export const adminState = pgTable('admin_state', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
})

export const privacyRequests = pgTable(
  'privacy_requests',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      'privacy_request_kind_check',
      sql`${table.kind} IN ('export', 'deletion')`,
    ),
    check(
      'privacy_request_status_check',
      sql`${table.status} IN ('pending', 'approved', 'rejected', 'completed', 'cancelled')`,
    ),
    uniqueIndex('privacy_request_open_idx')
      .on(table.userId, table.kind)
      .where(sql`${table.status} IN ('pending', 'approved')`),
    index('privacy_request_user_time_idx').on(table.userId, table.createdAt),
    index('privacy_request_time_idx').on(table.createdAt),
  ],
)

// Operational metadata only. No prompts, document names, URLs, stacks or credentials.
export const monitorEvents = pgTable(
  'monitor_events',
  {
    id: text('id').primaryKey(),
    userId: text('user_id'),
    category: text('category').notNull(),
    feature: text('feature').notNull(),
    provider: text('provider'),
    model: text('model'),
    status: text('status').notNull(),
    httpStatus: integer('http_status'),
    durationMs: integer('duration_ms'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cachedTokens: integer('cached_tokens'),
    bytes: bigint('bytes', { mode: 'number' }),
    fileType: text('file_type'),
    code: text('code'),
    environment: text('environment').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('monitor_events_category_time_idx').on(t.category, t.createdAt),
    index('monitor_events_user_time_idx').on(t.userId, t.createdAt),
    index('monitor_events_time_idx').on(t.createdAt),
  ],
)
export const monitorIssues = pgTable(
  'monitor_issues',
  {
    id: text('id').primaryKey(),
    fingerprint: text('fingerprint').notNull().unique(),
    kind: text('kind').notNull(),
    category: text('category').notNull(),
    feature: text('feature').notNull(),
    severity: text('severity').notNull(),
    message: text('message').notNull(),
    httpStatus: integer('http_status'),
    environment: text('environment').notNull(),
    occurrences: integer('occurrences').notNull().default(1),
    readAt: timestamp('read_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    ruleKey: text('rule_key'),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
    recoveredAt: timestamp('recovered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeen: timestamp('last_seen', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('monitor_issues_kind_time_idx').on(t.kind, t.lastSeen),
    index('monitor_issues_rule_time_idx').on(
      t.environment,
      t.ruleKey,
      t.lastSeen,
    ),
  ],
)

export const supportRequests = pgTable(
  'support_requests',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    category: text('category').notNull(),
    priority: text('priority').notNull().default('normal'),
    status: text('status').notNull().default('new'),
    internalNote: text('internal_note').notNull().default(''),
    ownerReadThrough: integer('owner_read_through'),
    studentReadThrough: integer('student_read_through').notNull().default(0),
    revision: integer('revision').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('support_requests_updated_idx').on(table.updatedAt, table.id),
    index('support_requests_user_idx').on(table.userId),
  ],
)

export const supportMessages = pgTable(
  'support_messages',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    requestId: text('request_id')
      .notNull()
      .references(() => supportRequests.id, { onDelete: 'cascade' }),
    sender: text('sender').notNull(),
    message: text('message').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('support_messages_thread_idx').on(table.requestId, table.id),
    check(
      'support_messages_sender_check',
      sql`${table.sender} IN ('owner', 'student')`,
    ),
  ],
)

export const announcements = pgTable(
  'announcements',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    audience: text('audience').notNull(),
    groups: text('groups').array().notNull(),
    status: text('status').notNull(),
    publishAt: timestamp('publish_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revision: integer('revision').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('announcements_status_publish_idx').on(table.status, table.publishAt),
  ],
)

export const announcementReceipts = pgTable(
  'announcement_receipts',
  {
    announcementId: text('announcement_id')
      .notNull()
      .references(() => announcements.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.announcementId, table.userId] }),
    index('announcement_receipts_user_idx').on(table.userId),
  ],
)
