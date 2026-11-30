CREATE TYPE "public"."attendance_action" AS ENUM('clock_in', 'clock_out');--> statement-breakpoint
CREATE TYPE "public"."authority_type" AS ENUM('duty', 'temporary', 'manager');--> statement-breakpoint
CREATE TYPE "public"."correction_kind" AS ENUM('add_missing', 'void', 'change_time');--> statement-breakpoint
CREATE TYPE "public"."correction_status" AS ENUM('pending', 'approved', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."event_source" AS ENUM('qr', 'exception', 'correction');--> statement-breakpoint
CREATE TYPE "public"."event_type" AS ENUM('clock_in', 'clock_out', 'void');--> statement-breakpoint
CREATE TYPE "public"."flag_origin" AS ENUM('system', 'verifier', 'manager');--> statement-breakpoint
CREATE TYPE "public"."flag_status" AS ENUM('open', 'upheld', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."flag_type" AS ENUM('outside_geofence', 'gps_unavailable', 'shared_device', 'new_device', 'exception_clock_out', 'exception_clock_in', 'long_shift', 'quick_reversal', 'lead_flag', 'verifier_outside_geofence', 'exception_duty', 'temp_verifier_event');--> statement-breakpoint
CREATE TYPE "public"."geo_status" AS ENUM('inside', 'outside', 'unavailable');--> statement-breakpoint
CREATE TYPE "public"."grant_decider" AS ENUM('duty_lead', 'manager');--> statement-breakpoint
CREATE TYPE "public"."grant_status" AS ENUM('pending', 'approved', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."scan_result" AS ENUM('accepted', 'expired', 'invalid_signature', 'session_inactive', 'self_verify', 'policy_denied', 'duplicate', 'rate_limited');--> statement-breakpoint
CREATE TYPE "public"."session_end_reason" AS ENUM('manual', 'authority_expired', 'revoked', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('employee', 'manager', 'admin');--> statement-breakpoint
CREATE TYPE "public"."verification_status" AS ENUM('verified', 'unverified', 'manager_corrected');--> statement-breakpoint
CREATE TYPE "public"."verifier_type" AS ENUM('duty_lead', 'duty_exception', 'temporary', 'manager');--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" text NOT NULL,
	"workplace_id" uuid NOT NULL,
	"event_type" "event_type" NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"source" "event_source" NOT NULL,
	"verification_status" "verification_status" NOT NULL,
	"session_id" uuid,
	"scan_attempt_id" uuid,
	"verifier_id" text,
	"verifier_type" "verifier_type",
	"original_lead_id" text,
	"authorised_by_id" text,
	"authority_starts_at" timestamp with time zone,
	"authority_ends_at" timestamp with time zone,
	"temp_grant_id" uuid,
	"geo_status" "geo_status",
	"distance_band" text,
	"exception_reason" text,
	"voids_event_id" uuid,
	"correction_request_id" uuid,
	"created_by" text NOT NULL,
	CONSTRAINT "attendance_events_scanAttemptId_unique" UNIQUE("scan_attempt_id"),
	CONSTRAINT "event_not_self_verified" CHECK ("attendance_events"."verifier_id" is null or "attendance_events"."verifier_id" <> "attendance_events"."employee_id"),
	CONSTRAINT "event_qr_complete" CHECK ("attendance_events"."source" <> 'qr' or ("attendance_events"."session_id" is not null and "attendance_events"."scan_attempt_id" is not null and "attendance_events"."verifier_id" is not null and "attendance_events"."verifier_type" is not null)),
	CONSTRAINT "event_temp_snapshot" CHECK ("attendance_events"."verifier_type" is distinct from 'temporary' or ("attendance_events"."temp_grant_id" is not null and "attendance_events"."authorised_by_id" is not null and "attendance_events"."authority_starts_at" is not null and "attendance_events"."authority_ends_at" is not null)),
	CONSTRAINT "event_exception_shape" CHECK ("attendance_events"."source" <> 'exception' or ("attendance_events"."exception_reason" is not null and "attendance_events"."verification_status" = 'unverified' and "attendance_events"."event_type" in ('clock_in', 'clock_out'))),
	CONSTRAINT "event_void_ref" CHECK (("attendance_events"."event_type" = 'void') = ("attendance_events"."voids_event_id" is not null)),
	CONSTRAINT "event_void_source" CHECK ("attendance_events"."event_type" <> 'void' or "attendance_events"."source" = 'correction'),
	CONSTRAINT "event_qr_time" CHECK ("attendance_events"."source" <> 'qr' or "attendance_events"."effective_at" = "attendance_events"."recorded_at"),
	CONSTRAINT "event_correction_ref" CHECK (("attendance_events"."source" = 'correction') = ("attendance_events"."correction_request_id" is not null and "attendance_events"."verification_status" = 'manager_corrected'))
);
--> statement-breakpoint
CREATE TABLE "attendance_evidence" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"latitude" double precision,
	"longitude" double precision,
	"accuracy_m" double precision,
	"distance_m" double precision,
	"ip" "inet",
	"user_agent" text,
	"device_id" uuid,
	"captured_at" timestamp with time zone NOT NULL,
	"purged_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "attendance_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" text NOT NULL,
	"workplace_id" uuid NOT NULL,
	"event_id" uuid,
	"session_id" uuid,
	"type" "flag_type" NOT NULL,
	"informational" boolean DEFAULT false NOT NULL,
	"origin" "flag_origin" NOT NULL,
	"raised_by" text,
	"note" text,
	"status" "flag_status" DEFAULT 'open' NOT NULL,
	"resolved_by" text,
	"resolved_at" timestamp with time zone,
	"resolution_reason" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "flag_not_self_resolved" CHECK ("attendance_flags"."resolved_by" is null or ("attendance_flags"."resolved_by" <> "attendance_flags"."employee_id" and "attendance_flags"."resolved_by" is distinct from "attendance_flags"."raised_by")),
	CONSTRAINT "flag_resolution_complete" CHECK ("attendance_flags"."status" = 'open' or ("attendance_flags"."resolved_by" is not null and "attendance_flags"."resolution_reason" is not null and "attendance_flags"."resolved_at" is not null)),
	CONSTRAINT "flag_target" CHECK ("attendance_flags"."event_id" is not null or "attendance_flags"."session_id" is not null),
	CONSTRAINT "flag_human_origin" CHECK ("attendance_flags"."origin" = 'system' or "attendance_flags"."raised_by" is not null)
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_id" text,
	"actor_role" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"reason" text,
	"request_id" text,
	"ip" "inet"
);
--> statement-breakpoint
CREATE TABLE "correction_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" text NOT NULL,
	"workplace_id" uuid NOT NULL,
	"kind" "correction_kind" NOT NULL,
	"target_event_id" uuid,
	"requested_event_type" "attendance_action",
	"requested_effective_at" timestamp with time zone,
	"reason" text NOT NULL,
	"status" "correction_status" DEFAULT 'pending' NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"decision_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "correction_not_self" CHECK ("correction_requests"."reviewed_by" is null or "correction_requests"."reviewed_by" <> "correction_requests"."employee_id"),
	CONSTRAINT "correction_decision_complete" CHECK ("correction_requests"."status" in ('pending', 'withdrawn') or ("correction_requests"."reviewed_by" is not null and "correction_requests"."decision_reason" is not null and "correction_requests"."reviewed_at" is not null)),
	CONSTRAINT "correction_shape" CHECK (("correction_requests"."kind" = 'add_missing' and "correction_requests"."target_event_id" is null and "correction_requests"."requested_event_type" is not null and "correction_requests"."requested_effective_at" is not null)
       or ("correction_requests"."kind" = 'void' and "correction_requests"."target_event_id" is not null)
       or ("correction_requests"."kind" = 'change_time' and "correction_requests"."target_event_id" is not null and "correction_requests"."requested_effective_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"device_token_hash" text NOT NULL,
	"user_agent" text,
	"first_seen" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "duty_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" text NOT NULL,
	"workplace_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"is_exception" boolean DEFAULT false NOT NULL,
	"exception_reason" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text,
	CONSTRAINT "duty_ends_after_starts" CHECK ("duty_assignments"."ends_at" > "duty_assignments"."starts_at"),
	CONSTRAINT "duty_exception_reason" CHECK (not "duty_assignments"."is_exception" or "duty_assignments"."exception_reason" is not null),
	CONSTRAINT "duty_exception_not_self" CHECK (not "duty_assignments"."is_exception" or "duty_assignments"."created_by" <> "duty_assignments"."lead_id"),
	CONSTRAINT "duty_cancel_complete" CHECK (("duty_assignments"."cancelled_at" is null) = ("duty_assignments"."cancelled_by" is null) and ("duty_assignments"."cancelled_at" is null or "duty_assignments"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "manager_workplaces" (
	"manager_id" text NOT NULL,
	"workplace_id" uuid NOT NULL,
	CONSTRAINT "manager_workplaces_manager_id_workplace_id_pk" PRIMARY KEY("manager_id","workplace_id")
);
--> statement-breakpoint
CREATE TABLE "privacy_notice_acceptances" (
	"user_id" text NOT NULL,
	"notice_version" text NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "privacy_notice_acceptances_user_id_notice_version_pk" PRIMARY KEY("user_id","notice_version")
);
--> statement-breakpoint
CREATE TABLE "privacy_notices" (
	"version" text PRIMARY KEY NOT NULL,
	"body_md" text NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_by" text
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_limits_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
CREATE TABLE "scan_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" text NOT NULL,
	"session_id" uuid,
	"token_window" bigint,
	"result" "scan_result" NOT NULL,
	"suggested_action" "attendance_action",
	"nonce_hash" text,
	"nonce_expires_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	"ip" "inet",
	"user_agent" text,
	"device_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"purged_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "temp_verifier_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grantee_id" text NOT NULL,
	"workplace_id" uuid NOT NULL,
	"original_lead_id" text,
	"original_duty_assignment_id" uuid,
	"requested_at" timestamp with time zone,
	"request_reason" text,
	"status" "grant_status" DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decided_by_role" "grant_decider",
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"valid_from" timestamp with time zone,
	"valid_until" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"revoke_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grant_not_self" CHECK ("temp_verifier_grants"."decided_by" is null or "temp_verifier_grants"."decided_by" <> "temp_verifier_grants"."grantee_id"),
	CONSTRAINT "grant_approved_window" CHECK ("temp_verifier_grants"."status" <> 'approved' or ("temp_verifier_grants"."valid_from" is not null and "temp_verifier_grants"."valid_until" > "temp_verifier_grants"."valid_from" and "temp_verifier_grants"."decided_by" is not null)),
	CONSTRAINT "grant_rejected_reason" CHECK ("temp_verifier_grants"."status" <> 'rejected' or "temp_verifier_grants"."decision_reason" is not null),
	CONSTRAINT "grant_revoke_complete" CHECK ("temp_verifier_grants"."revoked_at" is null or ("temp_verifier_grants"."revoked_by" is not null and "temp_verifier_grants"."revoke_reason" is not null)),
	CONSTRAINT "grant_request_reason" CHECK ("temp_verifier_grants"."requested_at" is null or "temp_verifier_grants"."request_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "two_factor" (
	"id" text PRIMARY KEY NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" text NOT NULL,
	"verified" boolean DEFAULT true,
	"failed_verification_count" integer DEFAULT 0,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"username" text,
	"display_username" text,
	"two_factor_enabled" boolean DEFAULT false,
	"role" "user_role" DEFAULT 'employee' NOT NULL,
	"is_lead_eligible" boolean DEFAULT false NOT NULL,
	"temp_verifier_eligible" boolean DEFAULT true NOT NULL,
	"home_workplace_id" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email"),
	CONSTRAINT "user_username_unique" UNIQUE("username"),
	CONSTRAINT "user_admin_not_lead" CHECK (not ("user"."role" = 'admin' and "user"."is_lead_eligible"))
);
--> statement-breakpoint
CREATE TABLE "user_photos" (
	"user_id" text PRIMARY KEY NOT NULL,
	"content_type" text NOT NULL,
	"data" "bytea" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verification_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"verifier_id" text NOT NULL,
	"workplace_id" uuid NOT NULL,
	"authority_type" "authority_type" NOT NULL,
	"duty_assignment_id" uuid,
	"temp_grant_id" uuid,
	"authorised_by_id" text,
	"original_lead_id" text,
	"authority_starts_at" timestamp with time zone NOT NULL,
	"authority_ends_at" timestamp with time zone NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" "session_end_reason",
	"start_geo_status" "geo_status" NOT NULL,
	CONSTRAINT "session_duty_ref" CHECK (("verification_sessions"."authority_type" = 'duty') = ("verification_sessions"."duty_assignment_id" is not null)),
	CONSTRAINT "session_temp_ref" CHECK (("verification_sessions"."authority_type" = 'temporary') = ("verification_sessions"."temp_grant_id" is not null)),
	CONSTRAINT "session_temp_authoriser" CHECK ("verification_sessions"."authority_type" <> 'temporary' or "verification_sessions"."authorised_by_id" is not null),
	CONSTRAINT "session_end_complete" CHECK (("verification_sessions"."ended_at" is null) = ("verification_sessions"."end_reason" is null))
);
--> statement-breakpoint
CREATE TABLE "workplaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"timezone" text DEFAULT 'Asia/Manila' NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"geofence_radius_m" integer DEFAULT 100 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workplaces_radius_positive" CHECK ("workplaces"."geofence_radius_m" > 0),
	CONSTRAINT "workplaces_lat" CHECK ("workplaces"."latitude" between -90 and 90),
	CONSTRAINT "workplaces_lng" CHECK ("workplaces"."longitude" between -180 and 180)
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_employee_id_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_workplace_id_workplaces_id_fk" FOREIGN KEY ("workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_session_id_verification_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."verification_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_scan_attempt_id_scan_attempts_id_fk" FOREIGN KEY ("scan_attempt_id") REFERENCES "public"."scan_attempts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_verifier_id_user_id_fk" FOREIGN KEY ("verifier_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_original_lead_id_user_id_fk" FOREIGN KEY ("original_lead_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_authorised_by_id_user_id_fk" FOREIGN KEY ("authorised_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_temp_grant_id_temp_verifier_grants_id_fk" FOREIGN KEY ("temp_grant_id") REFERENCES "public"."temp_verifier_grants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_voids_event_id_attendance_events_id_fk" FOREIGN KEY ("voids_event_id") REFERENCES "public"."attendance_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_correction_request_id_correction_requests_id_fk" FOREIGN KEY ("correction_request_id") REFERENCES "public"."correction_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_events" ADD CONSTRAINT "attendance_events_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_evidence" ADD CONSTRAINT "attendance_evidence_event_id_attendance_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."attendance_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_evidence" ADD CONSTRAINT "attendance_evidence_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_flags" ADD CONSTRAINT "attendance_flags_employee_id_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_flags" ADD CONSTRAINT "attendance_flags_workplace_id_workplaces_id_fk" FOREIGN KEY ("workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_flags" ADD CONSTRAINT "attendance_flags_event_id_attendance_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."attendance_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_flags" ADD CONSTRAINT "attendance_flags_session_id_verification_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."verification_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_flags" ADD CONSTRAINT "attendance_flags_raised_by_user_id_fk" FOREIGN KEY ("raised_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_flags" ADD CONSTRAINT "attendance_flags_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_employee_id_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_workplace_id_workplaces_id_fk" FOREIGN KEY ("workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_target_event_id_attendance_events_id_fk" FOREIGN KEY ("target_event_id") REFERENCES "public"."attendance_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_requests" ADD CONSTRAINT "correction_requests_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duty_assignments" ADD CONSTRAINT "duty_assignments_lead_id_user_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duty_assignments" ADD CONSTRAINT "duty_assignments_workplace_id_workplaces_id_fk" FOREIGN KEY ("workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duty_assignments" ADD CONSTRAINT "duty_assignments_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "duty_assignments" ADD CONSTRAINT "duty_assignments_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manager_workplaces" ADD CONSTRAINT "manager_workplaces_manager_id_user_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manager_workplaces" ADD CONSTRAINT "manager_workplaces_workplace_id_workplaces_id_fk" FOREIGN KEY ("workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_notice_acceptances" ADD CONSTRAINT "privacy_notice_acceptances_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_notice_acceptances" ADD CONSTRAINT "privacy_notice_acceptances_notice_version_privacy_notices_version_fk" FOREIGN KEY ("notice_version") REFERENCES "public"."privacy_notices"("version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_notices" ADD CONSTRAINT "privacy_notices_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_attempts" ADD CONSTRAINT "scan_attempts_employee_id_user_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_attempts" ADD CONSTRAINT "scan_attempts_session_id_verification_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."verification_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scan_attempts" ADD CONSTRAINT "scan_attempts_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temp_verifier_grants" ADD CONSTRAINT "temp_verifier_grants_grantee_id_user_id_fk" FOREIGN KEY ("grantee_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temp_verifier_grants" ADD CONSTRAINT "temp_verifier_grants_workplace_id_workplaces_id_fk" FOREIGN KEY ("workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temp_verifier_grants" ADD CONSTRAINT "temp_verifier_grants_original_lead_id_user_id_fk" FOREIGN KEY ("original_lead_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temp_verifier_grants" ADD CONSTRAINT "temp_verifier_grants_original_duty_assignment_id_duty_assignments_id_fk" FOREIGN KEY ("original_duty_assignment_id") REFERENCES "public"."duty_assignments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temp_verifier_grants" ADD CONSTRAINT "temp_verifier_grants_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temp_verifier_grants" ADD CONSTRAINT "temp_verifier_grants_revoked_by_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_factor" ADD CONSTRAINT "two_factor_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_home_workplace_id_workplaces_id_fk" FOREIGN KEY ("home_workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_photos" ADD CONSTRAINT "user_photos_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_sessions" ADD CONSTRAINT "verification_sessions_verifier_id_user_id_fk" FOREIGN KEY ("verifier_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_sessions" ADD CONSTRAINT "verification_sessions_workplace_id_workplaces_id_fk" FOREIGN KEY ("workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_sessions" ADD CONSTRAINT "verification_sessions_duty_assignment_id_duty_assignments_id_fk" FOREIGN KEY ("duty_assignment_id") REFERENCES "public"."duty_assignments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_sessions" ADD CONSTRAINT "verification_sessions_temp_grant_id_temp_verifier_grants_id_fk" FOREIGN KEY ("temp_grant_id") REFERENCES "public"."temp_verifier_grants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_sessions" ADD CONSTRAINT "verification_sessions_authorised_by_id_user_id_fk" FOREIGN KEY ("authorised_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_sessions" ADD CONSTRAINT "verification_sessions_original_lead_id_user_id_fk" FOREIGN KEY ("original_lead_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_void_once" ON "attendance_events" USING btree ("voids_event_id") WHERE "attendance_events"."voids_event_id" is not null;--> statement-breakpoint
CREATE INDEX "event_employee_effective_idx" ON "attendance_events" USING btree ("employee_id","effective_at");--> statement-breakpoint
CREATE INDEX "event_session_idx" ON "attendance_events" USING btree ("session_id","recorded_at");--> statement-breakpoint
CREATE INDEX "event_workplace_recorded_idx" ON "attendance_events" USING btree ("workplace_id","recorded_at");--> statement-breakpoint
CREATE INDEX "flag_queue_idx" ON "attendance_flags" USING btree ("workplace_id","status","created_at");--> statement-breakpoint
CREATE INDEX "flag_event_idx" ON "attendance_flags" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "flag_long_shift_once" ON "attendance_flags" USING btree ("event_id") WHERE "attendance_flags"."type" = 'long_shift';--> statement-breakpoint
CREATE INDEX "audit_entity_idx" ON "audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "audit_actor_idx" ON "audit_log" USING btree ("actor_id","occurred_at");--> statement-breakpoint
CREATE INDEX "correction_status_idx" ON "correction_requests" USING btree ("workplace_id","status","created_at");--> statement-breakpoint
CREATE INDEX "correction_employee_idx" ON "correction_requests" USING btree ("employee_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "devices_user_token" ON "devices" USING btree ("user_id","device_token_hash");--> statement-breakpoint
CREATE INDEX "devices_token_idx" ON "devices" USING btree ("device_token_hash");--> statement-breakpoint
CREATE INDEX "duty_workplace_time_idx" ON "duty_assignments" USING btree ("workplace_id","starts_at","ends_at");--> statement-breakpoint
CREATE INDEX "duty_lead_time_idx" ON "duty_assignments" USING btree ("lead_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "scan_nonce_hash" ON "scan_attempts" USING btree ("nonce_hash");--> statement-breakpoint
CREATE INDEX "scan_session_idx" ON "scan_attempts" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE INDEX "scan_employee_idx" ON "scan_attempts" USING btree ("employee_id","created_at");--> statement-breakpoint
CREATE INDEX "session_user_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "grant_workplace_status_idx" ON "temp_verifier_grants" USING btree ("workplace_id","status");--> statement-breakpoint
CREATE INDEX "grant_grantee_idx" ON "temp_verifier_grants" USING btree ("grantee_id","status");--> statement-breakpoint
CREATE INDEX "two_factor_user_idx" ON "two_factor" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "two_factor_secret_idx" ON "two_factor" USING btree ("secret");--> statement-breakpoint
CREATE UNIQUE INDEX "session_one_active_per_verifier" ON "verification_sessions" USING btree ("verifier_id") WHERE "verification_sessions"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "session_workplace_active_idx" ON "verification_sessions" USING btree ("workplace_id") WHERE "verification_sessions"."ended_at" is null;