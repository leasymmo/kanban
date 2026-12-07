import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Question, SprintMeetingSummary, Task, User } from '../../types';

export interface MeetingDockBridgeState {
  users: User[];
  tasks: Task[];
  questions: Question[];
  meetingSummary?: SprintMeetingSummary;
  meetingStep: 'retro' | 'questions' | 'unassigned';
  activeAnchor: number | 'pool' | 'trash' | null;
  pendingUnassignedCount: number;
  softDeletedCount?: number;
  showAddPendingTask: boolean;
  onSelectParticipant: (elementId: string, anchorKey: number | 'pool' | 'trash') => void;
  onAddPendingTask: () => void;
}

interface CrystalDockContextValue {
  meetingState: MeetingDockBridgeState | null;
  setMeetingState: (state: MeetingDockBridgeState | null) => void;
}

const CrystalDockContext = createContext<CrystalDockContextValue>({
  meetingState: null,
  setMeetingState: () => {},
});

/**
 * Fournit le pont de synchronisation léger entre les vues contextuelles (dont MeetingView)
 * et le composant unifié CrystalControlDock.
 */
export const CrystalDockProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [meetingState, setMeetingState] = useState<MeetingDockBridgeState | null>(null);
  const stableSetter = useCallback((next: MeetingDockBridgeState | null) => {
    setMeetingState(next);
  }, []);

  return (
    <CrystalDockContext.Provider value={{ meetingState, setMeetingState: stableSetter }}>
      {children}
    </CrystalDockContext.Provider>
  );
};

export function useCrystalDockState(): MeetingDockBridgeState | null {
  return useContext(CrystalDockContext).meetingState;
}

/**
 * Enregistre en temps réel les ancres, compteurs et callbacks de la Vue Réunion
 * auprès du Noyau Cristal et les nettoie au démontage de l'onglet.
 */
export function useCrystalDockMeetingSync(state: MeetingDockBridgeState | null): void {
  const { setMeetingState } = useContext(CrystalDockContext);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    setMeetingState(stateRef.current);
  }, [
    setMeetingState,
    state?.users,
    state?.tasks,
    state?.questions,
    state?.meetingSummary,
    state?.meetingStep,
    state?.activeAnchor,
    state?.pendingUnassignedCount,
    state?.softDeletedCount,
    state?.showAddPendingTask,
    state?.onSelectParticipant,
    state?.onAddPendingTask,
  ]);

  useEffect(() => () => setMeetingState(null), [setMeetingState]);
}
