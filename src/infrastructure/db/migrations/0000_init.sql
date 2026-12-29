CREATE TABLE `attendance` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`attendance_date` text NOT NULL,
	`status` text NOT NULL,
	`leave_type_id` text,
	`leave_application_id` text,
	`working_hours` real DEFAULT 0 NOT NULL,
	`late_entry` integer DEFAULT false NOT NULL,
	`early_exit` integer DEFAULT false NOT NULL,
	`absence_reason` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`docstatus` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`leave_type_id`) REFERENCES `leave_types`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "attendance_docstatus_ck" CHECK("attendance"."docstatus" IN (0,1,2))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_active_uq` ON `attendance` (`employee_id`,`attendance_date`) WHERE "attendance"."docstatus" != 2;--> statement-breakpoint
CREATE INDEX `attendance_date_idx` ON `attendance` (`attendance_date`);--> statement-breakpoint
CREATE INDEX `attendance_leave_app_idx` ON `attendance` (`leave_application_id`);--> statement-breakpoint
CREATE TABLE `attendance_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	`reason` text NOT NULL,
	`explanation` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`approver_user_id` text,
	`decision_note` text,
	`decided_at` text,
	`docstatus` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "att_req_range_ck" CHECK("attendance_requests"."from_date" <= "attendance_requests"."to_date")
);
--> statement-breakpoint
CREATE INDEX `att_req_emp_idx` ON `attendance_requests` (`employee_id`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`occurred_at` text NOT NULL,
	`user_id` text,
	`username` text,
	`action` text NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`before_json` text,
	`after_json` text,
	`changes_json` text
);
--> statement-breakpoint
CREATE INDEX `audit_entity_idx` ON `audit_log` (`entity`,`entity_id`);--> statement-breakpoint
CREATE INDEX `audit_time_idx` ON `audit_log` (`occurred_at`);--> statement-breakpoint
CREATE TABLE `branches` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `branches_name_unique` ON `branches` (`name`);--> statement-breakpoint
CREATE TABLE `comments` (
	`id` text PRIMARY KEY NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`user_id` text,
	`username` text,
	`content` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `comments_entity_idx` ON `comments` (`entity`,`entity_id`);--> statement-breakpoint
CREATE TABLE `compensatory_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`worked_on_date` text NOT NULL,
	`leave_days` real DEFAULT 1 NOT NULL,
	`reason` text NOT NULL,
	`leave_approver_user_id` text,
	`status` text DEFAULT 'open' NOT NULL,
	`allocation_id` text,
	`decided_at` text,
	`docstatus` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`leave_approver_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "comp_days_ck" CHECK("compensatory_requests"."leave_days" > 0)
);
--> statement-breakpoint
CREATE TABLE `departments` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`parent_id` text,
	`is_group` integer DEFAULT false NOT NULL,
	`leave_block_list_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`leave_block_list_id`) REFERENCES `leave_block_lists`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`parent_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `departments_name_uq` ON `departments` (`name`);--> statement-breakpoint
CREATE INDEX `departments_parent_idx` ON `departments` (`parent_id`);--> statement-breakpoint
CREATE TABLE `designations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `designations_name_unique` ON `designations` (`name`);--> statement-breakpoint
CREATE TABLE `employee_checkins` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`timestamp_utc` text NOT NULL,
	`attendance_date` text NOT NULL,
	`log_type` text NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`notes` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `checkins_emp_date_idx` ON `employee_checkins` (`employee_id`,`attendance_date`);--> statement-breakpoint
CREATE TABLE `employees` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_number` text NOT NULL,
	`first_name` text NOT NULL,
	`middle_name` text,
	`last_name` text NOT NULL,
	`gender` text,
	`date_of_birth` text,
	`date_of_joining` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`relieving_date` text,
	`department_id` text,
	`designation_id` text,
	`branch_id` text,
	`employment_type` text DEFAULT 'full_time' NOT NULL,
	`reports_to_id` text,
	`user_id` text,
	`leave_approver_user_id` text,
	`holiday_list_id` text,
	`default_leave_policy_id` text,
	`work_email` text,
	`phone` text,
	`emergency_contact_name` text,
	`emergency_contact_phone` text,
	`address` text,
	`attendance_device_id` text,
	`photo_path` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`designation_id`) REFERENCES `designations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`branch_id`) REFERENCES `branches`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`leave_approver_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`holiday_list_id`) REFERENCES `holiday_lists`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`default_leave_policy_id`) REFERENCES `leave_policies`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reports_to_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "employees_status_relieving_ck" CHECK("employees"."status" != 'left' OR "employees"."relieving_date" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `employees_number_uq` ON `employees` (`employee_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `employees_device_uq` ON `employees` (`attendance_device_id`);--> statement-breakpoint
CREATE INDEX `employees_status_idx` ON `employees` (`status`);--> statement-breakpoint
CREATE INDEX `employees_department_idx` ON `employees` (`department_id`);--> statement-breakpoint
CREATE INDEX `employees_reports_to_idx` ON `employees` (`reports_to_id`);--> statement-breakpoint
CREATE TABLE `holiday_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	`weekly_offs` text DEFAULT '[0,6]' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	CONSTRAINT "holiday_list_range_ck" CHECK("holiday_lists"."from_date" <= "holiday_lists"."to_date")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `holiday_lists_name_uq` ON `holiday_lists` (`name`);--> statement-breakpoint
CREATE TABLE `holidays` (
	`id` text PRIMARY KEY NOT NULL,
	`holiday_list_id` text NOT NULL,
	`holiday_date` text NOT NULL,
	`description` text NOT NULL,
	`is_weekly_off` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`holiday_list_id`) REFERENCES `holiday_lists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `holidays_list_date_uq` ON `holidays` (`holiday_list_id`,`holiday_date`);--> statement-breakpoint
CREATE TABLE `leave_allocations` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`leave_type_id` text NOT NULL,
	`leave_period_id` text,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	`new_leaves` real NOT NULL,
	`carry_forwarded_leaves` real DEFAULT 0 NOT NULL,
	`total_leaves` real NOT NULL,
	`docstatus` integer DEFAULT 1 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`leave_type_id`) REFERENCES `leave_types`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`leave_period_id`) REFERENCES `leave_periods`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "alloc_range_ck" CHECK("leave_allocations"."from_date" <= "leave_allocations"."to_date"),
	CONSTRAINT "alloc_total_ck" CHECK("leave_allocations"."total_leaves" = "leave_allocations"."new_leaves" + "leave_allocations"."carry_forwarded_leaves")
);
--> statement-breakpoint
CREATE INDEX `alloc_emp_type_idx` ON `leave_allocations` (`employee_id`,`leave_type_id`);--> statement-breakpoint
CREATE TABLE `leave_applications` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`leave_type_id` text NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	`half_day` integer DEFAULT false NOT NULL,
	`half_day_date` text,
	`total_leave_days` real NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`leave_approver_user_id` text,
	`status` text DEFAULT 'open' NOT NULL,
	`posting_date` text NOT NULL,
	`balance_before` real DEFAULT 0 NOT NULL,
	`decision_note` text,
	`decided_at` text,
	`docstatus` integer DEFAULT 0 NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`leave_type_id`) REFERENCES `leave_types`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`leave_approver_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "leave_app_range_ck" CHECK("leave_applications"."from_date" <= "leave_applications"."to_date"),
	CONSTRAINT "leave_app_days_ck" CHECK("leave_applications"."total_leave_days" > 0),
	CONSTRAINT "leave_app_half_ck" CHECK("leave_applications"."half_day" = 0 OR "leave_applications"."half_day_date" IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX `leave_app_emp_idx` ON `leave_applications` (`employee_id`,`status`);--> statement-breakpoint
CREATE INDEX `leave_app_status_idx` ON `leave_applications` (`status`);--> statement-breakpoint
CREATE TABLE `leave_block_allowed_users` (
	`block_list_id` text NOT NULL,
	`user_id` text NOT NULL,
	PRIMARY KEY(`block_list_id`, `user_id`),
	FOREIGN KEY (`block_list_id`) REFERENCES `leave_block_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `leave_block_dates` (
	`id` text PRIMARY KEY NOT NULL,
	`block_list_id` text NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`block_list_id`) REFERENCES `leave_block_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "block_range_ck" CHECK("leave_block_dates"."from_date" <= "leave_block_dates"."to_date")
);
--> statement-breakpoint
CREATE TABLE `leave_block_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `leave_block_lists_name_uq` ON `leave_block_lists` (`name`);--> statement-breakpoint
CREATE TABLE `leave_ledger_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`leave_type_id` text NOT NULL,
	`transaction_type` text NOT NULL,
	`leaves` real NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text,
	`expires_on` text,
	`reference_type` text NOT NULL,
	`reference_id` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`leave_type_id`) REFERENCES `leave_types`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ledger_nonzero_ck" CHECK("leave_ledger_entries"."leaves" != 0)
);
--> statement-breakpoint
CREATE INDEX `ledger_emp_type_idx` ON `leave_ledger_entries` (`employee_id`,`leave_type_id`);--> statement-breakpoint
CREATE INDEX `ledger_ref_idx` ON `leave_ledger_entries` (`reference_type`,`reference_id`);--> statement-breakpoint
CREATE TABLE `leave_periods` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	CONSTRAINT "leave_period_range_ck" CHECK("leave_periods"."from_date" <= "leave_periods"."to_date")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `leave_periods_name_uq` ON `leave_periods` (`name`);--> statement-breakpoint
CREATE TABLE `leave_policies` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `leave_policies_name_unique` ON `leave_policies` (`name`);--> statement-breakpoint
CREATE TABLE `leave_policy_details` (
	`id` text PRIMARY KEY NOT NULL,
	`policy_id` text NOT NULL,
	`leave_type_id` text NOT NULL,
	`annual_allocation` real NOT NULL,
	FOREIGN KEY (`policy_id`) REFERENCES `leave_policies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`leave_type_id`) REFERENCES `leave_types`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "policy_detail_nonneg_ck" CHECK("leave_policy_details"."annual_allocation" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `policy_detail_uq` ON `leave_policy_details` (`policy_id`,`leave_type_id`);--> statement-breakpoint
CREATE TABLE `leave_types` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`max_leaves_allowed` real,
	`max_continuous_days` integer,
	`is_carry_forward` integer DEFAULT false NOT NULL,
	`carry_forward_expiry_days` integer,
	`max_carry_forward` real,
	`is_leave_without_pay` integer DEFAULT false NOT NULL,
	`allow_negative_balance` integer DEFAULT false NOT NULL,
	`include_holidays` integer DEFAULT false NOT NULL,
	`is_half_day_allowed` integer DEFAULT true NOT NULL,
	`applicable_after_days` integer DEFAULT 0 NOT NULL,
	`allow_over_application` integer DEFAULT false NOT NULL,
	`is_compensatory` integer DEFAULT false NOT NULL,
	`color` text DEFAULT '#2563eb' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	CONSTRAINT "leave_type_nonneg_ck" CHECK("leave_types"."applicable_after_days" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `leave_types_name_uq` ON `leave_types` (`name`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`message` text NOT NULL,
	`kind` text NOT NULL,
	`link` text,
	`read_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `notifications_user_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE TABLE `number_series` (
	`name` text PRIMARY KEY NOT NULL,
	`current_value` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `saved_filters` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`entity` text NOT NULL,
	`name` text NOT NULL,
	`filter_json` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `saved_filters_uq` ON `saved_filters` (`user_id`,`entity`,`name`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_uq` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`full_name` text NOT NULL,
	`email` text,
	`password_hash` text NOT NULL,
	`role` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`must_change_password` integer DEFAULT false NOT NULL,
	`failed_logins` integer DEFAULT 0 NOT NULL,
	`locked_until` text,
	`last_login_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_uq` ON `users` (`username`);