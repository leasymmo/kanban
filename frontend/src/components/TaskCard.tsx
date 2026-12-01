import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Task, TaskPriority, TaskStatus, User } from '../types';
import {
  AnimatedNumber,
  Badge,
  ProgressBar,
  PropertyPill,
  TaskMetaBar,
  TaskOriginBadges,
  TaskSubtaskTree,
} from './ui';
import { buildSubtaskTree, calculateSubtaskStats } from '../utils/subtasks';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { playSound } from '../audio/soundSystem';
import { ArrowRight, Check, CheckSquare, ChevronDown, Edit3, RotateCcw, Trash2 } from 'lucide-react';

interface TaskCardProps {
  task: Task;
  allUsers?: User[];
  currentUser?: User | null;
  isReadOnly?: boolean;
  onEdit: (task: Task) => void;
  onDelete: (id: number) => void;
  onToggleSubtask: (subtaskId: number) => void;
  onAddSubtask?: (taskId: number, title: string, parentId?: number | null) => Promise<void>;
  onUpdateStatus?: (taskId: number, newStatus: TaskStatus) => void;
  onAssignTask?: (taskId: number, userId: number | null) => void;
  onQuickUpdateTask?: (taskId: number, patch: { priority?: TaskPriority; due_date?: string | null }) => void;
  onToggleStar?: (taskId: number) => void;
  onDragStart?: (e: React.DragEvent, task: Task) => void;
  onDragEnd?: () => void;
  onDragOverCard?: (e: React.DragEvent, task: Task) => void;
  onDropOnCard?: (e: React.DragEvent, task: Task) => void;
  dropIndicator?: 'before' | 'after' | null;
  isDragging?: boolean;
  autoExpandSubtasks?: boolean;
}

const TaskCardComponent: React.FC<TaskCardProps> = ({
  task,
  allUsers = [],
  currentUser = null,
  isReadOnly = false,
  onEdit,
  onDelete,
  onToggleSubtask,
  onAddSubtask,
  onUpdateStatus,
  onAssignTask,
  onQuickUpdateTask,
  onToggleStar,
  onDragStart,
  onDragEnd,
  onDragOverCard,
  onDropOnCard,
  dropIndicator,
  isDragging,
  autoExpandSubtasks = false,
}) => {
  const [showSubtasks, setShowSubtasks] = useState(autoExpandSubtasks);
  const [hasOpenedSubtasks, setHasOpenedSubtasks] = useState(autoExpandSubtasks);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const [swipeDx, setSwipeDx] = useState(0);
  const [isSwipeArmed, setIsSwipeArmed] = useState(false);

  const swipeRef = useRef<{
    active: boolean;
    armedByHold: boolean;
    requiresHold: boolean;
    aborted: boolean;
    startX: number;
    startY: number;
    dx: number;
    armedSoundPlayed: boolean;
    holdTimer: number | null;
  }>({
    active: false,
    armedByHold: false,
    requiresHold: false,
    aborted: false,
    startX: 0,
    startY: 0,
    dx: 0,
    armedSoundPlayed: false,
    holdTimer: null,
  });

  useEffect(() => {
    if (autoExpandSubtasks) {
      setShowSubtasks(true);
      setHasOpenedSubtasks(true);
    }
  }, [autoExpandSubtasks]);

  useEffect(() => {
    return () => {
      if (swipeRef.current.holdTimer !== null) {
        window.clearTimeout(swipeRef.current.holdTimer);
      }
    };
  }, []);

  const canModify = !isReadOnly && !!task.can_edit;
  const canDelete = !isReadOnly && !!task.can_delete;
  const canStar = !isReadOnly && !!task.can_star;
  const isAdmin = currentUser?.role === 'admin';
  const canSwipeTriage = canModify && !isDesktop && !!onUpdateStatus;

  const nextSwipeTarget = useMemo<{ status: TaskStatus; label: string; colorClass: string }>(() => {
    if (task.status === 'todo' || task.status === 'pending' || task.status === 'blocked') {
      return {
        status: 'in_progress',
        label: task.status === 'blocked' ? 'Reprendre' : 'En cours',
        colorClass: 'bg-[var(--cdh-accent)] text-white',
      };
    }
    if (task.status === 'in_progress') {
      return {
        status: 'done',
        label: 'Terminer',
        colorClass: 'bg-[var(--cdh-success-accent)] text-white',
      };
    }
    return {
      status: 'todo',
      label: 'À faire',
      colorClass: 'bg-slate-600 text-white',
    };
  }, [task.status]);

  const clearHoldTimer = () => {
    if (swipeRef.current.holdTimer !== null) {
      window.clearTimeout(swipeRef.current.holdTimer);
      swipeRef.current.holdTimer = null;
    }
  };

  const resetSwipeGesture = () => {
    clearHoldTimer();
    swipeRef.current.active = false;
    swipeRef.current.armedByHold = false;
    swipeRef.current.aborted = false;
    swipeRef.current.dx = 0;
    swipeRef.current.armedSoundPlayed = false;
    setSwipeDx(0);
    setIsSwipeArmed(false);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!canSwipeTriage || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, a, [role="button"]')) {
      return;
    }
    const touch = e.touches[0];
    const snapParent = e.currentTarget.closest<HTMLElement>('.snap-x');
    const inSnapContainer =
      !!snapParent && window.getComputedStyle(snapParent).scrollSnapType !== 'none';
    clearHoldTimer();
    swipeRef.current = {
      active: true,
      armedByHold: !inSnapContainer,
      requiresHold: inSnapContainer,
      aborted: false,
      startX: touch.clientX,
      startY: touch.clientY,
      dx: 0,
      armedSoundPlayed: false,
      holdTimer: inSnapContainer
        ? window.setTimeout(() => {
            if (swipeRef.current.active && !swipeRef.current.aborted) {
              swipeRef.current.armedByHold = true;
              try {
                navigator.vibrate?.(8);
              } catch {
                // Ignore vibration denial
              }
            }
          }, 150)
        : null,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const st = swipeRef.current;
    if (!st.active || st.aborted || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - st.startX;
    const dy = touch.clientY - st.startY;

    if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx) * 1.1) {
      resetSwipeGesture();
      return;
    }

    if (st.requiresHold && !st.armedByHold && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
      resetSwipeGesture();
      return;
    }

    if (!st.armedByHold) return;
    if (dx <= 10) {
      if (st.dx > 0) {
        st.dx = 0;
        setSwipeDx(0);
        setIsSwipeArmed(false);
      }
      return;
    }

    const clamped = Math.min(88, Math.max(0, dx * 0.72));
    st.dx = clamped;
    setSwipeDx(clamped);
    const armed = clamped >= 52;
    setIsSwipeArmed(armed);
    if (armed && !st.armedSoundPlayed) {
      st.armedSoundPlayed = true;
      playSound('swipeArm');
      try {
        navigator.vibrate?.(10);
      } catch {
        // Ignore vibration denial
      }
    } else if (!armed) {
      st.armedSoundPlayed = false;
    }
  };

  const handleTouchEnd = () => {
    const st = swipeRef.current;
    if (!st.active) {
      clearHoldTimer();
      return;
    }
    const shouldTrigger = st.armedByHold && st.dx >= 52;
    resetSwipeGesture();
    if (shouldTrigger && onUpdateStatus) {
      onUpdateStatus(task.id, nextSwipeTarget.status);
    }
  };

  const assignableUsers = useMemo(
    () => allUsers.filter((u) => u.role !== 'read'),
    [allUsers]
  );

  const { total: totalSubtasks, done: doneSubtasksCount, percent: progressPercent } = useMemo(
    () => calculateSubtaskStats(task.subtasks),
    [task.subtasks]
  );

  const hierarchicalSubtasks = useMemo(
    () => (hasOpenedSubtasks || showSubtasks ? buildSubtaskTree(task.subtasks) : []),
    [hasOpenedSubtasks, showSubtasks, task.subtasks]
  );

  const fallbackAssignee = useMemo(
    () => ({
      name: task.assigned_to_name,
      initials: task.assigned_to_initials,
      color: task.assigned_to_color,
      avatarUrl: task.assigned_to_avatar_url,
    }),
    [task.assigned_to_name, task.assigned_to_initials, task.assigned_to_color, task.assigned_to_avatar_url]
  );

  const handleChangeAssignee = useCallback(
    (userId: number | '') => onAssignTask?.(task.id, userId === '' ? null : userId),
    [onAssignTask, task.id]
  );
  const handleChangeStatus = useCallback(
    (nextStatus: TaskStatus) => onUpdateStatus?.(task.id, nextStatus),
    [onUpdateStatus, task.id]
  );
  const handleChangePriority = useCallback(
    (nextPriority: TaskPriority) => onQuickUpdateTask?.(task.id, { priority: nextPriority }),
    [onQuickUpdateTask, task.id]
  );
  const handleChangeDueDate = useCallback(
    (nextDate: string) => onQuickUpdateTask?.(task.id, { due_date: nextDate || null }),
    [onQuickUpdateTask, task.id]
  );
  const handleToggleStar = useCallback(() => onToggleStar?.(task.id), [onToggleStar, task.id]);

  return (
    <div className="relative">
      {dropIndicator === 'before' && (
        <div className="pointer-events-none h-0.5 bg-[var(--cdh-accent)] rounded-full mb-1.5 shadow-sm animate-pulse motion-reduce:animate-none" />
      )}
      {swipeDx > 4 && (
        <div
          aria-hidden="true"
          className="absolute inset-0 rounded-cdh-lg overflow-hidden pointer-events-none flex items-center pl-3"
        >
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold shadow-sm transition-transform duration-150 ${
              nextSwipeTarget.colorClass
            } ${isSwipeArmed ? 'scale-105 opacity-100' : 'scale-95 opacity-75'}`}
          >
            {nextSwipeTarget.status === 'done' ? (
              <Check className="w-3.5 h-3.5" strokeWidth={2.4} />
            ) : nextSwipeTarget.status === 'todo' ? (
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={2.2} />
            ) : (
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={2.2} />
            )}
            <span>{nextSwipeTarget.label}</span>
          </span>
        </div>
      )}
      <div
        data-task-card-id={task.id}
        data-dragging={isDragging ? 'true' : undefined}
        draggable={canModify && !!onDragStart}
        onDragStart={(e) => canModify && onDragStart && onDragStart(e, task)}
        onDragEnd={() => onDragEnd && onDragEnd()}
        onDragOver={(e) => onDragOverCard && onDragOverCard(e, task)}
        onDrop={(e) => onDropOnCard && onDropOnCard(e, task)}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={resetSwipeGesture}
        style={
          swipeDx > 0
            ? {
                transform: `translate3d(${swipeDx}px, 0, 0)`,
                transition: 'none',
              }
            : {
                transition: 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
              }
        }
        className={`cdh-surface-card cdh-surface-card--lift ${!isDragging ? 'cdh-cv-card ' : ''}rounded-cdh-lg p-3.5 group relative z-[1] ${
          canModify && onDragStart ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
        } ${isDragging ? 'opacity-45 scale-[0.98]' : ''} ${
          task.is_starred ? 'cdh-card-starred' : ''
        } ${!task.is_starred && task.status === 'blocked' ? 'cdh-card-blocked' : ''}`}
      >
        {/* Top Badges */}
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            {task.property_name && (
              <PropertyPill name={task.property_name} color={task.property_color} />
            )}

            {task.status === 'blocked' && !!task.is_starred && (
              <Badge variant="danger" pill>
                Bloqué
              </Badge>
            )}

            {task.priority === 'high' && (
              <Badge variant="danger" pill>
                Urgent
              </Badge>
            )}
            {task.priority === 'low' && (
              <Badge variant="neutral" pill>
                Basse
              </Badge>
            )}

            <TaskOriginBadges isNew={task.is_new} isUnplanned={task.is_unplanned} />
          </div>

          {(canModify || canDelete) && (
            <div className="flex items-center gap-0.5 shrink-0 opacity-100 sm:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 sm:transition-opacity">
              {canModify && (
                <button
                  type="button"
                  onClick={() => onEdit(task)}
                  aria-label="Modifier la tâche"
                  className="min-w-[34px] min-h-[34px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 sm:p-1 text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-accent)] rounded-cdh-sm hover:bg-[var(--cdh-surface-control)] active:scale-95 cursor-pointer transition-colors"
                  title="Modifier la tâche"
                >
                  <Edit3 className="w-4 h-4 sm:w-3.5 sm:h-3.5" strokeWidth={1.75} />
                </button>
              )}

              {canDelete && (
                <button
                  type="button"
                  onClick={() => onDelete(task.id)}
                  aria-label="Supprimer la tâche"
                  className="min-w-[34px] min-h-[34px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 sm:p-1 text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-danger)] rounded-cdh-sm hover:bg-[var(--cdh-danger-soft)] active:scale-95 cursor-pointer transition-colors"
                  title="Supprimer la tâche"
                >
                  <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" strokeWidth={1.75} />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Titre de la tâche */}
        {canModify ? (
          <h4 className="m-0">
            <button
              type="button"
              onClick={() => onEdit(task)}
              className={`w-full text-left font-semibold text-[13.5px] leading-snug transition-colors break-words hover:text-[var(--cdh-accent)] cursor-pointer ${
                task.status === 'done'
                  ? 'line-through text-[var(--cdh-text-secondary)]'
                  : 'text-[var(--cdh-text-primary)]'
              }`}
            >
              {task.title}
            </button>
          </h4>
        ) : (
          <h4
            className={`font-semibold text-[13.5px] leading-snug break-words ${
              task.status === 'done'
                ? 'line-through text-[var(--cdh-text-secondary)]'
                : 'text-[var(--cdh-text-primary)]'
            }`}
          >
            {task.title}
          </h4>
        )}

        {/* Description / Remarques */}
        {task.description && (
          <p className="mt-2 pt-2 border-t border-[var(--cdh-border-hairline)] text-[12px] text-[var(--cdh-text-secondary)] leading-relaxed break-words">
            <span className="text-[var(--cdh-accent)] font-semibold mr-1">→</span>
            {task.description}
          </p>
        )}

        {/* Sous-tâches Checklist hiérarchique */}
        {totalSubtasks > 0 && (
          <div className="mt-3 pt-2.5 border-t border-[var(--cdh-border-hairline)]">
            <button
              type="button"
              aria-expanded={showSubtasks}
              onClick={() => {
                setHasOpenedSubtasks(true);
                setShowSubtasks((prev) => !prev);
              }}
              className="w-full flex items-center justify-between text-xs text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)] font-medium cursor-pointer"
            >
              <span className="flex items-center gap-1.5 tabular-nums">
                <CheckSquare className="w-3.5 h-3.5 text-[var(--cdh-text-tertiary)]" strokeWidth={1.75} />
                Sous-tâches ({doneSubtasksCount}/{totalSubtasks})
              </span>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold tabular-nums">
                  <AnimatedNumber value={progressPercent} suffix="%" />
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${showSubtasks ? 'rotate-180' : ''}`}
                  strokeWidth={1.75}
                />
              </div>
            </button>

            <ProgressBar value={progressPercent} label="Sous-tâches" className="mt-1.5" />

            <div className="cdh-accordion-panel" data-open={showSubtasks ? 'true' : 'false'}>
              <div className="cdh-accordion-inner">
                <div className="cdh-accordion-content">
                  {(hasOpenedSubtasks || showSubtasks) && (
                    <div className="mt-2.5 space-y-1.5 max-h-56 overflow-y-auto pr-1">
                      <TaskSubtaskTree
                        taskId={task.id}
                        nodes={hierarchicalSubtasks}
                        canModify={canModify}
                        onToggleSubtask={onToggleSubtask}
                        onAddSubtask={onAddSubtask}
                        compact
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Footer : Barre d'icônes unifiée */}
        <div
          className="mt-3 pt-2.5 border-t border-[var(--cdh-border-hairline)] flex items-center justify-between gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <TaskMetaBar
            size="sm"
            users={assignableUsers}
            assignedTo={task.assigned_to ?? ''}
            onChangeAssignee={handleChangeAssignee}
            showAssignee={true}
            assigneeEditable={isAdmin && canModify && !!onAssignTask}
            allowUnassign={true}
            fallbackAssignee={fallbackAssignee}
            status={task.status === 'pending' ? 'todo' : task.status}
            onChangeStatus={handleChangeStatus}
            priority={task.priority || 'medium'}
            onChangePriority={handleChangePriority}
            dueDate={task.due_date || ''}
            onChangeDueDate={handleChangeDueDate}
            markOverdue={task.status !== 'done'}
            disabled={!canModify}
            showStar={canStar || !!task.is_starred}
            isStarred={!!task.is_starred}
            canToggleStar={canStar && !!onToggleStar}
            onToggleStar={handleToggleStar}
          />
        </div>
      </div>
      {dropIndicator === 'after' && (
        <div className="pointer-events-none h-0.5 bg-[var(--cdh-accent)] rounded-full mt-1.5 shadow-sm animate-pulse motion-reduce:animate-none" />
      )}
    </div>
  );
};

export const TaskCard = React.memo(TaskCardComponent);
