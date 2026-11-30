CREATE TYPE "public"."device_registration_end" AS ENUM('replaced', 'removed');--> statement-breakpoint
CREATE TYPE "public"."device_registration_source" AS ENUM('first_use', 'approved_request');--> statement-breakpoint
CREATE TYPE "public"."device_request_status" AS ENUM('pending', 'approved', 'rejected', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."flag_type" ADD VALUE 'unregistered_device';--> statement-breakpoint
CREATE TABLE "device_change_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"device_token_hash" text NOT NULL,
	"user_agent" text,
	"reason" text,
	"status" "device_request_status" DEFAULT 'pending' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	CONSTRAINT "device_req_reason_len" CHECK ("device_change_requests"."reason" is null or char_length("device_change_requests"."reason") <= 500),
	CONSTRAINT "device_req_reject_reason" CHECK ("device_change_requests"."status" <> 'rejected' or "device_change_requests"."decision_reason" is not null),
	CONSTRAINT "device_req_not_self_decided" CHECK ("device_change_requests"."decided_by" is null or "device_change_requests"."decided_by" <> "device_change_requests"."user_id")
);
--> statement-breakpoint
CREATE TABLE "device_registrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"device_token_hash" text NOT NULL,
	"user_agent" text,
	"source" "device_registration_source" NOT NULL,
	"request_id" uuid,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_reason" "device_registration_end",
	"ended_by" text,
	"ended_note" text,
	CONSTRAINT "device_reg_end_complete" CHECK (("device_registrations"."ended_at" is null) = ("device_registrations"."ended_reason" is null)),
	CONSTRAINT "device_reg_request_source" CHECK (("device_registrations"."source" = 'approved_request') = ("device_registrations"."request_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "permission_grants" DROP CONSTRAINT "grant_known_permission";--> statement-breakpoint
ALTER TABLE "device_change_requests" ADD CONSTRAINT "device_change_requests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_change_requests" ADD CONSTRAINT "device_change_requests_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_registrations" ADD CONSTRAINT "device_registrations_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_registrations" ADD CONSTRAINT "device_registrations_request_id_device_change_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."device_change_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_registrations" ADD CONSTRAINT "device_registrations_ended_by_user_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_req_one_pending" ON "device_change_requests" USING btree ("user_id") WHERE "device_change_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "device_req_user_idx" ON "device_change_requests" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "device_reg_one_per_user" ON "device_registrations" USING btree ("user_id") WHERE "device_registrations"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "device_reg_one_per_phone" ON "device_registrations" USING btree ("device_token_hash") WHERE "device_registrations"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "device_reg_user_idx" ON "device_registrations" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "grant_known_permission" CHECK ("permission_grants"."permission" in ('oversight.view', 'flags.decide', 'corrections.decide', 'evidence.view', 'devices.approve', 'duty.manage', 'temp.manage', 'sessions.verify', 'schedules.manage', 'overtime.decide', 'leave.manage', 'users.manage', 'workplaces.manage', 'settings.manage', 'privacy.manage', 'payroll.employees', 'payroll.prepare', 'payroll.approve', 'payroll.configure'));