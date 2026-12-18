/**
 * Sound System « Soie & Eau Calme » — Carré d'Hôtes Kanban.
 *
 * Synthèse Web Audio API pure (0 fichier externe, 0 latence réseau) basée sur des ondes sine
 * feutrées sous ~1.9 kHz, des enveloppes souples et une gamme pentatonique douce.
 * Respecte strictement : singleton AudioContext, déverrouillage au 1er geste, rampes >= 0.001,
 * déconnexion des BufferSourceNodes, anti-saturation mobile (highpass 120 Hz) et throttling.
 */

import { triggerCueHaptic } from './hapticSystem';

export type SoundCue =
  | 'create'
  | 'update'
  | 'delete'
  | 'subtask'
  | 'done'
  | 'kanban'
  | 'blocked'
  | 'star'
  | 'decide'
  | 'modalOpen'
  | 'tab'
  | 'dockOpen'
  | 'dockClose'
  | 'dockScrub'
  | 'swipeArm'
  | 'boundary'
  | 'voiceStart'
  | 'voiceSuccess'
  | 'voiceCancel'
  | 'error';

export interface PlaySoundOptions {
  /** Progression 0..1 utilisée pour gravir la gamme pentatonique sur les sous-tâches. */
  progress?: number;
  /** Indique une décoche, fermeture ou retrait d'étoile (inflexion descendante). */
  closing?: boolean;
  /** Direction d'onglet (+1 suivant, -1 précédent). */
  dir?: 1 | -1;
  /** Slide vertical vers le haut (ouverture de modal contextuelle). */
  up?: boolean;
}

export const DEFAULT_SOUND_ENABLED = true;
export const DEFAULT_SOUND_VOLUME = 0.28;

const PENTA_HZ = [523.25, 587.33, 659.25, 783.99] as const; // C5, D5, E5, G5

class SilkWaterSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private silentBuffer: AudioBuffer | null = null;
  private enabled = DEFAULT_SOUND_ENABLED;
  private volume = DEFAULT_SOUND_VOLUME;
  private lastPlayedAt: Partial<Record<SoundCue, number>> = {};
  private unlockListenersInstalled = false;

  public configure(opts: { enabled?: boolean; volume?: number }): void {
    if (typeof opts.enabled === 'boolean') {
      this.enabled = opts.enabled;
    }
    if (typeof opts.volume === 'number' && Number.isFinite(opts.volume)) {
      this.volume = Math.max(0.05, Math.min(0.6, opts.volume));
    }
    if (this.masterGain && this.ctx && !this.isContextClosed(this.ctx)) {
      this.masterGain.gain.setTargetAtTime(
        this.enabled ? this.volume : 0.0001,
        this.ctx.currentTime,
        0.015
      );
    }
  }

  public getState(): { enabled: boolean; volume: number } {
    return { enabled: this.enabled, volume: this.volume };
  }

  private isContextClosed(ctx: AudioContext): boolean {
    return (ctx.state as string) === 'closed';
  }

  private resetContext(): void {
    const oldCtx = this.ctx;
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.silentBuffer = null;
    if (oldCtx && !this.isContextClosed(oldCtx)) {
      void oldCtx.close().catch(() => {});
    }
  }

  private wakeContext(ctx: AudioContext, playSilentPulse: boolean): void {
    if (this.isContextClosed(ctx)) {
      if (this.ctx === ctx) this.resetContext();
      return;
    }

    // Sur iOS WebKit, AudioContext.state peut valoir 'interrupted' (hors spec TS standard) en plus de 'suspended'.
    if ((ctx.state as string) !== 'running') {
      void ctx.resume().catch(() => {
        if (this.ctx === ctx && this.isContextClosed(ctx)) {
          this.resetContext();
        }
      });

      if (playSilentPulse && this.silentBuffer) {
        try {
          const pulse = ctx.createBufferSource();
          pulse.buffer = this.silentBuffer;
          pulse.connect(ctx.destination);
          pulse.start(0);
          pulse.onended = () => {
            pulse.disconnect();
          };
        } catch {
          // Ignore si le contexte refuse la lecture avant reprise complète
        }
      }
    }
  }

  public installUnlockListener(): void {
    if (this.unlockListenersInstalled || typeof window === 'undefined') return;
    this.unlockListenersInstalled = true;

    const handleUserGesture = () => {
      if (!this.enabled) return;
      this.ensureContext(true);
    };

    const handleForeground = () => {
      if (!this.enabled || !this.ctx) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (this.isContextClosed(this.ctx)) {
        this.resetContext();
        return;
      }
      if ((this.ctx.state as string) !== 'running') {
        this.wakeContext(this.ctx, false);
      }
    };

    // Écouteurs persistants : sur iOS, un retour d'arrière-plan ou le retrait du mode silencieux
    // peut laisser l'AudioContext en 'interrupted'/'suspended' et nécessiter un nouveau geste utilisateur.
    window.addEventListener('pointerdown', handleUserGesture, { capture: true, passive: true });
    window.addEventListener('touchend', handleUserGesture, { capture: true, passive: true });
    window.addEventListener('keydown', handleUserGesture, { capture: true, passive: true });
    window.addEventListener('pageshow', handleForeground, { passive: true });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleForeground, { passive: true });
    }
  }

  private ensureContext(playSilentPulse = false): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (this.ctx && this.isContextClosed(this.ctx)) {
      this.resetContext();
    }

    if (!this.ctx) {
      const ctx = new AudioCtx();
      this.ctx = ctx;
      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = this.enabled ? this.volume : 0.0001;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 120;

      const damping = ctx.createBiquadFilter();
      damping.type = 'lowpass';
      damping.frequency.value = 3200;

      this.masterGain.connect(hp);
      hp.connect(damping);
      damping.connect(ctx.destination);

      const sampleCount = Math.floor(ctx.sampleRate * 0.45);
      this.noiseBuffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      this.silentBuffer = ctx.createBuffer(1, 1, 22050);

      ctx.addEventListener('statechange', () => {
        if (this.ctx === ctx && this.isContextClosed(ctx)) {
          this.resetContext();
        }
      });
    }

    if ((this.ctx.state as string) !== 'running') {
      this.wakeContext(this.ctx, playSilentPulse);
    }

    return this.ctx;
  }

  private vary(freq: number, semitones = 0.4): number {
    const offset = (Math.random() * 2 - 1) * semitones;
    return freq * Math.pow(2, offset / 12);
  }

  private runWithRunningContext(task: (ctx: AudioContext, baseTime: number) => void): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    // Léger lookahead (10 ms) pour éviter que t0 ne soit déjà dépassé lors du flush vers le thread audio.
    const lookaheadSec = 0.01;

    if ((ctx.state as string) === 'running') {
      task(ctx, ctx.currentTime + lookaheadSec);
      return;
    }

    const requestedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    void ctx
      .resume()
      .then(() => {
        if (!this.enabled || this.ctx !== ctx || this.isContextClosed(ctx)) return;
        if ((ctx.state as string) !== 'running') return;
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - requestedAt;
        if (elapsed > 1500) return;
        task(ctx, ctx.currentTime + lookaheadSec);
      })
      .catch(() => {
        if (this.ctx === ctx && this.isContextClosed(ctx)) {
          this.resetContext();
        }
      });
  }

  private scheduleTone(
    ctx: AudioContext,
    baseTime: number,
    params: {
      freq: number;
      endFreq?: number;
      attack?: number;
      decay?: number;
      gainVal?: number;
      delay?: number;
      lowpass?: number;
      q?: number;
    }
  ): void {
    if (!this.masterGain || this.isContextClosed(ctx)) return;

    const {
      freq,
      endFreq,
      attack = 0.008,
      decay = 0.1,
      gainVal = 0.22,
      delay = 0,
      lowpass = 1750,
      q = 1.0,
    } = params;

    const t0 = baseTime + delay;
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (typeof endFreq === 'number') {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + attack + decay);
    }

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(lowpass, t0);
    lp.Q.setValueAtTime(q, t0);

    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.002, gainVal), t0 + Math.max(0.003, attack));
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + attack + decay);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.masterGain);

    osc.start(t0);
    osc.stop(t0 + attack + decay + 0.025);
    osc.onended = () => {
      osc.disconnect();
      lp.disconnect();
      gain.disconnect();
    };
  }

  private scheduleNoise(
    ctx: AudioContext,
    baseTime: number,
    params: {
      filterType?: BiquadFilterType;
      freq?: number;
      endFreq?: number;
      Q?: number;
      duration?: number;
      gainVal?: number;
      delay?: number;
    }
  ): void {
    if (!this.masterGain || !this.noiseBuffer || this.isContextClosed(ctx)) return;

    const {
      filterType = 'lowpass',
      freq = 1000,
      endFreq,
      Q = 1.0,
      duration = 0.1,
      gainVal = 0.08,
      delay = 0,
    } = params;

    const t0 = baseTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, t0);
    if (typeof endFreq === 'number') {
      filter.frequency.exponentialRampToValueAtTime(Math.max(80, endFreq), t0 + duration);
    }
    filter.Q.setValueAtTime(Q, t0);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.002, gainVal), t0 + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    src.start(t0, 0, duration + 0.02);
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  public play(cue: SoundCue, opts: PlaySoundOptions = {}): void {
    if (!this.enabled) return;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const minGap = cue === 'dockScrub' ? 50 : 35;
    if (now - (this.lastPlayedAt[cue] ?? 0) < minGap) return;
    this.lastPlayedAt[cue] = now;

    const closing = Boolean(opts.closing);

    this.runWithRunningContext((ctx, baseTime) => {
      switch (cue) {
        case 'create':
          this.scheduleTone(ctx, baseTime, { freq: 440, endFreq: 587.33, attack: 0.01, decay: 0.11, gainVal: 0.24, lowpass: 1700 });
          this.scheduleTone(ctx, baseTime, { freq: 880, delay: 0.045, attack: 0.01, decay: 0.12, gainVal: 0.14, lowpass: 1800 });
          break;

        case 'update':
          this.scheduleTone(ctx, baseTime, { freq: 523.25, endFreq: 659.25, attack: 0.008, decay: 0.09, gainVal: 0.22, lowpass: 1650 });
          break;

        case 'delete':
          this.scheduleTone(ctx, baseTime, { freq: 480, endFreq: 260, attack: 0.008, decay: 0.13, gainVal: 0.22, lowpass: 1200 });
          this.scheduleNoise(ctx, baseTime, { filterType: 'lowpass', freq: 950, endFreq: 350, duration: 0.09, gainVal: 0.07 });
          break;

        case 'subtask': {
          if (closing) {
            this.scheduleTone(ctx, baseTime, { freq: 440, endFreq: 340, attack: 0.008, decay: 0.075, gainVal: 0.15, lowpass: 1300 });
          } else {
            const p = typeof opts.progress === 'number' ? Math.max(0.1, Math.min(1, opts.progress)) : 0.5;
            const idx = Math.min(3, Math.max(0, Math.round(p * 4) - 1));
            const targetFreq = PENTA_HZ[idx];
            this.scheduleTone(ctx, baseTime, { freq: targetFreq * 0.85, endFreq: targetFreq, attack: 0.008, decay: 0.095, gainVal: 0.24, lowpass: 1750 });
            if (idx === 3 && p >= 0.99) {
              this.scheduleTone(ctx, baseTime, { freq: 1046.5, delay: 0.055, attack: 0.01, decay: 0.15, gainVal: 0.15, lowpass: 1850 });
            }
          }
          break;
        }

        case 'done':
          this.scheduleTone(ctx, baseTime, { freq: 523.25, attack: 0.012, decay: 0.16, gainVal: 0.24, lowpass: 1650 });
          this.scheduleTone(ctx, baseTime, { freq: 659.25, delay: 0.06, attack: 0.012, decay: 0.18, gainVal: 0.22, lowpass: 1750 });
          this.scheduleTone(ctx, baseTime, { freq: 783.99, delay: 0.12, attack: 0.012, decay: 0.2, gainVal: 0.18, lowpass: 1850 });
          break;

        case 'kanban':
          this.scheduleTone(ctx, baseTime, { freq: this.vary(340, 0.5), endFreq: 420, attack: 0.008, decay: 0.075, gainVal: 0.2, lowpass: 1400 });
          break;

        case 'blocked':
          this.scheduleTone(ctx, baseTime, { freq: 293.66, attack: 0.01, decay: 0.08, gainVal: 0.22, lowpass: 1100 });
          this.scheduleTone(ctx, baseTime, { freq: 261.63, delay: 0.07, attack: 0.01, decay: 0.1, gainVal: 0.2, lowpass: 950 });
          break;

        case 'star':
          if (closing) {
            this.scheduleTone(ctx, baseTime, { freq: 784, endFreq: 587, attack: 0.006, decay: 0.075, gainVal: 0.13, lowpass: 1500 });
          } else {
            this.scheduleTone(ctx, baseTime, { freq: 880, endFreq: 1046.5, attack: 0.006, decay: 0.085, gainVal: 0.15, lowpass: 1850 });
          }
          break;

        case 'decide':
          this.scheduleTone(ctx, baseTime, { freq: 440, attack: 0.01, decay: 0.15, gainVal: 0.24, lowpass: 1600 });
          this.scheduleTone(ctx, baseTime, { freq: 659.25, delay: 0.05, attack: 0.012, decay: 0.18, gainVal: 0.22, lowpass: 1700 });
          break;

        case 'modalOpen':
          this.scheduleTone(ctx, baseTime, {
            freq: closing ? 480 : 360,
            endFreq: closing ? 340 : 480,
            attack: 0.012,
            decay: 0.1,
            gainVal: 0.14,
            lowpass: 1400,
          });
          break;

        case 'tab': {
          // Son unique et aligné pour tout changement d'onglet (Tâches / Questions / Vue Réunion),
          // indépendamment du sens gauche/droite ; seule l'ouverture vers le haut (up) reste distincte.
          const isUp = Boolean(opts.up);
          const startFreq = isUp ? 300 : 260;
          const endFreq = isUp ? 780 : 640;
          this.scheduleTone(ctx, baseTime, {
            freq: startFreq,
            endFreq,
            attack: 0.005,
            decay: 0.06,
            gainVal: 0.25,
            lowpass: 1400,
            q: 3.2,
          });
          this.scheduleTone(ctx, baseTime, {
            freq: endFreq,
            attack: 0.004,
            decay: 0.065,
            gainVal: 0.12,
            delay: 0.042,
            lowpass: 1850,
          });
          break;
        }

        case 'dockOpen':
          this.scheduleTone(ctx, baseTime, { freq: 523.25, endFreq: 659.25, attack: 0.012, decay: 0.11, gainVal: 0.15, lowpass: 1500 });
          break;

        case 'dockClose':
          this.scheduleTone(ctx, baseTime, { freq: 587.33, endFreq: 440, attack: 0.01, decay: 0.09, gainVal: 0.12, lowpass: 1200 });
          break;

        case 'dockScrub':
          this.scheduleTone(ctx, baseTime, { freq: this.vary(1180, 0.3), attack: 0.008, decay: 0.032, gainVal: 0.055, lowpass: 1600 });
          break;

        case 'swipeArm':
          this.scheduleNoise(ctx, baseTime, { filterType: 'bandpass', freq: 1100, Q: 3.5, duration: 0.018, gainVal: 0.06 });
          this.scheduleTone(ctx, baseTime, { freq: 520, endFreq: 680, attack: 0.003, decay: 0.022, gainVal: 0.08, lowpass: 1500 });
          break;

        case 'boundary':
          this.scheduleTone(ctx, baseTime, { freq: 160, endFreq: 130, attack: 0.008, decay: 0.07, gainVal: 0.14, lowpass: 650 });
          break;

        case 'voiceStart':
          this.scheduleTone(ctx, baseTime, { freq: 349.23, endFreq: 440, attack: 0.016, decay: 0.15, gainVal: 0.17, lowpass: 1500 });
          break;

        case 'voiceSuccess':
          this.scheduleTone(ctx, baseTime, { freq: 440, attack: 0.012, decay: 0.16, gainVal: 0.15, lowpass: 1600 });
          this.scheduleTone(ctx, baseTime, { freq: 554.37, delay: 0.08, attack: 0.012, decay: 0.2, gainVal: 0.16, lowpass: 1600 });
          break;

        case 'voiceCancel':
          this.scheduleTone(ctx, baseTime, { freq: 392, endFreq: 293.66, attack: 0.01, decay: 0.13, gainVal: 0.12, lowpass: 1100 });
          break;

        case 'error':
          this.scheduleTone(ctx, baseTime, { freq: 220, endFreq: 175, attack: 0.01, decay: 0.11, gainVal: 0.24, lowpass: 850 });
          this.scheduleTone(ctx, baseTime, { freq: 196, endFreq: 155, delay: 0.09, attack: 0.01, decay: 0.12, gainVal: 0.2, lowpass: 750 });
          break;
      }
    });
  }

  public playPreviewSample(): void {
    if (!this.enabled) return;
    this.runWithRunningContext((ctx, baseTime) => {
      this.scheduleTone(ctx, baseTime, { freq: 523.25, endFreq: 659.25, attack: 0.01, decay: 0.1, gainVal: 0.22, lowpass: 1700 });
      this.scheduleTone(ctx, baseTime, { freq: 783.99, delay: 0.08, attack: 0.01, decay: 0.15, gainVal: 0.2, lowpass: 1800 });
    });
  }
}

export const soundSystem = new SilkWaterSoundEngine();

export function playSound(cue: SoundCue, opts?: PlaySoundOptions): void {
  triggerCueHaptic(cue, opts);
  soundSystem.play(cue, opts);
}

/** Retour sonore unifié pour les transitions de statut Kanban. */
export function playTaskStatusSound(status: string): void {
  if (status === 'done') {
    playSound('done');
  } else if (status === 'blocked') {
    playSound('blocked');
  } else {
    playSound('kanban');
  }
}

/** Résout les préférences sonores effectives en privilégiant le profil serveur puis le cache local. */
export function resolveUserSoundPrefs(
  user: { sound_enabled?: number | boolean; sound_volume?: number } | null | undefined,
  localPrefs?: { soundEnabled?: boolean; soundVolume?: number }
): { enabled: boolean; volume: number } {
  const enabled =
    user?.sound_enabled !== undefined
      ? Boolean(Number(user.sound_enabled))
      : (localPrefs?.soundEnabled ?? DEFAULT_SOUND_ENABLED);

  const rawVolume =
    user?.sound_volume !== undefined && Number.isFinite(Number(user.sound_volume))
      ? Number(user.sound_volume)
      : (localPrefs?.soundVolume ?? DEFAULT_SOUND_VOLUME);

  return {
    enabled,
    volume: Math.max(0.05, Math.min(0.6, rawVolume)),
  };
}
