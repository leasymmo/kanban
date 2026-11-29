import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isAbortError } from '../api/client';
import { VoiceDraftResponse } from '../types';

export type VoiceAssistantState = 'idle' | 'recording' | 'analyzing';

const MAX_RECORDING_SECONDS = 120;
const MIN_RECORDING_MS = 300;
const AUDIO_BITRATE_BPS = 24_000;
const SPEECH_REOPEN_COOLDOWN_MS = 180;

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
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function getSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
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
      // Essayer l'option suivante si le navigateur ne supporte pas audioBitsPerSecond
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
 * 2) Termine proprement chaque session SpeechRecognition et bascule sur MediaRecorder 24 kbps
 *    si Web Speech est absent, bloqué ou échoue lors d'une dictée suivante.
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

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const speechRecRef = useRef<SpeechRecognitionInstance | null>(null);
  const speechTranscriptRef = useRef('');
  const speechBlockedRef = useRef(false);
  const speechStoppingRef = useRef(false);
  const speechFlushTimerRef = useRef<number | null>(null);
  const speechCooldownUntilRef = useRef<number>(0);
  const speechShouldFallbackToAudioRef = useRef(false);
  const speechSourceRef = useRef<'key' | 'button'>('key');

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

  const stopTimer = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  }, []);

  const clearSpeechFlushTimer = useCallback(() => {
    if (speechFlushTimerRef.current !== null) {
      window.clearTimeout(speechFlushTimerRef.current);
      speechFlushTimerRef.current = null;
    }
  }, []);

  const releaseStream = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
  }, []);

  const teardownSpeech = useCallback(() => {
    clearSpeechFlushTimer();
    const rec = speechRecRef.current;
    speechRecRef.current = null;
    speechStoppingRef.current = false;
    speechShouldFallbackToAudioRef.current = false;
    if (rec) {
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // Ignorer si déjà arrêté
      }
      speechCooldownUntilRef.current = Date.now() + SPEECH_REOPEN_COOLDOWN_MS;
    }
  }, [clearSpeechFlushTimer]);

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
    updateVoiceState('idle');
  }, [releaseStream, stopTimer, teardownSpeech, updateVoiceState]);

  const sendDraftRequest = useCallback(
    async (
      payload:
        | { transcriptText: string }
        | { audioBlob: Blob; mimeType: string }
    ) => {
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
          updateVoiceState('idle');
        }
      }
    },
    [updateVoiceState]
  );

  const submitAudioBlob = useCallback(
    async (audioBlob: Blob, mimeType: string) => {
      if (audioBlob.size < 256) {
        onInfoRef.current?.('Enregistrement trop court. Maintenez M ou parlez un peu plus longtemps.');
        setLiveTranscript('');
        updateVoiceState('idle');
        setRecordingSource(null);
        return;
      }
      await sendDraftRequest({ audioBlob, mimeType });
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

  const startMediaRecorder = useCallback(
    async (source: 'key' | 'button') => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function' ||
        typeof MediaRecorder === 'undefined'
      ) {
        onErrorRef.current(
          "L'enregistrement micro n'est pas disponible sur ce navigateur (HTTPS requis)."
        );
        return;
      }

      isStartingRef.current = true;
      cancelPendingRef.current = false;
      stopAfterStartRef.current = false;
      activeKeyHeldRef.current = source === 'key';
      discardOnStopRef.current = false;

      try {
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
          onInfoRef.current?.('Maintenez la touche M pendant que vous parlez, puis relâchez pour envoyer.');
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
          const shouldDiscard = discardOnStopRef.current;
          const actualMime = recorder.mimeType || preferredMime || 'audio/webm';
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

        recorder.start(200);
        startTimerLoop(() => {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            discardOnStopRef.current = false;
            mediaRecorderRef.current.stop();
            releaseStream();
          }
        });
      } catch (err: any) {
        resetToIdle();
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          onErrorRef.current('Accès au microphone refusé. Autorisez le micro dans votre navigateur.');
        } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
          onErrorRef.current('Aucun microphone détecté sur cet appareil.');
        } else {
          onErrorRef.current("Impossible d'accéder au microphone.");
        }
      }
    },
    [releaseStream, resetToIdle, startTimerLoop, stopTimer, submitAudioBlob, updateVoiceState]
  );

  const finalizeSpeechStop = useCallback(
    (forcedByTimeout = false) => {
      clearSpeechFlushTimer();
      const shouldDiscard = discardOnStopRef.current;
      const text = speechTranscriptRef.current.trim();
      const rec = speechRecRef.current;
      speechRecRef.current = null;
      speechStoppingRef.current = false;
      speechShouldFallbackToAudioRef.current = false;

      if (rec) {
        rec.onstart = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        // Important : si onend n'a pas encore eu lieu, forcer abort() pour libérer le moteur vocal avant la prochaine dictée
        if (forcedByTimeout) {
          try {
            rec.abort();
          } catch {
            // Ignorer
          }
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
        onInfoRef.current?.('Aucune parole détectée — maintenez M pendant que vous parlez.');
        return;
      }

      speechTranscriptRef.current = '';
      setLiveTranscript(text);
      void sendDraftRequest({ transcriptText: text });
    },
    [clearSpeechFlushTimer, resetToIdle, sendDraftRequest, stopTimer]
  );

  const stopRecordingAndSend = useCallback(() => {
    if (isStartingRef.current) {
      stopAfterStartRef.current = true;
      return;
    }

    // Mode transcription temps réel (Web Speech API)
    if (speechRecRef.current) {
      if (speechStoppingRef.current) return;
      const durationMs = Date.now() - startedAtRef.current;
      if (durationMs < MIN_RECORDING_MS) {
        discardOnStopRef.current = true;
        teardownSpeech();
        resetToIdle();
        onInfoRef.current?.('Enregistrement trop court — maintenez M pendant que vous parlez, ou cliquez sur le micro.');
        return;
      }

      speechStoppingRef.current = true;
      discardOnStopRef.current = false;
      activeKeyHeldRef.current = false;
      stopTimer();

      try {
        speechRecRef.current.stop();
      } catch {
        finalizeSpeechStop(true);
        return;
      }

      // Laisser jusqu'à 900 ms si aucun mot n'est encore remonté, sinon 450 ms pour finir le dernier mot
      const flushWaitMs = speechTranscriptRef.current.trim() === '' ? 900 : 450;
      clearSpeechFlushTimer();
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
    if (durationMs < MIN_RECORDING_MS) {
      discardOnStopRef.current = true;
      stopTimer();
      recorder.stop();
      releaseStream();
      onInfoRef.current?.('Enregistrement trop court — maintenez M pendant que vous parlez, ou cliquez sur le micro.');
      return;
    }

    discardOnStopRef.current = false;
    stopTimer();
    setElapsedSeconds(0);
    setRecordingSource(null);
    activeKeyHeldRef.current = false;
    recorder.stop();
    releaseStream();
  }, [clearSpeechFlushTimer, finalizeSpeechStop, releaseStream, resetToIdle, stopTimer, teardownSpeech]);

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
      discardOnStopRef.current = true;
      stopTimer();
      recorder.stop();
      releaseStream();
      return;
    }

    resetToIdle();
  }, [releaseStream, resetToIdle, stopTimer, teardownSpeech]);

  const startRecording = useCallback(
    async (source: 'key' | 'button') => {
      if (!enabled || isStartingRef.current || voiceStateRef.current !== 'idle') {
        return;
      }
      if (!aiAvailable) {
        onErrorRef.current("L'assistant vocal IA nécessite une clé API Gemini configurée sur le serveur.");
        return;
      }

      const SpeechCtor = !speechBlockedRef.current ? getSpeechRecognitionCtor() : null;
      if (SpeechCtor) {
        // Attendre la fin du court délai de libération du moteur vocal après la dictée précédente
        const remainingCooldown = speechCooldownUntilRef.current - Date.now();
        if (remainingCooldown > 0) {
          isStartingRef.current = true;
          cancelPendingRef.current = false;
          stopAfterStartRef.current = false;
          activeKeyHeldRef.current = source === 'key';
          await new Promise((resolve) => window.setTimeout(resolve, remainingCooldown));
          isStartingRef.current = false;
          if (cancelPendingRef.current) {
            resetToIdle();
            return;
          }
          if (stopAfterStartRef.current) {
            resetToIdle();
            onInfoRef.current?.('Maintenez la touche M pendant que vous parlez, puis relâchez pour envoyer.');
            return;
          }
        }

        try {
          const rec = new SpeechCtor();
          rec.lang = 'fr-FR';
          rec.continuous = true;
          rec.interimResults = true;
          rec.maxAlternatives = 1;

          speechRecRef.current = rec;
          speechTranscriptRef.current = '';
          speechStoppingRef.current = false;
          speechShouldFallbackToAudioRef.current = false;
          speechSourceRef.current = source;
          discardOnStopRef.current = false;
          activeKeyHeldRef.current = source === 'key';
          startedAtRef.current = Date.now();
          setElapsedSeconds(0);
          setLiveTranscript('');
          setRecordingSource(source);
          updateVoiceState('recording');

          rec.onstart = () => {
            if (speechRecRef.current !== rec) return;
            startedAtRef.current = Date.now();
          };

          rec.onresult = (event: SpeechRecognitionEventLike) => {
            if (speechRecRef.current !== rec) return;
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
              teardownSpeech();
              resetToIdle();
              onErrorRef.current('Accès au microphone refusé. Autorisez le micro dans votre navigateur.');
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
              const stillListening =
                voiceStateRef.current === 'recording' && !speechStoppingRef.current;
              const hasNoText = speechTranscriptRef.current.trim() === '';
              if (stillListening && hasNoText) {
                // Basculer en mode MediaRecorder 24 kbps si Web Speech échoue (sans bloquer définitivement sauf erreur service/réseau)
                if (
                  errType === 'network' ||
                  errType === 'service-not-allowed' ||
                  errType === 'language-not-supported'
                ) {
                  speechBlockedRef.current = true;
                }
                speechShouldFallbackToAudioRef.current = true;
                teardownSpeech();
                stopTimer();
                void startMediaRecorder(speechSourceRef.current);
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

            // Si le navigateur ferme SpeechRecognition prématurément pendant qu'on écoute encore :
            if (voiceStateRef.current === 'recording') {
              if (speechTranscriptRef.current.trim() !== '') {
                speechStoppingRef.current = true;
                finalizeSpeechStop(false);
              } else {
                // Basculer sur MediaRecorder plutôt que d'abandonner silencieusement la dictée
                teardownSpeech();
                stopTimer();
                void startMediaRecorder(speechSourceRef.current);
              }
            }
          };

          rec.start();
          startTimerLoop(() => stopRecordingAndSend());
          return;
        } catch {
          speechBlockedRef.current = true;
          teardownSpeech();
        }
      }

      await startMediaRecorder(source);
    },
    [
      aiAvailable,
      enabled,
      finalizeSpeechStop,
      resetToIdle,
      startMediaRecorder,
      startTimerLoop,
      stopRecordingAndSend,
      stopTimer,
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
      clearSpeechFlushTimer();
      teardownSpeech();
      stopTimer();
      releaseStream();
    };
  }, [clearSpeechFlushTimer, releaseStream, stopTimer, teardownSpeech]);

  return {
    voiceState,
    elapsedSeconds,
    recordingSource,
    liveTranscript,
    startRecording,
    stopRecordingAndSend,
    cancelAll,
  };
}
