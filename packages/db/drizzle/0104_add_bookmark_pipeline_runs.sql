CREATE TABLE `bookmarkPipelineRuns` (
	`id` text PRIMARY KEY NOT NULL,
	`bookmarkId` text NOT NULL,
	`provider` text NOT NULL,
	`ruleId` text,
	`triggerKey` text NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`currentStage` integer DEFAULT 1 NOT NULL,
	`overallProgress` integer DEFAULT 0 NOT NULL,
	`startedAt` integer NOT NULL,
	`finishedAt` integer,
	`durationMs` integer,
	`totalRetries` integer DEFAULT 0 NOT NULL,
	`lastError` text,
	`modifiedAt` integer,
	FOREIGN KEY (`bookmarkId`) REFERENCES `bookmarks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bookmarkPipelineRuns_triggerKey_unique` ON `bookmarkPipelineRuns` (`triggerKey`);--> statement-breakpoint
CREATE INDEX `bookmarkPipelineRuns_bookmarkId_idx` ON `bookmarkPipelineRuns` (`bookmarkId`);--> statement-breakpoint
CREATE INDEX `bookmarkPipelineRuns_status_idx` ON `bookmarkPipelineRuns` (`status`);--> statement-breakpoint
CREATE INDEX `bookmarkPipelineRuns_startedAt_idx` ON `bookmarkPipelineRuns` (`startedAt`);--> statement-breakpoint
CREATE TABLE `bookmarkPipelineStages` (
	`id` text PRIMARY KEY NOT NULL,
	`runId` text NOT NULL,
	`stage` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`attempt` integer DEFAULT 0 NOT NULL,
	`maxAttempts` integer DEFAULT 1 NOT NULL,
	`startedAt` integer,
	`finishedAt` integer,
	`durationMs` integer,
	`outputJson` text,
	`error` text,
	`modifiedAt` integer,
	FOREIGN KEY (`runId`) REFERENCES `bookmarkPipelineRuns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `bookmarkPipelineStages_runId_idx` ON `bookmarkPipelineStages` (`runId`);--> statement-breakpoint
CREATE INDEX `bookmarkPipelineStages_status_idx` ON `bookmarkPipelineStages` (`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `bookmarkPipelineStages_runId_stage_unique` ON `bookmarkPipelineStages` (`runId`,`stage`);