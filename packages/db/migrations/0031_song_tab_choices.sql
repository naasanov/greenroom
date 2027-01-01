CREATE TABLE "song_tab_choices" (
	"song_id" uuid PRIMARY KEY NOT NULL,
	"url" text NOT NULL,
	"title" text,
	"guitar" boolean DEFAULT false NOT NULL,
	"bass" boolean DEFAULT false NOT NULL,
	"custom" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "song_tab_choices" ADD CONSTRAINT "song_tab_choices_song_id_songs_id_fk" FOREIGN KEY ("song_id") REFERENCES "public"."songs"("id") ON DELETE cascade ON UPDATE no action;