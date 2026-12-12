CREATE TABLE `code_redemptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code_id` integer NOT NULL,
	`order_id` integer NOT NULL,
	`customer_key` text NOT NULL,
	`discount` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`code_id`) REFERENCES `promo_codes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `code_redemptions_code_idx` ON `code_redemptions` (`code_id`);--> statement-breakpoint
CREATE INDEX `code_redemptions_customer_idx` ON `code_redemptions` (`customer_key`);--> statement-breakpoint
CREATE TABLE `promo_codes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`kind` text NOT NULL,
	`value` integer NOT NULL,
	`min_order` integer DEFAULT 0 NOT NULL,
	`max_uses` integer,
	`once_per_customer` integer DEFAULT true NOT NULL,
	`starts_at` integer,
	`expires_at` integer,
	`status` text DEFAULT 'active' NOT NULL,
	`source` text DEFAULT 'owner' NOT NULL,
	`owner_key` text,
	`owner_name` text DEFAULT '' NOT NULL,
	`owner_chat_id` text,
	`note` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `promo_codes_code_unique` ON `promo_codes` (`code`);--> statement-breakpoint
CREATE INDEX `promo_codes_owner_idx` ON `promo_codes` (`owner_key`);--> statement-breakpoint
CREATE TABLE `promotions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`value` integer NOT NULL,
	`scope` text DEFAULT 'all' NOT NULL,
	`target_ids` text DEFAULT '[]' NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`recurring` text DEFAULT 'none' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`show_banner` integer DEFAULT true NOT NULL,
	`show_countdown` integer DEFAULT true NOT NULL,
	`banner_text` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `orders` ADD `promo_id` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `promo_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `promo_discount` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `code_id` integer;--> statement-breakpoint
ALTER TABLE `orders` ADD `code` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `code_discount` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `reward_code_id` integer;--> statement-breakpoint
ALTER TABLE `settings` ADD `color2` text DEFAULT '#16181c' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `bg_color` text DEFAULT '#f5f5f6' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `text_color` text DEFAULT '#1d1f24' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `font` text DEFAULT 'plex' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `button_style` text DEFAULT 'rounded' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `icon_key` text;--> statement-breakpoint
ALTER TABLE `settings` ADD `footer_text` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `socials` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `city_fees` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `free_shipping_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `announcement_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `announcement_mode` text DEFAULT 'custom' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `referral` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
-- Keep the meaning of existing settings: before v3, free_shipping_over = 0 meant "no free shipping offer".
UPDATE `settings` SET `free_shipping_enabled` = CASE WHEN `free_shipping_over` > 0 THEN 1 ELSE 0 END;--> statement-breakpoint
-- The demo shops' bar becomes automatic (it follows the free-shipping setting).
UPDATE `settings` SET `announcement_mode` = 'auto', `announcement` = 'توصيل في نفس اليوم داخل القنيطرة' WHERE `announcement` = 'توصيل في نفس اليوم داخل القنيطرة · مجاني للطلبات فوق 300 درهم';--> statement-breakpoint
UPDATE `settings` SET `announcement_mode` = 'auto', `announcement` = 'توصيل لجميع مدن المملكة' WHERE `announcement` = 'توصيل لجميع مدن المملكة، والشحن مجاني للطلبات فوق 199 ر.س';--> statement-breakpoint
UPDATE `settings` SET `color2` = '#0b2748', `bg_color` = '#f3f8fd' WHERE `name` = 'حلويات دار الهناء' AND `color` = '#1a73c9';
