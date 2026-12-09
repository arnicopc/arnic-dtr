CREATE TYPE "public"."store_pairing_end" AS ENUM('unpaired', 'replaced', 'disabled');--> statement-breakpoint
ALTER TYPE "public"."authority_type" ADD VALUE 'store_device';--> statement-breakpoint
ALTER TYPE "public"."verifier_type" ADD VALUE 'store_device';--> statement-breakpoint
CREATE TABLE "store_device_pairings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_device_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"paired_by" text NOT NULL,
	"paired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"latitude" double precision,
	"longitude" double precision,
	"accuracy_m" double precision,
	"geo_status" "geo_status" NOT NULL,
	"user_agent" text,
	"ended_at" timestamp with time zone,
	"ended_reason" "store_pairing_end",
	"ended_by" text,
	"ended_note" text,
	CONSTRAINT "store_pairing_end_complete" CHECK (("store_device_pairings"."ended_at" is null) = ("store_device_pairings"."ended_reason" is null))
);
--> statement-breakpoint
ALTER TABLE "permission_grants" DROP CONSTRAINT "grant_known_permission";--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "is_store_device" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "verification_sessions" ADD COLUMN "store_pairing_id" uuid;--> statement-breakpoint
ALTER TABLE "store_device_pairings" ADD CONSTRAINT "store_device_pairings_store_device_id_user_id_fk" FOREIGN KEY ("store_device_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_device_pairings" ADD CONSTRAINT "store_device_pairings_paired_by_user_id_fk" FOREIGN KEY ("paired_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_device_pairings" ADD CONSTRAINT "store_device_pairings_ended_by_user_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "store_pairing_one_active" ON "store_device_pairings" USING btree ("store_device_id") WHERE "store_device_pairings"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "store_pairing_token" ON "store_device_pairings" USING btree ("token_hash");--> statement-breakpoint
ALTER TABLE "verification_sessions" ADD CONSTRAINT "verification_sessions_store_pairing_id_store_device_pairings_id_fk" FOREIGN KEY ("store_pairing_id") REFERENCES "public"."store_device_pairings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "grant_known_permission" CHECK ("permission_grants"."permission" in ('oversight.view', 'flags.decide', 'corrections.decide', 'evidence.view', 'devices.approve', 'duty.manage', 'temp.manage', 'sessions.verify', 'store_devices.manage', 'schedules.manage', 'overtime.decide', 'leave.manage', 'users.manage', 'workplaces.manage', 'settings.manage', 'privacy.manage', 'payroll.employees', 'payroll.prepare', 'payroll.approve', 'payroll.configure'));--> statement-breakpoint
ALTER TABLE "verification_sessions" ADD CONSTRAINT "session_store_ref" CHECK (("verification_sessions"."authority_type"::text = 'store_device') = ("verification_sessions"."store_pairing_id" is not null));--> statement-breakpoint
-- D-41: store devices are not people and never hold permissions.
CREATE OR REPLACE FUNCTION refuse_store_device_grant() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "user" WHERE id = NEW.user_id AND is_store_device) THEN
    RAISE EXCEPTION 'store devices cannot hold permissions' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER permission_grants_no_store_device BEFORE INSERT OR UPDATE ON permission_grants
  FOR EACH ROW EXECUTE FUNCTION refuse_store_device_grant();