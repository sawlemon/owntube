-- YouTube tags and category per video, filled in the background for watched
-- videos, and each user's distilled interest topics built from them.
CREATE TABLE IF NOT EXISTS `video_topics` (
	`video_id` text PRIMARY KEY NOT NULL,
	`tags_json` text NOT NULL,
	`category` text,
	`fetched_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `video_topics_fetched_idx` ON `video_topics` (`fetched_at`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `user_topic_suggestions` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`payload_json` text NOT NULL,
	`basis_videos` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
