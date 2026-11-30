CREATE TYPE "public"."holiday_kind" AS ENUM('regular', 'special_non_working', 'special_working');--> statement-breakpoint
CREATE TYPE "public"."leave_portion" AS ENUM('full', 'half');--> statement-breakpoint
CREATE TYPE "public"."overtime_status" AS ENUM('pending', 'approved', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TABLE "holidays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"holiday_date" date NOT NULL,
	"name" text NOT NULL,
	"kind" "holiday_kind" NOT NULL,
	"workplace_id" uuid,
	"proclamation" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text,
	CONSTRAINT "holiday_cancel_complete" CHECK (("holidays"."cancelled_at" is null) = ("holidays"."cancelled_by" is null) and ("holidays"."cancelled_at" is null or "holidays"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "leave_credits" (
	"user_id" text NOT NULL,
	"year" integer NOT NULL,
	"leave_type" text NOT NULL,
	"days" numeric(5, 1) NOT NULL,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "leave_credits_user_id_year_leave_type_pk" PRIMARY KEY("user_id","year","leave_type"),
	CONSTRAINT "leave_credit_not_self" CHECK ("leave_credits"."set_by" <> "leave_credits"."user_id"),
	CONSTRAINT "leave_credit_days" CHECK ("leave_credits"."days" >= 0 and "leave_credits"."days" <= 365)
);
--> statement-breakpoint
CREATE TABLE "leave_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"leave_date" date NOT NULL,
	"leave_type" text NOT NULL,
	"portion" "leave_portion" DEFAULT 'full' NOT NULL,
	"reason" text NOT NULL,
	"recorded_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text,
	CONSTRAINT "leave_not_self" CHECK ("leave_records"."recorded_by" <> "leave_records"."user_id"),
	CONSTRAINT "leave_cancel_complete" CHECK (("leave_records"."cancelled_at" is null) = ("leave_records"."cancelled_by" is null) and ("leave_records"."cancelled_at" is null or "leave_records"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "leave_types" (
	"code" text PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"paid" boolean NOT NULL,
	"counts_against_balance" boolean NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "overtime_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"workplace_id" uuid NOT NULL,
	"work_date" date NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"status" "overtime_status" DEFAULT 'pending' NOT NULL,
	"filed_by" text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "overtime_range" CHECK ("overtime_requests"."ends_at" > "overtime_requests"."starts_at" and "overtime_requests"."ends_at" - "overtime_requests"."starts_at" <= interval '24 hours'),
	CONSTRAINT "overtime_not_self" CHECK ("overtime_requests"."decided_by" is null or "overtime_requests"."decided_by" <> "overtime_requests"."user_id"),
	CONSTRAINT "overtime_decision_complete" CHECK ("overtime_requests"."status" in ('pending', 'withdrawn') or ("overtime_requests"."decided_by" is not null and "overtime_requests"."decided_at" is not null and "overtime_requests"."decision_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "schedule_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"schedule_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text,
	CONSTRAINT "schedule_assignment_cancel_complete" CHECK (("schedule_assignments"."cancelled_at" is null) = ("schedule_assignments"."cancelled_by" is null) and ("schedule_assignments"."cancelled_at" is null or "schedule_assignments"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "schedule_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"work_date" date NOT NULL,
	"is_rest_day" boolean NOT NULL,
	"start_time" time,
	"end_time" time,
	"break_minutes" integer DEFAULT 60 NOT NULL,
	"break_start" time,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text,
	CONSTRAINT "schedule_override_times" CHECK ("schedule_overrides"."is_rest_day" or ("schedule_overrides"."start_time" is not null and "schedule_overrides"."end_time" is not null and "schedule_overrides"."start_time" <> "schedule_overrides"."end_time")),
	CONSTRAINT "schedule_override_break" CHECK ("schedule_overrides"."break_minutes" between 0 and 240),
	CONSTRAINT "schedule_override_cancel_complete" CHECK (("schedule_overrides"."cancelled_at" is null) = ("schedule_overrides"."cancelled_by" is null) and ("schedule_overrides"."cancelled_at" is null or "schedule_overrides"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "work_schedule_days" (
	"schedule_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"is_rest_day" boolean NOT NULL,
	"start_time" time,
	"end_time" time,
	"break_minutes" integer DEFAULT 60 NOT NULL,
	"break_start" time,
	CONSTRAINT "work_schedule_days_schedule_id_weekday_pk" PRIMARY KEY("schedule_id","weekday"),
	CONSTRAINT "schedule_day_weekday" CHECK ("work_schedule_days"."weekday" between 0 and 6),
	CONSTRAINT "schedule_day_times" CHECK ("work_schedule_days"."is_rest_day" or ("work_schedule_days"."start_time" is not null and "work_schedule_days"."end_time" is not null and "work_schedule_days"."start_time" <> "work_schedule_days"."end_time")),
	CONSTRAINT "schedule_day_break" CHECK ("work_schedule_days"."break_minutes" between 0 and 240)
);
--> statement-breakpoint
CREATE TABLE "work_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "permission_grants" DROP CONSTRAINT "grant_known_permission";--> statement-breakpoint
ALTER TABLE "permission_grants" DROP CONSTRAINT "grant_org_wide_scope";--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_workplace_id_workplaces_id_fk" FOREIGN KEY ("workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_credits" ADD CONSTRAINT "leave_credits_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_credits" ADD CONSTRAINT "leave_credits_leave_type_leave_types_code_fk" FOREIGN KEY ("leave_type") REFERENCES "public"."leave_types"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_credits" ADD CONSTRAINT "leave_credits_set_by_user_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_records" ADD CONSTRAINT "leave_records_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_records" ADD CONSTRAINT "leave_records_leave_type_leave_types_code_fk" FOREIGN KEY ("leave_type") REFERENCES "public"."leave_types"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_records" ADD CONSTRAINT "leave_records_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leave_records" ADD CONSTRAINT "leave_records_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_workplace_id_workplaces_id_fk" FOREIGN KEY ("workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_filed_by_user_id_fk" FOREIGN KEY ("filed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "overtime_requests" ADD CONSTRAINT "overtime_requests_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_assignments" ADD CONSTRAINT "schedule_assignments_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_assignments" ADD CONSTRAINT "schedule_assignments_schedule_id_work_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."work_schedules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_assignments" ADD CONSTRAINT "schedule_assignments_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_assignments" ADD CONSTRAINT "schedule_assignments_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_overrides" ADD CONSTRAINT "schedule_overrides_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_overrides" ADD CONSTRAINT "schedule_overrides_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_overrides" ADD CONSTRAINT "schedule_overrides_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_schedule_days" ADD CONSTRAINT "work_schedule_days_schedule_id_work_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."work_schedules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_schedules" ADD CONSTRAINT "work_schedules_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "holiday_once" ON "holidays" USING btree ("holiday_date",coalesce("workplace_id", '00000000-0000-0000-0000-000000000000'::uuid),lower("name")) WHERE "holidays"."cancelled_at" is null;--> statement-breakpoint
CREATE INDEX "holiday_date_idx" ON "holidays" USING btree ("holiday_date");--> statement-breakpoint
CREATE UNIQUE INDEX "leave_once_per_day" ON "leave_records" USING btree ("user_id","leave_date") WHERE "leave_records"."cancelled_at" is null;--> statement-breakpoint
CREATE INDEX "overtime_queue_idx" ON "overtime_requests" USING btree ("workplace_id","status","work_date");--> statement-breakpoint
CREATE INDEX "overtime_user_idx" ON "overtime_requests" USING btree ("user_id","work_date");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_assignment_once" ON "schedule_assignments" USING btree ("user_id","effective_from") WHERE "schedule_assignments"."cancelled_at" is null;--> statement-breakpoint
CREATE INDEX "schedule_assignment_user_idx" ON "schedule_assignments" USING btree ("user_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_override_once" ON "schedule_overrides" USING btree ("user_id","work_date") WHERE "schedule_overrides"."cancelled_at" is null;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "grant_known_permission" CHECK ("permission_grants"."permission" in ('oversight.view', 'flags.decide', 'corrections.decide', 'evidence.view', 'duty.manage', 'temp.manage', 'sessions.verify', 'schedules.manage', 'overtime.decide', 'leave.manage', 'users.manage', 'workplaces.manage', 'settings.manage', 'privacy.manage', 'payroll.employees', 'payroll.prepare', 'payroll.approve', 'payroll.configure'));--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "grant_org_wide_scope" CHECK ("permission_grants"."permission" not in ('users.manage', 'workplaces.manage', 'settings.manage', 'privacy.manage', 'payroll.employees', 'payroll.prepare', 'payroll.approve', 'payroll.configure') or "permission_grants"."workplace_id" is null);