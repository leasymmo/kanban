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
  Trash2,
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
import { getTaskAssigneeIds } from '../../utils/assignees';
import { playSound } from '../../audio/soundSystem';
import { AnimatedNumber, Avatar } from '../ui';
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
  onChangeTab?: (tab: 'tasks' | 'questions' | 'meeting') => void;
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
const MOBILE_SWIPE_ENGAGE_PX = 14;
const MOBILE_SWIPE_COMMIT_PX = 24;
const MOBILE_SCRUB_HIT_PADDING_PX = 10;

const SWIPE_TABS: readonly {
  id: 'tasks' | 'questions' | 'meeting';
  short: string;
  label: string;
  color: string;
}[] = [
  { id: 'tasks', short: 'T', label: 'Tâches', color: '#2563eb' },
  { id: 'questions', short: 'Q', label: 'Questions', color: '#d97706' },
  { id: 'meeting', short: 'R', label: 'Réunion', color: '#0ea5e9' },
];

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
  onChangeTab,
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
  const wingLeftRef = useRef<HTMLDivElement>(null);
  const wingRightRef = useRef<HTMLDivElement>(null);
  const wingUpRef = useRef<HTMLDivElement>(null);
  const rimFlashRef = useRef<HTMLSpanElement>(null);
  const satRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const orbMagnetRef = useMagnetElement(0.28, 4.5, !isDesktop);
  const closeIntentTimer = useRef<number | null>(null);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const onChangeTabRef = useRef(onChangeTab);
  onChangeTabRef.current = onChangeTab;

  const [open, setOpen] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [scrollProgress, setScrollProgress] = useState<number>(0.72);
  const [holdProgress, setHoldProgress] = useState<number>(0);
  const [isHolding, setIsHolding] = useState<boolean>(false);
  const [scrubTargetId, setScrubTargetId] = useState<string | null>(null);
  const [swipePreview, setSwipePreview] = useState<{
    direction: 'horizontal' | 'up';
    label: string;
    color: string;
    atBoundary: boolean;
    armed: boolean;
    leftLit: boolean;
    rightLit: boolean;
    upLit: boolean;
  } | null>(null);

  const swipeUpAction = useMemo(() => {
    if (activeTab === 'tasks') {
      return {
        available: canWrite,
        label: canWrite ? 'Nouvelle tâche' : 'Lecture seule',
        color: '#2563eb',
        run: onQuickAddTask,
      };
    }
    if (activeTab === 'questions') {
      return {
        available: canWrite,
        label: canWrite ? 'Nouvelle question' : 'Lecture seule',
        color: '#d97706',
        run: onQuickAddQuestion,
      };
    }
    const canAddPending = Boolean(
      canWrite && meetingState?.showAddPendingTask && meetingState?.onAddPendingTask
    );
    return {
      available: canAddPending,
      label: canAddPending ? 'Tâche en attente' : 'Lecture seule',
      color: '#0ea5e9',
      run: meetingState?.onAddPendingTask,
    };
  }, [activeTab, canWrite, onQuickAddTask, onQuickAddQuestion, meetingState]);

  const swipeUpActionRef = useRef(swipeUpAction);
  swipeUpActionRef.current = swipeUpAction;

  const pressStateRef = useRef<{
    active: boolean;
    mode: 'pending' | 'swipe' | 'swipe-up' | 'hold' | 'cancelled';
    pointerId: number | null;
    startX: number;
    startY: number;
    lastDx: number;
    crossedTarget: boolean;
    longTriggered: boolean;
    suppressClick: boolean;
    holdTimer: number | null;
    rafId: number;
    startTime: number;
  }>({
    active: false,
    mode: 'cancelled',
    pointerId: null,
    startX: 0,
    startY: 0,
    lastDx: 0,
    crossedTarget: false,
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
      softDeletedCount = 0,
      showAddPendingTask,
      onSelectParticipant,
      onAddPendingTask,
    } = meetingState;

    const activeSprintTasks = tasks.filter((t) => t.status !== 'pending');
    const pendingAssigned = tasks.filter((t) => t.status === 'pending' && getTaskAssigneeIds(t).length > 0);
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
      if (softDeletedCount > 0) {
        list.push({
          id: 'm-trash',
          label: `À supprimer (${softDeletedCount})`,
          active: activeAnchor === 'trash',
          accentColor: '#dc2626',
          badge: softDeletedCount,
          icon: <Trash2 className="w-3.5 h-3.5" strokeWidth={2} />,
          onClick: () => onSelectParticipant('meeting-section-to-delete', 'trash'),
        });
      }
    }

    for (const user of users) {
      const targetId = `meeting-section-${meetingStep}-${user.id}`;
      const uKey = String(user.id);
      const summaryTasks = meetingSummary?.per_user_tasks?.[uKey];
      const summaryQuestions = meetingSummary?.per_user_questions?.[uKey];
      const badgeCount =
        meetingStep === 'retro'
          ? summaryTasks?.active ?? activeSprintTasks.filter((t) => getTaskAssigneeIds(t).includes(user.id)).length
          : meetingStep === 'questions'
            ? summaryQuestions?.undecided ??
              questions.filter((q) => q.user_id === user.id && !hasFinalDecision(q)).length
            : summaryTasks?.pending ?? pendingAssigned.filter((t) => getTaskAssigneeIds(t).includes(user.id)).length;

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

  // Suivi global du doigt pendant le swipe d'onglet (< 400 ms), l'appui long et le glisser sur mobile
  useEffect(() => {
    if (isDesktop) return;

    const reduceMotion = () =>
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

    const updateSwipeVisuals = (dx: number) => {
      const st = pressStateRef.current;
      st.lastDx = dx;
      const curIdx = SWIPE_TABS.findIndex((t) => t.id === activeTabRef.current);
      const tabDir: 1 | -1 = dx < 0 ? 1 : -1;
      const targetIdx = curIdx + tabDir;
      const atBoundary = targetIdx < 0 || targetIdx >= SWIPE_TABS.length;
      const targetTab = atBoundary ? SWIPE_TABS[curIdx] : SWIPE_TABS[targetIdx];
      const armed = !atBoundary && Math.abs(dx) >= MOBILE_SWIPE_COMMIT_PX;

      if (armed && !st.crossedTarget) {
        st.crossedTarget = true;
        playSound('swipeArm');
        try {
          navigator.vibrate?.(8);
        } catch {
          // vibrate optionnel
        }
      } else if (!armed) {
        st.crossedTarget = false;
      }

      if (!reduceMotion() && orbMagnetRef.current) {
        const clampedDx = atBoundary
          ? Math.max(-16, Math.min(16, dx * 0.22))
          : Math.max(-28, Math.min(28, dx * 0.36));
        gsap.set(orbMagnetRef.current, {
          x: clampedDx,
          rotate: clampedDx * 1.15,
          scale: 0.94,
        });
      }

      const nextPreview = {
        direction: 'horizontal' as const,
        label: atBoundary
          ? curIdx === 0
            ? 'Début (Tâches)'
            : 'Fin (Réunion)'
          : targetTab.label,
        color: atBoundary ? '#94a3b8' : targetTab.color,
        atBoundary,
        armed,
        leftLit: armed && tabDir === -1,
        rightLit: armed && tabDir === 1,
        upLit: false,
      };
      setSwipePreview((prev) =>
        prev &&
        prev.direction === nextPreview.direction &&
        prev.label === nextPreview.label &&
        prev.color === nextPreview.color &&
        prev.armed === nextPreview.armed &&
        prev.leftLit === nextPreview.leftLit &&
        prev.rightLit === nextPreview.rightLit &&
        prev.upLit === nextPreview.upLit
          ? prev
          : nextPreview
      );
    };

    const updateSwipeUpVisuals = (dy: number) => {
      const st = pressStateRef.current;
      const action = swipeUpActionRef.current;
      const armed = action.available && dy <= -MOBILE_SWIPE_COMMIT_PX;

      if (armed && !st.crossedTarget) {
        st.crossedTarget = true;
        playSound('swipeArm');
        try {
          navigator.vibrate?.(8);
        } catch {
          // vibrate optionnel
        }
      } else if (!armed) {
        st.crossedTarget = false;
      }

      if (!reduceMotion() && orbMagnetRef.current) {
        const clampedDy = action.available
          ? Math.max(-28, Math.min(0, dy * 0.42))
          : Math.max(-14, Math.min(0, dy * 0.22));
        gsap.set(orbMagnetRef.current, {
          y: clampedDy,
          scale: armed ? 1.04 : 0.96,
        });
      }

      const nextPreview = {
        direction: 'up' as const,
        label: action.label,
        color: action.available ? action.color : '#94a3b8',
        atBoundary: !action.available,
        armed,
        leftLit: false,
        rightLit: false,
        upLit: armed,
      };
      setSwipePreview((prev) =>
        prev &&
        prev.direction === nextPreview.direction &&
        prev.label === nextPreview.label &&
        prev.color === nextPreview.color &&
        prev.armed === nextPreview.armed &&
        prev.upLit === nextPreview.upLit
          ? prev
          : nextPreview
      );
    };

    const handleGlobalMove = (e: PointerEvent) => {
      const st = pressStateRef.current;
      if (!st.active || (st.pointerId !== null && e.pointerId !== st.pointerId)) return;

      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;

      if (st.mode === 'pending') {
        const elapsed = performance.now() - st.startTime;
        if (
          elapsed < MOBILE_HOLD_DURATION_MS &&
          Math.abs(dx) >= MOBILE_SWIPE_ENGAGE_PX &&
          Math.abs(dx) > Math.abs(dy) * 1.1 &&
          onChangeTabRef.current
        ) {
          if (st.holdTimer !== null) {
            window.clearTimeout(st.holdTimer);
            st.holdTimer = null;
          }
          cancelAnimationFrame(st.rafId);
          st.mode = 'swipe';
          st.suppressClick = true;
          setIsHolding(false);
          setHoldProgress(0);
          setOpen(false);
          updateSwipeVisuals(dx);
          return;
        }

        if (
          elapsed < MOBILE_HOLD_DURATION_MS &&
          dy <= -MOBILE_SWIPE_ENGAGE_PX &&
          Math.abs(dy) > Math.abs(dx) * 1.1
        ) {
          if (st.holdTimer !== null) {
            window.clearTimeout(st.holdTimer);
            st.holdTimer = null;
          }
          cancelAnimationFrame(st.rafId);
          st.mode = 'swipe-up';
          st.suppressClick = true;
          setIsHolding(false);
          setHoldProgress(0);
          setOpen(false);
          updateSwipeUpVisuals(dy);
          return;
        }

        const moved = Math.hypot(dx, dy);
        if (moved > MOBILE_HOLD_CANCEL_DISTANCE_PX) {
          if (st.holdTimer !== null) {
            window.clearTimeout(st.holdTimer);
            st.holdTimer = null;
          }
          cancelAnimationFrame(st.rafId);
          st.active = false;
          st.mode = 'cancelled';
          setIsHolding(false);
          setHoldProgress(0);
        }
        return;
      }

      if (st.mode === 'swipe') {
        updateSwipeVisuals(dx);
        return;
      }

      if (st.mode === 'swipe-up') {
        updateSwipeUpVisuals(dy);
        return;
      }

      if (st.mode !== 'hold') return;

      const hit = hitTestSatellite(e.clientX, e.clientY);
      setScrubTargetId((prev) => {
        if (prev !== hit && hit) {
          playSound('dockScrub');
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

      if (st.holdTimer !== null) {
        window.clearTimeout(st.holdTimer);
        st.holdTimer = null;
      }
      cancelAnimationFrame(st.rafId);
      const prevMode = st.mode;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      st.active = false;
      st.mode = 'cancelled';
      st.pointerId = null;
      setIsHolding(false);
      setHoldProgress(0);

      if (prevMode === 'swipe') {
        st.suppressClick = true;
        window.setTimeout(() => {
          st.suppressClick = false;
        }, 120);
        setSwipePreview(null);

        const curIdx = SWIPE_TABS.findIndex((t) => t.id === activeTabRef.current);
        const tabDir: 1 | -1 = dx < 0 ? 1 : -1;
        const targetIdx = curIdx + tabDir;
        const canCommit =
          targetIdx >= 0 &&
          targetIdx < SWIPE_TABS.length &&
          Math.abs(dx) >= MOBILE_SWIPE_COMMIT_PX;

        if (!reduceMotion() && orbMagnetRef.current) {
          gsap.to(orbMagnetRef.current, {
            x: 0,
            rotate: 0,
            scale: 1,
            duration: 0.36,
            ease: 'back.out(1.6)',
            clearProps: 'transform',
          });
        }

        if (canCommit && onChangeTabRef.current) {
          const targetTab = SWIPE_TABS[targetIdx];
          if (!reduceMotion() && rimFlashRef.current) {
            rimFlashRef.current.style.borderColor = targetTab.color;
            gsap.fromTo(
              rimFlashRef.current,
              { scale: 0.88, opacity: 0.95 },
              { scale: 1.75, opacity: 0, duration: 0.42, ease: 'power2.out' }
            );
          }
          try {
            navigator.vibrate?.(12);
          } catch {
            // vibrate optionnel
          }
          onChangeTabRef.current(targetTab.id);
        } else if (Math.abs(dx) >= MOBILE_SWIPE_ENGAGE_PX) {
          playSound('boundary');
        }
        return;
      }

      if (prevMode === 'swipe-up') {
        st.suppressClick = true;
        window.setTimeout(() => {
          st.suppressClick = false;
        }, 120);
        setSwipePreview(null);

        const action = swipeUpActionRef.current;
        const canCommit = action.available && dy <= -MOBILE_SWIPE_COMMIT_PX;

        if (!reduceMotion() && orbMagnetRef.current) {
          gsap.to(orbMagnetRef.current, {
            x: 0,
            y: 0,
            rotate: 0,
            scale: 1,
            duration: 0.36,
            ease: 'back.out(1.6)',
            clearProps: 'transform',
          });
        }

        if (canCommit && action.run) {
          if (!reduceMotion() && rimFlashRef.current) {
            rimFlashRef.current.style.borderColor = action.color;
            gsap.fromTo(
              rimFlashRef.current,
              { scale: 0.88, opacity: 0.95 },
              { scale: 1.75, opacity: 0, duration: 0.42, ease: 'power2.out' }
            );
          }
          try {
            navigator.vibrate?.(12);
          } catch {
            // vibrate optionnel
          }
          playSound('tab', { dir: 1, up: true });
          action.run();
        } else if (dy <= -MOBILE_SWIPE_ENGAGE_PX) {
          playSound('boundary');
        }
        return;
      }

      if (prevMode === 'hold') {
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
  }, [isDesktop, orbMagnetRef]);

  // Animation d'éclosion GSAP des ailettes Option 3 lors du swipe mobile (latéral ou vers le haut)
  const swipeDirection = swipePreview?.direction ?? null;
  useEffect(() => {
    if (isDesktop || !swipeDirection) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const wings = (
      swipeDirection === 'up'
        ? [wingUpRef.current]
        : [wingLeftRef.current, wingRightRef.current]
    ).filter((el): el is HTMLDivElement => Boolean(el));
    if (!wings.length) return;
    gsap.fromTo(
      wings,
      { scale: 0.55, opacity: 0 },
      { scale: 1, opacity: 0.96, duration: 0.2, ease: 'back.out(1.6)', clearProps: 'transform,opacity' }
    );
  }, [isDesktop, swipeDirection]);

  // Feedback sonore discret à l'ouverture / repli de l'orbite et à la dictée IA
  const wasSatellitesShownRef = useRef(showSatellites);
  useEffect(() => {
    if (wasSatellitesShownRef.current === showSatellites) return;
    const prevShown = wasSatellitesShownRef.current;
    wasSatellitesShownRef.current = showSatellites;
    if (showSatellites) {
      playSound('dockOpen');
    } else if (
      prevShown &&
      !isVoiceOpen &&
      pressStateRef.current.mode !== 'swipe' &&
      pressStateRef.current.mode !== 'swipe-up'
    ) {
      playSound('dockClose');
    }
  }, [showSatellites, isVoiceOpen]);

  const prevVoiceStateRef = useRef(voiceState);
  useEffect(() => {
    const prev = prevVoiceStateRef.current;
    if (prev === voiceState) return;
    prevVoiceStateRef.current = voiceState;
    if (prev === 'idle' && voiceState === 'recording') {
      playSound('voiceStart');
    }
  }, [voiceState]);

  const handleMobileOrbPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (isDesktop || e.button !== 0 || isVoiceOpen) return;
    if (satellites.length === 0 && !onChangeTabRef.current) return;

    const st = pressStateRef.current;
    if (st.holdTimer !== null) window.clearTimeout(st.holdTimer);
    cancelAnimationFrame(st.rafId);

    st.active = true;
    st.mode = 'pending';
    st.pointerId = e.pointerId;
    st.startX = e.clientX;
    st.startY = e.clientY;
    st.lastDx = 0;
    st.crossedTarget = false;
    st.longTriggered = false;
    st.startTime = performance.now();

    if (satellites.length === 0) return;

    setIsHolding(true);
    setHoldProgress(0);

    const tick = (now: number) => {
      if (!pressStateRef.current.active || pressStateRef.current.mode !== 'pending') return;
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
      if (!pressStateRef.current.active || pressStateRef.current.mode !== 'pending') return;
      pressStateRef.current.mode = 'hold';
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
    ? isDesktop
      ? 'Panneau de contrôle contextuel'
      : 'Panneau contextuel (glisser gauche/droite pour onglet, haut pour créer)'
    : voiceState === 'recording'
      ? 'Arrêter et analyser la dictée'
      : aiAvailable
        ? isDesktop
          ? 'Assistant vocal IA (maintenir M ou cliquer pour parler)'
          : 'Assistant vocal IA (appuyer pour parler, glisser gauche/droite pour onglet, haut pour créer, maintenir 400 ms pour commandes)'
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

  // Ne pas afficher le dock s'il n'y a ni voix IA, ni satellite contextuel, ni navigation mobile
  if (!canUseVoiceAssistant && satellites.length === 0 && !isVoiceOpen && (isDesktop || !onChangeTab)) {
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
                  <AnimatedNumber value={sat.badge} />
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
        <span
          ref={rimFlashRef}
          aria-hidden="true"
          className="pointer-events-none absolute -inset-1 rounded-full border-2 opacity-0"
          style={{ borderColor: tabAccent }}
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
  // MOBILE (<lg) — Option A « Orbe ancrée » (400 ms) + Swipe onglets Option 3
  // =========================================================================
  const currentTabIdx = SWIPE_TABS.findIndex((t) => t.id === activeTab);
  const prevSwipeTab = currentTabIdx > 0 ? SWIPE_TABS[currentTabIdx - 1] : null;
  const nextSwipeTab = currentTabIdx < SWIPE_TABS.length - 1 ? SWIPE_TABS[currentTabIdx + 1] : null;

  return (
    <nav
      ref={rootRef}
      aria-label="Barre de contrôle adaptative Noyau Cristal"
      style={{ WebkitTouchCallout: 'none' }}
      className="pointer-events-none fixed inset-x-0 bottom-[max(0.875rem,env(safe-area-inset-bottom))] z-40 flex flex-col items-center gap-2 px-3 select-none"
    >
      {/* Étiquette flottante au-dessus du pouce pendant le swipe (onglet ou création) ou le glisser-sélectionner */}
      {swipePreview ? (
        <div
          aria-live="polite"
          className={`cdh-crystal-dock-elevated pointer-events-none flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-semibold text-[var(--cdh-text-primary)] shadow-md ${
            swipePreview.direction === 'up' ? 'mb-9' : ''
          }`}
        >
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full transition-colors duration-150"
            style={{ backgroundColor: swipePreview.color }}
          />
          <BlurredTextSwap text={swipePreview.label} />
        </div>
      ) : (
        scrubLabel && (
          <div className="cdh-crystal-dock-elevated pointer-events-none rounded-full px-3 py-1 text-[11.5px] font-semibold text-[var(--cdh-text-primary)] shadow-md">
            <BlurredTextSwap text={scrubLabel} />
          </div>
        )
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

      {/* Pilule principale ancrée en bas au centre + ailettes Option 3 (latérales & supérieure) */}
      <div className="relative flex items-center justify-center">
        {swipePreview?.direction === 'up' && (
          <div
            ref={wingUpRef}
            aria-hidden="true"
            className="cdh-crystal-dock-elevated pointer-events-none absolute -top-11 flex h-8 w-8 items-center justify-center rounded-full transition-[background-color,color,transform,border-color] duration-150"
            style={
              swipePreview.upLit
                ? {
                    backgroundColor: swipePreview.color,
                    borderColor: 'transparent',
                    color: '#ffffff',
                    transform: 'scale(1.16)',
                  }
                : { color: 'var(--cdh-text-secondary)', transform: 'scale(0.92)' }
            }
          >
            <Plus className="h-4 w-4" strokeWidth={2.5} />
          </div>
        )}

        {swipePreview?.direction === 'horizontal' && prevSwipeTab && (
          <div
            ref={wingLeftRef}
            aria-hidden="true"
            className="cdh-crystal-dock-elevated pointer-events-none absolute -left-11 flex h-8 w-8 items-center justify-center rounded-full text-[11px] font-extrabold transition-[background-color,color,transform,border-color] duration-150"
            style={
              swipePreview.leftLit
                ? {
                    backgroundColor: prevSwipeTab.color,
                    borderColor: 'transparent',
                    color: '#ffffff',
                    transform: 'scale(1.14)',
                  }
                : { color: 'var(--cdh-text-secondary)', transform: 'scale(0.92)' }
            }
          >
            {prevSwipeTab.short}
          </div>
        )}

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

        {swipePreview?.direction === 'horizontal' && nextSwipeTab && (
          <div
            ref={wingRightRef}
            aria-hidden="true"
            className="cdh-crystal-dock-elevated pointer-events-none absolute -right-11 flex h-8 w-8 items-center justify-center rounded-full text-[11px] font-extrabold transition-[background-color,color,transform,border-color] duration-150"
            style={
              swipePreview.rightLit
                ? {
                    backgroundColor: nextSwipeTab.color,
                    borderColor: 'transparent',
                    color: '#ffffff',
                    transform: 'scale(1.14)',
                  }
                : { color: 'var(--cdh-text-secondary)', transform: 'scale(0.92)' }
            }
          >
            {nextSwipeTab.short}
          </div>
        )}
      </div>
    </nav>
  );
};
