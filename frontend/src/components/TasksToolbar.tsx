import React, { useMemo } from 'react';
import {
  User,
  Property,
  TaskFacets,
  TaskPriority,
  TaskStatus,
  TaskDueStateFilter,
  TaskMarker,
} from '../types';
import {
  AssigneeFilter,
  TASK_DUE_STATE_OPTIONS,
  TASK_MARKER_OPTIONS,
  TASK_PRIORITY_OPTIONS,
  TASK_STATUS_OPTIONS,
} from '../hooks/useTaskFilters';
import {
  TaskBoardSortKey,
  TaskListSortDir,
  TaskViewMode,
} from '../utils/cookies';
import { TASK_LIST_SORT_OPTIONS } from '../utils/taskSort';
import { AssigneeFilterDropdown } from './AssigneeFilterDropdown';
import { FilterAccordionSection, MultiFilterOption, UnifiedFilterDropdown } from './UnifiedFilterDropdown';
import { SortDropdown, SortOptionItem } from './SortDropdown';
import { ViewModeDropdown } from './ViewModeDropdown';
import { ActiveFilterChipItem, ActiveFilterChips, Button, SearchInput } from './ui';
import {
  Plus,
  Home,
  SlidersHorizontal,
  RotateCcw,
  Flag,
  CalendarClock,
  Sparkles,
  Loader2,
} from 'lucide-react';

interface TasksToolbarProps {
  currentUser: User | null;
  allUsers: User[];
  properties: Property[];
  assigneeCounts: TaskFacets['assignee_counts'];
  taskFilter: AssigneeFilter;
  onChangeTaskFilter: (filter: AssigneeFilter) => void;
  taskSearchQuery: string;
  onChangeSearchQuery: (q: string) => void;
  hiddenPropertyIds: number[];
  allPropertyFilterIds: number[];
  onToggleProperty: (id: number) => void;
  onSetHiddenProperties: (ids: number[]) => void;
  hiddenStatuses: TaskStatus[];
  onToggleStatus: (status: TaskStatus) => void;
  onSetHiddenStatuses: (statuses: TaskStatus[]) => void;
  hiddenPriorities: TaskPriority[];
  onTogglePriority: (priority: TaskPriority) => void;
  onSetHiddenPriorities: (priorities: TaskPriority[]) => void;
  taskDueState: TaskDueStateFilter;
  onChangeDueState: (state: TaskDueStateFilter) => void;
  hiddenMarkers: TaskMarker[];
  onToggleMarker: (marker: TaskMarker) => void;
  onSetHiddenMarkers: (markers: TaskMarker[]) => void;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  taskViewMode: TaskViewMode;
  onChangeViewMode: (mode: TaskViewMode) => void;
  boardSortBy: TaskBoardSortKey;
  boardSortDir: TaskListSortDir;
  onSelectBoardSort: (key: TaskBoardSortKey, forcedDir?: TaskListSortDir) => void;
  onToggleBoardSortDir: () => void;
  isRefreshing?: boolean;
  isReadOnly: boolean;
  onAddNewTask: () => void;
}

const STATUS_OPTIONS: MultiFilterOption<TaskStatus>[] = TASK_STATUS_OPTIONS.map((s) => ({
  id: s.id,
  label: s.label,
  dotClass: s.dotClass,
}));

const PRIORITY_OPTIONS: MultiFilterOption<TaskPriority>[] = TASK_PRIORITY_OPTIONS.map((p) => ({
  id: p.id,
  label: p.label,
  dotClass: p.dotClass,
}));

const DUE_OPTIONS: MultiFilterOption<TaskDueStateFilter>[] = TASK_DUE_STATE_OPTIONS.map((d) => ({
  id: d.id,
  label: d.label,
}));

const MARKER_OPTIONS: MultiFilterOption<TaskMarker>[] = TASK_MARKER_OPTIONS.map((m) => ({
  id: m.id,
  label: m.label,
  dotClass: m.dotClass,
}));

const BOARD_SORT_OPTIONS: SortOptionItem<TaskBoardSortKey>[] = [
  { id: 'position', label: 'Ordre manuel' },
  ...TASK_LIST_SORT_OPTIONS,
  { id: 'updated_at', label: 'Dernière modification' },
];

const ALL_STATUS_IDS = TASK_STATUS_OPTIONS.map((s) => s.id);
const ALL_PRIORITY_IDS = TASK_PRIORITY_OPTIONS.map((p) => p.id);
const ALL_MARKER_IDS = TASK_MARKER_OPTIONS.map((m) => m.id);

export const TasksToolbar: React.FC<TasksToolbarProps> = React.memo(({
  currentUser,
  allUsers,
  properties,
  assigneeCounts,
  taskFilter,
  onChangeTaskFilter,
  taskSearchQuery,
  onChangeSearchQuery,
  hiddenPropertyIds,
  allPropertyFilterIds,
  onToggleProperty,
  onSetHiddenProperties,
  hiddenStatuses,
  onToggleStatus,
  onSetHiddenStatuses,
  hiddenPriorities,
  onTogglePriority,
  onSetHiddenPriorities,
  taskDueState,
  onChangeDueState,
  hiddenMarkers,
  onToggleMarker,
  onSetHiddenMarkers,
  hasActiveFilters,
  onResetFilters,
  taskViewMode,
  onChangeViewMode,
  boardSortBy,
  boardSortDir,
  onSelectBoardSort,
  onToggleBoardSortDir,
  isRefreshing = false,
  isReadOnly,
  onAddNewTask
}) => {

  const propertyOptions = useMemo<MultiFilterOption<number>[]>(
    () => [
      { id: 0, label: 'Sans logement', dotClass: 'bg-slate-500' },
      ...properties.map((p) => ({
        id: p.id,
        label: Number(p.is_active) === 0 ? `${p.name} (désactivé)` : p.name,
        dotColor: p.color || '#007AFF',
      })),
    ],
    [properties]
  );

  const filterSections = useMemo<FilterAccordionSection<any>[]>(
    () => [
      {
        id: 'statuses',
        title: 'Statuts',
        icon: <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--cdh-text-tertiary)] shrink-0" strokeWidth={2} />,
        options: STATUS_OPTIONS,
        hiddenIds: hiddenStatuses,
        onToggle: onToggleStatus,
        onSelectAll: () => onSetHiddenStatuses([]),
        onSelectNone: () => onSetHiddenStatuses(ALL_STATUS_IDS),
      },
      {
        id: 'priorities',
        title: 'Priorités',
        icon: <Flag className="w-3.5 h-3.5 text-[var(--cdh-text-tertiary)] shrink-0" strokeWidth={2} />,
        options: PRIORITY_OPTIONS,
        hiddenIds: hiddenPriorities,
        onToggle: onTogglePriority,
        onSelectAll: () => onSetHiddenPriorities([]),
        onSelectNone: () => onSetHiddenPriorities(ALL_PRIORITY_IDS),
      },
      {
        id: 'properties',
        title: 'Logements',
        icon: <Home className="w-3.5 h-3.5 text-[var(--cdh-text-tertiary)] shrink-0" strokeWidth={2} />,
        options: propertyOptions,
        hiddenIds: hiddenPropertyIds,
        onToggle: onToggleProperty,
        onSelectAll: () => onSetHiddenProperties([]),
        onSelectNone: () => onSetHiddenProperties(allPropertyFilterIds),
      },
      {
        id: 'due_state',
        title: 'Échéance',
        mode: 'single',
        icon: <CalendarClock className="w-3.5 h-3.5 text-[var(--cdh-text-tertiary)] shrink-0" strokeWidth={2} />,
        options: DUE_OPTIONS,
        selectedValue: taskDueState,
        defaultValue: 'all',
        onSelectSingle: onChangeDueState,
      },
      {
        id: 'markers',
        title: 'Marqueurs',
        icon: <Sparkles className="w-3.5 h-3.5 text-[var(--cdh-text-tertiary)] shrink-0" strokeWidth={2} />,
        options: MARKER_OPTIONS,
        hiddenIds: hiddenMarkers,
        onToggle: onToggleMarker,
        onSelectAll: () => onSetHiddenMarkers([]),
        onSelectNone: () => onSetHiddenMarkers(ALL_MARKER_IDS),
      },
    ],
    [
      hiddenStatuses,
      onToggleStatus,
      onSetHiddenStatuses,
      hiddenPriorities,
      onTogglePriority,
      onSetHiddenPriorities,
      propertyOptions,
      hiddenPropertyIds,
      onToggleProperty,
      onSetHiddenProperties,
      allPropertyFilterIds,
      taskDueState,
      onChangeDueState,
      hiddenMarkers,
      onToggleMarker,
      onSetHiddenMarkers,
    ]
  );

  const isBoardView = taskViewMode !== 'list';

  const activeChips = useMemo<ActiveFilterChipItem[]>(() => {
    const chips: ActiveFilterChipItem[] = [];
    const trimmed = taskSearchQuery.trim();
    if (trimmed) {
      chips.push({
        id: 'search',
        label: `« ${trimmed} »`,
        onRemove: () => onChangeSearchQuery(''),
      });
    }

    if (hiddenStatuses.length > 0 && hiddenStatuses.length <= 2) {
      hiddenStatuses.forEach((st) => {
        const meta = TASK_STATUS_OPTIONS.find((s) => s.id === st);
        chips.push({
          id: `status-${st}`,
          label: `Sans ${meta?.label || st}`,
          dotClass: meta?.dotClass,
          onRemove: () => onToggleStatus(st),
        });
      });
    } else if (hiddenStatuses.length >= 3) {
      chips.push({
        id: 'statuses-group',
        label: `Statuts filtrés (${ALL_STATUS_IDS.length - hiddenStatuses.length}/${ALL_STATUS_IDS.length})`,
        onRemove: () => onSetHiddenStatuses([]),
      });
    }

    if (hiddenPriorities.length > 0 && hiddenPriorities.length <= 2) {
      hiddenPriorities.forEach((pr) => {
        const meta = TASK_PRIORITY_OPTIONS.find((p) => p.id === pr);
        chips.push({
          id: `prio-${pr}`,
          label: `Sans prio : ${meta?.label || pr}`,
          dotClass: meta?.dotClass,
          onRemove: () => onTogglePriority(pr),
        });
      });
    } else if (hiddenPriorities.length >= 3) {
      chips.push({
        id: 'prios-group',
        label: `Priorités filtrées (${ALL_PRIORITY_IDS.length - hiddenPriorities.length}/${ALL_PRIORITY_IDS.length})`,
        onRemove: () => onSetHiddenPriorities([]),
      });
    }

    if (hiddenPropertyIds.length > 0 && hiddenPropertyIds.length <= 2) {
      hiddenPropertyIds.forEach((pid) => {
        const opt = propertyOptions.find((p) => p.id === pid);
        chips.push({
          id: `prop-${pid}`,
          label: `Sans ${opt?.label || 'logement'}`,
          dotColor: opt?.dotColor,
          dotClass: opt?.dotClass,
          onRemove: () => onToggleProperty(pid),
        });
      });
    } else if (hiddenPropertyIds.length >= 3) {
      const visibleCount = Math.max(0, allPropertyFilterIds.length - hiddenPropertyIds.length);
      chips.push({
        id: 'props-group',
        label: `${visibleCount}/${allPropertyFilterIds.length} logements`,
        onRemove: () => onSetHiddenProperties([]),
      });
    }

    if (taskDueState !== 'all') {
      const dueMeta = TASK_DUE_STATE_OPTIONS.find((d) => d.id === taskDueState);
      chips.push({
        id: 'due-state',
        label: dueMeta?.label || taskDueState,
        onRemove: () => onChangeDueState('all'),
      });
    }

    if (hiddenMarkers.length === 1) {
      const hidden = hiddenMarkers[0];
      if (hidden === 'none') {
        chips.push({
          id: 'marker-no-none',
          label: 'Avec marqueur uniquement',
          dotClass: 'bg-slate-400',
          onRemove: () => onToggleMarker('none'),
        });
      } else if (hidden === 'starred') {
        chips.push({
          id: 'marker-no-starred',
          label: 'Sans prioritaires',
          dotClass: 'bg-amber-500',
          onRemove: () => onToggleMarker('starred'),
        });
      } else {
        chips.push({
          id: 'marker-no-unplanned',
          label: 'Sans hors réunion',
          dotClass: 'bg-sky-500',
          onRemove: () => onToggleMarker('unplanned'),
        });
      }
    } else if (hiddenMarkers.length === 2) {
      const visible = ALL_MARKER_IDS.find((m) => !hiddenMarkers.includes(m));
      if (visible === 'starred') {
        chips.push({
          id: 'marker-only-starred',
          label: 'Prioritaires uniquement',
          dotClass: 'bg-amber-500',
          onRemove: () => onSetHiddenMarkers([]),
        });
      } else if (visible === 'unplanned') {
        chips.push({
          id: 'marker-only-unplanned',
          label: 'Hors réunion uniquement',
          dotClass: 'bg-sky-500',
          onRemove: () => onSetHiddenMarkers([]),
        });
      } else if (visible === 'none') {
        chips.push({
          id: 'marker-only-none',
          label: 'Sans marqueur uniquement',
          dotClass: 'bg-slate-400',
          onRemove: () => onSetHiddenMarkers([]),
        });
      }
    } else if (hiddenMarkers.length >= 3) {
      chips.push({
        id: 'markers-group',
        label: 'Marqueurs filtrés (0/3)',
        onRemove: () => onSetHiddenMarkers([]),
      });
    }

    return chips;
  }, [
    taskSearchQuery,
    onChangeSearchQuery,
    hiddenStatuses,
    onToggleStatus,
    onSetHiddenStatuses,
    hiddenPriorities,
    onTogglePriority,
    onSetHiddenPriorities,
    hiddenPropertyIds,
    propertyOptions,
    allPropertyFilterIds.length,
    onToggleProperty,
    onSetHiddenProperties,
    taskDueState,
    onChangeDueState,
    hiddenMarkers,
    onToggleMarker,
    onSetHiddenMarkers,
  ]);

  return (
    <div className="space-y-1.5 shrink-0">
      <div className="relative z-20 cdh-glass-chrome px-2.5 py-2 sm:px-3 sm:py-2 rounded-cdh-xl flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0 lg:flex-1 lg:max-w-xs xl:max-w-sm">
        <div className="relative flex-1 min-w-0">
          <SearchInput
            value={taskSearchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            onClear={() => onChangeSearchQuery('')}
            placeholder="Rechercher…"
            className="w-full min-w-0"
          />
          {isRefreshing && (
            <Loader2
              className="w-3.5 h-3.5 animate-spin text-[var(--cdh-accent)] absolute right-8 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={2.25}
              aria-hidden="true"
            />
          )}
        </div>

        {!isReadOnly && currentUser?.role !== 'read' && (
          <Button
            variant="primary"
            size="sm"
            onClick={onAddNewTask}
            leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={2.25} />}
            className="lg:hidden shrink-0"
          >
            Tâche
          </Button>
        )}
      </div>

      <div className="flex items-center justify-between lg:justify-end gap-1 sm:gap-2 shrink-0 flex-nowrap min-w-0">
        <AssigneeFilterDropdown
          value={taskFilter}
          onChange={onChangeTaskFilter}
          currentUser={currentUser}
          allUsers={allUsers}
          assigneeCounts={assigneeCounts}
        />

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <UnifiedFilterDropdown
            label="Filtres"
            align="right"
            title="Filtrer par statut, priorité, logement ou échéance"
            sections={filterSections}
          />

          {isBoardView && (
            <SortDropdown
              value={boardSortBy}
              direction={boardSortDir}
              options={BOARD_SORT_OPTIONS}
              defaultSortBy="position"
              defaultSortDir="asc"
              onSelectSort={(key) => onSelectBoardSort(key)}
              onToggleDir={onToggleBoardSortDir}
              popoverTitle="Trier chaque colonne"
              popoverAriaLabel="Trier les colonnes"
              ariaLabelPrefix="Tri des colonnes"
            />
          )}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              aria-label="Réinitialiser les filtres"
              title="Réinitialiser les filtres"
              className="w-[38px] h-[38px] sm:w-[34px] sm:h-[34px] rounded-cdh-md flex items-center justify-center text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control)] transition-colors cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
          )}

          <ViewModeDropdown
            value={taskViewMode}
            onChange={onChangeViewMode}
            align="right"
          />
        </div>

        {!isReadOnly && currentUser?.role !== 'read' && (
          <Button
            variant="primary"
            size="sm"
            onClick={onAddNewTask}
            leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={2.25} />}
            className="hidden lg:inline-flex shrink-0"
          >
            <span className="hidden xl:inline">Nouvelle tâche</span>
            <span className="xl:hidden">Tâche</span>
          </Button>
        )}
      </div>
      </div>

      <ActiveFilterChips chips={activeChips} onResetAll={onResetFilters} />
    </div>
  );
});

TasksToolbar.displayName = 'TasksToolbar';
