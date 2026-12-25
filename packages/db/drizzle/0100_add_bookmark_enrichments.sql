CREATE TABLE `bookmarkEnrichments` (
	`id` text PRIMARY KEY NOT NULL,
	`bookmarkId` text NOT NULL,
	`provider` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`stage` text,
	`wxmpTaskId` text,
	`error` text,
	`bucket` text,
	`objectKey` text,
	`fileName` text,
	`contentType` text,
	`sizeBytes` integer,
	`sha256` text,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	FOREIGN KEY (`bookmarkId`) REFERENCES `bookmarks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bookmarkEnrichments_bookmarkId_unique` ON `bookmarkEnrichments` (`bookmarkId`);--> statement-breakpoint
CREATE INDEX `bookmarkEnrichments_status_idx` ON `bookmarkEnrichments` (`status`);--> statement-breakpoint
CREATE INDEX `bookmarkEnrichments_updatedAt_idx` ON `bookmarkEnrichments` (`modifiedAt`);