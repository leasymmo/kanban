<?php

declare(strict_types=1);

namespace App\Services;

use App\Config;
use DateTime;
use PDO;

/**
 * Analyse vocale multimodale via Google Gemini (Flash-Lite le moins coûteux) :
 * transcrit la voix, détermine s'il s'agit d'une tâche ou d'une question,
 * interprète les éventuelles instructions IA et pré-remplit les champs autorisés.
 */
final class GeminiVoiceService
{
    private const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
    private const VALID_PRIORITIES = ['low', 'medium', 'high'];
    private const VALID_STATUSES = ['todo', 'in_progress', 'blocked', 'done'];

    /**
     * @param array<string, mixed> $currentUser
     * @return array{
     *   ok: bool,
     *   status?: int,
     *   error?: string,
     *   model_used?: string,
     *   transcript?: string,
     *   target_type?: 'task'|'pending_task'|'question',
     *   draft?: array<string, mixed>
     * }
     */
    public static function analyzeAudio(
        PDO $db,
        string $audioBytes,
        string $mimeType,
        string $contextTab,
        array $currentUser,
        ?string $clientDate = null,
        ?string $clientWeekday = null
    ): array {
        $apiKey = Config::geminiApiKey();
        if ($apiKey === '') {
            return ['ok' => false, 'status' => 503, 'error' => 'Clé API Gemini non configurée sur le serveur.'];
        }

        $isAdmin = (($currentUser['role'] ?? '') === 'admin');
        $currentUserId = (int)($currentUser['id'] ?? 0);
        $currentUserName = (string)($currentUser['name'] ?? 'Utilisateur');
        $forcePendingTask = ($contextTab === 'meeting');

        $properties = self::fetchActiveProperties($db);
        $users = self::fetchUsers($db);
        $validPropertyIds = array_map(static fn(array $p): int => (int)$p['id'], $properties);
        $validUserIds = array_map(static fn(array $u): int => (int)$u['id'], $users);

        $resolvedDate = self::sanitizeDateString($clientDate) ?? date('Y-m-d');
        $weekday = trim((string)($clientWeekday ?? ''));
        if ($weekday === '') {
            $weekday = self::frenchWeekday($resolvedDate);
        }

        $prompt = self::buildPrompt(
            $forcePendingTask,
            $resolvedDate,
            $weekday,
            $currentUserId,
            $currentUserName,
            $isAdmin,
            $properties,
            $isAdmin ? $users : []
        );

        $payload = [
            'contents' => [
                [
                    'parts' => [
                        [
                            'inlineData' => [
                                'mimeType' => $mimeType,
                                'data' => base64_encode($audioBytes),
                            ],
                        ],
                        [
                            'text' => $prompt,
                        ],
                    ],
                ],
            ],
            'generationConfig' => [
                'temperature' => 0.1,
                'responseMimeType' => 'application/json',
                'responseSchema' => self::buildResponseSchema(),
            ],
        ];

        $modelsToTry = self::candidateModels();
        $lastError = 'Service IA Gemini momentanément indisponible.';
        $lastStatus = 502;
        $responseData = null;
        $modelUsed = $modelsToTry[0];

        foreach ($modelsToTry as $idx => $model) {
            $url = self::API_BASE . '/' . rawurlencode($model) . ':generateContent';
            $res = GeminiHttpClient::postJson($url, $payload, $apiKey, 25);

            if ($res['ok'] && is_array($res['data'])) {
                $responseData = $res['data'];
                $modelUsed = $model;
                break;
            }

            $status = (int)($res['status'] ?? 0);
            $lastError = (string)($res['error'] ?? $lastError);
            $lastStatus = $status > 0 ? $status : 502;

            // Basculer sur le modèle Flash-Lite de secours uniquement sur surcharge/indisponibilité transitoire ou modèle déprécié
            $canRetry = in_array($status, [404, 429, 500, 502, 503, 504], true);
            if (!$canRetry || $idx === count($modelsToTry) - 1) {
                return ['ok' => false, 'status' => $lastStatus, 'error' => $lastError];
            }
        }

        if (!is_array($responseData)) {
            return ['ok' => false, 'status' => $lastStatus, 'error' => $lastError];
        }

        $rawText = self::extractTextFromCandidate($responseData);
        if ($rawText === null) {
            return ['ok' => false, 'status' => 502, 'error' => "Réponse vide de l'assistant IA."];
        }

        $parsed = json_decode($rawText, true);
        if (!is_array($parsed)) {
            error_log('GeminiVoiceService invalid structured JSON: ' . mb_substr($rawText, 0, 300));
            return ['ok' => false, 'status' => 502, 'error' => "Format de réponse IA invalide."];
        }

        $transcript = trim((string)($parsed['transcript'] ?? ''));
        if ($transcript === '' && trim((string)($parsed['title'] ?? '')) === '') {
            return ['ok' => false, 'status' => 422, 'error' => 'Aucune parole exploitable détectée dans cet enregistrement.'];
        }

        $rawTarget = strtolower(trim((string)($parsed['target_type'] ?? 'task')));
        $targetType = self::resolveTargetType($rawTarget, $transcript, $forcePendingTask);

        $title = self::cleanGeneratedTitle((string)($parsed['title'] ?? ''), $targetType);
        if ($title === '' && $transcript !== '') {
            $title = self::cleanGeneratedTitle($transcript, $targetType);
        }
        $description = trim((string)($parsed['description'] ?? ''));

        $priority = strtolower(trim((string)($parsed['priority'] ?? 'medium')));
        if (!in_array($priority, self::VALID_PRIORITIES, true)) {
            $priority = 'medium';
        }

        $status = strtolower(trim((string)($parsed['status'] ?? 'todo')));
        if (!in_array($status, self::VALID_STATUSES, true)) {
            $status = 'todo';
        }
        if ($targetType === 'pending_task') {
            $status = 'todo';
        }

        $dueDate = $targetType === 'question'
            ? null
            : self::sanitizeDateString(isset($parsed['due_date']) ? (string)$parsed['due_date'] : null);

        $propertyIds = [];
        if ($targetType !== 'question') {
            $allProps = !empty($parsed['all_properties']);
            if ($allProps) {
                $propertyIds = $validPropertyIds;
            } elseif (!empty($parsed['property_ids']) && is_array($parsed['property_ids'])) {
                foreach ($parsed['property_ids'] as $pid) {
                    $intPid = (int)$pid;
                    if ($intPid > 0 && in_array($intPid, $validPropertyIds, true) && !in_array($intPid, $propertyIds, true)) {
                        $propertyIds[] = $intPid;
                    }
                }
            }
        }

        $assignedUserId = null;
        $rawAssigned = $parsed['assigned_user_id'] ?? null;
        $parsedAssignedId = is_numeric($rawAssigned) ? (int)$rawAssigned : null;
        if ($isAdmin) {
            if ($parsedAssignedId !== null && $parsedAssignedId > 0 && in_array($parsedAssignedId, $validUserIds, true)) {
                $assignedUserId = $parsedAssignedId;
            }
        } elseif ($targetType === 'pending_task' && $parsedAssignedId === $currentUserId) {
            // Un compte write en Vue Réunion peut s'auto-attribuer une tâche en attente ou la laisser non attribuée
            $assignedUserId = $currentUserId;
        }

        $isStarred = ($targetType === 'task') && !empty($parsed['is_starred']);

        $subtasks = [];
        if ($targetType !== 'question' && !empty($parsed['subtasks']) && is_array($parsed['subtasks'])) {
            foreach ($parsed['subtasks'] as $st) {
                $cleanSt = self::sanitizeSingleLine((string)$st, 255);
                if ($cleanSt !== '') {
                    $subtasks[] = $cleanSt;
                }
                if (count($subtasks) >= 15) {
                    break;
                }
            }
        }

        return [
            'ok' => true,
            'model_used' => $modelUsed,
            'transcript' => $transcript,
            'target_type' => $targetType,
            'draft' => [
                'title' => $title,
                'description' => $description,
                'priority' => $priority,
                'status' => $status,
                'due_date' => $dueDate,
                'property_ids' => $propertyIds,
                'assigned_user_id' => $assignedUserId,
                'is_starred' => $isStarred,
                'subtasks' => $subtasks,
            ],
        ];
    }

    /**
     * @return string[]
     */
    private static function candidateModels(): array
    {
        $configured = Config::geminiVoiceModel();
        $candidates = [
            $configured,
            'gemini-3.5-flash-lite',
            'gemini-3.1-flash-lite',
            'gemini-flash-lite-latest',
        ];
        return array_values(array_unique(array_filter($candidates, static fn(string $m): bool => $m !== '')));
    }

    /**
     * @return array<int, array{id: int, name: string, code: string}>
     */
    private static function fetchActiveProperties(PDO $db): array
    {
        $stmt = $db->query("
            SELECT id, name, COALESCE(code, '') AS code
            FROM properties
            WHERE is_active = 1 AND deleted_at IS NULL
            ORDER BY position ASC, name ASC, id ASC
        ");
        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];
        return array_map(static fn(array $r): array => [
            'id' => (int)$r['id'],
            'name' => (string)$r['name'],
            'code' => (string)$r['code'],
        ], $rows);
    }

    /**
     * @return array<int, array{id: int, name: string}>
     */
    private static function fetchUsers(PDO $db): array
    {
        $stmt = $db->query("SELECT id, name FROM users ORDER BY name ASC, id ASC");
        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];
        return array_map(static fn(array $r): array => [
            'id' => (int)$r['id'],
            'name' => (string)$r['name'],
        ], $rows);
    }

    /**
     * @param array<int, array{id: int, name: string, code: string}> $properties
     * @param array<int, array{id: int, name: string}> $users
     */
    private static function buildPrompt(
        bool $forcePendingTask,
        string $todayDate,
        string $weekday,
        int $currentUserId,
        string $currentUserName,
        bool $isAdmin,
        array $properties,
        array $users
    ): string {
        $propsJson = json_encode($properties, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '[]';
        $usersContext = $isAdmin
            ? ('Associés disponibles (uniquement si un prénom/nom est mentionné) : ' . (json_encode($users, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '[]'))
            : "L'utilisateur connecté ({$currentUserName}, id={$currentUserId}) n'est pas administrateur : assigned_user_id doit être null (sauf s'il demande explicitement de s'attribuer la tâche à lui-même en réunion : id={$currentUserId}).";

        $typeRule = $forcePendingTask
            ? "CONTRAINTE IMPÉRATIVE : L'utilisateur se trouve dans l'onglet Réunion. Tu DOIS obligatoirement choisir target_type=\"task\" (pour créer une tâche en attente du prochain sprint), même si la phrase ressemble à une discussion ou une question. status=\"todo\"."
            : <<<RULE
Détermine target_type UNIQUEMENT à partir de ce que dit l'utilisateur (ne présume PAS "task" par défaut) :
- Choisis "question" dès que l'utilisateur :
  * prononce « question », « une question », « poser une question », « créer une question », « sujet de réunion », « point à arbitrer », « à décider ensemble » ;
  * OU formule une interrogation / question ouverte ou fermée à trancher (« est-ce que… », « est-ce qu'on peut… », « peut-on… », « faut-il… », « doit-on… », « vaut-il mieux… », « comment gérer… », phrase terminée par « ? »), sauf s'il demande explicitement de créer une tâche.
- Choisis "task" dès que l'utilisateur :
  * demande explicitement de créer une tâche (« crée une tâche… », « ajoute une tâche… », « nouvelle tâche… ») ;
  * OU dicte une action concrète à exécuter (« appeler… », « contacter… », « commander… », « changer la serrure… », « réparer… », « vérifier le… », « envoyer le devis… », « il faut faire… »).
Exemples :
- « Une question, est-ce qu'on peut rémunérer le compte courant d'associé ? » => target_type="question", title="Rémunération du compte courant d'associé ?"
- « Est-ce qu'on change de prestataire de ménage au Studio Sud ? » => target_type="question", title="Changement de prestataire ménage — Studio Sud ?"
- « Crée une tâche pour Camille : contacter le comptable pour le compte courant d'associé » => target_type="task", title="Contacter le comptable pour le compte courant d'associé"
- « Changer les piles du détecteur de fumée au Studio Sud avant vendredi » => target_type="task", title="Changer les piles du détecteur de fumée"
RULE;

        return <<<PROMPT
Tu es l'assistant vocal intelligent d'un tableau Kanban de gestion locative / conciergerie (Carré d'Hôtes).
Écoute attentivement l'enregistrement audio en français et analyse son contenu.

L'utilisateur peut soit :
1) Dicter directement une tâche ou une question ;
2) Te donner des instructions d'assistant (ex: « Crée une tâche pour Camille… », « Pose une question sur… », « Rédige les notes en expliquant que… »).

Contexte temporel :
- Date du jour : {$todayDate} ({$weekday})
- Utilisateur connecté : {$currentUserName} (id={$currentUserId})
- {$usersContext}
- Logements actifs : {$propsJson}

Règles de structuration :
1. {$typeRule}
2. transcript : transcription fidèle et ponctuée de ce qui a été dit.
3. title : intitulé clair, actionnable et concis (max 120 caractères, jamais tronqué au milieu d'un mot, sans préfixe « Tâche : » ni « Question : »).
4. description : description / notes détaillées (pour une tâche) ou détails & arguments (pour une question). Reformule proprement les instructions éventuelles. Laisse une chaîne vide "" s'il n'y a rien de plus à préciser au-delà du titre.
5. priority : "high" si urgent/prioritaire/bloquant/vite, "low" si secondaire/non urgent, sinon "medium".
6. status : "todo" par défaut (ou "in_progress" / "blocked" / "done" uniquement si explicitement précisé pour une tâche hors réunion).
7. due_date : date YYYY-MM-DD si une échéance est mentionnée (« demain », « vendredi prochain », « le 12 décembre », etc.), sinon null.
8. property_ids & all_properties : si un ou plusieurs logements de la liste sont cités, renseigne leurs id exacts dans property_ids ; si l'utilisateur vise « tous les logements » / « chaque appartement », mets all_properties=true et property_ids=[]. Pour une question, laisse property_ids=[] et all_properties=false.
9. assigned_user_id : renseigne l'id exact de l'associé cité (uniquement selon les règles de rôle ci-dessus), sinon null.
10. is_starred : true uniquement si l'utilisateur demande de mettre en avant / épingler / marquer comme prioritaire en séance, sinon false.
11. subtasks : si plusieurs étapes concrètes ou une checklist sont énumérées pour une tâche, extrais chaque étape courte dans ce tableau ; sinon [].
PROMPT;
    }

    /**
     * @return array<string, mixed>
     */
    private static function buildResponseSchema(): array
    {
        return [
            'type' => 'OBJECT',
            'properties' => [
                'transcript' => ['type' => 'STRING'],
                'target_type' => ['type' => 'STRING', 'enum' => ['task', 'question']],
                'title' => ['type' => 'STRING'],
                'description' => ['type' => 'STRING'],
                'priority' => ['type' => 'STRING', 'enum' => ['low', 'medium', 'high']],
                'status' => ['type' => 'STRING', 'enum' => ['todo', 'in_progress', 'blocked', 'done']],
                'due_date' => ['type' => 'STRING', 'nullable' => true],
                'property_ids' => ['type' => 'ARRAY', 'items' => ['type' => 'INTEGER']],
                'all_properties' => ['type' => 'BOOLEAN'],
                'assigned_user_id' => ['type' => 'INTEGER', 'nullable' => true],
                'is_starred' => ['type' => 'BOOLEAN'],
                'subtasks' => ['type' => 'ARRAY', 'items' => ['type' => 'STRING']],
            ],
            'required' => [
                'transcript',
                'target_type',
                'title',
                'description',
                'priority',
                'status',
                'property_ids',
                'all_properties',
                'is_starred',
                'subtasks',
            ],
        ];
    }

    /**
     * @param array<string, mixed> $responseData
     */
    private static function extractTextFromCandidate(array $responseData): ?string
    {
        $parts = $responseData['candidates'][0]['content']['parts'] ?? null;
        if (!is_array($parts)) {
            return null;
        }
        foreach ($parts as $part) {
            if (is_array($part) && isset($part['text']) && is_string($part['text'])) {
                $trimmed = trim($part['text']);
                if ($trimmed !== '') {
                    return $trimmed;
                }
            }
        }
        return null;
    }

    /**
     * Affine la classification tâche/question en combinant la décision du modèle
     * et des marqueurs linguistiques explicites sur la transcription française.
     *
     * @return 'task'|'pending_task'|'question'
     */
    private static function resolveTargetType(string $rawTarget, string $transcript, bool $forcePendingTask): string
    {
        if ($forcePendingTask) {
            return 'pending_task';
        }

        $norm = mb_strtolower(trim($transcript), 'UTF-8');
        if ($norm === '') {
            return $rawTarget === 'question' ? 'question' : 'task';
        }

        $explicitTask = (bool)preg_match(
            '/\b(cr[ée]+e?[rz]?|ajout[ée]+e?[rz]?|nouvelle|fais|faire|mets?|mettre|not[ée]+e?[rz]?)\s+(?:une?\s+)?t[aâ]che\b|\bt[aâ]che\s*[:,\-]/iu',
            $norm
        );
        if ($explicitTask) {
            return 'task';
        }

        $explicitQuestion = (bool)preg_match(
            '/^\s*(?:une\s+)?question\b|\b(poser|cr[ée]+e?[rz]?|ajout[ée]+e?[rz]?|nouvelle|not[ée]+e?[rz]?)\s+(?:une?\s+)?question\b|\b(sujet de r[ée]union|[àa] arbitrer|[àa] d[ée]cider en s[ée]ance)\b/iu',
            $norm
        );
        if ($explicitQuestion) {
            return 'question';
        }

        // Question directe (forme interrogative claire sans demande d'action/tâche)
        $looksInterrogative = str_ends_with($norm, '?')
            || (bool)preg_match('/^(est[- ]ce qu|peut[- ]on|pouvons[- ]nous|doit[- ]on|devons[- ]nous|faut[- ]il|vaut[- ]il mieux|pourrait[- ]on|pourrions[- ]nous)\b/iu', $norm);
        $isPoliteTaskCommand = (bool)preg_match(
            '/\b(peux[- ]tu|pourrais[- ]tu|est[- ]ce que tu peux|tu peux)\s+(cr[ée]+er|ajouter|mettre|noter|faire)\b/iu',
            $norm
        );

        if ($looksInterrogative && !$isPoliteTaskCommand) {
            return 'question';
        }

        return $rawTarget === 'question' ? 'question' : 'task';
    }

    private static function cleanGeneratedTitle(string $value, string $targetType): string
    {
        $clean = self::sanitizeSingleLine($value, 255);
        if ($targetType === 'question') {
            $clean = (string)preg_replace('/^(?:(?:une\s+)?question\s*[:,\-–]\s*)/iu', '', $clean);
        } else {
            $clean = (string)preg_replace('/^(?:(?:une\s+)?t[aâ]che\s*[:,\-–]\s*)/iu', '', $clean);
        }
        return self::sanitizeSingleLine($clean, 255);
    }

    private static function sanitizeSingleLine(string $value, int $maxChars): string
    {
        $clean = trim((string)preg_replace('/\s+/', ' ', $value));
        if (mb_strlen($clean, 'UTF-8') > $maxChars) {
            return rtrim(mb_substr($clean, 0, $maxChars, 'UTF-8'));
        }
        return $clean;
    }

    private static function sanitizeDateString(?string $raw): ?string
    {
        if ($raw === null) {
            return null;
        }
        $clean = trim($raw);
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $clean)) {
            return null;
        }
        $dt = DateTime::createFromFormat('Y-m-d', $clean);
        if (!$dt || $dt->format('Y-m-d') !== $clean) {
            return null;
        }
        return $clean;
    }

    private static function frenchWeekday(string $ymd): string
    {
        $days = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
        $ts = strtotime($ymd);
        if ($ts === false) {
            return '';
        }
        return $days[(int)date('w', $ts)] ?? '';
    }
}
