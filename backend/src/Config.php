<?php

declare(strict_types=1);

namespace App;

/**
 * Charge et centralise la configuration applicative (config.php + config.local.php).
 */
final class Config
{
    /** @var array<string, mixed>|null */
    private static ?array $cache = null;

    /**
     * @return array<string, mixed>
     */
    public static function all(): array
    {
        if (self::$cache === null) {
            $config = require __DIR__ . '/../config/config.php';
            $localPath = __DIR__ . '/../config/config.local.php';
            if (file_exists($localPath)) {
                $localConfig = require $localPath;
                if (is_array($localConfig)) {
                    $config = array_replace_recursive($config, $localConfig);
                }
            }
            self::$cache = is_array($config) ? $config : [];
        }

        return self::$cache;
    }

    public static function geminiApiKey(): string
    {
        $config = self::all();
        return trim((string)($config['ai']['gemini_api_key'] ?? ''));
    }

    public static function geminiEmbeddingModel(): string
    {
        $config = self::all();
        $model = trim((string)($config['ai']['gemini_embedding_model'] ?? 'gemini-embedding-001'));
        return $model !== '' ? $model : 'gemini-embedding-001';
    }

    public static function geminiVoiceModel(): string
    {
        $config = self::all();
        $model = trim((string)($config['ai']['gemini_voice_model'] ?? 'gemini-flash-lite-latest'));
        return $model !== '' ? $model : 'gemini-flash-lite-latest';
    }

    public static function embeddingDimensions(): int
    {
        $config = self::all();
        $dims = (int)($config['ai']['embedding_dimensions'] ?? 768);
        return $dims > 0 ? $dims : 768;
    }

    public static function embeddingModelTag(): string
    {
        return self::geminiEmbeddingModel() . ':' . self::embeddingDimensions();
    }

    public static function isGeminiAvailable(): bool
    {
        if (self::geminiApiKey() === '') {
            return false;
        }
        return function_exists('curl_init') || filter_var(ini_get('allow_url_fopen'), FILTER_VALIDATE_BOOLEAN);
    }
}
