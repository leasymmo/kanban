-- Migration v16 : Préférences sonores utilisateur synchronisées côté serveur
ALTER TABLE `users`
  ADD COLUMN `sound_enabled` TINYINT(1) NOT NULL DEFAULT 1 AFTER `avatar_url`,
  ADD COLUMN `sound_volume` DECIMAL(4,2) NOT NULL DEFAULT 0.28 AFTER `sound_enabled`;
