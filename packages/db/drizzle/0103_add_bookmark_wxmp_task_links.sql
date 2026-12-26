CREATE TABLE `bookmarkWxmpTaskLinks` (
	`wxmpTaskId` text PRIMARY KEY NOT NULL,
	`bookmarkId` text NOT NULL,
	`provider` text DEFAULT 'wechat-channels' NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`bookmarkId`) REFERENCES `bookmarks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `bookmarkWxmpTaskLinks_bookmarkId_idx` ON `bookmarkWxmpTaskLinks` (`bookmarkId`);
--> statement-breakpoint
INSERT OR IGNORE INTO `bookmarkWxmpTaskLinks` (`wxmpTaskId`, `bookmarkId`, `provider`, `createdAt`)
SELECT `wxmpTaskId`, `bookmarkId`, `provider`, CAST(strftime('%s','now') AS INTEGER)
FROM `bookmarkEnrichments`
WHERE `wxmpTaskId` IS NOT NULL AND trim(`wxmpTaskId`) <> '';
