import React, { useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Sprint, User } from '../../types';
import { useAnchoredPopover } from '../../hooks/useAnchoredPopover';
import { Avatar, Button } from '../ui';
import { ensureWhiteTextContrast } from '../../utils/color';
import {
  CheckCircle2,
  ChevronDown,
  Keyboard,
  Lock,
  Plus,
  Shield,
  Users,
} from 'lucide-react';

export type MeetingStepId = 'retro' | 'questions' | 'unassigned';

interface MeetingHeaderProps {
  sprint: Sprint;
  users: User[];
  isAdmin: boolean;
  isReadOnly: boolean;
  meetingStep: MeetingStepId;
  onChangeStep: (step: MeetingStepId) => void;
  animatorId: number;
  onChangeAnimator: (id: number) => void;
  scribeId: number;
  onChangeScribe: (id: number) => void;
  stats: {
    total: number;
    done: number;
    toCarryOver: number;
    unassigned: number;
    toDelete?: number;
  };
  undecidedQuestionsCount: number;
  pendingTotalCount: number;
  softDeletedCount?: number;
  showAddPendingTask: boolean;
  onAddPendingTask: () => void;
  canCreateQuestion: boolean;
  onAddQuestion: () => void;
  onOpenShortcuts: () => void;
  onOpenCloseSprint: () => void;
}

/**
 * Barre de contrôle Liquid Glass de la Vue Réunion, alignée sur TasksToolbar & QuestionsToolbar :
 * sélecteur d'étapes compact à gauche, popover Séance/Rôles + raccourcis + actions à droite.
 */
export const MeetingHeader: React.FC<MeetingHeaderProps> = React.memo(({
  sprint,
  users,
  isAdmin,
  isReadOnly,
  meetingStep,
  onChangeStep,
  animatorId,
  onChangeAnimator,
  scribeId,
  onChangeScribe,
  stats,
  undecidedQuestionsCount,
  pendingTotalCount,
  softDeletedCount = 0,
  showAddPendingTask,
  onAddPendingTask,
  canCreateQuestion,
  onAddQuestion,
  onOpenShortcuts,
  onOpenCloseSprint,
}) => {
  const [isSessionOpen, setIsSessionOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const handleCloseSession = useCallback(() => setIsSessionOpen(false), []);

  const popoverStyle = useAnchoredPopover({
    isOpen: isSessionOpen,
    onClose: handleCloseSession,
    triggerRef,
    popoverRef,
    width: 288,
    align: 'right',
  });

  const steps: Array<{
    id: MeetingStepId;
    step: number;
    shortcut: string;
    mobileLabel: string;
    label: string;
    badgeCount: number | null;
    badgeTone: 'accent' | 'warning';
  }> = [
    {
      id: 'retro',
      step: 1,
      shortcut: '1',
      mobileLabel: 'Rétro',
      label: 'Rétrospective',
      badgeCount: null,
      badgeTone: 'accent',
    },
    {
      id: 'questions',
      step: 2,
      shortcut: '2',
      mobileLabel: 'Questions',
      label: 'Questions',
      badgeCount: undecidedQuestionsCount,
      badgeTone: 'accent',
    },
    {
      id: 'unassigned',
      step: 3,
      shortcut: '3',
      mobileLabel: 'Plan',
      label: "Plan d'action",
      badgeCount: pendingTotalCount + softDeletedCount,
      badgeTone: 'warning',
    },
  ];

  const completionPct =
    stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;

  const animator = users.find((u) => u.id === animatorId) ?? users[0];
  const scribe = users.find((u) => u.id === scribeId) ?? users[0];

  return (
    <div className="relative z-20 shrink-0 cdh-glass-chrome px-2.5 py-2 sm:px-3 sm:py-2 rounded-cdh-xl flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
      {/* Gauche : Sélecteur compact des 3 étapes (1/2/3) */}
      <nav
        aria-label="Étapes de la réunion"
        className="w-full lg:w-auto bg-[var(--cdh-surface-control)] border border-[var(--cdh-border-hairline)] p-[3px] rounded-cdh-md grid grid-cols-3 lg:inline-flex items-center gap-0.5"
      >
        {steps.map((item) => {
          const isActive = meetingStep === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onChangeStep(item.id)}
              aria-current={isActive ? 'step' : undefined}
              aria-keyshortcuts={item.shortcut}
              className={`flex items-center justify-center gap-1.5 px-2 sm:px-2.5 py-1 min-h-[32px] sm:min-h-[28px] rounded-cdh-sm text-[12px] font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] ${
                isActive
                  ? 'bg-[var(--cdh-surface-card-hover)] text-[var(--cdh-text-primary)] shadow-cdh-card'
                  : 'text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)]'
              }`}
            >
              <span
                className={`w-[18px] h-[18px] min-w-[18px] rounded-full flex items-center justify-center text-[10.5px] font-bold tabular-nums shrink-0 ${
                  isActive
                    ? 'bg-[var(--cdh-accent)] text-white'
                    : 'bg-[var(--cdh-surface-control-hover)] text-[var(--cdh-text-secondary)]'
                }`}
              >
                {item.step}
              </span>
              <span className="sm:hidden truncate">{item.mobileLabel}</span>
              <span className="hidden sm:inline truncate">{item.label}</span>
              {item.badgeCount !== null && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10.5px] font-bold leading-none tabular-nums shrink-0 ${
                    item.badgeTone === 'warning'
                      ? 'bg-[var(--cdh-warning-soft)] text-[var(--cdh-warning)]'
                      : 'bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)]'
                  }`}
                >
                  {item.badgeCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Droite : Popover Séance & Rôles + Actions contextuelles + Raccourcis + Clôture */}
      <div className="flex items-center justify-between lg:justify-end gap-1 sm:gap-1.5 shrink-0 flex-nowrap min-w-0">
        {/* Popover Séance (KPIs du sprint + Animateur / Rédacteur) */}
        <div className="relative min-w-0">
          <button
            ref={triggerRef}
            type="button"
            onClick={() => setIsSessionOpen((prev) => !prev)}
            aria-expanded={isSessionOpen}
            aria-haspopup="dialog"
            aria-label={`Séance : ${stats.done}/${stats.total} tâches (${completionPct}%). Gérer animateur et rédacteur`}
            title={`${sprint.name} — ${stats.done}/${stats.total} faites (${completionPct}%)`}
            className={`flex items-center gap-1 sm:gap-1.5 text-[12px] border rounded-cdh-md px-2 sm:px-2.5 py-1.5 min-h-[38px] sm:min-h-[34px] font-semibold transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap ${
              isSessionOpen
                ? 'bg-[var(--cdh-accent-soft)] border-[var(--cdh-accent)]/30 text-[var(--cdh-info)]'
                : 'bg-[var(--cdh-surface-control)] border-[var(--cdh-border-hairline)] text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control-hover)]'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0 text-[var(--cdh-info)]" strokeWidth={2} />
            <span className="tabular-nums">
              {stats.done}/{stats.total}
            </span>
            <span className="hidden sm:inline text-[11px] font-mono tabular-nums opacity-75">
              ({completionPct}%)
            </span>
            {isReadOnly && (
              <Lock className="w-3 h-3 text-[var(--cdh-warning)] shrink-0" strokeWidth={2} />
            )}
            <ChevronDown
              className={`hidden xs:block w-3.5 h-3.5 shrink-0 text-[var(--cdh-text-tertiary)] transition-transform duration-150 ${
                isSessionOpen ? 'rotate-180' : ''
              }`}
              strokeWidth={2}
            />
          </button>

          {isSessionOpen &&
            typeof document !== 'undefined' &&
            createPortal(
              <div
                ref={popoverRef}
                role="dialog"
                aria-label="Informations de séance et rôles"
                style={popoverStyle}
                className="fixed z-40 cdh-glass-overlay cdh-glass-popover rounded-cdh-xl p-3 overflow-y-auto animate-fade-in space-y-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cdh-text-tertiary)]">
                      Résumé du sprint
                    </span>
                    {isReadOnly && (
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--cdh-warning-soft)] text-[var(--cdh-warning)]">
                        <Lock className="w-2.5 h-2.5" strokeWidth={2} />
                        Clôturé
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-bold text-[var(--cdh-text-primary)] truncate">
                    {sprint.name}
                  </p>
                  <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-semibold tabular-nums pt-0.5">
                    <span className="px-2 py-0.5 rounded-full bg-[var(--cdh-surface-control)] text-[var(--cdh-text-primary)]">
                      {stats.done}/{stats.total} faites ({completionPct}%)
                    </span>
                    {stats.toCarryOver > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-[var(--cdh-warning-soft)] text-[var(--cdh-warning)]">
                        {stats.toCarryOver} à reporter
                      </span>
                    )}
                    {stats.unassigned > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)]">
                        {stats.unassigned} à attribuer
                      </span>
                    )}
                    {(stats.toDelete ?? 0) > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-[var(--cdh-danger-soft)] text-[var(--cdh-danger)]">
                        {stats.toDelete} à supprimer
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-2 border-t border-[var(--cdh-border-hairline)] space-y-2">
                  <span className="block text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cdh-text-tertiary)]">
                    Rôles de la réunion
                  </span>

                  <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-cdh-md bg-[var(--cdh-surface-control)] border border-[var(--cdh-border-hairline)]">
                    <span className="flex items-center gap-2 text-xs font-medium text-[var(--cdh-text-secondary)]">
                      {animator && (
                        <Avatar
                          initials={animator.initials}
                          color={ensureWhiteTextContrast(animator.avatar_color)}
                          src={animator.avatar_url}
                          size="xs"
                        />
                      )}
                      Animateur
                    </span>
                    <select
                      aria-label="Animateur de la réunion"
                      value={animatorId}
                      onChange={(e) => onChangeAnimator(Number(e.target.value))}
                      className="bg-transparent text-[var(--cdh-text-primary)] font-semibold focus:outline-none cursor-pointer text-xs text-right"
                    >
                      {users.map((u) => (
                        <option key={u.id} value={u.id} className="bg-[var(--cdh-bg-canvas)] text-[var(--cdh-text-primary)]">
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-cdh-md bg-[var(--cdh-surface-control)] border border-[var(--cdh-border-hairline)]">
                    <span className="flex items-center gap-2 text-xs font-medium text-[var(--cdh-text-secondary)]">
                      {scribe && (
                        <Avatar
                          initials={scribe.initials}
                          color={ensureWhiteTextContrast(scribe.avatar_color)}
                          src={scribe.avatar_url}
                          size="xs"
                        />
                      )}
                      Rédacteur
                    </span>
                    <select
                      aria-label="Rédacteur du compte rendu"
                      value={scribeId}
                      onChange={(e) => onChangeScribe(Number(e.target.value))}
                      className="bg-transparent text-[var(--cdh-text-primary)] font-semibold focus:outline-none cursor-pointer text-xs text-right"
                    >
                      {users.map((u) => (
                        <option key={u.id} value={u.id} className="bg-[var(--cdh-bg-canvas)] text-[var(--cdh-text-primary)]">
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>,
              document.body
            )}
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {meetingStep === 'questions' && canCreateQuestion && (
            <Button
              variant="secondary"
              size="sm"
              onClick={onAddQuestion}
              aria-keyshortcuts="q"
              leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={2.25} />}
              className="shrink-0"
            >
              <span className="hidden xl:inline">Poser une question</span>
              <span className="xl:hidden">Question</span>
            </Button>
          )}

          {showAddPendingTask && (
            <Button
              variant={meetingStep === 'unassigned' ? 'primary' : 'secondary'}
              size="sm"
              onClick={onAddPendingTask}
              aria-keyshortcuts="n + ="
              leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={2.25} />}
              className="shrink-0"
            >
              <span className="hidden xl:inline">Tâche en attente</span>
              <span className="xl:hidden">Tâche</span>
            </Button>
          )}

          <button
            type="button"
            onClick={onOpenShortcuts}
            aria-keyshortcuts="? h"
            title="Raccourcis clavier (?)"
            aria-label="Raccourcis clavier"
            className="hidden lg:inline-flex items-center justify-center w-[34px] h-[34px] rounded-cdh-md bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] border border-[var(--cdh-border-hairline)] text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)] transition-colors cursor-pointer shrink-0"
          >
            <Keyboard className="w-3.5 h-3.5 text-[var(--cdh-accent)]" strokeWidth={2} />
          </button>

          {sprint.status === 'closed' ? (
            <span className="text-[11.5px] font-semibold text-[var(--cdh-text-secondary)] bg-[var(--cdh-surface-control)] px-2.5 py-1.5 min-h-[34px] inline-flex items-center rounded-cdh-md border border-[var(--cdh-border-hairline)]">
              Archivé
            </span>
          ) : isAdmin ? (
            <Button
              variant="primary"
              size="sm"
              onClick={onOpenCloseSprint}
              aria-keyshortcuts="Shift+c"
              leftIcon={<CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2.25} />}
              className="shrink-0"
            >
              <span className="xl:hidden">Clôturer</span>
              <span className="hidden xl:inline">Valider &amp; Clôturer</span>
            </Button>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--cdh-text-secondary)] bg-[var(--cdh-surface-control)] px-2.5 py-1.5 min-h-[34px] rounded-cdh-md border border-[var(--cdh-border-hairline)]">
              <Shield className="w-3.5 h-3.5 text-[var(--cdh-accent)] shrink-0" strokeWidth={1.75} />
              <span className="hidden xl:inline">Admin requis</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
});

MeetingHeader.displayName = 'MeetingHeader';
