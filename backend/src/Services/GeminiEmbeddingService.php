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

        $response = self::postJson($url, $payload, $apiKey, $timeoutSec);
        if (!is_array($response)) {
            return null;
        }

        $values = $response['embedding']['values'] ?? null;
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

        $response = self::postJson($url, ['requests' => $requests], $apiKey, $timeoutSec);
        if (!is_array($response)) {
            return null;
        }

        $embeddings = $response['embeddings'] ?? null;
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

    /**
     * Envoie une requête HTTP POST JSON vers l'API Gemini (cURL prioritaire, repli stream).
     *
     * @param array<string, mixed> $payload
     * @return array<string, mixed>|null
     */
    private static function postJson(string $url, array $payload, string $apiKey, int $timeoutSec): ?array
    {
        $jsonBody = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($jsonBody === false) {
            return null;
        }

        $rawResponse = null;
        $httpCode = 0;

        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            if ($ch === false) {
                return null;
            }
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => $jsonBody,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_CONNECTTIMEOUT => min(4, $timeoutSec),
                CURLOPT_TIMEOUT => $timeoutSec,
                CURLOPT_HTTPHEADER => [
                    'Content-Type: application/json',
                    'x-goog-api-key: ' . $apiKey,
                ],
            ]);
            $res = curl_exec($ch);
            $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
            $curlErr = curl_error($ch);
            curl_close($ch);

            if ($res === false) {
                error_log('GeminiEmbeddingService cURL error: ' . $curlErr);
                return null;
            }
            $rawResponse = (string)$res;
        } elseif (filter_var(ini_get('allow_url_fopen'), FILTER_VALIDATE_BOOLEAN)) {
            $context = stream_context_create([
                'http' => [
                    'method' => 'POST',
                    'header' => "Content-Type: application/json\r\nx-goog-api-key: {$apiKey}\r\n",
                    'content' => $jsonBody,
                    'timeout' => $timeoutSec,
                    'ignore_errors' => true,
                ],
            ]);
            $res = @file_get_contents($url, false, $context);
            if ($res === false) {
                error_log('GeminiEmbeddingService stream request failed');
                return null;
            }
            $rawResponse = $res;
            if (isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m)) {
                $httpCode = (int)$m[1];
            }
        } else {
            return null;
        }

        if ($httpCode >= 400 || $httpCode === 0) {
            error_log('GeminiEmbeddingService HTTP ' . $httpCode . ': ' . mb_substr($rawResponse, 0, 300));
            return null;
        }

        $decoded = json_decode($rawResponse, true);
        if (!is_array($decoded)) {
            error_log('GeminiEmbeddingService invalid JSON response');
            return null;
        }

        return $decoded;
    }
}
