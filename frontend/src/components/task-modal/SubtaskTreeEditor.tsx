import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CheckSquare, CornerDownRight, GripVertical, Plus, Square, Trash2, X } from 'lucide-react';
import { ModalSubtaskNode } from '../../hooks/useSubtaskTreeEditor';
import { SUBTASK_DEPTH_THEME } from '../../utils/subtasks';
import { BlurredIconSwap } from '../BlurredIconSwap';
import { AutoResizeTextarea, Button } from '../ui';

interface SubtaskTreeEditorProps {
  nodes: ModalSubtaskNode[];
  stats: { total: number; done: number };
  isOpen: boolean;
  onAddRoot: (title: string) => boolean;
  onAddChild: (parentTempId: string, title: string) => boolean;
  onRemove: (tempId: string) => void;
  onToggle: (tempId: string) => void;
  onUpdateTitle: (tempId: string, title: string) => void;
  onUpdateDescription: (tempId: string, description: string) => void;
  onReorderSiblings: (
    parentKey: string,
    draggedTempId: string,
    targetTempId: string,
    position: 'before' | 'after'
  ) => void;
}

const DONE_SUBTASK_ICON = (
  <CheckSquare className="w-4 h-4 text-[var(--cdh-success)]" strokeWidth={1.75} />
);
const TODO_SUBTASK_ICON = (
  <Square
    className="w-4 h-4 text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-text-secondary)]"
    strokeWidth={1.75}
  />
);

/**
 * Retourne le premier ancêtre scrollable verticalement d'un élément (ex. corps de modale).
 */
function findScrollableAncestor(el: HTMLElement | null): HTMLElement | null {
  let cursor = el?.parentElement ?? null;
  while (cursor) {
    if (cursor.scrollHeight > cursor.clientHeight) {
      const { overflowY } = window.getComputedStyle(cursor);
      if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
        return cursor;
      }
    }
    cursor = cursor.parentElement;
  }
  return null;
}

/**
 * Zone de texte auto-extensible façon Notion/Todoist pour le détail inline d'une sous-tâche.
 * Monte uniquement un bouton léger tant que le détail est vide et non focalisé.
 */
const SubtaskDetailInlineInput = React.memo<{
  value: string;
  label: string;
  onChange: (value: string) => void;
}>(({ value, label, onChange }) => {
  const [isEditing, setIsEditing] = useState(false);
  const hasValue = value.trim().length > 0;
  const showTextarea = isEditing || value.length > 0;

  return (
    <div className="flex items-start gap-1.5 pl-[44px] pr-1 mt-1">
      <span
        aria-hidden="true"
        className={`text-[11px] font-semibold leading-[1.35] select-none shrink-0 ${
          hasValue ? 'text-[var(--cdh-accent)]' : 'text-[var(--cdh-text-tertiary)]'
        }`}
      >
        →
      </span>
      {showTextarea ? (
        <AutoResizeTextarea
          rows={1}
          autoFocus={isEditing && value.length === 0}
          aria-label={label}
          placeholder="Ajouter un détail..."
          value={value}
          onFocus={() => setIsEditing(true)}
          onBlur={() => setIsEditing(false)}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              (e.target as HTMLElement).blur();
            }
          }}
          className="flex-1 min-w-0 bg-transparent border-0 rounded-cdh-xs px-1 py-0 text-[11px] leading-[1.35] text-[var(--cdh-text-secondary)] placeholder:text-[var(--cdh-text-tertiary)] placeholder:italic focus:outline-none focus:bg-[var(--cdh-surface-input)] focus:text-[var(--cdh-text-primary)] focus:ring-1 focus:ring-[var(--cdh-border-subtle)] select-text"
        />
      ) : (
        <button
          type="button"
          aria-label={label}
          onClick={() => setIsEditing(true)}
          className="flex-1 min-w-0 bg-transparent border-0 rounded-cdh-xs px-1 py-0 text-left text-[11px] leading-[1.35] italic text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-text-secondary)] cursor-text focus:outline-none focus:ring-1 focus:ring-[var(--cdh-border-subtle)]"
        >
          Ajouter un détail...
        </button>
      )}
    </div>
  );
});

SubtaskDetailInlineInput.displayName = 'SubtaskDetailInlineInput';

const AddRootSubtaskForm = React.memo<{
  inputId: string;
  isOpen: boolean;
  onAddRoot: (title: string) => boolean;
}>(({ inputId, isOpen, onAddRoot }) => {
  const [newRootTitle, setNewRootTitle] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setNewRootTitle('');
    }
  }, [isOpen]);

  const handleAdd = () => {
    if (onAddRoot(newRootTitle)) {
      setNewRootTitle('');
    }
  };

  return (
    <div className="flex items-start gap-2">
      <AutoResizeTextarea
        id={inputId}
        rows={1}
        singleLine
        placeholder="Ajouter une étape..."
        value={newRootTitle}
        onChange={(e) => setNewRootTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            handleAdd();
          }
        }}
        className="flex-1 min-w-0 min-h-[38px] sm:min-h-[34px] px-3 py-2 bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-subtle)] rounded-cdh-md text-xs leading-snug text-[var(--cdh-text-primary)] placeholder:text-[var(--cdh-text-tertiary)] focus:border-[var(--cdh-border-focus)] focus:ring-2 focus:ring-[var(--cdh-accent-soft)] focus:outline-none"
      />
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={handleAdd}
        leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={2} />}
        className="shrink-0"
      >
        Ajouter
      </Button>
    </div>
  );
});

AddRootSubtaskForm.displayName = 'AddRootSubtaskForm';

const AddChildSubtaskForm = React.memo<{
  parentTempId: string;
  branchClass: string;
  onAddChild: (parentTempId: string, title: string) => boolean;
  onCancel: () => void;
}>(({ parentTempId, branchClass, onAddChild, onCancel }) => {
  const [newChildTitle, setNewChildTitle] = useState('');

  const handleAdd = () => {
    if (onAddChild(parentTempId, newChildTitle)) {
      setNewChildTitle('');
      onCancel();
    }
  };

  return (
    <div className={`${branchClass} flex items-start gap-2 py-1`}>
      <AutoResizeTextarea
        rows={1}
        singleLine
        autoFocus
        placeholder="Nouvelle sous-étape..."
        value={newChildTitle}
        onChange={(e) => setNewChildTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            handleAdd();
          } else if (e.key === 'Escape') {
            onCancel();
          }
        }}
        className="flex-1 min-w-0 min-h-[38px] sm:min-h-[34px] px-2.5 py-2 bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-subtle)] rounded-cdh-sm text-xs leading-snug text-[var(--cdh-text-primary)] focus:ring-2 focus:ring-[var(--cdh-accent-soft)] focus:border-[var(--cdh-border-focus)] focus:outline-none"
      />
      <Button type="button" size="sm" variant="primary" onClick={handleAdd}>
        Ajouter
      </Button>
      <button
        type="button"
        aria-label="Annuler l'ajout"
        onClick={onCancel}
        className="p-1 text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-text-primary)] cursor-pointer shrink-0"
      >
        <X className="w-4 h-4" strokeWidth={1.75} />
      </button>
    </div>
  );
});

AddChildSubtaskForm.displayName = 'AddChildSubtaskForm';

interface SubtaskNodeItemProps {
  sub: ModalSubtaskNode;
  parentKey: string;
  depth: number;
  activeChildParentTempId: string | null;
  draggedTempId: string | null;
  dropTargetTempId: string | null;
  dropTargetParentKey: string | null;
  dropTargetPosition: 'before' | 'after' | null;
  onStartDrag: (e: React.PointerEvent, tempId: string, parentKey: string) => void;
  onToggle: (tempId: string) => void;
  onUpdateTitle: (tempId: string, title: string) => void;
  onUpdateDescription: (tempId: string, description: string) => void;
  onRemove: (tempId: string) => void;
  onToggleAddChild: (tempId: string) => void;
  onAddChild: (parentTempId: string, title: string) => boolean;
  onCancelAddChild: () => void;
}

const SubtaskNodeItem = React.memo<SubtaskNodeItemProps>(
  ({
    sub,
    parentKey,
    depth,
    activeChildParentTempId,
    draggedTempId,
    dropTargetTempId,
    dropTargetParentKey,
    dropTargetPosition,
    onStartDrag,
    onToggle,
    onUpdateTitle,
    onUpdateDescription,
    onRemove,
    onToggleAddChild,
    onAddChild,
    onCancelAddChild,
  }) => {
    const theme = SUBTASK_DEPTH_THEME[depth] || SUBTASK_DEPTH_THEME[3];
    const childTheme = SUBTASK_DEPTH_THEME[Math.min(depth + 1, 3)];
    const isAddingChildHere = activeChildParentTempId === sub.tempId;
    const isDragged = draggedTempId === sub.tempId;
    const isDropBefore =
      dropTargetTempId === sub.tempId &&
      dropTargetParentKey === parentKey &&
      dropTargetPosition === 'before';
    const isDropAfter =
      dropTargetTempId === sub.tempId &&
      dropTargetParentKey === parentKey &&
      dropTargetPosition === 'after';

    return (
      <div
        data-subtask-node={sub.tempId}
        data-subtask-parent={parentKey}
        className={`relative space-y-1.5 transition-opacity ${
          isDragged
            ? 'opacity-40 ring-2 ring-[var(--cdh-accent)]/60 rounded-cdh-lg bg-[var(--cdh-accent-soft)]'
            : ''
        }`}
      >
        {isDropBefore && (
          <div className="pointer-events-none absolute -top-1 left-0 right-0 z-10 h-1 rounded-full bg-[var(--cdh-accent)] shadow-xs" />
        )}

        <div
          onPointerDown={(e) => {
            const target = e.target as HTMLElement;
            if (target.closest('input, button, select, textarea, a')) return;
            onStartDrag(e, sub.tempId, parentKey);
          }}
          className={`flex flex-col px-2.5 py-1.5 rounded-cdh-lg border text-xs transition-colors group/sub touch-pan-y ${theme.modalCardClass}`}
          title={`${theme.label} — Glisser la poignée pour réordonner`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-1.5 flex-1 min-w-0">
              <button
                type="button"
                aria-label={`Réordonner « ${sub.title || 'sous-tâche'} »`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  onStartDrag(e, sub.tempId, parentKey);
                }}
                className="p-0.5 -ml-0.5 mt-0.5 text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-text-primary)] cursor-grab active:cursor-grabbing shrink-0 touch-none rounded hover:bg-[var(--cdh-surface-control)]"
                title="Maintenir et glisser pour réordonner"
              >
                <GripVertical className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>

              {depth === 0 ? (
                <span className={`w-2 h-2 mt-1.5 rounded-full shrink-0 ${theme.dotClass}`} />
              ) : (
                <CornerDownRight
                  className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${theme.iconColorClass}`}
                  strokeWidth={1.75}
                />
              )}

              <button
                type="button"
                aria-pressed={sub.is_done}
                aria-label={
                  sub.is_done
                    ? `Marquer « ${sub.title} » comme à faire`
                    : `Marquer « ${sub.title} » comme terminée`
                }
                onClick={() => onToggle(sub.tempId)}
                className="flex items-center mt-0.5 shrink-0 cursor-pointer"
              >
                <BlurredIconSwap
                  active={sub.is_done}
                  activeIcon={DONE_SUBTASK_ICON}
                  inactiveIcon={TODO_SUBTASK_ICON}
                />
              </button>

              <AutoResizeTextarea
                rows={1}
                singleLine
                enterAction="blur"
                aria-label="Intitulé de la sous-étape"
                value={sub.title}
                onChange={(e) => onUpdateTitle(sub.tempId, e.target.value)}
                className={`flex-1 bg-transparent border-0 p-0 py-0.5 text-xs font-medium leading-snug focus:outline-none focus:ring-0 min-w-0 select-text ${
                  sub.is_done
                    ? 'line-through text-[var(--cdh-text-tertiary)]'
                    : 'text-[var(--cdh-text-primary)]'
                }`}
              />
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {sub.children.length > 0 && (
                <span className="text-[11px] font-semibold text-[var(--cdh-text-secondary)] bg-[var(--cdh-surface-control)] px-1.5 py-0.5 rounded-full tabular-nums">
                  {sub.children.length}
                </span>
              )}

              {depth < 3 && (
                <button
                  type="button"
                  aria-label={`Ajouter une sous-étape à ${sub.title}`}
                  onClick={() => onToggleAddChild(sub.tempId)}
                  className="p-1 text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-accent)] hover:bg-[var(--cdh-accent-soft)] rounded-lg cursor-pointer transition-colors"
                  title="Ajouter une sous-étape imbriquée"
                >
                  <CornerDownRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              )}

              <button
                type="button"
                aria-label={`Supprimer ${sub.title}`}
                onClick={() => onRemove(sub.tempId)}
                className="p-1 text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-danger)] hover:bg-[var(--cdh-danger-soft)] rounded-lg cursor-pointer transition-colors"
                title="Supprimer cette sous-tâche et ses sous-étapes"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>
          </div>

          <SubtaskDetailInlineInput
            value={sub.description}
            label={`Détail de « ${sub.title || 'sous-étape'} »`}
            onChange={(val) => onUpdateDescription(sub.tempId, val)}
          />
        </div>

        {isDropAfter && (
          <div className="pointer-events-none absolute -bottom-1 left-0 right-0 z-10 h-1 rounded-full bg-[var(--cdh-accent)] shadow-xs" />
        )}

        {sub.children.length > 0 && (
          <SubtaskBranchList
            list={sub.children}
            parentKey={sub.tempId}
            depth={depth + 1}
            activeChildParentTempId={activeChildParentTempId}
            draggedTempId={draggedTempId}
            dropTargetTempId={dropTargetTempId}
            dropTargetParentKey={dropTargetParentKey}
            dropTargetPosition={dropTargetPosition}
            onStartDrag={onStartDrag}
            onToggle={onToggle}
            onUpdateTitle={onUpdateTitle}
            onUpdateDescription={onUpdateDescription}
            onRemove={onRemove}
            onToggleAddChild={onToggleAddChild}
            onAddChild={onAddChild}
            onCancelAddChild={onCancelAddChild}
          />
        )}

        {isAddingChildHere && (
          <AddChildSubtaskForm
            parentTempId={sub.tempId}
            branchClass={childTheme.branchClass}
            onAddChild={onAddChild}
            onCancel={onCancelAddChild}
          />
        )}
      </div>
    );
  }
);

SubtaskNodeItem.displayName = 'SubtaskNodeItem';

interface SubtaskBranchListProps {
  list: ModalSubtaskNode[];
  parentKey: string;
  depth: number;
  activeChildParentTempId: string | null;
  draggedTempId: string | null;
  dropTargetTempId: string | null;
  dropTargetParentKey: string | null;
  dropTargetPosition: 'before' | 'after' | null;
  onStartDrag: (e: React.PointerEvent, tempId: string, parentKey: string) => void;
  onToggle: (tempId: string) => void;
  onUpdateTitle: (tempId: string, title: string) => void;
  onUpdateDescription: (tempId: string, description: string) => void;
  onRemove: (tempId: string) => void;
  onToggleAddChild: (tempId: string) => void;
  onAddChild: (parentTempId: string, title: string) => boolean;
  onCancelAddChild: () => void;
}

const SubtaskBranchList = React.memo<SubtaskBranchListProps>(
  ({
    list,
    parentKey,
    depth,
    activeChildParentTempId,
    draggedTempId,
    dropTargetTempId,
    dropTargetParentKey,
    dropTargetPosition,
    onStartDrag,
    onToggle,
    onUpdateTitle,
    onUpdateDescription,
    onRemove,
    onToggleAddChild,
    onAddChild,
    onCancelAddChild,
  }) => {
    const theme = SUBTASK_DEPTH_THEME[depth] || SUBTASK_DEPTH_THEME[3];

    return (
      <div className={`space-y-1.5 ${depth > 0 ? theme.branchClass : ''}`}>
        {list.map((sub) => (
          <SubtaskNodeItem
            key={sub.tempId}
            sub={sub}
            parentKey={parentKey}
            depth={depth}
            activeChildParentTempId={activeChildParentTempId}
            draggedTempId={draggedTempId}
            dropTargetTempId={dropTargetTempId}
            dropTargetParentKey={dropTargetParentKey}
            dropTargetPosition={dropTargetPosition}
            onStartDrag={onStartDrag}
            onToggle={onToggle}
            onUpdateTitle={onUpdateTitle}
            onUpdateDescription={onUpdateDescription}
            onRemove={onRemove}
            onToggleAddChild={onToggleAddChild}
            onAddChild={onAddChild}
            onCancelAddChild={onCancelAddChild}
          />
        ))}
      </div>
    );
  }
);

SubtaskBranchList.displayName = 'SubtaskBranchList';

/**
 * Éditeur hiérarchique de sous-tâches avec glisser-déposer par Pointer Events (jusqu'à 4 niveaux).
 */
export const SubtaskTreeEditor = React.memo<SubtaskTreeEditorProps>(
  ({
    nodes,
    stats,
    isOpen,
    onAddRoot,
    onAddChild,
    onRemove,
    onToggle,
    onUpdateTitle,
    onUpdateDescription,
    onReorderSiblings,
  }) => {
    const rootInputId = useId();
    const [activeChildParentTempId, setActiveChildParentTempId] = useState<string | null>(null);
    const [draggedSubtask, setDraggedSubtask] = useState<{
      tempId: string;
      parentKey: string;
    } | null>(null);
    const [subtaskDropTarget, setSubtaskDropTarget] = useState<{
      tempId: string;
      parentKey: string;
      position: 'before' | 'after';
    } | null>(null);

    const subtasksContainerRef = useRef<HTMLDivElement>(null);
    const activeDragRef = useRef<{
      tempId: string;
      parentKey: string;
      startY: number;
      isDragging: boolean;
    } | null>(null);
    const dropTargetRef = useRef<{
      tempId: string;
      parentKey: string;
      position: 'before' | 'after';
    } | null>(null);
    const dragCleanupRef = useRef<(() => void) | null>(null);

    useEffect(() => {
      if (!isOpen) {
        dragCleanupRef.current?.();
        setActiveChildParentTempId(null);
        setDraggedSubtask(null);
        setSubtaskDropTarget(null);
      }
    }, [isOpen]);

    useEffect(() => {
      return () => {
        dragCleanupRef.current?.();
      };
    }, []);

    const handleToggleAddChild = useCallback((tempId: string) => {
      setActiveChildParentTempId((prev) => (prev === tempId ? null : tempId));
    }, []);

    const handleCancelAddChild = useCallback(() => {
      setActiveChildParentTempId(null);
    }, []);

    const startSubtaskPointerDrag = useCallback(
      (e: React.PointerEvent, tempId: string, parentKey: string) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.stopPropagation();

        dragCleanupRef.current?.();

        const scrollContainer = findScrollableAncestor(subtasksContainerRef.current);
        let cachedSiblings: Array<{ tempId: string; initialMidpoint: number }> | null = null;
        let initialScrollTop = 0;
        let rafId: number | null = null;
        let latestClientY = e.clientY;

        activeDragRef.current = {
          tempId,
          parentKey,
          startY: e.clientY,
          isDragging: false,
        };
        dropTargetRef.current = null;

        const processDragFrame = () => {
          rafId = null;
          const drag = activeDragRef.current;
          const container = subtasksContainerRef.current;
          if (!drag || !container || !drag.isDragging) return;

          if (scrollContainer) {
            const scrollRect = scrollContainer.getBoundingClientRect();
            if (latestClientY < scrollRect.top + 28) {
              scrollContainer.scrollTop -= 8;
            } else if (latestClientY > scrollRect.bottom - 28) {
              scrollContainer.scrollTop += 8;
            }
          }

          if (!cachedSiblings) {
            initialScrollTop = scrollContainer?.scrollTop ?? 0;
            cachedSiblings = Array.from(
              container.querySelectorAll<HTMLElement>('[data-subtask-node]')
            )
              .filter(
                (el) =>
                  el.dataset.subtaskParent === drag.parentKey &&
                  el.dataset.subtaskNode !== drag.tempId
              )
              .map((el) => {
                const rect = el.getBoundingClientRect();
                return {
                  tempId: el.dataset.subtaskNode || '',
                  initialMidpoint: rect.top + rect.height / 2,
                };
              })
              .filter((item) => item.tempId !== '')
              .sort((a, b) => a.initialMidpoint - b.initialMidpoint);
          }

          if (cachedSiblings.length === 0) {
            dropTargetRef.current = null;
            setSubtaskDropTarget(null);
            return;
          }

          const scrollDelta = (scrollContainer?.scrollTop ?? 0) - initialScrollTop;

          let nextTarget: { tempId: string; parentKey: string; position: 'before' | 'after' } = {
            tempId: cachedSiblings[cachedSiblings.length - 1].tempId,
            parentKey: drag.parentKey,
            position: 'after',
          };

          for (const item of cachedSiblings) {
            const midpoint = item.initialMidpoint - scrollDelta;
            if (latestClientY < midpoint) {
              nextTarget = {
                tempId: item.tempId,
                parentKey: drag.parentKey,
                position: 'before',
              };
              break;
            }
          }

          const prev = dropTargetRef.current;
          if (
            !prev ||
            prev.tempId !== nextTarget.tempId ||
            prev.parentKey !== nextTarget.parentKey ||
            prev.position !== nextTarget.position
          ) {
            dropTargetRef.current = nextTarget;
            setSubtaskDropTarget(nextTarget);
          }
        };

        const handlePointerMove = (moveEvent: PointerEvent) => {
          const drag = activeDragRef.current;
          if (!drag) return;
          latestClientY = moveEvent.clientY;

          if (!drag.isDragging) {
            if (Math.abs(moveEvent.clientY - drag.startY) < 4) return;
            drag.isDragging = true;
            document.body.style.userSelect = 'none';
            setDraggedSubtask({ tempId: drag.tempId, parentKey: drag.parentKey });
          }

          if (rafId === null) {
            rafId = window.requestAnimationFrame(processDragFrame);
          }
        };

        const cleanup = () => {
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
            rafId = null;
          }
          window.removeEventListener('pointermove', handlePointerMove);
          window.removeEventListener('pointerup', handlePointerUp);
          window.removeEventListener('pointercancel', handlePointerUp);
          document.body.style.userSelect = '';
          dragCleanupRef.current = null;
        };

        const handlePointerUp = () => {
          const drag = activeDragRef.current;
          const target = dropTargetRef.current;

          if (drag?.isDragging && target) {
            onReorderSiblings(drag.parentKey, drag.tempId, target.tempId, target.position);
          }

          activeDragRef.current = null;
          dropTargetRef.current = null;
          setDraggedSubtask(null);
          setSubtaskDropTarget(null);
          cleanup();
        };

        dragCleanupRef.current = cleanup;
        window.addEventListener('pointermove', handlePointerMove);
        window.addEventListener('pointerup', handlePointerUp);
        window.addEventListener('pointercancel', handlePointerUp);
      },
      [onReorderSiblings]
    );

    return (
      <div className="pt-2.5 border-t border-[var(--cdh-border-hairline)] space-y-2">
        <div className="flex items-center justify-between">
          <label
            htmlFor={rootInputId}
            className="text-[11px] font-bold text-[var(--cdh-text-secondary)] uppercase tracking-wider"
          >
            Sous-tâches
          </label>
          {stats.total > 0 && (
            <span className="text-[11px] text-[var(--cdh-text-secondary)] font-semibold bg-[var(--cdh-surface-control)] px-2 py-0.5 rounded-full tabular-nums">
              {stats.done}/{stats.total} validées
            </span>
          )}
        </div>

        {nodes.length > 0 && (
          <div ref={subtasksContainerRef} className="py-0.5">
            <SubtaskBranchList
              list={nodes}
              parentKey="root"
              depth={0}
              activeChildParentTempId={activeChildParentTempId}
              draggedTempId={draggedSubtask?.tempId ?? null}
              dropTargetTempId={subtaskDropTarget?.tempId ?? null}
              dropTargetParentKey={subtaskDropTarget?.parentKey ?? null}
              dropTargetPosition={subtaskDropTarget?.position ?? null}
              onStartDrag={startSubtaskPointerDrag}
              onToggle={onToggle}
              onUpdateTitle={onUpdateTitle}
              onUpdateDescription={onUpdateDescription}
              onRemove={onRemove}
              onToggleAddChild={handleToggleAddChild}
              onAddChild={onAddChild}
              onCancelAddChild={handleCancelAddChild}
            />
          </div>
        )}

        <AddRootSubtaskForm inputId={rootInputId} isOpen={isOpen} onAddRoot={onAddRoot} />
      </div>
    );
  }
);

SubtaskTreeEditor.displayName = 'SubtaskTreeEditor';
