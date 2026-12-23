ALTER TABLE `order_items` ADD `size` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `order_items` ADD `color` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `sizes` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `colors` text DEFAULT '[]' NOT NULL;