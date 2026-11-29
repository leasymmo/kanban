<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth;
use App\Config;
use App\Database;
use App\Request;
use App\Response;
use App\Services\GeminiVoiceService;

/**
 * Contrôleur de l'assistant vocal IA :
 * accepte soit une transcription texte directe (JSON, mode ultra-rapide),
 * soit un enregistrement audio multipart (mode fallback universel).
 */
class VoiceAssistantController
{
    private const MAX_AUDIO_BYTES = 8_388_608; // 8 Mo max
    private const MAX_TRANSCRIPT_CHARS = 4000;

    private const MIME_ALIASES = [
        'audio/webm' => 'audio/webm',
        'video/webm' => 'audio/webm',
        'audio/ogg' => 'audio/ogg',
        'audio/opus' => 'audio/ogg',
        'audio/mp4' => 'audio/mp4',
        'video/mp4' => 'audio/mp4',
        'audio/x-m4a' => 'audio/mp4',
        'audio/m4a' => 'audio/mp4',
        'audio/aac' => 'audio/aac',
        'audio/wav' => 'audio/wav',
        'audio/x-wav' => 'audio/wav',
        'audio/mpeg' => 'audio/mpeg',
        'audio/mp3' => 'audio/mpeg',
    ];

    /**
     * POST /api/ai/voice-draft
     */
    public function createDraft(): void
    {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        if (!Config::isGeminiAvailable()) {
            Response::error("La clé API Gemini n'est pas configurée sur le serveur.", 503);
        }

        $contentType = strtolower(trim((string)($_SERVER['CONTENT_TYPE'] ?? $_SERVER['HTTP_CONTENT_TYPE'] ?? '')));
        $isJsonRequest = str_contains($contentType, 'application/json');
        $body = $isJsonRequest ? Request::jsonBody() : $_POST;

        $contextTab = strtolower(trim((string)($body['context_tab'] ?? 'tasks')));
        if (!in_array($contextTab, ['tasks', 'questions', 'meeting'], true)) {
            $contextTab = 'tasks';
        }

        $sprintId = isset($body['sprint_id']) && is_numeric($body['sprint_id'])
            ? (int)$body['sprint_id']
            : 0;
        if ($sprintId > 0) {
            $stmtSprint = $db->prepare('SELECT id, status FROM sprints WHERE id = ? LIMIT 1');
            $stmtSprint->execute([$sprintId]);
            $sprint = $stmtSprint->fetch();
            if (!$sprint) {
                Response::error('Sprint introuvable.', 404);
            }
            $isClosed = (($sprint['status'] ?? '') === 'closed');
            if ($isClosed && ($currentUser['role'] !== 'admin' || $contextTab === 'meeting')) {
                Response::error('Sprint clôturé : création impossible en lecture seule.', 403);
            }
        }

        $clientDate = isset($body['client_date']) && is_string($body['client_date']) ? $body['client_date'] : null;
        $clientWeekday = isset($body['client_weekday']) && is_string($body['client_weekday']) ? $body['client_weekday'] : null;

        if ($isJsonRequest) {
            $transcriptText = Request::string($body, 'transcript_text');
            $transcriptText = trim((string)preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/u', ' ', $transcriptText));
            if (mb_strlen($transcriptText, 'UTF-8') < 2) {
                Response::error('Aucune parole détectée.', 400);
            }
            if (mb_strlen($transcriptText, 'UTF-8') > self::MAX_TRANSCRIPT_CHARS) {
                $transcriptText = mb_substr($transcriptText, 0, self::MAX_TRANSCRIPT_CHARS, 'UTF-8');
            }

            $analysis = GeminiVoiceService::analyzeTranscript(
                $db,
                $transcriptText,
                $contextTab,
                $currentUser,
                $clientDate,
                $clientWeekday
            );
        } else {
            if (!isset($_FILES['audio']) || !is_array($_FILES['audio'])) {
                Response::error('Aucun enregistrement audio reçu.', 400);
            }

            $file = $_FILES['audio'];
            $errCode = (int)($file['error'] ?? UPLOAD_ERR_NO_FILE);
            if ($errCode !== UPLOAD_ERR_OK) {
                Response::error('Erreur lors du transfert audio (code ' . $errCode . ').', 400);
            }

            $tmpPath = (string)($file['tmp_name'] ?? '');
            if ($tmpPath === '' || !is_uploaded_file($tmpPath)) {
                Response::error('Fichier audio téléversé invalide.', 400);
            }

            $size = (int)($file['size'] ?? 0);
            if ($size <= 0 || $size > self::MAX_AUDIO_BYTES) {
                Response::error("L'enregistrement audio doit peser entre 1 octet et 8 Mo.", 400);
            }

            $rawMime = strtolower(trim((string)($_POST['mime_type'] ?? ($file['type'] ?? 'audio/webm'))));
            $baseMime = trim(explode(';', $rawMime, 2)[0]);
            $clientAlias = self::MIME_ALIASES[$baseMime] ?? null;

            $detectedMime = '';
            $finfoAlias = null;
            if (function_exists('finfo_open')) {
                $finfo = finfo_open(FILEINFO_MIME_TYPE);
                if ($finfo !== false) {
                    $detectedMime = strtolower(trim((string)finfo_file($finfo, $tmpPath)));
                    finfo_close($finfo);
                    $finfoAlias = self::MIME_ALIASES[$detectedMime] ?? null;
                }
            }

            if ($finfoAlias !== null) {
                $normalizedMime = $finfoAlias;
            } elseif (
                $detectedMime !== '' &&
                $detectedMime !== 'application/octet-stream' &&
                $detectedMime !== 'application/x-empty'
            ) {
                Response::error('Contenu audio non supporté (' . $detectedMime . ').', 415);
            } else {
                $normalizedMime = $clientAlias;
            }

            if ($normalizedMime === null) {
                Response::error('Format audio non supporté (' . ($baseMime !== '' ? $baseMime : 'inconnu') . ').', 415);
            }

            $audioBytes = @file_get_contents($tmpPath);
            if ($audioBytes === false || $audioBytes === '') {
                Response::error('Impossible de lire le flux audio reçu.', 400);
            }

            $analysis = GeminiVoiceService::analyzeAudio(
                $db,
                $audioBytes,
                $normalizedMime,
                $contextTab,
                $currentUser,
                $clientDate,
                $clientWeekday
            );
        }

        if (!$analysis['ok']) {
            $status = (int)($analysis['status'] ?? 502);
            if ($status < 400 || $status > 599) {
                $status = 502;
            }
            Response::error((string)($analysis['error'] ?? "Erreur d'analyse vocale."), $status);
        }

        Response::json([
            'success' => true,
            'model_used' => $analysis['model_used'],
            'transcript' => $analysis['transcript'],
            'target_type' => $analysis['target_type'],
            'draft' => $analysis['draft'],
        ]);
    }
}
