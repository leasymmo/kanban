#!/usr/bin/env bash
# ==============================================================================
# Script de préparation du package de déploiement (Apache / PHP / OVHcloud)
# ==============================================================================

set -e

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="$PROJECT_ROOT/deploy/www"

# Détection de Node 22 si présent sur macOS Homebrew
if [ -d "/usr/local/Cellar/node/22.10.0/bin" ]; then
    export PATH="/usr/local/Cellar/node/22.10.0/bin:$PATH"
fi

echo "==> 1. Compilation du Frontend React / Vite..."
cd "$PROJECT_ROOT/frontend"
npm run build

echo "==> 2. Préparation du dossier de déploiement ($BUILD_DIR)..."
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/api"
mkdir -p "$BUILD_DIR/database"
mkdir -p "$BUILD_DIR/uploads/avatars"

# Sécurité stricte pour le dossier d'uploads (aucune exécution PHP/HTML/SVG)
cat << 'EOF' > "$BUILD_DIR/uploads/.htaccess"
Options -Indexes -ExecCGI

<IfModule mod_php.c>
    php_flag engine off
</IfModule>
<IfModule mod_php8.c>
    php_flag engine off
</IfModule>

<FilesMatch "(^\.|\.(php[0-9]?|phtml|phar|pl|py|rb|cgi|sh|bash|exe|html?|xhtml|svg|shtml|js|mjs|asp|aspx|jsp)$)">
    <IfModule mod_authz_core.c>
        Require all denied
    </IfModule>
    <IfModule !mod_authz_core.c>
        Order allow,deny
        Deny from all
    </IfModule>
</FilesMatch>

<IfModule mod_headers.c>
    Header always set X-Content-Type-Options "nosniff"
</IfModule>
EOF
touch "$BUILD_DIR/uploads/index.html" "$BUILD_DIR/uploads/avatars/index.html"

echo "==> 3. Copie des fichiers frontend statiques..."
cp -R "$PROJECT_ROOT/frontend/dist/"* "$BUILD_DIR/"

echo "==> 4. Copie des fichiers backend PHP..."
cp -R "$PROJECT_ROOT/backend/src" "$BUILD_DIR/api/"
cp -R "$PROJECT_ROOT/backend/config" "$BUILD_DIR/api/"
cp "$PROJECT_ROOT/backend/public/index.php" "$BUILD_DIR/api/index.php"
cp "$PROJECT_ROOT/backend/public/.htaccess" "$BUILD_DIR/api/.htaccess"

# Si un fichier .env local existe, on génère config.local.php (sans exposer .env sur la racine web)
if [ -f "$PROJECT_ROOT/backend/.env" ]; then
    echo "==> 4b. Génération de config.local.php depuis backend/.env pour compatibilité OVH..."
    DB_HOST=$(grep -E '^DB_HOST=' "$PROJECT_ROOT/backend/.env" | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)
    DB_NAME=$(grep -E '^DB_NAME=' "$PROJECT_ROOT/backend/.env" | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)
    DB_USER=$(grep -E '^DB_USER=' "$PROJECT_ROOT/backend/.env" | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)
    DB_PASS=$(grep -E '^DB_PASSWORD=' "$PROJECT_ROOT/backend/.env" | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)
    GEMINI_KEY=$(grep -E '^GEMINI_API_KEY=' "$PROJECT_ROOT/backend/.env" | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)
    GEMINI_MODEL=$(grep -E '^GEMINI_EMBEDDING_MODEL=' "$PROJECT_ROOT/backend/.env" | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)
    GEMINI_VOICE_MODEL=$(grep -E '^GEMINI_VOICE_MODEL=' "$PROJECT_ROOT/backend/.env" | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)
    GEMINI_DIMS=$(grep -E '^GEMINI_EMBEDDING_DIMENSIONS=' "$PROJECT_ROOT/backend/.env" | cut -d '=' -f2- | tr -d '"' | tr -d "'" || true)

    cat << EOF > "$BUILD_DIR/api/config/config.local.php"
<?php
// Configuration générée automatiquement pour OVH
return [
    'driver' => 'mysql',
    'mysql' => [
        'host' => '${DB_HOST:-carredjkanban.mysql.db}',
        'database' => '${DB_NAME:-carredjkanban}',
        'username' => '${DB_USER:-carredjkanban}',
        'password' => '${DB_PASS}',
        'charset' => 'utf8mb4',
    ],
    'ai' => [
        'gemini_api_key' => '${GEMINI_KEY}',
        'gemini_embedding_model' => '${GEMINI_MODEL:-gemini-embedding-001}',
        'gemini_voice_model' => '${GEMINI_VOICE_MODEL:-gemini-flash-lite-latest}',
        'embedding_dimensions' => ${GEMINI_DIMS:-768},
    ]
];
EOF
fi

echo "==> 5. Copie des scripts SQL pour phpMyAdmin..."
cp "$PROJECT_ROOT/backend/database/schema.sql" "$BUILD_DIR/database/"
cp "$PROJECT_ROOT/backend/database/seed.sql" "$BUILD_DIR/database/"
if [ -f "$PROJECT_ROOT/backend/database/migration_v2.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v2.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v3.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v3.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v4.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v4.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v5.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v5.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v6.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v6.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v7.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v7.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v8.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v8.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v9.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v9.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v10.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v10.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v11.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v11.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v13.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v13.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v14.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v14.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v15.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v15.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v16.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v16.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v17.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v17.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v18.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v18.sql" "$BUILD_DIR/database/"
fi
if [ -f "$PROJECT_ROOT/backend/database/migration_v19.sql" ]; then
    cp "$PROJECT_ROOT/backend/database/migration_v19.sql" "$BUILD_DIR/database/"
fi

# Si la seed de production existe localement dans .agents/notes/, on la copie aussi pour phpMyAdmin
if [ -f "$PROJECT_ROOT/.agents/notes/seed-carredhotes.sql" ]; then
    cp "$PROJECT_ROOT/.agents/notes/seed-carredhotes.sql" "$BUILD_DIR/database/seed-production.sql"
fi

echo "==> 6. Création du fichier .htaccess racine pour Apache OVH..."
cat << 'EOF' > "$BUILD_DIR/.htaccess"
# Interdire l'accès HTTP aux scripts SQL, dotfiles et fichiers internes
<FilesMatch "(^\.|\.(env|sql|sqlite|sqlite3|db|log|bak|ini|sh)$|^config\.local.*\.php$)">
    <IfModule mod_authz_core.c>
        Require all denied
    </IfModule>
    <IfModule !mod_authz_core.c>
        Order allow,deny
        Deny from all
    </IfModule>
</FilesMatch>

<IfModule mod_rewrite.c>
    RewriteEngine On

    # Préserver l'en-tête Authorization sous Apache/CGI/FPM
    RewriteCond %{HTTP:Authorization} .
    RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]

    # Bloquer l'accès direct au dossier database/ et aux sources/configs API
    RewriteRule ^(database|api/src|api/config)/ - [F,L]

    # Redirection des requêtes API vers api/index.php
    RewriteRule ^api/(.*)$ api/index.php [QSA,L]

    # Ne jamais renvoyer index.html (200 text/html) pour un asset manquant (évite l'empoisonnement du cache CDN/SW)
    RewriteCond %{REQUEST_FILENAME} !-f
    RewriteRule ^(assets|icons|uploads)/ - [R=404,L]

    # Redirection SPA React pour toutes les autres requêtes
    RewriteCond %{REQUEST_FILENAME} !-f
    RewriteCond %{REQUEST_FILENAME} !-d
    RewriteRule ^ index.html [L]
</IfModule>

<IfModule mod_headers.c>
    Header always set X-Content-Type-Options "nosniff"
    Header always set X-Frame-Options "SAMEORIGIN"
    Header always set Referrer-Policy "strict-origin-when-cross-origin"

    <FilesMatch "\.(js|css|png|jpg|jpeg|svg|webp|woff2)$">
        Header set Cache-Control "public, max-age=31536000, immutable"
    </FilesMatch>

    <FilesMatch "^(index\.html|sw\.js|manifest\.webmanifest)$">
        Header unset Cache-Control
        Header set Cache-Control "no-store, no-cache, must-revalidate, max-age=0"
        Header set Pragma "no-cache"
        Header set Expires "0"
    </FilesMatch>

    # Empêcher Cloudflare de mettre en cache une erreur 404/5xx (ex: pendant un transfert FTP)
    Header always unset Cache-Control "expr=%{REQUEST_STATUS} >= 400"
    Header always merge Cache-Control "no-store, no-cache, must-revalidate, max-age=0" "expr=%{REQUEST_STATUS} >= 400"
</IfModule>
EOF

echo "==> 7. Copie de config.local.example.php..."
cp "$PROJECT_ROOT/backend/config/config.local.example.php" "$BUILD_DIR/api/config/config.local.example.php"

if command -v node >/dev/null 2>&1 && [ -f "$PROJECT_ROOT/deploy/verify-www.mjs" ]; then
    echo "==> 8. Tests de vérification du package deploy/www/..."
    (cd "$PROJECT_ROOT" && node "$PROJECT_ROOT/deploy/verify-www.mjs")
fi

echo "------------------------------------------------------------------"
echo "✅ Package prêt dans le dossier : deploy/www/"
echo "Contenu à envoyer sur le serveur OVH :"
echo "  - .htaccess"
echo "  - index.html"
echo "  - assets/"
echo "  - api/"
echo "------------------------------------------------------------------"
