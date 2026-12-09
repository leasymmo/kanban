import React, { useState, useEffect, useCallback, useId, useMemo } from 'react';
import { Task, User, Property, TaskPriority, TaskStatus, VoiceDraftPayload } from '../types';
import { useSubtaskTreeEditor } from '../hooks/useSubtaskTreeEditor';
import { SubtaskTreeEditor } from './task-modal/SubtaskTreeEditor';
import { MODAL_FORM_BODY_CLASS, MODAL_FORM_FOOTER_CLASS } from '../utils/modalViewport';
import { getTaskAssigneeIds, getTaskAssignees, normalizeAssigneeIds } from '../utils/assignees';
import { AutoResizeTextarea, Badge, Button, Modal, PropertySelectField, TaskMetaBar } from './ui';
import { AlertCircle, ClipboardList, Mic, Sparkles, Zap } from 'lucide-react';

interface TaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  task?: Task | null;
  sprintId: number;
  currentUser: User | null;
  users: User[];
  properties: Property[];
  initialStatus?: TaskStatus;
  initialPropertyId?: number | null;
  initialAssignedTo?: number | null;
  creationSource?: 'tasks' | 'meeting';
  initialDraft?: VoiceDraftPayload | null;
  voiceTranscript?: string | null;
  onSave: (taskData: any) => Promise<void>;
}

export const TaskModal: React.FC<TaskModalProps> = ({
  isOpen,
  onClose,
  task,
  sprintId,
  currentUser,
  users,
  properties,
  initialStatus = 'todo',
  initialPropertyId = null,
  initialAssignedTo,
  creationSource = 'tasks',
  initialDraft = null,
  voiceTranscript = null,
  onSave
}) => {
  const isEdit = !!task;
  const isAdmin = currentUser?.role === 'admin';
  const canWrite = isAdmin || currentUser?.role === 'write';
  const assignableUsers = useMemo(
    () => users.filter((u) => u.role !== 'read'),
    [users]
  );

  const titleInputId = useId();
  const notesInputId = useId();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [propertyId, setPropertyId] = useState<number | ''>('');
  const [selectedPropertyIds, setSelectedPropertyIds] = useState<number[]>([]);
  const [assignedToIds, setAssignedToIds] = useState<number[]>([]);
  const [dueDate, setDueDate] = useState('');
  const [isStarred, setIsStarred] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    subtaskTree,
    stats: subtaskStats,
    initFromSubtasks,
    initDraftSubtasks,
    resetTree,
    addRootSubtask,
    addChildSubtask,
    removeSubtask,
    toggleSubtask,
    updateSubtaskTitle,
    updateSubtaskDescription,
    reorderSiblings,
    flattenForSubmit,
  } = useSubtaskTreeEditor();

  useEffect(() => {
    if (!isOpen) return;

    if (task) {
      setTitle(task.title);
      setDescription(task.description || '');
      setStatus(task.status === 'pending' ? 'todo' : task.status);
      setPriority(task.priority);
      setPropertyId(task.property_id || '');
      setSelectedPropertyIds(task.property_id ? [task.property_id] : []);
      const existingIds = getTaskAssigneeIds(task);
      if (existingIds.length > 0) {
        setAssignedToIds(existingIds);
      } else if (currentUser?.id && assignableUsers.some((u) => u.id === currentUser.id)) {
        setAssignedToIds([currentUser.id]);
      } else {
        setAssignedToIds(assignableUsers[0]?.id ? [assignableUsers[0].id] : []);
      }
      setDueDate(task.due_date ? task.due_date.substring(0, 10) : '');
      setIsStarred(!!task.is_starred);
      initFromSubtasks(task.subtasks || []);
    } else if (initialDraft) {
      setTitle(initialDraft.title || '');
      setDescription(initialDraft.description || '');
      setStatus(initialDraft.status || initialStatus || 'todo');
      setPriority(initialDraft.priority || 'medium');
      const validPropIds = (initialDraft.property_ids || []).filter((id) =>
        properties.some((p) => p.id === id)
      );
      setPropertyId(validPropIds[0] ?? initialPropertyId ?? '');
      setSelectedPropertyIds(
        validPropIds.length > 0 ? validPropIds : initialPropertyId ? [initialPropertyId] : []
      );
      const draftUserValid =
        initialDraft.assigned_user_id &&
        assignableUsers.some((u) => u.id === initialDraft.assigned_user_id)
          ? initialDraft.assigned_user_id
          : null;
      const defaultSelfId = currentUser?.id && assignableUsers.some((u) => u.id === currentUser.id)
        ? currentUser.id
        : assignableUsers[0]?.id ?? null;

      if (isAdmin) {
        if (draftUserValid) {
          setAssignedToIds([draftUserValid]);
        } else if (initialAssignedTo) {
          setAssignedToIds([initialAssignedTo]);
        } else {
          setAssignedToIds(defaultSelfId ? [defaultSelfId] : []);
        }
      } else {
        const targetExtra = draftUserValid || initialAssignedTo || null;
        if (defaultSelfId && targetExtra && targetExtra !== defaultSelfId) {
          setAssignedToIds([defaultSelfId, targetExtra]);
        } else {
          setAssignedToIds(defaultSelfId ? [defaultSelfId] : []);
        }
      }
      setDueDate(initialDraft.due_date ? initialDraft.due_date.substring(0, 10) : '');
      setIsStarred(!!initialDraft.is_starred);
      if (initialDraft.subtasks && initialDraft.subtasks.length > 0) {
        initDraftSubtasks(initialDraft.subtasks);
      } else {
        resetTree();
      }
    } else {
      setTitle('');
      setDescription('');
      setStatus(initialStatus || 'todo');
      setPriority('medium');
      setPropertyId(initialPropertyId || '');
      setSelectedPropertyIds(initialPropertyId ? [initialPropertyId] : []);
      const defaultSelfId = currentUser?.id && assignableUsers.some((u) => u.id === currentUser.id)
        ? currentUser.id
        : assignableUsers[0]?.id ?? null;

      if (isAdmin) {
        if (initialAssignedTo) {
          setAssignedToIds([initialAssignedTo]);
        } else {
          setAssignedToIds(defaultSelfId ? [defaultSelfId] : []);
        }
      } else if (defaultSelfId && initialAssignedTo && initialAssignedTo !== defaultSelfId) {
        setAssignedToIds([defaultSelfId, initialAssignedTo]);
      } else {
        setAssignedToIds(defaultSelfId ? [defaultSelfId] : []);
      }
      setDueDate('');
      setIsStarred(false);
      resetTree();
    }
    setError(null);
  }, [
    task,
    isOpen,
    initialStatus,
    initialPropertyId,
    initialAssignedTo,
    initialDraft,
    properties,
    isAdmin,
    currentUser?.id,
    assignableUsers,
    initFromSubtasks,
    initDraftSubtasks,
    resetTree,
  ]);

  const toggleSelectedProperty = useCallback((propId: number) => {
    setSelectedPropertyIds((prev) =>
      prev.includes(propId) ? prev.filter((id) => id !== propId) : [...prev, propId]
    );
  }, []);

  const handleSelectAllProperties = useCallback(
    () => setSelectedPropertyIds(properties.map((p) => p.id)),
    [properties]
  );
  const handleSelectNoProperties = useCallback(() => setSelectedPropertyIds([]), []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Le titre de la tâche est obligatoire.');
      return;
    }

    const effectiveAssigneeIds = normalizeAssigneeIds(assignedToIds);

    if (effectiveAssigneeIds.length === 0 && (!isEdit || task?.status !== 'pending')) {
      setError('Au moins un associé responsable est obligatoire.');
      return;
    }

    if (!isAdmin && currentUser && effectiveAssigneeIds.length > 0 && !effectiveAssigneeIds.includes(currentUser.id)) {
      setError('Vous devez rester associé(e) à la tâche pour y impliquer d’autres collègues.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const payload: any = {
        sprint_id: sprintId,
        title: title.trim(),
        description: description.trim(),
        status,
        priority,
        assigned_to: effectiveAssigneeIds[0] ?? null,
        assigned_to_ids: effectiveAssigneeIds,
        due_date: dueDate || null,
        is_starred: isStarred ? 1 : 0,
        subtasks: flattenForSubmit(),
      };

      if (isEdit && task) {
        payload.id = task.id;
        payload.property_id = propertyId !== '' ? Number(propertyId) : null;
      } else {
        payload.property_ids = selectedPropertyIds;
        payload.created_from = creationSource;
        payload.is_unplanned = creationSource === 'tasks' ? 1 : 0;
      }

      await onSave(payload);
      onClose();
    } catch (err: any) {
      setError(err.message || 'Une erreur est survenue lors de l’enregistrement');
    } finally {
      setIsSubmitting(false);
    }
  };

  const multiCount = !isEdit ? selectedPropertyIds.length : 1;
  const isMultiCreate = !isEdit && multiCount > 1;
  const showUnplannedBadge = isEdit ? !!task?.is_unplanned : creationSource === 'tasks';

  const modalTitle = isEdit
    ? task.title
    : isMultiCreate
    ? `Créer ${multiCount} tâches similaires`
    : 'Nouvelle tâche';

  const headerBadge = showUnplannedBadge ? (
    <Badge variant="success">
      <Zap className="w-2.5 h-2.5" strokeWidth={2.25} />
      Complémentaire
    </Badge>
  ) : isEdit && task?.is_new ? (
    <Badge variant="accent">
      <Sparkles className="w-2.5 h-2.5" strokeWidth={2.25} />
      Nouveau
    </Badge>
  ) : (
    <Badge variant="accent">
      <ClipboardList className="w-2.5 h-2.5" strokeWidth={2.25} />
      Planifiée
    </Badge>
  );

  const fallbackAssignees = useMemo(
    () => (task ? getTaskAssignees(task, users) : undefined),
    [task, users]
  );

  const orphanProperty = useMemo(
    () => (task?.property_id ? { id: task.property_id, name: task.property_name } : null),
    [task?.property_id, task?.property_name]
  );

  const footer = (
    <div className="w-full flex flex-wrap items-center justify-between gap-2.5">
      <TaskMetaBar
        users={assignableUsers}
        assignedToIds={assignedToIds}
        onChangeAssignees={setAssignedToIds}
        showAssignee={canWrite}
        assigneeEditable={canWrite && (!isEdit || !!task?.can_edit)}
        allowUnassign={false}
        currentUserId={currentUser?.id ?? null}
        isAdmin={isAdmin}
        fallbackAssignees={fallbackAssignees}
        status={status}
        onChangeStatus={setStatus}
        priority={priority}
        onChangePriority={setPriority}
        dueDate={dueDate}
        onChangeDueDate={setDueDate}
      />

      <div className="flex items-center gap-2 shrink-0 ml-auto">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClose}
          disabled={isSubmitting}
          className="hidden sm:inline-flex"
        >
          Annuler
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          isLoading={isSubmitting}
          disabled={isSubmitting}
        >
          {isSubmitting
            ? 'Enregistrement...'
            : isEdit
            ? 'Enregistrer'
            : isMultiCreate
            ? `Créer les ${multiCount} tâches`
            : 'Créer la tâche'}
        </Button>
      </div>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={modalTitle}
      headerBadge={headerBadge}
      maxWidthClass="max-w-xl"
      canClose={!isSubmitting}
      asForm
      onSubmit={handleSubmit}
      bodyClassName={MODAL_FORM_BODY_CLASS}
      footerClassName={MODAL_FORM_FOOTER_CLASS}
      footer={footer}
    >
      {!isEdit && initialDraft && (
        <div className="px-3 py-2 bg-[var(--cdh-accent-soft)] text-[var(--cdh-text-primary)] border border-[var(--cdh-accent)]/25 rounded-cdh-md text-xs flex items-start gap-2">
          <Mic className="w-3.5 h-3.5 text-[var(--cdh-accent)] shrink-0 mt-0.5" strokeWidth={2} />
          <div className="min-w-0">
            <span className="font-semibold text-[var(--cdh-info)]">Pré-rempli par l’assistant vocal</span>
            {voiceTranscript && (
              <p className="text-[11px] text-[var(--cdh-text-secondary)] italic line-clamp-2 mt-0.5">
                « {voiceTranscript} »
              </p>
            )}
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-3 py-2 bg-[var(--cdh-danger-soft)] text-[var(--cdh-danger)] border border-[var(--cdh-danger-accent)]/30 rounded-cdh-md text-xs flex items-center gap-2 font-medium"
        >
          <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
          <span>{error}</span>
        </div>
      )}

      <div>
        <label
          htmlFor={titleInputId}
          className="block text-[11px] font-bold text-[var(--cdh-text-secondary)] uppercase tracking-wider mb-1"
        >
          Intitulé {isMultiCreate ? 'des tâches' : 'de la tâche'} *
        </label>
        <AutoResizeTextarea
          id={titleInputId}
          rows={1}
          singleLine
          enterAction="submit"
          autoFocus={!isEdit}
          enterKeyHint="done"
          required
          placeholder="Ex: Vérifier le détecteur de fumée..."
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-2 bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-subtle)] rounded-cdh-md text-sm leading-snug text-[var(--cdh-text-primary)] font-medium placeholder:text-[var(--cdh-text-tertiary)] focus:border-[var(--cdh-border-focus)] focus:ring-2 focus:ring-[var(--cdh-accent-soft)] focus:outline-none"
        />
      </div>

      <div className="pt-2.5 border-t border-[var(--cdh-border-hairline)]">
        <label
          htmlFor={notesInputId}
          className="block text-[11px] font-bold text-[var(--cdh-text-secondary)] uppercase tracking-wider mb-1"
        >
          Notes
        </label>
        <AutoResizeTextarea
          id={notesInputId}
          rows={2}
          placeholder="Précisions, suivi devis, contact..."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="w-full px-3 py-2 bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-subtle)] rounded-cdh-md text-sm leading-snug text-[var(--cdh-text-primary)] placeholder:text-[var(--cdh-text-tertiary)] focus:border-[var(--cdh-border-focus)] focus:ring-2 focus:ring-[var(--cdh-accent-soft)] focus:outline-none"
        />
      </div>

      <SubtaskTreeEditor
        nodes={subtaskTree}
        stats={subtaskStats}
        isOpen={isOpen}
        onAddRoot={addRootSubtask}
        onAddChild={addChildSubtask}
        onRemove={removeSubtask}
        onToggle={toggleSubtask}
        onUpdateTitle={updateSubtaskTitle}
        onUpdateDescription={updateSubtaskDescription}
        onReorderSiblings={reorderSiblings}
      />

      <PropertySelectField
        isEdit={isEdit}
        properties={properties}
        propertyId={propertyId}
        onChangePropertyId={setPropertyId}
        selectedPropertyIds={selectedPropertyIds}
        onToggleSelectedProperty={toggleSelectedProperty}
        onSelectAll={handleSelectAllProperties}
        onSelectNone={handleSelectNoProperties}
        orphanProperty={orphanProperty}
      />
    </Modal>
  );
};
