<?php

declare(strict_types=1);

namespace App\Services;

use App\Config;

/**
 * Client léger sans dépendance externe pour l'API Google Gemini Embeddings.
 * Utilise le modèle configuré (par défaut gemini-embedding-001) avec taskType SEMANTIC_SIMILARITY.
 */
final class GeminiEmbeddingService
{
    private const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
    private const MAX_INPUT_CHARS = 2000;

    /**
     * Construit le texte canonique utilisé pour l'indexation et la comparaison d'une question.
     */
    public static function buildQuestionText(string $title, ?string $details = null): string
    {
        $cleanTitle = trim($title);
        $cleanDetails = trim((string)($details ?? ''));
        $combined = $cleanDetails !== '' ? ($cleanTitle . "\n" . $cleanDetails) : $cleanTitle;
        if (mb_strlen($combined, 'UTF-8') > self::MAX_INPUT_CHARS) {
            return mb_substr($combined, 0, self::MAX_INPUT_CHARS, 'UTF-8');
        }
        return $combined;
    }

    /**
     * Génère un vecteur normalisé (L2) pour un texte unique.
     *
     * @return float[]|null
     */
    public static function embedOne(string $text, int $timeoutSec = 6): ?array
    {
        $apiKey = Config::geminiApiKey();
        if ($apiKey === '' || trim($text) === '') {
            return null;
        }

        $model = Config::geminiEmbeddingModel();
        $dims = Config::embeddingDimensions();
        $url = self::API_BASE . '/' . rawurlencode($model) . ':embedContent';

        $payload = [
            'model' => 'models/' . $model,
            'content' => [
                'parts' => [
                    ['text' => $text],
                ],
            ],
            'taskType' => 'SEMANTIC_SIMILARITY',
            'outputDimensionality' => $dims,
        ];

        $response = GeminiHttpClient::postJson($url, $payload, $apiKey, $timeoutSec);
        if (!$response['ok'] || !is_array($response['data'])) {
            return null;
        }

        $values = $response['data']['embedding']['values'] ?? null;
        if (!is_array($values) || empty($values)) {
            return null;
        }

        return self::normalizeVector($values);
    }

    /**
     * Génère des vecteurs normalisés (L2) en lot via :batchEmbedContents.
     *
     * @param string[] $texts
     * @return array<int, float[]>|null
     */
    public static function embedBatch(array $texts, int $timeoutSec = 10): ?array
    {
        $apiKey = Config::geminiApiKey();
        if ($apiKey === '' || empty($texts)) {
            return null;
        }

        $model = Config::geminiEmbeddingModel();
        $dims = Config::embeddingDimensions();
        $url = self::API_BASE . '/' . rawurlencode($model) . ':batchEmbedContents';

        $requests = [];
        foreach ($texts as $text) {
            $requests[] = [
                'model' => 'models/' . $model,
                'content' => [
                    'parts' => [
                        ['text' => $text],
                    ],
                ],
                'taskType' => 'SEMANTIC_SIMILARITY',
                'outputDimensionality' => $dims,
            ];
        }

        $response = GeminiHttpClient::postJson($url, ['requests' => $requests], $apiKey, $timeoutSec);
        if (!$response['ok'] || !is_array($response['data'])) {
            return null;
        }

        $embeddings = $response['data']['embeddings'] ?? null;
        if (!is_array($embeddings) || count($embeddings) !== count($texts)) {
            return null;
        }

        $result = [];
        foreach ($embeddings as $idx => $entry) {
            $values = $entry['values'] ?? null;
            if (!is_array($values) || empty($values)) {
                return null;
            }
            $result[$idx] = self::normalizeVector($values);
        }

        return $result;
    }

    /**
     * Sérialise un vecteur float[] en binaire IEEE-754 float32 compact.
     *
     * @param float[] $vector
     */
    public static function packVector(array $vector): string
    {
        if (empty($vector)) {
            return '';
        }
        return pack('f*', ...$vector);
    }

    /**
     * Désérialise un BLOB binaire float32 en float[].
     *
     * @return float[]
     */
    public static function unpackVector(string $blob): array
    {
        if ($blob === '') {
            return [];
        }
        $unpacked = unpack('f*', $blob);
        return is_array($unpacked) ? array_values($unpacked) : [];
    }

    /**
     * Calcule la similarité cosinus entre deux vecteurs (entre -1 et 1).
     *
     * @param float[] $a
     * @param float[] $b
     */
    public static function cosineSimilarity(array $a, array $b): float
    {
        $len = count($a);
        if ($len === 0 || $len !== count($b)) {
            return 0.0;
        }

        $dot = 0.0;
        $normA = 0.0;
        $normB = 0.0;
        for ($i = 0; $i < $len; $i++) {
            $va = (float)$a[$i];
            $vb = (float)$b[$i];
            $dot += $va * $vb;
            $normA += $va * $va;
            $normB += $vb * $vb;
        }

        if ($normA <= 0.0 || $normB <= 0.0) {
            return 0.0;
        }

        return $dot / (sqrt($normA) * sqrt($normB));
    }

    /**
     * @param array<int|string, mixed> $values
     * @return float[]
     */
    private static function normalizeVector(array $values): array
    {
        $floats = [];
        $sumSq = 0.0;
        foreach ($values as $v) {
            $f = (float)$v;
            $floats[] = $f;
            $sumSq += $f * $f;
        }

        $norm = sqrt($sumSq);
        if ($norm <= 0.0) {
            return $floats;
        }

        foreach ($floats as $i => $f) {
            $floats[$i] = $f / $norm;
        }
        return $floats;
    }
}
