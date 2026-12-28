CREATE TABLE `bookmarkStage3Jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`bookmarkId` text NOT NULL,
	`provider` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`stage` text,
	`traceId` text,
	`rpcTaskId` text,
	`sourceBucket` text,
	`sourceObjectKey` text,
	`transcript` text,
	`error` text,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	FOREIGN KEY (`bookmarkId`) REFERENCES `bookmarks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bookmarkStage3Jobs_bookmarkId_unique` ON `bookmarkStage3Jobs` (`bookmarkId`);--> statement-breakpoint
CREATE INDEX `bookmarkStage3Jobs_status_idx` ON `bookmarkStage3Jobs` (`status`);--> statement-breakpoint
CREATE INDEX `bookmarkStage3Jobs_updatedAt_idx` ON `bookmarkStage3Jobs` (`modifiedAt`);