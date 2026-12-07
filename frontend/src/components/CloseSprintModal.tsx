import React, { useState, useEffect, useId } from 'react';
import { Sprint, SprintMeetingSummary } from '../types';
import { MODAL_FORM_BODY_CLASS, MODAL_FORM_FOOTER_CLASS } from '../utils/modalViewport';
import { prefersReducedMotion } from '../utils/taskMotion';
import { playSound } from '../audio/soundSystem';
import { AnimatedNumber, Badge, Button, Modal } from './ui';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';

interface CloseSprintModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentSprint: Sprint | null;
  meetingSummary: SprintMeetingSummary;
  onConfirmClose: (nextName: string, notes: string) => Promise<void>;
}

/**
 * Modale épurée Apple Liquid Glass de validation & clôture de réunion hebdomadaire :
 * résumé visuel synthétique basé sur les compteurs exacts du serveur.
 */
export const CloseSprintModal: React.FC<CloseSprintModalProps> = ({
  isOpen,
  onClose,
  currentSprint,
  meetingSummary,
  onConfirmClose,
}) => {
  const nextNumber = (currentSprint?.number ?? 0) + 1;
  const nextNameInputId = useId();
  const notesInputId = useId();

  const [nextName, setNextName] = useState(
    `Point ${nextNumber} — ${new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}`
  );
  const [notes, setNotes] = useState('Clôture validée en fin de réunion des associés.');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ringProgress, setRingProgress] = useState(0);

  const doneCount = meetingSummary.done_count;
  const carryOverCount = meetingSummary.carry_over_count;
  const assignedPendingCount = meetingSummary.pending_assigned_count;
  const unassignedPendingCount = meetingSummary.pending_unassigned_count;
  const softDeletedCount = meetingSummary.soft_deleted_count ?? 0;
  const decidedQuestionsCount = meetingSummary.decided_questions_count;
  const totalQuestionsCount = meetingSummary.questions_total;

  const totalSprintTasks = doneCount + carryOverCount;
  const completionPercent =
    totalSprintTasks > 0 ? Math.round((doneCount / totalSprintTasks) * 100) : 100;

  useEffect(() => {
    if (!isOpen) {
      setRingProgress(0);
      return;
    }
    if (prefersReducedMotion()) {
      setRingProgress(completionPercent);
      return;
    }
    setRingProgress(0);
    const raf = window.requestAnimationFrame(() => {
      setRingProgress(completionPercent);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, completionPercent]);

  useEffect(() => {
    if (isOpen && currentSprint) {
      const n = currentSprint.number + 1;
      setNextName(
        `Point ${n} — ${new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}`
      );
      setNotes('Clôture validée en fin de réunion des associés.');
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, currentSprint?.id]);

  if (!currentSprint) return null;

  const summaryItems = [
    {
      label: 'Terminées',
      value: doneCount,
      icon: <CheckCircle2 className="w-4 h-4 text-[var(--cdh-success)]" strokeWidth={2} />,
      bgClass: 'bg-[var(--cdh-success-soft)]',
    },
    {
      label: 'Reportées',
      value: carryOverCount,
      icon: <ArrowRight className="w-4 h-4 text-[var(--cdh-accent)]" strokeWidth={2} />,
      bgClass: 'bg-[var(--cdh-accent-soft)]',
    },
    {
      label: 'Planifiées',
      value: assignedPendingCount,
      icon: <Sparkles className="w-4 h-4 text-[var(--cdh-secondary)]" strokeWidth={2} />,
      bgClass: 'bg-[var(--cdh-secondary-soft)]',
    },
    {
      label: 'À attribuer',
      value: unassignedPendingCount,
      icon: <UserPlus className="w-4 h-4 text-[var(--cdh-warning)]" strokeWidth={2} />,
      bgClass: 'bg-[var(--cdh-warning-soft)]',
    },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nextName.trim()) {
      setError('Le nom du prochain sprint est obligatoire.');
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      await onConfirmClose(nextName.trim(), notes);
      playSound('done');
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Impossible de clôturer ce sprint.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const footer = (
    <div className="w-full flex items-center justify-end gap-2">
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
        disabled={isSubmitting}
        isLoading={isSubmitting}
        leftIcon={<CheckCircle2 className="w-4 h-4" strokeWidth={2.25} />}
        className="w-full sm:w-auto"
      >
        {isSubmitting ? 'Bascule en cours…' : `Clôturer & Point ${nextNumber}`}
      </Button>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Clôturer ${currentSprint.name}`}
      headerBadge={
        <Badge variant="accent">
          <ArrowRight className="w-3 h-3" strokeWidth={2.25} />
          Point {nextNumber}
        </Badge>
      }
      maxWidthClass="max-w-lg"
      canClose={!isSubmitting}
      asForm
      onSubmit={handleSubmit}
      bodyClassName={MODAL_FORM_BODY_CLASS}
      footerClassName={MODAL_FORM_FOOTER_CLASS}
      footer={footer}
    >
      {error && (
        <div
          role="alert"
          className="px-3 py-2 bg-[var(--cdh-danger-soft)] text-[var(--cdh-danger)] rounded-cdh-md text-xs flex items-center gap-2 font-medium"
        >
          <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={2} />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-2.5">
        <div className="cdh-surface-card rounded-cdh-lg px-3.5 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative w-11 h-11 shrink-0 flex items-center justify-center">
              <svg viewBox="0 0 44 44" className="w-11 h-11 -rotate-90" aria-hidden="true">
                <circle
                  cx="22"
                  cy="22"
                  r="18"
                  fill="none"
                  stroke="var(--cdh-surface-control)"
                  strokeWidth="4"
                />
                <circle
                  cx="22"
                  cy="22"
                  r="18"
                  fill="none"
                  stroke="var(--cdh-success-accent)"
                  strokeWidth="4"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 18}
                  strokeDashoffset={(2 * Math.PI * 18) * (1 - ringProgress / 100)}
                  className="transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none"
                />
              </svg>
              <span className="absolute text-[10.5px] font-bold text-[var(--cdh-text-primary)] tabular-nums">
                <AnimatedNumber value={ringProgress} suffix="%" />
              </span>
            </div>
            <div className="min-w-0">
              <p className="text-[12.5px] font-bold text-[var(--cdh-text-primary)] truncate">
                Bilan du {currentSprint.name}
              </p>
              <p className="text-[11px] text-[var(--cdh-text-secondary)] tabular-nums">
                {doneCount} terminée{doneCount > 1 ? 's' : ''} sur {totalSprintTasks} tâche
                {totalSprintTasks > 1 ? 's' : ''}
              </p>
            </div>
          </div>

          {carryOverCount > 0 && (
            <Badge variant="accent" pill className="shrink-0">
              {carryOverCount} reportée{carryOverCount > 1 ? 's' : ''} → Point {nextNumber}
            </Badge>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {summaryItems.map((item) => (
            <div
              key={item.label}
              className="cdh-surface-card rounded-cdh-md px-3 py-2.5 flex items-center gap-2.5"
            >
              <span
                className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${item.bgClass}`}
              >
                {item.icon}
              </span>
              <div className="min-w-0 leading-tight">
                <div className="text-[15px] font-bold text-[var(--cdh-text-primary)] tabular-nums">
                  <AnimatedNumber value={item.value} />
                </div>
                <div className="text-[11px] font-medium text-[var(--cdh-text-secondary)] truncate">
                  {item.label}
                </div>
              </div>
            </div>
          ))}
        </div>

        {softDeletedCount > 0 && (
          <div className="px-3 py-2 rounded-cdh-md bg-[var(--cdh-danger-soft)] border border-[var(--cdh-danger-accent)]/25 flex items-center justify-between gap-2 text-[12px] text-[var(--cdh-danger)] font-medium">
            <span className="flex items-center gap-2">
              <Trash2 className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
              <span>
                <strong className="tabular-nums">{softDeletedCount}</strong> tâche
                {softDeletedCount > 1 ? 's' : ''} en attente de suppression sera
                {softDeletedCount > 1 ? 'ont' : ''} supprimée
                {softDeletedCount > 1 ? 's' : ''} définitivement.
              </span>
            </span>
          </div>
        )}

        {totalQuestionsCount > 0 && (
          <p className="text-[11.5px] text-[var(--cdh-text-secondary)] px-0.5 tabular-nums">
            Questions archivées :{' '}
            <strong className="text-[var(--cdh-text-primary)]">
              {decidedQuestionsCount}/{totalQuestionsCount}
            </strong>{' '}
            décidée{decidedQuestionsCount > 1 ? 's' : ''}.
          </p>
        )}
      </div>

      <div className="pt-2.5 border-t border-[var(--cdh-border-hairline)]">
        <label
          htmlFor={nextNameInputId}
          className="block text-[11px] font-bold text-[var(--cdh-text-secondary)] uppercase tracking-wider mb-1"
        >
          Prochain sprint *
        </label>
        <div className="relative flex items-center">
          <Calendar
            className="w-4 h-4 text-[var(--cdh-text-tertiary)] absolute left-3 pointer-events-none"
            strokeWidth={1.75}
          />
          <input
            id={nextNameInputId}
            type="text"
            required
            value={nextName}
            onChange={(e) => setNextName(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-subtle)] rounded-cdh-md text-sm text-[var(--cdh-text-primary)] font-medium focus:outline-none focus:border-[var(--cdh-border-focus)] focus:ring-2 focus:ring-[var(--cdh-accent-soft)]"
          />
        </div>
      </div>

      <div className="pt-2.5 border-t border-[var(--cdh-border-hairline)]">
        <label
          htmlFor={notesInputId}
          className="block text-[11px] font-bold text-[var(--cdh-text-secondary)] uppercase tracking-wider mb-1"
        >
          Notes
        </label>
        <textarea
          id={notesInputId}
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Décisions clés de la réunion…"
          className="w-full px-3 py-1.5 bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-subtle)] rounded-cdh-md text-sm text-[var(--cdh-text-primary)] placeholder:text-[var(--cdh-text-tertiary)] focus:outline-none focus:border-[var(--cdh-border-focus)] focus:ring-2 focus:ring-[var(--cdh-accent-soft)]"
        />
      </div>
    </Modal>
  );
};
