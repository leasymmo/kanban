<?php
/**
 * Configuration locale spécifique à l'environnement
 * Renommez ce fichier en "config.local.php" (ignoré par Git)
 * et renseignez vos identifiants de base de données.
 */

return [
    'driver' => 'mysql',
    'mysql' => [
        'host' => 'votre-serveur.mysql.db',
        'database' => 'nom_de_base',
        'username' => 'utilisateur_mysql',
        'password' => 'VOTRE_MOT_DE_PASSE_MYSQL_ICI',
        'charset' => 'utf8mb4',
    ],
    // Optionnel : détection sémantique & assistant vocal via Google Gemini
    'ai' => [
        'gemini_api_key' => '',
        'gemini_embedding_model' => 'gemini-embedding-001',
        'gemini_voice_model' => 'gemini-flash-lite-latest',
        'embedding_dimensions' => 768,
    ],
];
