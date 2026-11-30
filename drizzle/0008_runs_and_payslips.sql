CREATE TYPE "public"."adjustment_direction" AS ENUM('earning', 'deduction');--> statement-breakpoint
CREATE TYPE "public"."adjustment_status" AS ENUM('proposed', 'accepted', 'dismissed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."deduction_kind" AS ENUM('sss_loan', 'pagibig_loan', 'cash_advance', 'other');--> statement-breakpoint
CREATE TYPE "public"."deduction_status" AS ENUM('active', 'paused', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."line_section" AS ENUM('earning', 'deduction', 'employer', 'info');--> statement-breakpoint
CREATE TYPE "public"."period_kind" AS ENUM('regular', 'thirteenth_month');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('draft', 'computed', 'submitted', 'approved', 'released', 'cancelled');--> statement-breakpoint
CREATE TABLE "pay_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"period_starts_on" date NOT NULL,
	"direction" "adjustment_direction" NOT NULL,
	"taxable" boolean NOT NULL,
	"description" text NOT NULL,
	"amount_centavos" bigint NOT NULL,
	"reason" text,
	"status" "adjustment_status" NOT NULL,
	"retro_of_payslip_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	CONSTRAINT "adjustment_amount" CHECK ("pay_adjustments"."amount_centavos" > 0),
	CONSTRAINT "adjustment_not_self" CHECK (("pay_adjustments"."created_by" is null or "pay_adjustments"."created_by" <> "pay_adjustments"."user_id") and ("pay_adjustments"."decided_by" is null or "pay_adjustments"."decided_by" <> "pay_adjustments"."user_id")),
	CONSTRAINT "adjustment_manual_reason" CHECK ("pay_adjustments"."retro_of_payslip_id" is not null or "pay_adjustments"."reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "pay_date_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period_starts_on" date NOT NULL,
	"pay_date" date NOT NULL,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pay_schedule_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"effective_from" date NOT NULL,
	"schedule" jsonb NOT NULL,
	"reason" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pay_schedule_versions_effectiveFrom_unique" UNIQUE("effective_from")
);
--> statement-breakpoint
CREATE TABLE "payroll_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "period_kind" NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"pay_date" date NOT NULL,
	"status" "run_status" DEFAULT 'draft' NOT NULL,
	"prepared_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"computed_by" text,
	"computed_at" timestamp with time zone,
	"submitted_by" text,
	"submitted_at" timestamp with time zone,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"released_by" text,
	"released_at" timestamp with time zone,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"return_reason" text,
	"versions" jsonb,
	"issues" jsonb,
	"warnings" jsonb,
	"fingerprint" text,
	CONSTRAINT "run_dates" CHECK ("payroll_runs"."ends_on" >= "payroll_runs"."starts_on" and "payroll_runs"."pay_date" >= "payroll_runs"."starts_on"),
	CONSTRAINT "run_approver_independent" CHECK ("payroll_runs"."approved_by" is null or ("payroll_runs"."approved_by" <> "payroll_runs"."prepared_by" and "payroll_runs"."approved_by" is distinct from "payroll_runs"."computed_by")),
	CONSTRAINT "run_cancel_complete" CHECK (("payroll_runs"."status" = 'cancelled') = ("payroll_runs"."cancelled_at" is not null and "payroll_runs"."cancelled_by" is not null and "payroll_runs"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "payslip_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payslip_id" uuid NOT NULL,
	"sort" integer NOT NULL,
	"section" "line_section" NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"quantity" numeric(10, 2),
	"unit" text,
	"amount_centavos" bigint NOT NULL,
	"taxable" boolean DEFAULT false NOT NULL,
	"recurring_deduction_id" uuid,
	"adjustment_id" uuid
);
--> statement-breakpoint
CREATE TABLE "payslips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"gross_centavos" bigint NOT NULL,
	"deductions_centavos" bigint NOT NULL,
	"net_centavos" bigint NOT NULL,
	"employer_centavos" bigint NOT NULL,
	"taxable_centavos" bigint NOT NULL,
	"tax_centavos" bigint NOT NULL,
	"sss_ee_centavos" bigint NOT NULL,
	"philhealth_ee_centavos" bigint NOT NULL,
	"pagibig_ee_centavos" bigint NOT NULL,
	"basic_centavos" bigint NOT NULL,
	"benefits_centavos" bigint NOT NULL,
	"compensation_centavos" bigint NOT NULL,
	"inputs" jsonb NOT NULL,
	"daily" jsonb NOT NULL,
	"warnings" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recurring_deductions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"kind" "deduction_kind" NOT NULL,
	"description" text NOT NULL,
	"principal_centavos" bigint NOT NULL,
	"per_period_centavos" bigint NOT NULL,
	"starts_on" date NOT NULL,
	"status" "deduction_status" DEFAULT 'active' NOT NULL,
	"status_reason" text,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deduction_amounts" CHECK ("recurring_deductions"."principal_centavos" > 0 and "recurring_deductions"."per_period_centavos" > 0),
	CONSTRAINT "deduction_not_self" CHECK ("recurring_deductions"."created_by" <> "recurring_deductions"."user_id")
);
--> statement-breakpoint
ALTER TABLE "pay_adjustments" ADD CONSTRAINT "pay_adjustments_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_adjustments" ADD CONSTRAINT "pay_adjustments_retro_of_payslip_id_payslips_id_fk" FOREIGN KEY ("retro_of_payslip_id") REFERENCES "public"."payslips"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_adjustments" ADD CONSTRAINT "pay_adjustments_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_adjustments" ADD CONSTRAINT "pay_adjustments_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_date_overrides" ADD CONSTRAINT "pay_date_overrides_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_schedule_versions" ADD CONSTRAINT "pay_schedule_versions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_prepared_by_user_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_computed_by_user_id_fk" FOREIGN KEY ("computed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_submitted_by_user_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_payslip_id_payslips_id_fk" FOREIGN KEY ("payslip_id") REFERENCES "public"."payslips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_recurring_deduction_id_recurring_deductions_id_fk" FOREIGN KEY ("recurring_deduction_id") REFERENCES "public"."recurring_deductions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_adjustment_id_pay_adjustments_id_fk" FOREIGN KEY ("adjustment_id") REFERENCES "public"."pay_adjustments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_run_id_payroll_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payroll_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_deductions" ADD CONSTRAINT "recurring_deductions_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurring_deductions" ADD CONSTRAINT "recurring_deductions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "adjustment_period_idx" ON "pay_adjustments" USING btree ("period_starts_on","status");--> statement-breakpoint
CREATE INDEX "adjustment_user_idx" ON "pay_adjustments" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "pay_date_override_period_idx" ON "pay_date_overrides" USING btree ("period_starts_on","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "run_one_live_per_period" ON "payroll_runs" USING btree ("kind","starts_on") WHERE "payroll_runs"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "run_pay_date_idx" ON "payroll_runs" USING btree ("pay_date");--> statement-breakpoint
CREATE INDEX "payslip_line_payslip_idx" ON "payslip_lines" USING btree ("payslip_id");--> statement-breakpoint
CREATE INDEX "payslip_line_deduction_idx" ON "payslip_lines" USING btree ("recurring_deduction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payslip_once_per_run" ON "payslips" USING btree ("run_id","user_id");--> statement-breakpoint
CREATE INDEX "payslip_user_idx" ON "payslips" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "deduction_user_idx" ON "recurring_deductions" USING btree ("user_id");