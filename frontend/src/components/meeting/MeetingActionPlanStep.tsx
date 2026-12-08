import React, { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PaginationMeta, Sprint, Task, User } from '../../types';
import { useAnchoredPopover } from '../../hooks/useAnchoredPopover';
import { ensureWhiteTextContrast } from '../../utils/color';
import { parseLocalDate } from '../../utils/subtasks';
import { formatAssigneesSummary, getTaskAssigneeIds, getTaskAssignees } from '../../utils/assignees';
import {
  Avatar,
  AvatarStack,
  Badge,
  Button,
  InfiniteScrollSentinel,
  PropertyPill,
  TASK_STATUS_META,
  TaskPriorityIcon,
} from '../ui';
import { MeetingSectionShell } from './MeetingSectionShell';
import {
  ChevronDown,
  Clock,
  Edit3,
  RotateCcw,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';

interface MeetingActionPlanStepProps {
  sprint: Sprint;
  users: User[];
  pendingUnassigned: Task[];
  pendingAssigned: Task[];
  softDeletedTasks: Task[];
  pendingPagination?: PaginationMeta;
  isLoadingMorePending?: boolean;
  onLoadMorePending?: () => void;
  softDeletedPagination?: PaginationMeta;
  isLoadingMoreSoftDeleted?: boolean;
  onLoadMoreSoftDeleted?: () => void;
  isAdmin: boolean;
  currentUserId?: number | null;
  isReadOnly: boolean;
  onAssignTask: (taskId: number, userIdOrIds: number | number[] | null) => void;
  onEditPendingTask?: (task: Task) => void;
  onDeleteTask?: (taskId: number) => void;
  onRestoreDeletedTask?: (taskId: number) => Promise<void> | void;
  onRequeueDeletedTask?: (taskId: number, userIdOrIds: number | number[] | null) => Promise<void> | void;
}

const TaskBodyPreview: React.FC<{ task: Task }> = ({ task: t }) => (
  <>
    {t.description && (
      <p className="text-[13px] text-[var(--cdh-text-secondary)] break-words leading-relaxed">
        <span className="text-[var(--cdh-accent)] font-semibold mr-1.5">→</span>
        {t.description}
      </p>
    )}
    {t.subtasks && t.subtasks.length > 0 && (
      <ul className="space-y-1 pl-2.5 border-l border-[var(--cdh-border-hairline)]">
        {t.subtasks.map((st) => (
          <li key={st.id} className="text-[12px] text-[var(--cdh-text-secondary)] font-medium">
            <span>• {st.title}</span>
            {st.description && st.description.trim() !== '' && (
              <p className="pl-3 mt-0.5 text-[11.5px] font-normal text-[var(--cdh-text-secondary)] leading-snug whitespace-pre-line break-words">
                <span aria-hidden="true" className="text-[var(--cdh-accent)] font-semibold mr-1">
                  →
                </span>
                {st.description}
              </p>
            )}
          </li>
        ))}
      </ul>
    )}
  </>
);

interface ActionPlanTaskCardProps {
  task: Task;
  kind: 'pool' | 'assigned';
  ownerId?: number;
  users: User[];
  isAdmin: boolean;
  currentUserId?: number | null;
  isReadOnly: boolean;
  onAssignTask: (taskId: number, userIdOrIds: number | number[] | null) => void;
  onEditPendingTask?: (task: Task) => void;
  onDeleteTask?: (taskId: number) => void;
}

const ActionPlanTaskCard: React.FC<ActionPlanTaskCardProps> = React.memo(({
  task: t,
  kind,
  ownerId,
  users,
  isAdmin,
  currentUserId = null,
  isReadOnly,
  onAssignTask,
  onEditPendingTask,
  onDeleteTask,
}) => {
  const parsedDue = parseLocalDate(t.due_date);
  const canModify = !isReadOnly && (!!t.can_edit || !!t.can_delete);
  const currentAssigneeIds = useMemo(() => getTaskAssigneeIds(t), [t]);
  const currentAssignees = useMemo(() => getTaskAssignees(t, users), [t, users]);
  const assignableUsers = useMemo(
    () => (kind === 'pool' ? users : users.filter((other) => other.id !== ownerId)),
    [kind, users, ownerId]
  );

  const handleToggleCoAssignee = (otherId: number) => {
    const isAlready = currentAssigneeIds.includes(otherId);
    if (isAdmin) {
      const nextIds = isAlready
        ? currentAssigneeIds.filter((id) => id !== otherId)
        : [...currentAssigneeIds, otherId];
      onAssignTask(t.id, nextIds);
      return;
    }
    if (currentUserId == null || !currentAssigneeIds.includes(currentUserId)) return;
    if (otherId === currentUserId) return;
    const nextIds = isAlready
      ? currentAssigneeIds.filter((id) => id !== otherId)
      : [...currentAssigneeIds, otherId];
    onAssignTask(t.id, nextIds);
  };

  const handleRemoveFromOwner = () => {
    if (ownerId == null) {
      onAssignTask(t.id, []);
      return;
    }
    if (!isAdmin) {
      if (currentUserId !== ownerId || currentAssigneeIds.length > 1) return;
      onAssignTask(t.id, []);
      return;
    }
    onAssignTask(
      t.id,
      currentAssigneeIds.filter((id) => id !== ownerId)
    );
  };

  const editDeleteControls = canModify ? (
    <div className="flex items-center gap-1 shrink-0">
      {t.can_edit && onEditPendingTask && (
        <button
          type="button"
          onClick={() => onEditPendingTask(t)}
          className="w-8 h-8 flex items-center justify-center text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-accent)] bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] rounded-cdh-md cursor-pointer transition-colors"
          title="Modifier cette tâche en attente"
          aria-label={`Modifier ${t.title}`}
        >
          <Edit3 className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      )}
      {t.can_delete && onDeleteTask && (
        <button
          type="button"
          onClick={() => onDeleteTask(t.id)}
          className="w-8 h-8 flex items-center justify-center text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-danger)] bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-danger-soft)] rounded-cdh-md cursor-pointer transition-colors"
          title="Supprimer cette tâche en attente"
          aria-label={`Supprimer ${t.title}`}
        >
          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      )}
    </div>
  ) : null;

  const headerBadges = (
    <div className="flex items-center gap-1.5 flex-wrap">
      {kind === 'pool' ? (
        <Badge variant="warning" pill>
          <UserPlus className="w-3 h-3" strokeWidth={2} />
          À attribuer
        </Badge>
      ) : (
        <Badge variant="accent" pill>
          <Sparkles className="w-3 h-3" strokeWidth={2} />
          Nouveau
        </Badge>
      )}

      {kind !== 'pool' && currentAssignees.length > 1 && (
        <span
          className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-full bg-[var(--cdh-surface-control)] text-[10.5px] font-semibold text-[var(--cdh-text-secondary)]"
          title={`Partagée : ${currentAssignees.map((a) => a.name).join(', ')}`}
        >
          <AvatarStack assignees={currentAssignees} maxVisible={2} size="xs" />
          <span>{formatAssigneesSummary(currentAssignees)}</span>
        </span>
      )}

      {t.property_name && (
        <PropertyPill name={t.property_name} color={t.property_color} />
      )}

      {t.priority === 'high' && (
        <Badge variant="danger" pill>
          <TaskPriorityIcon priority="high" className="w-3 h-3" />
          Urgent
        </Badge>
      )}

      {parsedDue && (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full bg-[var(--cdh-surface-control)] text-[var(--cdh-text-secondary)]">
          <Clock className="w-3 h-3" strokeWidth={2} />
          {parsedDue.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })}
        </span>
      )}
    </div>
  );

  if (kind === 'pool') {
    return (
      <article
        data-task-card-id={t.id}
        className="cdh-surface-card rounded-cdh-lg p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3.5"
      >
        <div className="flex-1 min-w-0 space-y-1.5">
          {headerBadges}
          <h4 className="text-[14.5px] sm:text-[15px] font-semibold text-[var(--cdh-text-primary)] break-words leading-snug">
            {t.title}
          </h4>
          <TaskBodyPreview task={t} />
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 justify-between md:justify-end">
          {isAdmin && !isReadOnly && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {assignableUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => onAssignTask(t.id, u.id)}
                  className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 min-h-[32px] rounded-full text-xs font-semibold bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] border border-[var(--cdh-border-hairline)] text-[var(--cdh-text-primary)] transition-all active:scale-95 cursor-pointer"
                  title={`Attribuer à ${u.name}`}
                >
                  <Avatar initials={u.initials} color={ensureWhiteTextContrast(u.avatar_color)} src={u.avatar_url} size="xs" />
                  <span>{u.name.split(' ')[0]}</span>
                </button>
              ))}
            </div>
          )}
          {editDeleteControls}
        </div>
      </article>
    );
  }

  return (
    <article
      data-task-card-id={t.id}
      className="cdh-surface-card rounded-cdh-lg p-3.5 sm:p-4 space-y-2.5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          {headerBadges}
          <h4 className="text-[14.5px] sm:text-[15px] font-semibold text-[var(--cdh-text-primary)] break-words leading-snug">
            {t.title}
          </h4>
        </div>
        {editDeleteControls}
      </div>

      <TaskBodyPreview task={t} />

      {(isAdmin || (!!t.can_edit && currentUserId != null && currentAssigneeIds.includes(currentUserId))) && !isReadOnly && (
        <div className="pt-2 border-t border-[var(--cdh-border-hairline)] flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-semibold text-[var(--cdh-text-tertiary)] mr-0.5">
              Co-associés :
            </span>
            {assignableUsers.map((other) => {
              const isCoAssigned = currentAssigneeIds.includes(other.id);
              const isWriteSelfLocked = !isAdmin && other.id === currentUserId;
              return (
                <button
                  key={other.id}
                  type="button"
                  aria-pressed={isCoAssigned}
                  disabled={isWriteSelfLocked}
                  onClick={() => handleToggleCoAssignee(other.id)}
                  className={`inline-flex items-center gap-1 pl-1 pr-2 py-0.5 rounded-full text-[11px] font-semibold border transition-colors ${
                    isWriteSelfLocked ? 'cursor-default opacity-75' : 'cursor-pointer'
                  } ${
                    isCoAssigned
                      ? 'bg-[var(--cdh-accent-soft)] border-[var(--cdh-accent)]/35 text-[var(--cdh-accent)]'
                      : 'bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] border-[var(--cdh-border-hairline)] text-[var(--cdh-text-primary)]'
                  }`}
                  title={
                    isWriteSelfLocked
                      ? 'Votre présence reste requise tant que la tâche est partagée'
                      : isCoAssigned
                      ? `Retirer ${other.name}`
                      : `Associer ${other.name} en plus`
                  }
                >
                  <Avatar
                    initials={other.initials}
                    color={ensureWhiteTextContrast(other.avatar_color)}
                    src={other.avatar_url}
                    size="xs"
                  />
                  <span>{other.name.split(' ')[0]}</span>
                </button>
              );
            })}
          </div>
          {(isAdmin || (currentUserId === ownerId && currentAssigneeIds.length === 1)) && (
            <button
              type="button"
              onClick={handleRemoveFromOwner}
              className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[var(--cdh-warning-soft)] hover:opacity-85 text-[var(--cdh-warning)] transition-opacity cursor-pointer"
              title={
                currentAssigneeIds.length > 1
                  ? 'Retirer de cet associé (reste attribuée aux autres)'
                  : 'Retirer le responsable (renvoyer dans Tâches à attribuer)'
              }
            >
              Retirer
            </button>
          )}
        </div>
      )}
    </article>
  );
});

interface SoftDeletedTaskCardProps {
  task: Task;
  nextSprintNumber: number;
  users: User[];
  isAdmin: boolean;
  isReadOnly: boolean;
  onRestoreDeletedTask?: (taskId: number) => Promise<void> | void;
  onRequeueDeletedTask?: (taskId: number, userIdOrIds: number | number[] | null) => Promise<void> | void;
}

const SoftDeletedTaskCard: React.FC<SoftDeletedTaskCardProps> = React.memo(({
  task: t,
  nextSprintNumber,
  users,
  isAdmin,
  isReadOnly,
  onRestoreDeletedTask,
  onRequeueDeletedTask,
}) => {
  const [isReassignOpen, setIsReassignOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<'restore' | 'requeue' | null>(null);
  const reassignBtnRef = useRef<HTMLButtonElement>(null);
  const reassignMenuRef = useRef<HTMLDivElement>(null);

  const closeReassign = useCallback(() => setIsReassignOpen(false), []);
  const popoverStyle = useAnchoredPopover({
    isOpen: isReassignOpen,
    onClose: closeReassign,
    triggerRef: reassignBtnRef,
    popoverRef: reassignMenuRef,
    width: 248,
    align: 'left',
  });

  const parsedDue = parseLocalDate(t.due_date);
  const statusMeta = t.status !== 'pending' ? TASK_STATUS_META[t.status] : null;
  const originalAssigneeIds = useMemo(() => getTaskAssigneeIds(t), [t]);
  const originalAssignees = useMemo(() => getTaskAssignees(t, users), [t, users]);
  const canRestore =
    !isReadOnly && (isAdmin || !!t.can_edit) && originalAssigneeIds.length > 0 && !!onRestoreDeletedTask;
  const canRequeue = !isReadOnly && isAdmin && !!onRequeueDeletedTask;
  const assignableUsers = useMemo(() => users.filter((u) => u.role !== 'read'), [users]);

  const handleRestore = async () => {
    if (!onRestoreDeletedTask || busyAction) return;
    setBusyAction('restore');
    try {
      await onRestoreDeletedTask(t.id);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequeue = async (userId: number | null) => {
    if (!onRequeueDeletedTask || busyAction) return;
    setIsReassignOpen(false);
    setBusyAction('requeue');
    try {
      await onRequeueDeletedTask(t.id, userId);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <article
      data-task-card-id={t.id}
      className="cdh-surface-card rounded-cdh-lg p-3.5 sm:p-4 space-y-2.5"
    >
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Badge variant="danger" pill>
            <Trash2 className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
            À supprimer
          </Badge>

          {statusMeta && (
            <span
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap"
              style={{ backgroundColor: statusMeta.bgSoft, color: statusMeta.color }}
            >
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: statusMeta.color }}
              />
              {statusMeta.label}
            </span>
          )}

          {originalAssignees.length > 0 && (
            <span className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--cdh-surface-control)] text-[var(--cdh-text-primary)]">
              <AvatarStack assignees={originalAssignees} maxVisible={2} size="xs" />
              <span>
                {originalAssignees.length === 1
                  ? originalAssignees[0].name.split(' ')[0]
                  : formatAssigneesSummary(originalAssignees)}
              </span>
            </span>
          )}

          {t.property_name && (
            <PropertyPill name={t.property_name} color={t.property_color} />
          )}

          {t.priority === 'high' && (
            <Badge variant="danger" pill>
              <TaskPriorityIcon priority="high" className="w-3 h-3" />
              Urgent
            </Badge>
          )}

          {parsedDue && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full bg-[var(--cdh-surface-control)] text-[var(--cdh-text-secondary)]">
              <Clock className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
              {parsedDue.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })}
            </span>
          )}
        </div>

        <h4 className="text-[14.5px] sm:text-[15px] font-semibold text-[var(--cdh-text-primary)] break-words leading-snug text-balance">
          {t.title}
        </h4>
      </div>

      <TaskBodyPreview task={t} />

      {t.deleted_by_name && (
        <p className="text-[11px] text-[var(--cdh-text-tertiary)] font-medium">
          Suppression demandée par {t.deleted_by_name.split(' ')[0]}
        </p>
      )}

      {(canRestore || canRequeue) && (
        <div className="pt-2.5 border-t border-[var(--cdh-border-hairline)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {canRestore && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleRestore}
                disabled={busyAction !== null}
                isLoading={busyAction === 'restore'}
                leftIcon={<RotateCcw className="w-3.5 h-3.5" strokeWidth={2} />}
              >
                Annuler la suppression
              </Button>
            )}

            {canRequeue && (
              <>
                <Button
                  ref={reassignBtnRef}
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setIsReassignOpen((prev) => !prev)}
                  disabled={busyAction !== null}
                  isLoading={busyAction === 'requeue'}
                  aria-expanded={isReassignOpen}
                  aria-haspopup="menu"
                  leftIcon={<UserPlus className="w-3.5 h-3.5 text-[var(--cdh-accent)]" strokeWidth={2} />}
                  rightIcon={
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-[var(--cdh-text-tertiary)] transition-transform duration-150 ${
                        isReassignOpen ? 'rotate-180' : ''
                      }`}
                      strokeWidth={2}
                    />
                  }
                >
                  Réattribuer
                </Button>

                {isReassignOpen &&
                  typeof document !== 'undefined' &&
                  createPortal(
                    <div
                      ref={reassignMenuRef}
                      role="menu"
                      aria-label={`Réattribuer ${t.title}`}
                      style={popoverStyle}
                      className="fixed z-40 cdh-glass-overlay cdh-glass-popover rounded-cdh-xl p-1.5 overflow-y-auto overscroll-contain animate-fade-in"
                    >
                      <div className="px-2.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cdh-text-tertiary)]">
                        En attente · Point {nextSprintNumber}
                      </div>

                      <div className="space-y-0.5">
                        {assignableUsers.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            role="menuitem"
                            onClick={() => handleRequeue(u.id)}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 min-h-[34px] rounded-cdh-sm text-left text-[12.5px] font-medium text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-accent-soft)] focus-visible:outline-none focus-visible:bg-[var(--cdh-accent-soft)] focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] transition-colors cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <Avatar
                                initials={u.initials}
                                name={u.name}
                                color={ensureWhiteTextContrast(u.avatar_color)}
                                src={u.avatar_url}
                                size="xs"
                              />
                              <span className="truncate">{u.name}</span>
                            </span>
                            <span className="text-[10.5px] font-semibold text-[var(--cdh-info)] shrink-0">
                              Nouveau
                            </span>
                          </button>
                        ))}
                      </div>

                      <div className="my-1 border-t border-[var(--cdh-border-hairline)]" />

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleRequeue(null)}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 min-h-[34px] rounded-cdh-sm text-left text-[12.5px] font-medium text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-warning-soft)] focus-visible:outline-none focus-visible:bg-[var(--cdh-warning-soft)] focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] transition-colors cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="w-5 h-5 rounded-full bg-[var(--cdh-warning-soft)] text-[var(--cdh-warning)] flex items-center justify-center shrink-0">
                            <UserPlus className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                          </span>
                          <span className="truncate">Non attribué</span>
                        </span>
                        <span className="text-[10.5px] font-semibold text-[var(--cdh-warning)] shrink-0">
                          À attribuer
                        </span>
                      </button>
                    </div>,
                    document.body
                  )}
              </>
            )}
          </div>

          <span className="hidden sm:inline text-[11px] font-medium text-[var(--cdh-text-tertiary)]">
            Suppression définitive à la clôture
          </span>
        </div>
      )}
    </article>
  );
});

/**
 * Étape 3 de la Vue Réunion :
 * - Pool « À attribuer » (en 1 clic par associé)
 * - Pool « Tâches à supprimer » (validation, restauration ou réattribution en attente)
 * - Plan d'action du prochain sprint (Point N+1) par associé
 */
export const MeetingActionPlanStep: React.FC<MeetingActionPlanStepProps> = ({
  sprint,
  users,
  pendingUnassigned,
  pendingAssigned,
  softDeletedTasks,
  pendingPagination,
  isLoadingMorePending = false,
  onLoadMorePending,
  softDeletedPagination,
  isLoadingMoreSoftDeleted = false,
  onLoadMoreSoftDeleted,
  isAdmin,
  currentUserId = null,
  isReadOnly,
  onAssignTask,
  onEditPendingTask,
  onDeleteTask,
  onRestoreDeletedTask,
  onRequeueDeletedTask,
}) => {
  const pendingByUserId = useMemo(() => {
    const map = new Map<number, Task[]>();
    for (const t of pendingAssigned) {
      for (const uid of getTaskAssigneeIds(t)) {
        const list = map.get(uid);
        if (list) list.push(t);
        else map.set(uid, [t]);
      }
    }
    return map;
  }, [pendingAssigned]);

  const softDeletedCount = softDeletedPagination?.total ?? softDeletedTasks.length;

  return (
    <div className="space-y-4">
      {/* Sous-section 1 : Pool des tâches non-attribuées */}
      <MeetingSectionShell
        sectionId="meeting-section-unassigned-pool"
        dataAnchor="pool"
        customIcon={
          <span className="w-10 h-10 rounded-full bg-[var(--cdh-warning-soft)] text-[var(--cdh-warning)] flex items-center justify-center shrink-0">
            <UserPlus className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
          </span>
        }
        title="Tâches à attribuer"
        subtitle={`En attente d'un responsable pour le Point ${sprint.number + 1}`}
        accentWarning
        badges={
          <Badge variant="warning" pill>
            {pendingUnassigned.length} à attribuer
          </Badge>
        }
      >
        {pendingUnassigned.length > 0 ? (
          <div className="space-y-2.5">
            {pendingUnassigned.map((t) => (
              <ActionPlanTaskCard
                key={t.id}
                task={t}
                kind="pool"
                users={users}
                isAdmin={isAdmin}
                isReadOnly={isReadOnly}
                onAssignTask={onAssignTask}
                onEditPendingTask={onEditPendingTask}
                onDeleteTask={onDeleteTask}
              />
            ))}
          </div>
        ) : (
          <div className="py-4 px-4 border border-dashed border-[var(--cdh-border-subtle)] rounded-cdh-lg text-center text-xs text-[var(--cdh-text-tertiary)] font-medium">
            Aucune tâche non attribuée en attente.
          </div>
        )}
      </MeetingSectionShell>

      {/* Sous-section 2 : Tâches en attente de suppression (validation en réunion) */}
      <MeetingSectionShell
        sectionId="meeting-section-to-delete"
        dataAnchor="trash"
        customIcon={
          <span className="w-10 h-10 rounded-full bg-[var(--cdh-danger-soft)] text-[var(--cdh-danger)] flex items-center justify-center shrink-0">
            <Trash2 className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
          </span>
        }
        title="Tâches à supprimer"
        subtitle={
          softDeletedCount > 0
            ? `Seront supprimées définitivement à la clôture du Point ${sprint.number}`
            : `Aucune suppression à valider pour le Point ${sprint.number}`
        }
        accentDanger={softDeletedCount > 0}
        badges={
          <Badge variant={softDeletedCount > 0 ? 'danger' : 'neutral'} pill className="tabular-nums">
            {softDeletedCount} à supprimer
          </Badge>
        }
      >
        {softDeletedTasks.length > 0 ? (
          <div className="space-y-2.5">
            {softDeletedTasks.map((t) => (
              <SoftDeletedTaskCard
                key={t.id}
                task={t}
                nextSprintNumber={sprint.number + 1}
                users={users}
                isAdmin={isAdmin}
                isReadOnly={isReadOnly}
                onRestoreDeletedTask={onRestoreDeletedTask}
                onRequeueDeletedTask={onRequeueDeletedTask}
              />
            ))}

            {onLoadMoreSoftDeleted && softDeletedPagination?.has_more && (
              <InfiniteScrollSentinel
                hasMore={!!softDeletedPagination.has_more}
                isLoadingMore={isLoadingMoreSoftDeleted}
                onLoadMore={onLoadMoreSoftDeleted}
                itemLabel="tâches à supprimer"
              />
            )}
          </div>
        ) : (
          <div className="py-4 px-4 border border-dashed border-[var(--cdh-border-subtle)] rounded-cdh-lg text-center text-xs text-[var(--cdh-text-tertiary)] font-medium">
            Aucune tâche en attente de suppression.
          </div>
        )}
      </MeetingSectionShell>

      {/* Sous-section 3 : Tâches attribuées par associé (Plan d'action Point N+1) */}
      {users.map((u) => {
        const userPending = pendingByUserId.get(u.id) || [];

        return (
          <MeetingSectionShell
            key={u.id}
            sectionId={`meeting-section-unassigned-${u.id}`}
            dataAnchor={String(u.id)}
            avatar={{
              name: u.name,
              initials: u.initials,
              color: u.avatar_color,
              src: u.avatar_url,
            }}
            title={u.name}
            subtitle={
              userPending.length === 0
                ? `Aucune tâche prévue pour le Point ${sprint.number + 1}`
                : `${userPending.length} tâche${userPending.length > 1 ? 's' : ''} planifiée${userPending.length > 1 ? 's' : ''} pour le Point ${sprint.number + 1}`
            }
            badges={
              <Badge variant={userPending.length > 0 ? 'accent' : 'neutral'} pill>
                {userPending.length} planifiée{userPending.length > 1 ? 's' : ''}
              </Badge>
            }
          >
            {userPending.length > 0 ? (
              <div className="space-y-2.5">
                {userPending.map((t) => (
                  <ActionPlanTaskCard
                    key={t.id}
                    task={t}
                    kind="assigned"
                    ownerId={u.id}
                    users={users}
                    isAdmin={isAdmin}
                    currentUserId={currentUserId}
                    isReadOnly={isReadOnly}
                    onAssignTask={onAssignTask}
                    onEditPendingTask={onEditPendingTask}
                    onDeleteTask={onDeleteTask}
                  />
                ))}
              </div>
            ) : (
              <div className="py-4 px-4 border border-dashed border-[var(--cdh-border-subtle)] rounded-cdh-lg text-center text-xs text-[var(--cdh-text-tertiary)] font-medium">
                Aucune tâche attribuée pour la semaine prochaine.
              </div>
            )}
          </MeetingSectionShell>
        );
      })}

      {onLoadMorePending && (
        <InfiniteScrollSentinel
          hasMore={!!pendingPagination?.has_more}
          isLoadingMore={isLoadingMorePending}
          onLoadMore={onLoadMorePending}
          itemLabel="tâches planifiées"
        />
      )}
    </div>
  );
};
