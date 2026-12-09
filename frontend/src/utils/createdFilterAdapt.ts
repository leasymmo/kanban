import { Question, QuestionAnswersFilter, QuestionDecisionFilter, Task, TaskDueStateFilter, TaskMarker, TaskPriority, TaskStatus, User } from '../types';
import { AssigneeFilter } from './cookies';
import { hasFinalDecision } from './questions';
import { isTaskOverdue } from './subtasks';
import { getTaskAssigneeIds } from './assignees';
import { doesTaskMatchMarkers } from '../hooks/useTaskFilters';
import type { CreatedTaskBatch } from './taskMotion';

export interface TaskFilterSnapshot {
  taskFilter: AssigneeFilter;
  taskSearchQuery: string;
  hiddenPropertyIds: number[];
  hiddenStatuses: TaskStatus[];
  hiddenPriorities: TaskPriority[];
  taskDueState: TaskDueStateFilter;
  hiddenMarkers: TaskMarker[];
}

export interface TaskFilterSetters {
  setTaskFilter: (next: AssigneeFilter) => void;
  setTaskSearchQuery: (next: string) => void;
  setHiddenPropertyIds: (next: number[]) => void;
  setHiddenStatuses: (next: TaskStatus[]) => void;
  setHiddenPriorities: (next: TaskPriority[]) => void;
  setTaskDueState: (next: TaskDueStateFilter) => void;
  setHiddenMarkers: (next: TaskMarker[]) => void;
}

/**
 * Adapte les filtres actifs des tâches pour garantir que toutes les tâches nouvellement créées
 * soient visibles avant le déclenchement de l'animation de défilement et de mise en avant.
 */
export function adaptTaskFiltersForCreatedTasks(
  createdTasks: Task[],
  filters: TaskFilterSnapshot,
  currentUser: User | null,
  setters: TaskFilterSetters
): void {
  if (createdTasks.length === 0) return;

  // 1. Filtre assigné
  const currentUserId = currentUser?.id ?? null;
  const isTaskVisibleForAssignee = (task: Task): boolean => {
    if (filters.taskFilter === 'all') return true;
    const ids = getTaskAssigneeIds(task);
    if (filters.taskFilter === 'me') return currentUserId !== null && ids.includes(currentUserId);
    return ids.includes(filters.taskFilter);
  };

  if (createdTasks.some((t) => !isTaskVisibleForAssignee(t))) {
    const firstIds = getTaskAssigneeIds(createdTasks[0]);
    const commonId = firstIds.find((uid) =>
      createdTasks.every((t) => getTaskAssigneeIds(t).includes(uid))
    );
    if (commonId != null) {
      setters.setTaskFilter(commonId === currentUserId ? 'me' : commonId);
    } else {
      setters.setTaskFilter('all');
    }
  }

  // 2. Statuts masqués
  if (filters.hiddenStatuses.length > 0) {
    const createdStatuses = new Set<TaskStatus>(
      createdTasks.map((t) => (t.status === 'pending' ? 'todo' : (t.status as TaskStatus)))
    );
    const nextHiddenStatuses = filters.hiddenStatuses.filter((s) => !createdStatuses.has(s));
    if (nextHiddenStatuses.length !== filters.hiddenStatuses.length) {
      setters.setHiddenStatuses(nextHiddenStatuses);
    }
  }

  // 3. Priorités masquées
  if (filters.hiddenPriorities.length > 0) {
    const createdPriorities = new Set<TaskPriority>(
      createdTasks.map((t) => (t.priority || 'medium') as TaskPriority)
    );
    const nextHiddenPriorities = filters.hiddenPriorities.filter((p) => !createdPriorities.has(p));
    if (nextHiddenPriorities.length !== filters.hiddenPriorities.length) {
      setters.setHiddenPriorities(nextHiddenPriorities);
    }
  }

  // 4. Logements masqués (0 représente "Sans logement")
  if (filters.hiddenPropertyIds.length > 0) {
    const createdPropIds = new Set<number>(createdTasks.map((t) => t.property_id ?? 0));
    const nextHiddenProps = filters.hiddenPropertyIds.filter((id) => !createdPropIds.has(id));
    if (nextHiddenProps.length !== filters.hiddenPropertyIds.length) {
      setters.setHiddenPropertyIds(nextHiddenProps);
    }
  }

  // 5. Recherche texte
  const trimmedSearch = filters.taskSearchQuery.trim().toLowerCase();
  if (trimmedSearch) {
    const allMatchSearch = createdTasks.every((t) => {
      const haystack = `${t.title || ''} ${t.description || ''} ${t.property_name || ''}`.toLowerCase();
      return haystack.includes(trimmedSearch);
    });
    if (!allMatchSearch) {
      setters.setTaskSearchQuery('');
    }
  }

  // 6. Échéance
  if (filters.taskDueState !== 'all') {
    const allMatchDue = createdTasks.every((t) => {
      if (filters.taskDueState === 'with_date') return !!t.due_date;
      if (filters.taskDueState === 'without_date') return !t.due_date;
      if (filters.taskDueState === 'overdue') return isTaskOverdue(t.due_date, t.status);
      return true;
    });
    if (!allMatchDue) {
      setters.setTaskDueState('all');
    }
  }

  // 7. Marqueurs
  if (filters.hiddenMarkers.length > 0) {
    let nextHiddenMarkers = [...filters.hiddenMarkers];
    for (const t of createdTasks) {
      if (doesTaskMatchMarkers(t, nextHiddenMarkers)) continue;
      if (t.is_starred) {
        nextHiddenMarkers = nextHiddenMarkers.filter((m) => m !== 'starred');
      } else if (t.is_unplanned) {
        nextHiddenMarkers = nextHiddenMarkers.filter((m) => m !== 'unplanned');
      } else {
        nextHiddenMarkers = nextHiddenMarkers.filter((m) => m !== 'none');
      }
    }
    if (nextHiddenMarkers.length !== filters.hiddenMarkers.length) {
      setters.setHiddenMarkers(nextHiddenMarkers);
    }
  }
}

/**
 * Variante acceptant directement un `CreatedTaskBatch`, avec repli sur les métadonnées
 * minimales du batch si le payload API ne contient pas la liste détaillée `tasks`.
 */
export function adaptTaskFiltersForBatch(
  batch: CreatedTaskBatch,
  sprintId: number,
  filters: TaskFilterSnapshot,
  currentUser: User | null,
  setters: TaskFilterSetters
): void {
  const tasksForAdapt: Task[] =
    batch.tasks && batch.tasks.length > 0
      ? batch.tasks
      : [
          {
            id: batch.ids[0] ?? 0,
            sprint_id: sprintId,
            title: '',
            status: batch.status,
            priority: 'medium',
            property_id: batch.propertyId,
            assigned_to: currentUser?.id ?? null,
          } as Task,
        ];
  adaptTaskFiltersForCreatedTasks(tasksForAdapt, filters, currentUser, setters);
}

export interface QuestionFilterSnapshot {
  userFilter: AssigneeFilter;
  searchQuery: string;
  decisionStatus: QuestionDecisionFilter;
  hasAnswers: QuestionAnswersFilter;
  answeredByMe: boolean | null;
}

export interface QuestionFilterSetters {
  setUserFilter: (next: AssigneeFilter) => void;
  setSearchQuery: (next: string) => void;
  setDecisionStatus: (next: QuestionDecisionFilter) => void;
  setHasAnswers: (next: QuestionAnswersFilter) => void;
  setAnsweredByMe: (next: boolean | null) => void;
}

/**
 * Adapte les filtres actifs des questions pour garantir que la question nouvellement créée
 * soit visible avant le déclenchement de l'animation de défilement et de mise en avant.
 */
export function adaptQuestionFiltersForCreatedQuestion(
  createdQuestion: Question,
  filters: QuestionFilterSnapshot,
  currentUser: User | null,
  setters: QuestionFilterSetters
): void {
  const currentUserId = currentUser?.id ?? null;

  // 1. Filtre associé
  const isUserVisible =
    filters.userFilter === 'all' ||
    (filters.userFilter === 'me' && currentUserId !== null && createdQuestion.user_id === currentUserId) ||
    filters.userFilter === createdQuestion.user_id;

  if (!isUserVisible) {
    if (createdQuestion.user_id) {
      setters.setUserFilter(
        createdQuestion.user_id === currentUserId ? 'me' : createdQuestion.user_id
      );
    } else {
      setters.setUserFilter('all');
    }
  }

  // 2. Statut de décision
  const decided = hasFinalDecision(createdQuestion);
  if (
    (filters.decisionStatus === 'decided' && !decided) ||
    (filters.decisionStatus === 'undecided' && decided)
  ) {
    setters.setDecisionStatus('all');
  }

  // 3. Propositions / réponses
  const answersCount = createdQuestion.answers?.length ?? 0;
  if (
    (filters.hasAnswers === 'with_answers' && answersCount === 0) ||
    (filters.hasAnswers === 'without_answers' && answersCount > 0)
  ) {
    setters.setHasAnswers('all');
  }

  // 4. Ma participation
  if (filters.answeredByMe !== null) {
    const answeredByCurrentUser =
      currentUserId !== null &&
      (createdQuestion.answers ?? []).some((a) => a.user_id === currentUserId);
    if (filters.answeredByMe !== answeredByCurrentUser) {
      setters.setAnsweredByMe(null);
    }
  }

  // 5. Recherche texte
  const trimmedSearch = filters.searchQuery.trim().toLowerCase();
  if (trimmedSearch) {
    const haystack = `${createdQuestion.title || ''} ${createdQuestion.details || ''}`.toLowerCase();
    if (!haystack.includes(trimmedSearch)) {
      setters.setSearchQuery('');
    }
  }
}
