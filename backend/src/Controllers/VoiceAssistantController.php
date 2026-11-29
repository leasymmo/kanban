<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Auth;
use App\Config;
use App\Database;
use App\Response;
use App\Services\GeminiVoiceService;

/**
 * Contrôleur de l'assistant vocal IA (transcription audio + pré-remplissage structuré).
 */
class VoiceAssistantController
{
    private const MAX_AUDIO_BYTES = 8_388_608; // 8 Mo max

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
     * Multipart form-data : audio (fichier), context_tab ('tasks'|'questions'|'meeting'),
     * sprint_id (optionnel), client_date (YYYY-MM-DD), client_weekday.
     */
    public function createDraft(): void
    {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        if (!Config::isGeminiAvailable()) {
            Response::error("La clé API Gemini n'est pas configurée sur le serveur.", 503);
        }

        $contextTab = strtolower(trim((string)($_POST['context_tab'] ?? 'tasks')));
        if (!in_array($contextTab, ['tasks', 'questions', 'meeting'], true)) {
            $contextTab = 'tasks';
        }

        $sprintId = isset($_POST['sprint_id']) && is_numeric($_POST['sprint_id'])
            ? (int)$_POST['sprint_id']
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
        $normalizedMime = self::MIME_ALIASES[$baseMime] ?? null;

        if ($normalizedMime === null && function_exists('finfo_open')) {
            $finfo = finfo_open(FILEINFO_MIME_TYPE);
            if ($finfo !== false) {
                $detected = strtolower(trim((string)finfo_file($finfo, $tmpPath)));
                finfo_close($finfo);
                $normalizedMime = self::MIME_ALIASES[$detected] ?? null;
            }
        }

        if ($normalizedMime === null) {
            Response::error('Format audio non supporté (' . ($baseMime !== '' ? $baseMime : 'inconnu') . ').', 415);
        }

        $audioBytes = @file_get_contents($tmpPath);
        if ($audioBytes === false || $audioBytes === '') {
            Response::error('Impossible de lire le flux audio reçu.', 400);
        }

        $clientDate = isset($_POST['client_date']) ? (string)$_POST['client_date'] : null;
        $clientWeekday = isset($_POST['client_weekday']) ? (string)$_POST['client_weekday'] : null;

        $analysis = GeminiVoiceService::analyzeAudio(
            $db,
            $audioBytes,
            $normalizedMime,
            $contextTab,
            $currentUser,
            $clientDate,
            $clientWeekday
        );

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
