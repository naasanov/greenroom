CREATE TABLE "song_fetched_details" (
	"song_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"details" jsonb NOT NULL,
	"fetched_at" timestamp with time zone,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"missing" boolean DEFAULT false NOT NULL,
	CONSTRAINT "song_fetched_details_song_id_provider_pk" PRIMARY KEY("song_id","provider")
);
--> statement-breakpoint
CREATE TABLE "song_refresh_pauses" (
	"provider" text PRIMARY KEY NOT NULL,
	"paused_until" timestamp with time zone NOT NULL,
	"failures" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "song_fetched_details" ADD CONSTRAINT "song_fetched_details_song_id_songs_id_fk" FOREIGN KEY ("song_id") REFERENCES "public"."songs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "song_fetched_details_due_idx" ON "song_fetched_details" USING btree ("provider","checked_at");