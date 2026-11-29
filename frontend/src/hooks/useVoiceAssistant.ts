import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isAbortError } from '../api/client';
import { VoiceDraftResponse } from '../types';

export type VoiceAssistantState = 'idle' | 'recording' | 'analyzing';
export type VoiceCaptureMode = 'speech' | 'audio';

const MAX_RECORDING_SECONDS = 120;
const MIN_KEY_RECORDING_MS = 300;
const MIN_BUTTON_RECORDING_MS = 120;
const AUDIO_BITRATE_BPS = 24_000;
const SPEECH_REOPEN_COOLDOWN_MS = 220;
const SPEECH_STARTUP_WATCHDOG_MS = 3_500;
const RECORDER_STOP_FAILSAFE_MS = 1_500;

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onstart: (() => void) | null;
  onaudiostart: (() => void) | null;
  onsoundstart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type FirefoxSpeechStatus =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable'
  | 'unknown';

type SpeechRecognitionConstructor = (new () => SpeechRecognitionInstance) & {
  available?: (options: {
    langs: string[];
    processLocally?: boolean;
  }) => Promise<string | boolean>;
  install?: (options: {
    langs: string[];
    quality?: string;
    processLocally?: boolean;
  }) => Promise<boolean>;
};

async function querySpeechAvailability(
  SpeechCtor: SpeechRecognitionConstructor,
  lang: string,
  processLocally?: boolean
): Promise<FirefoxSpeechStatus> {
  if (typeof SpeechCtor.available !== 'function') return 'unknown';
  try {
    const res = await SpeechCtor.available(
      processLocally === undefined ? { langs: [lang] } : { langs: [lang], processLocally }
    );
    if (res === true || res === 'available') return 'available';
    if (res === 'downloadable') return 'downloadable';
    if (res === 'downloading') return 'downloading';
    if (res === false || res === 'unavailable') return 'unavailable';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function isIOSWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1)
  );
}

function isAndroidDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

function isDesktopSafari(): boolean {
  if (typeof navigator === 'undefined' || isIOSWebKit()) return false;
  const ua = navigator.userAgent || '';
  return (
    /Safari/i.test(ua) &&
    !/Chrome|Chromium|CriOS|Firefox|FxiOS|Edg|OPR|Android/i.test(ua)
  );
}

function isFirefoxDesktop(): boolean {
  if (typeof navigator === 'undefined' || isIOSWebKit()) return false;
  return /Firefox\//i.test(navigator.userAgent || '');
}

/**
 * Desktop Chrome/Edge/Firefox peuvent exécuter SpeechRecognition + MediaRecorder simultanément.
 * Safari (iOS/macOS) et Android bloquent le micro en accès exclusif si les deux pipelines s'ouvrent ensemble.
 */
function supportsSimultaneousCapture(): boolean {
  return !isIOSWebKit() && !isDesktopSafari() && !isAndroidDevice();
}

function resetIOSAudioSessionSync(): void {
  if (!isIOSWebKit() || typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const unlock = () => {
      try {
        const buffer = ctx.createBuffer(1, 1, 22050);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);
      } catch {
        // Ignorer
      }
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 60);
    };
    if (ctx.state === 'suspended') {
      void ctx.resume().then(unlock).catch(() => {
        void ctx.close().catch(() => {});
      });
    } else {
      unlock();
    }
  } catch {
    // Ignorer si AudioContext indisponible
  }
}

function getSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = isIOSWebKit()
    ? ['audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm']
    : [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/aac',
        'audio/ogg;codecs=opus',
        'audio/ogg',
      ];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

function createAudioRecorder(stream: MediaStream, mimeType: string): MediaRecorder {
  const attempts: MediaRecorderOptions[] = [];
  if (mimeType) {
    attempts.push({ mimeType, audioBitsPerSecond: AUDIO_BITRATE_BPS });
    attempts.push({ mimeType });
  } else {
    attempts.push({ audioBitsPerSecond: AUDIO_BITRATE_BPS });
  }

  for (const opts of attempts) {
    try {
      return new MediaRecorder(stream, opts);
    } catch {
      // Essayer l'option suivante si audioBitsPerSecond ou mimeType est refusé
    }
  }
  return new MediaRecorder(stream);
}

function startRecorderWithPlatformTimeslice(recorder: MediaRecorder, preferredMime: string): void {
  const actualContainer = (recorder.mimeType || preferredMime || '').toLowerCase();
  const useTimeslice =
    !isIOSWebKit() && !actualContainer.includes('mp4') && !actualContainer.includes('aac');
  if (useTimeslice) {
    recorder.start(250);
  } else {
    recorder.start();
  }
}

interface UseVoiceAssistantOptions {
  enabled: boolean;
  aiAvailable: boolean;
  hasOpenModal: boolean;
  contextTab: 'tasks' | 'questions' | 'meeting';
  sprintId: number | null;
  onDraftReady: (result: VoiceDraftResponse) => void;
  onError: (message: string) => void;
  onInfo?: (message: string) => void;
}

/**
 * Assistant vocal hybride à enregistrement simultané (texte + audio secours) :
 * - Desktop (Chrome, Edge, Firefox) : lance SpeechRecognition + MediaRecorder en parallèle.
 *   À l'arrêt : si le texte n'est pas vide -> l'audio est supprimé et seul le texte est envoyé (~1 s).
 *   Si le texte est vide -> le flux audio déjà enregistré est immédiatement envoyé au serveur.
 * - Safari iOS (accès micro exclusif + bug WebKit #317741 sur 2e dictée) : 1er essai via
 *   SpeechRecognition rapide, puis bascule automatique directe sur MediaRecorder dès le 2e essai.
 * - Raccourci Push-to-Talk : keydown 'M' démarre, keyup 'M' arrête et envoie.
 */
export function useVoiceAssistant({
  enabled,
  aiAvailable,
  hasOpenModal,
  contextTab,
  sprintId,
  onDraftReady,
  onError,
  onInfo,
}: UseVoiceAssistantOptions) {
  const [voiceState, setVoiceState] = useState<VoiceAssistantState>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [recordingSource, setRecordingSource] = useState<'key' | 'button' | null>(null);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [captureMode, setCaptureMode] = useState<VoiceCaptureMode | null>(null);
  const [speechBlocked, setSpeechBlocked] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const preferredMimeRef = useRef<string>('');
  const chunksRef = useRef<Blob[]>([]);
  const recorderStopFallbackRef = useRef<number | null>(null);
  const backupStartingRef = useRef(false);
  const backupCancelPendingRef = useRef(false);

  const speechRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechTranscriptRef = useRef('');
  const speechUnsupportedRef = useRef(false);
  const preferAudioNextTapRef = useRef(false);
  const iosSpeechConsumedRef = useRef(false);
  const iosNeedsPostSpeechResetRef = useRef(false);
  const firefoxModelStatusRef = useRef<FirefoxSpeechStatus>('unknown');
  const firefoxLangRef = useRef<string>('fr-FR');
  const firefoxInstallAttemptedRef = useRef(false);
  const speechStoppingRef = useRef(false);
  const speechStartedRef = useRef(false);
  const speechFlushTimerRef = useRef<number | null>(null);
  const speechStartWatchdogRef = useRef<number | null>(null);
  const speechCooldownUntilRef = useRef<number>(0);

  const activeSourceRef = useRef<'key' | 'button'>('key');
  const startedAtRef = useRef<number>(0);
  const timerIntervalRef = useRef<number | null>(null);
  const analyzeAbortRef = useRef<AbortController | null>(null);

  const isStartingRef = useRef(false);
  const cancelPendingRef = useRef(false);
  const stopAfterStartRef = useRef(false);
  const activeKeyHeldRef = useRef(false);
  const discardOnStopRef = useRef(false);

  const voiceStateRef = useRef<VoiceAssistantState>(voiceState);
  voiceStateRef.current = voiceState;
  const contextTabRef = useRef(contextTab);
  contextTabRef.current = contextTab;
  const sprintIdRef = useRef(sprintId);
  sprintIdRef.current = sprintId;
  const onDraftReadyRef = useRef(onDraftReady);
  onDraftReadyRef.current = onDraftReady;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onInfoRef = useRef(onInfo);
  onInfoRef.current = onInfo;

  const updateVoiceState = useCallback((next: VoiceAssistantState) => {
    voiceStateRef.current = next;
    setVoiceState(next);
  }, []);

  const syncSpeechFallbackIndicator = useCallback(() => {
    setSpeechBlocked(
      speechUnsupportedRef.current ||
        preferAudioNextTapRef.current ||
        (isIOSWebKit() && iosSpeechConsumedRef.current)
    );
  }, []);

  const refreshFirefoxSpeechAvailability = useCallback(async () => {
    if (!isFirefoxDesktop()) return;
    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor || typeof SpeechCtor.available !== 'function') {
      firefoxModelStatusRef.current = 'unknown';
      firefoxLangRef.current = 'fr-FR';
      return;
    }

    const frFR = await querySpeechAvailability(SpeechCtor, 'fr-FR', true);
    if (frFR === 'available') {
      firefoxModelStatusRef.current = 'available';
      firefoxLangRef.current = 'fr-FR';
      speechUnsupportedRef.current = false;
      syncSpeechFallbackIndicator();
      return;
    }

    const frGeneric = await querySpeechAvailability(SpeechCtor, 'fr', true);
    if (frGeneric === 'available') {
      firefoxModelStatusRef.current = 'available';
      firefoxLangRef.current = 'fr';
      speechUnsupportedRef.current = false;
      syncSpeechFallbackIndicator();
      return;
    }

    const fallbackWithoutFlag = await querySpeechAvailability(SpeechCtor, 'fr-FR', undefined);
    if (fallbackWithoutFlag === 'available') {
      firefoxModelStatusRef.current = 'available';
      firefoxLangRef.current = 'fr-FR';
      speechUnsupportedRef.current = false;
      syncSpeechFallbackIndicator();
      return;
    }

    if (frFR === 'downloading' || frGeneric === 'downloading' || fallbackWithoutFlag === 'downloading') {
      firefoxModelStatusRef.current = 'downloading';
      firefoxLangRef.current = frFR === 'downloading' || fallbackWithoutFlag === 'downloading' ? 'fr-FR' : 'fr';
    } else if (
      frFR === 'downloadable' ||
      frGeneric === 'downloadable' ||
      fallbackWithoutFlag === 'downloadable'
    ) {
      firefoxModelStatusRef.current = 'downloadable';
      firefoxLangRef.current =
        frFR === 'downloadable' || fallbackWithoutFlag === 'downloadable' ? 'fr-FR' : 'fr';
    } else if (frFR === 'unavailable' && frGeneric === 'unavailable' && fallbackWithoutFlag === 'unavailable') {
      firefoxModelStatusRef.current = 'unavailable';
    } else {
      firefoxModelStatusRef.current = 'unknown';
    }
    syncSpeechFallbackIndicator();
  }, [syncSpeechFallbackIndicator]);

  useEffect(() => {
    if (!enabled || !isFirefoxDesktop()) return;
    void refreshFirefoxSpeechAvailability();
    const handleFocus = () => {
      void refreshFirefoxSpeechAvailability();
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [enabled, refreshFirefoxSpeechAvailability]);

  const stopTimer = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  }, []);

  const clearSpeechTimers = useCallback(() => {
    if (speechFlushTimerRef.current !== null) {
      window.clearTimeout(speechFlushTimerRef.current);
      speechFlushTimerRef.current = null;
    }
    if (speechStartWatchdogRef.current !== null) {
      window.clearTimeout(speechStartWatchdogRef.current);
      speechStartWatchdogRef.current = null;
    }
  }, []);

  const clearRecorderStopFallback = useCallback(() => {
    if (recorderStopFallbackRef.current !== null) {
      window.clearTimeout(recorderStopFallbackRef.current);
      recorderStopFallbackRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    clearRecorderStopFallback();
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  }, [clearRecorderStopFallback]);

  const detachSpeechHandlers = useCallback((rec: SpeechRecognitionInstance) => {
    rec.onstart = null;
    rec.onaudiostart = null;
    rec.onsoundstart = null;
    rec.onspeechstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
  }, []);

  const teardownSpeech = useCallback(() => {
    clearSpeechTimers();
    const rec = speechRecRef.current;
    speechRecRef.current = null;
    speechStoppingRef.current = false;
    speechStartedRef.current = false;
    if (rec) {
      detachSpeechHandlers(rec);
      try {
        rec.abort();
      } catch {
        // Ignorer si déjà arrêté
      }
      speechCooldownUntilRef.current = Date.now() + SPEECH_REOPEN_COOLDOWN_MS;
    }
  }, [clearSpeechTimers, detachSpeechHandlers]);

  const resetToIdle = useCallback(() => {
    stopTimer();
    backupCancelPendingRef.current = true;
    backupStartingRef.current = false;
    releaseStream();
    teardownSpeech();
    const rec = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (rec) {
      rec.ondataavailable = null;
      rec.onerror = null;
      rec.onstop = null;
      if (rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          // Ignorer
        }
      }
    }
    chunksRef.current = [];
    speechTranscriptRef.current = '';
    isStartingRef.current = false;
    cancelPendingRef.current = false;
    stopAfterStartRef.current = false;
    activeKeyHeldRef.current = false;
    discardOnStopRef.current = false;
    setElapsedSeconds(0);
    setRecordingSource(null);
    setLiveTranscript('');
    setCaptureMode(null);
    updateVoiceState('idle');
  }, [releaseStream, stopTimer, teardownSpeech, updateVoiceState]);

  const sendDraftRequest = useCallback(
    async (
      payload:
        | { transcriptText: string }
        | { audioBlob: Blob; mimeType: string },
      modeUsed: VoiceCaptureMode
    ) => {
      setCaptureMode(modeUsed);
      updateVoiceState('analyzing');
      setRecordingSource(null);
      const controller = new AbortController();
      analyzeAbortRef.current = controller;

      try {
        const res = await api.createVoiceDraft(
          {
            ...payload,
            contextTab: contextTabRef.current,
            sprintId: sprintIdRef.current,
          },
          controller.signal
        );
        if (controller.signal.aborted) return;
        if (res.success && res.draft) {
          onDraftReadyRef.current(res);
        } else {
          onErrorRef.current("L'assistant vocal n'a pas pu structurer cette demande.");
        }
      } catch (err: any) {
        if (isAbortError(err) || controller.signal.aborted) return;
        onErrorRef.current(err?.message || "Impossible d'analyser la dictée vocale.");
      } finally {
        if (analyzeAbortRef.current === controller) {
          analyzeAbortRef.current = null;
        }
        if (!controller.signal.aborted) {
          setLiveTranscript('');
          setCaptureMode(null);
          updateVoiceState('idle');
        }
      }
    },
    [updateVoiceState]
  );

  const submitAudioBlob = useCallback(
    async (audioBlob: Blob, mimeType: string) => {
      if (audioBlob.size < 256) {
        const elapsedMs = Date.now() - startedAtRef.current;
        if (elapsedMs >= 650 && isIOSWebKit()) {
          iosNeedsPostSpeechResetRef.current = true;
          resetIOSAudioSessionSync();
          onInfoRef.current?.(
            'Audio vide capté par Safari — réessayez (session micro réinitialisée).'
          );
        } else {
          onInfoRef.current?.('Enregistrement trop court — parlez un peu plus longtemps.');
        }
        setLiveTranscript('');
        setCaptureMode(null);
        updateVoiceState('idle');
        setRecordingSource(null);
        return;
      }
      await sendDraftRequest({ audioBlob, mimeType }, 'audio');
    },
    [sendDraftRequest, updateVoiceState]
  );

  const startTimerLoop = useCallback(
    (onMaxReached: () => void) => {
      stopTimer();
      timerIntervalRef.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - startedAtRef.current) / 1000);
        setElapsedSeconds(sec);
        if (sec >= MAX_RECORDING_SECONDS) {
          onMaxReached();
        }
      }, 250);
    },
    [stopTimer]
  );

  const stopRecorderSafely = useCallback(
    (recorder: MediaRecorder, shouldDiscard: boolean) => {
      backupCancelPendingRef.current = shouldDiscard;
      stopTimer();
      activeKeyHeldRef.current = false;

      if (shouldDiscard) {
        recorder.ondataavailable = null;
        recorder.onerror = null;
        recorder.onstop = null;
        chunksRef.current = [];
        mediaRecorderRef.current = null;
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            // Ignorer
          }
        }
        releaseStream();
        return;
      }

      setElapsedSeconds(0);
      setRecordingSource(null);

      if (recorder.state === 'inactive') {
        const fallbackMime = isIOSWebKit() ? 'audio/mp4' : 'audio/webm';
        const actualMime = recorder.mimeType || preferredMimeRef.current || fallbackMime;
        const collected = chunksRef.current;
        chunksRef.current = [];
        mediaRecorderRef.current = null;
        releaseStream();
        const audioBlob = new Blob(collected, { type: actualMime });
        void submitAudioBlob(audioBlob, actualMime);
        return;
      }

      setCaptureMode('audio');
      updateVoiceState('analyzing');
      clearRecorderStopFallback();
      recorderStopFallbackRef.current = window.setTimeout(() => {
        recorderStopFallbackRef.current = null;
        if (mediaRecorderRef.current === recorder) {
          const fallbackMime = isIOSWebKit() ? 'audio/mp4' : 'audio/webm';
          const actualMime = recorder.mimeType || preferredMimeRef.current || fallbackMime;
          const collected = chunksRef.current;
          chunksRef.current = [];
          mediaRecorderRef.current = null;
          releaseStream();
          if (collected.length > 0) {
            void submitAudioBlob(new Blob(collected, { type: actualMime }), actualMime);
          } else {
            resetToIdle();
          }
        }
      }, RECORDER_STOP_FAILSAFE_MS);

      try {
        if (isIOSWebKit() && recorder.state === 'recording' && typeof recorder.requestData === 'function') {
          recorder.requestData();
        }
        recorder.stop();
      } catch {
        releaseStream();
        resetToIdle();
      }
    },
    [
      clearRecorderStopFallback,
      releaseStream,
      resetToIdle,
      stopTimer,
      submitAudioBlob,
      updateVoiceState,
    ]
  );

  const discardBackupMediaRecorder = useCallback(() => {
    backupCancelPendingRef.current = true;
    backupStartingRef.current = false;
    chunksRef.current = [];
    const rec = mediaRecorderRef.current;
    if (rec) {
      stopRecorderSafely(rec, true);
    } else {
      releaseStream();
    }
  }, [releaseStream, stopRecorderSafely]);

  const attachAndStartRecorder = useCallback(
    (stream: MediaStream, isDualBackup: boolean) => {
      const preferredMime = getSupportedAudioMimeType();
      preferredMimeRef.current = preferredMime;
      const recorder = createAudioRecorder(stream, preferredMime);

      mediaStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = (event: BlobEvent) => {
        if (
          event.data &&
          event.data.size > 0 &&
          !discardOnStopRef.current &&
          !backupCancelPendingRef.current
        ) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        if (mediaRecorderRef.current !== recorder) return;
        mediaRecorderRef.current = null;
        chunksRef.current = [];
        releaseStream();
        if (!isDualBackup && !speechRecRef.current) {
          resetToIdle();
          onErrorRef.current("Erreur pendant l'enregistrement audio.");
        }
      };

      recorder.onstop = () => {
        clearRecorderStopFallback();
        const shouldDiscard = discardOnStopRef.current || backupCancelPendingRef.current;
        const fallbackDefaultMime = isIOSWebKit() ? 'audio/mp4' : 'audio/webm';
        const actualMime = recorder.mimeType || preferredMime || fallbackDefaultMime;
        const collected = chunksRef.current;
        chunksRef.current = [];
        mediaRecorderRef.current = null;
        releaseStream();

        if (shouldDiscard) {
          if (!speechRecRef.current && voiceStateRef.current === 'recording') {
            resetToIdle();
          }
          return;
        }

        stopTimer();
        const audioBlob = new Blob(collected, { type: actualMime });
        void submitAudioBlob(audioBlob, actualMime);
      };

      startRecorderWithPlatformTimeslice(recorder, preferredMime);
    },
    [clearRecorderStopFallback, releaseStream, resetToIdle, stopTimer, submitAudioBlob]
  );

  /**
   * Lance le MediaRecorder secondaire en parallèle de SpeechRecognition (Chrome / Edge / Firefox Desktop)
   * dès l'interaction utilisateur, pour disposer immédiatement du flux audio si la dictée texte échoue.
   */
  const startDualBackupRecorder = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      return;
    }

    backupStartingRef.current = true;
    backupCancelPendingRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        // Éviter echoCancellation/VoiceProcessingIO sur Firefox pour ne pas perturber SpeechRecognition parallèle
        audio: isFirefoxDesktop()
          ? true
          : {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
      });
      backupStartingRef.current = false;

      if (
        backupCancelPendingRef.current ||
        (voiceStateRef.current !== 'recording' && !speechStoppingRef.current)
      ) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      attachAndStartRecorder(stream, true);
    } catch (err: any) {
      backupStartingRef.current = false;
      // Si SpeechRecognition a déjà été coupé entre-temps, ne jamais laisser la UI bloquée en enregistrement vide
      if (!speechRecRef.current && voiceStateRef.current === 'recording' && !speechStoppingRef.current) {
        resetToIdle();
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          onErrorRef.current(
            'Accès au microphone refusé. Autorisez le micro dans votre navigateur.'
          );
        } else {
          onErrorRef.current("Impossible d'accéder au microphone.");
        }
      }
    }
  }, [attachAndStartRecorder, resetToIdle]);

  const startMediaRecorder = useCallback(
    async (source: 'key' | 'button', fromSpeechFallback = false) => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function' ||
        typeof MediaRecorder === 'undefined'
      ) {
        resetToIdle();
        onErrorRef.current(
          "L'enregistrement micro n'est pas disponible sur ce navigateur (HTTPS requis)."
        );
        return;
      }

      isStartingRef.current = true;
      cancelPendingRef.current = false;
      stopAfterStartRef.current = false;
      activeSourceRef.current = source;
      activeKeyHeldRef.current = source === 'key';
      discardOnStopRef.current = false;
      backupCancelPendingRef.current = false;

      try {
        const iosDevice = isIOSWebKit();
        if (iosDevice) {
          resetIOSAudioSessionSync();
        }

        const audioConstraints: boolean | MediaTrackConstraints = iosDevice
          ? true
          : {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            };

        // Appel synchrone avant tout await pour préserver l'activation utilisateur Safari/Firefox
        let stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });

        // Après webkitSpeechRecognition sur iOS, le 1er MediaStream reste souvent muet (0 octet) ;
        // recycler une fois la piste force iOS AVAudioSession à libérer SFSpeechRecognizer.
        if (iosDevice && iosNeedsPostSpeechResetRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          await new Promise((resolve) => window.setTimeout(resolve, 160));
          if (cancelPendingRef.current) {
            resetToIdle();
            return;
          }
          iosNeedsPostSpeechResetRef.current = false;
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }

        isStartingRef.current = false;

        if (cancelPendingRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          resetToIdle();
          return;
        }

        if (stopAfterStartRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          resetToIdle();
          onInfoRef.current?.(
            source === 'key'
              ? 'Maintenez la touche M pendant que vous parlez, puis relâchez pour envoyer.'
              : 'Appuyez sur le micro, parlez puis appuyez sur Analyser.'
          );
          return;
        }

        attachAndStartRecorder(stream, false);
        startedAtRef.current = Date.now();
        setElapsedSeconds(0);
        setLiveTranscript('');
        setCaptureMode('audio');
        setRecordingSource(source);
        updateVoiceState('recording');

        startTimerLoop(() => {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            stopRecorderSafely(mediaRecorderRef.current, false);
          }
        });
      } catch (err: any) {
        resetToIdle();
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          if (fromSpeechFallback) {
            preferAudioNextTapRef.current = true;
            syncSpeechFallbackIndicator();
            onInfoRef.current?.(
              'Mode audio prêt — appuyez de nouveau sur le micro pour enregistrer.'
            );
          } else {
            onErrorRef.current(
              'Accès au microphone refusé. Autorisez le micro dans votre navigateur.'
            );
          }
        } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
          onErrorRef.current('Aucun microphone détecté sur cet appareil.');
        } else if (err?.name === 'NotReadableError' || err?.name === 'AbortError') {
          onErrorRef.current('Microphone momentanément occupé ou indisponible. Réessayez.');
        } else {
          onErrorRef.current("Impossible d'accéder au microphone.");
        }
      }
    },
    [
      attachAndStartRecorder,
      resetToIdle,
      startTimerLoop,
      stopRecorderSafely,
      syncSpeechFallbackIndicator,
      updateVoiceState,
    ]
  );

  const finalizeSpeechStop = useCallback(
    (forcedByTimeout = false) => {
      clearSpeechTimers();
      const shouldDiscard = discardOnStopRef.current;
      const text = speechTranscriptRef.current.trim();
      const elapsedMs = Date.now() - startedAtRef.current;
      const source = activeSourceRef.current;
      const rec = speechRecRef.current;
      speechRecRef.current = null;
      speechStoppingRef.current = false;
      speechStartedRef.current = false;

      if (rec) {
        detachSpeechHandlers(rec);
        try {
          if (forcedByTimeout) {
            rec.abort();
          }
        } catch {
          // Ignorer
        }
        speechCooldownUntilRef.current = Date.now() + SPEECH_REOPEN_COOLDOWN_MS;
      }
      if (isIOSWebKit()) {
        resetIOSAudioSessionSync();
      }

      stopTimer();
      setElapsedSeconds(0);
      setRecordingSource(null);
      activeKeyHeldRef.current = false;

      if (shouldDiscard) {
        discardBackupMediaRecorder();
        resetToIdle();
        return;
      }

      // Texte non vide : on supprime immédiatement l'audio et on envoie le texte rapide
      if (text.length >= 2) {
        discardBackupMediaRecorder();
        speechTranscriptRef.current = '';
        setLiveTranscript(text);
        void sendDraftRequest({ transcriptText: text }, 'speech');
        return;
      }

      // Texte vide : si un enregistrement audio simultané est actif, on l'envoie immédiatement au serveur
      const backupRecorder = mediaRecorderRef.current;
      if (backupRecorder) {
        speechTranscriptRef.current = '';
        setLiveTranscript('');
        stopRecorderSafely(backupRecorder, false);
        return;
      }

      discardBackupMediaRecorder();
      resetToIdle();

      if (elapsedMs >= 700 && isIOSWebKit()) {
        preferAudioNextTapRef.current = true;
        syncSpeechFallbackIndicator();
        onInfoRef.current?.(
          'Dictée en direct muette — appuyez sur le micro pour enregistrer en audio.'
        );
        return;
      }

      onInfoRef.current?.(
        source === 'button'
          ? 'Aucune parole détectée — parlez juste après avoir appuyé sur le micro.'
          : 'Aucune parole détectée — maintenez M pendant que vous parlez.'
      );
    },
    [
      clearSpeechTimers,
      detachSpeechHandlers,
      discardBackupMediaRecorder,
      resetToIdle,
      sendDraftRequest,
      stopRecorderSafely,
      stopTimer,
      syncSpeechFallbackIndicator,
    ]
  );

  const stopRecordingAndSend = useCallback(() => {
    if (isStartingRef.current) {
      stopAfterStartRef.current = true;
      return;
    }

    const minMs =
      activeSourceRef.current === 'button' ? MIN_BUTTON_RECORDING_MS : MIN_KEY_RECORDING_MS;

    // Si SpeechRecognition est actif (mode direct ou mode simultané)
    if (speechRecRef.current) {
      if (speechStoppingRef.current) return;
      const durationMs = Date.now() - startedAtRef.current;
      if (durationMs < minMs && speechTranscriptRef.current.trim() === '') {
        discardOnStopRef.current = true;
        discardBackupMediaRecorder();
        teardownSpeech();
        resetToIdle();
        onInfoRef.current?.(
          activeSourceRef.current === 'key'
            ? 'Enregistrement trop court — maintenez M pendant que vous parlez, ou cliquez sur le micro.'
            : 'Enregistrement trop court — parlez puis appuyez sur Analyser.'
        );
        return;
      }

      speechStoppingRef.current = true;
      discardOnStopRef.current = false;
      activeKeyHeldRef.current = false;
      stopTimer();
      clearSpeechTimers();

      // Si le texte est déjà capté, on peut libérer immédiatement l'audio en parallèle
      if (speechTranscriptRef.current.trim().length >= 2) {
        discardBackupMediaRecorder();
      }

      try {
        speechRecRef.current.stop();
      } catch {
        finalizeSpeechStop(true);
        return;
      }

      // Attendre au maximum 450 ms (texte déjà reçu) ou 550 ms si le backup audio est déjà prêt
      const hasBackup = !!mediaRecorderRef.current;
      const flushWaitMs = speechTranscriptRef.current.trim() !== '' ? 450 : hasBackup ? 550 : 900;
      speechFlushTimerRef.current = window.setTimeout(() => {
        finalizeSpeechStop(true);
      }, flushWaitMs);
      return;
    }

    // Sinon : seul MediaRecorder est actif (fallback ou mode audio pur)
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      discardBackupMediaRecorder();
      resetToIdle();
      return;
    }

    const durationMs = Date.now() - startedAtRef.current;
    if (durationMs < minMs) {
      stopRecorderSafely(recorder, true);
      resetToIdle();
      onInfoRef.current?.(
        activeSourceRef.current === 'key'
          ? 'Enregistrement trop court — maintenez M pendant que vous parlez, ou cliquez sur le micro.'
          : 'Enregistrement trop court — parlez puis appuyez sur Analyser.'
      );
      return;
    }

    stopRecorderSafely(recorder, false);
  }, [
    clearSpeechTimers,
    discardBackupMediaRecorder,
    finalizeSpeechStop,
    resetToIdle,
    stopRecorderSafely,
    stopTimer,
    teardownSpeech,
  ]);

  const cancelAll = useCallback(() => {
    if (voiceStateRef.current === 'analyzing' && analyzeAbortRef.current) {
      analyzeAbortRef.current.abort();
      analyzeAbortRef.current = null;
      resetToIdle();
      onInfoRef.current?.('Analyse vocale annulée.');
      return;
    }

    if (isStartingRef.current) {
      cancelPendingRef.current = true;
      backupCancelPendingRef.current = true;
      return;
    }

    if (speechRecRef.current || mediaRecorderRef.current) {
      discardOnStopRef.current = true;
      discardBackupMediaRecorder();
      teardownSpeech();
      resetToIdle();
      return;
    }

    resetToIdle();
  }, [discardBackupMediaRecorder, resetToIdle, teardownSpeech]);

  const startRecording = useCallback(
    async (source: 'key' | 'button') => {
      if (!enabled || isStartingRef.current || voiceStateRef.current !== 'idle') {
        return;
      }
      if (!aiAvailable) {
        onErrorRef.current(
          "L'assistant vocal IA nécessite une clé API Gemini configurée sur le serveur."
        );
        return;
      }

      const preferAudioThisTap = preferAudioNextTapRef.current;
      preferAudioNextTapRef.current = false;

      const iosDevice = isIOSWebKit();
      const desktopSafari = isDesktopSafari();
      const firefoxDesktop = isFirefoxDesktop();
      const dualCapture = supportsSimultaneousCapture();
      // Sur iOS WebKit, la 2e session webkitSpeechRecognition reste bloquée par WebKit (#317741) jusqu'au rechargement
      const iosSecondSessionBlocked = iosDevice && iosSpeechConsumedRef.current;

      if (firefoxDesktop) {
        void refreshFirefoxSpeechAvailability();
      }
      syncSpeechFallbackIndicator();

      const rawSpeechCtor = getSpeechRecognitionCtor();
      if (
        firefoxDesktop &&
        rawSpeechCtor &&
        typeof rawSpeechCtor.install === 'function' &&
        firefoxModelStatusRef.current === 'downloadable' &&
        !firefoxInstallAttemptedRef.current
      ) {
        firefoxInstallAttemptedRef.current = true;
        void rawSpeechCtor
          .install({
            langs: [firefoxLangRef.current],
            processLocally: true,
          })
          .then((installed) => {
            if (installed) {
              firefoxModelStatusRef.current = 'available';
              speechUnsupportedRef.current = false;
            }
            void refreshFirefoxSpeechAvailability();
          })
          .catch(() => {
            // Repli audio simultané actif si l'installation locale échoue ou est refusée
          });
      }

      const SpeechCtor =
        !speechUnsupportedRef.current &&
        !preferAudioThisTap &&
        !iosSecondSessionBlocked
          ? rawSpeechCtor
          : null;
      const inSpeechCooldown = Date.now() < speechCooldownUntilRef.current;

      if (SpeechCtor && !inSpeechCooldown) {
        try {
          const rec = new SpeechCtor();
          rec.lang = firefoxDesktop ? firefoxLangRef.current : 'fr-FR';
          // Safari (iOS et macOS) gère mal continuous=true lors des réexécutions ; false évite les blocages de 2e session
          rec.continuous = !(iosDevice || desktopSafari);
          rec.interimResults = true;
          rec.maxAlternatives = 1;
          if (
            firefoxDesktop &&
            'processLocally' in rec &&
            firefoxModelStatusRef.current === 'available'
          ) {
            rec.processLocally = true;
          }

          speechRecRef.current = rec;
          speechTranscriptRef.current = '';
          speechStoppingRef.current = false;
          speechStartedRef.current = false;
          activeSourceRef.current = source;
          discardOnStopRef.current = false;
          activeKeyHeldRef.current = source === 'key';
          startedAtRef.current = Date.now();
          setElapsedSeconds(0);
          setLiveTranscript('');
          setCaptureMode('speech');
          setRecordingSource(source);
          updateVoiceState('recording');

          const clearWatchdog = () => {
            if (speechStartWatchdogRef.current !== null) {
              window.clearTimeout(speechStartWatchdogRef.current);
              speechStartWatchdogRef.current = null;
            }
          };

          const handleMidSessionSpeechFailure = (permanentUnsupported: boolean) => {
            if (permanentUnsupported) {
              speechUnsupportedRef.current = true;
              syncSpeechFallbackIndicator();
            }
            teardownSpeech();

            // En mode simultané (Desktop Chrome/Firefox), MediaRecorder tourne déjà en arrière-plan sans coupure !
            if (mediaRecorderRef.current || backupStartingRef.current) {
              setCaptureMode('audio');
              return;
            }

            stopTimer();
            void startMediaRecorder(activeSourceRef.current, true);
          };

          const markAudioActive = () => {
            if (speechRecRef.current !== rec) return;
            speechStartedRef.current = true;
            clearWatchdog();
          };

          rec.onstart = () => {
            if (speechRecRef.current !== rec) return;
            speechStartedRef.current = true;
            clearWatchdog();
          };

          rec.onaudiostart = markAudioActive;
          rec.onsoundstart = markAudioActive;
          rec.onspeechstart = markAudioActive;

          rec.onresult = (event: SpeechRecognitionEventLike) => {
            if (speechRecRef.current !== rec) return;
            markAudioActive();
            const parts: string[] = [];
            for (let i = 0; i < event.results.length; i++) {
              const item = event.results[i];
              const chunk = item?.[0]?.transcript?.trim();
              if (chunk) {
                parts.push(chunk);
              }
            }
            const combined = parts.join(' ').trim();
            speechTranscriptRef.current = combined;
            setLiveTranscript(combined);
          };

          rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
            if (speechRecRef.current !== rec) return;
            const errType = event?.error || '';

            if (errType === 'aborted' && discardOnStopRef.current) {
              return;
            }
            if (errType === 'not-allowed' || errType === 'permission-denied') {
              if (mediaRecorderRef.current || backupStartingRef.current) {
                handleMidSessionSpeechFailure(true);
                return;
              }
              discardBackupMediaRecorder();
              teardownSpeech();
              resetToIdle();
              onErrorRef.current(
                'Accès au microphone refusé. Autorisez le micro dans votre navigateur.'
              );
              return;
            }
            if (
              errType === 'network' ||
              errType === 'service-not-allowed' ||
              errType === 'language-not-supported' ||
              errType === 'audio-capture' ||
              errType === 'aborted' ||
              errType === 'no-speech'
            ) {
              const hasNoText = speechTranscriptRef.current.trim() === '';
              if (
                hasNoText &&
                voiceStateRef.current === 'recording' &&
                !speechStoppingRef.current
              ) {
                const isPermanent =
                  errType === 'service-not-allowed' ||
                  (errType === 'language-not-supported' && !firefoxDesktop);
                handleMidSessionSpeechFailure(isPermanent);
              }
            }
          };

          rec.onend = () => {
            if (speechRecRef.current !== rec) return;
            speechCooldownUntilRef.current = Date.now() + SPEECH_REOPEN_COOLDOWN_MS;

            if (speechStoppingRef.current) {
              finalizeSpeechStop(false);
              return;
            }

            if (voiceStateRef.current === 'recording') {
              if (speechTranscriptRef.current.trim() !== '') {
                speechStoppingRef.current = true;
                finalizeSpeechStop(false);
              } else {
                handleMidSessionSpeechFailure(false);
              }
            }
          };

          // 1) Démarrer SpeechRecognition de façon synchrone dans le geste utilisateur
          rec.start();
          if (iosDevice) {
            iosSpeechConsumedRef.current = true;
            iosNeedsPostSpeechResetRef.current = true;
            syncSpeechFallbackIndicator();
          }
          startTimerLoop(() => stopRecordingAndSend());

          // 2) Sur Desktop (Chrome/Edge/Firefox), démarrer MediaRecorder simultanément dès ce même geste
          if (dualCapture) {
            void startDualBackupRecorder();
          } else {
            // Sans enregistrement simultané (Safari / Android), basculer tôt vers MediaRecorder si SpeechRecognition ne démarre pas
            speechStartWatchdogRef.current = window.setTimeout(() => {
              speechStartWatchdogRef.current = null;
              if (
                speechRecRef.current === rec &&
                voiceStateRef.current === 'recording' &&
                !speechStoppingRef.current &&
                !speechStartedRef.current &&
                speechTranscriptRef.current.trim() === ''
              ) {
                handleMidSessionSpeechFailure(false);
              }
            }, SPEECH_STARTUP_WATCHDOG_MS);
          }
          return;
        } catch {
          syncSpeechFallbackIndicator();
          discardBackupMediaRecorder();
          teardownSpeech();
        }
      }

      await startMediaRecorder(source, false);
    },
    [
      aiAvailable,
      discardBackupMediaRecorder,
      enabled,
      finalizeSpeechStop,
      refreshFirefoxSpeechAvailability,
      resetToIdle,
      startDualBackupRecorder,
      startMediaRecorder,
      startTimerLoop,
      stopRecordingAndSend,
      stopTimer,
      syncSpeechFallbackIndicator,
      teardownSpeech,
      updateVoiceState,
    ]
  );

  // Raccourci clavier Push-to-Talk : keydown 'M' démarre, keyup 'M' arrête et envoie
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) {
        return;
      }

      if (e.key === 'Escape' && voiceStateRef.current === 'recording') {
        e.preventDefault();
        cancelAll();
        return;
      }

      if (e.key.toLowerCase() !== 'm') return;

      const targetEl = e.target as HTMLElement | null;
      if (targetEl && targetEl.closest('input, textarea, select, [contenteditable="true"]')) {
        return;
      }
      if (hasOpenModal || document.querySelector('[role="dialog"], [role="alertdialog"]')) {
        return;
      }
      if (voiceStateRef.current !== 'idle' || isStartingRef.current) {
        return;
      }

      e.preventDefault();
      void startRecording('key');
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'm') return;
      if (activeKeyHeldRef.current) {
        e.preventDefault();
        stopRecordingAndSend();
      }
    };

    const handleWindowBlur = () => {
      if (activeKeyHeldRef.current) {
        stopRecordingAndSend();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [cancelAll, enabled, hasOpenModal, startRecording, stopRecordingAndSend]);

  useEffect(() => {
    if (!enabled && voiceStateRef.current !== 'idle') {
      cancelAll();
    }
  }, [cancelAll, enabled]);

  useEffect(() => {
    return () => {
      analyzeAbortRef.current?.abort();
      clearSpeechTimers();
      clearRecorderStopFallback();
      discardBackupMediaRecorder();
      teardownSpeech();
      stopTimer();
      releaseStream();
    };
  }, [
    clearRecorderStopFallback,
    clearSpeechTimers,
    discardBackupMediaRecorder,
    releaseStream,
    stopTimer,
    teardownSpeech,
  ]);

  return {
    voiceState,
    elapsedSeconds,
    recordingSource,
    liveTranscript,
    captureMode,
    speechBlocked,
    startRecording,
    stopRecordingAndSend,
    cancelAll,
  };
}
