-- Migration v17 : Soft delete des tâches planifiées dans sprint_tasks (validation en réunion)
ALTER TABLE `sprint_tasks`
  ADD COLUMN `deleted_at` DATETIME NULL DEFAULT NULL AFTER `is_new`,
  ADD COLUMN `deleted_by` INT NULL DEFAULT NULL AFTER `deleted_at`,
  ADD INDEX `idx_st_sprint_deleted` (`sprint_id`, `deleted_at`),
  ADD CONSTRAINT `fk_sprint_tasks_deleted_by` FOREIGN KEY (`deleted_by`) REFERENCES `users`(`id`) ON DELETE SET NULL;
