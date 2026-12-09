<?php

declare(strict_types=1);

namespace App\Pagination\Specs;

use App\Pagination\PaginatableQuery;
use App\Pagination\PaginationException;
use App\Pagination\QueryFilter;
use App\Pagination\SortField;
use App\Pagination\SortSpec;
use App\Pagination\SortTerm;
use App\SubtaskStateHelper;
use PDO;

/**
 * Spécification centralisée des filtres, tris, groupes, compteurs et hydratation des tâches.
 */
final class TaskQuerySpec
{
    public const VALID_STATUSES = ['pending', 'todo', 'in_progress', 'blocked', 'done'];
    public const BOARD_STATUSES = ['todo', 'in_progress', 'blocked', 'done'];
    public const VALID_PRIORITIES = ['low', 'medium', 'high'];
    public const VALID_DUE_STATES = ['all', 'overdue', 'with_date', 'without_date'];
    public const VALID_MARKERS = ['none', 'starred', 'unplanned'];

    public static function buildSortSpec(PDO $db, string $sprintStatus = 'active'): SortSpec
    {
        $isSqlite = ((string)$db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite');
        $titleExpr = $isSqlite ? 't.title COLLATE NOCASE' : 't.title';
        $propNameExpr = $isSqlite ? "COALESCE(p.name, '') COLLATE NOCASE" : "COALESCE(p.name, '')";
        $assigneeNameExpr = $isSqlite ? "COALESCE(ua.name, '') COLLATE NOCASE" : "COALESCE(ua.name, '')";
        $castIntType = $isSqlite ? 'INTEGER' : 'SIGNED';
        $subPctExpr = "CAST(ROUND(CASE WHEN COALESCE(sub_agg.sub_total, 0) > 0 THEN (sub_agg.sub_done * 100.0) / sub_agg.sub_total ELSE 0 END) AS {$castIntType})";

        $fields = [
            new SortField('position', [
                new SortTerm('st.position', '__sort_pos', SortTerm::TYPE_INT, true),
                new SortTerm('t.id', '__sort_id', SortTerm::TYPE_INT, true),
            ], 'asc'),

            new SortField('priority', [
                new SortTerm("CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END", '__sort_prio', SortTerm::TYPE_INT, true),
                new SortTerm('st.position', '__sort_pos', SortTerm::TYPE_INT, false, 'ASC'),
                new SortTerm('t.id', '__sort_id', SortTerm::TYPE_INT, false, 'ASC'),
            ], 'asc'),

            new SortField('status', [
                new SortTerm("CASE st.status WHEN 'blocked' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'todo' THEN 2 WHEN 'done' THEN 3 ELSE 4 END", '__sort_status', SortTerm::TYPE_INT, true),
                new SortTerm('st.position', '__sort_pos', SortTerm::TYPE_INT, false, 'ASC'),
                new SortTerm('t.id', '__sort_id', SortTerm::TYPE_INT, false, 'ASC'),
            ], 'asc'),

            new SortField('due_date', [
                new SortTerm('CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END', '__sort_due_null', SortTerm::TYPE_INT, false, 'ASC', true),
                new SortTerm("COALESCE(t.due_date, '9999-12-31')", '__sort_due_val', SortTerm::TYPE_STRING, true),
                new SortTerm('st.position', '__sort_pos', SortTerm::TYPE_INT, false, 'ASC'),
                new SortTerm('t.id', '__sort_id', SortTerm::TYPE_INT, false, 'ASC'),
            ], 'asc'),

            new SortField('created_at', [
                new SortTerm("COALESCE(t.created_at, '1970-01-01 00:00:00')", '__sort_created', SortTerm::TYPE_STRING, true),
                new SortTerm('t.id', '__sort_id', SortTerm::TYPE_INT, true),
            ], 'desc'),

            new SortField('updated_at', [
                new SortTerm("COALESCE(t.updated_at, '1970-01-01 00:00:00')", '__sort_updated', SortTerm::TYPE_STRING, true),
                new SortTerm('t.id', '__sort_id', SortTerm::TYPE_INT, true),
            ], 'desc'),

            new SortField('alpha', [
                new SortTerm($titleExpr, '__sort_title', SortTerm::TYPE_STRING, true),
                new SortTerm('t.id', '__sort_id', SortTerm::TYPE_INT, true),
            ], 'asc'),

            new SortField('property', [
                new SortTerm('CASE WHEN p.id IS NULL THEN 1 ELSE 0 END', '__sort_prop_null', SortTerm::TYPE_INT, false, 'ASC', true),
                new SortTerm($propNameExpr, '__sort_prop_name', SortTerm::TYPE_STRING, true),
                new SortTerm('st.position', '__sort_pos', SortTerm::TYPE_INT, false, 'ASC'),
                new SortTerm('t.id', '__sort_id', SortTerm::TYPE_INT, false, 'ASC'),
            ], 'asc'),

            new SortField('assignee', [
                new SortTerm('CASE WHEN ua.id IS NULL THEN 1 ELSE 0 END', '__sort_ass_null', SortTerm::TYPE_INT, false, 'ASC', true),
                new SortTerm($assigneeNameExpr, '__sort_ass_name', SortTerm::TYPE_STRING, true),
                new SortTerm('st.position', '__sort_pos', SortTerm::TYPE_INT, false, 'ASC'),
                new SortTerm('t.id', '__sort_id', SortTerm::TYPE_INT, false, 'ASC'),
            ], 'asc'),

            new SortField('subtasks', [
                new SortTerm('CASE WHEN COALESCE(sub_agg.sub_total, 0) = 0 THEN 1 ELSE 0 END', '__sort_sub_null', SortTerm::TYPE_INT, false, 'ASC', true),
                new SortTerm($subPctExpr, '__sort_sub_pct', SortTerm::TYPE_INT, true),
                new SortTerm('COALESCE(sub_agg.sub_total, 0)', '__sort_sub_total', SortTerm::TYPE_INT, true),
                new SortTerm('st.position', '__sort_pos', SortTerm::TYPE_INT, false, 'ASC'),
                new SortTerm('t.id', '__sort_id', SortTerm::TYPE_INT, false, 'ASC'),
            ], 'asc'),
        ];

        unset($sprintStatus);

        return new SortSpec($fields, 'position', [
            'title' => 'alpha',
            'manual' => 'position',
        ]);
    }

    /**
     * Construit le QueryFilter SQL complet à partir des paramètres de requête.
     *
     * @param array<string, mixed> $params
     * @param array<string, mixed> $currentUser
     */
    public static function buildFilter(
        PDO $db,
        array $params,
        array $currentUser,
        int $sprintId,
        int $sprintNumber,
        bool $omitStatus = false,
        bool $omitAssignee = false,
        bool $omitProperty = false
    ): QueryFilter {
        $filter = new QueryFilter();
        $filter->addRawClause('st.sprint_id = ?', [$sprintId]);

        $scope = isset($params['scope']) && is_string($params['scope']) ? strtolower(trim($params['scope'])) : 'all';
        if (!in_array($scope, ['all', 'board', 'meeting'], true)) {
            throw new PaginationException("Paramètre « scope » invalide : {$scope}.");
        }

        // Le tableau Kanban/Propriétés/Liste exclut toujours les tâches 'pending', sans responsable ou soft-deleted
        $isBoardScope = ($scope === 'board');

        $deletedOnly = QueryFilter::parseOptionalBool($params, 'deleted_only') === 1;
        if ($deletedOnly && $isBoardScope) {
            $filter->markEmpty();
        } elseif ($deletedOnly) {
            $filter->addRawClause('st.deleted_at IS NOT NULL');
        } else {
            $filter->addRawClause('st.deleted_at IS NULL');
        }

        // 1. Statuts
        if (!$omitStatus) {
            $statuses = QueryFilter::parseStringList(
                $params,
                ['status', 'statuses'],
                self::VALID_STATUSES
            );
            $excludeStatuses = QueryFilter::parseStringList(
                $params,
                ['exclude_status', 'exclude_statuses'],
                self::VALID_STATUSES
            );

            if ($statuses !== null) {
                if ($isBoardScope) {
                    $statuses = array_values(array_diff($statuses, ['pending']));
                }
                if ($excludeStatuses !== null) {
                    $statuses = array_values(array_diff($statuses, $excludeStatuses));
                }
                $filter->whereStringIn('st.status', $statuses);
            } else {
                $includePending = QueryFilter::parseOptionalBool($params, 'include_pending');
                if ($isBoardScope || $includePending === 0 || ($includePending === null && $scope !== 'meeting')) {
                    $filter->addRawClause("st.status != 'pending'");
                }
                if ($excludeStatuses !== null && !empty($excludeStatuses)) {
                    $placeholders = implode(',', array_fill(0, count($excludeStatuses), '?'));
                    $filter->addRawClause("st.status NOT IN ({$placeholders})", $excludeStatuses);
                }
            }
        } elseif ($isBoardScope) {
            $filter->addRawClause("st.status != 'pending'");
        }

        // 2. Responsable(s) (N-N via sprint_task_assignees)
        $assignedOnly = QueryFilter::parseOptionalBool($params, 'assigned_only') === 1 || $isBoardScope;
        if ($assignedOnly) {
            $filter->addRawClause('EXISTS (SELECT 1 FROM sprint_task_assignees sta_req WHERE sta_req.sprint_task_id = st.id)');
        }

        if (!$omitAssignee) {
            $assigneeParsed = self::parseAssigneeParam($params, (int)($currentUser['id'] ?? 0));
            if ($assigneeParsed['mode'] === 'filter') {
                $ids = $assigneeParsed['ids'];
                $includeNull = !$assignedOnly && $assigneeParsed['include_null'];
                if (!empty($ids)) {
                    $placeholders = implode(',', array_fill(0, count($ids), '?'));
                    $existsSql = "EXISTS (SELECT 1 FROM sprint_task_assignees sta_f WHERE sta_f.sprint_task_id = st.id AND sta_f.user_id IN ({$placeholders}))";
                    if ($includeNull) {
                        $filter->addRawClause(
                            "({$existsSql} OR NOT EXISTS (SELECT 1 FROM sprint_task_assignees sta_null WHERE sta_null.sprint_task_id = st.id))",
                            $ids
                        );
                    } else {
                        $filter->addRawClause($existsSql, $ids);
                    }
                } elseif ($includeNull) {
                    $filter->addRawClause('NOT EXISTS (SELECT 1 FROM sprint_task_assignees sta_null WHERE sta_null.sprint_task_id = st.id)');
                } else {
                    $filter->markEmpty();
                }
            } elseif ($assigneeParsed['mode'] === 'unassigned') {
                if ($assignedOnly) {
                    $filter->markEmpty();
                } else {
                    $filter->addRawClause('NOT EXISTS (SELECT 1 FROM sprint_task_assignees sta_u WHERE sta_u.sprint_task_id = st.id)');
                }
            }
        }

        // 3. Logement(s)
        if (!$omitProperty) {
            $propParsed = self::parsePropertyParam($params);
            if ($propParsed !== null) {
                $filter->whereIntInOrNull('t.property_id', $propParsed['ids'], $propParsed['include_null']);
            }
            $excludePropParsed = self::parsePropertyParam($params, ['exclude_property_id', 'exclude_property_ids']);
            if ($excludePropParsed !== null) {
                if ($excludePropParsed['include_null']) {
                    $filter->addRawClause('t.property_id IS NOT NULL');
                }
                if (!empty($excludePropParsed['ids'])) {
                    $placeholders = implode(',', array_fill(0, count($excludePropParsed['ids']), '?'));
                    $filter->addRawClause("(t.property_id IS NULL OR t.property_id NOT IN ({$placeholders}))", $excludePropParsed['ids']);
                }
            }
        }

        // 4. Priorité(s)
        $priorities = QueryFilter::parseStringList($params, ['priority', 'priorities'], self::VALID_PRIORITIES);
        $excludePriorities = QueryFilter::parseStringList($params, ['exclude_priority', 'exclude_priorities'], self::VALID_PRIORITIES);
        if ($priorities !== null) {
            if ($excludePriorities !== null) {
                $priorities = array_values(array_diff($priorities, $excludePriorities));
            }
            $filter->whereStringIn('t.priority', $priorities);
        } elseif ($excludePriorities !== null && !empty($excludePriorities)) {
            $placeholders = implode(',', array_fill(0, count($excludePriorities), '?'));
            $filter->addRawClause("t.priority NOT IN ({$placeholders})", $excludePriorities);
        }

        // 5. Échéances & dates
        $dueFrom = QueryFilter::parseOptionalDate($params, 'due_date_from');
        if ($dueFrom !== null) {
            $filter->addRawClause('t.due_date >= ?', [$dueFrom]);
        }
        $dueTo = QueryFilter::parseOptionalDate($params, 'due_date_to');
        if ($dueTo !== null) {
            $filter->addRawClause('t.due_date <= ?', [$dueTo]);
        }

        $dueState = isset($params['due_state']) && is_string($params['due_state'])
            ? strtolower(trim($params['due_state']))
            : 'all';
        if ($dueState !== '' && $dueState !== 'all') {
            if (!in_array($dueState, self::VALID_DUE_STATES, true)) {
                throw new PaginationException("Filtre « due_state » invalide : {$dueState}.");
            }
            $todayExpr = ((string)$db->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite')
                ? "date('now')"
                : 'CURDATE()';
            if ($dueState === 'overdue') {
                $filter->addRawClause("t.due_date IS NOT NULL AND t.due_date < {$todayExpr} AND st.status != 'done'");
            } elseif ($dueState === 'with_date') {
                $filter->addRawClause('t.due_date IS NOT NULL');
            } elseif ($dueState === 'without_date') {
                $filter->addRawClause('t.due_date IS NULL');
            }
        }

        $createdFrom = QueryFilter::parseOptionalDate($params, 'created_from');
        if ($createdFrom !== null) {
            $filter->addRawClause('t.created_at >= ?', [$createdFrom . ' 00:00:00']);
        }
        $createdTo = QueryFilter::parseOptionalDate($params, 'created_to');
        if ($createdTo !== null) {
            $filter->addRawClause('t.created_at <= ?', [$createdTo . ' 23:59:59']);
        }

        $updatedFrom = QueryFilter::parseOptionalDate($params, 'updated_from');
        if ($updatedFrom !== null) {
            $filter->addRawClause('t.updated_at >= ?', [$updatedFrom . ' 00:00:00']);
        }
        $updatedTo = QueryFilter::parseOptionalDate($params, 'updated_to');
        if ($updatedTo !== null) {
            $filter->addRawClause('t.updated_at <= ?', [$updatedTo . ' 23:59:59']);
        }

        // 6. Drapeaux sprint
        $isStarred = QueryFilter::parseOptionalBool($params, 'is_starred');
        if ($isStarred !== null) {
            $filter->addRawClause('st.is_starred = ?', [$isStarred]);
        }
        $isUnplanned = QueryFilter::parseOptionalBool($params, 'is_unplanned');
        if ($isUnplanned !== null) {
            $filter->addRawClause('st.is_unplanned = ?', [$isUnplanned]);
        }
        $isNew = QueryFilter::parseOptionalBool($params, 'is_new');
        if ($isNew !== null) {
            $filter->addRawClause('st.is_new = ?', [$isNew]);
        }

        $excludeMarkers = QueryFilter::parseStringList($params, ['exclude_marker', 'exclude_markers'], self::VALID_MARKERS);
        if ($excludeMarkers !== null && !empty($excludeMarkers)) {
            $includedMarkers = array_values(array_diff(self::VALID_MARKERS, $excludeMarkers));
            if (empty($includedMarkers)) {
                $filter->markEmpty();
            } elseif (count($includedMarkers) < count(self::VALID_MARKERS)) {
                $markerClauses = [];
                foreach ($includedMarkers as $marker) {
                    if ($marker === 'none') {
                        $markerClauses[] = '(COALESCE(st.is_starred, 0) = 0 AND COALESCE(st.is_unplanned, 0) = 0)';
                    } elseif ($marker === 'starred') {
                        $markerClauses[] = 'COALESCE(st.is_starred, 0) = 1';
                    } elseif ($marker === 'unplanned') {
                        $markerClauses[] = 'COALESCE(st.is_unplanned, 0) = 1';
                    }
                }
                if (!empty($markerClauses)) {
                    $filter->addRawClause('(' . implode(' OR ', $markerClauses) . ')');
                }
            }
        }

        // 7. Recherche textuelle (titre, description, logement, sous-tâches visibles)
        if (isset($params['search'])) {
            if (is_array($params['search'])) {
                throw new PaginationException('Paramètre « search » invalide.');
            }
            $search = trim((string)$params['search']);
            if ($search !== '') {
                $like = QueryFilter::escapeLike($search);
                $driver = (string)$db->getAttribute(PDO::ATTR_DRIVER_NAME);
                $subSearchExpr = $driver === 'sqlite' ? 'sub_s.title LIKE ? ESCAPE \'!\'' : 'sub_s.title LIKE ? ESCAPE \'!\'';

                if ($sprintNumber > 0) {
                    $subExistsSql = "EXISTS (
                        SELECT 1 FROM subtasks sub_s
                        WHERE sub_s.task_id = t.id
                          AND {$subSearchExpr}
                          AND (sub_s.created_sprint_id IS NULL OR NOT EXISTS (
                              SELECT 1 FROM sprints sc WHERE sc.id = sub_s.created_sprint_id AND sc.number > ?
                          ))
                          AND (sub_s.deleted_sprint_id IS NULL OR NOT EXISTS (
                              SELECT 1 FROM sprints sd WHERE sd.id = sub_s.deleted_sprint_id AND sd.number <= ?
                          ))
                    )";
                    $subBindings = [$like, $sprintNumber, $sprintNumber];
                } else {
                    $subExistsSql = "EXISTS (
                        SELECT 1 FROM subtasks sub_s
                        WHERE sub_s.task_id = t.id AND {$subSearchExpr}
                    )";
                    $subBindings = [$like];
                }

                $filter->addRawClause(
                    "(t.title LIKE ? ESCAPE '!' OR COALESCE(t.description, '') LIKE ? ESCAPE '!' OR COALESCE(p.name, '') LIKE ? ESCAPE '!' OR COALESCE(p.code, '') LIKE ? ESCAPE '!' OR {$subExistsSql})",
                    array_merge([$like, $like, $like, $like], $subBindings)
                );
            }
        }

        return $filter;
    }

    public static function buildQuery(
        PDO $db,
        QueryFilter $filter,
        string $sortBy,
        int $sprintNumber,
        string $sprintStatus
    ): PaginatableQuery {
        $select = "
            t.id, t.title, t.description, t.created_by,
            t.property_id, t.priority, t.due_date,
            t.created_at, t.updated_at,
            st.id AS sprint_task_id, st.sprint_id, st.status, st.assigned_to, st.position,
            st.is_unplanned, st.is_starred, st.is_new,
            st.deleted_at, st.deleted_by,
            p.name AS property_name, p.color AS property_color, p.code AS property_code,
            ua.name AS assigned_to_name, ua.initials AS assigned_to_initials, ua.avatar_color AS assigned_to_color, ua.avatar_url AS assigned_to_avatar_url,
            COALESCE(uc.name, 'Ancien associé') AS created_by_name,
            COALESCE(uc.initials, '?') AS created_by_initials,
            ud.name AS deleted_by_name
        ";

        $subtaskJoin = '';
        if ($sortBy === 'subtasks') {
            if ($sprintStatus === 'closed' && $sprintNumber > 0) {
                $subDoneSql = "COALESCE((
                    SELECT sss.is_done
                    FROM subtask_sprint_states sss
                    JOIN sprints ss ON ss.id = sss.sprint_id
                    WHERE sss.subtask_id = s_item.id AND ss.number <= " . (int)$sprintNumber . "
                    ORDER BY ss.number DESC
                    LIMIT 1
                ), 0)";
            } else {
                $subDoneSql = 's_item.is_done';
            }

            $visibilitySql = $sprintNumber > 0
                ? "AND (s_item.created_sprint_id IS NULL OR NOT EXISTS (SELECT 1 FROM sprints sc WHERE sc.id = s_item.created_sprint_id AND sc.number > " . (int)$sprintNumber . "))
                   AND (s_item.deleted_sprint_id IS NULL OR NOT EXISTS (SELECT 1 FROM sprints sd WHERE sd.id = s_item.deleted_sprint_id AND sd.number <= " . (int)$sprintNumber . "))"
                : '';

            $subtaskJoin = "
                LEFT JOIN (
                    SELECT s_item.task_id,
                           COUNT(*) AS sub_total,
                           SUM(CASE WHEN ({$subDoneSql}) = 1 THEN 1 ELSE 0 END) AS sub_done
                    FROM subtasks s_item
                    WHERE 1 = 1 {$visibilitySql}
                    GROUP BY s_item.task_id
                ) sub_agg ON sub_agg.task_id = t.id
            ";
        }

        $from = "
            sprint_tasks st
            JOIN tasks t ON t.id = st.task_id
            LEFT JOIN properties p ON p.id = t.property_id
            LEFT JOIN users ua ON ua.id = st.assigned_to
            LEFT JOIN users uc ON uc.id = t.created_by
            LEFT JOIN users ud ON ud.id = st.deleted_by
            {$subtaskJoin}
        ";

        $countFrom = "
            sprint_tasks st
            JOIN tasks t ON t.id = st.task_id
            LEFT JOIN properties p ON p.id = t.property_id
        ";

        return new PaginatableQuery($select, $from, $filter, $countFrom);
    }

    /**
     * Hydrate un lot de lignes SQL en objets Task prêts pour l'API (avec résolution batch des sous-tâches).
     *
     * @param array<int, array<string, mixed>> $rows
     * @param array<string, mixed> $currentUser
     * @return array<int, array<string, mixed>>
     */
    public static function hydrateTaskRows(
        PDO $db,
        array $rows,
        int $sprintId,
        int $sprintNumber,
        string $sprintStatus,
        array $currentUser
    ): array {
        if (empty($rows)) {
            return [];
        }

        $taskIds = array_values(array_unique(array_map(static fn(array $r): int => (int)$r['id'], $rows)));
        $sprintTaskIds = array_values(array_unique(array_filter(
            array_map(static fn(array $r): int => (int)($r['sprint_task_id'] ?? 0), $rows),
            static fn(int $id): bool => $id > 0
        )));

        $assigneesMap = [];
        if (!empty($sprintTaskIds)) {
            $staPlaceholders = implode(',', array_fill(0, count($sprintTaskIds), '?'));
            $stmtSta = $db->prepare("
                SELECT sta.sprint_task_id, u.id, u.name, u.initials, u.avatar_color, u.avatar_url
                FROM sprint_task_assignees sta
                JOIN users u ON u.id = sta.user_id
                WHERE sta.sprint_task_id IN ({$staPlaceholders})
                ORDER BY u.name ASC, u.id ASC
            ");
            $stmtSta->execute($sprintTaskIds);
            while ($staRow = $stmtSta->fetch(PDO::FETCH_ASSOC)) {
                $stId = (int)$staRow['sprint_task_id'];
                if (!isset($assigneesMap[$stId])) {
                    $assigneesMap[$stId] = [];
                }
                $assigneesMap[$stId][] = [
                    'id' => (int)$staRow['id'],
                    'name' => (string)$staRow['name'],
                    'initials' => (string)$staRow['initials'],
                    'avatar_color' => (string)$staRow['avatar_color'],
                    'avatar_url' => $staRow['avatar_url'] ?? null,
                ];
            }
        }

        $subtasksMap = SubtaskStateHelper::fetchResolvedSubtasksForTasks(
            $db,
            $taskIds,
            $sprintId,
            $sprintNumber > 0 ? $sprintNumber : null,
            $sprintStatus
        );

        $isSprintClosed = ($sprintStatus === 'closed');
        $isAdmin = (($currentUser['role'] ?? '') === 'admin');
        $isWrite = (($currentUser['role'] ?? '') === 'write');
        $currentUserId = (int)($currentUser['id'] ?? 0);

        foreach ($rows as &$task) {
            $taskId = (int)$task['id'];
            $sprintTaskId = (int)($task['sprint_task_id'] ?? 0);
            $assignedTo = $task['assigned_to'] !== null ? (int)$task['assigned_to'] : null;
            $createdBy = (int)$task['created_by'];

            $assignees = $assigneesMap[$sprintTaskId] ?? [];
            if ($assignedTo !== null && !empty($assignees)) {
                usort($assignees, static function (array $a, array $b) use ($assignedTo): int {
                    if ($a['id'] === $assignedTo && $b['id'] !== $assignedTo) {
                        return -1;
                    }
                    if ($b['id'] === $assignedTo && $a['id'] !== $assignedTo) {
                        return 1;
                    }
                    return 0;
                });
            } elseif ($assignedTo !== null && empty($assignees) && !empty($task['assigned_to_name'])) {
                $assignees = [[
                    'id' => $assignedTo,
                    'name' => (string)$task['assigned_to_name'],
                    'initials' => (string)($task['assigned_to_initials'] ?? ''),
                    'avatar_color' => (string)($task['assigned_to_color'] ?? '#2D6A4F'),
                    'avatar_url' => $task['assigned_to_avatar_url'] ?? null,
                ]];
            }
            $assigneeIds = array_values(array_map(static fn(array $a): int => (int)$a['id'], $assignees));

            if ($assignedTo === null && !empty($assignees)) {
                $primary = $assignees[0];
                $assignedTo = $primary['id'];
                $task['assigned_to_name'] = $primary['name'];
                $task['assigned_to_initials'] = $primary['initials'];
                $task['assigned_to_color'] = $primary['avatar_color'];
                $task['assigned_to_avatar_url'] = $primary['avatar_url'];
            }

            unset($task['sprint_task_id']);
            $task['id'] = $taskId;
            $task['sprint_id'] = (int)$task['sprint_id'];
            $task['assigned_to'] = $assignedTo;
            $task['assigned_to_ids'] = $assigneeIds;
            $task['assignees'] = $assignees;
            $task['created_by'] = $createdBy;
            $task['property_id'] = $task['property_id'] !== null ? (int)$task['property_id'] : null;
            $task['position'] = (int)$task['position'];
            $task['is_unplanned'] = (int)$task['is_unplanned'];
            $task['is_starred'] = (int)$task['is_starred'];
            $task['is_new'] = (int)$task['is_new'];
            $task['deleted_at'] = $task['deleted_at'] ?? null;
            $task['deleted_by'] = isset($task['deleted_by']) && $task['deleted_by'] !== null ? (int)$task['deleted_by'] : null;
            $task['deleted_by_name'] = $task['deleted_by_name'] ?? null;
            $task['subtasks'] = $subtasksMap[$taskId] ?? [];

            $isOwner = in_array($currentUserId, $assigneeIds, true)
                || (empty($assigneeIds) && $createdBy === $currentUserId);
            $canModify = $isAdmin || (!$isSprintClosed && $isWrite && $isOwner);

            $task['can_edit'] = $canModify;
            $task['can_delete'] = $canModify;
            $task['can_assign'] = $canModify;
            $task['can_star'] = $canModify && ($task['status'] !== 'pending') && empty($task['deleted_at']);
        }
        unset($task);

        return $rows;
    }

    /**
     * Hydrate rapidement un ensemble ciblé de tâches par IDs (après mutation create/update/addSubtask).
     *
     * @param int[] $taskIds
     * @param array<string, mixed> $currentUser
     * @return array<int, array<string, mixed>>
     */
    public static function hydrateTasksByIds(
        PDO $db,
        array $taskIds,
        int $sprintId,
        int $sprintNumber,
        string $sprintStatus,
        array $currentUser
    ): array {
        $ids = array_values(array_unique(array_filter(array_map('intval', $taskIds), static fn(int $v): bool => $v > 0)));
        if (empty($ids)) {
            return [];
        }

        $placeholders = implode(',', array_fill(0, count($ids), '?'));
        $stmt = $db->prepare("
            SELECT t.id, t.title, t.description, t.created_by,
                   t.property_id, t.priority, t.due_date,
                   t.created_at, t.updated_at,
                   st.id AS sprint_task_id, st.sprint_id, st.status, st.assigned_to, st.position,
                   st.is_unplanned, st.is_starred, st.is_new,
                   st.deleted_at, st.deleted_by,
                   p.name AS property_name, p.color AS property_color, p.code AS property_code,
                   ua.name AS assigned_to_name, ua.initials AS assigned_to_initials, ua.avatar_color AS assigned_to_color, ua.avatar_url AS assigned_to_avatar_url,
                   COALESCE(uc.name, 'Ancien associé') AS created_by_name,
                   COALESCE(uc.initials, '?') AS created_by_initials,
                   ud.name AS deleted_by_name
            FROM sprint_tasks st
            JOIN tasks t ON t.id = st.task_id
            LEFT JOIN properties p ON p.id = t.property_id
            LEFT JOIN users ua ON ua.id = st.assigned_to
            LEFT JOIN users uc ON uc.id = t.created_by
            LEFT JOIN users ud ON ud.id = st.deleted_by
            WHERE st.sprint_id = ? AND t.id IN ({$placeholders})
            ORDER BY st.position ASC, t.id ASC
        ");
        $stmt->execute(array_merge([$sprintId], $ids));
        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);

        return self::hydrateTaskRows($db, $rows, $sprintId, $sprintNumber, $sprintStatus, $currentUser);
    }

    /**
     * Calcule en agrégations SQL légères les compteurs réels par colonne (statut/logement),
     * par associé et l'avancement global du sprint pour le responsable sélectionné,
     * indépendamment de la pagination active.
     *
     * @param array<string, mixed> $params
     * @param array<string, mixed> $currentUser
     * @return array{
     *   status_counts: array<string, int>,
     *   property_counts: array<string, array{total: int, done: int}>,
     *   assignee_counts: array{all: int, unassigned: int, by_user: array<string, int>},
     *   sprint_progress: array{done: int, total: int},
     *   total_matching: int
     * }
     */
    public static function computeFacets(
        PDO $db,
        array $params,
        array $currentUser,
        int $sprintId,
        int $sprintNumber
    ): array {
        // 1. Compteurs par statut & par logement pour le scope + filtres courants
        $currentFilter = self::buildFilter($db, $params, $currentUser, $sprintId, $sprintNumber);
        $baseFrom = 'sprint_tasks st JOIN tasks t ON t.id = st.task_id LEFT JOIN properties p ON p.id = t.property_id';

        $statusCounts = [
            'todo' => 0,
            'in_progress' => 0,
            'blocked' => 0,
            'done' => 0,
            'pending' => 0,
        ];
        $propertyCounts = [];
        $totalMatching = 0;

        if (!$currentFilter->isEmptyResult()) {
            $sqlGroup = "
                SELECT st.status,
                       COALESCE(t.property_id, 0) AS prop_key,
                       COUNT(*) AS cnt
                FROM {$baseFrom}
                WHERE {$currentFilter->getWhereSql()}
                GROUP BY st.status, prop_key
            ";
            $stmtGroup = $db->prepare($sqlGroup);
            self::bindArray($stmtGroup, $currentFilter->getBindings());
            $stmtGroup->execute();

            while ($row = $stmtGroup->fetch(PDO::FETCH_ASSOC)) {
                $cnt = (int)$row['cnt'];
                $st = (string)$row['status'];
                $propKey = (string)((int)$row['prop_key']);
                $totalMatching += $cnt;

                if (isset($statusCounts[$st])) {
                    $statusCounts[$st] += $cnt;
                }
                if (!isset($propertyCounts[$propKey])) {
                    $propertyCounts[$propKey] = ['total' => 0, 'done' => 0];
                }
                $propertyCounts[$propKey]['total'] += $cnt;
                if ($st === 'done') {
                    $propertyCounts[$propKey]['done'] += $cnt;
                }
            }
        }

        // 2. Compteurs par responsable hors filtre assignee (aligné sur facetFilteredTasks de TasksToolbar)
        $facetAssigneeFilter = self::buildFilter($db, $params, $currentUser, $sprintId, $sprintNumber, false, true, false);
        $assigneeAll = 0;
        $assigneeUnassigned = 0;
        $byUser = [];

        if (!$facetAssigneeFilter->isEmptyResult()) {
            $sqlAssTotals = "
                SELECT COUNT(*) AS total_cnt,
                       SUM(CASE WHEN NOT EXISTS (
                           SELECT 1 FROM sprint_task_assignees sta_u WHERE sta_u.sprint_task_id = st.id
                       ) THEN 1 ELSE 0 END) AS unassigned_cnt
                FROM {$baseFrom}
                WHERE {$facetAssigneeFilter->getWhereSql()}
            ";
            $stmtAssTotals = $db->prepare($sqlAssTotals);
            self::bindArray($stmtAssTotals, $facetAssigneeFilter->getBindings());
            $stmtAssTotals->execute();
            if ($totRow = $stmtAssTotals->fetch(PDO::FETCH_ASSOC)) {
                $assigneeAll = (int)$totRow['total_cnt'];
                $assigneeUnassigned = (int)$totRow['unassigned_cnt'];
            }

            $sqlAssUsers = "
                SELECT sta.user_id, COUNT(DISTINCT st.id) AS cnt
                FROM {$baseFrom}
                JOIN sprint_task_assignees sta ON sta.sprint_task_id = st.id
                WHERE {$facetAssigneeFilter->getWhereSql()}
                GROUP BY sta.user_id
            ";
            $stmtAssUsers = $db->prepare($sqlAssUsers);
            self::bindArray($stmtAssUsers, $facetAssigneeFilter->getBindings());
            $stmtAssUsers->execute();

            while ($row = $stmtAssUsers->fetch(PDO::FETCH_ASSOC)) {
                $uidKey = (string)((int)$row['user_id']);
                $byUser[$uidKey] = (int)$row['cnt'];
            }
        }

        // 3. Avancement du sprint (terminées / total) pour le responsable sélectionné,
        // sans subir les filtres secondaires (recherche, statuts masqués, logements, etc.)
        $progressKeys = ['scope', 'include_pending', 'assigned_only', 'assignee_id', 'assignee_ids', 'assigned_to', 'assignee'];
        $progressParams = array_intersect_key($params, array_flip($progressKeys));
        $progressFilter = self::buildFilter($db, $progressParams, $currentUser, $sprintId, $sprintNumber);
        $progressDone = 0;
        $progressTotal = 0;

        if (!$progressFilter->isEmptyResult()) {
            $sqlProgress = "
                SELECT COUNT(*) AS total_cnt,
                       SUM(CASE WHEN st.status = 'done' THEN 1 ELSE 0 END) AS done_cnt
                FROM sprint_tasks st
                WHERE {$progressFilter->getWhereSql()}
            ";
            $stmtProgress = $db->prepare($sqlProgress);
            self::bindArray($stmtProgress, $progressFilter->getBindings());
            $stmtProgress->execute();

            if ($progressRow = $stmtProgress->fetch(PDO::FETCH_ASSOC)) {
                $progressTotal = (int)$progressRow['total_cnt'];
                $progressDone = (int)$progressRow['done_cnt'];
            }
        }

        return [
            'status_counts' => $statusCounts,
            'property_counts' => $propertyCounts,
            'assignee_counts' => [
                'all' => $assigneeAll,
                'unassigned' => $assigneeUnassigned,
                'by_user' => $byUser,
            ],
            'sprint_progress' => [
                'done' => $progressDone,
                'total' => $progressTotal,
            ],
            'total_matching' => $totalMatching,
        ];
    }

    /**
     * Analyse les paramètres assignee_id / assignee_ids / assigned_to / assignee.
     *
     * @param array<string, mixed> $params
     * @return array{mode: 'none'|'filter'|'unassigned', ids: int[], include_null: bool}
     */
    private static function parseAssigneeParam(array $params, int $currentUserId): array
    {
        $keys = ['assignee_id', 'assignee_ids', 'assigned_to', 'assignee'];
        $found = false;
        $ids = [];
        $includeNull = false;
        $isAll = false;

        foreach ($keys as $key) {
            if (!array_key_exists($key, $params)) {
                continue;
            }
            $raw = $params[$key];
            if ($raw === null || $raw === '') {
                continue;
            }
            $found = true;
            $items = is_array($raw) ? $raw : explode(',', (string)$raw);
            foreach ($items as $item) {
                if (is_array($item) || is_object($item)) {
                    throw new PaginationException("Paramètre « {$key} » invalide.");
                }
                $clean = strtolower(trim((string)$item));
                if ($clean === '') {
                    continue;
                }
                if ($clean === 'all') {
                    $isAll = true;
                } elseif ($clean === 'me') {
                    if ($currentUserId > 0 && !in_array($currentUserId, $ids, true)) {
                        $ids[] = $currentUserId;
                    }
                } elseif ($clean === 'unassigned' || $clean === 'none' || $clean === '0') {
                    $includeNull = true;
                } elseif (ctype_digit($clean) && (int)$clean > 0) {
                    $uid = (int)$clean;
                    if (!in_array($uid, $ids, true)) {
                        $ids[] = $uid;
                    }
                } else {
                    throw new PaginationException("Valeur invalide pour « {$key} » : {$clean}.");
                }
            }
        }

        if (!$found || $isAll) {
            return ['mode' => 'none', 'ids' => [], 'include_null' => false];
        }
        if (empty($ids) && $includeNull) {
            return ['mode' => 'unassigned', 'ids' => [], 'include_null' => true];
        }
        return ['mode' => 'filter', 'ids' => $ids, 'include_null' => $includeNull];
    }

    /**
     * Analyse property_id / property_ids (0 ou 'none' représente Sans logement = NULL).
     *
     * @param array<string, mixed> $params
     * @param string[] $keys
     * @return array{ids: int[], include_null: bool}|null
     */
    public static function parsePropertyParam(array $params, array $keys = ['property_id', 'property_ids']): ?array
    {
        $found = false;
        $ids = [];
        $includeNull = false;

        foreach ($keys as $key) {
            if (!array_key_exists($key, $params)) {
                continue;
            }
            $raw = $params[$key];
            if ($raw === null || $raw === '') {
                continue;
            }
            $found = true;
            $items = is_array($raw) ? $raw : explode(',', (string)$raw);
            foreach ($items as $item) {
                if (is_array($item) || is_object($item)) {
                    throw new PaginationException("Paramètre « {$key} » invalide.");
                }
                $clean = strtolower(trim((string)$item));
                if ($clean === '') {
                    continue;
                }
                if ($clean === 'none' || $clean === 'null' || $clean === '0') {
                    $includeNull = true;
                } elseif (ctype_digit($clean) && (int)$clean > 0) {
                    $pid = (int)$clean;
                    if (!in_array($pid, $ids, true)) {
                        $ids[] = $pid;
                    }
                } else {
                    throw new PaginationException("Identifiant de logement invalide dans « {$key} » : {$clean}.");
                }
            }
        }

        if (!$found) {
            return null;
        }
        return ['ids' => $ids, 'include_null' => $includeNull];
    }

    /**
     * @param array<int, int|float|string> $bindings
     */
    private static function bindArray(\PDOStatement $stmt, array $bindings): void
    {
        foreach ($bindings as $index => $value) {
            $stmt->bindValue($index + 1, $value, is_int($value) ? PDO::PARAM_INT : PDO::PARAM_STR);
        }
    }
}
