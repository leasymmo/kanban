<?php

declare(strict_types=1);

namespace App\Services;

use App\Config;
use PDO;

/**
 * Détection des questions similaires sur l'ensemble des sprints (passés + actif).
 * Supporte le mode sémantique IA (Google Gemini Embeddings stockés en BLOB MySQL/SQLite)
 * ainsi que le mode lexical natif PHP (avec bascule automatique si l'API IA est indisponible).
 */
final class QuestionSimilarityService
{
    private const AI_MIN_COSINE = 0.80;
    private const LEXICAL_MIN_SCORE = 35;
    private const BACKFILL_BATCH_SIZE = 40;
    private const BACKFILL_MAX_PER_REQUEST = 160;

    /** Mots vides français courants ignorés lors du scoring lexical. */
    private const STOP_WORDS = [
        'le' => true, 'la' => true, 'les' => true, 'un' => true, 'une' => true, 'des' => true,
        'du' => true, 'de' => true, 'd' => true, 'l' => true, 'et' => true, 'ou' => true,
        'en' => true, 'dans' => true, 'sur' => true, 'sous' => true, 'pour' => true, 'par' => true,
        'avec' => true, 'sans' => true, 'qui' => true, 'que' => true, 'quoi' => true, 'quel' => true,
        'quelle' => true, 'quels' => true, 'quelles' => true, 'est' => true, 'sont' => true,
        'a' => true, 'au' => true, 'aux' => true, 'ont' => true, 'etre' => true, 'avoir' => true,
        'faire' => true, 'faut' => true, 'il' => true, 'elle' => true, 'on' => true, 'nous' => true,
        'vous' => true, 'ils' => true, 'elles' => true, 'ce' => true, 'cet' => true, 'cette' => true,
        'ces' => true, 'se' => true, 'sa' => true, 'son' => true, 'ses' => true, 'mon' => true,
        'ma' => true, 'mes' => true, 'ton' => true, 'ta' => true, 'tes' => true, 'notre' => true,
        'nos' => true, 'votre' => true, 'vos' => true, 'leur' => true, 'leurs' => true, 'ne' => true,
        'pas' => true, 'plus' => true, 'y' => true, 'aussi' => true, 'comment' => true,
        'pourquoi' => true, 'quand' => true, 'combien' => true, 'si' => true, 'peut' => true,
        'doit' => true, 'fautil' => true, 'peuton' => true, 'estce' => true, 'tout' => true,
        'tous' => true, 'toute' => true, 'toutes' => true, 'meme' => true, 'autre' => true,
        'autres' => true, 'chez' => true, 'vers' => true, 'entre' => true, 'point' => true,
        'question' => true, 'sujet' => true,
    ];

    /**
     * Recherche les questions les plus similaires dans toute la base.
     *
     * @return array{
     *   ai_available: bool,
     *   requested_mode: 'ai'|'lexical',
     *   used_mode: 'ai'|'lexical',
     *   fallback_reason: string|null,
     *   matches: array<int, array<string, mixed>>
     * }
     */
    public static function findSimilar(
        PDO $db,
        string $queryTitle,
        ?string $queryDetails = null,
        string $requestedMode = 'ai',
        ?int $excludeId = null,
        int $limit = 5
    ): array {
        $aiAvailable = Config::isGeminiAvailable();
        $normalizedMode = ($requestedMode === 'lexical') ? 'lexical' : 'ai';
        $cleanTitle = trim($queryTitle);
        $cleanDetails = trim((string)($queryDetails ?? ''));

        if (mb_strlen($cleanTitle, 'UTF-8') < 3) {
            return [
                'ai_available' => $aiAvailable,
                'requested_mode' => $normalizedMode,
                'used_mode' => ($normalizedMode === 'ai' && $aiAvailable) ? 'ai' : 'lexical',
                'fallback_reason' => null,
                'matches' => [],
            ];
        }

        $rows = self::fetchCandidateQuestions($db, $excludeId);
        if (empty($rows)) {
            return [
                'ai_available' => $aiAvailable,
                'requested_mode' => $normalizedMode,
                'used_mode' => ($normalizedMode === 'ai' && $aiAvailable) ? 'ai' : 'lexical',
                'fallback_reason' => null,
                'matches' => [],
            ];
        }

        $fallbackReason = null;

        if ($normalizedMode === 'ai') {
            if (!$aiAvailable) {
                $fallbackReason = 'Clé API Gemini non configurée sur le serveur.';
            } else {
                $aiMatches = self::searchWithGemini($db, $rows, $cleanTitle, $cleanDetails, $limit);
                if ($aiMatches !== null) {
                    return [
                        'ai_available' => true,
                        'requested_mode' => 'ai',
                        'used_mode' => 'ai',
                        'fallback_reason' => null,
                        'matches' => $aiMatches,
                    ];
                }
                $fallbackReason = 'Service IA Gemini momentanément indisponible — bascule sur la recherche lexicale.';
            }
        }

        $lexicalMatches = self::searchLexical($rows, $cleanTitle, $cleanDetails, $limit);

        return [
            'ai_available' => $aiAvailable,
            'requested_mode' => $normalizedMode,
            'used_mode' => 'lexical',
            'fallback_reason' => $fallbackReason,
            'matches' => $lexicalMatches,
        ];
    }

    /**
     * Calcule et enregistre silencieusement l'embedding d'une question créée ou modifiée.
     */
    public static function indexQuestionEmbedding(
        PDO $db,
        int $questionId,
        string $title,
        ?string $details = null
    ): void {
        if ($questionId <= 0 || !Config::isGeminiAvailable()) {
            return;
        }

        try {
            $text = GeminiEmbeddingService::buildQuestionText($title, $details);
            $vector = GeminiEmbeddingService::embedOne($text, 4);
            if ($vector === null) {
                return;
            }
            $blob = GeminiEmbeddingService::packVector($vector);
            $modelTag = Config::embeddingModelTag();
            $stmt = $db->prepare('UPDATE questions SET embedding = ?, embedding_model = ? WHERE id = ?');
            $stmt->bindValue(1, $blob, PDO::PARAM_LOB);
            $stmt->bindValue(2, $modelTag, PDO::PARAM_STR);
            $stmt->bindValue(3, $questionId, PDO::PARAM_INT);
            $stmt->execute();
        } catch (\Throwable $e) {
            error_log('QuestionSimilarityService::indexQuestionEmbedding error: ' . $e->getMessage());
        }
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private static function fetchCandidateQuestions(PDO $db, ?int $excludeId): array
    {
        $sql = "
            SELECT q.id, q.sprint_id, q.user_id, q.title, q.details, q.final_answer, q.created_at,
                   q.embedding, q.embedding_model,
                   s.number AS sprint_number, s.name AS sprint_name, s.status AS sprint_status,
                   COALESCE(u.name, 'Ancien associé') AS user_name
            FROM questions q
            JOIN sprints s ON s.id = q.sprint_id
            LEFT JOIN users u ON u.id = q.user_id
        ";

        $params = [];
        if ($excludeId !== null && $excludeId > 0) {
            $sql .= ' WHERE q.id != ?';
            $params[] = $excludeId;
        }

        $sql .= ' ORDER BY s.number DESC, q.id DESC';

        $stmt = $db->prepare($sql);
        $stmt->execute($params);
        return $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];
    }

    /**
     * @param array<int, array<string, mixed>> $rows
     * @return array<int, array<string, mixed>>|null
     */
    private static function searchWithGemini(
        PDO $db,
        array &$rows,
        string $queryTitle,
        string $queryDetails,
        int $limit
    ): ?array {
        $expectedTag = Config::embeddingModelTag();

        if (!self::backfillMissingEmbeddings($db, $rows, $expectedTag)) {
            return null;
        }

        $queryText = GeminiEmbeddingService::buildQuestionText($queryTitle, $queryDetails);
        $queryVec = GeminiEmbeddingService::embedOne($queryText, 6);
        if ($queryVec === null) {
            return null;
        }

        $scored = [];
        foreach ($rows as $row) {
            if (($row['embedding_model'] ?? '') !== $expectedTag || empty($row['embedding'])) {
                continue;
            }
            $candVec = GeminiEmbeddingService::unpackVector((string)$row['embedding']);
            if (empty($candVec)) {
                continue;
            }

            $cosine = GeminiEmbeddingService::cosineSimilarity($queryVec, $candVec);
            if ($cosine < self::AI_MIN_COSINE) {
                continue;
            }

            $percent = (int)round(max(0.0, min(1.0, $cosine)) * 100);
            $scored[] = self::formatMatchRow($row, $percent);
        }

        usort($scored, static function (array $a, array $b): int {
            return ($b['score'] <=> $a['score'])
                ?: ($b['sprint_number'] <=> $a['sprint_number'])
                ?: ($b['id'] <=> $a['id']);
        });

        return array_slice($scored, 0, $limit);
    }

    /**
     * Génère et stocke en base les embeddings manquants des questions existantes (par lots).
     *
     * @param array<int, array<string, mixed>> $rows
     */
    private static function backfillMissingEmbeddings(PDO $db, array &$rows, string $expectedTag): bool
    {
        $missingIndices = [];
        foreach ($rows as $idx => $row) {
            $blob = $row['embedding'] ?? null;
            $tag = (string)($row['embedding_model'] ?? '');
            if ($blob === null || $blob === '' || $tag !== $expectedTag) {
                $missingIndices[] = $idx;
                if (count($missingIndices) >= self::BACKFILL_MAX_PER_REQUEST) {
                    break;
                }
            }
        }

        if (empty($missingIndices)) {
            return true;
        }

        foreach (array_chunk($missingIndices, self::BACKFILL_BATCH_SIZE) as $chunkIndices) {
            $texts = [];
            foreach ($chunkIndices as $idx) {
                $texts[] = GeminiEmbeddingService::buildQuestionText(
                    (string)$rows[$idx]['title'],
                    $rows[$idx]['details'] !== null ? (string)$rows[$idx]['details'] : null
                );
            }

            $vectors = GeminiEmbeddingService::embedBatch($texts, 10);
            if ($vectors === null) {
                return false;
            }

            try {
                $db->beginTransaction();
                $stmtUpd = $db->prepare('UPDATE questions SET embedding = ?, embedding_model = ? WHERE id = ?');
                foreach ($chunkIndices as $pos => $rowIdx) {
                    $vec = $vectors[$pos] ?? null;
                    if (!is_array($vec) || empty($vec)) {
                        continue;
                    }
                    $blob = GeminiEmbeddingService::packVector($vec);
                    $stmtUpd->bindValue(1, $blob, PDO::PARAM_LOB);
                    $stmtUpd->bindValue(2, $expectedTag, PDO::PARAM_STR);
                    $stmtUpd->bindValue(3, (int)$rows[$rowIdx]['id'], PDO::PARAM_INT);
                    $stmtUpd->execute();

                    $rows[$rowIdx]['embedding'] = $blob;
                    $rows[$rowIdx]['embedding_model'] = $expectedTag;
                }
                $db->commit();
            } catch (\Throwable $e) {
                if ($db->inTransaction()) {
                    $db->rollBack();
                }
                error_log('QuestionSimilarityService backfill DB error: ' . $e->getMessage());
                return false;
            }
        }

        return true;
    }

    /**
     * Recherche lexicale française tolérante aux accents et fautes de frappe (sans API externe).
     *
     * @param array<int, array<string, mixed>> $rows
     * @return array<int, array<string, mixed>>
     */
    private static function searchLexical(
        array $rows,
        string $queryTitle,
        string $queryDetails,
        int $limit
    ): array {
        $queryNormTitle = self::normalizeText($queryTitle);
        $queryNormFull = self::normalizeText($queryTitle . ' ' . $queryDetails);
        $queryTokens = self::tokenize($queryNormFull);

        if (empty($queryTokens)) {
            $queryTokens = self::tokenize($queryNormFull, false);
        }
        if (empty($queryTokens)) {
            return [];
        }

        $scored = [];
        foreach ($rows as $row) {
            $candTitleNorm = self::normalizeText((string)$row['title']);
            $candDetailsNorm = self::normalizeText((string)($row['details'] ?? ''));

            $titleTokens = self::tokenize($candTitleNorm);
            if (empty($titleTokens)) {
                $titleTokens = self::tokenize($candTitleNorm, false);
            }
            $detailsTokens = $candDetailsNorm !== '' ? self::tokenize($candDetailsNorm) : [];

            $score = self::computeLexicalScore(
                $queryNormTitle,
                $queryTokens,
                $candTitleNorm,
                $titleTokens,
                $detailsTokens
            );

            if ($score >= self::LEXICAL_MIN_SCORE) {
                $scored[] = self::formatMatchRow($row, $score);
            }
        }

        usort($scored, static function (array $a, array $b): int {
            return ($b['score'] <=> $a['score'])
                ?: ($b['sprint_number'] <=> $a['sprint_number'])
                ?: ($b['id'] <=> $a['id']);
        });

        return array_slice($scored, 0, $limit);
    }

    /**
     * @param string[] $queryTokens
     * @param string[] $titleTokens
     * @param string[] $detailsTokens
     */
    private static function computeLexicalScore(
        string $queryNormTitle,
        array $queryTokens,
        string $candTitleNorm,
        array $titleTokens,
        array $detailsTokens
    ): int {
        if ($queryNormTitle !== '' && $queryNormTitle === $candTitleNorm) {
            return 100;
        }

        $candAll = array_values(array_unique(array_merge($titleTokens, $detailsTokens)));
        if (empty($candAll)) {
            return 0;
        }

        $matchedQueryScore = 0.0;
        $matchedTitleWeight = 0.0;

        foreach ($queryTokens as $qt) {
            $bestTitle = 0.0;
            foreach ($titleTokens as $tt) {
                $sim = self::tokenMatchWeight($qt, $tt);
                if ($sim > $bestTitle) {
                    $bestTitle = $sim;
                    if ($bestTitle >= 1.0) {
                        break;
                    }
                }
            }

            $bestDetails = 0.0;
            if ($bestTitle < 1.0 && !empty($detailsTokens)) {
                foreach ($detailsTokens as $dt) {
                    $sim = self::tokenMatchWeight($qt, $dt) * 0.65;
                    if ($sim > $bestDetails) {
                        $bestDetails = $sim;
                    }
                }
            }

            $bestOverall = max($bestTitle, $bestDetails);
            $matchedQueryScore += $bestOverall;
            $matchedTitleWeight += $bestTitle;
        }

        $qCount = count($queryTokens);
        $tCount = max(1, count($titleTokens));

        $queryCoverage = $matchedQueryScore / $qCount;
        $diceTitle = (2.0 * $matchedTitleWeight) / ($qCount + $tCount);

        $strPercent = 0.0;
        if ($queryNormTitle !== '' && $candTitleNorm !== '') {
            similar_text($queryNormTitle, $candTitleNorm, $strPercent);
        }
        $strRatio = $strPercent / 100.0;

        $combined = (0.55 * $queryCoverage) + (0.30 * $diceTitle) + (0.15 * $strRatio);

        // Bonus si la saisie entière est contenue dans le titre existant (ou inversement)
        if (
            mb_strlen($queryNormTitle, 'UTF-8') >= 5 &&
            (str_contains($candTitleNorm, $queryNormTitle) || str_contains($queryNormTitle, $candTitleNorm))
        ) {
            $combined = max($combined, 0.78);
        }

        return (int)round(max(0.0, min(1.0, $combined)) * 100);
    }

    private static function tokenMatchWeight(string $a, string $b): float
    {
        if ($a === $b) {
            return 1.0;
        }

        $lenA = strlen($a);
        $lenB = strlen($b);
        $minLen = min($lenA, $lenB);
        $maxLen = max($lenA, $lenB);

        if ($minLen >= 4 && (str_starts_with($a, $b) || str_starts_with($b, $a))) {
            return 0.85;
        }

        if ($minLen >= 4 && abs($lenA - $lenB) <= 2) {
            $dist = levenshtein($a, $b);
            $maxAllowed = $maxLen >= 7 ? 2 : 1;
            if ($dist <= $maxAllowed) {
                return $dist === 1 ? 0.85 : 0.72;
            }
        }

        return 0.0;
    }

    private static function normalizeText(string $text): string
    {
        $lower = mb_strtolower(trim($text), 'UTF-8');
        if ($lower === '') {
            return '';
        }

        $trans = [
            'à' => 'a', 'â' => 'a', 'ä' => 'a', 'á' => 'a', 'ã' => 'a', 'å' => 'a',
            'ç' => 'c',
            'è' => 'e', 'é' => 'e', 'ê' => 'e', 'ë' => 'e',
            'ì' => 'i', 'í' => 'i', 'î' => 'i', 'ï' => 'i',
            'ñ' => 'n',
            'ò' => 'o', 'ó' => 'o', 'ô' => 'o', 'ö' => 'o', 'õ' => 'o',
            'ù' => 'u', 'ú' => 'u', 'û' => 'u', 'ü' => 'u',
            'ý' => 'y', 'ÿ' => 'y',
            'œ' => 'oe', 'æ' => 'ae',
            '’' => ' ', '\'' => ' ', '`' => ' ', '-' => ' ', '_' => ' ', '/' => ' ',
        ];
        $ascii = strtr($lower, $trans);
        $cleaned = preg_replace('/[^a-z0-9\s]+/', ' ', $ascii) ?? '';
        return trim(preg_replace('/\s+/', ' ', $cleaned) ?? '');
    }

    /**
     * @return string[]
     */
    private static function tokenize(string $normalized, bool $dropStopWords = true): array
    {
        if ($normalized === '') {
            return [];
        }

        $parts = explode(' ', $normalized);
        $tokens = [];
        foreach ($parts as $p) {
            if ($p === '') {
                continue;
            }
            if ($dropStopWords && (isset(self::STOP_WORDS[$p]) || strlen($p) < 2)) {
                continue;
            }
            $tokens[] = $p;
        }

        return array_values(array_unique($tokens));
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private static function formatMatchRow(array $row, int $score): array
    {
        return [
            'id' => (int)$row['id'],
            'sprint_id' => (int)$row['sprint_id'],
            'sprint_number' => (int)$row['sprint_number'],
            'sprint_name' => (string)$row['sprint_name'],
            'sprint_status' => (string)$row['sprint_status'],
            'user_id' => $row['user_id'] !== null ? (int)$row['user_id'] : null,
            'user_name' => (string)$row['user_name'],
            'title' => (string)$row['title'],
            'details' => $row['details'] !== null ? (string)$row['details'] : null,
            'final_answer' => $row['final_answer'] !== null && trim((string)$row['final_answer']) !== ''
                ? (string)$row['final_answer']
                : null,
            'created_at' => (string)$row['created_at'],
            'score' => $score,
        ];
    }
}
