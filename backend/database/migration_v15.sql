/* ========================================================
   Migration v15 : Vecteurs d'embeddings sémantiques sur les questions
   À exécuter dans phpMyAdmin sur la base existante si besoin
   (Database::migrateSchema applique aussi cette migration)
   ======================================================== */

ALTER TABLE `questions`
  ADD COLUMN `embedding` MEDIUMBLOB NULL DEFAULT NULL AFTER `final_answer`,
  ADD COLUMN `embedding_model` VARCHAR(64) NULL DEFAULT NULL AFTER `embedding`;

INSERT IGNORE INTO `schema_migrations` (`version`) VALUES ('v15_question_embeddings');
