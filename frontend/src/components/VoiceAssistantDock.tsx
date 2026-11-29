import React from 'react';
import { Loader2, Mic, Send, Sparkles, X } from 'lucide-react';
import { VoiceAssistantState, VoiceCaptureMode } from '../hooks/useVoiceAssistant';

interface VoiceAssistantDockProps {
  voiceState: VoiceAssistantState;
  elapsedSeconds: number;
  liveTranscript?: string;
  captureMode?: VoiceCaptureMode | null;
  isAudioFallback?: boolean;
  aiAvailable: boolean;
  contextTab: 'tasks' | 'questions' | 'meeting';
  onStartFromButton: () => void;
  onStopAndSend: () => void;
  onCancel: () => void;
}

function formatTimer(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Bouton flottant Liquid Glass toujours accessible pour dicter ou commander
 * la création intelligente d'une tâche ou d'une question (clic ou maintien de la touche M).
 */
export const VoiceAssistantDock: React.FC<VoiceAssistantDockProps> = ({
  voiceState,
  elapsedSeconds,
  liveTranscript = '',
  captureMode = null,
  isAudioFallback = false,
  aiAvailable,
  contextTab,
  onStartFromButton,
  onStopAndSend,
  onCancel,
}) => {
  const contextHint =
    contextTab === 'meeting'
      ? 'Créera une tâche en attente pour le prochain sprint'
      : 'Dictez une tâche, une question ou donnez une instruction IA';

  if (voiceState === 'analyzing') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed z-40 right-3 sm:right-6 bottom-[max(1rem,env(safe-area-inset-bottom))] max-w-[calc(100vw-1.5rem)] cdh-glass-overlay rounded-full pl-3.5 pr-2 py-2 flex items-center gap-2.5 shadow-lg border border-[var(--cdh-accent)]/30"
      >
        <span className="w-7 h-7 rounded-full bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)] flex items-center justify-center shrink-0">
          <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2.25} />
        </span>
        <div className="flex flex-col leading-tight pr-1 min-w-0">
          <span className="text-xs font-bold text-[var(--cdh-text-primary)]">Analyse IA…</span>
          <span className="text-[10.5px] text-[var(--cdh-text-secondary)] truncate max-w-[190px] sm:max-w-[280px]">
            {liveTranscript
              ? `« ${liveTranscript} »`
              : captureMode === 'audio'
              ? 'Transcription & analyse audio…'
              : contextTab === 'meeting'
              ? 'Préparation tâche en attente'
              : 'Détection & pré-remplissage'}
          </span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Annuler l'analyse vocale"
          title="Annuler"
          className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-danger)] hover:bg-[var(--cdh-danger-soft)] transition-colors cursor-pointer touch-manipulation"
        >
          <X className="w-4 h-4" strokeWidth={2} />
        </button>
      </div>
    );
  }

  if (voiceState === 'recording') {
    const statusText = liveTranscript
      ? `« ${liveTranscript} »`
      : captureMode === 'audio'
      ? 'Enregistrement audio…'
      : 'Écoute en cours…';

    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed z-40 right-3 sm:right-6 bottom-[max(1rem,env(safe-area-inset-bottom))] max-w-[calc(100vw-1.5rem)] cdh-glass-overlay rounded-full pl-3 pr-2 py-1.5 flex items-center gap-2.5 shadow-lg border border-[var(--cdh-danger-accent)]/40"
      >
        <span className="relative flex h-3 w-3 shrink-0" aria-hidden="true">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--cdh-danger-accent)] opacity-75" />
          <span className="relative inline-flex rounded-full h-3 w-3 bg-[var(--cdh-danger-accent)]" />
        </span>

        <div className="flex flex-col leading-tight min-w-[78px] max-w-[170px] sm:max-w-[280px]">
          <span className="text-xs font-bold text-[var(--cdh-danger)] tabular-nums">
            {formatTimer(elapsedSeconds)}
          </span>
          <span className="text-[10.5px] text-[var(--cdh-text-secondary)] truncate">
            {statusText}
          </span>
        </div>

        <button
          type="button"
          onClick={onCancel}
          aria-label="Annuler l'enregistrement"
          title="Annuler (Échap)"
          className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-danger)] hover:bg-[var(--cdh-danger-soft)] transition-colors cursor-pointer touch-manipulation"
        >
          <X className="w-4 h-4" strokeWidth={2} />
        </button>

        <button
          type="button"
          onClick={onStopAndSend}
          aria-label="Arrêter et analyser la dictée"
          title="Terminer et analyser"
          className="h-8 px-3 rounded-full bg-[var(--cdh-accent)] hover:bg-[var(--cdh-accent-hover)] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm transition-transform active:scale-95 cursor-pointer touch-manipulation"
        >
          <Send className="w-3.5 h-3.5" strokeWidth={2.25} />
          <span>Analyser</span>
        </button>
      </div>
    );
  }

  return (
    <div className="fixed z-40 right-3 sm:right-6 bottom-[max(1rem,env(safe-area-inset-bottom))]">
      <button
        type="button"
        aria-label={
          aiAvailable
            ? 'Assistant vocal IA (maintenir M ou cliquer pour parler)'
            : 'Assistant vocal IA indisponible (clé Gemini non configurée)'
        }
        aria-keyshortcuts="m"
        title={
          aiAvailable
            ? `${contextHint}${isAudioFallback ? ' (mode audio actif)' : ''} — Maintenez la touche M ou cliquez ici`
            : 'Assistant vocal indisponible : clé API Gemini manquante sur le serveur'
        }
        onClick={onStartFromButton}
        className={`group relative cdh-glass-overlay rounded-full p-1.5 flex items-center gap-2 transition-all motion-reduce:transition-none cursor-pointer touch-manipulation focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] shadow-lg ${
          aiAvailable ? 'hover:scale-[1.03] active:scale-95' : 'opacity-70'
        }`}
      >
        <span
          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-transform motion-reduce:transition-none ${
            aiAvailable
              ? 'bg-[var(--cdh-accent)] group-hover:bg-[var(--cdh-accent-hover)] text-white shadow-sm'
              : 'bg-[var(--cdh-surface-control)] text-[var(--cdh-text-tertiary)]'
          }`}
        >
          <Mic className="w-[18px] h-[18px]" strokeWidth={2.25} aria-hidden="true" />
        </span>

        <span className="hidden sm:flex items-center gap-1.5 pr-2">
          <Sparkles className="w-3.5 h-3.5 text-[var(--cdh-accent)] shrink-0" strokeWidth={2} />
          <span className="text-xs font-semibold text-[var(--cdh-text-primary)] whitespace-nowrap">
            Assistant
          </span>
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--cdh-surface-control)] border border-[var(--cdh-border-subtle)] text-[10.5px] font-mono font-bold text-[var(--cdh-text-secondary)]">
            M
          </kbd>
        </span>

        <span
          role="tooltip"
          className="hidden lg:flex items-center gap-2 pointer-events-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150 motion-reduce:transition-none absolute bottom-full right-0 mb-2.5 whitespace-nowrap px-3 py-1.5 rounded-cdh-md cdh-glass-overlay text-[var(--cdh-text-primary)] text-xs font-medium shadow-lg"
        >
          <span>{contextHint}</span>
          <kbd className="px-1.5 py-0.5 rounded bg-[var(--cdh-surface-control)] border border-[var(--cdh-border-subtle)] text-[10.5px] font-mono font-bold">
            Maintenir M
          </kbd>
        </span>
      </button>
    </div>
  );
};
