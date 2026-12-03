-- Whether a word or phrase from titles and tags names a subject or is filler,
-- as judged by the topic model; each term is asked about once.
CREATE TABLE IF NOT EXISTS `term_verdicts` (
	`term` text PRIMARY KEY NOT NULL,
	`filler` integer NOT NULL,
	`decided_at` integer NOT NULL
);
