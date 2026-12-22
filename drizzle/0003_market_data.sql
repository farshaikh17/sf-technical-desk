CREATE TABLE `company_records` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`reference` text,
	`issuer` text,
	`expires_on` text,
	`amount` real,
	`currency` text,
	`body` text DEFAULT '' NOT NULL,
	`keywords` text DEFAULT '[]' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `company_records_ws` ON `company_records` (`workspace_id`,`kind`);--> statement-breakpoint
CREATE TABLE `contract_awards` (
	`key` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`ocid` text NOT NULL,
	`award_id` text NOT NULL,
	`notice_url` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`buyer` text NOT NULL,
	`buyer_key` text NOT NULL,
	`supplier` text NOT NULL,
	`supplier_key` text NOT NULL,
	`company_number` text,
	`supplier_place` text,
	`supplier_region` text,
	`supplier_url` text,
	`supplier_scale` text,
	`supplier_count` integer NOT NULL,
	`value` real,
	`currency` text,
	`category` text,
	`cpv` text DEFAULT '[]' NOT NULL,
	`regions` text DEFAULT '[]' NOT NULL,
	`bids` integer,
	`framework` integer DEFAULT false NOT NULL,
	`starts_on` text,
	`ends_on` text,
	`published_at` text NOT NULL,
	`search` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `contract_awards_buyer` ON `contract_awards` (`buyer_key`,`published_at`);--> statement-breakpoint
CREATE INDEX `contract_awards_supplier` ON `contract_awards` (`supplier_key`,`published_at`);--> statement-breakpoint
CREATE INDEX `contract_awards_published` ON `contract_awards` (`published_at`);--> statement-breakpoint
CREATE INDEX `contract_awards_ends` ON `contract_awards` (`ends_on`);--> statement-breakpoint
CREATE INDEX `contract_awards_ocid` ON `contract_awards` (`ocid`,`award_id`);--> statement-breakpoint
CREATE TABLE `notice_processes` (
	`ocid` text PRIMARY KEY NOT NULL,
	`stage` text NOT NULL,
	`released_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `opp_watches` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`query` text NOT NULL,
	`seen_until` text NOT NULL,
	`new_count` integer DEFAULT 0 NOT NULL,
	`match_count` integer DEFAULT 0 NOT NULL,
	`checked_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `opp_watches_ws` ON `opp_watches` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `source_sync` (
	`provider` text PRIMARY KEY NOT NULL,
	`covered_from` text NOT NULL,
	`covered_to` text NOT NULL,
	`slice_minutes` integer NOT NULL,
	`releases` integer DEFAULT 0 NOT NULL,
	`last_run_at` text,
	`last_ok_at` text,
	`last_error` text,
	`locked_until` text
);
--> statement-breakpoint
ALTER TABLE `live_tenders` ADD `first_seen_at` text;