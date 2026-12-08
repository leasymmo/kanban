<?php

namespace App\Controllers;

use App\Database;
use App\Response;
use App\Auth;
use App\Request;
use App\SubtaskStateHelper;
use App\Pagination\CursorPaginator;
use App\Pagination\PageRequest;
use App\Pagination\PaginatedResult;
use App\Pagination\PaginationException;
use App\Pagination\QueryFilter;
use App\Pagination\Specs\TaskQuerySpec;
use PDO;

class TaskController {
    /**
     * Résout un sprint par ID ou sélectionne le sprint actif / le plus récent.
     */
    private static function resolveSprintRow(PDO $db, ?int $sprintId): ?array {
        if ($sprintId !== null && $sprintId > 0) {
            $stmt = $db->prepare("SELECT * FROM sprints WHERE id = ? LIMIT 1");
            $stmt->execute([$sprintId]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);
            if (!$row) {
                Response::error('Sprint introuvable', 404);
            }
            return $row;
        }

        $row = $db->query("SELECT * FROM sprints ORDER BY (status = 'active') DESC, number DESC LIMIT 1")->fetch(PDO::FETCH_ASSOC);
        return $row ?: null;
    }

    /**
     * Moteur partagé de requête paginée de tâches (liste plate ou regroupée par colonne Kanban / logement / associé).
     *
     * @param array<string, mixed> $params
     * @param array<string, mixed> $currentUser
     * @return array<string, mixed>
     */
    public static function executePaginated(
        PDO $db,
        ?array $sprint,
        array $currentUser,
        array $params,
        int $defaultLimit = 30
    ): array {
        $isAdmin = (($currentUser['role'] ?? '') === 'admin');
        if (!$sprint) {
            $sortSpec = TaskQuerySpec::buildSortSpec($db, 'active');
            $pageRequest = PageRequest::fromArray($params, $sortSpec, $defaultLimit);
            $empty = (new PaginatedResult([], $pageRequest->getLimit(), false, false, null, null, 0))->toArray();
            return array_merge([
                'sprint_id' => 0,
                'is_read_only' => false,
                'facets' => [
                    'status_counts' => ['todo' => 0, 'in_progress' => 0, 'blocked' => 0, 'done' => 0, 'pending' => 0],
                    'property_counts' => [],
                    'assignee_counts' => ['all' => 0, 'unassigned' => 0, 'by_user' => []],
                    'sprint_progress' => ['done' => 0, 'total' => 0],
                    'total_matching' => 0,
                ],
            ], $empty);
        }

        $sprintId = (int)$sprint['id'];
        $sprintNumber = (int)($sprint['number'] ?? 0);
        $sprintStatus = (string)($sprint['status'] ?? 'active');
        $isReadOnly = ($sprintStatus === 'closed' && !$isAdmin);

        $groupBy = isset($params['group_by']) && is_string($params['group_by'])
            ? strtolower(trim($params['group_by']))
            : '';
        if ($groupBy === 'none') {
            $groupBy = '';
        }
        if ($groupBy !== '' && !in_array($groupBy, ['status', 'property', 'assignee'], true)) {
            throw new PaginationException("Paramètre « group_by » invalide : {$groupBy}.");
        }

        $sortSpec = TaskQuerySpec::buildSortSpec($db, $sprintStatus);
        $pageRequest = PageRequest::fromArray($params, $sortSpec, $defaultLimit);
        $paginator = new CursorPaginator();
        $hasCursor = $pageRequest->getCursor() !== null;
        $includeFacetsParam = QueryFilter::parseOptionalBool($params, 'include_facets');
        $shouldIncludeFacets = ($groupBy !== '') || ($includeFacetsParam === 1) || ($includeFacetsParam === null && !$hasCursor);

        if ($groupBy === '') {
            $filter = TaskQuerySpec::buildFilter($db, $params, $currentUser, $sprintId, $sprintNumber);
            $query = TaskQuerySpec::buildQuery(
                $db,
                $filter,
                $pageRequest->getSortField()->getKey(),
                $sprintNumber,
                $sprintStatus
            );
            $result = $paginator->paginate(
                $db,
                $query,
                $pageRequest,
                static fn(array $rows): array => TaskQuerySpec::hydrateTaskRows(
                    $db,
                    $rows,
                    $sprintId,
                    $sprintNumber,
                    $sprintStatus,
                    $currentUser
                )
            );

            $payload = array_merge([
                'sprint_id' => $sprintId,
                'is_read_only' => $isReadOnly,
                'sort' => [
                    'by' => $pageRequest->getSortField()->getKey(),
                    'direction' => $pageRequest->getSortDirection(),
                ],
            ], $result->toArray());

            if ($shouldIncludeFacets) {
                $payload['facets'] = TaskQuerySpec::computeFacets($db, $params, $currentUser, $sprintId, $sprintNumber);
            }

            return $payload;
        }

        // Mode regroupé : pagination indépendante par colonne + hydratation batch unique des sous-tâches
        $facets = TaskQuerySpec::computeFacets($db, $params, $currentUser, $sprintId, $sprintNumber);
        $sortByKey = $pageRequest->getSortField()->getKey();
        $includeEmpty = QueryFilter::parseOptionalBool($params, 'include_empty') ?? 1;

        $groupDefs = self::resolveGroupDefinitions($db, $params, $groupBy, $sprintStatus, $facets, $includeEmpty === 1);
        $rawPages = [];
        $allRawRows = [];
        $groupRowOffsets = [];

        foreach ($groupDefs as $def) {
            $gKey = $def['key'];
            $expectedTotal = $def['total'];
            if ($expectedTotal <= 0) {
                $rawPages[$gKey] = [
                    'key' => $gKey,
                    'label' => $def['label'],
                    'extra' => $def['extra'],
                    'rows' => [],
                    'pagination' => [
                        'limit' => $pageRequest->getLimit(),
                        'has_more' => false,
                        'has_previous' => false,
                        'next_cursor' => null,
                        'previous_cursor' => null,
                        'total' => 0,
                    ],
                ];
                continue;
            }

            $groupParams = $params;
            if ($groupBy === 'status') {
                $groupParams['status'] = [$gKey];
                unset($groupParams['statuses'], $groupParams['exclude_status'], $groupParams['exclude_statuses']);
            } elseif ($groupBy === 'property') {
                $groupParams['property_id'] = [$gKey];
                unset($groupParams['property_ids'], $groupParams['exclude_property_id'], $groupParams['exclude_property_ids']);
            } elseif ($groupBy === 'assignee') {
                $groupParams['assignee_id'] = [$gKey === '0' ? 'unassigned' : $gKey];
                unset($groupParams['assignee_ids'], $groupParams['assigned_to'], $groupParams['assignee']);
            }

            $filter = TaskQuerySpec::buildFilter($db, $groupParams, $currentUser, $sprintId, $sprintNumber);
            $query = TaskQuerySpec::buildQuery($db, $filter, $sortByKey, $sprintNumber, $sprintStatus);
            $res = $paginator->paginate($db, $query, $pageRequest);

            $rows = $res->getData();
            $startOffset = count($allRawRows);
            $count = count($rows);
            foreach ($rows as $row) {
                $allRawRows[] = $row;
            }

            $meta = $res->getPaginationMeta();
            $meta['total'] = $expectedTotal;

            $rawPages[$gKey] = [
                'key' => $gKey,
                'label' => $def['label'],
                'extra' => $def['extra'],
                'rows' => null,
                'pagination' => $meta,
            ];
            $groupRowOffsets[$gKey] = [$startOffset, $count];
        }

        $hydratedAll = !empty($allRawRows)
            ? TaskQuerySpec::hydrateTaskRows($db, $allRawRows, $sprintId, $sprintNumber, $sprintStatus, $currentUser)
            : [];

        $groups = [];
        foreach ($rawPages as $gKey => $pageData) {
            if ($pageData['rows'] === null && isset($groupRowOffsets[$gKey])) {
                [$offset, $len] = $groupRowOffsets[$gKey];
                $data = array_slice($hydratedAll, $offset, $len);
            } else {
                $data = [];
            }

            $groups[$gKey] = array_merge([
                'key' => $pageData['key'],
                'label' => $pageData['label'],
                'data' => $data,
                'pagination' => $pageData['pagination'],
            ], $pageData['extra']);
        }

        return [
            'sprint_id' => $sprintId,
            'is_read_only' => $isReadOnly,
            'group_by' => $groupBy,
            'sort' => [
                'by' => $sortByKey,
                'direction' => $pageRequest->getSortDirection(),
            ],
            'groups' => $groups,
            'facets' => $facets,
        ];
    }

    /**
     * Détermine la liste des groupes à paginer selon group_by (status, property, assignee).
     *
     * @param array<string, mixed> $params
     * @param array<string, mixed> $facets
     * @return array<int, array{key: string, label: string, total: int, extra: array<string, mixed>}>
     */
    private static function resolveGroupDefinitions(
        PDO $db,
        array $params,
        string $groupBy,
        string $sprintStatus,
        array $facets,
        bool $includeEmpty
    ): array {
        $defs = [];

        if ($groupBy === 'status') {
            $labels = [
                'todo' => 'À faire',
                'in_progress' => 'En cours',
                'blocked' => 'Bloqué',
                'done' => 'Terminé',
                'pending' => 'En attente',
            ];
            $requested = QueryFilter::parseStringList($params, ['status', 'statuses'], TaskQuerySpec::VALID_STATUSES);
            $excluded = QueryFilter::parseStringList($params, ['exclude_status', 'exclude_statuses'], TaskQuerySpec::VALID_STATUSES);
            $candidates = $requested ?? TaskQuerySpec::BOARD_STATUSES;
            if ($excluded !== null) {
                $candidates = array_values(array_diff($candidates, $excluded));
            }
            foreach ($candidates as $st) {
                $cnt = (int)($facets['status_counts'][$st] ?? 0);
                if (!$includeEmpty && $cnt === 0) {
                    continue;
                }
                $defs[] = [
                    'key' => $st,
                    'label' => $labels[$st] ?? $st,
                    'total' => $cnt,
                    'extra' => [],
                ];
            }
            return $defs;
        }

        if ($groupBy === 'property') {
            $requestedProps = TaskQuerySpec::parsePropertyParam($params);
            $excludedProps = TaskQuerySpec::parsePropertyParam($params, ['exclude_property_id', 'exclude_property_ids']);
            $propCounts = $facets['property_counts'] ?? [];

            $isAllowedProp = static function (int $pid) use ($requestedProps, $excludedProps): bool {
                if ($requestedProps !== null) {
                    if ($pid === 0 && !$requestedProps['include_null']) {
                        return false;
                    }
                    if ($pid > 0 && !in_array($pid, $requestedProps['ids'], true)) {
                        return false;
                    }
                }
                if ($excludedProps !== null) {
                    if ($pid === 0 && $excludedProps['include_null']) {
                        return false;
                    }
                    if ($pid > 0 && in_array($pid, $excludedProps['ids'], true)) {
                        return false;
                    }
                }
                return true;
            };

            if ($isAllowedProp(0)) {
                $stats = $propCounts['0'] ?? ['total' => 0, 'done' => 0];
                if ($includeEmpty || $stats['total'] > 0) {
                    $defs[] = [
                        'key' => '0',
                        'label' => 'Sans logement',
                        'total' => (int)$stats['total'],
                        'extra' => ['done_count' => (int)$stats['done'], 'is_active' => 1],
                    ];
                }
            }

            $props = $db->query("
                SELECT id, name, color, code, position, is_active
                FROM properties
                WHERE deleted_at IS NULL
                ORDER BY is_active DESC, position ASC, name ASC, id ASC
            ")->fetchAll(PDO::FETCH_ASSOC);

            foreach ($props as $prop) {
                $pid = (int)$prop['id'];
                if (!$isAllowedProp($pid)) {
                    continue;
                }
                $stats = $propCounts[(string)$pid] ?? ['total' => 0, 'done' => 0];
                $isActive = (int)$prop['is_active'] === 1;
                // Sur un sprint actif, masquer les logements désactivés sans tâche ; sur sprint clos, garder ceux ayant des tâches
                if (!$isActive && $stats['total'] === 0) {
                    continue;
                }
                if (!$isActive && $sprintStatus === 'active' && $stats['total'] === 0) {
                    continue;
                }
                if (!$includeEmpty && $stats['total'] === 0) {
                    continue;
                }
                $defs[] = [
                    'key' => (string)$pid,
                    'label' => (string)$prop['name'],
                    'total' => (int)$stats['total'],
                    'extra' => [
                        'done_count' => (int)$stats['done'],
                        'color' => $prop['color'],
                        'code' => $prop['code'],
                        'is_active' => (int)$prop['is_active'],
                    ],
                ];
            }

            return $defs;
        }

        // groupBy === 'assignee'
        $byUser = $facets['assignee_counts']['by_user'] ?? [];
        $users = $db->query("SELECT id, name FROM users ORDER BY name ASC, id ASC")->fetchAll(PDO::FETCH_ASSOC);
        foreach ($users as $u) {
            $uid = (string)((int)$u['id']);
            $cnt = (int)($byUser[$uid] ?? 0);
            if (!$includeEmpty && $cnt === 0) {
                continue;
            }
            $defs[] = [
                'key' => $uid,
                'label' => (string)$u['name'],
                'total' => $cnt,
                'extra' => [],
            ];
        }

        return $defs;
    }

    /**
     * GET /api/tasks
     * Endpoint unifié paginé par curseur (liste plate ou regroupée par colonne) avec filtres SQL et tri asc/desc.
     */
    public function list(): void {
        $currentUser = Auth::requireAuth();
        $db = Database::getConnection();

        try {
            $sprintIdParam = null;
            if (isset($_GET['sprint_id']) && $_GET['sprint_id'] !== '') {
                if (!ctype_digit((string)$_GET['sprint_id']) || (int)$_GET['sprint_id'] <= 0) {
                    Response::error('Identifiant de sprint invalide.', 400);
                }
                $sprintIdParam = (int)$_GET['sprint_id'];
            }

            $sprint = self::resolveSprintRow($db, $sprintIdParam);
            $defaultLimit = isset($_GET['group_by']) && $_GET['group_by'] !== '' ? 20 : 30;
            $payload = self::executePaginated($db, $sprint, $currentUser, $_GET, $defaultLimit);
            Response::json(array_merge(['success' => true], $payload));
        } catch (PaginationException $e) {
            Response::error($e->getMessage(), $e->getStatusCode());
        }
    }
    /**
     * Récupère une tâche avec ses informations contextuelles pour un sprint donné
     * (ou le sprint actif / le plus récent associé à cette tâche).
     */
    private function resolveTaskInSprint(PDO $db, int $taskId, ?int $sprintId = null): ?array {
        if ($sprintId && $sprintId > 0) {
            $stmt = $db->prepare("
                SELECT t.id, t.title, t.description, t.created_by,
                       t.property_id, t.priority, t.due_date,
                       st.id as sprint_task_id, st.sprint_id, st.status, st.assigned_to, st.position,
                       st.is_unplanned, st.is_starred, st.is_new, st.deleted_at, st.deleted_by,
                       s.status as sprint_status, s.number as sprint_number
                FROM tasks t
                JOIN sprint_tasks st ON st.task_id = t.id
                JOIN sprints s ON s.id = st.sprint_id
                WHERE t.id = ? AND st.sprint_id = ?
                LIMIT 1
            ");
            $stmt->execute([$taskId, $sprintId]);
        } else {
            $stmt = $db->prepare("
                SELECT t.id, t.title, t.description, t.created_by,
                       t.property_id, t.priority, t.due_date,
                       st.id as sprint_task_id, st.sprint_id, st.status, st.assigned_to, st.position,
                       st.is_unplanned, st.is_starred, st.is_new, st.deleted_at, st.deleted_by,
                       s.status as sprint_status, s.number as sprint_number
                FROM tasks t
                JOIN sprint_tasks st ON st.task_id = t.id
                JOIN sprints s ON s.id = st.sprint_id
                WHERE t.id = ?
                ORDER BY (s.status = 'active') DESC, s.number DESC, st.id DESC
                LIMIT 1
            ");
            $stmt->execute([$taskId]);
        }

        $row = $stmt->fetch();
        if (!$row) {
            return null;
        }

        $stmtSta = $db->prepare("SELECT user_id FROM sprint_task_assignees WHERE sprint_task_id = ? ORDER BY user_id ASC");
        $stmtSta->execute([(int)$row['sprint_task_id']]);
        $assigneeIds = array_values(array_map('intval', $stmtSta->fetchAll(PDO::FETCH_COLUMN)));

        $primaryAssigned = $row['assigned_to'] !== null ? (int)$row['assigned_to'] : null;
        if ($primaryAssigned !== null) {
            if (in_array($primaryAssigned, $assigneeIds, true)) {
                $assigneeIds = array_values(array_merge(
                    [$primaryAssigned],
                    array_filter($assigneeIds, static fn(int $uid): bool => $uid !== $primaryAssigned)
                ));
            } elseif (empty($assigneeIds)) {
                $assigneeIds = [$primaryAssigned];
            }
        }
        $row['assignee_ids'] = $assigneeIds;

        return $row;
    }

    /**
     * Vérifie que l'utilisateur courant a le droit d'agir sur cette tâche dans ce sprint.
     */
    private function assertCanModifyTask(array $currentUser, array $task, string $actionLabel = 'modifier'): void {
        if ($currentUser['role'] === 'admin') {
            return;
        }

        if ($task['sprint_status'] === 'closed') {
            Response::error('Sprint clôturé : modification interdite en lecture seule', 403);
        }

        $assigneeIds = isset($task['assignee_ids']) && is_array($task['assignee_ids'])
            ? array_map('intval', $task['assignee_ids'])
            : ($task['assigned_to'] !== null ? [(int)$task['assigned_to']] : []);

        $currentUserId = (int)$currentUser['id'];
        $isAssignedToMe = in_array($currentUserId, $assigneeIds, true);
        $isCreatedByMeUnassigned = empty($assigneeIds) && (int)$task['created_by'] === $currentUserId;

        if (!$isAssignedToMe && !$isCreatedByMeUnassigned) {
            Response::error("Vous n'avez pas l'autorisation de {$actionLabel} cette tâche.", 403);
        }
    }

    /**
     * Vérifie que la tâche n'est pas en attente de suppression (soft delete).
     */
    private function assertTaskNotSoftDeleted(array $task, string $actionLabel = 'modifier'): void {
        if (!empty($task['deleted_at'])) {
            Response::error("Cette tâche est en attente de suppression. Annulez la suppression avant de la {$actionLabel}.", 400);
        }
    }

    /**
     * Valide le format d'une date d'échéance (YYYY-MM-DD)
     */
    private function validateDueDate(?string $dueDate): ?string {
        if ($dueDate === null || trim($dueDate) === '') {
            return null;
        }
        $clean = trim($dueDate);
        $dt = \DateTime::createFromFormat('Y-m-d', $clean);
        if (!$dt || $dt->format('Y-m-d') !== $clean) {
            Response::error("Format de date d'échéance invalide (YYYY-MM-DD attendu).", 400);
        }
        return $clean;
    }

    /**
     * Vérifie que tous les utilisateurs responsables fournis existent en base.
     *
     * @param int[] $userIds
     */
    private function assertUsersExist(PDO $db, array $userIds): void {
        $ids = array_values(array_unique(array_filter(array_map('intval', $userIds), static fn(int $v): bool => $v > 0)));
        if (empty($ids)) {
            return;
        }
        $inClause = implode(',', array_fill(0, count($ids), '?'));
        $stmt = $db->prepare("SELECT id FROM users WHERE id IN ($inClause)");
        $stmt->execute($ids);
        $found = $stmt->fetchAll(PDO::FETCH_COLUMN);
        if (count($found) !== count($ids)) {
            Response::error('Un ou plusieurs associés responsables sont introuvables.', 400);
        }
    }

    /**
     * Extrait une liste dédupliquée et ordonnée d'identifiants d'associés depuis assigned_to_ids (ou assigned_to).
     *
     * @param array<string, mixed> $body
     * @param int[]|null $defaultIds
     * @return int[]|null
     */
    private function parseAssigneeIdsFromBody(array $body, ?array $defaultIds = null): ?array {
        if (array_key_exists('assigned_to_ids', $body)) {
            if (!is_array($body['assigned_to_ids'])) {
                Response::error('Paramètre « assigned_to_ids » invalide (tableau attendu).', 400);
            }
            $ids = [];
            foreach ($body['assigned_to_ids'] as $rawId) {
                if ($rawId === null || $rawId === '') {
                    continue;
                }
                $uid = (int)$rawId;
                if ($uid <= 0) {
                    Response::error('Identifiant d\'associé responsable invalide.', 400);
                }
                if (!in_array($uid, $ids, true)) {
                    $ids[] = $uid;
                }
            }
            return $ids;
        }

        if (array_key_exists('assigned_to', $body)) {
            $raw = $body['assigned_to'];
            if ($raw === null || $raw === '' || (int)$raw === 0) {
                return [];
            }
            $uid = (int)$raw;
            if ($uid <= 0) {
                Response::error('Identifiant d\'associé responsable invalide.', 400);
            }
            return [$uid];
        }

        return $defaultIds;
    }

    /**
     * Applique la règle métier multi-associés pour un utilisateur non-admin (write) :
     * un utilisateur en droit « write » peut associer d'autres utilisateurs uniquement s'il y est lui-même associé.
     *
     * @param int[] $assigneeIds
     */
    private function authorizeAssigneeIds(array $currentUser, array $assigneeIds): void {
        if (($currentUser['role'] ?? '') === 'admin' || empty($assigneeIds)) {
            return;
        }
        $currentUserId = (int)$currentUser['id'];
        if (!in_array($currentUserId, $assigneeIds, true)) {
            $msg = count($assigneeIds) > 1
                ? "Un utilisateur en mode Écriture ne peut associer d'autres collaborateurs que s'il est lui-même associé à la tâche."
                : "Seul un administrateur peut attribuer une tâche à un autre utilisateur sans y être associé.";
            Response::error($msg, 403);
        }
    }

    /**
     * Remplace les associations N-N d'une ligne sprint_tasks dans sprint_task_assignees.
     *
     * @param int[] $assigneeIds
     */
    private function syncSprintTaskAssignees(PDO $db, int $sprintTaskId, array $assigneeIds): void {
        $db->prepare("DELETE FROM sprint_task_assignees WHERE sprint_task_id = ?")->execute([$sprintTaskId]);
        if (empty($assigneeIds)) {
            return;
        }
        $stmtInsert = $db->prepare("INSERT INTO sprint_task_assignees (sprint_task_id, user_id) VALUES (?, ?)");
        foreach ($assigneeIds as $uid) {
            $stmtInsert->execute([$sprintTaskId, (int)$uid]);
        }
    }

    /**
     * Vérifie que tous les logements non-null fournis sont valides et existent en base
     */
    private function assertPropertiesExist(PDO $db, array $propertyIds, bool $requireActive = false): void {
        $ids = [];
        foreach ($propertyIds as $rawId) {
            if ($rawId === null || $rawId === '') continue;
            $intId = (int)$rawId;
            if ($intId <= 0) {
                Response::error('Identifiant de logement invalide.', 400);
            }
            if (!in_array($intId, $ids, true)) {
                $ids[] = $intId;
            }
        }
        if (empty($ids)) {
            return;
        }
        $inClause = implode(',', array_fill(0, count($ids), '?'));
        $sql = "SELECT id FROM properties WHERE id IN ($inClause)" . ($requireActive ? " AND is_active = 1" : "");
        $stmt = $db->prepare($sql);
        $stmt->execute($ids);
        $found = $stmt->fetchAll(PDO::FETCH_COLUMN);
        if (count($found) !== count($ids)) {
            $msg = $requireActive
                ? 'Un ou plusieurs logements sélectionnés sont introuvables ou désactivés.'
                : 'Un ou plusieurs logements sélectionnés sont introuvables.';
            Response::error($msg, 400);
        }
    }

    /**
     * Aplatit une liste de sous-tâches potentiellement imbriquées (`children`) en liste ordonnée avec temp_id / parent_temp_id.
     */
    private function flattenIncomingSubtasks(array $subtasksList): array {
        $flat = [];
        $autoSeq = 0;

        $walk = function(array $items, ?int $parentId = null, ?string $parentTempId = null) use (&$walk, &$flat, &$autoSeq) {
            foreach ($items as $idx => $raw) {
                if (is_string($raw)) {
                    $title = trim($raw);
                    if ($title === '') continue;
                    $autoSeq++;
                    $flat[] = [
                        'id' => null,
                        'temp_id' => 'auto_' . $autoSeq,
                        'parent_id' => $parentId,
                        'parent_temp_id' => $parentTempId,
                        'title' => mb_substr($title, 0, 255),
                        'description' => null,
                        'is_done' => 0,
                        'position' => $idx + 1,
                    ];
                    continue;
                }
                if (!is_array($raw)) continue;

                $title = trim((string)($raw['title'] ?? ''));
                if ($title === '') continue;

                $rawDesc = isset($raw['description']) && !is_array($raw['description']) && !is_object($raw['description'])
                    ? trim((string)$raw['description'])
                    : '';
                $subDescription = $rawDesc !== '' ? mb_substr($rawDesc, 0, 5000) : null;

                $autoSeq++;
                $stId = !empty($raw['id']) ? (int)$raw['id'] : null;
                $tempId = !empty($raw['temp_id']) ? (string)$raw['temp_id'] : ('auto_' . $autoSeq);
                $stParentId = $parentId ?? (!empty($raw['parent_id']) ? (int)$raw['parent_id'] : null);
                $stParentTempId = $parentTempId ?? (!empty($raw['parent_temp_id']) ? (string)$raw['parent_temp_id'] : null);

                $flat[] = [
                    'id' => $stId,
                    'temp_id' => $tempId,
                    'parent_id' => $stParentId,
                    'parent_temp_id' => $stParentTempId,
                    'title' => mb_substr($title, 0, 255),
                    'description' => $subDescription,
                    'is_done' => !empty($raw['is_done']) ? 1 : 0,
                    'position' => isset($raw['position']) ? (int)$raw['position'] : ($idx + 1),
                ];

                if (!empty($raw['children']) && is_array($raw['children'])) {
                    $walk($raw['children'], $stId, $stId === null ? $tempId : null);
                }
            }
        };

        $walk($subtasksList);
        return $flat;
    }

    /**
     * Insère une liste de sous-tâches (format plat avec temp_id/parent_temp_id OU imbriqué avec children).
     * Limite la profondeur à 4 niveaux (0 à 3).
     */
    private function insertSubtasksForTask(PDO $db, int $taskId, array $subtasksList, ?int $createdSprintId = null): void {
        if (empty($subtasksList)) {
            return;
        }

        $tempIdMap = [];
        $depthMap = [];
        $stmtSub = $db->prepare("
            INSERT INTO subtasks (task_id, parent_id, title, description, is_done, position, created_sprint_id)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        ");

        $insertRecursive = function(array $items, ?int $forcedParentId = null, int $forcedDepth = 0) use (&$insertRecursive, &$tempIdMap, &$depthMap, $db, $stmtSub, $taskId, $createdSprintId) {
            $fallbackPos = 1;
            foreach ($items as $item) {
                $title = is_string($item) ? trim($item) : trim($item['title'] ?? '');
                if ($title === '') {
                    continue;
                }

                $rawDesc = is_array($item) && isset($item['description']) && !is_array($item['description']) && !is_object($item['description'])
                    ? trim((string)$item['description'])
                    : '';
                $subDesc = $rawDesc !== '' ? mb_substr($rawDesc, 0, 5000) : null;
                $isDone = is_array($item) && !empty($item['is_done']) ? 1 : 0;
                $pos = (is_array($item) && isset($item['position'])) ? (int)$item['position'] : $fallbackPos++;

                $parentId = $forcedParentId;
                $depth = $forcedDepth;

                if ($parentId === null && is_array($item)) {
                    if (!empty($item['parent_temp_id']) && isset($tempIdMap[$item['parent_temp_id']])) {
                        $parentId = $tempIdMap[$item['parent_temp_id']];
                        $depth = ($depthMap[$parentId] ?? 0) + 1;
                    }
                }

                if ($depth > 3) {
                    continue;
                }

                $stmtSub->execute([$taskId, $parentId, mb_substr($title, 0, 255), $subDesc, $isDone, $pos, $createdSprintId]);
                $newSubId = (int)$db->lastInsertId();
                $depthMap[$newSubId] = $depth;

                if (is_array($item) && !empty($item['temp_id'])) {
                    $tempIdMap[$item['temp_id']] = $newSubId;
                }

                if ($depth < 3 && is_array($item) && !empty($item['children']) && is_array($item['children'])) {
                    $insertRecursive($item['children'], $newSubId, $depth + 1);
                }
            }
        };

        $insertRecursive($subtasksList);
    }

    /**
     * POST /api/tasks
     * Création d'une ou plusieurs tâches (multi-logements supporté)
     */
    public function create(): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $title = Request::string($body, 'title');
        $sprintId = (int)($body['sprint_id'] ?? 0);

        if ($title === '' || $sprintId <= 0) {
            Response::error('Titre et sprint requis', 400);
        }
        if (mb_strlen($title) > 255) {
            Response::error('Le titre de la tâche ne doit pas dépasser 255 caractères.', 400);
        }

        // Vérification du sprint
        $stmtSprint = $db->prepare("SELECT id, number, status FROM sprints WHERE id = ? LIMIT 1");
        $stmtSprint->execute([$sprintId]);
        $sprint = $stmtSprint->fetch();
        if (!$sprint) {
            Response::error('Sprint introuvable', 404);
        }

        if ($sprint['status'] === 'closed' && $currentUser['role'] !== 'admin') {
            Response::error('Impossible de créer une tâche dans un sprint clôturé (lecture seule)', 403);
        }

        // Règle d'attribution multi-associés :
        // - Administrateur : peut attribuer à 0..N associés (0 uniquement pour une tâche en attente)
        // - Écriture : peut associer d'autres collaborateurs uniquement s'il est lui-même associé à la tâche
        $defaultAssigneeIds = ($currentUser['role'] === 'admin') ? [] : [(int)$currentUser['id']];
        $assigneeIds = $this->parseAssigneeIdsFromBody($body, $defaultAssigneeIds) ?? [];
        $this->authorizeAssigneeIds($currentUser, $assigneeIds);
        $assignedTo = $assigneeIds[0] ?? null;

        // Support multi-logements via property_ids (ou rétrocompatible property_id)
        $targetPropertyIds = [];
        if (isset($body['property_ids']) && is_array($body['property_ids'])) {
            foreach ($body['property_ids'] as $pid) {
                if ($pid === null || $pid === '') {
                    $val = null;
                } else {
                    $intPid = (int)$pid;
                    if ($intPid <= 0) {
                        Response::error('Identifiant de logement invalide.', 400);
                    }
                    $val = $intPid;
                }
                if (!in_array($val, $targetPropertyIds, true)) {
                    $targetPropertyIds[] = $val;
                }
            }
            if (empty($targetPropertyIds)) {
                $targetPropertyIds = [null];
            }
        } else {
            $rawPid = $body['property_id'] ?? null;
            if ($rawPid !== null && $rawPid !== '' && (int)$rawPid <= 0) {
                Response::error('Identifiant de logement invalide.', 400);
            }
            $targetPropertyIds = [($rawPid !== null && $rawPid !== '') ? (int)$rawPid : null];
        }

        $isMeetingPending = !empty($body['pending_for_next_sprint'])
            || (($body['created_from'] ?? '') === 'meeting_pending')
            || (($body['status'] ?? '') === 'pending');

        if ($isMeetingPending) {
            $status = 'pending';
        } else {
            if (empty($assigneeIds)) {
                Response::error("Une tâche active doit obligatoirement être attribuée à au moins un associé. Utilisez « Nouvelle tâche en séance » pour créer une tâche non attribuée.", 400);
            }
            $status = in_array($body['status'] ?? '', ['todo', 'in_progress', 'blocked', 'done']) ? $body['status'] : 'todo';
        }
        $priority = in_array($body['priority'] ?? '', ['low', 'medium', 'high']) ? $body['priority'] : 'medium';
        $description = trim($body['description'] ?? '');
        $dueDate = $this->validateDueDate($body['due_date'] ?? null);

        $this->assertUsersExist($db, $assigneeIds);
        $this->assertPropertiesExist($db, $targetPropertyIds, $sprint['status'] === 'active');

        // Déduction automatique de "réalisation complémentaire" selon l'onglet d'origine
        if (isset($body['created_from'])) {
            $isUnplanned = ($body['created_from'] === 'tasks') ? 1 : 0;
        } else {
            $isUnplanned = !empty($body['is_unplanned']) ? 1 : 0;
        }
        $isStarred = ($status === 'pending') ? 0 : (!empty($body['is_starred']) ? 1 : 0);
        $subtasksList = (!empty($body['subtasks']) && is_array($body['subtasks'])) ? $body['subtasks'] : [];

        $db->beginTransaction();
        try {
            $stmtPos = $db->prepare("SELECT COALESCE(MAX(position), 0) as max_pos FROM sprint_tasks WHERE sprint_id = ? FOR UPDATE");
            $stmtPos->execute([$sprintId]);
            $position = (int)($stmtPos->fetch()['max_pos'] ?? 0);

            $stmtTask = $db->prepare("
                INSERT INTO tasks (
                    title, description, created_by,
                    property_id, priority, due_date
                ) VALUES (?, ?, ?, ?, ?, ?)
            ");

            $stmtSprintTask = $db->prepare("
                INSERT INTO sprint_tasks (
                    sprint_id, task_id, status, assigned_to, position, is_unplanned, is_starred, is_new
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)
            ");

            $createdIds = [];
            foreach ($targetPropertyIds as $propId) {
                $position++;
                $stmtTask->execute([
                    $title,
                    $description,
                    $currentUser['id'],
                    $propId,
                    $priority,
                    $dueDate
                ]);
                $taskId = (int)$db->lastInsertId();

                $stmtSprintTask->execute([
                    $sprintId,
                    $taskId,
                    $status,
                    $assignedTo,
                    $position,
                    $isUnplanned,
                    $isStarred
                ]);
                $sprintTaskId = (int)$db->lastInsertId();
                $this->syncSprintTaskAssignees($db, $sprintTaskId, $assigneeIds);

                if (!empty($subtasksList)) {
                    $this->insertSubtasksForTask($db, $taskId, $subtasksList, $sprintId);
                }

                $createdIds[] = $taskId;
            }

            $db->commit();

            $createdTasks = TaskQuerySpec::hydrateTasksByIds(
                $db,
                $createdIds,
                $sprintId,
                (int)($sprint['number'] ?? 0),
                (string)$sprint['status'],
                $currentUser
            );

            $count = count($createdIds);
            Response::json([
                'success' => true,
                'task_id' => $createdIds[0],
                'task_ids' => $createdIds,
                'tasks' => $createdTasks,
                'created_count' => $count,
                'status' => $status,
                'message' => $isMeetingPending
                    ? ($count > 1 ? "{$count} tâches ajoutées en attente (pending) pour le prochain sprint" : 'Tâche ajoutée en attente (pending) pour le prochain sprint')
                    : ($count > 1 ? "{$count} tâches créées avec succès" : 'Tâche créée avec succès')
            ], 201);
        } catch (\Throwable $e) {
            $db->rollBack();
            error_log('Erreur TaskController::create : ' . $e->getMessage());
            Response::error('Erreur interne lors de la création de la tâche.', 500);
        }
    }

    /**
     * PUT/PATCH /api/tasks/{id}
     * Modification d'une tâche
     */
    public function update(int $id): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $sprintId = !empty($body['sprint_id']) ? (int)$body['sprint_id'] : null;

        $task = $this->resolveTaskInSprint($db, $id, $sprintId);
        if (!$task) {
            Response::error('Tâche introuvable', 404);
        }

        $this->assertCanModifyTask($currentUser, $task, 'modifier');
        $this->assertTaskNotSoftDeleted($task, 'modifier');

        $title = array_key_exists('title', $body) ? Request::string($body, 'title') : $task['title'];
        if ($title === '' || mb_strlen($title) > 255) {
            Response::error('Le titre de la tâche est requis (255 caractères max).', 400);
        }

        $description = array_key_exists('description', $body) ? Request::string($body, 'description') : $task['description'];
        $priority = in_array($body['priority'] ?? '', ['low', 'medium', 'high'], true) ? $body['priority'] : $task['priority'];

        if (array_key_exists('property_id', $body)) {
            $rawPid = $body['property_id'];
            if ($rawPid !== null && $rawPid !== '' && (int)$rawPid <= 0) {
                Response::error('Identifiant de logement invalide.', 400);
            }
            $propertyId = ($rawPid !== null && $rawPid !== '') ? (int)$rawPid : null;
        } else {
            $propertyId = $task['property_id'];
        }

        $dueDate = array_key_exists('due_date', $body)
            ? $this->validateDueDate($body['due_date'] !== null ? Request::string($body, 'due_date') : null)
            : $task['due_date'];
        $isStarred = array_key_exists('is_starred', $body)
            ? (!empty($body['is_starred']) ? 1 : 0)
            : (int)($task['is_starred'] ?? 0);

        // Règle d'attribution multi-associés :
        // - Administrateur : peut modifier librement la liste des associés
        // - Écriture : peut associer d'autres collaborateurs uniquement s'il reste lui-même associé (ou tout retirer sur tâche pending)
        $existingAssigneeIds = isset($task['assignee_ids']) && is_array($task['assignee_ids'])
            ? array_map('intval', $task['assignee_ids'])
            : ($task['assigned_to'] !== null ? [(int)$task['assigned_to']] : []);
        $assigneesProvided = array_key_exists('assigned_to_ids', $body) || array_key_exists('assigned_to', $body);
        $assigneeIds = $this->parseAssigneeIdsFromBody($body, $existingAssigneeIds) ?? $existingAssigneeIds;
        if ($assigneesProvided) {
            $this->authorizeAssigneeIds($currentUser, $assigneeIds);
        }
        $assignedTo = $assigneeIds[0] ?? null;

        // Règle de statut et d'attribution :
        // - Une tâche en attente ('pending') reste toujours au statut 'pending' jusqu'à la clôture du sprint.
        // - Une tâche active ne peut pas repasser au statut 'pending' via update().
        if ($task['status'] === 'pending') {
            $status = 'pending';
            $isStarred = 0;
        } else {
            if (($body['status'] ?? '') === 'pending') {
                Response::error("Une tâche active ne peut pas être repassée en attente (pending).", 400);
            }
            if (empty($assigneeIds) && $task['sprint_status'] === 'active') {
                Response::error("Une tâche active doit obligatoirement être attribuée à au moins un associé.", 400);
            }
            $requestedStatus = $body['status'] ?? '';
            $status = in_array($requestedStatus, ['todo', 'in_progress', 'blocked', 'done'], true)
                ? $requestedStatus
                : $task['status'];
        }

        $this->assertUsersExist($db, $assigneeIds);
        if ($propertyId !== null) {
            $mustBeActive = ($task['sprint_status'] === 'active' && (int)$propertyId !== (int)($task['property_id'] ?? 0));
            $this->assertPropertiesExist($db, [(int)$propertyId], $mustBeActive);
        }

        $db->beginTransaction();
        try {
            $stmtUpdate = $db->prepare("
                UPDATE tasks
                SET title = ?, description = ?,
                    property_id = ?, priority = ?, due_date = ?
                WHERE id = ?
            ");
            $stmtUpdate->execute([
                $title, $description,
                $propertyId, $priority, $dueDate, $id
            ]);

            $stmtUpdateSprintTask = $db->prepare("
                UPDATE sprint_tasks
                SET status = ?, assigned_to = ?, is_starred = ?
                WHERE id = ?
            ");
            $stmtUpdateSprintTask->execute([
                $status, $assignedTo, $isStarred, $task['sprint_task_id']
            ]);

            if ($assigneesProvided) {
                $this->syncSprintTaskAssignees($db, (int)$task['sprint_task_id'], $assigneeIds);
            }

            // Synchronisation des sous-tâches si transmises dans la mise à jour (plat ou imbriqué children)
            if (array_key_exists('subtasks', $body) && is_array($body['subtasks'])) {
                $effectiveSprintId = (int)$task['sprint_id'];
                $effectiveSprintNumber = (int)$task['sprint_number'];
                $isClosedSprint = ($task['sprint_status'] === 'closed');
                $subtaskCreatedSprintId = $effectiveSprintId;
                $sprintNumMap = SubtaskStateHelper::getSprintNumberMap($db);

                $stmtExisting = $db->prepare("SELECT id, created_sprint_id, deleted_sprint_id FROM subtasks WHERE task_id = ?");
                $stmtExisting->execute([$id]);
                $existingIds = [];
                foreach ($stmtExisting->fetchAll(PDO::FETCH_ASSOC) as $exSub) {
                    if (SubtaskStateHelper::isVisibleInSprint($exSub, $effectiveSprintNumber, $sprintNumMap)) {
                        $existingIds[] = (int)$exSub['id'];
                    }
                }

                $flatIncoming = $this->flattenIncomingSubtasks($body['subtasks']);
                $keptIds = [];
                $tempIdMap = [];
                $depthMap = [];
                $resolvedParentMap = []; // childId => parentId pour détecter les cycles

                $wouldCreateCycle = function(?int $childId, ?int $parentId) use (&$resolvedParentMap): bool {
                    if ($childId === null || $parentId === null) return false;
                    $cursor = $parentId;
                    $guard = 0;
                    while ($cursor !== null && $guard < 16) {
                        if ($cursor === $childId) return true;
                        $cursor = $resolvedParentMap[$cursor] ?? null;
                        $guard++;
                    }
                    return false;
                };

                // Passe topologique : traite d'abord les racines et les nœuds dont le parent est déjà résolu
                $pending = $flatIncoming;
                $stmtUpClosed = $db->prepare("UPDATE subtasks SET title = ?, description = ?, parent_id = ?, position = ? WHERE id = ? AND task_id = ?");
                $stmtUpActive = $db->prepare("UPDATE subtasks SET title = ?, description = ?, is_done = ?, parent_id = ?, position = ? WHERE id = ? AND task_id = ?");
                $stmtIns = $db->prepare("INSERT INTO subtasks (task_id, parent_id, title, description, is_done, position, created_sprint_id) VALUES (?, ?, ?, ?, ?, ?, ?)");

                while (!empty($pending)) {
                    $nextPending = [];
                    $progressed = false;

                    foreach ($pending as $st) {
                        $stId = $st['id'];
                        $stParent = $st['parent_id'];
                        $stParentTemp = $st['parent_temp_id'];

                        // Attendre que le parent temporaire ou existant soit déjà traité dans cette passe si présent dans le lot
                        if ($stParent === null && $stParentTemp !== null) {
                            if (isset($tempIdMap[$stParentTemp])) {
                                $stParent = $tempIdMap[$stParentTemp];
                            } else {
                                $parentStillPending = false;
                                foreach ($pending as $cand) {
                                    if ($cand['temp_id'] === $stParentTemp && $cand !== $st) {
                                        $parentStillPending = true;
                                        break;
                                    }
                                }
                                if ($parentStillPending) {
                                    $nextPending[] = $st;
                                    continue;
                                }
                            }
                        } elseif ($stParent !== null && !isset($depthMap[$stParent])) {
                            $parentStillPending = false;
                            foreach ($pending as $cand) {
                                if ($cand['id'] === $stParent && $cand !== $st) {
                                    $parentStillPending = true;
                                    break;
                                }
                            }
                            if ($parentStillPending) {
                                $nextPending[] = $st;
                                continue;
                            }
                        }

                        if ($stParent !== null) {
                            if (($stId !== null && $stParent === $stId)
                                || (!in_array($stParent, $existingIds, true) && !in_array($stParent, $keptIds, true))
                                || $wouldCreateCycle($stId, $stParent)
                            ) {
                                $stParent = null;
                            }
                        }

                        $depth = $stParent !== null ? (($depthMap[$stParent] ?? 0) + 1) : 0;
                        if ($depth > 3) {
                            $progressed = true;
                            continue;
                        }

                        $progressed = true;
                        if ($stId && in_array($stId, $existingIds, true)) {
                            if ($isClosedSprint) {
                                $stmtUpClosed->execute([$st['title'], $st['description'], $stParent, $st['position'], $stId, $id]);
                                SubtaskStateHelper::setClosedSprintSubtaskDelta($db, $stId, $effectiveSprintId, $effectiveSprintNumber, $st['is_done']);
                            } else {
                                $stmtUpActive->execute([$st['title'], $st['description'], $st['is_done'], $stParent, $st['position'], $stId, $id]);
                            }
                            $keptIds[] = $stId;
                            $depthMap[$stId] = $depth;
                            $resolvedParentMap[$stId] = $stParent;
                            $tempIdMap[$st['temp_id']] = $stId;
                        } else {
                            $liveDone = $isClosedSprint ? 0 : $st['is_done'];
                            $stmtIns->execute([$id, $stParent, $st['title'], $st['description'], $liveDone, $st['position'], $subtaskCreatedSprintId]);
                            $newId = (int)$db->lastInsertId();
                            if ($isClosedSprint && $st['is_done'] === 1) {
                                SubtaskStateHelper::setClosedSprintSubtaskDelta($db, $newId, $effectiveSprintId, $effectiveSprintNumber, 1);
                            }
                            $keptIds[] = $newId;
                            $depthMap[$newId] = $depth;
                            $resolvedParentMap[$newId] = $stParent;
                            $tempIdMap[$st['temp_id']] = $newId;
                        }
                    }

                    if (!$progressed) {
                        // Briser un éventuel cycle ou parent introuvable en rattachant à la racine
                        foreach ($nextPending as &$orphan) {
                            $orphan['parent_id'] = null;
                            $orphan['parent_temp_id'] = null;
                        }
                        unset($orphan);
                    }
                    $pending = $nextPending;
                }

                $toDelete = array_diff($existingIds, $keptIds);
                foreach ($toDelete as $delId) {
                    SubtaskStateHelper::deleteSubtreeInSprint($db, $id, (int)$delId, $effectiveSprintId);
                }
            }

            $db->commit();

            $hydrated = TaskQuerySpec::hydrateTasksByIds(
                $db,
                [$id],
                (int)$task['sprint_id'],
                (int)($task['sprint_number'] ?? 0),
                (string)$task['sprint_status'],
                $currentUser
            );

            Response::json([
                'success' => true,
                'message' => 'Tâche mise à jour',
                'data' => $hydrated[0] ?? null,
                'task' => $hydrated[0] ?? null
            ]);
        } catch (\Throwable $e) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            error_log('Erreur TaskController::update : ' . $e->getMessage());
            Response::error('Erreur interne lors de la mise à jour de la tâche.', 500);
        }
    }

    /**
     * PATCH /api/tasks/reorder
     * Réordonne les tâches dans un sprint (et met à jour le statut ou le logement si déplacée par glisser-déposer)
     */
    public function reorder(): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $sprintId = !empty($body['sprint_id']) ? (int)$body['sprint_id'] : null;
        $taskId = !empty($body['task_id']) ? (int)$body['task_id'] : 0;

        if ($taskId <= 0) {
            Response::error('Identifiant de tâche requis', 400);
        }

        $task = $this->resolveTaskInSprint($db, $taskId, $sprintId);
        if (!$task) {
            Response::error('Tâche introuvable dans ce sprint', 404);
        }

        $this->assertCanModifyTask($currentUser, $task, 'déplacer');
        $this->assertTaskNotSoftDeleted($task, 'déplacer');

        // Valider statut et logement AVANT d'ouvrir la transaction
        $hasStatusChange = array_key_exists('status', $body) && $body['status'] !== null;
        $targetStatus = null;
        if ($hasStatusChange) {
            if ($task['status'] === 'pending') {
                Response::error("Une tâche en attente (pending) ne peut pas changer de statut avant la clôture du sprint.", 400);
            }
            $targetStatus = Request::string($body, 'status');
            if (!in_array($targetStatus, ['todo', 'in_progress', 'blocked', 'done'], true)) {
                Response::error('Statut invalide', 400);
            }
        }

        $hasPropertyChange = array_key_exists('property_id', $body);
        $newPropertyId = null;
        if ($hasPropertyChange) {
            $rawPid = $body['property_id'];
            if ($rawPid !== null && $rawPid !== '' && (int)$rawPid <= 0) {
                Response::error('Identifiant de logement invalide.', 400);
            }
            $newPropertyId = ($rawPid !== null && $rawPid !== '') ? (int)$rawPid : null;
            if ($newPropertyId !== null) {
                $mustBeActive = ($task['sprint_status'] === 'active' && (int)$newPropertyId !== (int)($task['property_id'] ?? 0));
                $this->assertPropertiesExist($db, [$newPropertyId], $mustBeActive);
            }
        }

        $effectiveSprintId = (int)$task['sprint_id'];

        $db->beginTransaction();
        try {
            if ($hasStatusChange && $targetStatus !== null) {
                $stmtStatus = $db->prepare("UPDATE sprint_tasks SET status = ? WHERE id = ?");
                $stmtStatus->execute([$targetStatus, $task['sprint_task_id']]);
            }

            if ($hasPropertyChange) {
                $stmtProp = $db->prepare("UPDATE tasks SET property_id = ? WHERE id = ?");
                $stmtProp->execute([$newPropertyId, $taskId]);
            }

            // Mise à jour de l'ordre des tâches compatible avec les colonnes paginées (évite de déplacer les tâches non chargées)
            if (!empty($body['ordered_task_ids']) && is_array($body['ordered_task_ids'])) {
                $stmtAll = $db->prepare("
                    SELECT task_id, position
                    FROM sprint_tasks
                    WHERE sprint_id = ?
                    ORDER BY position ASC, task_id ASC
                ");
                $stmtAll->execute([$effectiveSprintId]);
                $rows = $stmtAll->fetchAll();

                $allSprintTaskIds = [];
                $currentPosByTaskId = [];
                foreach ($rows as $row) {
                    $tid = (int)$row['task_id'];
                    $allSprintTaskIds[] = $tid;
                    $currentPosByTaskId[$tid] = (int)$row['position'];
                }

                $orderedSubset = [];
                foreach ($body['ordered_task_ids'] as $rawId) {
                    $tid = (int)$rawId;
                    if ($tid > 0 && isset($currentPosByTaskId[$tid]) && !in_array($tid, $orderedSubset, true)) {
                        $orderedSubset[] = $tid;
                    }
                }

                if (!empty($orderedSubset)) {
                    $statusChanged = ($hasStatusChange && $targetStatus !== null && $targetStatus !== $task['status']);
                    $propertyChanged = ($hasPropertyChange && $newPropertyId !== ($task['property_id'] !== null ? (int)$task['property_id'] : null));
                    $movedAcrossContainer = $statusChanged || $propertyChanged;
                    $dropIdx = array_search($taskId, $orderedSubset, true);

                    if ($movedAcrossContainer && $dropIdx !== false) {
                        // Retirer l'ancien slot de la colonne source pour le réinsérer près des voisins visibles de la colonne cible
                        $withoutMoved = array_values(array_filter(
                            $allSprintTaskIds,
                            static fn(int $tid): bool => $tid !== $taskId
                        ));
                        $nextSibling = $orderedSubset[$dropIdx + 1] ?? null;
                        $prevSibling = $dropIdx > 0 ? ($orderedSubset[$dropIdx - 1] ?? null) : null;

                        $insertAt = null;
                        if ($nextSibling !== null) {
                            $posNext = array_search($nextSibling, $withoutMoved, true);
                            if ($posNext !== false) {
                                $insertAt = $posNext;
                            }
                        }
                        if ($insertAt === null && $prevSibling !== null) {
                            $posPrev = array_search($prevSibling, $withoutMoved, true);
                            if ($posPrev !== false) {
                                $insertAt = $posPrev + 1;
                            }
                        }
                        if ($insertAt === null) {
                            $withoutMoved[] = $taskId;
                        } else {
                            array_splice($withoutMoved, $insertAt, 0, [$taskId]);
                        }
                        $allSprintTaskIds = $withoutMoved;
                    } else {
                        $subsetSet = array_flip($orderedSubset);
                        $slots = [];
                        foreach ($allSprintTaskIds as $idx => $tid) {
                            if (isset($subsetSet[$tid])) {
                                $slots[] = $idx;
                            }
                        }

                        foreach ($slots as $slotPos => $arrayIdx) {
                            if (isset($orderedSubset[$slotPos])) {
                                $allSprintTaskIds[$arrayIdx] = $orderedSubset[$slotPos];
                            }
                        }
                    }

                    $stmtUpPos = $db->prepare("UPDATE sprint_tasks SET position = ? WHERE sprint_id = ? AND task_id = ?");
                    foreach ($allSprintTaskIds as $posIdx => $tid) {
                        $newPos = $posIdx + 1;
                        if (($currentPosByTaskId[$tid] ?? -1) !== $newPos) {
                            $stmtUpPos->execute([$newPos, $effectiveSprintId, $tid]);
                        }
                    }
                }
            }

            $db->commit();
            Response::success(null, 'Ordre mis à jour');
        } catch (\Throwable $e) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            error_log('Erreur TaskController::reorder : ' . $e->getMessage());
            Response::error('Erreur interne lors du réordonnancement.', 500);
        }
    }

    /**
     * PATCH /api/tasks/{id}/status
     * Changement rapide de statut (glisser-déposer ou clic)
     */
    public function updateStatus(int $id): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $sprintId = !empty($body['sprint_id']) ? (int)$body['sprint_id'] : null;

        $task = $this->resolveTaskInSprint($db, $id, $sprintId);
        if (!$task) {
            Response::error('Tâche introuvable', 404);
        }

        $this->assertCanModifyTask($currentUser, $task, 'changer le statut de');
        $this->assertTaskNotSoftDeleted($task, 'changer le statut');

        if ($task['status'] === 'pending') {
            Response::error("Une tâche en attente (pending) ne peut pas changer de statut avant la clôture du sprint.", 400);
        }

        $newStatus = Request::string($body, 'status');
        if (!in_array($newStatus, ['todo', 'in_progress', 'blocked', 'done'], true)) {
            Response::error('Statut invalide', 400);
        }

        $stmtUpdate = $db->prepare("UPDATE sprint_tasks SET status = ? WHERE id = ?");
        $stmtUpdate->execute([$newStatus, $task['sprint_task_id']]);

        Response::success(['status' => $newStatus], 'Statut mis à jour');
    }

    /**
     * PATCH /api/tasks/{id}/star
     * Active / désactive l'étoile de mise en avant (spécifique au sprint courant)
     */
    public function toggleStar(int $id): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $sprintId = !empty($body['sprint_id']) ? (int)$body['sprint_id'] : null;

        $task = $this->resolveTaskInSprint($db, $id, $sprintId);
        if (!$task) {
            Response::error('Tâche introuvable', 404);
        }

        $this->assertCanModifyTask($currentUser, $task, 'mettre en avant');
        $this->assertTaskNotSoftDeleted($task, 'mettre en avant');

        if ($task['status'] === 'pending') {
            Response::error("Une tâche en attente (pending) ne peut pas être mise en avant.", 400);
        }

        $newStarred = empty($task['is_starred']) ? 1 : 0;
        $stmtUpdate = $db->prepare("UPDATE sprint_tasks SET is_starred = ? WHERE id = ?");
        $stmtUpdate->execute([$newStarred, $task['sprint_task_id']]);

        Response::json([
            'success' => true,
            'task_id' => $id,
            'is_starred' => (bool)$newStarred,
            'message' => $newStarred ? 'Tâche mise en avant' : 'Mise en avant retirée'
        ]);
    }

    /**
     * DELETE /api/tasks/{id}
     * Soft delete pour les tâches planifiées actives (hors tâche complémentaire et hors tâche en attente) ;
     * hard delete immédiat pour les tâches complémentaires, les tâches en attente ou sur sprint clôturé.
     */
    public function delete(int $id): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $sprintId = !empty($_GET['sprint_id']) ? (int)$_GET['sprint_id'] : (!empty($body['sprint_id']) ? (int)$body['sprint_id'] : null);

        $task = $this->resolveTaskInSprint($db, $id, $sprintId);
        if (!$task) {
            Response::error('Tâche introuvable', 404);
        }

        $this->assertCanModifyTask($currentUser, $task, 'supprimer');

        if (!empty($task['deleted_at'])) {
            Response::error('Cette tâche est déjà dans « Tâches à supprimer » pour validation en réunion.', 400);
        }

        $isSoftDelete = ($task['sprint_status'] === 'active')
            && ($task['status'] !== 'pending')
            && ((int)($task['is_unplanned'] ?? 0) === 0);

        if ($isSoftDelete) {
            $stmtSoft = $db->prepare("
                UPDATE sprint_tasks
                SET deleted_at = ?, deleted_by = ?
                WHERE id = ?
            ");
            $stmtSoft->execute([
                date('Y-m-d H:i:s'),
                (int)$currentUser['id'],
                $task['sprint_task_id']
            ]);

            $hydrated = TaskQuerySpec::hydrateTasksByIds(
                $db,
                [$id],
                (int)$task['sprint_id'],
                (int)($task['sprint_number'] ?? 0),
                (string)$task['sprint_status'],
                $currentUser
            );

            Response::json([
                'success' => true,
                'soft_deleted' => true,
                'task' => $hydrated[0] ?? null,
                'message' => 'Tâche placée dans « Tâches à supprimer » pour validation en réunion.'
            ]);
            return;
        }

        $db->beginTransaction();
        try {
            $stmtDelLink = $db->prepare("DELETE FROM sprint_tasks WHERE id = ?");
            $stmtDelLink->execute([$task['sprint_task_id']]);

            // Si la tâche n'appartient plus à aucun sprint, on la supprime complètement
            $stmtRemaining = $db->prepare("SELECT COUNT(*) FROM sprint_tasks WHERE task_id = ?");
            $stmtRemaining->execute([$id]);
            if ((int)$stmtRemaining->fetchColumn() === 0) {
                $stmtDel = $db->prepare("DELETE FROM tasks WHERE id = ?");
                $stmtDel->execute([$id]);
            }

            $db->commit();
            Response::json([
                'success' => true,
                'soft_deleted' => false,
                'message' => 'Tâche supprimée'
            ]);
        } catch (\Throwable $e) {
            $db->rollBack();
            error_log('Erreur TaskController::delete : ' . $e->getMessage());
            Response::error('Erreur interne lors de la suppression de la tâche.', 500);
        }
    }

    /**
     * POST /api/tasks/{id}/restore
     * Annule le soft delete : la tâche retourne dans le sprint de l'associé auquel elle était attribuée.
     */
    public function restore(int $id): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $sprintId = !empty($body['sprint_id']) ? (int)$body['sprint_id'] : null;

        $task = $this->resolveTaskInSprint($db, $id, $sprintId);
        if (!$task) {
            Response::error('Tâche introuvable', 404);
        }

        $this->assertCanModifyTask($currentUser, $task, 'annuler la suppression de');

        if (empty($task['deleted_at'])) {
            Response::error("Cette tâche n'est pas en attente de suppression.", 400);
        }

        $assigneeIds = $task['assignee_ids'] ?? ($task['assigned_to'] !== null ? [(int)$task['assigned_to']] : []);
        if (empty($assigneeIds) && $task['status'] !== 'pending') {
            Response::error("Le responsable d'origine n'existe plus. Veuillez réattribuer cette tâche.", 400);
        }

        $primaryAssignedTo = $task['assigned_to'] !== null
            ? (int)$task['assigned_to']
            : (!empty($assigneeIds) ? (int)$assigneeIds[0] : null);

        $stmtRestore = $db->prepare("
            UPDATE sprint_tasks
            SET deleted_at = NULL, deleted_by = NULL, assigned_to = ?
            WHERE id = ?
        ");
        $stmtRestore->execute([$primaryAssignedTo, $task['sprint_task_id']]);

        $hydrated = TaskQuerySpec::hydrateTasksByIds(
            $db,
            [$id],
            (int)$task['sprint_id'],
            (int)($task['sprint_number'] ?? 0),
            (string)$task['sprint_status'],
            $currentUser
        );

        Response::json([
            'success' => true,
            'task' => $hydrated[0] ?? null,
            'data' => $hydrated[0] ?? null,
            'message' => 'Suppression annulée : tâche restaurée dans le sprint.'
        ]);
    }

    /**
     * POST /api/tasks/{id}/requeue
     * Sort une tâche du soft delete et la passe en « tâche en attente » (pending) pour l'associé sélectionné
     * ou en non-attribuée (« Tâches à attribuer »).
     */
    public function requeueDeleted(int $id): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $sprintId = !empty($body['sprint_id']) ? (int)$body['sprint_id'] : null;

        $task = $this->resolveTaskInSprint($db, $id, $sprintId);
        if (!$task) {
            Response::error('Tâche introuvable', 404);
        }

        $this->assertCanModifyTask($currentUser, $task, 'réattribuer');

        if (empty($task['deleted_at'])) {
            Response::error("Cette tâche n'est pas en attente de suppression.", 400);
        }

        if ($task['sprint_status'] === 'closed') {
            Response::error('Impossible de réattribuer une tâche sur un sprint clôturé.', 403);
        }

        $assigneeIds = $this->parseAssigneeIdsFromBody($body, []) ?? [];
        $this->authorizeAssigneeIds($currentUser, $assigneeIds);
        $this->assertUsersExist($db, $assigneeIds);
        $assignedTo = $assigneeIds[0] ?? null;

        $db->beginTransaction();
        try {
            $stmtRequeue = $db->prepare("
                UPDATE sprint_tasks
                SET deleted_at = NULL,
                    deleted_by = NULL,
                    status = 'pending',
                    assigned_to = ?,
                    is_starred = 0,
                    is_new = 0
                WHERE id = ?
            ");
            $stmtRequeue->execute([$assignedTo, $task['sprint_task_id']]);
            $this->syncSprintTaskAssignees($db, (int)$task['sprint_task_id'], $assigneeIds);
            $db->commit();
        } catch (\Throwable $e) {
            if ($db->inTransaction()) {
                $db->rollBack();
            }
            throw $e;
        }

        $hydrated = TaskQuerySpec::hydrateTasksByIds(
            $db,
            [$id],
            (int)$task['sprint_id'],
            (int)($task['sprint_number'] ?? 0),
            (string)$task['sprint_status'],
            $currentUser
        );

        Response::json([
            'success' => true,
            'task' => $hydrated[0] ?? null,
            'data' => $hydrated[0] ?? null,
            'message' => $assignedTo !== null
                ? 'Tâche réattribuée en attente pour le prochain sprint.'
                : 'Tâche déplacée dans « Tâches à attribuer ».'
        ]);
    }

    /**
     * POST /api/tasks/{id}/subtasks
     * Ajout d'une sous-tâche
     */
    public function addSubtask(int $id): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $sprintId = !empty($body['sprint_id']) ? (int)$body['sprint_id'] : null;

        $task = $this->resolveTaskInSprint($db, $id, $sprintId);
        if (!$task) {
            Response::error('Tâche introuvable', 404);
        }

        $this->assertCanModifyTask($currentUser, $task, "ajouter des sous-tâches à");
        $this->assertTaskNotSoftDeleted($task, 'modifier');

        $title = Request::string($body, 'title');
        if ($title === '' || mb_strlen($title) > 255) {
            Response::error('Titre de la sous-tâche requis (255 caractères max).', 400);
        }
        $rawDesc = Request::string($body, 'description');
        $description = $rawDesc !== '' ? mb_substr($rawDesc, 0, 5000) : null;

        $parentId = !empty($body['parent_id']) ? (int)$body['parent_id'] : null;
        if ($parentId) {
            $stmtTaskSubs = $db->prepare("SELECT id, parent_id, created_sprint_id, deleted_sprint_id FROM subtasks WHERE task_id = ?");
            $stmtTaskSubs->execute([$id]);
            $byId = [];
            foreach ($stmtTaskSubs->fetchAll(PDO::FETCH_ASSOC) as $row) {
                $byId[(int)$row['id']] = $row;
            }

            $sprintNumMap = SubtaskStateHelper::getSprintNumberMap($db);
            $targetSprintNum = (int)$task['sprint_number'];

            if (!isset($byId[$parentId]) || !SubtaskStateHelper::isVisibleInSprint($byId[$parentId], $targetSprintNum, $sprintNumMap)) {
                Response::error('Sous-tâche parente introuvable pour cette tâche', 400);
            }

            // Vérifier la profondeur maximale (4 niveaux : 0..3) en mémoire sans requêtes N+1
            $depth = 0;
            $cursor = $byId[$parentId]['parent_id'] ? (int)$byId[$parentId]['parent_id'] : null;
            $visited = [$parentId => true];
            while ($cursor !== null && isset($byId[$cursor]) && !isset($visited[$cursor]) && $depth < 4) {
                $visited[$cursor] = true;
                $depth++;
                $cursor = $byId[$cursor]['parent_id'] ? (int)$byId[$cursor]['parent_id'] : null;
            }
            if ($depth >= 3) {
                Response::error('Profondeur maximale de 4 niveaux atteinte pour les sous-tâches.', 400);
            }
        }

        $stmtPos = $db->prepare("SELECT MAX(position) as max_pos FROM subtasks WHERE task_id = ? AND deleted_sprint_id IS NULL AND " . ($parentId ? "parent_id = ?" : "parent_id IS NULL"));
        if ($parentId) {
            $stmtPos->execute([$id, $parentId]);
        } else {
            $stmtPos->execute([$id]);
        }
        $maxPos = (int)($stmtPos->fetch()['max_pos'] ?? 0);

        $subCreatedSprintId = (int)$task['sprint_id'];
        $stmtInsert = $db->prepare("INSERT INTO subtasks (task_id, parent_id, title, description, is_done, position, created_sprint_id) VALUES (?, ?, ?, ?, 0, ?, ?)");
        $stmtInsert->execute([$id, $parentId, $title, $description, $maxPos + 1, $subCreatedSprintId]);
        $newSubtaskId = (int)$db->lastInsertId();

        $resolvedSubtasksMap = SubtaskStateHelper::fetchResolvedSubtasksForTasks(
            $db,
            [$id],
            $subCreatedSprintId,
            isset($task['sprint_number']) ? (int)$task['sprint_number'] : null,
            $task['sprint_status'] ?? null
        );

        Response::json([
            'success' => true,
            'subtask_id' => $newSubtaskId,
            'subtask' => [
                'id' => $newSubtaskId,
                'task_id' => $id,
                'parent_id' => $parentId,
                'title' => $title,
                'description' => $description,
                'is_done' => 0,
                'position' => $maxPos + 1,
                'created_sprint_id' => $subCreatedSprintId,
                'children' => []
            ],
            'subtasks' => $resolvedSubtasksMap[$id] ?? [],
            'message' => 'Sous-tâche ajoutée'
        ]);
    }

    /**
     * PATCH /api/subtasks/{id}/toggle
     * Coche / décoche une sous-tâche
     */
    public function toggleSubtask(int $subtaskId): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $sprintId = !empty($body['sprint_id']) ? (int)$body['sprint_id'] : null;

        $stmt = $db->prepare("SELECT * FROM subtasks WHERE id = ?");
        $stmt->execute([$subtaskId]);
        $subtask = $stmt->fetch();

        if (!$subtask) {
            Response::error('Sous-tâche introuvable', 404);
        }

        $task = $this->resolveTaskInSprint($db, (int)$subtask['task_id'], $sprintId);
        if (!$task) {
            Response::error('Tâche associée introuvable', 404);
        }

        $this->assertCanModifyTask($currentUser, $task, 'cocher les sous-tâches de');
        $this->assertTaskNotSoftDeleted($task, 'modifier');

        $sprintNumMap = SubtaskStateHelper::getSprintNumberMap($db);
        if (!SubtaskStateHelper::isVisibleInSprint($subtask, (int)$task['sprint_number'], $sprintNumMap)) {
            Response::error('Sous-tâche introuvable dans ce sprint', 404);
        }

        if ($task['sprint_status'] === 'closed') {
            // Action admin sur un sprint archivé : basculer uniquement le delta de ce sprint
            $resolvedMap = SubtaskStateHelper::fetchResolvedStatesBySubtaskIds(
                $db,
                [$subtaskId],
                (int)$task['sprint_number'],
                false
            );
            $currentDone = $resolvedMap[$subtaskId] ?? 0;
            $newDone = $currentDone ? 0 : 1;
            SubtaskStateHelper::setClosedSprintSubtaskDelta(
                $db,
                $subtaskId,
                (int)$task['sprint_id'],
                (int)$task['sprint_number'],
                $newDone
            );
        } else {
            // Sprint actif : écriture directe sur subtasks.is_done, aucun delta écrit avant clôture
            $newDone = $subtask['is_done'] ? 0 : 1;
            $stmtUpdate = $db->prepare("UPDATE subtasks SET is_done = ? WHERE id = ?");
            $stmtUpdate->execute([$newDone, $subtaskId]);
        }

        Response::json([
            'success' => true,
            'is_done' => $newDone
        ]);
    }

    /**
     * DELETE /api/subtasks/{id}
     */
    public function deleteSubtask(int $subtaskId): void {
        $currentUser = Auth::requireWrite();
        $db = Database::getConnection();

        $body = Request::jsonBody();
        $sprintId = !empty($_GET['sprint_id'])
            ? (int)$_GET['sprint_id']
            : (!empty($body['sprint_id']) ? (int)$body['sprint_id'] : null);

        $stmt = $db->prepare("SELECT * FROM subtasks WHERE id = ?");
        $stmt->execute([$subtaskId]);
        $subtask = $stmt->fetch();

        if (!$subtask) {
            Response::error('Sous-tâche introuvable', 404);
        }

        $task = $this->resolveTaskInSprint($db, (int)$subtask['task_id'], $sprintId);
        if (!$task) {
            Response::error('Tâche associée introuvable', 404);
        }

        $this->assertCanModifyTask($currentUser, $task, 'supprimer les sous-tâches de');
        $this->assertTaskNotSoftDeleted($task, 'modifier');

        $sprintNumMap = SubtaskStateHelper::getSprintNumberMap($db);
        if (!SubtaskStateHelper::isVisibleInSprint($subtask, (int)$task['sprint_number'], $sprintNumMap)) {
            Response::error('Sous-tâche introuvable dans ce sprint', 404);
        }

        SubtaskStateHelper::deleteSubtreeInSprint(
            $db,
            (int)$subtask['task_id'],
            $subtaskId,
            (int)$task['sprint_id']
        );

        Response::success(null, 'Sous-tâche supprimée');
    }
}
