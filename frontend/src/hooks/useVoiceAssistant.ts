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

type SpeechRecognitionConstructor = (new () => SpeechRecognitionInstance) & {
  available?: (options: {
    langs: string[];
    processLocally?: boolean;
  }) => Promise<string | boolean>;
};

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

function isFirefoxDesktop(): boolean {
  if (typeof navigator === 'undefined' || isIOSWebKit()) return false;
  return /Firefox\//i.test(navigator.userAgent || '');
}

function getSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = isIOSWebKit()
    ? ['audio/webm;codecs=opus', 'audio/mp4', 'audio/aac', 'audio/webm']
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
 * Assistant vocal hybride haute vitesse :
 * 1) Utilise Web Speech API en temps réel en priorité (retour visuel instantané + envoi texte ~1 s).
 * 2) Protège contre les blocages Safari iOS (continuous=false sur iOS, aucun setTimeout bloquant
 *    avant getUserMedia/start, conteneur MP4 intact sans timeslice) et bascule sur MediaRecorder 24 kbps.
 * Raccourci Push-to-Talk : keydown 'M' démarre, keyup 'M' arrête et envoie.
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
  const chunksRef = useRef<Blob[]>([]);
  const recorderStopFallbackRef = useRef<number | null>(null);

  const speechRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechTranscriptRef = useRef('');
  const speechUnsupportedRef = useRef(false);
  const preferAudioNextTapRef = useRef(false);
  const iosSpeechUsedRef = useRef(false);
  const iosSpeechRetryFailedRef = useRef(false);
  const speechRetryTimerRef = useRef<number | null>(null);
  const firefoxModelReadyRef = useRef<boolean | null>(null);
  const speechStoppingRef = useRef(false);
  const speechStartedRef = useRef(false);
  const speechAudioSignalRef = useRef(false);
  const speechLastErrorRef = useRef('');
  const speechFlushTimerRef = useRef<number | null>(null);
  const speechStartWatchdogRef = useRef<number | null>(null);
  const speechCooldownUntilRef = useRef<number>(0);
  const speechShouldFallbackToAudioRef = useRef(false);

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
        (isIOSWebKit() && iosSpeechRetryFailedRef.current) ||
        (isFirefoxDesktop() && firefoxModelReadyRef.current === false)
    );
  }, []);

  const refreshFirefoxSpeechAvailability = useCallback(async () => {
    if (!isFirefoxDesktop()) return;
    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor || typeof SpeechCtor.available !== 'function') {
      firefoxModelReadyRef.current = null;
      return;
    }
    const prevReady = firefoxModelReadyRef.current;
    try {
      const status = await SpeechCtor.available({
        langs: ['fr-FR'],
        processLocally: true,
      });
      const isReady = status === 'available' || status === true;
      firefoxModelReadyRef.current = isReady;
      // Si le modèle local vient de finir son téléchargement, réautoriser SpeechRecognition
      if (isReady && prevReady === false) {
        speechUnsupportedRef.current = false;
      }
    } catch {
      firefoxModelReadyRef.current = false;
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
    if (speechRetryTimerRef.current !== null) {
      window.clearTimeout(speechRetryTimerRef.current);
      speechRetryTimerRef.current = null;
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
    speechShouldFallbackToAudioRef.current = false;
    speechStartedRef.current = false;
    speechAudioSignalRef.current = false;
    speechLastErrorRef.current = '';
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
    releaseStream();
    teardownSpeech();
    mediaRecorderRef.current = null;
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
        onInfoRef.current?.('Enregistrement trop court — parlez un peu plus longtemps.');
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
      discardOnStopRef.current = shouldDiscard;
      stopTimer();
      activeKeyHeldRef.current = false;
      if (!shouldDiscard) {
        setElapsedSeconds(0);
        setRecordingSource(null);
      }

      if (recorder.state === 'inactive') {
        releaseStream();
        if (shouldDiscard) {
          resetToIdle();
        }
        return;
      }

      clearRecorderStopFallback();
      recorderStopFallbackRef.current = window.setTimeout(() => {
        recorderStopFallbackRef.current = null;
        if (mediaRecorderRef.current === recorder) {
          mediaRecorderRef.current = null;
          chunksRef.current = [];
          releaseStream();
          resetToIdle();
        }
      }, RECORDER_STOP_FAILSAFE_MS);

      try {
        recorder.stop();
      } catch {
        releaseStream();
        resetToIdle();
      }
    },
    [clearRecorderStopFallback, releaseStream, resetToIdle, stopTimer]
  );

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

      try {
        // Appelé de façon synchrone avant tout await pour préserver le geste utilisateur Safari
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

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

        const preferredMime = getSupportedAudioMimeType();
        const recorder = createAudioRecorder(stream, preferredMime);

        mediaStreamRef.current = stream;
        mediaRecorderRef.current = recorder;
        chunksRef.current = [];
        startedAtRef.current = Date.now();
        setElapsedSeconds(0);
        setLiveTranscript('');
        setCaptureMode('audio');
        setRecordingSource(source);
        updateVoiceState('recording');

        recorder.ondataavailable = (event: BlobEvent) => {
          if (event.data && event.data.size > 0) {
            chunksRef.current.push(event.data);
          }
        };

        recorder.onerror = () => {
          resetToIdle();
          onErrorRef.current("Erreur pendant l'enregistrement audio.");
        };

        recorder.onstop = () => {
          clearRecorderStopFallback();
          const shouldDiscard = discardOnStopRef.current;
          const fallbackDefaultMime = isIOSWebKit() ? 'audio/mp4' : 'audio/webm';
          const actualMime = recorder.mimeType || preferredMime || fallbackDefaultMime;
          const collected = chunksRef.current;
          chunksRef.current = [];
          mediaRecorderRef.current = null;
          releaseStream();
          stopTimer();

          if (shouldDiscard) {
            resetToIdle();
            return;
          }

          const audioBlob = new Blob(collected, { type: actualMime });
          void submitAudioBlob(audioBlob, actualMime);
        };

        // Firefox nécessite un timeslice (250 ms) pour ne pas émettre de Blob vide à stop(), tandis que MP4/AAC Safari doit rester d'un seul tenant
        const actualContainer = (recorder.mimeType || preferredMime || '').toLowerCase();
        const useTimeslice =
          !isIOSWebKit() &&
          !actualContainer.includes('mp4') &&
          !actualContainer.includes('aac');
        if (useTimeslice) {
          recorder.start(250);
        } else {
          recorder.start();
        }
        startTimerLoop(() => {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            stopRecorderSafely(mediaRecorderRef.current, false);
          }
        });
      } catch (err: any) {
        resetToIdle();
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          if (fromSpeechFallback) {
            // Un fallback asynchrone hors geste utilisateur perd l'activation : armer le mode audio au prochain appui (ou session Firefox)
            if (isFirefoxDesktop()) {
              speechUnsupportedRef.current = true;
            } else {
              preferAudioNextTapRef.current = true;
            }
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
      clearRecorderStopFallback,
      releaseStream,
      resetToIdle,
      startTimerLoop,
      stopRecorderSafely,
      stopTimer,
      submitAudioBlob,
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
      const hadAudioSignal = speechAudioSignalRef.current;
      const lastError = speechLastErrorRef.current;
      const source = activeSourceRef.current;
      const rec = speechRecRef.current;
      speechRecRef.current = null;
      speechStoppingRef.current = false;
      speechShouldFallbackToAudioRef.current = false;
      speechStartedRef.current = false;
      speechAudioSignalRef.current = false;
      speechLastErrorRef.current = '';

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

      stopTimer();
      setElapsedSeconds(0);
      setRecordingSource(null);
      activeKeyHeldRef.current = false;

      if (shouldDiscard) {
        resetToIdle();
        return;
      }

      if (text.length < 2) {
        resetToIdle();
        if (isFirefoxDesktop() && elapsedMs >= 700) {
          speechUnsupportedRef.current = true;
          syncSpeechFallbackIndicator();
          onInfoRef.current?.(
            'Reconnaissance locale Firefox inactive — mode audio activé pour les prochains enregistrements.'
          );
          return;
        }

        const shouldSwitchToAudio =
          elapsedMs >= 700 && (isIOSWebKit() || !hadAudioSignal || lastError !== '');

        if (shouldSwitchToAudio) {
          if (isIOSWebKit() && iosSpeechUsedRef.current) {
            iosSpeechRetryFailedRef.current = true;
          }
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
        return;
      }

      speechTranscriptRef.current = '';
      setLiveTranscript(text);
      void sendDraftRequest({ transcriptText: text }, 'speech');
    },
    [
      clearSpeechTimers,
      detachSpeechHandlers,
      resetToIdle,
      sendDraftRequest,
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

    // Mode transcription temps réel (Web Speech API)
    if (speechRecRef.current || speechRetryTimerRef.current !== null) {
      if (speechStoppingRef.current) return;
      const durationMs = Date.now() - startedAtRef.current;
      if (speechRetryTimerRef.current !== null && !speechRecRef.current) {
        teardownSpeech();
        resetToIdle();
        onInfoRef.current?.(
          'Dictée en direct indisponible — mode audio prêt, appuyez de nouveau.'
        );
        return;
      }
      if (durationMs < minMs && speechTranscriptRef.current.trim() === '') {
        discardOnStopRef.current = true;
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

      const activeRec = speechRecRef.current;
      if (!activeRec) {
        finalizeSpeechStop(true);
        return;
      }
      try {
        activeRec.stop();
      } catch {
        finalizeSpeechStop(true);
        return;
      }

      const flushWaitMs = speechTranscriptRef.current.trim() === '' ? 900 : 450;
      speechFlushTimerRef.current = window.setTimeout(() => {
        finalizeSpeechStop(true);
      }, flushWaitMs);
      return;
    }

    // Mode MediaRecorder audio
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      resetToIdle();
      return;
    }

    const durationMs = Date.now() - startedAtRef.current;
    if (durationMs < minMs) {
      stopRecorderSafely(recorder, true);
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
      return;
    }

    if (speechRecRef.current) {
      discardOnStopRef.current = true;
      teardownSpeech();
      resetToIdle();
      return;
    }

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      stopRecorderSafely(recorder, true);
      return;
    }

    resetToIdle();
  }, [resetToIdle, stopRecorderSafely, teardownSpeech]);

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
      const firefoxDesktop = isFirefoxDesktop();
      // Sur iOS WebKit, la 2e session tente d'abord SpeechRecognition avec préchauffage getUserMedia ; si cela échoue, bascule audio
      const iosRetryBlocked = iosDevice && iosSpeechRetryFailedRef.current;
      // Sur Firefox Desktop, n'utiliser SpeechRecognition que si le modèle local fr-FR est réellement prêt
      const firefoxModelBlocked = firefoxDesktop && firefoxModelReadyRef.current === false;

      if (firefoxDesktop) {
        void refreshFirefoxSpeechAvailability();
      }
      syncSpeechFallbackIndicator();

      const SpeechCtor =
        !speechUnsupportedRef.current &&
        !preferAudioThisTap &&
        !iosRetryBlocked &&
        !firefoxModelBlocked
          ? getSpeechRecognitionCtor()
          : null;
      const inSpeechCooldown = Date.now() < speechCooldownUntilRef.current;

      if (SpeechCtor && !inSpeechCooldown) {
        const launchSpeechAttempt = (retryAttempt: number): boolean => {
          try {
            const rec = new SpeechCtor();
            rec.lang = 'fr-FR';
            rec.continuous = !iosDevice;
            rec.interimResults = true;
            rec.maxAlternatives = 1;
            if (firefoxDesktop && 'processLocally' in rec) {
              rec.processLocally = true;
            }

            speechRecRef.current = rec;
            speechTranscriptRef.current = '';
            speechStoppingRef.current = false;
            speechShouldFallbackToAudioRef.current = false;
            speechStartedRef.current = false;
            speechAudioSignalRef.current = false;
            speechLastErrorRef.current = '';
            activeSourceRef.current = source;
            discardOnStopRef.current = false;
            activeKeyHeldRef.current = source === 'key';
            if (retryAttempt === 0) {
              startedAtRef.current = Date.now();
              setElapsedSeconds(0);
              setLiveTranscript('');
              setCaptureMode('speech');
              setRecordingSource(source);
              updateVoiceState('recording');
            }

            const clearWatchdog = () => {
              if (speechStartWatchdogRef.current !== null) {
                window.clearTimeout(speechStartWatchdogRef.current);
                speechStartWatchdogRef.current = null;
              }
            };

            const switchToAudioFallback = (permanentUnsupported: boolean) => {
              if (permanentUnsupported) {
                speechUnsupportedRef.current = true;
              }
              if (iosDevice && (retryAttempt > 0 || iosSpeechUsedRef.current)) {
                iosSpeechRetryFailedRef.current = true;
              }
              syncSpeechFallbackIndicator();
              speechShouldFallbackToAudioRef.current = true;
              teardownSpeech();
              stopTimer();
              void startMediaRecorder(activeSourceRef.current, true);
            };

            const scheduleSingleIOSRetryOrFallback = () => {
              const canRetryOnIOS =
                iosDevice &&
                retryAttempt === 0 &&
                !speechStoppingRef.current &&
                voiceStateRef.current === 'recording' &&
                Date.now() - startedAtRef.current < 1_500;

              if (!canRetryOnIOS) {
                switchToAudioFallback(firefoxDesktop);
                return;
              }

              teardownSpeech();
              speechRetryTimerRef.current = window.setTimeout(() => {
                speechRetryTimerRef.current = null;
                if (voiceStateRef.current === 'recording' && !speechStoppingRef.current) {
                  const ok = launchSpeechAttempt(1);
                  if (!ok) {
                    iosSpeechRetryFailedRef.current = true;
                    syncSpeechFallbackIndicator();
                    stopTimer();
                    void startMediaRecorder(activeSourceRef.current, true);
                  }
                }
              }, 350);
            };

            const markAudioActive = () => {
              if (speechRecRef.current !== rec) return;
              speechStartedRef.current = true;
              speechAudioSignalRef.current = true;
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
              speechLastErrorRef.current = errType;

              if (errType === 'aborted' && discardOnStopRef.current) {
                return;
              }
              if (errType === 'not-allowed' || errType === 'permission-denied') {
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
                  if (
                    firefoxDesktop ||
                    errType === 'service-not-allowed' ||
                    errType === 'language-not-supported'
                  ) {
                    switchToAudioFallback(true);
                  } else {
                    scheduleSingleIOSRetryOrFallback();
                  }
                }
              }
            };

            rec.onend = () => {
              if (speechRecRef.current !== rec) return;
              speechCooldownUntilRef.current = Date.now() + SPEECH_REOPEN_COOLDOWN_MS;

              if (speechShouldFallbackToAudioRef.current) {
                return;
              }
              if (speechStoppingRef.current) {
                finalizeSpeechStop(false);
                return;
              }

              if (voiceStateRef.current === 'recording') {
                if (speechTranscriptRef.current.trim() !== '') {
                  speechStoppingRef.current = true;
                  finalizeSpeechStop(false);
                } else {
                  scheduleSingleIOSRetryOrFallback();
                }
              }
            };

            // Lancement strictement synchrone dans le geste utilisateur (aucun await préalable)
            rec.start();
            if (iosDevice) {
              iosSpeechUsedRef.current = true;
            }
            if (retryAttempt === 0) {
              startTimerLoop(() => stopRecordingAndSend());
            }

            speechStartWatchdogRef.current = window.setTimeout(() => {
              speechStartWatchdogRef.current = null;
              if (
                speechRecRef.current === rec &&
                voiceStateRef.current === 'recording' &&
                !speechStoppingRef.current &&
                !speechStartedRef.current &&
                speechTranscriptRef.current.trim() === ''
              ) {
                switchToAudioFallback(firefoxDesktop);
              }
            }, SPEECH_STARTUP_WATCHDOG_MS);
            return true;
          } catch {
            if (firefoxDesktop) {
              speechUnsupportedRef.current = true;
            }
            if (iosDevice && (retryAttempt > 0 || iosSpeechUsedRef.current)) {
              iosSpeechRetryFailedRef.current = true;
            }
            syncSpeechFallbackIndicator();
            teardownSpeech();
            return false;
          }
        };

        if (launchSpeechAttempt(0)) {
          return;
        }
      }

      await startMediaRecorder(source, false);
    },
    [
      aiAvailable,
      enabled,
      finalizeSpeechStop,
      refreshFirefoxSpeechAvailability,
      resetToIdle,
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
      teardownSpeech();
      stopTimer();
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        discardOnStopRef.current = true;
        try {
          recorder.stop();
        } catch {
          // Ignorer
        }
      }
      releaseStream();
    };
  }, [clearRecorderStopFallback, clearSpeechTimers, releaseStream, stopTimer, teardownSpeech]);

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
