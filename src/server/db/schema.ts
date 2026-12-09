import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  inet,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { ORG_WIDE_PERMISSIONS, PERMISSION_KEYS } from "../../lib/permissions-catalogue";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

const tz = (name?: string) =>
  name ? timestamp(name, { withTimezone: true, mode: "date" }) : timestamp({ withTimezone: true, mode: "date" });

const createdAt = () => tz().notNull().defaultNow();

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const userRole = pgEnum("user_role", ["employee", "manager", "admin"]);
export const authorityType = pgEnum("authority_type", ["duty", "temporary", "manager", "store_device"]);
export const sessionEndReason = pgEnum("session_end_reason", ["manual", "authority_expired", "revoked", "superseded"]);
export const geoStatus = pgEnum("geo_status", ["inside", "outside", "unavailable"]);
export const grantStatus = pgEnum("grant_status", ["pending", "approved", "rejected", "cancelled"]);
export const grantDecider = pgEnum("grant_decider", ["duty_lead", "manager"]);
export const scanResult = pgEnum("scan_result", [
  "accepted",
  "expired",
  "invalid_signature",
  "session_inactive",
  "self_verify",
  "policy_denied",
  "duplicate",
  "rate_limited",
]);
export const attendanceAction = pgEnum("attendance_action", ["clock_in", "clock_out"]);
export const eventType = pgEnum("event_type", ["clock_in", "clock_out", "void"]);
export const eventSource = pgEnum("event_source", ["qr", "exception", "correction"]);
export const verificationStatus = pgEnum("verification_status", ["verified", "unverified", "manager_corrected"]);
export const verifierType = pgEnum("verifier_type", [
  "duty_lead",
  "duty_exception",
  "temporary",
  "manager",
  "store_device",
]);
export const flagType = pgEnum("flag_type", [
  "outside_geofence",
  "gps_unavailable",
  "shared_device",
  "new_device",
  "exception_clock_out",
  "exception_clock_in",
  "long_shift",
  "quick_reversal",
  "lead_flag",
  "verifier_outside_geofence",
  "exception_duty",
  "temp_verifier_event",
  "unregistered_device",
]);
export const deviceRegistrationSource = pgEnum("device_registration_source", ["first_use", "approved_request"]);
export const deviceRegistrationEnd = pgEnum("device_registration_end", ["replaced", "removed"]);
export const deviceRequestStatus = pgEnum("device_request_status", ["pending", "approved", "rejected", "cancelled"]);
export const storePairingEnd = pgEnum("store_pairing_end", ["unpaired", "replaced", "disabled"]);
export const flagOrigin = pgEnum("flag_origin", ["system", "verifier", "manager"]);
export const flagStatus = pgEnum("flag_status", ["open", "upheld", "dismissed"]);
export const correctionKind = pgEnum("correction_kind", ["add_missing", "void", "change_time"]);
export const correctionStatus = pgEnum("correction_status", ["pending", "approved", "rejected", "withdrawn"]);
export const holidayKind = pgEnum("holiday_kind", ["regular", "special_non_working", "special_working"]);
export const overtimeStatus = pgEnum("overtime_status", ["pending", "approved", "rejected", "withdrawn"]);
export const leavePortion = pgEnum("leave_portion", ["full", "half"]);
export const payBasis = pgEnum("pay_basis", ["daily"]);
export const taxStatus = pgEnum("tax_status", ["regular", "minimum_wage"]);
export const paymentMethod = pgEnum("payment_method", ["cash", "bank"]);
export const periodKind = pgEnum("period_kind", ["regular", "thirteenth_month"]);
export const runStatus = pgEnum("run_status", ["draft", "computed", "submitted", "approved", "released", "cancelled"]);
export const lineSection = pgEnum("line_section", ["earning", "deduction", "employer", "info"]);
export const deductionKind = pgEnum("deduction_kind", ["sss_loan", "pagibig_loan", "cash_advance", "other"]);
export const deductionStatus = pgEnum("deduction_status", ["active", "paused", "completed", "cancelled"]);
export const adjustmentDirection = pgEnum("adjustment_direction", ["earning", "deduction"]);
export const adjustmentStatus = pgEnum("adjustment_status", ["proposed", "accepted", "dismissed", "cancelled"]);
export const statutoryKind = pgEnum("statutory_kind", [
  "sss",
  "philhealth",
  "pagibig",
  "withholding_semi_monthly",
  "withholding_annual",
]);

// ---------------------------------------------------------------------------
// Workplaces
// ---------------------------------------------------------------------------

export const workplaces = pgTable(
  "workplaces",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    timezone: text().notNull().default("Asia/Manila"),
    latitude: doublePrecision().notNull(),
    longitude: doublePrecision().notNull(),
    geofenceRadiusM: integer().notNull().default(100),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    check("workplaces_radius_positive", sql`${t.geofenceRadiusM} > 0`),
    check("workplaces_lat", sql`${t.latitude} between -90 and 90`),
    check("workplaces_lng", sql`${t.longitude} between -180 and 180`),
  ],
);

// ---------------------------------------------------------------------------
// Better Auth tables (user extended with DTR fields)
// ---------------------------------------------------------------------------

export const user = pgTable(
  "user",
  {
    id: text().primaryKey(),
    name: text().notNull(),
    email: text().notNull().unique(),
    emailVerified: boolean().notNull().default(false),
    image: text(),
    username: text().unique(),
    displayUsername: text(),
    twoFactorEnabled: boolean().default(false),
    role: userRole().notNull().default("employee"),
    isLeadEligible: boolean().notNull().default(false),
    tempVerifierEligible: boolean().notNull().default(true),
    isSuperuser: boolean().notNull().default(false),
    /** A store device (D-41): a non-person verifier that only shows its workplace's QR code. */
    isStoreDevice: boolean().notNull().default(false),
    homeWorkplaceId: uuid().references(() => workplaces.id),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: tz().notNull().defaultNow(),
  },
  (t) => [check("user_admin_not_lead", sql`not (${t.role} = 'admin' and ${t.isLeadEligible})`)],
);

export const session = pgTable(
  "session",
  {
    id: text().primaryKey(),
    expiresAt: tz().notNull(),
    token: text().notNull().unique(),
    createdAt: createdAt(),
    updatedAt: tz().notNull().defaultNow(),
    ipAddress: text(),
    userAgent: text(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: tz(),
    refreshTokenExpiresAt: tz(),
    scope: text(),
    password: text(),
    createdAt: createdAt(),
    updatedAt: tz().notNull().defaultNow(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable("verification", {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: tz().notNull(),
  createdAt: createdAt(),
  updatedAt: tz().notNull().defaultNow(),
});

export const twoFactor = pgTable(
  "two_factor",
  {
    id: text().primaryKey(),
    secret: text().notNull(),
    backupCodes: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verified: boolean().default(true),
    failedVerificationCount: integer().default(0),
    lockedUntil: tz(),
  },
  (t) => [index("two_factor_user_idx").on(t.userId), index("two_factor_secret_idx").on(t.secret)],
);

// ---------------------------------------------------------------------------
// Reference & configuration
// ---------------------------------------------------------------------------

export const managerWorkplaces = pgTable(
  "manager_workplaces",
  {
    managerId: text()
      .notNull()
      .references(() => user.id),
    workplaceId: uuid()
      .notNull()
      .references(() => workplaces.id),
  },
  (t) => [primaryKey({ columns: [t.managerId, t.workplaceId] })],
);

export const permissionGrants = pgTable(
  "permission_grants",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    permission: text().notNull(),
    /** null means every workplace. */
    workplaceId: uuid().references(() => workplaces.id),
    grantedBy: text()
      .notNull()
      .references(() => user.id),
    grantedAt: tz().notNull().defaultNow(),
    reason: text().notNull(),
    revokedAt: tz(),
    revokedBy: text().references(() => user.id),
    revokeReason: text(),
  },
  (t) => [
    check(
      "grant_known_permission",
      sql`${t.permission} in (${sql.raw(PERMISSION_KEYS.map((k) => `'${k}'`).join(", "))})`,
    ),
    check(
      "grant_org_wide_scope",
      sql`${t.permission} not in (${sql.raw(ORG_WIDE_PERMISSIONS.map((k) => `'${k}'`).join(", "))}) or ${t.workplaceId} is null`,
    ),
    check("grant_not_self", sql`${t.grantedBy} <> ${t.userId}`),
    check(
      "grant_revoke_complete",
      sql`(${t.revokedAt} is null) = (${t.revokedBy} is null) and (${t.revokedAt} is null or ${t.revokeReason} is not null)`,
    ),
    uniqueIndex("grant_active_once")
      .on(t.userId, t.permission, sql`coalesce(${t.workplaceId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
      .where(sql`${t.revokedAt} is null`),
    index("grant_user_idx").on(t.userId),
  ],
);

export const settings = pgTable("settings", {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedBy: text().references(() => user.id),
  updatedAt: tz().notNull().defaultNow(),
});

export const userPhotos = pgTable("user_photos", {
  userId: text()
    .primaryKey()
    .references(() => user.id),
  contentType: text().notNull(),
  data: bytea().notNull(),
  updatedAt: tz().notNull().defaultNow(),
});

export const privacyNotices = pgTable("privacy_notices", {
  version: text().primaryKey(),
  bodyMd: text().notNull(),
  publishedAt: tz().notNull().defaultNow(),
  publishedBy: text().references(() => user.id),
});

export const privacyNoticeAcceptances = pgTable(
  "privacy_notice_acceptances",
  {
    userId: text()
      .notNull()
      .references(() => user.id),
    noticeVersion: text()
      .notNull()
      .references(() => privacyNotices.version),
    acceptedAt: tz().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.noticeVersion] })],
);

// ---------------------------------------------------------------------------
// Authority
// ---------------------------------------------------------------------------

export const dutyAssignments = pgTable(
  "duty_assignments",
  {
    id: uuid().primaryKey().defaultRandom(),
    leadId: text()
      .notNull()
      .references(() => user.id),
    workplaceId: uuid()
      .notNull()
      .references(() => workplaces.id),
    startsAt: tz().notNull(),
    endsAt: tz().notNull(),
    isException: boolean().notNull().default(false),
    exceptionReason: text(),
    createdBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    cancelledAt: tz(),
    cancelledBy: text().references(() => user.id),
    cancelReason: text(),
  },
  (t) => [
    check("duty_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
    check("duty_exception_reason", sql`not ${t.isException} or ${t.exceptionReason} is not null`),
    check("duty_exception_not_self", sql`not ${t.isException} or ${t.createdBy} <> ${t.leadId}`),
    check(
      "duty_cancel_complete",
      sql`(${t.cancelledAt} is null) = (${t.cancelledBy} is null) and (${t.cancelledAt} is null or ${t.cancelReason} is not null)`,
    ),
    index("duty_workplace_time_idx").on(t.workplaceId, t.startsAt, t.endsAt),
    index("duty_lead_time_idx").on(t.leadId, t.startsAt),
  ],
);

export const tempVerifierGrants = pgTable(
  "temp_verifier_grants",
  {
    id: uuid().primaryKey().defaultRandom(),
    granteeId: text()
      .notNull()
      .references(() => user.id),
    workplaceId: uuid()
      .notNull()
      .references(() => workplaces.id),
    originalLeadId: text().references(() => user.id),
    originalDutyAssignmentId: uuid().references(() => dutyAssignments.id),
    requestedAt: tz(),
    requestReason: text(),
    status: grantStatus().notNull().default("pending"),
    decidedBy: text().references(() => user.id),
    decidedByRole: grantDecider(),
    decidedAt: tz(),
    decisionReason: text(),
    validFrom: tz(),
    validUntil: tz(),
    revokedAt: tz(),
    revokedBy: text().references(() => user.id),
    revokeReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    check("grant_not_self", sql`${t.decidedBy} is null or ${t.decidedBy} <> ${t.granteeId}`),
    check(
      "grant_approved_window",
      sql`${t.status} <> 'approved' or (${t.validFrom} is not null and ${t.validUntil} > ${t.validFrom} and ${t.decidedBy} is not null)`,
    ),
    check("grant_rejected_reason", sql`${t.status} <> 'rejected' or ${t.decisionReason} is not null`),
    check(
      "grant_revoke_complete",
      sql`${t.revokedAt} is null or (${t.revokedBy} is not null and ${t.revokeReason} is not null)`,
    ),
    check("grant_request_reason", sql`${t.requestedAt} is null or ${t.requestReason} is not null`),
    index("grant_workplace_status_idx").on(t.workplaceId, t.status),
    index("grant_grantee_idx").on(t.granteeId, t.status),
  ],
);

export const verificationSessions = pgTable(
  "verification_sessions",
  {
    id: uuid().primaryKey().defaultRandom(),
    verifierId: text()
      .notNull()
      .references(() => user.id),
    workplaceId: uuid()
      .notNull()
      .references(() => workplaces.id),
    authorityType: authorityType().notNull(),
    dutyAssignmentId: uuid().references(() => dutyAssignments.id),
    tempGrantId: uuid().references(() => tempVerifierGrants.id),
    authorisedById: text().references(() => user.id),
    originalLeadId: text().references(() => user.id),
    authorityStartsAt: tz().notNull(),
    authorityEndsAt: tz().notNull(),
    startedAt: tz().notNull(),
    endedAt: tz(),
    endReason: sessionEndReason(),
    startGeoStatus: geoStatus().notNull(),
    /** The paired browser a store-device session runs in (D-41). */
    storePairingId: uuid().references((): AnyPgColumn => storeDevicePairings.id),
  },
  (t) => [
    // Compared as text: a new enum value can't be used in the migration that adds it.
    check("session_store_ref", sql`(${t.authorityType}::text = 'store_device') = (${t.storePairingId} is not null)`),
    check("session_duty_ref", sql`(${t.authorityType} = 'duty') = (${t.dutyAssignmentId} is not null)`),
    check("session_temp_ref", sql`(${t.authorityType} = 'temporary') = (${t.tempGrantId} is not null)`),
    check("session_temp_authoriser", sql`${t.authorityType} <> 'temporary' or ${t.authorisedById} is not null`),
    check("session_end_complete", sql`(${t.endedAt} is null) = (${t.endReason} is null)`),
    uniqueIndex("session_one_active_per_verifier")
      .on(t.verifierId)
      .where(sql`${t.endedAt} is null`),
    index("session_workplace_active_idx")
      .on(t.workplaceId)
      .where(sql`${t.endedAt} is null`),
  ],
);

// ---------------------------------------------------------------------------
// Operational logs (sensitive columns purged after retention)
// ---------------------------------------------------------------------------

export const devices = pgTable(
  "devices",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    deviceTokenHash: text().notNull(),
    userAgent: text(),
    firstSeen: tz().notNull().defaultNow(),
    lastSeen: tz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("devices_user_token").on(t.userId, t.deviceTokenHash),
    index("devices_token_idx").on(t.deviceTokenHash),
  ],
);

/** The one browser a store device works in (D-41). Only the cookie token's hash is stored. */
export const storeDevicePairings = pgTable(
  "store_device_pairings",
  {
    id: uuid().primaryKey().defaultRandom(),
    storeDeviceId: text()
      .notNull()
      .references(() => user.id),
    tokenHash: text().notNull(),
    pairedBy: text()
      .notNull()
      .references(() => user.id),
    pairedAt: tz().notNull().defaultNow(),
    latitude: doublePrecision(),
    longitude: doublePrecision(),
    accuracyM: doublePrecision(),
    geoStatus: geoStatus().notNull(),
    userAgent: text(),
    endedAt: tz(),
    endedReason: storePairingEnd(),
    endedBy: text().references(() => user.id),
    endedNote: text(),
  },
  (t) => [
    uniqueIndex("store_pairing_one_active")
      .on(t.storeDeviceId)
      .where(sql`${t.endedAt} is null`),
    uniqueIndex("store_pairing_token").on(t.tokenHash),
    check("store_pairing_end_complete", sql`(${t.endedAt} is null) = (${t.endedReason} is null)`),
  ],
);

/** An employee's registered phone (D-40, BR-63). The device cookie hash identifies the phone across accounts. */
export const deviceRegistrations = pgTable(
  "device_registrations",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    deviceTokenHash: text().notNull(),
    /** Purged after the retention period once the registration has ended. */
    userAgent: text(),
    source: deviceRegistrationSource().notNull(),
    requestId: uuid().references(() => deviceChangeRequests.id),
    registeredAt: tz().notNull().defaultNow(),
    endedAt: tz(),
    endedReason: deviceRegistrationEnd(),
    endedBy: text().references(() => user.id),
    endedNote: text(),
  },
  (t) => [
    uniqueIndex("device_reg_one_per_user")
      .on(t.userId)
      .where(sql`${t.endedAt} is null`),
    uniqueIndex("device_reg_one_per_phone")
      .on(t.deviceTokenHash)
      .where(sql`${t.endedAt} is null`),
    check("device_reg_end_complete", sql`(${t.endedAt} is null) = (${t.endedReason} is null)`),
    check("device_reg_request_source", sql`(${t.source} = 'approved_request') = (${t.requestId} is not null)`),
    index("device_reg_user_idx").on(t.userId),
  ],
);

/** A request to make the phone the employee is using their registered phone. */
export const deviceChangeRequests = pgTable(
  "device_change_requests",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    deviceTokenHash: text().notNull(),
    /** Purged after the retention period once the request has been decided. */
    userAgent: text(),
    reason: text(),
    status: deviceRequestStatus().notNull().default("pending"),
    requestedAt: tz().notNull().defaultNow(),
    decidedBy: text().references(() => user.id),
    decidedAt: tz(),
    decisionReason: text(),
  },
  (t) => [
    uniqueIndex("device_req_one_pending")
      .on(t.userId)
      .where(sql`${t.status} = 'pending'`),
    check("device_req_reason_len", sql`${t.reason} is null or char_length(${t.reason}) <= 500`),
    check("device_req_reject_reason", sql`${t.status} <> 'rejected' or ${t.decisionReason} is not null`),
    check("device_req_not_self_decided", sql`${t.decidedBy} is null or ${t.decidedBy} <> ${t.userId}`),
    index("device_req_user_idx").on(t.userId),
  ],
);

export const scanAttempts = pgTable(
  "scan_attempts",
  {
    id: uuid().primaryKey().defaultRandom(),
    employeeId: text()
      .notNull()
      .references(() => user.id),
    sessionId: uuid().references(() => verificationSessions.id),
    tokenWindow: bigint({ mode: "number" }),
    result: scanResult().notNull(),
    suggestedAction: attendanceAction(),
    nonceHash: text(),
    nonceExpiresAt: tz(),
    consumedAt: tz(),
    ip: inet(),
    userAgent: text(),
    deviceId: uuid().references(() => devices.id),
    createdAt: tz().notNull(),
    purgedAt: tz(),
  },
  (t) => [
    uniqueIndex("scan_nonce_hash").on(t.nonceHash),
    index("scan_session_idx").on(t.sessionId, t.createdAt),
    index("scan_employee_idx").on(t.employeeId, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Official record (append-only, enforced by trigger and grants)
// ---------------------------------------------------------------------------

export const correctionRequests = pgTable(
  "correction_requests",
  {
    id: uuid().primaryKey().defaultRandom(),
    employeeId: text()
      .notNull()
      .references(() => user.id),
    workplaceId: uuid()
      .notNull()
      .references(() => workplaces.id),
    kind: correctionKind().notNull(),
    targetEventId: uuid().references((): AnyPgColumn => attendanceEvents.id),
    requestedEventType: attendanceAction(),
    requestedEffectiveAt: tz(),
    reason: text().notNull(),
    status: correctionStatus().notNull().default("pending"),
    reviewedBy: text().references(() => user.id),
    reviewedAt: tz(),
    decisionReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    check("correction_not_self", sql`${t.reviewedBy} is null or ${t.reviewedBy} <> ${t.employeeId}`),
    check(
      "correction_decision_complete",
      sql`${t.status} in ('pending', 'withdrawn') or (${t.reviewedBy} is not null and ${t.decisionReason} is not null and ${t.reviewedAt} is not null)`,
    ),
    check(
      "correction_shape",
      sql`(${t.kind} = 'add_missing' and ${t.targetEventId} is null and ${t.requestedEventType} is not null and ${t.requestedEffectiveAt} is not null)
       or (${t.kind} = 'void' and ${t.targetEventId} is not null)
       or (${t.kind} = 'change_time' and ${t.targetEventId} is not null and ${t.requestedEffectiveAt} is not null)`,
    ),
    index("correction_status_idx").on(t.workplaceId, t.status, t.createdAt),
    index("correction_employee_idx").on(t.employeeId, t.createdAt),
  ],
);

export const attendanceEvents = pgTable(
  "attendance_events",
  {
    id: uuid().primaryKey().defaultRandom(),
    employeeId: text()
      .notNull()
      .references(() => user.id),
    workplaceId: uuid()
      .notNull()
      .references(() => workplaces.id),
    eventType: eventType().notNull(),
    effectiveAt: tz().notNull(),
    recordedAt: tz().notNull(),
    source: eventSource().notNull(),
    verificationStatus: verificationStatus().notNull(),
    sessionId: uuid().references(() => verificationSessions.id),
    scanAttemptId: uuid()
      .unique()
      .references(() => scanAttempts.id),
    verifierId: text().references(() => user.id),
    verifierType: verifierType(),
    originalLeadId: text().references(() => user.id),
    authorisedById: text().references(() => user.id),
    authorityStartsAt: tz(),
    authorityEndsAt: tz(),
    tempGrantId: uuid().references(() => tempVerifierGrants.id),
    geoStatus: geoStatus(),
    distanceBand: text(),
    exceptionReason: text(),
    voidsEventId: uuid().references((): AnyPgColumn => attendanceEvents.id),
    correctionRequestId: uuid().references(() => correctionRequests.id),
    createdBy: text()
      .notNull()
      .references(() => user.id),
  },
  (t) => [
    check("event_not_self_verified", sql`${t.verifierId} is null or ${t.verifierId} <> ${t.employeeId}`),
    check(
      "event_qr_complete",
      sql`${t.source} <> 'qr' or (${t.sessionId} is not null and ${t.scanAttemptId} is not null and ${t.verifierId} is not null and ${t.verifierType} is not null)`,
    ),
    check(
      "event_temp_snapshot",
      sql`${t.verifierType} is distinct from 'temporary' or (${t.tempGrantId} is not null and ${t.authorisedById} is not null and ${t.authorityStartsAt} is not null and ${t.authorityEndsAt} is not null)`,
    ),
    check(
      "event_exception_shape",
      sql`${t.source} <> 'exception' or (${t.exceptionReason} is not null and ${t.verificationStatus} = 'unverified' and ${t.eventType} in ('clock_in', 'clock_out'))`,
    ),
    check("event_void_ref", sql`(${t.eventType} = 'void') = (${t.voidsEventId} is not null)`),
    check("event_void_source", sql`${t.eventType} <> 'void' or ${t.source} = 'correction'`),
    check("event_qr_time", sql`${t.source} <> 'qr' or ${t.effectiveAt} = ${t.recordedAt}`),
    check(
      "event_correction_ref",
      sql`(${t.source} = 'correction') = (${t.correctionRequestId} is not null and ${t.verificationStatus} = 'manager_corrected')`,
    ),
    uniqueIndex("event_void_once")
      .on(t.voidsEventId)
      .where(sql`${t.voidsEventId} is not null`),
    index("event_employee_effective_idx").on(t.employeeId, t.effectiveAt),
    index("event_session_idx").on(t.sessionId, t.recordedAt),
    index("event_workplace_recorded_idx").on(t.workplaceId, t.recordedAt),
  ],
);

export const attendanceEvidence = pgTable("attendance_evidence", {
  eventId: uuid()
    .primaryKey()
    .references(() => attendanceEvents.id),
  latitude: doublePrecision(),
  longitude: doublePrecision(),
  accuracyM: doublePrecision(),
  distanceM: doublePrecision(),
  ip: inet(),
  userAgent: text(),
  deviceId: uuid().references(() => devices.id),
  capturedAt: tz().notNull(),
  purgedAt: tz(),
});

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

export const attendanceFlags = pgTable(
  "attendance_flags",
  {
    id: uuid().primaryKey().defaultRandom(),
    employeeId: text()
      .notNull()
      .references(() => user.id),
    workplaceId: uuid()
      .notNull()
      .references(() => workplaces.id),
    eventId: uuid().references(() => attendanceEvents.id),
    sessionId: uuid().references(() => verificationSessions.id),
    type: flagType().notNull(),
    informational: boolean().notNull().default(false),
    origin: flagOrigin().notNull(),
    raisedBy: text().references(() => user.id),
    note: text(),
    status: flagStatus().notNull().default("open"),
    resolvedBy: text().references(() => user.id),
    resolvedAt: tz(),
    resolutionReason: text(),
    createdAt: tz().notNull(),
  },
  (t) => [
    check(
      "flag_not_self_resolved",
      sql`${t.resolvedBy} is null or (${t.resolvedBy} <> ${t.employeeId} and ${t.resolvedBy} is distinct from ${t.raisedBy})`,
    ),
    check(
      "flag_resolution_complete",
      sql`${t.status} = 'open' or (${t.resolvedBy} is not null and ${t.resolutionReason} is not null and ${t.resolvedAt} is not null)`,
    ),
    check("flag_target", sql`${t.eventId} is not null or ${t.sessionId} is not null`),
    check("flag_human_origin", sql`${t.origin} = 'system' or ${t.raisedBy} is not null`),
    index("flag_queue_idx").on(t.workplaceId, t.status, t.createdAt),
    index("flag_event_idx").on(t.eventId),
    uniqueIndex("flag_long_shift_once")
      .on(t.eventId)
      .where(sql`${t.type} = 'long_shift'`),
  ],
);

// ---------------------------------------------------------------------------
// Audit (append-only)
// ---------------------------------------------------------------------------

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial({ mode: "number" }).primaryKey(),
    occurredAt: tz().notNull().defaultNow(),
    actorId: text().references(() => user.id),
    actorRole: text(),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text().notNull(),
    before: jsonb(),
    after: jsonb(),
    reason: text(),
    requestId: text(),
    ip: inet(),
  },
  (t) => [index("audit_entity_idx").on(t.entityType, t.entityId), index("audit_actor_idx").on(t.actorId, t.occurredAt)],
);

// ---------------------------------------------------------------------------
// Schedules, holidays, overtime and leave (payroll phase 1)
// ---------------------------------------------------------------------------

const cancelComplete = (name: string, t: { cancelledAt: unknown; cancelledBy: unknown; cancelReason: unknown }) =>
  check(
    name,
    sql`(${t.cancelledAt} is null) = (${t.cancelledBy} is null) and (${t.cancelledAt} is null or ${t.cancelReason} is not null)`,
  );

/** A weekly schedule template. Templates are never edited once created, so past timesheets never change. */
export const workSchedules = pgTable("work_schedules", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  active: boolean().notNull().default(true),
  createdBy: text()
    .notNull()
    .references(() => user.id),
  createdAt: createdAt(),
});

/** One row per weekday (0 = Sunday). An end time earlier than the start time ends the next day. */
export const workScheduleDays = pgTable(
  "work_schedule_days",
  {
    scheduleId: uuid()
      .notNull()
      .references(() => workSchedules.id),
    weekday: smallint().notNull(),
    isRestDay: boolean().notNull(),
    startTime: time(),
    endTime: time(),
    breakMinutes: integer().notNull().default(60),
    /** Null means the break may be taken at any point in the shift. */
    breakStart: time(),
  },
  (t) => [
    primaryKey({ columns: [t.scheduleId, t.weekday] }),
    check("schedule_day_weekday", sql`${t.weekday} between 0 and 6`),
    check(
      "schedule_day_times",
      sql`${t.isRestDay} or (${t.startTime} is not null and ${t.endTime} is not null and ${t.startTime} <> ${t.endTime})`,
    ),
    check("schedule_day_break", sql`${t.breakMinutes} between 0 and 240`),
  ],
);

export const scheduleAssignments = pgTable(
  "schedule_assignments",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    scheduleId: uuid()
      .notNull()
      .references(() => workSchedules.id),
    effectiveFrom: date({ mode: "string" }).notNull(),
    reason: text().notNull(),
    createdBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    cancelledAt: tz(),
    cancelledBy: text().references(() => user.id),
    cancelReason: text(),
  },
  (t) => [
    cancelComplete("schedule_assignment_cancel_complete", t),
    uniqueIndex("schedule_assignment_once")
      .on(t.userId, t.effectiveFrom)
      .where(sql`${t.cancelledAt} is null`),
    index("schedule_assignment_user_idx").on(t.userId, t.effectiveFrom),
  ],
);

export const scheduleOverrides = pgTable(
  "schedule_overrides",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    workDate: date({ mode: "string" }).notNull(),
    isRestDay: boolean().notNull(),
    startTime: time(),
    endTime: time(),
    breakMinutes: integer().notNull().default(60),
    breakStart: time(),
    reason: text().notNull(),
    createdBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    cancelledAt: tz(),
    cancelledBy: text().references(() => user.id),
    cancelReason: text(),
  },
  (t) => [
    check(
      "schedule_override_times",
      sql`${t.isRestDay} or (${t.startTime} is not null and ${t.endTime} is not null and ${t.startTime} <> ${t.endTime})`,
    ),
    check("schedule_override_break", sql`${t.breakMinutes} between 0 and 240`),
    cancelComplete("schedule_override_cancel_complete", t),
    uniqueIndex("schedule_override_once")
      .on(t.userId, t.workDate)
      .where(sql`${t.cancelledAt} is null`),
  ],
);

export const holidays = pgTable(
  "holidays",
  {
    id: uuid().primaryKey().defaultRandom(),
    holidayDate: date({ mode: "string" }).notNull(),
    name: text().notNull(),
    kind: holidayKind().notNull(),
    /** Null means a national holiday. */
    workplaceId: uuid().references(() => workplaces.id),
    proclamation: text(),
    createdBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    cancelledAt: tz(),
    cancelledBy: text().references(() => user.id),
    cancelReason: text(),
  },
  (t) => [
    cancelComplete("holiday_cancel_complete", t),
    uniqueIndex("holiday_once")
      .on(
        t.holidayDate,
        sql`coalesce(${t.workplaceId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        sql`lower(${t.name})`,
      )
      .where(sql`${t.cancelledAt} is null`),
    index("holiday_date_idx").on(t.holidayDate),
  ],
);

export const overtimeRequests = pgTable(
  "overtime_requests",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    workplaceId: uuid()
      .notNull()
      .references(() => workplaces.id),
    workDate: date({ mode: "string" }).notNull(),
    startsAt: tz().notNull(),
    endsAt: tz().notNull(),
    reason: text().notNull(),
    status: overtimeStatus().notNull().default("pending"),
    filedBy: text()
      .notNull()
      .references(() => user.id),
    decidedBy: text().references(() => user.id),
    decidedAt: tz(),
    decisionReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    check("overtime_range", sql`${t.endsAt} > ${t.startsAt} and ${t.endsAt} - ${t.startsAt} <= interval '24 hours'`),
    check("overtime_not_self", sql`${t.decidedBy} is null or ${t.decidedBy} <> ${t.userId}`),
    check(
      "overtime_decision_complete",
      sql`${t.status} in ('pending', 'withdrawn') or (${t.decidedBy} is not null and ${t.decidedAt} is not null and ${t.decisionReason} is not null)`,
    ),
    index("overtime_queue_idx").on(t.workplaceId, t.status, t.workDate),
    index("overtime_user_idx").on(t.userId, t.workDate),
  ],
);

export const leaveTypes = pgTable("leave_types", {
  code: text().primaryKey(),
  label: text().notNull(),
  paid: boolean().notNull(),
  countsAgainstBalance: boolean().notNull(),
  active: boolean().notNull().default(true),
});

export const leaveRecords = pgTable(
  "leave_records",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    leaveDate: date({ mode: "string" }).notNull(),
    leaveType: text()
      .notNull()
      .references(() => leaveTypes.code),
    portion: leavePortion().notNull().default("full"),
    reason: text().notNull(),
    recordedBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    cancelledAt: tz(),
    cancelledBy: text().references(() => user.id),
    cancelReason: text(),
  },
  (t) => [
    check("leave_not_self", sql`${t.recordedBy} <> ${t.userId}`),
    cancelComplete("leave_cancel_complete", t),
    uniqueIndex("leave_once_per_day")
      .on(t.userId, t.leaveDate)
      .where(sql`${t.cancelledAt} is null`),
  ],
);

export const leaveCredits = pgTable(
  "leave_credits",
  {
    userId: text()
      .notNull()
      .references(() => user.id),
    year: integer().notNull(),
    leaveType: text()
      .notNull()
      .references(() => leaveTypes.code),
    days: numeric({ precision: 5, scale: 1, mode: "number" }).notNull(),
    setBy: text()
      .notNull()
      .references(() => user.id),
    setAt: tz().notNull().defaultNow(),
    reason: text().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.year, t.leaveType] }),
    check("leave_credit_not_self", sql`${t.setBy} <> ${t.userId}`),
    check("leave_credit_days", sql`${t.days} >= 0 and ${t.days} <= 365`),
  ],
);

// ---------------------------------------------------------------------------
// Pay records, rates and statutory tables (payroll phase 2)
// ---------------------------------------------------------------------------

const centavos = () => bigint({ mode: "number" });

export const departments = pgTable(
  "departments",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("department_name_once").on(sql`lower(${t.name})`)],
);

/** Government and bank numbers are AES-GCM sealed (see server/payroll/vault.ts), never stored in clear. */
export const employeePayProfiles = pgTable(
  "employee_pay_profiles",
  {
    userId: text()
      .primaryKey()
      .references(() => user.id),
    employeeCode: text().notNull(),
    firstName: text().notNull(),
    middleName: text(),
    lastName: text().notNull(),
    suffix: text(),
    departmentId: uuid().references(() => departments.id),
    designation: text(),
    dateHired: date({ mode: "string" }).notNull(),
    dateSeparated: date({ mode: "string" }),
    birthDate: date({ mode: "string" }),
    payBasis: payBasis().notNull().default("daily"),
    taxStatus: taxStatus().notNull().default("regular"),
    paymentMethod: paymentMethod().notNull().default("cash"),
    bankName: text(),
    sssEnc: bytea(),
    philhealthEnc: bytea(),
    pagibigEnc: bytea(),
    tinEnc: bytea(),
    bankAccountEnc: bytea(),
    createdAt: createdAt(),
    updatedBy: text()
      .notNull()
      .references(() => user.id),
    updatedAt: tz().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pay_profile_code_once").on(sql`lower(${t.employeeCode})`),
    check("pay_profile_not_self", sql`${t.updatedBy} <> ${t.userId}`),
    check("pay_profile_separation", sql`${t.dateSeparated} is null or ${t.dateSeparated} >= ${t.dateHired}`),
  ],
);

/** Append-only: a raise is a new row from a date, never an edit. */
export const payRates = pgTable(
  "pay_rates",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    dailyRateCentavos: centavos().notNull(),
    effectiveFrom: date({ mode: "string" }).notNull(),
    reason: text().notNull(),
    createdBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    check("pay_rate_positive", sql`${t.dailyRateCentavos} > 0`),
    check("pay_rate_not_self", sql`${t.createdBy} <> ${t.userId}`),
    uniqueIndex("pay_rate_once_per_date").on(t.userId, t.effectiveFrom),
  ],
);

/**
 * Totals paid by the previous system before go-live, entered by hand. Append-only: the latest entry for a
 * person and year is the one in force, and earlier entries stay as history.
 */
export const payrollOpeningBalances = pgTable(
  "payroll_opening_balances",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    year: integer().notNull(),
    throughDate: date({ mode: "string" }).notNull(),
    grossCentavos: centavos().notNull(),
    taxableCentavos: centavos().notNull(),
    taxWithheldCentavos: centavos().notNull(),
    sssEeCentavos: centavos().notNull(),
    philhealthEeCentavos: centavos().notNull(),
    pagibigEeCentavos: centavos().notNull(),
    basicFor13thCentavos: centavos().notNull(),
    nontaxableBenefitsCentavos: centavos().notNull(),
    goliveMonthSssEeCentavos: centavos().notNull().default(0),
    goliveMonthPhilhealthEeCentavos: centavos().notNull().default(0),
    goliveMonthPagibigEeCentavos: centavos().notNull().default(0),
    reason: text().notNull(),
    enteredBy: text()
      .notNull()
      .references(() => user.id),
    enteredAt: tz().notNull().defaultNow(),
  },
  (t) => [
    check("opening_not_self", sql`${t.enteredBy} <> ${t.userId}`),
    check("opening_through_in_year", sql`extract(year from ${t.throughDate}) = ${t.year}`),
    check(
      "opening_non_negative",
      sql`least(${t.grossCentavos}, ${t.taxableCentavos}, ${t.taxWithheldCentavos}, ${t.sssEeCentavos}, ${t.philhealthEeCentavos}, ${t.pagibigEeCentavos}, ${t.basicFor13thCentavos}, ${t.nontaxableBenefitsCentavos}, ${t.goliveMonthSssEeCentavos}, ${t.goliveMonthPhilhealthEeCentavos}, ${t.goliveMonthPagibigEeCentavos}) >= 0`,
    ),
    index("opening_user_year_idx").on(t.userId, t.year, t.enteredAt),
  ],
);

/** Premium pay multipliers. Append-only; the version in force on a period's end date applies. */
export const payRuleSets = pgTable("pay_rule_sets", {
  id: uuid().primaryKey().defaultRandom(),
  effectiveFrom: date({ mode: "string" }).notNull().unique(),
  rules: jsonb().notNull(),
  sourceNote: text().notNull(),
  /** Null for versions seeded by a migration. */
  createdBy: text().references(() => user.id),
  createdAt: createdAt(),
});

/** SSS, PhilHealth, Pag-IBIG and withholding tax tables. Append-only, one version per kind and date. */
export const statutoryTables = pgTable(
  "statutory_tables",
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: statutoryKind().notNull(),
    effectiveFrom: date({ mode: "string" }).notNull(),
    table: jsonb().notNull(),
    sourceNote: text().notNull(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("statutory_once_per_date").on(t.kind, t.effectiveFrom)],
);

// ---------------------------------------------------------------------------
// Pay schedule, payroll runs and payslips (payroll phase 3)
// ---------------------------------------------------------------------------

/** Append-only. A version applies to periods whose coverage starts on or after effectiveFrom. */
export const payScheduleVersions = pgTable("pay_schedule_versions", {
  id: uuid().primaryKey().defaultRandom(),
  effectiveFrom: date({ mode: "string" }).notNull().unique(),
  schedule: jsonb().notNull(),
  reason: text().notNull(),
  createdBy: text().references(() => user.id),
  createdAt: createdAt(),
});

/** Append-only. The latest entry for a period moves its pay date; coverage only changes through the schedule. */
export const payDateOverrides = pgTable(
  "pay_date_overrides",
  {
    id: uuid().primaryKey().defaultRandom(),
    periodStartsOn: date({ mode: "string" }).notNull(),
    payDate: date({ mode: "string" }).notNull(),
    reason: text().notNull(),
    createdBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index("pay_date_override_period_idx").on(t.periodStartsOn, t.createdAt)],
);

export const payrollRuns = pgTable(
  "payroll_runs",
  {
    id: uuid().primaryKey().defaultRandom(),
    kind: periodKind().notNull(),
    startsOn: date({ mode: "string" }).notNull(),
    endsOn: date({ mode: "string" }).notNull(),
    payDate: date({ mode: "string" }).notNull(),
    status: runStatus().notNull().default("draft"),
    preparedBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    computedBy: text().references(() => user.id),
    computedAt: tz(),
    submittedBy: text().references(() => user.id),
    submittedAt: tz(),
    approvedBy: text().references(() => user.id),
    approvedAt: tz(),
    releasedBy: text().references(() => user.id),
    releasedAt: tz(),
    cancelledBy: text().references(() => user.id),
    cancelledAt: tz(),
    cancelReason: text(),
    returnReason: text(),
    /** Rule and table versions, blocking issues and warnings from the last computation. */
    versions: jsonb(),
    issues: jsonb(),
    warnings: jsonb(),
    /** Digest of the computed payslips and issues; a different digest at approval means inputs changed. */
    fingerprint: text(),
  },
  (t) => [
    check("run_dates", sql`${t.endsOn} >= ${t.startsOn} and ${t.payDate} >= ${t.startsOn}`),
    check(
      "run_approver_independent",
      sql`${t.approvedBy} is null or (${t.approvedBy} <> ${t.preparedBy} and ${t.approvedBy} is distinct from ${t.computedBy})`,
    ),
    check(
      "run_cancel_complete",
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancelledBy} is not null and ${t.cancelReason} is not null)`,
    ),
    uniqueIndex("run_one_live_per_period")
      .on(t.kind, t.startsOn)
      .where(sql`${t.status} <> 'cancelled'`),
    index("run_pay_date_idx").on(t.payDate),
  ],
);

export const payslips = pgTable(
  "payslips",
  {
    id: uuid().primaryKey().defaultRandom(),
    runId: uuid()
      .notNull()
      .references(() => payrollRuns.id),
    userId: text()
      .notNull()
      .references(() => user.id),
    grossCentavos: centavos().notNull(),
    deductionsCentavos: centavos().notNull(),
    netCentavos: centavos().notNull(),
    employerCentavos: centavos().notNull(),
    /** Income the withholding tax was worked out on (taxable earnings less employee contributions). */
    taxableCentavos: centavos().notNull(),
    taxCentavos: centavos().notNull(),
    sssEeCentavos: centavos().notNull(),
    philhealthEeCentavos: centavos().notNull(),
    pagibigEeCentavos: centavos().notNull(),
    /** Basic pay counted for the 13th month. */
    basicCentavos: centavos().notNull(),
    /** 13th-month and other benefits paid in this payslip (for the ₱90,000 exemption). */
    benefitsCentavos: centavos().notNull(),
    /** Compensation counted for the month's contributions. */
    compensationCentavos: centavos().notNull(),
    inputs: jsonb().notNull(),
    daily: jsonb().notNull(),
    warnings: jsonb().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("payslip_once_per_run").on(t.runId, t.userId), index("payslip_user_idx").on(t.userId)],
);

export const recurringDeductions = pgTable(
  "recurring_deductions",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    kind: deductionKind().notNull(),
    description: text().notNull(),
    principalCentavos: centavos().notNull(),
    perPeriodCentavos: centavos().notNull(),
    /** First pay date it is deducted on. */
    startsOn: date({ mode: "string" }).notNull(),
    status: deductionStatus().notNull().default("active"),
    statusReason: text(),
    reason: text().notNull(),
    createdBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    updatedAt: tz().notNull().defaultNow(),
  },
  (t) => [
    check("deduction_amounts", sql`${t.principalCentavos} > 0 and ${t.perPeriodCentavos} > 0`),
    check("deduction_not_self", sql`${t.createdBy} <> ${t.userId}`),
    index("deduction_user_idx").on(t.userId),
  ],
);

export const payAdjustments = pgTable(
  "pay_adjustments",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text()
      .notNull()
      .references(() => user.id),
    /** The regular period it is paid in, by its coverage start date. */
    periodStartsOn: date({ mode: "string" }).notNull(),
    direction: adjustmentDirection().notNull(),
    taxable: boolean().notNull(),
    description: text().notNull(),
    amountCentavos: centavos().notNull(),
    reason: text(),
    status: adjustmentStatus().notNull(),
    /** For retroactive differences: the released payslip being corrected. */
    retroOfPayslipId: uuid().references(() => payslips.id),
    /** Null when proposed by the system. */
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
    decidedBy: text().references(() => user.id),
    decidedAt: tz(),
    decisionReason: text(),
  },
  (t) => [
    check("adjustment_amount", sql`${t.amountCentavos} > 0`),
    check(
      "adjustment_not_self",
      sql`(${t.createdBy} is null or ${t.createdBy} <> ${t.userId}) and (${t.decidedBy} is null or ${t.decidedBy} <> ${t.userId})`,
    ),
    check("adjustment_manual_reason", sql`${t.retroOfPayslipId} is not null or ${t.reason} is not null`),
    index("adjustment_period_idx").on(t.periodStartsOn, t.status),
    index("adjustment_user_idx").on(t.userId),
  ],
);

export const payslipLines = pgTable(
  "payslip_lines",
  {
    id: uuid().primaryKey().defaultRandom(),
    payslipId: uuid()
      .notNull()
      .references(() => payslips.id, { onDelete: "cascade" }),
    sort: integer().notNull(),
    section: lineSection().notNull(),
    code: text().notNull(),
    label: text().notNull(),
    quantity: numeric({ precision: 10, scale: 2, mode: "number" }),
    unit: text(),
    amountCentavos: centavos().notNull(),
    taxable: boolean().notNull().default(false),
    recurringDeductionId: uuid().references(() => recurringDeductions.id),
    adjustmentId: uuid().references(() => payAdjustments.id),
  },
  (t) => [
    index("payslip_line_payslip_idx").on(t.payslipId),
    index("payslip_line_deduction_idx").on(t.recurringDeductionId),
  ],
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text().notNull(),
    windowStart: tz().notNull(),
    count: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

export type User = typeof user.$inferSelect;
export type StoreDevicePairing = typeof storeDevicePairings.$inferSelect;
export type DeviceRegistration = typeof deviceRegistrations.$inferSelect;
export type DeviceChangeRequest = typeof deviceChangeRequests.$inferSelect;
export type PermissionGrant = typeof permissionGrants.$inferSelect;
export type Workplace = typeof workplaces.$inferSelect;
export type DutyAssignment = typeof dutyAssignments.$inferSelect;
export type TempVerifierGrant = typeof tempVerifierGrants.$inferSelect;
export type VerificationSession = typeof verificationSessions.$inferSelect;
export type AttendanceEvent = typeof attendanceEvents.$inferSelect;
export type AttendanceFlag = typeof attendanceFlags.$inferSelect;
export type CorrectionRequest = typeof correctionRequests.$inferSelect;
export type ScanAttempt = typeof scanAttempts.$inferSelect;
export type WorkSchedule = typeof workSchedules.$inferSelect;
export type WorkScheduleDay = typeof workScheduleDays.$inferSelect;
export type ScheduleAssignment = typeof scheduleAssignments.$inferSelect;
export type ScheduleOverride = typeof scheduleOverrides.$inferSelect;
export type Holiday = typeof holidays.$inferSelect;
export type OvertimeRequest = typeof overtimeRequests.$inferSelect;
export type LeaveRecord = typeof leaveRecords.$inferSelect;
export type PayProfile = typeof employeePayProfiles.$inferSelect;
export type PayRate = typeof payRates.$inferSelect;
export type OpeningBalance = typeof payrollOpeningBalances.$inferSelect;
export type PayrollRun = typeof payrollRuns.$inferSelect;
export type Payslip = typeof payslips.$inferSelect;
export type PayslipLine = typeof payslipLines.$inferSelect;
export type RecurringDeduction = typeof recurringDeductions.$inferSelect;
export type PayAdjustment = typeof payAdjustments.$inferSelect;
