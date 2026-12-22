CREATE TABLE `live_tenders` (
	`key` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`item` text NOT NULL,
	`published_at` text,
	`expires_at` text NOT NULL,
	`seen_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `live_tenders_open` ON `live_tenders` (`provider`,`expires_at`);