-- One row per sitting with a video, kept for analysing viewing habits and for
-- the favourites lane in Recommended (watch_history keeps only the latest
-- state per video). Live rows come from the player's recorder; Takeout rows
-- are each listed watch.
CREATE TABLE IF NOT EXISTS `play_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`session_key` text NOT NULL,
	`origin` text NOT NULL,
	`video_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`video_title` text,
	`channel_name` text,
	`is_short` integer DEFAULT 0 NOT NULL,
	`is_live` integer DEFAULT 0 NOT NULL,
	`started_at_ms` integer NOT NULL,
	`ended_at_ms` integer NOT NULL,
	`tz_offset_minutes` integer,
	`video_duration_seconds` integer,
	`start_position_seconds` real,
	`end_position_seconds` real,
	`max_position_seconds` real,
	`watched_seconds` real,
	`play_wall_seconds` real,
	`visible_play_seconds` real,
	`background_play_seconds` real,
	`paused_seconds` real,
	`coverage_ratio` real,
	`segments_json` text,
	`completed` integer,
	`reached_end` integer,
	`seek_count` integer,
	`seek_forward_seconds` real,
	`seek_back_seconds` real,
	`pause_count` integer,
	`buffer_count` integer,
	`buffer_seconds` real,
	`rate_change_count` integer,
	`max_playback_rate` real,
	`muted_seconds` real,
	`volume` real,
	`captions_seconds` real,
	`fullscreen_seconds` real,
	`pip_seconds` real,
	`mini_player_seconds` real,
	`max_video_height` integer,
	`source` text,
	`source_path` text,
	`device_class` text,
	`os` text,
	`viewport_width` integer,
	`viewport_height` integer,
	`standalone` integer,
	`home_mode` text,
	`favourite_share` real,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `play_sessions_user_key_uidx` ON `play_sessions` (`user_id`,`session_key`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `play_sessions_user_video_idx` ON `play_sessions` (`user_id`,`video_id`,`started_at_ms`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `play_sessions_user_started_idx` ON `play_sessions` (`user_id`,`started_at_ms`);
