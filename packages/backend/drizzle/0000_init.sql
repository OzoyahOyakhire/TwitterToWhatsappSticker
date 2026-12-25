CREATE TABLE "conversions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source_url" text,
	"source_platform" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"original_media_url" text,
	"output_media_url" text,
	"original_size" integer,
	"output_size" integer,
	"duration" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"source_format" text,
	"error_code" text,
	"error_message" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "stickers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"conversion_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"duration_seconds" double precision NOT NULL,
	"frame_count" integer NOT NULL,
	"has_alpha" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stickers" ADD CONSTRAINT "stickers_conversion_id_conversions_id_fk" FOREIGN KEY ("conversion_id") REFERENCES "public"."conversions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversions_status_idx" ON "conversions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "conversions_expires_at_idx" ON "conversions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "conversions_created_at_idx" ON "conversions" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "stickers_object_key_idx" ON "stickers" USING btree ("object_key");--> statement-breakpoint
CREATE INDEX "stickers_conversion_id_idx" ON "stickers" USING btree ("conversion_id");