CREATE TABLE "permission_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"permission" text NOT NULL,
	"workplace_id" uuid,
	"granted_by" text NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"revoke_reason" text,
	CONSTRAINT "grant_known_permission" CHECK ("permission_grants"."permission" in ('oversight.view', 'flags.decide', 'corrections.decide', 'evidence.view', 'duty.manage', 'temp.manage', 'sessions.verify', 'users.manage', 'workplaces.manage', 'settings.manage', 'privacy.manage')),
	CONSTRAINT "grant_org_wide_scope" CHECK ("permission_grants"."permission" not in ('users.manage', 'workplaces.manage', 'settings.manage', 'privacy.manage') or "permission_grants"."workplace_id" is null),
	CONSTRAINT "grant_not_self" CHECK ("permission_grants"."granted_by" <> "permission_grants"."user_id"),
	CONSTRAINT "grant_revoke_complete" CHECK (("permission_grants"."revoked_at" is null) = ("permission_grants"."revoked_by" is null) and ("permission_grants"."revoked_at" is null or "permission_grants"."revoke_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "is_superuser" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_workplace_id_workplaces_id_fk" FOREIGN KEY ("workplace_id") REFERENCES "public"."workplaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_granted_by_user_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "permission_grants" ADD CONSTRAINT "permission_grants_revoked_by_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "grant_active_once" ON "permission_grants" USING btree ("user_id","permission",coalesce("workplace_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "permission_grants"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "grant_user_idx" ON "permission_grants" USING btree ("user_id");