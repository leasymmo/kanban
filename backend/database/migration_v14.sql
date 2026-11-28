/* ========================================================
   Migration v14 : Avatar utilisateur personnalisé
   À exécuter dans phpMyAdmin sur la base existante si besoin
   (Database::migrateSchema applique aussi cette migration)
   ======================================================== */

ALTER TABLE `users`
  ADD COLUMN `avatar_url` VARCHAR(255) NULL DEFAULT NULL AFTER `initials`;

INSERT IGNORE INTO `schema_migrations` (`version`) VALUES ('v14_user_avatar');
