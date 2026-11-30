CREATE TYPE "public"."pay_basis" AS ENUM('daily');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('cash', 'bank');--> statement-breakpoint
CREATE TYPE "public"."statutory_kind" AS ENUM('sss', 'philhealth', 'pagibig', 'withholding_semi_monthly', 'withholding_annual');--> statement-breakpoint
CREATE TYPE "public"."tax_status" AS ENUM('regular', 'minimum_wage');--> statement-breakpoint
CREATE TABLE "departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employee_pay_profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"employee_code" text NOT NULL,
	"first_name" text NOT NULL,
	"middle_name" text,
	"last_name" text NOT NULL,
	"suffix" text,
	"department_id" uuid,
	"designation" text,
	"date_hired" date NOT NULL,
	"date_separated" date,
	"birth_date" date,
	"pay_basis" "pay_basis" DEFAULT 'daily' NOT NULL,
	"tax_status" "tax_status" DEFAULT 'regular' NOT NULL,
	"payment_method" "payment_method" DEFAULT 'cash' NOT NULL,
	"bank_name" text,
	"sss_enc" "bytea",
	"philhealth_enc" "bytea",
	"pagibig_enc" "bytea",
	"tin_enc" "bytea",
	"bank_account_enc" "bytea",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pay_profile_not_self" CHECK ("employee_pay_profiles"."updated_by" <> "employee_pay_profiles"."user_id"),
	CONSTRAINT "pay_profile_separation" CHECK ("employee_pay_profiles"."date_separated" is null or "employee_pay_profiles"."date_separated" >= "employee_pay_profiles"."date_hired")
);
--> statement-breakpoint
CREATE TABLE "pay_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"daily_rate_centavos" bigint NOT NULL,
	"effective_from" date NOT NULL,
	"reason" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pay_rate_positive" CHECK ("pay_rates"."daily_rate_centavos" > 0),
	CONSTRAINT "pay_rate_not_self" CHECK ("pay_rates"."created_by" <> "pay_rates"."user_id")
);
--> statement-breakpoint
CREATE TABLE "pay_rule_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"effective_from" date NOT NULL,
	"rules" jsonb NOT NULL,
	"source_note" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pay_rule_sets_effectiveFrom_unique" UNIQUE("effective_from")
);
--> statement-breakpoint
CREATE TABLE "payroll_opening_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"year" integer NOT NULL,
	"through_date" date NOT NULL,
	"gross_centavos" bigint NOT NULL,
	"taxable_centavos" bigint NOT NULL,
	"tax_withheld_centavos" bigint NOT NULL,
	"sss_ee_centavos" bigint NOT NULL,
	"philhealth_ee_centavos" bigint NOT NULL,
	"pagibig_ee_centavos" bigint NOT NULL,
	"basic_for13th_centavos" bigint NOT NULL,
	"nontaxable_benefits_centavos" bigint NOT NULL,
	"golive_month_sss_ee_centavos" bigint DEFAULT 0 NOT NULL,
	"golive_month_philhealth_ee_centavos" bigint DEFAULT 0 NOT NULL,
	"golive_month_pagibig_ee_centavos" bigint DEFAULT 0 NOT NULL,
	"reason" text NOT NULL,
	"entered_by" text NOT NULL,
	"entered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opening_not_self" CHECK ("payroll_opening_balances"."entered_by" <> "payroll_opening_balances"."user_id"),
	CONSTRAINT "opening_through_in_year" CHECK (extract(year from "payroll_opening_balances"."through_date") = "payroll_opening_balances"."year"),
	CONSTRAINT "opening_non_negative" CHECK (least("payroll_opening_balances"."gross_centavos", "payroll_opening_balances"."taxable_centavos", "payroll_opening_balances"."tax_withheld_centavos", "payroll_opening_balances"."sss_ee_centavos", "payroll_opening_balances"."philhealth_ee_centavos", "payroll_opening_balances"."pagibig_ee_centavos", "payroll_opening_balances"."basic_for13th_centavos", "payroll_opening_balances"."nontaxable_benefits_centavos", "payroll_opening_balances"."golive_month_sss_ee_centavos", "payroll_opening_balances"."golive_month_philhealth_ee_centavos", "payroll_opening_balances"."golive_month_pagibig_ee_centavos") >= 0)
);
--> statement-breakpoint
CREATE TABLE "statutory_tables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "statutory_kind" NOT NULL,
	"effective_from" date NOT NULL,
	"table" jsonb NOT NULL,
	"source_note" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "employee_pay_profiles" ADD CONSTRAINT "employee_pay_profiles_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_pay_profiles" ADD CONSTRAINT "employee_pay_profiles_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_pay_profiles" ADD CONSTRAINT "employee_pay_profiles_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_rates" ADD CONSTRAINT "pay_rates_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_rates" ADD CONSTRAINT "pay_rates_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_rule_sets" ADD CONSTRAINT "pay_rule_sets_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_opening_balances" ADD CONSTRAINT "payroll_opening_balances_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_opening_balances" ADD CONSTRAINT "payroll_opening_balances_entered_by_user_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "statutory_tables" ADD CONSTRAINT "statutory_tables_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "department_name_once" ON "departments" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "pay_profile_code_once" ON "employee_pay_profiles" USING btree (lower("employee_code"));--> statement-breakpoint
CREATE UNIQUE INDEX "pay_rate_once_per_date" ON "pay_rates" USING btree ("user_id","effective_from");--> statement-breakpoint
CREATE INDEX "opening_user_year_idx" ON "payroll_opening_balances" USING btree ("user_id","year","entered_at");--> statement-breakpoint
CREATE UNIQUE INDEX "statutory_once_per_date" ON "statutory_tables" USING btree ("kind","effective_from");