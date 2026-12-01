import React, { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import {
  Building2,
  Check,
  Columns3,
  List,
  MessageCircleQuestion,
  Plus,
  Scale,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { QuestionDecisionFilter } from '../../types';
import { TaskViewMode } from '../../utils/cookies';
import { VoiceAssistantState, VoiceCaptureMode } from '../../hooks/useVoiceAssistant';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { ensureWhiteTextContrast } from '../../utils/color';
import { hasFinalDecision } from '../../utils/questions';
import { Avatar } from '../ui';
import { useCrystalDockState } from './CrystalDockContext';
import { FluidOrb } from './FluidOrb';
import {
  BlurredTextSwap,
  DockBorderBeam,
  VoiceEqualizer,
  useLivingCapsule,
  useMagnetElement,
} from './dockMotion';

interface SatelliteAction {
  id: string;
  label: string;
  active?: boolean;
  isPrimary?: boolean;
  accentColor?: string;
  badge?: number;
  icon: React.ReactNode;
  onClick: () => void;
}

export interface CrystalControlDockProps {
  activeTab: 'tasks' | 'questions' | 'meeting';
  canWrite: boolean;
  // Onglet Tâches
  taskViewMode: TaskViewMode;
  onChangeTaskViewMode: (mode: TaskViewMode) => void;
  onlyMyTasks: boolean;
  onToggleOnlyMyTasks: () => void;
  myTasksCount: number;
  onQuickAddTask: () => void;
  tasksProgressRatio?: number;
  // Onglet Questions
  onlyUnansweredQuestions: boolean;
  onToggleOnlyUnansweredQuestions: () => void;
  questionsDecisionStatus: QuestionDecisionFilter;
  onToggleQuestionsUndecided: () => void;
  undecidedQuestionsCount: number;
  onQuickAddQuestion: () => void;
  questionsProgressRatio?: number;
  // Assistant vocal IA intégré
  canUseVoiceAssistant: boolean;
  voiceState: VoiceAssistantState;
  elapsedSeconds: number;
  liveTranscript?: string;
  captureMode?: VoiceCaptureMode | null;
  aiAvailable: boolean;
  onStartVoice: () => void;
  onStopAndSendVoice: () => void;
  onCancelVoice: () => void;
}

const MOBILE_HOLD_DURATION_MS = 400;
const MOBILE_HOLD_GRACE_MS = 95;
const MOBILE_HOLD_CANCEL_DISTANCE_PX = 22;
const MOBILE_SCRUB_HIT_PADDING_PX = 10;

function formatTimer(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Barre de contrôle adaptative unifiée « Noyau Cristal » :
 * - Desktop (lg+) : ancrée à gauche (left-3), centrée verticalement, réduite à un cristal 48px au repos.
 *   Le survol ou focus clavier déploie les satellites contextuels de l'onglet actif ;
 *   un clic sur l'orbe WebGL (ou la touche M) lance la dictée vocale IA en étirant le cristal.
 * - Mobile (<lg) — Option A « Orbe ancrée » : une unique pilule centrée en bas.
 *   Un appui rapide démarre la dictée IA ; un maintien (>= 400 ms) déploie les satellites
 *   juste au-dessus sans déplacer l'orbe, avec sélection au glisser-relâcher ou second tap.
 */
export const CrystalControlDock: React.FC<CrystalControlDockProps> = ({
  activeTab,
  canWrite,
  taskViewMode,
  onChangeTaskViewMode,
  onlyMyTasks,
  onToggleOnlyMyTasks,
  myTasksCount,
  onQuickAddTask,
  tasksProgressRatio = 0,
  onlyUnansweredQuestions,
  onToggleOnlyUnansweredQuestions,
  questionsDecisionStatus,
  onToggleQuestionsUndecided,
  undecidedQuestionsCount,
  onQuickAddQuestion,
  questionsProgressRatio = 0,
  canUseVoiceAssistant,
  voiceState,
  elapsedSeconds,
  liveTranscript = '',
  captureMode = null,
  aiAvailable,
  onStartVoice,
  onStopAndSendVoice,
  onCancelVoice,
}) => {
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const meetingState = useCrystalDockState();

  const rootRef = useRef<HTMLDivElement>(null);
  const auraRef = useRef<HTMLDivElement>(null);
  const mobileTrayRef = useRef<HTMLDivElement>(null);
  const satRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const orbMagnetRef = useMagnetElement(0.28, 4.5, !isDesktop);
  const closeIntentTimer = useRef<number | null>(null);

  const [open, setOpen] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [scrollProgress, setScrollProgress] = useState<number>(0.72);
  const [holdProgress, setHoldProgress] = useState<number>(0);
  const [isHolding, setIsHolding] = useState<boolean>(false);
  const [scrubTargetId, setScrubTargetId] = useState<string | null>(null);

  const pressStateRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    longTriggered: boolean;
    suppressClick: boolean;
    holdTimer: number | null;
    rafId: number;
    startTime: number;
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    longTriggered: false,
    suppressClick: false,
    holdTimer: null,
    rafId: 0,
    startTime: 0,
  });

  const isVoiceOpen = voiceState !== 'idle';
  const showSatellites = open && !isVoiceOpen;

  // Suivi du scroll réel sur la Vue Réunion pour l'anneau périmétrique du cristal
  useEffect(() => {
    if (activeTab !== 'meeting') {
      setScrollProgress(0.72);
      return;
    }

    const updateScroll = () => {
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const ratio = Math.min(1, Math.max(0.08, window.scrollY / maxScroll));
      setScrollProgress(ratio);
    };

    updateScroll();
    window.addEventListener('scroll', updateScroll, { passive: true });
    window.addEventListener('resize', updateScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateScroll);
      window.removeEventListener('resize', updateScroll);
    };
  }, [activeTab, meetingState?.meetingStep]);

  // Fermer l'orbite mobile au clic extérieur ou via Échap (sauf geste tactile en cours)
  useEffect(() => {
    if (isDesktop || !open) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (pressStateRef.current.active) return;
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isDesktop, open]);

  // Réinitialiser l'état d'ouverture lors du basculement Desktop <-> Mobile
  useEffect(() => {
    setHoveredId(null);
    setScrubTargetId(null);
    setIsHolding(false);
    setHoldProgress(0);
    if (!isDesktop) setOpen(false);
  }, [isDesktop]);

  useLivingCapsule(
    auraRef,
    [showSatellites, isVoiceOpen, activeTab, voiceState, meetingState?.meetingStep],
    isDesktop,
    {
      duration: showSatellites || isVoiceOpen ? 0.42 : 0.24,
      ease: showSatellites ? 'back.out(1.22)' : 'power2.out',
    }
  );

  useLivingCapsule(
    mobileTrayRef,
    [showSatellites, activeTab, meetingState?.meetingStep],
    isDesktop,
    {
      duration: showSatellites ? 0.36 : 0.22,
      ease: 'back.out(1.25)',
    }
  );

  const satellites = useMemo<SatelliteAction[]>(() => {
    if (activeTab === 'tasks') {
      const list: SatelliteAction[] = [];
      if (canWrite) {
        list.push({
          id: 'task-add',
          label: 'Nouvelle tâche (N)',
          isPrimary: true,
          icon: <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />,
          onClick: onQuickAddTask,
        });
      }
      list.push(
        {
          id: 'view-kanban',
          label: 'Vue Kanban',
          active: taskViewMode === 'kanban',
          accentColor: 'var(--cdh-accent)',
          icon: <Columns3 className="w-3.5 h-3.5" strokeWidth={2} />,
          onClick: () => onChangeTaskViewMode('kanban'),
        },
        {
          id: 'view-property',
          label: 'Vue Par bien',
          active: taskViewMode === 'property',
          accentColor: 'var(--cdh-accent)',
          icon: <Building2 className="w-3.5 h-3.5" strokeWidth={2} />,
          onClick: () => onChangeTaskViewMode('property'),
        },
        {
          id: 'view-list',
          label: 'Vue Tableau',
          active: taskViewMode === 'list',
          accentColor: 'var(--cdh-accent)',
          icon: <List className="w-3.5 h-3.5" strokeWidth={2} />,
          onClick: () => onChangeTaskViewMode('list'),
        },
        {
          id: 'filter-mine',
          label: onlyMyTasks ? 'Afficher toutes les tâches' : 'Mes tâches uniquement',
          active: onlyMyTasks,
          accentColor: '#d97706',
          badge: onlyMyTasks && myTasksCount > 0 ? myTasksCount : undefined,
          icon: <UserCheck className="w-3.5 h-3.5" strokeWidth={2} />,
          onClick: onToggleOnlyMyTasks,
        }
      );
      return list;
    }

    if (activeTab === 'questions') {
      const list: SatelliteAction[] = [];
      if (canWrite) {
        list.push({
          id: 'q-add',
          label: 'Nouvelle question (Q)',
          isPrimary: true,
          icon: <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />,
          onClick: onQuickAddQuestion,
        });
      }
      list.push(
        {
          id: 'q-unanswered',
          label: onlyUnansweredQuestions ? 'Toutes les réponses' : 'Sans ma réponse',
          active: onlyUnansweredQuestions,
          accentColor: '#d97706',
          icon: <MessageCircleQuestion className="w-3.5 h-3.5" strokeWidth={2} />,
          onClick: onToggleOnlyUnansweredQuestions,
        },
        {
          id: 'q-undecided',
          label: questionsDecisionStatus === 'undecided' ? 'Tous les statuts' : 'Questions à arbitrer',
          active: questionsDecisionStatus === 'undecided',
          accentColor: 'var(--cdh-accent)',
          badge: undecidedQuestionsCount > 0 ? undecidedQuestionsCount : undefined,
          icon: <Scale className="w-3.5 h-3.5" strokeWidth={2} />,
          onClick: onToggleQuestionsUndecided,
        }
      );
      return list;
    }

    // Vue Réunion : synchronisation dynamique avec MeetingView
    if (!meetingState) return [];
    const {
      users,
      tasks,
      questions,
      meetingSummary,
      meetingStep,
      activeAnchor,
      pendingUnassignedCount,
      showAddPendingTask,
      onSelectParticipant,
      onAddPendingTask,
    } = meetingState;

    const activeSprintTasks = tasks.filter((t) => t.status !== 'pending');
    const pendingAssigned = tasks.filter((t) => t.status === 'pending' && !!t.assigned_to);
    const list: SatelliteAction[] = [];

    if (meetingStep === 'unassigned' && users.length > 0) {
      list.push({
        id: 'm-pool',
        label: `À attribuer (${pendingUnassignedCount})`,
        active: activeAnchor === 'pool',
        accentColor: '#d97706',
        badge: pendingUnassignedCount > 0 ? pendingUnassignedCount : undefined,
        icon: <UserPlus className="w-3.5 h-3.5" strokeWidth={2} />,
        onClick: () => onSelectParticipant('meeting-section-unassigned-pool', 'pool'),
      });
    }

    for (const user of users) {
      const targetId = `meeting-section-${meetingStep}-${user.id}`;
      const uKey = String(user.id);
      const summaryTasks = meetingSummary?.per_user_tasks?.[uKey];
      const summaryQuestions = meetingSummary?.per_user_questions?.[uKey];
      const badgeCount =
        meetingStep === 'retro'
          ? summaryTasks?.active ?? activeSprintTasks.filter((t) => t.assigned_to === user.id).length
          : meetingStep === 'questions'
            ? summaryQuestions?.undecided ??
              questions.filter((q) => q.user_id === user.id && !hasFinalDecision(q)).length
            : summaryTasks?.pending ?? pendingAssigned.filter((t) => t.assigned_to === user.id).length;

      const userColor = ensureWhiteTextContrast(user.avatar_color, '#4B5563');

      list.push({
        id: `m-user-${user.id}`,
        label: `${user.name} (${badgeCount})`,
        active: activeAnchor === user.id,
        accentColor: userColor,
        badge: badgeCount > 0 ? badgeCount : undefined,
        icon: (
          <Avatar
            initials={user.initials}
            name={user.name}
            color={userColor}
            src={user.avatar_url}
            size="sm"
            className="text-[10px] font-bold"
          />
        ),
        onClick: () => onSelectParticipant(targetId, user.id),
      });
    }

    if (showAddPendingTask) {
      list.push({
        id: 'm-add-pending',
        label: 'Ajouter une tâche en attente (N)',
        isPrimary: true,
        icon: <Plus className="w-3.5 h-3.5" strokeWidth={2.5} />,
        onClick: onAddPendingTask,
      });
    }

    return list;
  }, [
    activeTab,
    canWrite,
    taskViewMode,
    onlyMyTasks,
    myTasksCount,
    onQuickAddTask,
    onChangeTaskViewMode,
    onToggleOnlyMyTasks,
    onlyUnansweredQuestions,
    questionsDecisionStatus,
    undecidedQuestionsCount,
    onQuickAddQuestion,
    onToggleOnlyUnansweredQuestions,
    onToggleQuestionsUndecided,
    meetingState,
  ]);

  const satellitesRef = useRef(satellites);
  satellitesRef.current = satellites;

  // Animation d'éclosion en cascade GSAP des satellites
  useEffect(() => {
    if (!showSatellites) return;
    const targets = satellites
      .map((s) => satRefs.current[s.id])
      .filter((el): el is HTMLButtonElement => Boolean(el));
    if (!targets.length || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    gsap.fromTo(
      targets,
      {
        scale: 0.55,
        opacity: 0,
        y: isDesktop ? -8 : 8,
        x: isDesktop ? 0 : -6,
      },
      {
        scale: 1,
        opacity: 1,
        y: 0,
        x: 0,
        stagger: 0.038,
        duration: 0.32,
        ease: 'back.out(1.65)',
        clearProps: 'transform,opacity',
      }
    );
  }, [showSatellites, activeTab, isDesktop, satellites.length]);

  // Animation GSAP de grossissement sous le doigt pendant le glisser-sélectionner mobile
  useEffect(() => {
    if (isDesktop || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    for (const sat of satellites) {
      const el = satRefs.current[sat.id];
      if (!el) continue;
      const targeted = scrubTargetId === sat.id;
      gsap.to(el, {
        scale: targeted ? 1.24 : 1,
        y: targeted ? -5 : 0,
        duration: 0.16,
        ease: targeted ? 'back.out(2)' : 'power2.out',
        overwrite: 'auto',
      });
    }
  }, [scrubTargetId, isDesktop, satellites]);

  const hitTestSatellite = (clientX: number, clientY: number): string | null => {
    const pad = MOBILE_SCRUB_HIT_PADDING_PX;
    for (const sat of satellitesRef.current) {
      const el = satRefs.current[sat.id];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left - pad &&
        clientX <= rect.right + pad &&
        clientY >= rect.top - pad &&
        clientY <= rect.bottom + pad
      ) {
        return sat.id;
      }
    }
    return null;
  };

  // Suivi global du doigt pendant l'appui long et le glisser sur mobile
  useEffect(() => {
    if (isDesktop) return;

    const handleGlobalMove = (e: PointerEvent) => {
      const st = pressStateRef.current;
      if (!st.active || (st.pointerId !== null && e.pointerId !== st.pointerId)) return;

      if (!st.longTriggered) {
        const moved = Math.hypot(e.clientX - st.startX, e.clientY - st.startY);
        if (moved > MOBILE_HOLD_CANCEL_DISTANCE_PX) {
          if (st.holdTimer !== null) window.clearTimeout(st.holdTimer);
          cancelAnimationFrame(st.rafId);
          st.active = false;
          setIsHolding(false);
          setHoldProgress(0);
        }
        return;
      }

      const hit = hitTestSatellite(e.clientX, e.clientY);
      setScrubTargetId((prev) => {
        if (prev !== hit && hit) {
          try {
            navigator.vibrate?.(6);
          } catch {
            // vibrate optionnel
          }
        }
        return hit;
      });
    };

    const handleGlobalUp = (e: PointerEvent) => {
      const st = pressStateRef.current;
      if (!st.active || (st.pointerId !== null && e.pointerId !== st.pointerId)) return;

      if (st.holdTimer !== null) window.clearTimeout(st.holdTimer);
      cancelAnimationFrame(st.rafId);
      const wasLong = st.longTriggered;
      st.active = false;
      st.pointerId = null;
      setIsHolding(false);
      setHoldProgress(0);

      if (wasLong) {
        st.suppressClick = true;
        window.setTimeout(() => {
          st.suppressClick = false;
        }, 90);

        const hit = hitTestSatellite(e.clientX, e.clientY);
        setScrubTargetId(null);

        if (hit) {
          const target = satellitesRef.current.find((s) => s.id === hit);
          if (target) {
            target.onClick();
            setOpen(false);
          }
        }
      }
    };

    window.addEventListener('pointermove', handleGlobalMove, { passive: true });
    window.addEventListener('pointerup', handleGlobalUp);
    window.addEventListener('pointercancel', handleGlobalUp);
    return () => {
      window.removeEventListener('pointermove', handleGlobalMove);
      window.removeEventListener('pointerup', handleGlobalUp);
      window.removeEventListener('pointercancel', handleGlobalUp);
    };
  }, [isDesktop]);

  const handleMobileOrbPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (isDesktop || e.button !== 0 || isVoiceOpen || satellites.length === 0) return;

    const st = pressStateRef.current;
    if (st.holdTimer !== null) window.clearTimeout(st.holdTimer);
    cancelAnimationFrame(st.rafId);

    st.active = true;
    st.pointerId = e.pointerId;
    st.startX = e.clientX;
    st.startY = e.clientY;
    st.longTriggered = false;
    st.startTime = performance.now();

    setIsHolding(true);
    setHoldProgress(0);

    const tick = (now: number) => {
      if (!pressStateRef.current.active || pressStateRef.current.longTriggered) return;
      const elapsed = now - pressStateRef.current.startTime;
      if (elapsed > MOBILE_HOLD_GRACE_MS) {
        const ratio = Math.min(
          1,
          (elapsed - MOBILE_HOLD_GRACE_MS) /
            Math.max(120, MOBILE_HOLD_DURATION_MS - MOBILE_HOLD_GRACE_MS)
        );
        setHoldProgress(ratio);
      }
      pressStateRef.current.rafId = requestAnimationFrame(tick);
    };
    st.rafId = requestAnimationFrame(tick);

    st.holdTimer = window.setTimeout(() => {
      if (!pressStateRef.current.active) return;
      pressStateRef.current.longTriggered = true;
      setHoldProgress(1);
      setOpen(true);
      try {
        navigator.vibrate?.(16);
      } catch {
        // vibrate optionnel
      }
    }, MOBILE_HOLD_DURATION_MS);
  };

  const handleMouseEnterDesktop = () => {
    if (!isDesktop) return;
    if (closeIntentTimer.current !== null) {
      window.clearTimeout(closeIntentTimer.current);
      closeIntentTimer.current = null;
    }
    setOpen(true);
  };

  const handleMouseLeaveDesktop = () => {
    if (!isDesktop) return;
    if (closeIntentTimer.current !== null) {
      window.clearTimeout(closeIntentTimer.current);
    }
    closeIntentTimer.current = window.setTimeout(() => {
      setOpen(false);
      setHoveredId(null);
    }, 110);
  };

  const handleOrbClick = () => {
    if (pressStateRef.current.suppressClick) {
      pressStateRef.current.suppressClick = false;
      return;
    }

    if (!canUseVoiceAssistant) {
      if (!isDesktop) setOpen((v) => !v);
      return;
    }

    if (!isDesktop && open) {
      setOpen(false);
    }

    if (voiceState === 'idle') {
      onStartVoice();
    } else if (voiceState === 'recording') {
      onStopAndSendVoice();
    }
  };

  const tabAccent =
    activeTab === 'meeting'
      ? '#0ea5e9'
      : activeTab === 'questions'
        ? '#d97706'
        : '#2563eb';

  const clampProgress = (value: number) =>
    Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));

  const progressDash = 132;
  const ringRatio = !isDesktop && isHolding
    ? Math.max(0.06, holdProgress)
    : activeTab === 'meeting'
      ? clampProgress(scrollProgress)
      : activeTab === 'questions'
        ? clampProgress(questionsProgressRatio)
        : clampProgress(tasksProgressRatio);

  const scrubLabel =
    !isDesktop && showSatellites && scrubTargetId
      ? satellites.find((s) => s.id === scrubTargetId)?.label ?? null
      : null;

  const orbAriaLabel = !canUseVoiceAssistant
    ? 'Panneau de contrôle contextuel'
    : voiceState === 'recording'
      ? 'Arrêter et analyser la dictée'
      : aiAvailable
        ? isDesktop
          ? 'Assistant vocal IA (maintenir M ou cliquer pour parler)'
          : 'Assistant vocal IA (appuyer pour parler, maintenir 400 ms pour commandes)'
        : 'Assistant vocal IA indisponible (clé Gemini non configurée)';

  const voiceStatusLabel =
    voiceState === 'recording'
      ? liveTranscript
        ? `« ${liveTranscript} »`
        : captureMode === 'audio'
          ? 'Enregistrement audio…'
          : 'Écoute en cours…'
      : liveTranscript
        ? `« ${liveTranscript} »`
        : captureMode === 'audio'
          ? 'Transcription & analyse audio…'
          : activeTab === 'meeting'
            ? 'Préparation tâche en attente…'
            : 'Structuration & pré-remplissage…';

  // Ne pas afficher le dock s'il n'y a ni voix IA ni aucun satellite contextuel
  if (!canUseVoiceAssistant && satellites.length === 0 && !isVoiceOpen) {
    return null;
  }

  const renderSatellitesRow = () => (
    <div
      className={
        isDesktop
          ? 'flex flex-col items-center gap-1.5'
          : 'flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-3 pb-2 -mt-2 -mb-1 px-2'
      }
    >
      {satellites.map((sat) => {
        const isScrubbed = !isDesktop && scrubTargetId === sat.id;
        return (
          <div key={sat.id} className="relative flex shrink-0 items-center justify-center">
            <button
              ref={(el) => {
                satRefs.current[sat.id] = el;
              }}
              type="button"
              aria-label={sat.label}
              aria-current={sat.active && activeTab === 'meeting' ? 'location' : undefined}
              onMouseEnter={() => isDesktop && setHoveredId(sat.id)}
              onMouseLeave={() => isDesktop && setHoveredId(null)}
              onClick={() => {
                sat.onClick();
                if (!isDesktop) setOpen(false);
              }}
              className={`cdh-dock-tactile relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer touch-manipulation select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] ${
                isScrubbed
                  ? 'bg-[var(--cdh-accent)] text-white shadow-md ring-2 ring-[var(--cdh-accent)]/45'
                  : sat.active
                    ? 'bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)] ring-1 ring-[var(--cdh-accent)]/35 shadow-xs'
                    : sat.isPrimary
                      ? 'cdh-dock-primary'
                      : 'text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control)]'
              }`}
              style={!isScrubbed && sat.active && sat.accentColor ? { color: sat.accentColor } : undefined}
            >
              {sat.icon}
              {typeof sat.badge === 'number' && sat.badge > 0 && (
                <span
                  aria-hidden="true"
                  className="cdh-dock-badge absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-1 font-mono text-[8.5px] font-bold leading-none tabular-nums"
                >
                  {sat.badge}
                </span>
              )}
            </button>

            {isDesktop && hoveredId === sat.id && (
              <span
                role="tooltip"
                className="cdh-crystal-dock-elevated pointer-events-none absolute left-full ml-3 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-cdh-md px-2.5 py-1.5 text-xs font-semibold text-[var(--cdh-text-primary)]"
              >
                {sat.label}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );

  const renderOrbButton = () => (
    <div className="relative flex shrink-0 items-center justify-center">
      <button
        ref={orbMagnetRef}
        type="button"
        onPointerDown={handleMobileOrbPointerDown}
        onClick={handleOrbClick}
        onContextMenu={!isDesktop ? (e) => e.preventDefault() : undefined}
        aria-label={orbAriaLabel}
        aria-keyshortcuts={canUseVoiceAssistant ? 'm' : undefined}
        style={!isDesktop ? { touchAction: 'none', WebkitTouchCallout: 'none' } : undefined}
        className={`cdh-dock-tactile relative flex h-10 w-10 items-center justify-center rounded-full cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] ${
          !isDesktop && isHolding ? 'scale-110' : ''
        } ${isDesktop ? 'touch-manipulation' : ''}`}
      >
        <svg viewBox="0 0 46 46" className="pointer-events-none absolute inset-0 h-full w-full -rotate-90" aria-hidden="true">
          <circle cx="23" cy="23" r="21" fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="1.5" />
          <circle
            cx="23"
            cy="23"
            r="21"
            fill="none"
            stroke={
              voiceState === 'recording'
                ? '#ef4444'
                : !isDesktop && isHolding
                  ? '#2563eb'
                  : tabAccent
            }
            strokeWidth={!isDesktop && isHolding ? '3' : '2'}
            strokeOpacity={ringRatio > 0 || (!isDesktop && isHolding) ? 1 : 0}
            strokeDasharray={progressDash}
            strokeDashoffset={progressDash * (1 - ringRatio)}
            strokeLinecap="round"
            className={!isDesktop && isHolding ? '' : 'transition-[stroke-dashoffset] duration-200'}
          />
        </svg>
        <FluidOrb
          size={33}
          voiceState={voiceState}
          activeTabColor={tabAccent}
          disabled={!canUseVoiceAssistant}
        />
      </button>

      {isDesktop && !isVoiceOpen && hoveredId === 'orb' && (
        <span
          role="tooltip"
          className="cdh-crystal-dock-elevated pointer-events-none absolute left-full ml-3 top-1/2 -translate-y-1/2 flex items-center gap-1.5 whitespace-nowrap rounded-cdh-md px-2.5 py-1.5 text-xs font-semibold text-[var(--cdh-text-primary)]"
        >
          <span>
            {canUseVoiceAssistant
              ? aiAvailable
                ? 'Assistant IA'
                : 'Assistant IA indisponible'
              : 'Navigation contextuelle'}
          </span>
          {canUseVoiceAssistant && aiAvailable && (
            <kbd className="rounded border border-[var(--cdh-border-subtle)] bg-[var(--cdh-surface-control)] px-1.5 py-0.5 font-mono text-[10.5px] font-bold">
              M
            </kbd>
          )}
        </span>
      )}
    </div>
  );

  const renderVoiceStatusBody = () => (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-2 ${
        isDesktop ? 'w-[208px] flex-col p-1' : 'min-w-0 flex-1 pr-0.5'
      }`}
    >
      <div className="w-full min-w-0">
        <div className="flex items-center justify-between gap-2">
          <BlurredTextSwap
            shimmer={voiceState === 'analyzing'}
            text={voiceState === 'recording' ? 'Écoute active' : 'Analyse IA…'}
            className="text-[11.5px] font-semibold text-[var(--cdh-text-primary)]"
          />
          {voiceState === 'recording' && (
            <span className="font-mono text-[10.5px] font-bold tabular-nums text-[var(--cdh-danger)]">
              {formatTimer(elapsedSeconds)}
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-[11px] text-[var(--cdh-text-secondary)]">
          {voiceStatusLabel}
        </p>
      </div>

      <div className={`flex items-center justify-between gap-1.5 ${isDesktop ? 'w-full pt-0.5' : 'shrink-0'}`}>
        {voiceState === 'recording' && <VoiceEqualizer active />}
        <div className="flex items-center gap-1 ml-auto">
          <button
            type="button"
            onClick={onCancelVoice}
            aria-label="Annuler la dictée"
            title="Annuler (Échap)"
            className="cdh-dock-tactile flex h-7 w-7 items-center justify-center rounded-full bg-[var(--cdh-surface-control)] text-[var(--cdh-text-secondary)] hover:bg-[var(--cdh-danger-soft)] hover:text-[var(--cdh-danger)] cursor-pointer touch-manipulation"
          >
            <X className="w-3.5 h-3.5" strokeWidth={2.2} />
          </button>
          {voiceState === 'recording' && (
            <button
              type="button"
              onClick={onStopAndSendVoice}
              aria-label="Arrêter et analyser la dictée"
              title="Terminer et analyser"
              className="cdh-dock-tactile flex h-7 w-7 items-center justify-center rounded-full bg-[var(--cdh-accent)] text-white shadow-xs hover:bg-[var(--cdh-accent-hover)] cursor-pointer touch-manipulation"
            >
              <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  // =========================================================================
  // DESKTOP (lg+) : Épine dorsale gauche à déploiement vertical au survol
  // =========================================================================
  if (isDesktop) {
    return (
      <nav
        ref={rootRef}
        aria-label="Barre de contrôle adaptative Noyau Cristal"
        onMouseEnter={handleMouseEnterDesktop}
        onMouseLeave={handleMouseLeaveDesktop}
        onFocusCapture={() => setOpen(true)}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setOpen(false);
          }
        }}
        className="pointer-events-none fixed left-3 min-[1520px]:left-[max(1rem,calc(50%-47rem))] top-1/2 z-40 -translate-y-1/2"
      >
        <div
          ref={auraRef}
          className="cdh-crystal-dock pointer-events-auto relative flex flex-col items-center gap-1.5 rounded-[28px] px-2 py-2"
        >
          <DockBorderBeam
            active={isVoiceOpen}
            colorFrom={voiceState === 'recording' ? '#ef4444' : '#0ea5e9'}
            colorTo={voiceState === 'recording' ? '#f59e0b' : '#2563eb'}
          />

          {renderOrbButton()}
          {isVoiceOpen && renderVoiceStatusBody()}

          {showSatellites && satellites.length > 0 && (
            <>
              <span aria-hidden="true" className="h-px w-6 shrink-0 bg-[var(--cdh-border-hairline)]" />
              {renderSatellitesRow()}
            </>
          )}
        </div>
      </nav>
    );
  }

  // =========================================================================
  // MOBILE (<lg) — Option A « Orbe ancrée » (400 ms + glisser-relâcher)
  // =========================================================================
  return (
    <nav
      ref={rootRef}
      aria-label="Barre de contrôle adaptative Noyau Cristal"
      style={{ WebkitTouchCallout: 'none' }}
      className="pointer-events-none fixed inset-x-0 bottom-[max(0.875rem,env(safe-area-inset-bottom))] z-40 flex flex-col items-center gap-2 px-3 select-none"
    >
      {/* Étiquette flottante au-dessus du pouce pendant le glisser-sélectionner */}
      {scrubLabel && (
        <div className="cdh-crystal-dock-elevated pointer-events-none rounded-full px-3 py-1 text-[11.5px] font-semibold text-[var(--cdh-text-primary)] shadow-md">
          <BlurredTextSwap text={scrubLabel} />
        </div>
      )}

      {/* Orbite des satellites juste au-dessus de l'orbe fixe */}
      {showSatellites && satellites.length > 0 && (
        <div
          ref={mobileTrayRef}
          className="cdh-crystal-dock-elevated pointer-events-auto flex max-w-[calc(100vw-1.5rem)] items-center gap-1.5 rounded-[26px] px-2 py-1.5"
        >
          {renderSatellitesRow()}
          <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[var(--cdh-border-hairline)]" />
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Replier le panneau"
            className="cdh-dock-tactile flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--cdh-text-tertiary)] hover:bg-[var(--cdh-surface-control)] hover:text-[var(--cdh-text-primary)] touch-manipulation"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Pilule principale ancrée en bas au centre */}
      <div
        ref={auraRef}
        className={`cdh-crystal-dock pointer-events-auto relative flex items-center gap-2 rounded-[28px] p-1.5 ${
          isVoiceOpen ? 'w-full max-w-[356px] px-2.5' : ''
        }`}
      >
        <DockBorderBeam
          active={isVoiceOpen}
          colorFrom={voiceState === 'recording' ? '#ef4444' : '#0ea5e9'}
          colorTo={voiceState === 'recording' ? '#f59e0b' : '#2563eb'}
        />

        {renderOrbButton()}
        {isVoiceOpen && renderVoiceStatusBody()}
      </div>
    </nav>
  );
};
