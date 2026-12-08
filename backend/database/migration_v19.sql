-- Migration v19 : Champ détail optionnel (description) sur les sous-tâches
ALTER TABLE `subtasks`
  ADD COLUMN `description` TEXT NULL AFTER `title`;

INSERT IGNORE INTO `schema_migrations` (`version`) VALUES ('v19_subtask_description');
