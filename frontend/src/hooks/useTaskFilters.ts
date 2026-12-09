import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Task, TaskDueStateFilter, TaskMarker, TaskPriority, TaskStatus, Property, User } from '../types';
import { AssigneeFilter, getUserPreferences, saveUserPreferences } from '../utils/cookies';

export type { AssigneeFilter };

export const TASK_STATUS_OPTIONS: { id: TaskStatus; label: string; dotClass: string }[] = [
  { id: 'todo', label: 'À faire', dotClass: 'bg-slate-400' },
  { id: 'in_progress', label: 'En cours', dotClass: 'bg-amber-500' },
  { id: 'blocked', label: 'Bloqué', dotClass: 'bg-red-500' },
  { id: 'done', label: 'Terminé', dotClass: 'bg-emerald-500' },
];

export const TASK_PRIORITY_OPTIONS: { id: TaskPriority; label: string; dotClass: string }[] = [
  { id: 'high', label: 'Haute / Urgente', dotClass: 'bg-red-500' },
  { id: 'medium', label: 'Moyenne', dotClass: 'bg-blue-500' },
  { id: 'low', label: 'Basse', dotClass: 'bg-slate-400' },
];

export const TASK_DUE_STATE_OPTIONS: { id: TaskDueStateFilter; label: string }[] = [
  { id: 'all', label: 'Toutes les échéances' },
  { id: 'overdue', label: 'En retard' },
  { id: 'with_date', label: 'Avec échéance' },
  { id: 'without_date', label: 'Sans échéance' },
];

export const TASK_MARKER_OPTIONS: { id: TaskMarker; label: string; dotClass: string }[] = [
  { id: 'none', label: 'Sans marqueur', dotClass: 'bg-slate-400' },
  { id: 'starred', label: 'Prioritaires / étoilées', dotClass: 'bg-amber-500' },
  { id: 'unplanned', label: 'Ajoutées hors réunion', dotClass: 'bg-sky-500' },
];

export function doesTaskMatchMarkers(
  task: Pick<Task, 'is_starred' | 'is_unplanned'>,
  hiddenMarkers: readonly TaskMarker[]
): boolean {
  if (hiddenMarkers.length === 0) return true;
  const isStarred = Boolean(task.is_starred);
  const isUnplanned = Boolean(task.is_unplanned);
  return (
    (!hiddenMarkers.includes('none') && !isStarred && !isUnplanned) ||
    (!hiddenMarkers.includes('starred') && isStarred) ||
    (!hiddenMarkers.includes('unplanned') && isUnplanned)
  );
}

export interface TaskServerFilterState {
  taskFilter: AssigneeFilter;
  taskSearchQuery: string;
  hiddenPropertyIds: number[];
  hiddenStatuses: TaskStatus[];
  hiddenPriorities: TaskPriority[];
  taskDueState: TaskDueStateFilter;
  hiddenMarkers: TaskMarker[];
}

/**
 * Gère les filtres utilisateur des tâches (persistés par utilisateur) destinés à piloter les requêtes SQL backend.
 */
export function useTaskFilters(properties: Property[], currentUser: User | null) {
  const userId = currentUser?.id ?? null;
  const loadedUserIdRef = useRef<number | null>(userId);
  const initialPrefs = userId ? getUserPreferences(userId) : {};

  const [taskFilter, setTaskFilterState] = useState<AssigneeFilter>(
    initialPrefs.taskFilter ?? 'me'
  );
  const [taskSearchQuery, setTaskSearchQueryState] = useState<string>(
    initialPrefs.taskSearchQuery ?? ''
  );
  const [hiddenPropertyIds, setHiddenPropertyIdsState] = useState<number[]>(
    initialPrefs.hiddenPropertyIds ?? []
  );
  const [hiddenStatuses, setHiddenStatusesState] = useState<TaskStatus[]>(
    initialPrefs.hiddenStatuses ?? []
  );
  const [hiddenPriorities, setHiddenPrioritiesState] = useState<TaskPriority[]>(
    initialPrefs.hiddenPriorities ?? []
  );
  const [taskDueState, setTaskDueStateState] = useState<TaskDueStateFilter>(
    initialPrefs.taskDueState ?? 'all'
  );
  const [hiddenMarkers, setHiddenMarkersState] = useState<TaskMarker[]>(
    initialPrefs.hiddenMarkers ?? []
  );

  // Recharger les préférences uniquement si l'utilisateur connecté change réellement
  useEffect(() => {
    if (!userId || loadedUserIdRef.current === userId) return;
    loadedUserIdRef.current = userId;
    const prefs = getUserPreferences(userId);
    setTaskFilterState(prefs.taskFilter ?? 'me');
    setTaskSearchQueryState(prefs.taskSearchQuery ?? '');
    setHiddenPropertyIdsState(prefs.hiddenPropertyIds ?? []);
    setHiddenStatusesState(prefs.hiddenStatuses ?? []);
    setHiddenPrioritiesState(prefs.hiddenPriorities ?? []);
    setTaskDueStateState(prefs.taskDueState ?? 'all');
    setHiddenMarkersState(prefs.hiddenMarkers ?? []);
  }, [userId]);

  const setTaskFilter = useCallback(
    (next: AssigneeFilter) => {
      setTaskFilterState(next);
      if (userId) saveUserPreferences(userId, { taskFilter: next });
    },
    [userId]
  );

  const setTaskSearchQuery = useCallback(
    (next: string) => {
      setTaskSearchQueryState(next);
      if (userId) saveUserPreferences(userId, { taskSearchQuery: next });
    },
    [userId]
  );

  const setHiddenPropertyIds = useCallback(
    (next: number[]) => {
      setHiddenPropertyIdsState(next);
      if (userId) saveUserPreferences(userId, { hiddenPropertyIds: next });
    },
    [userId]
  );

  const setHiddenStatuses = useCallback(
    (next: TaskStatus[]) => {
      setHiddenStatusesState(next);
      if (userId) saveUserPreferences(userId, { hiddenStatuses: next });
    },
    [userId]
  );

  const setHiddenPriorities = useCallback(
    (next: TaskPriority[]) => {
      setHiddenPrioritiesState(next);
      if (userId) saveUserPreferences(userId, { hiddenPriorities: next });
    },
    [userId]
  );

  const setTaskDueState = useCallback(
    (next: TaskDueStateFilter) => {
      setTaskDueStateState(next);
      if (userId) saveUserPreferences(userId, { taskDueState: next });
    },
    [userId]
  );

  const setHiddenMarkers = useCallback(
    (next: TaskMarker[]) => {
      setHiddenMarkersState(next);
      if (userId) saveUserPreferences(userId, { hiddenMarkers: next });
    },
    [userId]
  );

  const toggleMarkerVisibility = useCallback(
    (marker: TaskMarker) => {
      setHiddenMarkersState((prev) => {
        const next = prev.includes(marker)
          ? prev.filter((m) => m !== marker)
          : [...prev, marker];
        if (userId) saveUserPreferences(userId, { hiddenMarkers: next });
        return next;
      });
    },
    [userId]
  );

  const allPropertyFilterIds = useMemo(
    () => [0, ...properties.map((p) => p.id)],
    [properties]
  );

  const togglePropertyVisibility = useCallback(
    (propId: number) => {
      setHiddenPropertyIdsState((prev) => {
        const next = prev.includes(propId)
          ? prev.filter((id) => id !== propId)
          : [...prev, propId];
        if (userId) saveUserPreferences(userId, { hiddenPropertyIds: next });
        return next;
      });
    },
    [userId]
  );

  const toggleStatusVisibility = useCallback(
    (status: TaskStatus) => {
      setHiddenStatusesState((prev) => {
        const next = prev.includes(status)
          ? prev.filter((s) => s !== status)
          : [...prev, status];
        if (userId) saveUserPreferences(userId, { hiddenStatuses: next });
        return next;
      });
    },
    [userId]
  );

  const togglePriorityVisibility = useCallback(
    (priority: TaskPriority) => {
      setHiddenPrioritiesState((prev) => {
        const next = prev.includes(priority)
          ? prev.filter((p) => p !== priority)
          : [...prev, priority];
        if (userId) saveUserPreferences(userId, { hiddenPriorities: next });
        return next;
      });
    },
    [userId]
  );

  const resetFilters = useCallback(() => {
    setTaskSearchQueryState('');
    setHiddenPropertyIdsState([]);
    setHiddenStatusesState([]);
    setHiddenPrioritiesState([]);
    setTaskDueStateState('all');
    setHiddenMarkersState([]);
    if (userId) {
      saveUserPreferences(userId, {
        taskSearchQuery: '',
        hiddenPropertyIds: [],
        hiddenStatuses: [],
        hiddenPriorities: [],
        taskDueState: 'all',
        hiddenMarkers: [],
      });
    }
  }, [userId]);

  const hasActiveFilters =
    taskSearchQuery.trim().length > 0 ||
    hiddenPropertyIds.some((id) => allPropertyFilterIds.includes(id)) ||
    hiddenStatuses.length > 0 ||
    hiddenPriorities.length > 0 ||
    taskDueState !== 'all' ||
    hiddenMarkers.length > 0;

  return useMemo(
    () => ({
      taskFilter,
      setTaskFilter,
      taskSearchQuery,
      setTaskSearchQuery,
      hiddenPropertyIds,
      setHiddenPropertyIds,
      hiddenStatuses,
      setHiddenStatuses,
      hiddenPriorities,
      setHiddenPriorities,
      taskDueState,
      setTaskDueState,
      hiddenMarkers,
      setHiddenMarkers,
      toggleMarkerVisibility,
      allPropertyFilterIds,
      togglePropertyVisibility,
      toggleStatusVisibility,
      togglePriorityVisibility,
      resetFilters,
      hasActiveFilters,
    }),
    [
      taskFilter,
      setTaskFilter,
      taskSearchQuery,
      setTaskSearchQuery,
      hiddenPropertyIds,
      setHiddenPropertyIds,
      hiddenStatuses,
      setHiddenStatuses,
      hiddenPriorities,
      setHiddenPriorities,
      taskDueState,
      setTaskDueState,
      hiddenMarkers,
      setHiddenMarkers,
      toggleMarkerVisibility,
      allPropertyFilterIds,
      togglePropertyVisibility,
      toggleStatusVisibility,
      togglePriorityVisibility,
      resetFilters,
      hasActiveFilters,
    ]
  );
}
