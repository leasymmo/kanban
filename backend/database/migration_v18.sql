-- Migration v18 : Attribution multi-associés (N-N) des tâches planifiées dans sprint_tasks
CREATE TABLE IF NOT EXISTS `sprint_task_assignees` (
  `sprint_task_id` INT NOT NULL,
  `user_id` INT NOT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`sprint_task_id`, `user_id`),
  INDEX `idx_sta_user_st` (`user_id`, `sprint_task_id`),
  CONSTRAINT `fk_sta_sprint_task` FOREIGN KEY (`sprint_task_id`) REFERENCES `sprint_tasks`(`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_sta_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO `sprint_task_assignees` (`sprint_task_id`, `user_id`)
SELECT `id`, `assigned_to`
FROM `sprint_tasks`
WHERE `assigned_to` IS NOT NULL;

INSERT IGNORE INTO `schema_migrations` (`version`) VALUES ('v18_sprint_task_assignees');
