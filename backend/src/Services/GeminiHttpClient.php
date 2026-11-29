<?php

declare(strict_types=1);

namespace App\Services;

/**
 * Client HTTP POST JSON partagé pour les appels vers l'API Google Gemini (cURL prioritaire, repli stream).
 */
final class GeminiHttpClient
{
    /**
     * @param array<string, mixed> $payload
     * @return array{ok: bool, status: int, data: array<string, mixed>|null, error: string|null}
     */
    public static function postJson(string $url, array $payload, string $apiKey, int $timeoutSec = 10): array
    {
        $jsonBody = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($jsonBody === false) {
            return ['ok' => false, 'status' => 0, 'data' => null, 'error' => 'Encodage JSON impossible'];
        }

        $rawResponse = null;
        $httpCode = 0;

        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            if ($ch === false) {
                return ['ok' => false, 'status' => 0, 'data' => null, 'error' => 'Initialisation cURL impossible'];
            }
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => $jsonBody,
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_CONNECTTIMEOUT => min(5, $timeoutSec),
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
                error_log('GeminiHttpClient cURL error: ' . $curlErr);
                return ['ok' => false, 'status' => 0, 'data' => null, 'error' => $curlErr ?: 'Erreur réseau cURL'];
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
                error_log('GeminiHttpClient stream request failed');
                return ['ok' => false, 'status' => 0, 'data' => null, 'error' => 'Erreur réseau HTTP'];
            }
            $rawResponse = $res;
            if (isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m)) {
                $httpCode = (int)$m[1];
            }
        } else {
            return ['ok' => false, 'status' => 0, 'data' => null, 'error' => 'Transport HTTP PHP indisponible'];
        }

        $decoded = json_decode($rawResponse, true);
        if ($httpCode >= 400 || $httpCode === 0) {
            $apiMsg = is_array($decoded) ? (string)($decoded['error']['message'] ?? '') : '';
            error_log('GeminiHttpClient HTTP ' . $httpCode . ': ' . mb_substr($rawResponse, 0, 350));
            return [
                'ok' => false,
                'status' => $httpCode,
                'data' => is_array($decoded) ? $decoded : null,
                'error' => $apiMsg !== '' ? $apiMsg : ('Erreur HTTP ' . $httpCode),
            ];
        }

        if (!is_array($decoded)) {
            error_log('GeminiHttpClient invalid JSON response');
            return ['ok' => false, 'status' => $httpCode, 'data' => null, 'error' => 'Réponse JSON Gemini invalide'];
        }

        return ['ok' => true, 'status' => $httpCode, 'data' => $decoded, 'error' => null];
    }
}
