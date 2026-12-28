ALTER TABLE `assets` ADD `createdAt` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE `assets`
SET `createdAt` = COALESCE(
  (SELECT `crawledAt` FROM `bookmarkLinks` WHERE `bookmarkLinks`.`id` = `assets`.`bookmarkId`),
  (SELECT `lastSavedAt` FROM `bookmarks` WHERE `bookmarks`.`id` = `assets`.`bookmarkId`),
  CAST(strftime('%s', 'now') AS INTEGER)
);
