import React, { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Lock, Star, UserPlus } from 'lucide-react';
import { TaskAssignee, TaskPriority, TaskStatus, User } from '../../types';
import { useAnchoredPopover } from '../../hooks/useAnchoredPopover';
import { formatAssigneesSummary, normalizeAssigneeIds } from '../../utils/assignees';
import { Avatar, AvatarStack } from './Avatar';
import { DatePicker } from './DatePicker';
import { StatusIconPicker } from './StatusIconPicker';
import {
  TASK_PRIORITY_META,
  TaskPriorityIcon,
} from './TaskIcons';

type ActivePopover = 'assignee' | 'priority' | null;

export interface TaskMetaBarProps {
  users: User[];
  assignedTo?: number | '';
  assignedToIds?: number[];
  onChangeAssignee?: (userId: number | '') => void;
  onChangeAssignees?: (userIds: number[]) => void;
  showAssignee?: boolean;
  assigneeEditable?: boolean;
  allowUnassign?: boolean;
  currentUserId?: number | null;
  isAdmin?: boolean;
  fallbackAssignee?: {
    name?: string | null;
    initials?: string | null;
    color?: string | null;
    avatarUrl?: string | null;
  };
  fallbackAssignees?: TaskAssignee[];
  status: TaskStatus;
  onChangeStatus: (status: TaskStatus) => void;
  showStatus?: boolean;
  priority: TaskPriority;
  onChangePriority: (priority: TaskPriority) => void;
  dueDate: string;
  onChangeDueDate: (date: string) => void;
  markOverdue?: boolean;
  size?: 'sm' | 'md';
  disabled?: boolean;
  showStar?: boolean;
  isStarred?: boolean;
  canToggleStar?: boolean;
  onToggleStar?: () => void;
}

/**
 * Barre d'icônes unifiée Apple Liquid Glass pour piloter les métadonnées d'une tâche
 * (Responsable(s) en pile d'avatars interactive, Statut, Priorité, Échéance et étoile)
 * utilisée dans les footers de modale et de carte de tâche.
 */
export const TaskMetaBar = React.memo<TaskMetaBarProps>(({
  users,
  assignedTo = '',
  assignedToIds,
  onChangeAssignee,
  onChangeAssignees,
  showAssignee = true,
  assigneeEditable = true,
  allowUnassign = false,
  currentUserId = null,
  isAdmin = true,
  fallbackAssignee,
  fallbackAssignees,
  status,
  onChangeStatus,
  showStatus = true,
  priority,
  onChangePriority,
  dueDate,
  onChangeDueDate,
  markOverdue = status !== 'done',
  size = 'md',
  disabled = false,
  showStar = false,
  isStarred = false,
  canToggleStar = false,
  onToggleStar,
}) => {
  const [openMenu, setOpenMenu] = useState<ActivePopover>(null);
  const assigneeBtnRef = useRef<HTMLButtonElement>(null);
  const priorityBtnRef = useRef<HTMLButtonElement>(null);
  const activeTriggerRef = openMenu === 'assignee' ? assigneeBtnRef : priorityBtnRef;
  const popoverRef = useRef<HTMLDivElement>(null);
  const handleClose = useCallback(() => setOpenMenu(null), []);

  const isMultiMode = typeof onChangeAssignees === 'function';

  const popoverStyle = useAnchoredPopover({
    isOpen: openMenu !== null,
    onClose: handleClose,
    triggerRef: activeTriggerRef,
    popoverRef,
    width: openMenu === 'assignee' && isMultiMode ? 248 : 220,
    preferredPlacement: 'above',
    minSpaceNeeded: 210,
    gap: 8,
    viewportPadding: 8,
  });

  const selectedIds = useMemo(() => {
    if (Array.isArray(assignedToIds)) {
      return normalizeAssigneeIds(assignedToIds);
    }
    return typeof assignedTo === 'number' && assignedTo > 0 ? [assignedTo] : [];
  }, [assignedToIds, assignedTo]);

  const resolvedAssignees = useMemo<TaskAssignee[]>(() => {
    if (selectedIds.length === 0) {
      return [];
    }
    const userMap = new Map(users.map((u) => [u.id, u]));
    const fallbackMap = new Map((fallbackAssignees || []).map((a) => [a.id, a]));
    const list: TaskAssignee[] = [];
    for (const uid of selectedIds) {
      const u = userMap.get(uid);
      if (u) {
        list.push({
          id: u.id,
          name: u.name,
          initials: u.initials,
          avatar_color: u.avatar_color,
          avatar_url: u.avatar_url ?? null,
        });
        continue;
      }
      const fb = fallbackMap.get(uid);
      if (fb) {
        list.push(fb);
        continue;
      }
      if (uid === selectedIds[0] && fallbackAssignee?.initials) {
        list.push({
          id: uid,
          name: fallbackAssignee.name || 'Associé',
          initials: fallbackAssignee.initials,
          avatar_color: fallbackAssignee.color || '#4B5563',
          avatar_url: fallbackAssignee.avatarUrl ?? null,
        });
      }
    }
    return list;
  }, [selectedIds, users, fallbackAssignees, fallbackAssignee]);

  const commitAssignees = useCallback(
    (nextIds: number[]) => {
      if (onChangeAssignees) {
        onChangeAssignees(nextIds);
      } else if (onChangeAssignee) {
        onChangeAssignee(nextIds[0] ?? '');
      }
    },
    [onChangeAssignees, onChangeAssignee]
  );

  const handleSelectUserOption = useCallback(
    (userId: number) => {
      if (!isMultiMode) {
        commitAssignees([userId]);
        setOpenMenu(null);
        return;
      }

      const isSelected = selectedIds.includes(userId);
      if (isAdmin) {
        if (isSelected) {
          if (!allowUnassign && selectedIds.length <= 1) {
            return;
          }
          commitAssignees(selectedIds.filter((id) => id !== userId));
        } else {
          commitAssignees([...selectedIds, userId]);
        }
        return;
      }

      // Règle utilisateur « write » : peut associer d'autres collaborateurs uniquement s'il reste lui-même associé
      if (currentUserId == null) return;
      if (userId === currentUserId) {
        if (isSelected) {
          if (!allowUnassign || selectedIds.length > 1) {
            return;
          }
          commitAssignees([]);
        } else {
          commitAssignees([currentUserId, ...selectedIds]);
        }
        return;
      }

      if (isSelected) {
        const remaining = selectedIds.filter((id) => id !== userId);
        if (!remaining.includes(currentUserId)) {
          remaining.unshift(currentUserId);
        }
        commitAssignees(remaining);
      } else {
        const next = [...selectedIds];
        if (!next.includes(currentUserId)) {
          next.unshift(currentUserId);
        }
        next.push(userId);
        commitAssignees(next);
      }
    },
    [isMultiMode, isAdmin, allowUnassign, selectedIds, currentUserId, commitAssignees]
  );

  const priorityMeta = TASK_PRIORITY_META[priority] ?? TASK_PRIORITY_META.medium;
  const pillSizeClass = size === 'sm' ? 'w-7 h-7' : 'w-8 h-8';
  const multiPillSizeClass = size === 'sm' ? 'h-7 px-1' : 'h-8 px-1.5';
  const canEditAssigneeBtn = assigneeEditable && !disabled;

  const toggleMenu = (type: Exclude<ActivePopover, null>) => {
    setOpenMenu((prev) => (prev === type ? null : type));
  };

  const assigneeAriaLabel =
    resolvedAssignees.length === 0
      ? 'À attribuer'
      : resolvedAssignees.length === 1
      ? `Responsable : ${resolvedAssignees[0].name}`
      : `Responsables (${resolvedAssignees.length}) : ${resolvedAssignees.map((a) => a.name).join(', ')}`;

  const canClearAll =
    allowUnassign &&
    (isAdmin || (currentUserId != null && selectedIds.length === 1 && selectedIds[0] === currentUserId));

  return (
    <div
      className={`flex items-center ${size === 'sm' ? 'gap-1 sm:gap-1.5' : 'gap-1.5'} flex-wrap`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* 1. Responsable(s) — Prototype 2 : Pile d'avatars interactive */}
      {showAssignee && (
        <button
          ref={assigneeBtnRef}
          type="button"
          disabled={!canEditAssigneeBtn}
          aria-haspopup={isMultiMode ? 'dialog' : 'listbox'}
          aria-expanded={canEditAssigneeBtn ? openMenu === 'assignee' : undefined}
          aria-label={assigneeAriaLabel}
          title={
            resolvedAssignees.length > 0
              ? `${resolvedAssignees.length > 1 ? 'Responsables' : 'Responsable'} : ${formatAssigneesSummary(resolvedAssignees)}`
              : canEditAssigneeBtn
              ? 'Choisir un ou plusieurs responsables'
              : 'À attribuer'
          }
          onClick={() => canEditAssigneeBtn && toggleMenu('assignee')}
          className={`${
            resolvedAssignees.length > 1 ? multiPillSizeClass : pillSizeClass
          } rounded-full flex items-center justify-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] ${
            canEditAssigneeBtn
              ? 'active:scale-95 cursor-pointer hover:ring-2 hover:ring-[var(--cdh-accent-soft)]'
              : 'cursor-default'
          } ${
            resolvedAssignees.length === 0
              ? 'bg-[var(--cdh-warning-soft)] text-[var(--cdh-warning)]'
              : 'bg-[var(--cdh-surface-control)]'
          }`}
        >
          {resolvedAssignees.length > 0 ? (
            <AvatarStack
              assignees={resolvedAssignees}
              maxVisible={2}
              size={size === 'sm' ? 'xs' : 'sm'}
              ringClassName="ring-2 ring-[var(--cdh-surface-card)]"
            />
          ) : (
            <UserPlus className="w-3.5 h-3.5" strokeWidth={2} />
          )}
        </button>
      )}

      {/* 2. Statut */}
      {showStatus && (
        <StatusIconPicker
          status={status}
          onChange={onChangeStatus}
          size={size}
          disabled={disabled}
        />
      )}

      {/* 3. Priorité */}
      <button
        ref={priorityBtnRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={!disabled ? openMenu === 'priority' : undefined}
        aria-label={`Priorité : ${priorityMeta.label}`}
        title={`Priorité : ${priorityMeta.label}`}
        onClick={() => !disabled && toggleMenu('priority')}
        className={`${pillSizeClass} rounded-full flex items-center justify-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] ${
          disabled ? 'cursor-default' : 'active:scale-95 cursor-pointer hover:opacity-85'
        }`}
        style={{ backgroundColor: priorityMeta.bgSoft }}
      >
        <TaskPriorityIcon priority={priority} className="w-3.5 h-3.5" />
      </button>

      {/* 4. Échéance */}
      <DatePicker
        variant="icon-pill"
        size={size}
        markOverdue={markOverdue}
        disabled={disabled}
        value={dueDate}
        onChange={onChangeDueDate}
        ariaLabel="Date d'échéance"
      />

      {/* 5. Mise en avant réunion */}
      {showStar && (
        <button
          type="button"
          disabled={!canToggleStar}
          aria-pressed={isStarred}
          aria-label={
            isStarred
              ? canToggleStar
                ? 'Retirer la mise en avant'
                : 'Mise en avant pour la réunion'
              : 'Mettre en avant pour la réunion'
          }
          title={
            isStarred
              ? canToggleStar
                ? 'Mise en avant activée (cliquer pour retirer)'
                : 'Mise en avant pour la réunion'
              : 'Mettre en avant pour la réunion'
          }
          onClick={(e) => {
            e.stopPropagation();
            if (canToggleStar && onToggleStar) {
              onToggleStar();
            }
          }}
          className={`${pillSizeClass} rounded-full flex items-center justify-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] ${
            isStarred
              ? `bg-[var(--cdh-warning-soft)] text-[var(--cdh-warning-accent)] ${
                  canToggleStar ? 'cursor-pointer active:scale-95 hover:opacity-85' : 'cursor-default'
                }`
              : 'bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-warning-accent)] cursor-pointer active:scale-95'
          }`}
        >
          <Star className={`w-3.5 h-3.5 ${isStarred ? 'fill-current' : ''}`} strokeWidth={2} />
        </button>
      )}

      {/* Popover Liquid Glass portaled dans document.body */}
      {openMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            style={popoverStyle}
            className="fixed z-[80] cdh-glass-overlay rounded-cdh-xl p-1.5 animate-fade-in overflow-y-auto overscroll-contain"
          >
            {openMenu === 'assignee' && (
              <>
                <div className="px-2.5 py-1 flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cdh-text-tertiary)]">
                    {isMultiMode ? 'Responsable(s)' : 'Responsable'}
                  </span>
                  {isMultiMode && selectedIds.length > 0 && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)] tabular-nums">
                      {selectedIds.length}
                    </span>
                  )}
                </div>

                {isMultiMode && !isAdmin && (
                  <p className="mx-1.5 mb-1.5 px-2 py-1 rounded-cdh-sm bg-[var(--cdh-surface-control)] text-[10.5px] leading-snug text-[var(--cdh-text-secondary)]">
                    Vous devez rester associé(e) pour impliquer d’autres collègues.
                  </p>
                )}

                <div
                  role="listbox"
                  aria-label="Responsable(s)"
                  aria-multiselectable={isMultiMode || undefined}
                  className="max-h-56 overflow-y-auto space-y-0.5"
                >
                  {canClearAll && (
                    <button
                      type="button"
                      role="option"
                      aria-selected={selectedIds.length === 0}
                      onClick={() => {
                        commitAssignees([]);
                        setOpenMenu(null);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-cdh-sm text-[12.5px] transition-colors cursor-pointer ${
                        selectedIds.length === 0
                          ? 'bg-[var(--cdh-warning-soft)] text-[var(--cdh-warning)] font-semibold'
                          : 'text-[var(--cdh-text-secondary)] hover:bg-[var(--cdh-surface-control)]'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <UserPlus className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                        <span className="truncate">À attribuer</span>
                      </span>
                      {selectedIds.length === 0 && <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />}
                    </button>
                  )}

                  {users.map((u) => {
                    const isSelected = selectedIds.includes(u.id);
                    const isSelf = currentUserId !== null && u.id === currentUserId;
                    const isSelfLockedForWrite =
                      isMultiMode &&
                      !isAdmin &&
                      isSelf &&
                      isSelected &&
                      (!allowUnassign || selectedIds.length > 1);
                    const isSoleLocked =
                      isMultiMode &&
                      !allowUnassign &&
                      isSelected &&
                      selectedIds.length === 1;
                    const isLocked = isSelfLockedForWrite || isSoleLocked;

                    return (
                      <button
                        key={u.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={isLocked}
                        title={
                          isSelfLockedForWrite
                            ? 'Votre présence est requise tant qu’un collègue est associé'
                            : isSoleLocked
                            ? 'Au moins un associé est requis pour cette tâche'
                            : undefined
                        }
                        onClick={() => !isLocked && handleSelectUserOption(u.id)}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-cdh-sm text-[12.5px] transition-colors ${
                          isLocked ? 'cursor-default opacity-80' : 'cursor-pointer'
                        } ${
                          isSelected
                            ? 'bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)] font-semibold'
                            : 'text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control)]'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {isMultiMode && (
                            <span
                              className={`w-4 h-4 rounded-[5px] flex items-center justify-center border shrink-0 transition-colors ${
                                isSelected
                                  ? 'bg-[var(--cdh-accent)] border-[var(--cdh-accent)] text-white'
                                  : 'border-[var(--cdh-border-subtle)] bg-[var(--cdh-surface-input)]'
                              }`}
                            >
                              {isSelected && <Check className="w-2.5 h-2.5" strokeWidth={2.75} />}
                            </span>
                          )}
                          <Avatar initials={u.initials} color={u.avatar_color} src={u.avatar_url} size="xs" />
                          <span className="truncate">{u.name}</span>
                          {isSelf && (
                            <span className="text-[9.5px] font-semibold px-1.5 py-0.2 rounded-full bg-[var(--cdh-surface-control)] text-[var(--cdh-text-secondary)] shrink-0">
                              Moi
                            </span>
                          )}
                        </span>
                        {isLocked ? (
                          <Lock className="w-3 h-3 text-[var(--cdh-text-tertiary)] shrink-0" strokeWidth={2} />
                        ) : (
                          !isMultiMode && isSelected && <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {openMenu === 'priority' && (
              <>
                <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cdh-text-tertiary)]">
                  Priorité
                </div>
                <div role="listbox" aria-label="Priorité" className="space-y-0.5">
                  {(['low', 'medium', 'high'] as TaskPriority[]).map((pr) => {
                    const meta = TASK_PRIORITY_META[pr];
                    const isSelected = priority === pr;
                    return (
                      <button
                        key={pr}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          onChangePriority(pr);
                          setOpenMenu(null);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-cdh-sm text-[12.5px] transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)] font-semibold'
                            : 'text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control)]'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <TaskPriorityIcon priority={pr} className="w-3.5 h-3.5 shrink-0" />
                          <span>{meta.label}</span>
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2.25} />}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>,
          document.body
        )}
    </div>
  );
});
