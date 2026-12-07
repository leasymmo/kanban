import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, isAbortError } from '../api/client';
import { PaginatedTasksResponse, Question, Task, User } from '../types';
import { getTaskAssigneeIds, getTaskAssignees } from '../utils/assignees';
import { hasFinalDecision } from '../utils/questions';

export type NotificationType = 'task' | 'question';

export interface AppNotification {
  id: string;
  type: NotificationType;
  entityId: number;
  sprintId: number;
  title: string;
  subtitle: string;
  actorName: string;
  actorInitials: string;
  actorColor: string;
  actorAvatarUrl?: string | null;
  timestamp: string;
  timestampMs: number;
  isUnread: boolean;
  isTargetedToMe?: boolean;
  propertyName?: string | null;
  propertyColor?: string | null;
  statusLabel?: string | null;
  task?: Task;
  question?: Question;
}

const TASK_STATUS_LABELS: Record<string, string> = {
  pending: 'En attente',
  todo: 'À faire',
  in_progress: 'En cours',
  blocked: 'Bloqué',
  done: 'Terminé',
};

const STORAGE_PREFIX = 'cdh_notif_read_v1_';
const MAX_STORED_READ_IDS = 300;
const REFRESH_THROTTLE_MS = 30_000;
const POLL_INTERVAL_MS = 60_000;

export function parseServerTimestampMs(raw?: string | null): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  // Safari/iOS rejette "YYYY-MM-DD HH:MM:SS" sans "T"
  const normalized = trimmed.includes(' ') && !trimmed.includes('T')
    ? trimmed.replace(' ', 'T')
    : trimmed;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function formatRelativeNotificationTime(raw?: string | null, nowMs: number = Date.now()): string {
  const ts = parseServerTimestampMs(raw);
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'À l’instant';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Il y a ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Il y a ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Hier';
  if (diffDays < 7) return `Il y a ${diffDays} j`;
  return new Date(ts).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
}

function loadReadMap(userId: number | null): Record<string, number> {
  if (!userId || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, number>;
    }
  } catch {
    // Ignore localStorage parse failures
  }
  return {};
}

function persistReadMap(userId: number | null, map: Record<string, number>): void {
  if (!userId || typeof window === 'undefined') return;
  try {
    const entries = Object.entries(map);
    const trimmed =
      entries.length > MAX_STORED_READ_IDS
        ? Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, MAX_STORED_READ_IDS))
        : map;
    window.localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(trimmed));
  } catch {
    // Ignore quota errors
  }
}

interface UseNotificationsOptions {
  currentUser: User | null;
  allUsers: User[];
  currentSprintId: number | null;
  enabled: boolean;
}

/**
 * Flux unifié de notifications côté front-end (tâches récemment attribuées + dernières questions posées),
 * alimenté directement par les endpoints paginés existants avec suivi lu/non-lu persisté par associé.
 */
export function useNotifications({
  currentUser,
  allUsers,
  currentSprintId,
  enabled,
}: UseNotificationsOptions) {
  const userId = currentUser?.id ?? null;

  const [rawTasks, setRawTasks] = useState<Task[]>([]);
  const [rawQuestions, setRawQuestions] = useState<Question[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [readMap, setReadMap] = useState<Record<string, number>>(() => loadReadMap(userId));
  const [bellRingTick, setBellRingTick] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const lastFetchAtRef = useRef<number>(0);
  const prevUnreadCountRef = useRef<number | null>(null);
  const hasLoadedRef = useRef<boolean>(false);

  useEffect(() => {
    setReadMap(loadReadMap(userId));
    prevUnreadCountRef.current = null;
    hasLoadedRef.current = false;
  }, [userId, currentSprintId]);

  const fetchNotifications = useCallback(
    async (force: boolean = false) => {
      if (!enabled || !userId || !currentSprintId) return;
      const now = Date.now();
      if (!force && now - lastFetchAtRef.current < REFRESH_THROTTLE_MS) {
        return;
      }
      lastFetchAtRef.current = now;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      if (!hasLoadedRef.current) {
        setIsLoading(true);
      }

      try {
        const [tasksRes, questionsRes] = await Promise.all([
          api.getTasks<PaginatedTasksResponse>(
            {
              sprint_id: currentSprintId,
              scope: 'all',
              assignee_id: userId,
              include_pending: 1,
              sort_by: 'updated_at',
              sort_direction: 'desc',
              limit: 25,
              group_by: 'none',
              include_facets: 0,
            },
            controller.signal
          ),
          api.getQuestions(
            {
              sprint_id: currentSprintId,
              user_id: 'all',
              sort_by: 'created_at',
              sort_direction: 'desc',
              limit: 25,
              include_facets: 0,
            },
            controller.signal
          ),
        ]);

        if (controller.signal.aborted) return;
        hasLoadedRef.current = true;
        setRawTasks(Array.isArray(tasksRes.data) ? tasksRes.data : []);
        setRawQuestions(Array.isArray(questionsRes.data) ? questionsRes.data : []);
      } catch (err: any) {
        if (!isAbortError(err)) {
          // Silencieux : ne pas perturber l'usage principal en cas d'échec réseau transitoire
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setIsLoading(false);
        }
      }
    },
    [enabled, userId, currentSprintId]
  );

  // Chargement initial ou changement de sprint / utilisateur
  useEffect(() => {
    if (!enabled || !userId || !currentSprintId) {
      setRawTasks([]);
      setRawQuestions([]);
      return;
    }
    fetchNotifications(true);
    return () => {
      abortRef.current?.abort();
    };
  }, [enabled, userId, currentSprintId, fetchNotifications]);

  // Rafraîchissement léger périodique + retour sur l'onglet navigateur
  useEffect(() => {
    if (!enabled || !userId || !currentSprintId) return;

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void fetchNotifications(false);
      }
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchNotifications(false);
      }
    }, POLL_INTERVAL_MS);

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [enabled, userId, currentSprintId, fetchNotifications]);

  const userById = useMemo(() => new Map(allUsers.map((u) => [u.id, u])), [allUsers]);

  const notifications = useMemo<AppNotification[]>(() => {
    if (!userId || !currentSprintId) return [];

    const items: AppNotification[] = [];

    for (const t of rawTasks) {
      if (t.deleted_at) continue;
      const assigneeIds = getTaskAssigneeIds(t);
      if (!assigneeIds.includes(userId)) continue;

      // Ne pas notifier l'utilisateur sur ses propres créations solo
      if (t.created_by === userId && !t.is_new) continue;

      const actor = userById.get(t.created_by);
      const actorName = actor?.name || t.created_by_name || 'Un associé';
      const actorInitials =
        actor?.initials || t.created_by_initials || actorName.slice(0, 2).toUpperCase();
      const actorColor = actor?.avatar_color || '#007AFF';
      const actorAvatarUrl = actor?.avatar_url ?? null;

      const assignees = getTaskAssignees(t, allUsers);
      const coAssignees = assignees.filter((a) => a.id !== userId);
      const subtitle = t.is_new
        ? 'Tâche activée pour votre sprint'
        : coAssignees.length > 0
        ? `Attribuée avec ${coAssignees.map((a) => a.name.split(' ')[0]).join(', ')}`
        : 'Vous a attribué cette tâche';

      const timestamp = t.updated_at || t.created_at || '';
      const id = `task:${t.id}`;

      items.push({
        id,
        type: 'task',
        entityId: t.id,
        sprintId: t.sprint_id,
        title: t.title,
        subtitle,
        actorName,
        actorInitials,
        actorColor,
        actorAvatarUrl,
        timestamp,
        timestampMs: parseServerTimestampMs(timestamp),
        isUnread: !readMap[id],
        isTargetedToMe: true,
        propertyName: t.property_name ?? null,
        propertyColor: t.property_color ?? null,
        statusLabel: t.is_new ? 'Nouveau' : TASK_STATUS_LABELS[t.status] || null,
        task: t,
      });
    }

    for (const q of rawQuestions) {
      // Ne pas notifier l'auteur de sa propre question
      if (q.created_by === userId) continue;

      const actor = userById.get(q.created_by);
      const actorName = actor?.name || q.created_by_name || 'Un associé';
      const actorInitials = actor?.initials || actorName.slice(0, 2).toUpperCase();
      const actorColor = actor?.avatar_color || '#5856D6';
      const actorAvatarUrl = actor?.avatar_url ?? null;

      const isForMe = q.user_id === userId;
      const targetUser = userById.get(q.user_id);
      const targetFirstName = (targetUser?.name || q.user_name || '').split(' ')[0];
      const subtitle = isForMe
        ? 'Question posée à votre attention'
        : targetFirstName
        ? `Question posée · Concerne ${targetFirstName}`
        : 'Nouvelle question posée';

      const answersCount = q.answers?.length ?? 0;
      const statusLabel = hasFinalDecision(q)
        ? 'Décidée'
        : answersCount > 0
        ? `${answersCount} réponse${answersCount > 1 ? 's' : ''}`
        : 'En discussion';

      const timestamp = q.created_at || '';
      const id = `question:${q.id}`;

      items.push({
        id,
        type: 'question',
        entityId: q.id,
        sprintId: q.sprint_id,
        title: q.title,
        subtitle,
        actorName,
        actorInitials,
        actorColor,
        actorAvatarUrl,
        timestamp,
        timestampMs: parseServerTimestampMs(timestamp),
        isUnread: !readMap[id],
        isTargetedToMe: isForMe,
        statusLabel,
        question: q,
      });
    }

    items.sort((a, b) => b.timestampMs - a.timestampMs || b.entityId - a.entityId);
    return items;
  }, [userId, currentSprintId, rawTasks, rawQuestions, userById, allUsers, readMap]);

  const unreadCount = useMemo(
    () => notifications.reduce((acc, item) => acc + (item.isUnread ? 1 : 0), 0),
    [notifications]
  );

  // Déclencher le tintement de la cloche uniquement lorsque le compteur de non-lues augmente
  useEffect(() => {
    if (prevUnreadCountRef.current !== null && unreadCount > prevUnreadCountRef.current) {
      setBellRingTick((t) => t + 1);
    }
    prevUnreadCountRef.current = unreadCount;
  }, [unreadCount]);

  const markAsRead = useCallback(
    (notificationId: string) => {
      if (!userId) return;
      setReadMap((prev) => {
        if (prev[notificationId]) return prev;
        const next = { ...prev, [notificationId]: Date.now() };
        persistReadMap(userId, next);
        return next;
      });
    },
    [userId]
  );

  const markAllAsRead = useCallback(() => {
    if (!userId || notifications.length === 0) return;
    setReadMap((prev) => {
      const now = Date.now();
      let changed = false;
      const next = { ...prev };
      for (const item of notifications) {
        if (!next[item.id]) {
          next[item.id] = now;
          changed = true;
        }
      }
      if (!changed) return prev;
      persistReadMap(userId, next);
      return next;
    });
  }, [userId, notifications]);

  const refresh = useCallback(() => {
    void fetchNotifications(true);
  }, [fetchNotifications]);

  return {
    notifications,
    unreadCount,
    isLoading,
    bellRingTick,
    markAsRead,
    markAllAsRead,
    refresh,
  };
}
