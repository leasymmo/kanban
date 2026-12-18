import React, { Suspense, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  User,
  Sprint,
  Task,
  Question,
  Property,
  TaskStatus,
  SprintDetailsPayload,
  VoiceDraftPayload,
  VoiceDraftResponse,
} from './types';
import { api, isAbortError, isNetworkError, setUnauthorizedHandler } from './api/client';
import { useTheme } from './contexts/ThemeContext';
import { useToast } from './contexts/ToastContext';
import { useTaskFilters } from './hooks/useTaskFilters';
import { useSprintListPrefs } from './hooks/useSprintListPrefs';
import { usePaginatedTasks } from './hooks/usePaginatedTasks';
import { usePaginatedQuestions } from './hooks/usePaginatedQuestions';
import { EMPTY_MEETING_SUMMARY, useMeetingData } from './hooks/useMeetingData';
import { QuestionStoreAdapter, useSprintQuestions } from './hooks/useSprintQuestions';
import { TaskStoreAdapter, useSprintTasks } from './hooks/useSprintTasks';
import {
  getLastUserId,
  getUserPreferences,
  saveLastUserId,
  saveUserPreferences,
  TaskViewMode,
} from './utils/cookies';
import {
  buildQuestionCriteriaFromPrefs,
  buildSprintDetailsRequestParams,
  TaskQueryCriteria,
} from './utils/paginationParams';
import {
  CreatedQuestionBatch,
  CreatedTaskBatch,
  scheduleTaskMotionFeedback,
  scrollContainersAndHighlightTasks,
} from './utils/taskMotion';
import {
  adaptQuestionFiltersForCreatedQuestion,
  adaptTaskFiltersForBatch,
  adaptTaskFiltersForCreatedTasks,
} from './utils/createdFilterAdapt';
import { AppNotification, useNotifications } from './hooks/useNotifications';
import { useCreatedBatchFocus, useCreatedBatchState } from './hooks/useCreatedBatchFocus';
import { installModalInputHorizontalSwipe } from './utils/mobileInputPan';
import { Navbar } from './components/Navbar';
import { NotificationCenter } from './components/NotificationCenter';
import { TasksTab } from './components/TasksTab';
import { CrystalControlDock } from './components/dock/CrystalControlDock';
import { usePrismTabStage } from './components/dock/dockMotion';
import {
  playSound,
  resolveUserSoundPrefs,
  soundSystem,
} from './audio/soundSystem';
import { useVoiceAssistant } from './hooks/useVoiceAssistant';
import { useMediaQuery } from './hooks/useMediaQuery';
import { AlertCircle } from 'lucide-react';
import { DashboardSkeleton } from './components/ui';

const LoginPage = React.lazy(() =>
  import('./components/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const QuestionsView = React.lazy(() =>
  import('./components/QuestionsView').then((m) => ({ default: m.QuestionsView }))
);
const MeetingView = React.lazy(() =>
  import('./components/MeetingView').then((m) => ({ default: m.MeetingView }))
);
const loadTaskModal = () => import('./components/TaskModal');
const loadMeetingQuickTaskModal = () => import('./components/MeetingQuickTaskModal');

const TaskModal = React.lazy(() =>
  loadTaskModal().then((m) => ({ default: m.TaskModal }))
);
const CloseSprintModal = React.lazy(() =>
  import('./components/CloseSprintModal').then((m) => ({ default: m.CloseSprintModal }))
);
const MeetingQuickTaskModal = React.lazy(() =>
  loadMeetingQuickTaskModal().then((m) => ({ default: m.MeetingQuickTaskModal }))
);
const QuestionModal = React.lazy(() =>
  import('./components/QuestionModal').then((m) => ({ default: m.QuestionModal }))
);
const AdminPanelModal = React.lazy(() =>
  import('./components/AdminPanelModal').then((m) => ({ default: m.AdminPanelModal }))
);
const SettingsModal = React.lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const CommandPaletteModal = React.lazy(() =>
  import('./components/CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal }))
);

function sortProperties(list: Property[]): Property[] {
  return list.toSorted(
    (a, b) =>
      Number(b.is_active) - Number(a.is_active) ||
      (a.position ?? 0) - (b.position ?? 0) ||
      a.name.localeCompare(b.name)
  );
}

const ViewLoadingFallback: React.FC = () => <DashboardSkeleton tab="questions" />;

export const App: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const { showToast, showSuccessToast, showErrorToast, setHasBottomDock } = useToast();

  useEffect(() => installModalInputHorizontalSwipe(), []);

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [currentSprintId, setCurrentSprintId] = useState<number | null>(null);
  const [isReadOnly, setIsReadOnly] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    if (isLoading || !currentUser) return;
    const preload = () => {
      loadTaskModal().catch(() => {});
      loadMeetingQuickTaskModal().catch(() => {});
    };
    if (typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(preload, { timeout: 2500 });
      return () => window.cancelIdleCallback(idleId);
    }
    const timerId = window.setTimeout(preload, 1200);
    return () => window.clearTimeout(timerId);
  }, [isLoading, currentUser]);
  const [apiError, setApiError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'tasks' | 'questions' | 'meeting'>('tasks');
  const { stageRef: tabStageRef, prepareTabChange } = usePrismTabStage(activeTab);
  const [lastCreatedBatch, setLastCreatedBatch, consumeLastCreatedBatch] =
    useCreatedBatchState<CreatedTaskBatch>();
  const [lastCreatedQuestionBatch, setLastCreatedQuestionBatch, consumeLastCreatedQuestionBatch] =
    useCreatedBatchState<CreatedQuestionBatch>();

  const initialHintUserId = useMemo(() => getLastUserId(), []);
  const [taskViewMode, setTaskViewModeState] = useState<TaskViewMode>(() => {
    if (!initialHintUserId) return 'kanban';
    return getUserPreferences(initialHintUserId).taskViewMode ?? 'kanban';
  });
  const [hideEmptyProperties, setHideEmptyProperties] = useState<boolean>(() => {
    if (!initialHintUserId) return true;
    return getUserPreferences(initialHintUserId).hideEmptyProperties ?? true;
  });

  const loadedPrefsUserIdRef = useRef<number | null>(initialHintUserId);
  useEffect(() => {
    const uid = currentUser?.id ?? null;
    if (!uid || loadedPrefsUserIdRef.current === uid) return;
    loadedPrefsUserIdRef.current = uid;
    const prefs = getUserPreferences(uid);
    setTaskViewModeState(prefs.taskViewMode ?? 'kanban');
    setHideEmptyProperties(prefs.hideEmptyProperties ?? true);
  }, [currentUser?.id]);

  const handleChangeViewMode = useCallback(
    (mode: TaskViewMode) => {
      setTaskViewModeState(mode);
      if (currentUser?.id) {
        saveUserPreferences(currentUser.id, { taskViewMode: mode });
      }
    },
    [currentUser?.id]
  );

  const handleToggleHideEmptyProperties = useCallback(() => {
    setHideEmptyProperties((prev) => {
      const next = !prev;
      if (currentUser?.id) {
        saveUserPreferences(currentUser.id, { hideEmptyProperties: next });
      }
      return next;
    });
  }, [currentUser?.id]);

  const currentUserRef = useRef<User | null>(currentUser);
  currentUserRef.current = currentUser;
  const activeTabRef = useRef<'tasks' | 'questions' | 'meeting'>(activeTab);
  activeTabRef.current = activeTab;
  const sprintsRef = useRef<Sprint[]>(sprints);
  sprintsRef.current = sprints;
  const currentSprintIdRef = useRef<number | null>(currentSprintId);
  currentSprintIdRef.current = currentSprintId;
  const sprintReqIdRef = useRef(0);
  const sprintAbortRef = useRef<AbortController | null>(null);
  const crossTabModalTimerRef = useRef<number | null>(null);
  const tabSwitchTimerRef = useRef<number | null>(null);
  const pendingTabRef = useRef<'tasks' | 'questions' | 'meeting' | null>(null);

  // Modales
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [taskModalInitialStatus, setTaskModalInitialStatus] = useState<TaskStatus>('todo');
  const [taskModalInitialPropertyId, setTaskModalInitialPropertyId] = useState<number | null>(null);
  const [taskModalInitialAssignedTo, setTaskModalInitialAssignedTo] = useState<number | null | undefined>(undefined);
  const [taskModalCreationSource, setTaskModalCreationSource] = useState<'tasks' | 'meeting'>('tasks');
  const [isCloseSprintModalOpen, setIsCloseSprintModalOpen] = useState(false);
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isMeetingQuickModalOpen, setIsMeetingQuickModalOpen] = useState(false);
  const [editingPendingTask, setEditingPendingTask] = useState<Task | null>(null);
  const [isQuestionModalOpen, setIsQuestionModalOpen] = useState(false);
  const [editingMeetingQuestion, setEditingMeetingQuestion] = useState<Question | null>(null);
  const [aiSimilarityAvailable, setAiSimilarityAvailable] = useState(false);
  const [voiceTaskDraft, setVoiceTaskDraft] = useState<{
    draft: VoiceDraftPayload;
    transcript: string;
  } | null>(null);
  const [voiceQuickTaskDraft, setVoiceQuickTaskDraft] = useState<{
    draft: VoiceDraftPayload;
    transcript: string;
  } | null>(null);
  const [voiceQuestionDraft, setVoiceQuestionDraft] = useState<{
    draft: VoiceDraftPayload;
    transcript: string;
  } | null>(null);

  // Filtres & préférences de tri des tâches
  const taskFilters = useTaskFilters(properties, currentUser);
  const listPrefs = useSprintListPrefs(currentUser);

  const taskCriteria = useMemo(
    () => ({
      taskFilter: taskFilters.taskFilter,
      search: taskFilters.taskSearchQuery,
      hiddenStatuses: taskFilters.hiddenStatuses,
      hiddenPriorities: taskFilters.hiddenPriorities,
      hiddenPropertyIds: taskFilters.hiddenPropertyIds,
      dueState: taskFilters.taskDueState,
      hiddenMarkers: taskFilters.hiddenMarkers,
      hideEmptyProperties,
      listSortBy: listPrefs.sortBy,
      listSortDir: listPrefs.sortDir,
      boardSortBy: listPrefs.boardSortBy,
      boardSortDir: listPrefs.boardSortDir,
    }),
    [
      taskFilters.taskFilter,
      taskFilters.taskSearchQuery,
      taskFilters.hiddenStatuses,
      taskFilters.hiddenPriorities,
      taskFilters.hiddenPropertyIds,
      taskFilters.taskDueState,
      taskFilters.hiddenMarkers,
      hideEmptyProperties,
      listPrefs.sortBy,
      listPrefs.sortDir,
      listPrefs.boardSortBy,
      listPrefs.boardSortDir,
    ]
  );

  // Store paginé des tâches (Vue Kanban / Logements / Tableau)
  const paginatedTasks = usePaginatedTasks({
    sprintId: currentSprintId,
    viewMode: taskViewMode,
    criteria: taskCriteria,
    enabled: !!currentUser && !!currentSprintId && activeTab === 'tasks',
    onError: showErrorToast,
  });

  // Store paginé des questions (Onglet Questions)
  const paginatedQuestions = usePaginatedQuestions({
    sprintId: currentSprintId,
    currentUser,
    enabled: !!currentUser && !!currentSprintId && activeTab === 'questions',
    onError: showErrorToast,
  });

  // Store paginé de la vue Réunion (chargé uniquement quand l'onglet Réunion est actif)
  const meetingData = useMeetingData({
    sprintId: currentSprintId,
    enabled: !!currentUser && !!currentSprintId && activeTab === 'meeting',
    onError: showErrorToast,
  });

  const notificationsFeed = useNotifications({
    currentUser,
    allUsers,
    currentSprintId,
    enabled: !isLoading && !apiError && !!currentUser && !!currentSprintId,
  });

  // Refs vers les stores paginés et filtres afin de garder des callbacks de cycle de vie strictement stables
  const taskFiltersRef = useRef(taskFilters);
  taskFiltersRef.current = taskFilters;
  const paginatedTasksRef = useRef(paginatedTasks);
  paginatedTasksRef.current = paginatedTasks;
  const paginatedQuestionsRef = useRef(paginatedQuestions);
  paginatedQuestionsRef.current = paginatedQuestions;
  const meetingDataRef = useRef(meetingData);
  meetingDataRef.current = meetingData;
  const notificationsFeedRef = useRef(notificationsFeed);
  notificationsFeedRef.current = notificationsFeed;

  const buildCurrentTaskCriteria = useCallback(
    (sprintId: number, userId: number | null): TaskQueryCriteria => {
      const prefs = userId ? getUserPreferences(userId) : {};
      return {
        sprintId,
        viewMode: prefs.taskViewMode ?? 'kanban',
        taskFilter: prefs.taskFilter ?? 'me',
        search: prefs.taskSearchQuery ?? '',
        hiddenStatuses: prefs.hiddenStatuses ?? [],
        hiddenPriorities: prefs.hiddenPriorities ?? [],
        hiddenPropertyIds: prefs.hiddenPropertyIds ?? [],
        dueState: prefs.taskDueState ?? 'all',
        hiddenMarkers: prefs.hiddenMarkers ?? [],
        hideEmptyProperties: prefs.hideEmptyProperties ?? true,
        listSortBy: prefs.taskListSortBy ?? 'priority',
        listSortDir: prefs.taskListSortDir ?? 'asc',
        boardSortBy: prefs.taskBoardSortBy ?? 'position',
        boardSortDir: prefs.taskBoardSortDir ?? 'asc',
      };
    },
    []
  );

  const applySprintDetailsPayload = useCallback(
    (details: SprintDetailsPayload, prefUserId: number | null, matchedHintUser: boolean) => {
      setIsReadOnly(details.is_read_only);
      meetingDataRef.current.setMeetingSummary(details.meeting_summary || EMPTY_MEETING_SUMMARY);
      meetingDataRef.current.reloadIfActive();

      if (matchedHintUser) {
        paginatedTasksRef.current.hydrateFromServerPayload(
          details.tasks_page,
          buildCurrentTaskCriteria(details.sprint.id, prefUserId)
        );
        paginatedQuestionsRef.current.hydrateFromServerPayload(
          details.questions_page,
          buildQuestionCriteriaFromPrefs(prefUserId, details.sprint.id)
        );
      } else {
        paginatedTasksRef.current.resetStore();
        paginatedQuestionsRef.current.resetStore();
      }
    },
    [buildCurrentTaskCriteria]
  );

  const loadSprintDetails = useCallback(
    async (sprintId: number) => {
      sprintAbortRef.current?.abort();
      const controller = new AbortController();
      sprintAbortRef.current = controller;
      const reqId = ++sprintReqIdRef.current;

      try {
        const uid = currentUserRef.current?.id ?? null;
        const reqParams = buildSprintDetailsRequestParams(uid, sprintId);
        const details = await api.getSprintDetails(sprintId, reqParams, controller.signal);
        if (reqId !== sprintReqIdRef.current || !details.success) return;
        applySprintDetailsPayload(details, uid, true);
      } catch (err: any) {
        if (isAbortError(err) || reqId !== sprintReqIdRef.current) return;
        console.error('Erreur chargement sprint :', err);
        const sprint = sprintsRef.current.find((s) => s.id === sprintId);
        setIsReadOnly(sprint?.status === 'closed' && currentUserRef.current?.role !== 'admin');
        if (!isNetworkError(err)) {
          showErrorToast(err?.message || 'Impossible de charger les détails du sprint.');
        }
      }
    },
    [applySprintDetailsPayload, showErrorToast]
  );

  const taskStoreAdapter = useMemo<TaskStoreAdapter>(
    () => ({
      findTask: (taskId) =>
        paginatedTasksRef.current.findLoadedTask(taskId) ??
        meetingDataRef.current.allMeetingTasks.find((t) => t.id === taskId) ??
        meetingDataRef.current.softDeletedTasks.find((t) => t.id === taskId),
      findTaskBySubtaskId: (subtaskId) =>
        paginatedTasksRef.current.loadedTasks.find((t) =>
          (t.subtasks || []).some((st) => st.id === subtaskId)
        ) ??
        meetingDataRef.current.allMeetingTasks.find((t) =>
          (t.subtasks || []).some((st) => st.id === subtaskId)
        ),
      patchTask: (taskId, updater) => {
        paginatedTasksRef.current.patchTaskInStore(taskId, updater);
        meetingDataRef.current.patchMeetingTask(taskId, updater);
      },
      moveTask: (opts) => {
        paginatedTasksRef.current.moveTaskOptimistic(opts);
        meetingDataRef.current.patchMeetingTask(opts.taskId, (t) => ({
          ...t,
          ...(opts.targetStatus !== undefined ? { status: opts.targetStatus } : {}),
          ...(opts.targetPropertyId !== undefined
            ? { property_id: opts.targetPropertyId, ...opts.propertyPatch }
            : {}),
        }));
      },
      insertCreatedTasks: (createdTasks) => {
        paginatedTasksRef.current.insertCreatedTasks(createdTasks);
        meetingDataRef.current.insertMeetingTasks(createdTasks);
      },
      removeTask: (taskId) => {
        paginatedTasksRef.current.removeTaskFromStore(taskId);
        meetingDataRef.current.removeMeetingTask(taskId);
      },
      removeSoftDeletedTask: (taskId) => {
        meetingDataRef.current.removeSoftDeletedTask(taskId);
      },
      markTasksStale: () => {
        paginatedTasksRef.current.markStale();
      },
      refreshFacets: () => paginatedTasksRef.current.refreshFacetsSilently(),
      refreshSummary: () => {
        notificationsFeedRef.current.refresh();
        return meetingDataRef.current.refreshSummary(currentSprintIdRef.current ?? undefined);
      },
      onCreatedBatch: (batch) => {
        if (activeTabRef.current === 'tasks') {
          adaptTaskFiltersForBatch(
            batch,
            currentSprintIdRef.current ?? 0,
            taskFiltersRef.current,
            currentUserRef.current,
            taskFiltersRef.current
          );
        }
        setLastCreatedBatch(batch);
      },
      fallbackReload: async () => {
        await Promise.all([
          paginatedTasksRef.current.reloadCurrentView(),
          meetingDataRef.current.refreshSummary(currentSprintIdRef.current ?? undefined),
        ]);
        meetingDataRef.current.reloadIfActive();
      },
    }),
    []
  );

  const {
    saveTask,
    updateTaskStatus,
    quickUpdateTask,
    reorderKanbanTask,
    moveTaskProperty,
    assignTask,
    deleteTask,
    restoreDeletedTask,
    requeueDeletedTask,
    toggleSubtask,
    toggleStar,
  } = useSprintTasks({
    currentSprintId,
    isSprintClosed: (sprints.find((s) => s.id === currentSprintId) || sprints[0])?.status === 'closed',
    currentUser,
    allUsers,
    properties,
    store: taskStoreAdapter,
    onSuccess: showSuccessToast,
    onError: showErrorToast,
  });

  const questionStoreAdapter = useMemo<QuestionStoreAdapter>(
    () => ({
      findQuestion: (qId) =>
        paginatedQuestionsRef.current.questions.find((q) => q.id === qId) ??
        meetingDataRef.current.meetingQuestions.find((q) => q.id === qId),
      patchQuestion: (qId, updater) => {
        paginatedQuestionsRef.current.patchQuestionInStore(qId, updater);
        meetingDataRef.current.patchMeetingQuestion(qId, updater);
      },
      insertCreatedQuestion: (created) => {
        paginatedQuestionsRef.current.insertCreatedQuestion(created, currentUserRef.current?.id);
        meetingDataRef.current.insertMeetingQuestion(created);
      },
      removeQuestion: (qId) => {
        paginatedQuestionsRef.current.removeQuestionFromStore(qId);
        meetingDataRef.current.removeMeetingQuestion(qId);
      },
      refreshFacets: () => paginatedQuestionsRef.current.refreshFacetsSilently(),
      refreshSummary: () => {
        notificationsFeedRef.current.refresh();
        return meetingDataRef.current.refreshSummary(currentSprintIdRef.current ?? undefined);
      },
      onCreatedQuestion: (created) => {
        if (activeTabRef.current === 'questions') {
          adaptQuestionFiltersForCreatedQuestion(
            created,
            paginatedQuestionsRef.current,
            currentUserRef.current,
            paginatedQuestionsRef.current
          );
        }
        if (activeTabRef.current === 'questions' || activeTabRef.current === 'meeting') {
          setLastCreatedQuestionBatch({ ids: [created.id], seq: Date.now() });
        }
      },
      fallbackReload: async () => {
        await Promise.all([
          paginatedQuestionsRef.current.reloadCurrent(),
          meetingDataRef.current.refreshSummary(currentSprintIdRef.current ?? undefined),
        ]);
        meetingDataRef.current.reloadIfActive();
      },
    }),
    []
  );

  const {
    handleAddQuestion,
    handleUpdateQuestion,
    handleDeleteQuestion,
    handleAddAnswer,
    handleUpdateAnswer,
    handleDeleteAnswer,
    handleSetQuestionDecision,
  } = useSprintQuestions({
    currentSprintId,
    currentUser,
    allUsers,
    store: questionStoreAdapter,
    onSuccess: showSuccessToast,
    onError: showErrorToast,
  });

  const clearCrossTabTimer = useCallback(() => {
    if (crossTabModalTimerRef.current !== null) {
      window.clearTimeout(crossTabModalTimerRef.current);
      crossTabModalTimerRef.current = null;
    }
  }, []);

  const clearTabSwitchTimer = useCallback(() => {
    if (tabSwitchTimerRef.current !== null) {
      window.clearTimeout(tabSwitchTimerRef.current);
      tabSwitchTimerRef.current = null;
    }
    pendingTabRef.current = null;
  }, []);

  const resetWorkspaceState = useCallback(() => {
    clearCrossTabTimer();
    clearTabSwitchTimer();
    sprintAbortRef.current?.abort();
    sprintReqIdRef.current += 1;
    setCurrentUser(null);
    setProperties([]);
    setSprints([]);
    setCurrentSprintId(null);
    setIsReadOnly(false);
    setApiError(null);
    setLastCreatedBatch(null);
    setLastCreatedQuestionBatch(null);
    setIsTaskModalOpen(false);
    setEditingTask(null);
    setIsCloseSprintModalOpen(false);
    setIsAdminPanelOpen(false);
    setIsSettingsOpen(false);
    setIsMeetingQuickModalOpen(false);
    setEditingPendingTask(null);
    setIsQuestionModalOpen(false);
    setEditingMeetingQuestion(null);
    setAiSimilarityAvailable(false);
    setVoiceTaskDraft(null);
    setVoiceQuickTaskDraft(null);
    setVoiceQuestionDraft(null);
    paginatedTasksRef.current.resetStore();
    paginatedQuestionsRef.current.resetStore();
    meetingDataRef.current.resetStore();
  }, [clearCrossTabTimer, clearTabSwitchTimer]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (currentUserRef.current) {
        saveLastUserId(null);
        resetWorkspaceState();
        showErrorToast('Session expirée. Veuillez vous reconnecter.');
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [resetWorkspaceState, showErrorToast]);

  useEffect(() => {
    return () => {
      clearCrossTabTimer();
      clearTabSwitchTimer();
    };
  }, [clearCrossTabTimer, clearTabSwitchTimer]);

  const applyBootstrapPayload = useCallback(
    (boot: Awaited<ReturnType<typeof api.bootstrap>>, hintUserIdUsed: number | null) => {
      if (boot.users && boot.users.length > 0) {
        setAllUsers(boot.users);
      }

      if (!boot.authenticated || !boot.user) {
        setCurrentUser(null);
        return false;
      }

      saveLastUserId(boot.user.id);
      setCurrentUser(boot.user);
      const userPrefs = getUserPreferences(boot.user.id);
      setActiveTab(userPrefs.activeTab ?? 'tasks');
      setProperties(boot.properties ?? []);
      setSprints(boot.sprints ?? []);
      setAiSimilarityAvailable(Boolean(boot.ai_similarity_available));

      if (boot.sprint_details) {
        setCurrentSprintId(boot.sprint_details.sprint.id);
        applySprintDetailsPayload(
          boot.sprint_details,
          boot.user.id,
          hintUserIdUsed === boot.user.id
        );
      } else {
        setCurrentSprintId(null);
        setIsReadOnly(false);
        paginatedTasksRef.current.resetStore();
        paginatedQuestionsRef.current.resetStore();
        meetingDataRef.current.resetStore();
      }
      return true;
    },
    [applySprintDetailsPayload]
  );

  const loadInitialData = useCallback(async () => {
    setIsLoading(true);
    setApiError(null);
    const hintUserId = getLastUserId();
    try {
      const bootParams = hintUserId ? buildSprintDetailsRequestParams(hintUserId) : buildSprintDetailsRequestParams(null);
      const boot = await api.bootstrap(bootParams);
      applyBootstrapPayload(boot, hintUserId);
    } catch (e: any) {
      console.error('Erreur de chargement API :', e);
      setApiError(e?.message || "Impossible de joindre l'API REST.");
    } finally {
      setIsLoading(false);
    }
  }, [applyBootstrapPayload]);

  useEffect(() => {
    soundSystem.installUnlockListener();
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    const localPrefs = getUserPreferences(currentUser.id);
    const resolved = resolveUserSoundPrefs(currentUser, localPrefs);
    soundSystem.configure(resolved);
    if (currentUser.sound_enabled !== undefined || currentUser.sound_volume !== undefined) {
      saveUserPreferences(currentUser.id, {
        soundEnabled: resolved.enabled,
        soundVolume: resolved.volume,
      });
    }
  }, [currentUser]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  const handleLoginSuccess = useCallback(
    async (user: User) => {
      setIsLoading(true);
      setApiError(null);
      saveLastUserId(user.id);
      setCurrentUser(user);
      const userPrefs = getUserPreferences(user.id);
      setActiveTab(userPrefs.activeTab ?? 'tasks');
      try {
        const bootParams = buildSprintDetailsRequestParams(user.id);
        const boot = await api.bootstrap(bootParams);
        applyBootstrapPayload(boot, user.id);
        showToast(`Bienvenue, ${user.name} !`, 'success');
      } catch (e: any) {
        console.error('Erreur de chargement API :', e);
        setApiError(e?.message || "Impossible de joindre l'API REST.");
      } finally {
        setIsLoading(false);
      }
    },
    [applyBootstrapPayload, showToast]
  );

  const handleChangeTab = useCallback(
    (tab: 'tasks' | 'questions' | 'meeting') => {
      clearCrossTabTimer();
      clearTabSwitchTimer();
      const prevTab = activeTabRef.current;
      if (tab === prevTab) return;
      playSound('tab');
      pendingTabRef.current = tab;
      if (currentUserRef.current) {
        saveUserPreferences(currentUserRef.current.id, { activeTab: tab });
      }
      // Laisser la tâche courante se terminer pour flusher le son Web Audio
      // avant le montage synchrone des vues lourdes (ex. Tâches / Kanban).
      tabSwitchTimerRef.current = window.setTimeout(() => {
        tabSwitchTimerRef.current = null;
        pendingTabRef.current = null;
        prepareTabChange(tab);
        setActiveTab(tab);
      }, 0);
    },
    [clearCrossTabTimer, clearTabSwitchTimer, prepareTabChange]
  );

  // Bascule entre Tâches et Questions avant d'ouvrir la modale correspondante (sans jamais quitter la vue réunion)
  const openModalAfterTabSync = useCallback(
    (targetTab: 'tasks' | 'questions', openModal: () => void, beforeSwitch?: () => void) => {
      clearCrossTabTimer();
      const currentTab = activeTabRef.current;
      const shouldSwitchTab =
        (currentTab === 'tasks' && targetTab === 'questions') ||
        (currentTab === 'questions' && targetTab === 'tasks');

      if (!shouldSwitchTab) {
        openModal();
        return;
      }

      beforeSwitch?.();
      handleChangeTab(targetTab);
      crossTabModalTimerRef.current = window.setTimeout(() => {
        crossTabModalTimerRef.current = null;
        openModal();
      }, 220);
    },
    [clearCrossTabTimer, handleChangeTab]
  );

  const handleLoginSubmit = useCallback(async (emailOrId: string | number, password: string) => {
    return api.login(emailOrId, password);
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch (err) {
      console.warn('Erreur déconnexion :', err);
    } finally {
      localStorage.removeItem('kanban_token');
      saveLastUserId(null);
      resetWorkspaceState();
      showToast('Session déconnectée.', 'info');
    }
  }, [resetWorkspaceState, showToast]);

  const handleSelectSprint = useCallback(
    (id: number) => {
      setCurrentSprintId(id);
      loadSprintDetails(id);
    },
    [loadSprintDetails]
  );

  const openCreateTaskModal = useCallback(
    (options?: {
      status?: TaskStatus;
      propertyId?: number | null;
      assignedTo?: number | null;
      source?: 'tasks' | 'meeting';
    }) => {
      setVoiceTaskDraft(null);
      setEditingTask(null);
      setTaskModalInitialStatus(options?.status || 'todo');
      setTaskModalInitialPropertyId(options?.propertyId ?? null);
      setTaskModalInitialAssignedTo(options?.assignedTo);
      setTaskModalCreationSource(options?.source || (activeTab === 'meeting' ? 'meeting' : 'tasks'));
      setIsTaskModalOpen(true);
    },
    [activeTab]
  );

  const handleConfirmCloseSprint = useCallback(
    async (nextName: string, notes: string) => {
      const current = sprints.find((s) => s.id === currentSprintId);
      if (!current) return;

      try {
        const res = await api.closeSprint(current.id, nextName, notes);
        if (res.success) {
          showSuccessToast(res.message || 'Sprint clôturé avec succès.');
          const sprintsRes = await api.getSprints();
          setSprints(sprintsRes.sprints);
          setCurrentSprintId(res.new_sprint_id);
          await loadSprintDetails(res.new_sprint_id);
          return;
        }
      } catch (err: any) {
        if (!isNetworkError(err)) {
          showErrorToast(err?.message || 'Impossible de clôturer ce sprint.');
          throw err;
        }
        showErrorToast('Impossible de clôturer un sprint sans connexion API.');
      }
    },
    [sprints, currentSprintId, showSuccessToast, showErrorToast, loadSprintDetails]
  );

  // Administration des sprints
  const handleSprintReopened = useCallback(
    async (sprintId: number) => {
      try {
        await api.reopenSprint(sprintId);
        const sprintsRes = await api.getSprints();
        if (sprintsRes?.sprints) {
          setSprints(sprintsRes.sprints);
          setCurrentSprintId(sprintId);
          await loadSprintDetails(sprintId);
        }
        showSuccessToast('Sprint réouvert avec succès.');
      } catch (err: any) {
        showErrorToast(err?.message || 'Impossible de réouvrir ce sprint.');
        throw err;
      }
    },
    [loadSprintDetails, showSuccessToast, showErrorToast]
  );

  const handleSprintUpdated = useCallback(
    async (sprintId: number, data: Partial<Sprint>) => {
      try {
        await api.updateSprint(sprintId, data);
        const sprintsRes = await api.getSprints();
        if (sprintsRes?.sprints) {
          setSprints(sprintsRes.sprints);
          if (currentSprintId === sprintId) {
            await loadSprintDetails(sprintId);
          }
        }
        showSuccessToast('Sprint mis à jour.');
      } catch (err: any) {
        showErrorToast(err?.message || 'Impossible de modifier ce sprint.');
        throw err;
      }
    },
    [currentSprintId, loadSprintDetails, showSuccessToast, showErrorToast]
  );

  const handleSprintDeleted = useCallback(
    async (_sprintId: number) => {
      try {
        await api.deleteSprint(_sprintId);
        const sprintsRes = await api.getSprints();
        if (sprintsRes?.sprints && sprintsRes.sprints.length > 0) {
          setSprints(sprintsRes.sprints);
          const nextSprint =
            sprintsRes.sprints.find((s) => s.status === 'active') || sprintsRes.sprints[0];
          setCurrentSprintId(nextSprint.id);
          await loadSprintDetails(nextSprint.id);
        } else {
          setSprints([]);
          setCurrentSprintId(null);
          paginatedTasksRef.current.resetStore();
          paginatedQuestionsRef.current.resetStore();
          meetingDataRef.current.resetStore();
        }
        showSuccessToast('Sprint supprimé.');
      } catch (err: any) {
        showErrorToast(err?.message || 'Impossible de supprimer ce sprint.');
        throw err;
      }
    },
    [
      loadSprintDetails,
      showSuccessToast,
      showErrorToast,
    ]
  );

  const activeSprint = useMemo(
    () => sprints.find((s) => s.id === currentSprintId) || sprints[0] || null,
    [sprints, currentSprintId]
  );

  const isDesktopDock = useMediaQuery('(min-width: 1024px)');

  const canUseVoiceAssistant =
    !!currentUser &&
    !!activeSprint &&
    !isLoading &&
    !apiError &&
    !isReadOnly &&
    currentUser.role !== 'read' &&
    !(activeTab === 'meeting' && activeSprint.status === 'closed');

  const canWriteActiveSprint =
    !!currentUser &&
    !!activeSprint &&
    !isLoading &&
    !apiError &&
    !isReadOnly &&
    currentUser.role !== 'read' &&
    activeSprint.status !== 'closed';

  useEffect(() => {
    setHasBottomDock(
      !isDesktopDock && !!currentUser && !isLoading && !apiError && !!activeSprint
    );
  }, [isDesktopDock, currentUser, isLoading, apiError, activeSprint, setHasBottomDock]);

  // Si une question est créée hors de l'onglet Questions (ex: Vue Réunion), scroller et jouer le halo
  useCreatedBatchFocus({
    batch: lastCreatedQuestionBatch,
    isModalOpen: isQuestionModalOpen,
    isReady: activeTab !== 'questions',
    onConsume: consumeLastCreatedQuestionBatch,
    onFocus: (ids) => {
      scrollContainersAndHighlightTasks({
        taskIds: ids,
        entityAttr: 'data-question-card-id',
      });
    },
  });

  // Si une tâche est créée hors de l'onglet Tâches, consommer le batch pour jouer le halo sur la vue active
  useCreatedBatchFocus({
    batch: lastCreatedBatch,
    isModalOpen: isTaskModalOpen,
    isReady: activeTab !== 'tasks',
    onConsume: consumeLastCreatedBatch,
    onFocus: (ids) => {
      ids.forEach((createdId, idx) => {
        scheduleTaskMotionFeedback({
          taskId: createdId,
          tone: 'accent',
          mode: 'appear',
          scrollIfOffscreen: idx === 0,
        });
      });
    },
  });

  // Raccourci global desktop ⌘K / Ctrl+K pour ouvrir la palette de commandes
  useEffect(() => {
    if (!currentUser || isLoading || apiError) return;
    const handlePaletteKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        const otherModalOpen =
          isTaskModalOpen ||
          isCloseSprintModalOpen ||
          isMeetingQuickModalOpen ||
          isAdminPanelOpen ||
          isSettingsOpen ||
          isQuestionModalOpen;
        if (otherModalOpen) return;
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handlePaletteKey);
    return () => window.removeEventListener('keydown', handlePaletteKey);
  }, [
    currentUser,
    isLoading,
    apiError,
    isTaskModalOpen,
    isCloseSprintModalOpen,
    isMeetingQuickModalOpen,
    isAdminPanelOpen,
    isSettingsOpen,
    isQuestionModalOpen,
  ]);

  // Raccourcis clavier globaux pour les onglets Tâches & Questions (N / + / = et Q)
  useEffect(() => {
    if (!currentUser || isLoading || apiError || activeTab === 'meeting') return;

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;

      const targetEl = e.target as HTMLElement | null;
      if (targetEl && targetEl.closest('input, textarea, select, [contenteditable="true"]')) {
        return;
      }

      const hasModalOpen =
        isTaskModalOpen ||
        isCloseSprintModalOpen ||
        isMeetingQuickModalOpen ||
        (isAdminPanelOpen && currentUser.role === 'admin') ||
        isSettingsOpen ||
        isQuestionModalOpen ||
        isCommandPaletteOpen ||
        !!document.querySelector('[role="dialog"], [role="alertdialog"]');
      if (hasModalOpen) return;

      if (isReadOnly || currentUser.role === 'read') return;

      const keyLower = e.key.toLowerCase();

      if ((keyLower === 'n' || e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') && activeSprint) {
        e.preventDefault();
        if (activeTab === 'questions') {
          openModalAfterTabSync(
            'tasks',
            () =>
              openCreateTaskModal({
                status: 'todo',
                propertyId: null,
                assignedTo: currentUser.id,
                source: 'tasks',
              }),
            () => saveUserPreferences(currentUser.id, { taskFilter: 'me' })
          );
          return;
        }

        const currentFilter = taskFilters.taskFilter;
        const contextualAssignedTo: number | null =
          currentFilter === 'me'
            ? currentUser.id
            : typeof currentFilter === 'number' && allUsers.some((u) => u.id === currentFilter)
            ? currentFilter
            : currentUser.role === 'write'
            ? currentUser.id
            : null;

        openCreateTaskModal({
          status: 'todo',
          propertyId: null,
          assignedTo: contextualAssignedTo,
          source: 'tasks',
        });
        return;
      }

      if (keyLower === 'q' && activeSprint) {
        e.preventDefault();
        openModalAfterTabSync('questions', () => {
          setVoiceQuestionDraft(null);
          setEditingMeetingQuestion(null);
          setIsQuestionModalOpen(true);
        });
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [
    currentUser,
    isLoading,
    apiError,
    activeTab,
    activeSprint,
    allUsers,
    taskFilters.taskFilter,
    isReadOnly,
    isTaskModalOpen,
    isCloseSprintModalOpen,
    isMeetingQuickModalOpen,
    isAdminPanelOpen,
    isSettingsOpen,
    isQuestionModalOpen,
    isCommandPaletteOpen,
    openModalAfterTabSync,
    openCreateTaskModal,
  ]);

  // Logements visibles selon le sprint affiché (basé sur les agrégats serveur pour ne manquer aucun bien)
  const sprintProperties = useMemo(() => {
    const ordered = sortProperties(properties);
    if (!activeSprint || activeSprint.status !== 'closed') {
      return ordered.filter((p) => Number(p.is_active) === 1);
    }
    const propCounts = paginatedTasks.facets.property_counts || {};
    return ordered
      .filter((p) => Number(p.is_active) === 1 || (propCounts[String(p.id)]?.total ?? 0) > 0)
      .sort(
        (a, b) =>
          (a.position ?? 0) - (b.position ?? 0) ||
          Number(b.is_active) - Number(a.is_active) ||
          a.name.localeCompare(b.name)
      );
  }, [properties, activeSprint, paginatedTasks.facets.property_counts]);

  const handleEditTask = useCallback((t: Task) => {
    setVoiceTaskDraft(null);
    setEditingTask(t);
    setIsTaskModalOpen(true);
  }, []);

  const handleSelectNotification = useCallback(
    (notification: AppNotification) => {
      if (notification.type === 'task' && notification.task) {
        const latestTask = taskStoreAdapter.findTask(notification.entityId) ?? notification.task;
        if (latestTask.status === 'pending') {
          if (activeTabRef.current !== 'meeting') {
            handleChangeTab('meeting');
          }
          if (!isReadOnly && latestTask.can_edit) {
            setVoiceQuickTaskDraft(null);
            setEditingPendingTask(latestTask);
            setIsMeetingQuickModalOpen(true);
          } else {
            scheduleTaskMotionFeedback({
              taskId: latestTask.id,
              tone: 'accent',
              mode: 'appear',
            });
          }
          return;
        }

        adaptTaskFiltersForCreatedTasks(
          [latestTask],
          taskFiltersRef.current,
          currentUserRef.current,
          taskFiltersRef.current
        );
        if (activeTabRef.current !== 'tasks') {
          handleChangeTab('tasks');
        }
        if (!isReadOnly && latestTask.can_edit) {
          handleEditTask(latestTask);
        } else {
          scheduleTaskMotionFeedback({
            taskId: latestTask.id,
            tone: 'accent',
            mode: 'appear',
          });
        }
        return;
      }

      if (notification.type === 'question' && notification.question) {
        const latestQuestion =
          questionStoreAdapter.findQuestion(notification.entityId) ?? notification.question;
        adaptQuestionFiltersForCreatedQuestion(
          latestQuestion,
          paginatedQuestionsRef.current,
          currentUserRef.current,
          paginatedQuestionsRef.current
        );
        if (activeTabRef.current !== 'questions') {
          handleChangeTab('questions');
        }
        setLastCreatedQuestionBatch({ ids: [latestQuestion.id], seq: Date.now() });
      }
    },
    [handleChangeTab, handleEditTask, isReadOnly, questionStoreAdapter, setLastCreatedQuestionBatch, taskStoreAdapter]
  );

  const handleNotificationViewMyTasks = useCallback(() => {
    taskFiltersRef.current.setTaskFilter('me');
    if (activeTabRef.current !== 'tasks') {
      handleChangeTab('tasks');
    }
  }, [handleChangeTab]);

  const handleNotificationViewQuestions = useCallback(() => {
    if (activeTabRef.current !== 'questions') {
      handleChangeTab('questions');
    }
  }, [handleChangeTab]);

  const handleOpenCloseSprintModal = useCallback(() => {
    if (currentSprintIdRef.current) {
      meetingData.refreshSummary(currentSprintIdRef.current);
    }
    setIsCloseSprintModalOpen(true);
  }, [meetingData]);

  const handleMeetingAddNewTask = useCallback((pendingTaskToEdit?: Task | null) => {
    setVoiceQuickTaskDraft(null);
    setEditingPendingTask(pendingTaskToEdit || null);
    setIsMeetingQuickModalOpen(true);
  }, []);

  const handleMeetingAddNewQuestion = useCallback(() => {
    setVoiceQuestionDraft(null);
    setEditingMeetingQuestion(null);
    setIsQuestionModalOpen(true);
  }, []);

  const handleMeetingEditQuestion = useCallback((question: Question) => {
    setVoiceQuestionDraft(null);
    setEditingMeetingQuestion(question);
    setIsQuestionModalOpen(true);
  }, []);

  const hasAnyModalOpen =
    isTaskModalOpen ||
    isCloseSprintModalOpen ||
    isMeetingQuickModalOpen ||
    (isAdminPanelOpen && currentUser?.role === 'admin') ||
    isSettingsOpen ||
    isQuestionModalOpen ||
    isCommandPaletteOpen;

  const handleVoiceDraftReady = useCallback(
    (res: VoiceDraftResponse) => {
      playSound('voiceSuccess');
      if (res.target_type === 'pending_task') {
        clearCrossTabTimer();
        setEditingPendingTask(null);
        setVoiceQuickTaskDraft({ draft: res.draft, transcript: res.transcript });
        setIsMeetingQuickModalOpen(true);
        return;
      }

      if (res.target_type === 'question') {
        openModalAfterTabSync('questions', () => {
          setEditingMeetingQuestion(null);
          setVoiceQuestionDraft({ draft: res.draft, transcript: res.transcript });
          setIsQuestionModalOpen(true);
        });
        return;
      }

      openModalAfterTabSync('tasks', () => {
        setEditingTask(null);
        setTaskModalInitialStatus(res.draft.status || 'todo');
        setTaskModalInitialPropertyId(null);
        setTaskModalInitialAssignedTo(undefined);
        setTaskModalCreationSource('tasks');
        setVoiceTaskDraft({ draft: res.draft, transcript: res.transcript });
        setIsTaskModalOpen(true);
      });
    },
    [clearCrossTabTimer, openModalAfterTabSync]
  );

  const voiceAssistant = useVoiceAssistant({
    enabled: canUseVoiceAssistant,
    aiAvailable: aiSimilarityAvailable,
    hasOpenModal: hasAnyModalOpen,
    contextTab: activeTab,
    sprintId: activeSprint?.id ?? null,
    onDraftReady: handleVoiceDraftReady,
    onError: showErrorToast,
    onInfo: (msg) => showToast(msg, 'info'),
  });

  if (isLoading && !currentUser) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center p-4">
        <div className="cdh-glass-overlay rounded-cdh-2xl px-8 py-7 flex flex-col items-center">
          <div className="w-10 h-10 border-[3px] border-[var(--cdh-accent-soft)] border-t-[var(--cdh-accent)] rounded-full animate-spin mb-3.5" />
          <p className="text-[13.5px] font-semibold text-[var(--cdh-text-primary)]">
            Vérification de la session Carré d'Hôtes…
          </p>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <Suspense fallback={<ViewLoadingFallback />}>
        <LoginPage
          users={allUsers}
          onLoginSuccess={handleLoginSuccess}
          onLoginSubmit={handleLoginSubmit}
        />
      </Suspense>
    );
  }

  const isFixedViewportTab = activeTab === 'tasks' && !isLoading && !apiError;

  const taskSprintProgress = paginatedTasks.facets.sprint_progress;
  const tasksProgressRatio = taskSprintProgress
    ? taskSprintProgress.total > 0
      ? taskSprintProgress.done / taskSprintProgress.total
      : 0
    : paginatedTasks.facets.total_matching > 0
      ? (paginatedTasks.facets.status_counts?.done ?? 0) / paginatedTasks.facets.total_matching
      : 0;

  const questionAnsweredProgress = paginatedQuestions.facets?.answered_progress;
  const questionsProgressRatio = questionAnsweredProgress
    ? questionAnsweredProgress.total > 0
      ? questionAnsweredProgress.with_answers / questionAnsweredProgress.total
      : 0
    : paginatedQuestions.questions.length > 0
      ? paginatedQuestions.questions.filter((q) => (q.answers?.length ?? 0) > 0).length /
        paginatedQuestions.questions.length
      : 0;

  return (
    <div className={`${isFixedViewportTab ? 'h-dvh overflow-hidden' : 'min-h-dvh'} text-[var(--cdh-text-primary)] flex flex-col`}>
      <Navbar
        currentUser={currentUser}
        sprints={sprints}
        currentSprintId={currentSprintId}
        onSelectSprint={handleSelectSprint}
        isReadOnly={isReadOnly}
        activeTab={activeTab}
        onChangeTab={handleChangeTab}
        onLogout={handleLogout}
        onOpenAdminPanel={() => setIsAdminPanelOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        notificationsSlot={
          currentUser && currentSprintId ? (
            <NotificationCenter
              notifications={notificationsFeed.notifications}
              unreadCount={notificationsFeed.unreadCount}
              isLoading={notificationsFeed.isLoading}
              bellRingTick={notificationsFeed.bellRingTick}
              onMarkAsRead={notificationsFeed.markAsRead}
              onMarkAllAsRead={notificationsFeed.markAllAsRead}
              onRefresh={notificationsFeed.refresh}
              onSelectNotification={handleSelectNotification}
              onViewMyTasks={handleNotificationViewMyTasks}
              onViewQuestions={handleNotificationViewQuestions}
            />
          ) : null
        }
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      <main
        ref={tabStageRef}
        className={`flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 lg:pl-[4.75rem] lg:pr-8 min-[1440px]:px-8 ${
          isFixedViewportTab
            ? 'min-h-0 flex flex-col py-2.5 sm:py-3.5'
            : activeTab === 'questions' || activeTab === 'meeting'
            ? 'py-2.5 sm:py-3.5 pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-6'
            : 'py-4 sm:py-6'
        }`}
      >
        {apiError && (
          <div className="mb-6 p-4 rounded-cdh-xl cdh-glass-overlay border-[var(--cdh-danger-accent)]/30 text-[var(--cdh-danger)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <AlertCircle className="w-5 h-5 shrink-0" strokeWidth={2} />
              <div>
                <p className="font-semibold text-sm">Erreur de communication avec l'API :</p>
                <p className="text-xs opacity-90">{apiError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => loadInitialData()}
              className="px-3.5 py-1.5 text-xs font-semibold bg-[var(--cdh-danger-accent)] hover:opacity-90 text-white rounded-cdh-sm transition-all cursor-pointer"
            >
              Réessayer
            </button>
          </div>
        )}

        {isLoading ? (
          <DashboardSkeleton tab={activeTab} />
        ) : (
          <>
            {activeTab === 'tasks' && (
              <TasksTab
                properties={sprintProperties}
                allUsers={allUsers}
                currentUser={currentUser}
                isReadOnly={isReadOnly}
                taskViewMode={taskViewMode}
                onChangeViewMode={handleChangeViewMode}
                hideEmptyProperties={hideEmptyProperties}
                onToggleHideEmptyProperties={handleToggleHideEmptyProperties}
                taskFilter={taskFilters.taskFilter}
                onChangeTaskFilter={taskFilters.setTaskFilter}
                taskSearchQuery={taskFilters.taskSearchQuery}
                onChangeSearchQuery={taskFilters.setTaskSearchQuery}
                hiddenPropertyIds={taskFilters.hiddenPropertyIds}
                allPropertyFilterIds={taskFilters.allPropertyFilterIds}
                onToggleProperty={taskFilters.togglePropertyVisibility}
                onSetHiddenProperties={taskFilters.setHiddenPropertyIds}
                hiddenStatuses={taskFilters.hiddenStatuses}
                onToggleStatus={taskFilters.toggleStatusVisibility}
                onSetHiddenStatuses={taskFilters.setHiddenStatuses}
                hiddenPriorities={taskFilters.hiddenPriorities}
                onTogglePriority={taskFilters.togglePriorityVisibility}
                onSetHiddenPriorities={taskFilters.setHiddenPriorities}
                taskDueState={taskFilters.taskDueState}
                onChangeDueState={taskFilters.setTaskDueState}
                hiddenMarkers={taskFilters.hiddenMarkers}
                onToggleMarker={taskFilters.toggleMarkerVisibility}
                onSetHiddenMarkers={taskFilters.setHiddenMarkers}
                hasActiveFilters={taskFilters.hasActiveFilters}
                onResetFilters={taskFilters.resetFilters}
                listSortBy={listPrefs.sortBy}
                listSortDir={listPrefs.sortDir}
                visibleColumns={listPrefs.visibleColumns}
                onSelectListSort={listPrefs.handleSelectSort}
                onToggleListSortDir={listPrefs.handleToggleSortDir}
                onToggleColumn={listPrefs.handleToggleColumn}
                onResetColumns={listPrefs.handleResetColumns}
                boardSortBy={listPrefs.boardSortBy}
                boardSortDir={listPrefs.boardSortDir}
                onSelectBoardSort={listPrefs.handleSelectBoardSort}
                onToggleBoardSortDir={listPrefs.handleToggleBoardSortDir}
                groups={paginatedTasks.groups}
                listItems={paginatedTasks.listItems}
                listPagination={paginatedTasks.listPagination}
                loadedTasks={paginatedTasks.loadedTasks}
                facets={paginatedTasks.facets}
                isRefreshing={paginatedTasks.isRefreshing || paginatedTasks.isLoadingInitial}
                isLoadingMoreList={paginatedTasks.isLoadingMoreList}
                loadingMoreColumns={paginatedTasks.loadingMoreColumns}
                onLoadMoreColumn={paginatedTasks.loadMoreColumn}
                onLoadMoreList={paginatedTasks.loadMoreList}
                lastCreatedBatch={lastCreatedBatch}
                isTaskModalOpen={isTaskModalOpen}
                onConsumeCreatedBatch={consumeLastCreatedBatch}
                onEditTask={handleEditTask}
                onDeleteTask={deleteTask}
                onToggleSubtask={toggleSubtask}
                onUpdateStatus={updateTaskStatus}
                onAssignTask={assignTask}
                onQuickUpdateTask={quickUpdateTask}
                onReorderKanbanTask={reorderKanbanTask}
                onMoveTaskProperty={moveTaskProperty}
                onToggleStar={toggleStar}
                onOpenCreateTask={openCreateTaskModal}
              />
            )}

            {activeTab === 'questions' && (
              activeSprint ? (
                <Suspense fallback={<ViewLoadingFallback />}>
                  <QuestionsView
                    questions={paginatedQuestions.questions}
                    pagination={paginatedQuestions.pagination}
                    facets={paginatedQuestions.facets}
                    isLoading={paginatedQuestions.isLoading}
                    isLoadingMore={paginatedQuestions.isLoadingMore}
                    onLoadMore={paginatedQuestions.loadMore}
                    userFilter={paginatedQuestions.userFilter}
                    onChangeUserFilter={paginatedQuestions.setUserFilter}
                    searchQuery={paginatedQuestions.searchQuery}
                    onChangeSearchQuery={paginatedQuestions.setSearchQuery}
                    decisionStatus={paginatedQuestions.decisionStatus}
                    onChangeDecisionStatus={paginatedQuestions.setDecisionStatus}
                    hasAnswers={paginatedQuestions.hasAnswers}
                    onChangeHasAnswers={paginatedQuestions.setHasAnswers}
                    answeredByMe={paginatedQuestions.answeredByMe}
                    onChangeAnsweredByMe={paginatedQuestions.setAnsweredByMe}
                    sortBy={paginatedQuestions.sortBy}
                    sortDir={paginatedQuestions.sortDir}
                    onSelectSort={paginatedQuestions.handleSelectSort}
                    onToggleSortDir={paginatedQuestions.handleToggleSortDir}
                    hasActiveFilters={paginatedQuestions.hasActiveFilters}
                    onResetFilters={paginatedQuestions.resetFilters}
                    users={allUsers}
                    currentUser={currentUser}
                    sprintId={activeSprint.id}
                    onAddQuestion={handleAddQuestion}
                    onUpdateQuestion={handleUpdateQuestion}
                    onDeleteQuestion={handleDeleteQuestion}
                    onAddAnswer={handleAddAnswer}
                    onUpdateAnswer={handleUpdateAnswer}
                    onDeleteAnswer={handleDeleteAnswer}
                    isReadOnly={isReadOnly}
                    aiSimilarityAvailable={aiSimilarityAvailable}
                    lastCreatedQuestionBatch={lastCreatedQuestionBatch}
                    onConsumeCreatedQuestionBatch={consumeLastCreatedQuestionBatch}
                  />
                </Suspense>
              ) : (
                <div className="cdh-glass-column rounded-cdh-2xl p-10 text-center text-[var(--cdh-text-secondary)] text-sm">
                  Aucun sprint configuré pour l'onglet Questions.
                </div>
              )
            )}

            {activeTab === 'meeting' && (
              activeSprint ? (
                <Suspense fallback={<ViewLoadingFallback />}>
                  <MeetingView
                    sprint={activeSprint}
                    tasks={meetingData.allMeetingTasks}
                    softDeletedTasks={meetingData.softDeletedTasks}
                    questions={meetingData.meetingQuestions}
                    meetingSummary={meetingData.meetingSummary}
                    retroGroups={meetingData.retroGroups}
                    loadingRetroUsers={meetingData.loadingRetroUsers}
                    onLoadMoreRetroForUser={meetingData.loadMoreRetroForUser}
                    pendingPagination={meetingData.pendingPagination}
                    isLoadingMorePending={meetingData.isLoadingMorePending}
                    onLoadMorePending={meetingData.loadMorePending}
                    softDeletedPagination={meetingData.softDeletedPagination}
                    isLoadingMoreSoftDeleted={meetingData.isLoadingMoreSoftDeleted}
                    onLoadMoreSoftDeleted={meetingData.loadMoreSoftDeleted}
                    questionsPagination={meetingData.questionsPagination}
                    isLoadingMoreQuestions={meetingData.isLoadingMoreQuestions}
                    onLoadMoreMeetingQuestions={meetingData.loadMoreMeetingQuestions}
                    users={allUsers}
                    currentUser={currentUser}
                    onOpenCloseSprintModal={handleOpenCloseSprintModal}
                    onUpdateTaskStatus={updateTaskStatus}
                    onAssignTask={assignTask}
                    onDeleteTask={deleteTask}
                    onRestoreDeletedTask={restoreDeletedTask}
                    onRequeueDeletedTask={requeueDeletedTask}
                    onToggleSubtask={toggleSubtask}
                    onSetQuestionDecision={handleSetQuestionDecision}
                    onEditTask={handleEditTask}
                    onToggleStar={toggleStar}
                    onAddNewTask={handleMeetingAddNewTask}
                    onAddNewQuestion={handleMeetingAddNewQuestion}
                    onEditQuestion={handleMeetingEditQuestion}
                    hasOpenModal={hasAnyModalOpen}
                    isReadOnly={isReadOnly}
                  />
                </Suspense>
              ) : (
                <div className="cdh-glass-column rounded-cdh-2xl p-10 text-center text-[var(--cdh-text-secondary)] text-sm">
                  Aucun sprint configuré pour la vue réunion.
                </div>
              )
            )}
          </>
        )}
      </main>

      {isTaskModalOpen && activeSprint && (
        <Suspense fallback={null}>
          <TaskModal
            isOpen
            onClose={() => {
              setIsTaskModalOpen(false);
              setVoiceTaskDraft(null);
            }}
            task={editingTask}
            sprintId={activeSprint.id}
            currentUser={currentUser}
            users={allUsers}
            properties={sprintProperties}
            initialStatus={taskModalInitialStatus}
            initialPropertyId={taskModalInitialPropertyId}
            initialAssignedTo={taskModalInitialAssignedTo}
            creationSource={taskModalCreationSource}
            initialDraft={voiceTaskDraft?.draft}
            voiceTranscript={voiceTaskDraft?.transcript}
            onSave={saveTask}
          />
        </Suspense>
      )}

      {isCloseSprintModalOpen && activeSprint && (
        <Suspense fallback={null}>
          <CloseSprintModal
            isOpen
            onClose={() => setIsCloseSprintModalOpen(false)}
            currentSprint={activeSprint}
            meetingSummary={meetingData.meetingSummary}
            onConfirmClose={handleConfirmCloseSprint}
          />
        </Suspense>
      )}

      {isMeetingQuickModalOpen && activeSprint && (
        <Suspense fallback={null}>
          <MeetingQuickTaskModal
            isOpen
            onClose={() => {
              setIsMeetingQuickModalOpen(false);
              setEditingPendingTask(null);
              setVoiceQuickTaskDraft(null);
            }}
            sprintId={activeSprint.id}
            nextSprintNumber={activeSprint.number + 1}
            currentUser={currentUser}
            users={allUsers}
            properties={sprintProperties}
            editingTask={editingPendingTask}
            initialDraft={voiceQuickTaskDraft?.draft}
            voiceTranscript={voiceQuickTaskDraft?.transcript}
            onSave={saveTask}
          />
        </Suspense>
      )}

      {isQuestionModalOpen && activeSprint && (
        <Suspense fallback={null}>
          <QuestionModal
            isOpen
            onClose={() => {
              setIsQuestionModalOpen(false);
              setEditingMeetingQuestion(null);
              setVoiceQuestionDraft(null);
            }}
            sprintId={activeSprint.id}
            users={allUsers}
            currentUser={currentUser}
            editingQuestion={editingMeetingQuestion}
            aiSimilarityAvailable={aiSimilarityAvailable}
            initialDraft={voiceQuestionDraft?.draft}
            voiceTranscript={voiceQuestionDraft?.transcript}
            onAddQuestion={handleAddQuestion}
            onUpdateQuestion={handleUpdateQuestion}
          />
        </Suspense>
      )}

      {!isLoading && !apiError && activeSprint && (
        <CrystalControlDock
          activeTab={activeTab}
          onChangeTab={handleChangeTab}
          canWrite={canWriteActiveSprint}
          taskViewMode={taskViewMode}
          onChangeTaskViewMode={handleChangeViewMode}
          onlyMyTasks={taskFilters.taskFilter === 'me'}
          onToggleOnlyMyTasks={() =>
            taskFilters.setTaskFilter(taskFilters.taskFilter === 'me' ? 'all' : 'me')
          }
          myTasksCount={
            paginatedTasks.facets.assignee_counts?.by_user?.[String(currentUser.id)] ?? 0
          }
          tasksProgressRatio={tasksProgressRatio}
          onQuickAddTask={() => {
            const currentFilter = taskFilters.taskFilter;
            const assignedTo =
              currentFilter === 'me'
                ? currentUser.id
                : typeof currentFilter === 'number' && allUsers.some((u) => u.id === currentFilter)
                  ? currentFilter
                  : currentUser.role === 'write'
                    ? currentUser.id
                    : null;
            openCreateTaskModal({
              status: 'todo',
              propertyId: null,
              assignedTo,
              source: 'tasks',
            });
          }}
          onlyUnansweredQuestions={paginatedQuestions.answeredByMe === false}
          onToggleOnlyUnansweredQuestions={() =>
            paginatedQuestions.setAnsweredByMe(
              paginatedQuestions.answeredByMe === false ? null : false
            )
          }
          questionsDecisionStatus={paginatedQuestions.decisionStatus}
          onToggleQuestionsUndecided={() =>
            paginatedQuestions.setDecisionStatus(
              paginatedQuestions.decisionStatus === 'undecided' ? 'all' : 'undecided'
            )
          }
          undecidedQuestionsCount={paginatedQuestions.facets?.summary?.undecided ?? 0}
          questionsProgressRatio={questionsProgressRatio}
          onQuickAddQuestion={() => {
            setVoiceQuestionDraft(null);
            setEditingMeetingQuestion(null);
            setIsQuestionModalOpen(true);
          }}
          canUseVoiceAssistant={canUseVoiceAssistant}
          voiceState={voiceAssistant.voiceState}
          elapsedSeconds={voiceAssistant.elapsedSeconds}
          liveTranscript={voiceAssistant.liveTranscript}
          captureMode={voiceAssistant.captureMode}
          aiAvailable={aiSimilarityAvailable}
          onStartVoice={() => {
            void voiceAssistant.startRecording('button');
          }}
          onStopAndSendVoice={voiceAssistant.stopRecordingAndSend}
          onCancelVoice={() => {
            playSound('voiceCancel');
            voiceAssistant.cancelAll();
          }}
        />
      )}

      {isAdminPanelOpen && currentUser?.role === 'admin' && (
        <Suspense fallback={null}>
          <AdminPanelModal
            isOpen
            onClose={() => setIsAdminPanelOpen(false)}
            currentUser={currentUser}
            users={allUsers}
            sprints={sprints}
            properties={properties}
            currentSprintId={currentSprintId}
            onSprintReopened={handleSprintReopened}
            onSprintUpdated={handleSprintUpdated}
            onSprintDeleted={handleSprintDeleted}
            onUserCreated={(newUser) => {
              setAllUsers((prev) => [...prev, newUser]);
              showSuccessToast(`Associé « ${newUser.name} » créé.`);
            }}
            onUserUpdated={(updatedUser) => {
              setAllUsers((prev) => prev.map((u) => (u.id === updatedUser.id ? updatedUser : u)));
              if (currentUser?.id === updatedUser.id) {
                setCurrentUser(updatedUser);
              }
              showSuccessToast(`Associé « ${updatedUser.name} » mis à jour.`);
            }}
            onUserDeleted={async (deletedId) => {
              setAllUsers((prev) => prev.filter((u) => u.id !== deletedId));
              if (currentSprintId) {
                await loadSprintDetails(currentSprintId);
              }
              showSuccessToast('Associé supprimé.');
            }}
            onPropertyCreated={(newProp) => {
              setProperties((prev) => sortProperties([...prev, newProp]));
              showSuccessToast(`Hébergement « ${newProp.name} » ajouté.`);
            }}
            onPropertyUpdated={(updatedProp) => {
              setProperties((prev) =>
                sortProperties(prev.map((p) => (p.id === updatedProp.id ? updatedProp : p)))
              );
              if (currentSprintId) {
                loadSprintDetails(currentSprintId);
              }
              showSuccessToast(`Hébergement « ${updatedProp.name} » mis à jour.`);
            }}
            onPropertyStatusChanged={async (updatedProp) => {
              setProperties((prev) =>
                sortProperties(prev.map((p) => (p.id === updatedProp.id ? updatedProp : p)))
              );
              if (currentSprintId) {
                await loadSprintDetails(currentSprintId);
              }
              showSuccessToast(
                Number(updatedProp.is_active) === 1
                  ? `Hébergement « ${updatedProp.name} » réactivé.`
                  : `Hébergement « ${updatedProp.name} » archivé.`
              );
            }}
            onPropertiesReordered={(orderedProps) => {
              setProperties(orderedProps);
              showSuccessToast('Ordre des hébergements mis à jour.');
            }}
          />
        </Suspense>
      )}

      {isSettingsOpen && currentUser && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen
            onClose={() => setIsSettingsOpen(false)}
            currentUser={currentUser}
            onUserUpdated={(updatedUser) => {
              setCurrentUser(updatedUser);
              setAllUsers((prev) => prev.map((u) => (u.id === updatedUser.id ? updatedUser : u)));
              if (currentSprintId) {
                loadSprintDetails(currentSprintId);
              }
            }}
          />
        </Suspense>
      )}

      {isCommandPaletteOpen && currentUser && (
        <Suspense fallback={null}>
          <CommandPaletteModal
            isOpen
            onClose={() => setIsCommandPaletteOpen(false)}
            currentUser={currentUser}
            users={allUsers}
            sprints={sprints}
            currentSprintId={currentSprintId}
            loadedTasks={paginatedTasks.loadedTasks}
            activeTab={activeTab}
            taskViewMode={taskViewMode}
            theme={theme}
            soundEnabled={resolveUserSoundPrefs(currentUser, getUserPreferences(currentUser.id)).enabled}
            canWrite={canWriteActiveSprint}
            isReadOnly={isReadOnly}
            onChangeTab={handleChangeTab}
            onChangeViewMode={handleChangeViewMode}
            onSelectSprint={handleSelectSprint}
            onFilterByAssignee={(filter) => taskFilters.setTaskFilter(filter)}
            onCreateTask={() =>
              openCreateTaskModal({
                status: 'todo',
                propertyId: null,
                assignedTo: currentUser.id,
                source: 'tasks',
              })
            }
            onCreateQuestion={() => {
              handleChangeTab('questions');
              setVoiceQuestionDraft(null);
              setEditingMeetingQuestion(null);
              setIsQuestionModalOpen(true);
            }}
            onOpenTask={handleEditTask}
            onToggleTheme={toggleTheme}
            onToggleSound={() => {
              const currentPrefs = resolveUserSoundPrefs(
                currentUser,
                getUserPreferences(currentUser.id)
              );
              const nextEnabled = !currentPrefs.enabled;
              soundSystem.configure({ enabled: nextEnabled, volume: currentPrefs.volume });
              saveUserPreferences(currentUser.id, { soundEnabled: nextEnabled });
              setCurrentUser((prev) =>
                prev ? { ...prev, sound_enabled: nextEnabled ? 1 : 0 } : prev
              );
              if (nextEnabled) {
                soundSystem.playPreviewSample();
              }
              api.updateMyPreferences({ sound_enabled: nextEnabled }).catch(() => {});
              showToast(nextEnabled ? 'Sons activés.' : 'Sons coupés.', 'info');
            }}
            onOpenSettings={() => setIsSettingsOpen(true)}
            onOpenAdminPanel={
              currentUser.role === 'admin' ? () => setIsAdminPanelOpen(true) : undefined
            }
            onOpenCloseSprintModal={
              activeSprint && activeSprint.status === 'active' && currentUser.role === 'admin'
                ? handleOpenCloseSprintModal
                : undefined
            }
          />
        </Suspense>
      )}
    </div>
  );
};
