import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export const agencies = sqliteTable("agencies", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  code: text("code").notNull().unique(),
  serviceType: text("service_type").notNull().default("Law Enforcement"),
  state: text("state").notNull(),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull(),
});

export const centers = sqliteTable("centers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  address: text("address").notNull(),
  state: text("state").notNull(),
  staffExitCodeHash: text("staff_exit_code_hash").notNull(),
  isActive: integer("is_active").notNull().default(1),
  createdAt: text("created_at").notNull(),
});

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull().unique(),
    passwordHash: text("password_hash"),
    role: text("role").notNull(),
    clinicianType: text("clinician_type"),
    name: text("name").notNull(),
    agencyId: text("agency_id").references(() => agencies.id, {
      onDelete: "restrict",
    }),
    centerId: text("center_id").references(() => centers.id, {
      onDelete: "restrict",
    }),
    licenseNumber: text("license_number"),
    licensingBody: text("licensing_body"),
    licenceVerifiedAt: text("licence_verified_at"),
    licenceVerifiedBy: text("licence_verified_by"),
    accountStatus: text("account_status").notNull().default("active"),
    mfaSecretEnc: text("mfa_secret_enc"),
    mfaEnabled: integer("mfa_enabled").notNull().default(0),
    isActive: integer("is_active").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_users_role").on(table.role),
    index("idx_users_agency").on(table.agencyId),
    index("idx_users_center").on(table.centerId),
    index("idx_users_status").on(table.accountStatus),
    check("chk_users_role", sql`${table.role} IN ('agency', 'proctor', 'clinician', 'admin')`),
    check(
      "chk_users_clinician_type",
      sql`${table.clinicianType} IS NULL OR ${table.clinicianType} IN ('psychiatrist', 'psychologist')`
    ),
    check(
      "chk_users_account_status",
      sql`${table.accountStatus} IN ('invited', 'pending_licence', 'active', 'suspended')`
    ),
  ]
);

export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    mfaVerified: integer("mfa_verified").notNull().default(0),
    ipHash: text("ip_hash").notNull(),
    userAgent: text("user_agent").notNull(),
    lastActiveAt: text("last_active_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("idx_sessions_user").on(table.userId),
    index("idx_sessions_expires").on(table.expiresAt),
  ]
);

export const inviteTokens = sqliteTable(
  "invite_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    invitedByUserId: text("invited_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_invite_tokens_user").on(table.userId)]
);

export const passwordResetTokens = sqliteTable(
  "password_reset_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_reset_tokens_user").on(table.userId)]
);

export const mfaRecoveryCodes = sqliteTable(
  "mfa_recovery_codes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: text("used_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_mfa_recovery_user").on(table.userId)]
);

export const officers = sqliteTable(
  "officers",
  {
    id: text("id").primaryKey(),
    agencyId: text("agency_id")
      .notNull()
      .references(() => agencies.id, { onDelete: "restrict" }),
    fullName: text("full_name").notNull(),
    serviceNumber: text("service_number").notNull(),
    rank: text("rank").notNull(),
    assignmentTrack: text("assignment_track").notNull().default("field"),
    firearmAuthorized: integer("firearm_authorized").notNull().default(1),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("uq_officers_agency_service").on(table.agencyId, table.serviceNumber),
    index("idx_officers_agency_name").on(table.agencyId, table.fullName),
    check("chk_officers_track", sql`${table.assignmentTrack} IN ('field', 'desk')`),
  ]
);

export const workstations = sqliteTable(
  "workstations",
  {
    id: text("id").primaryKey(),
    centerId: text("center_id")
      .notNull()
      .references(() => centers.id, { onDelete: "restrict" }),
    label: text("label").notNull(),
    registrationTokenHash: text("registration_token_hash").unique(),
    registeredByUserId: text("registered_by_user_id").references(() => users.id),
    registeredAt: text("registered_at"),
    lastUsedAt: text("last_used_at"),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("uq_workstations_center_label").on(table.centerId, table.label),
    index("idx_workstations_center").on(table.centerId),
  ]
);

export const consentVersions = sqliteTable("consent_versions", {
  version: text("version").primaryKey(),
  bodyText: text("body_text").notNull(),
  effectiveFrom: text("effective_from").notNull(),
});

export const assessments = sqliteTable(
  "assessments",
  {
    id: text("id").primaryKey(),
    officerId: text("officer_id")
      .notNull()
      .references(() => officers.id, { onDelete: "restrict" }),
    centerId: text("center_id")
      .notNull()
      .references(() => centers.id, { onDelete: "restrict" }),
    workstationId: text("workstation_id").references(() => workstations.id),
    assignedClinicianId: text("assigned_clinician_id").references(() => users.id),
    assessmentType: text("assessment_type").notNull().default("initial"),
    language: text("language").notNull().default("en"),
    scheduledFor: text("scheduled_for").notNull(),
    status: text("status").notNull(),
    pinHash: text("pin_hash"),
    pinExpiresAt: text("pin_expires_at"),
    checkedInAt: text("checked_in_at"),
    consentVersion: text("consent_version").references(() => consentVersions.version),
    consentedAt: text("consented_at"),
    startedAt: text("started_at"),
    submittedAt: text("submitted_at"),
    photoKey: text("photo_key"),
    sessionVideoKey: text("session_video_key"),
    sessionVideoMime: text("session_video_mime"),
    sessionVideoDurationSec: integer("session_video_duration_sec"),
    sessionTimelineJson: text("session_timeline_json"),
    unlockHash: text("unlock_hash"),
    alertCode: text("alert_code"),
    alertText: text("alert_text"),
    alertCreatedAt: text("alert_created_at"),
    alertResolvedBy: text("alert_resolved_by").references(() => users.id),
    alertResolvedNotes: text("alert_resolved_notes"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("idx_assessments_officer_status").on(table.officerId, table.status),
    index("idx_assessments_center_sched").on(
      table.centerId,
      table.status,
      table.scheduledFor
    ),
    index("idx_assessments_status_sub").on(table.status, table.submittedAt),
    index("idx_assessments_clinician").on(table.assignedClinicianId, table.status),
    index("idx_assessments_workstation").on(table.workstationId),
    check(
      "chk_assessments_type",
      sql`${table.assessmentType} IN ('initial', 'renewal', 'post_incident')`
    ),
    check(
      "chk_assessments_lang",
      sql`${table.language} IN ('en', 'pcm', 'yo', 'ha', 'ig')`
    ),
    check(
      "chk_assessments_status",
      sql`${table.status} IN ('scheduled', 'checked_in', 'in_progress', 'submitted', 'reviewed')`
    ),
  ]
);

export const questions = sqliteTable(
  "questions",
  {
    id: integer("id").primaryKey(),
    slotCode: text("slot_code").notNull().unique(),
    domain: text("domain").notNull(),
    questionType: text("question_type").notNull().default("choice"),
    direction: text("direction").notNull(),
    isCritical: integer("is_critical").notNull().default(0),
    criticalAnswer: text("critical_answer"),
    pairGroup: text("pair_group"),
    translationsJson: text("translations_json").notNull(),
    active: integer("active").notNull().default(1),
  },
  (table) => [
    check("chk_questions_type", sql`${table.questionType} IN ('choice', 'text')`),
    check("chk_questions_direction", sql`${table.direction} IN ('positive', 'negative')`),
    check(
      "chk_questions_critical_ans",
      sql`${table.criticalAnswer} IS NULL OR ${table.criticalAnswer} IN ('Yes', 'Sometimes', 'No')`
    ),
  ]
);

export const answers = sqliteTable(
  "answers",
  {
    id: text("id").primaryKey(),
    assessmentId: text("assessment_id")
      .notNull()
      .references(() => assessments.id, { onDelete: "cascade" }),
    questionId: integer("question_id")
      .notNull()
      .references(() => questions.id),
    answer: text("answer").notNull(),
    offsetSec: integer("offset_sec"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("uq_answers_assessment_question").on(
      table.assessmentId,
      table.questionId
    ),
  ]
);

export const voicePrompts = sqliteTable("voice_prompts", {
  id: integer("id").primaryKey(),
  translationsJson: text("translations_json").notNull(),
  sortOrder: integer("sort_order").notNull(),
  active: integer("active").notNull().default(1),
});

export const voiceRecordings = sqliteTable(
  "voice_recordings",
  {
    id: text("id").primaryKey(),
    assessmentId: text("assessment_id")
      .notNull()
      .references(() => assessments.id, { onDelete: "cascade" }),
    promptId: integer("prompt_id")
      .notNull()
      .references(() => voicePrompts.id),
    r2Key: text("r2_key").notNull(),
    mimeType: text("mime_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    durationSec: integer("duration_sec"),
    offsetSec: integer("offset_sec"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("uq_voice_assessment_prompt").on(table.assessmentId, table.promptId),
  ]
);

export const determinations = sqliteTable(
  "determinations",
  {
    id: text("id").primaryKey(),
    assessmentId: text("assessment_id")
      .notNull()
      .references(() => assessments.id, { onDelete: "restrict" }),
    clinicianId: text("clinician_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    result: text("result").notNull(),
    referralPathway: text("referral_pathway"),
    notes: text("notes").notNull(),
    functionalLimitations: text("functional_limitations"),
    overrideJustification: text("override_justification"),
    attestedAt: text("attested_at"),
    isFinal: integer("is_final").notNull().default(1),
    signedAt: text("signed_at").notNull(),
    certificateNumber: text("certificate_number").unique(),
    certificateR2Key: text("certificate_r2_key"),
    validUntil: text("valid_until"),
    signatureB64: text("signature_b64"),
    revokedAt: text("revoked_at"),
    revokedBy: text("revoked_by").references(() => users.id),
    revokedReason: text("revoked_reason"),
  },
  (table) => [
    index("idx_det_assessment").on(table.assessmentId, table.signedAt),
    index("idx_det_cert").on(table.certificateNumber),
    index("idx_det_valid").on(table.validUntil),
    check(
      "chk_det_result",
      sql`${table.result} IN ('fit', 'fit_monitoring', 'needs_review', 'unfit')`
    ),
  ]
);

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    seq: integer("seq").primaryKey({ autoIncrement: true }),
    id: text("id").notNull().unique(),
    actorUserId: text("actor_user_id"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id"),
    ipHash: text("ip_hash").notNull(),
    detailsJson: text("details_json").notNull().default("{}"),
    prevHash: text("prev_hash").notNull(),
    entryHash: text("entry_hash").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("idx_audit_created").on(table.createdAt),
    index("idx_audit_actor").on(table.actorUserId, table.createdAt),
    index("idx_audit_resource").on(table.resourceType, table.resourceId),
  ]
);

export const systemErrors = sqliteTable(
  "system_errors",
  {
    id: text("id").primaryKey(),
    source: text("source").notNull(),
    level: text("level").notNull(),
    message: text("message").notNull(),
    stackScrubbed: text("stack_scrubbed"),
    route: text("route"),
    requestId: text("request_id"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("idx_system_errors_created").on(table.createdAt),
    check("chk_sys_err_source", sql`${table.source} IN ('api', 'web')`),
    check("chk_sys_err_level", sql`${table.level} IN ('info', 'warn', 'error')`),
  ]
);

export const systemEvents = sqliteTable(
  "system_events",
  {
    id: text("id").primaryKey(),
    eventName: text("event_name").notNull(),
    durationMs: integer("duration_ms"),
    statusCode: integer("status_code"),
    tagsJson: text("tags_json").notNull().default("{}"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_system_events_created").on(table.createdAt)]
);
