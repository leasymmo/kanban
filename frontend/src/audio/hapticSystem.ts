import type { SoundCue } from './soundSystem';

export type HapticPattern =
  | 'tick'
  | 'light'
  | 'medium'
  | 'heavy'
  | 'success'
  | 'warning'
  | 'delete';

const HAPTIC_PATTERNS: Record<HapticPattern, number | number[]> = {
  tick: 6,
  light: 8,
  medium: 12,
  heavy: 16,
  success: [10, 32, 14],
  warning: [16, 28, 16],
  delete: [12, 24, 8],
};

const MIN_HAPTIC_GAP_MS = 35;
let lastHapticAt = 0;

function isHapticAllowed(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (typeof navigator.vibrate !== 'function') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return false;
  // Évite les avertissements navigateur si appelé avant toute interaction utilisateur (Chrome Android).
  const userActivation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (userActivation && !userActivation.hasBeenActive) return false;
  return true;
}

/**
 * Déclenche une vibration tactile sur les navigateurs compatibles (Android Chrome/Firefox/Edge).
 * Silencieux et sans effet sur iOS Safari/WebKit (Vibration API non supportée par Apple).
 */
export function triggerHaptic(pattern: HapticPattern = 'light'): void {
  if (!isHapticAllowed()) return;
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (now - lastHapticAt < MIN_HAPTIC_GAP_MS) return;
  lastHapticAt = now;

  try {
    navigator.vibrate(HAPTIC_PATTERNS[pattern]);
  } catch {
    // Ignore si le navigateur refuse la vibration (économie d'énergie, mode silencieux, etc.)
  }
}

/** Associe un retour haptique cohérent aux événements sonores de l'application. */
export function triggerCueHaptic(cue: SoundCue, opts?: { closing?: boolean }): void {
  switch (cue) {
    case 'done':
    case 'decide':
    case 'voiceSuccess':
      triggerHaptic('success');
      break;
    case 'blocked':
    case 'error':
      triggerHaptic('warning');
      break;
    case 'delete':
      triggerHaptic('delete');
      break;
    case 'create':
    case 'kanban':
    case 'tab':
    case 'dockOpen':
    case 'voiceStart':
      triggerHaptic('medium');
      break;
    case 'subtask':
    case 'star':
      triggerHaptic(opts?.closing ? 'tick' : 'light');
      break;
    case 'swipeArm':
    case 'boundary':
    case 'voiceCancel':
    case 'dockClose':
      triggerHaptic('light');
      break;
    case 'dockScrub':
      triggerHaptic('tick');
      break;
    case 'modalOpen':
    case 'update':
      // Pas de vibration systématique sur l'ouverture de modal ou les éditions simples
      break;
  }
}
