ALTER TABLE `CloserConnection`
  ADD COLUMN `scopeRole` VARCHAR(32) NULL,
  ADD COLUMN `scopeDivisionId` INTEGER NULL;

UPDATE `CloserConnection` AS c
JOIN `User` AS u ON u.`id` = c.`userId`
SET c.`scopeRole` = u.`role`, c.`scopeDivisionId` = u.`divisionId`
WHERE u.`serviceKey` IS NULL;
