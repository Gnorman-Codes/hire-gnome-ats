ALTER TABLE `SystemSetting` ADD COLUMN `availableCurrencies` TEXT NULL, ADD COLUMN `defaultCurrency` VARCHAR(3) NOT NULL DEFAULT 'USD';
UPDATE `SystemSetting` SET `availableCurrencies` = 'USD,CAD,INR' WHERE `availableCurrencies` IS NULL;
