<?php

declare(strict_types=1);

namespace App\Services;

use RuntimeException;

/**
 * Traitement sécurisé, redimensionnement léger et stockage des avatars utilisateurs.
 *
 * Mesures de sécurité :
 * - Vérification stricte de la taille brute et du statut multipart $_FILES
 * - Détection du type MIME réel par finfo (liste blanche raster uniquement, SVG exclu)
 * - Contrôle des dimensions contre les bombes de décompression / saturation mémoire
 * - Ré-encodage complet via PHP GD en WebP 128x128 (suppression EXIF/GPS/payloads)
 * - Nom de fichier aléatoire cryptographique (immuable pour le cache navigateur)
 * - Stockage dans l'espace web OVH (/uploads/avatars/) avec .htaccess anti-exécution PHP,
 *   et envoi optionnel sur serveur FTP distant si FTP_HOST est configuré.
 */
final class AvatarService
{
    public const MAX_RAW_BYTES = 8_388_608; // 8 Mo max à l'envoi
    public const MAX_DIMENSION = 6000;      // Protection anti pixel-bomb
    public const MAX_PIXELS = 25_000_000;   // 25 MP max avant décodage GD
    public const MIN_DIMENSION = 16;
    public const OUTPUT_SIZE = 128;         // Résolution finale légère (128x128 px)
    public const WEBP_QUALITY = 82;
    public const JPEG_QUALITY = 84;

    private const ALLOWED_MIME_TYPES = [
        'image/jpeg',
        'image/png',
        'image/webp',
        'image/gif',
    ];

    private const SAFE_RELATIVE_PATTERN = '#^uploads/avatars/(u\d+_[a-f0-9]+\.(?:webp|jpg|jpeg|png))$#';

    /**
     * Traite un fichier uploadé ($_FILES['avatar']), le compresse en 128x128 WebP/JPEG
     * et l'enregistre dans l'espace OVH (et optionnellement sur un FTP distant).
     *
     * @param array<string, mixed> $file Entrée $_FILES['avatar']
     * @throws RuntimeException En cas de fichier invalide ou d'erreur de traitement
     */
    public static function processAndStore(int $userId, array $file): string
    {
        if ($userId <= 0) {
            throw new RuntimeException('Identifiant utilisateur invalide.', 400);
        }

        self::assertValidUploadArray($file);

        $tmpPath = (string)$file['tmp_name'];
        if ($tmpPath === '' || !is_uploaded_file($tmpPath)) {
            throw new RuntimeException('Fichier téléversé invalide.', 400);
        }

        $rawSize = (int)($file['size'] ?? 0);
        if ($rawSize <= 0 || $rawSize > self::MAX_RAW_BYTES) {
            throw new RuntimeException('L\'image doit peser entre 1 octet et 8 Mo.', 400);
        }

        $mimeType = self::detectRealMimeType($tmpPath);
        if (!in_array($mimeType, self::ALLOWED_MIME_TYPES, true)) {
            throw new RuntimeException('Format d\'image non autorisé. Utilisez JPG, PNG, WebP ou GIF.', 415);
        }

        $imageInfo = @getimagesize($tmpPath);
        if (!is_array($imageInfo) || empty($imageInfo[0]) || empty($imageInfo[1])) {
            throw new RuntimeException('Le fichier fourni n\'est pas une image valide.', 400);
        }

        $srcW = (int)$imageInfo[0];
        $srcH = (int)$imageInfo[1];
        if (
            $srcW < self::MIN_DIMENSION ||
            $srcH < self::MIN_DIMENSION ||
            $srcW > self::MAX_DIMENSION ||
            $srcH > self::MAX_DIMENSION ||
            ($srcW * $srcH) > self::MAX_PIXELS
        ) {
            throw new RuntimeException('Dimensions de l\'image hors limites autorisées (16px à 6000px).', 422);
        }

        if (!extension_loaded('gd')) {
            throw new RuntimeException('Extension PHP GD indisponible sur le serveur.', 500);
        }

        $srcImage = self::decodeImage($tmpPath, $mimeType);
        if (!$srcImage) {
            throw new RuntimeException('Impossible de décoder cette image.', 400);
        }

        // Correction éventuelle d'orientation EXIF JPEG avant recadrage/compression
        if ($mimeType === 'image/jpeg') {
            $srcImage = self::applyExifOrientation($srcImage, $tmpPath);
        }

        $actualW = imagesx($srcImage);
        $actualH = imagesy($srcImage);
        $side = min($actualW, $actualH);
        $srcX = (int)floor(($actualW - $side) / 2);
        $srcY = (int)floor(($actualH - $side) / 2);

        $dstImage = imagecreatetruecolor(self::OUTPUT_SIZE, self::OUTPUT_SIZE);
        if (!$dstImage) {
            unset($srcImage);
            throw new RuntimeException('Erreur mémoire lors du traitement de l\'image.', 500);
        }

        $supportsWebp = function_exists('imagewebp');
        $supportsPng = function_exists('imagepng');

        if ($supportsWebp || $supportsPng) {
            imagealphablending($dstImage, false);
            imagesavealpha($dstImage, true);
            $transparent = imagecolorallocatealpha($dstImage, 0, 0, 0, 127);
            if ($transparent !== false) {
                imagefill($dstImage, 0, 0, $transparent);
            }
        } else {
            $white = imagecolorallocate($dstImage, 255, 255, 255);
            if ($white !== false) {
                imagefill($dstImage, 0, 0, $white);
            }
        }

        $resampled = imagecopyresampled(
            $dstImage,
            $srcImage,
            0,
            0,
            $srcX,
            $srcY,
            self::OUTPUT_SIZE,
            self::OUTPUT_SIZE,
            $side,
            $side
        );

        // Libération explicite compatible PHP 8.5 (sans imagedestroy déprécié)
        unset($srcImage);

        if (!$resampled) {
            unset($dstImage);
            throw new RuntimeException('Échec du redimensionnement de l\'image.', 500);
        }

        $avatarDir = self::ensureAvatarDirectory();
        $randomToken = bin2hex(random_bytes(10));

        if ($supportsWebp) {
            $ext = 'webp';
        } elseif ($supportsPng) {
            $ext = 'png';
        } else {
            $ext = 'jpg';
        }

        $filename = sprintf('u%d_%s.%s', $userId, $randomToken, $ext);
        $destPath = $avatarDir . DIRECTORY_SEPARATOR . $filename;

        $encoded = false;
        if ($ext === 'webp') {
            $encoded = @imagewebp($dstImage, $destPath, self::WEBP_QUALITY);
        } elseif ($ext === 'png') {
            $encoded = @imagepng($dstImage, $destPath, 7);
        } else {
            $encoded = @imagejpeg($dstImage, $destPath, self::JPEG_QUALITY);
        }

        unset($dstImage);

        if (!$encoded || !is_file($destPath) || filesize($destPath) === 0) {
            @unlink($destPath);
            throw new RuntimeException('Impossible d\'enregistrer l\'avatar compressé sur le serveur.', 500);
        }

        @chmod($destPath, 0644);
        $relativePath = 'uploads/avatars/' . $filename;

        // Upload optionnel vers serveur FTP distant si configuré dans .env / config.local.php
        self::syncToFtpIfConfigured($destPath, $filename);

        return $relativePath;
    }

    /**
     * Supprime en toute sécurité un ancien fichier avatar (protection traversée de chemin).
     */
    public static function deleteStoredAvatar(?string $relativePath): void
    {
        if (!is_string($relativePath) || $relativePath === '') {
            return;
        }

        if (!preg_match(self::SAFE_RELATIVE_PATTERN, $relativePath, $matches)) {
            return;
        }

        $filename = $matches[1];
        $webRoot = self::resolveWebRoot();
        $avatarDir = $webRoot . DIRECTORY_SEPARATOR . 'uploads' . DIRECTORY_SEPARATOR . 'avatars';
        $realAvatarDir = realpath($avatarDir);

        if ($realAvatarDir !== false) {
            $candidate = $avatarDir . DIRECTORY_SEPARATOR . $filename;
            $realCandidate = realpath($candidate);
            if (
                $realCandidate !== false &&
                strpos($realCandidate, $realAvatarDir . DIRECTORY_SEPARATOR) === 0 &&
                is_file($realCandidate) &&
                !is_link($realCandidate)
            ) {
                @unlink($realCandidate);
            }
        }

        self::deleteFromFtpIfConfigured($filename);
    }

    /**
     * Valide la structure du fichier dans $_FILES.
     *
     * @param array<string, mixed> $file
     */
    private static function assertValidUploadArray(array $file): void
    {
        $err = $file['error'] ?? UPLOAD_ERR_NO_FILE;
        if (is_array($err)) {
            throw new RuntimeException('Un seul fichier est autorisé.', 400);
        }

        switch ((int)$err) {
            case UPLOAD_ERR_OK:
                return;
            case UPLOAD_ERR_INI_SIZE:
            case UPLOAD_ERR_FORM_SIZE:
                throw new RuntimeException('Le fichier dépasse la taille maximale autorisée par le serveur.', 413);
            case UPLOAD_ERR_PARTIAL:
                throw new RuntimeException('Le téléversement a été interrompu.', 400);
            case UPLOAD_ERR_NO_FILE:
                throw new RuntimeException('Aucune image reçue.', 400);
            default:
                throw new RuntimeException('Erreur technique lors du téléversement.', 500);
        }
    }

    private static function detectRealMimeType(string $tmpPath): string
    {
        if (function_exists('finfo_open')) {
            $finfo = @finfo_open(FILEINFO_MIME_TYPE);
            if ($finfo !== false) {
                $mime = (string)@finfo_file($finfo, $tmpPath);
                if (is_resource($finfo) && PHP_VERSION_ID < 80100) {
                    @finfo_close($finfo);
                }
                if ($mime !== '') {
                    return strtolower(trim($mime));
                }
            }
        }

        if (function_exists('exif_imagetype')) {
            $type = @exif_imagetype($tmpPath);
            $map = [
                IMAGETYPE_JPEG => 'image/jpeg',
                IMAGETYPE_PNG => 'image/png',
                IMAGETYPE_WEBP => 'image/webp',
                IMAGETYPE_GIF => 'image/gif',
            ];
            if ($type !== false && isset($map[$type])) {
                return $map[$type];
            }
        }

        return '';
    }

    /**
     * @return \GdImage|resource|false
     */
    private static function decodeImage(string $tmpPath, string $mimeType)
    {
        switch ($mimeType) {
            case 'image/jpeg':
                return function_exists('imagecreatefromjpeg') ? @imagecreatefromjpeg($tmpPath) : false;
            case 'image/png':
                return function_exists('imagecreatefrompng') ? @imagecreatefrompng($tmpPath) : false;
            case 'image/webp':
                return function_exists('imagecreatefromwebp') ? @imagecreatefromwebp($tmpPath) : false;
            case 'image/gif':
                return function_exists('imagecreatefromgif') ? @imagecreatefromgif($tmpPath) : false;
            default:
                return false;
        }
    }

    /**
     * @param \GdImage|resource $image
     * @return \GdImage|resource
     */
    private static function applyExifOrientation($image, string $tmpPath)
    {
        if (!function_exists('exif_read_data') || !function_exists('imagerotate')) {
            return $image;
        }

        $exif = @exif_read_data($tmpPath);
        if (!is_array($exif) || empty($exif['Orientation'])) {
            return $image;
        }

        $angle = match ((int)$exif['Orientation']) {
            3 => 180,
            6 => -90,
            8 => 90,
            default => 0,
        };

        if ($angle === 0) {
            return $image;
        }

        $rotated = @imagerotate($image, $angle, 0);
        if ($rotated) {
            unset($image);
            return $rotated;
        }

        return $image;
    }

    /**
     * Résout la racine web publique (/kanban/ sur OVH, backend/public/ en dev local).
     */
    private static function resolveWebRoot(): string
    {
        // En production deploy/www/api/src/Services -> dirname(__DIR__, 2) = deploy/www/api
        $apiOrBackendDir = dirname(__DIR__, 2);
        if (basename($apiOrBackendDir) === 'api') {
            return dirname($apiOrBackendDir);
        }

        // En développement local backend/src/Services -> dirname(__DIR__, 2) = backend
        $publicDir = $apiOrBackendDir . DIRECTORY_SEPARATOR . 'public';
        if (is_dir($publicDir)) {
            return $publicDir;
        }

        return $apiOrBackendDir;
    }

    /**
     * Crée /uploads/avatars/ et dépose des garde-fous Apache (.htaccess anti-PHP / anti-HTML / anti-SVG).
     */
    private static function ensureAvatarDirectory(): string
    {
        $webRoot = self::resolveWebRoot();
        $uploadsDir = $webRoot . DIRECTORY_SEPARATOR . 'uploads';
        $avatarsDir = $uploadsDir . DIRECTORY_SEPARATOR . 'avatars';

        if (!is_dir($avatarsDir)) {
            if (!@mkdir($avatarsDir, 0755, true) && !is_dir($avatarsDir)) {
                throw new RuntimeException('Impossible de créer le dossier de stockage des avatars.', 500);
            }
        }

        if (!is_writable($avatarsDir)) {
            throw new RuntimeException('Le dossier d\'avatars n\'est pas accessible en écriture.', 500);
        }

        $htaccessPath = $uploadsDir . DIRECTORY_SEPARATOR . '.htaccess';
        if (!is_file($htaccessPath)) {
            $htaccessContent = <<<'HTACCESS'
# Sécurité stricte : désactiver toute exécution de script et l'indexation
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
HTACCESS;
            @file_put_contents($htaccessPath, $htaccessContent . "\n");
        }

        foreach ([$uploadsDir, $avatarsDir] as $dir) {
            $indexGuard = $dir . DIRECTORY_SEPARATOR . 'index.html';
            if (!is_file($indexGuard)) {
                @file_put_contents($indexGuard, '');
            }
        }

        return $avatarsDir;
    }

    /**
     * Charge la configuration FTP optionnelle depuis les variables d'environnement ou config.php.
     *
     * @return array<string, mixed>|null
     */
    private static function getFtpConfig(): ?array
    {
        $configPath = dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . 'config' . DIRECTORY_SEPARATOR . 'config.php';
        $config = is_file($configPath) ? require $configPath : [];

        $localConfigPath = dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . 'config' . DIRECTORY_SEPARATOR . 'config.local.php';
        if (is_file($localConfigPath)) {
            $local = require $localConfigPath;
            if (is_array($local)) {
                $config = array_replace_recursive(is_array($config) ? $config : [], $local);
            }
        }

        $ftp = $config['ftp'] ?? [];
        $host = trim((string)($ftp['host'] ?? getenv('FTP_HOST') ?: ''));
        $user = trim((string)($ftp['username'] ?? getenv('FTP_USER') ?: ''));
        $pass = (string)($ftp['password'] ?? getenv('FTP_PASS') ?: '');

        if ($host === '' || $user === '' || $pass === '') {
            return null;
        }

        return [
            'host' => $host,
            'port' => (int)($ftp['port'] ?? getenv('FTP_PORT') ?: 21),
            'username' => $user,
            'password' => $pass,
            'base_path' => '/' . trim((string)($ftp['base_path'] ?? getenv('FTP_BASE_PATH') ?: '/kanban/uploads/avatars'), '/'),
            'ssl' => filter_var($ftp['ssl'] ?? (getenv('FTP_SSL') ?: true), FILTER_VALIDATE_BOOLEAN),
        ];
    }

    /**
     * Ouvre une connexion FTP/FTPS authentifiée (null si non configuré ou extension absente).
     *
     * @return array{conn: mixed, base_path: string}|null
     */
    private static function connectFtp(): ?array
    {
        $cfg = self::getFtpConfig();
        if ($cfg === null || !function_exists('ftp_connect')) {
            return null;
        }

        $conn = false;
        if ($cfg['ssl'] && function_exists('ftp_ssl_connect')) {
            $conn = @ftp_ssl_connect($cfg['host'], $cfg['port'], 10);
        }
        if ($conn === false) {
            $conn = @ftp_connect($cfg['host'], $cfg['port'], 10);
        }
        if ($conn === false) {
            throw new RuntimeException('Connexion FTP impossible pour le stockage de l\'avatar.', 502);
        }

        if (!@ftp_login($conn, $cfg['username'], $cfg['password'])) {
            @ftp_close($conn);
            throw new RuntimeException('Authentification FTP refusée.', 502);
        }

        @ftp_pasv($conn, true);

        return ['conn' => $conn, 'base_path' => $cfg['base_path']];
    }

    private static function syncToFtpIfConfigured(string $localFile, string $filename): void
    {
        $session = self::connectFtp();
        if ($session === null) {
            return;
        }

        $conn = $session['conn'];
        $remoteDir = $session['base_path'];

        try {
            // S'assurer que l'arborescence distante existe
            $segments = array_filter(explode('/', trim($remoteDir, '/')));
            $current = '';
            foreach ($segments as $segment) {
                $current .= '/' . $segment;
                if (@ftp_chdir($conn, $current) === false) {
                    @ftp_mkdir($conn, $current);
                }
            }

            $remotePath = rtrim($remoteDir, '/') . '/' . $filename;
            if (!@ftp_put($conn, $remotePath, $localFile, FTP_BINARY)) {
                throw new RuntimeException('Échec du transfert FTP de l\'avatar.', 502);
            }
        } finally {
            @ftp_close($conn);
        }
    }

    private static function deleteFromFtpIfConfigured(string $filename): void
    {
        try {
            $session = self::connectFtp();
            if ($session === null) {
                return;
            }
            $conn = $session['conn'];
            $remotePath = rtrim($session['base_path'], '/') . '/' . $filename;
            @ftp_delete($conn, $remotePath);
            @ftp_close($conn);
        } catch (\Throwable $t) {
            error_log('AvatarService FTP cleanup warning: ' . $t->getMessage());
        }
    }
}
