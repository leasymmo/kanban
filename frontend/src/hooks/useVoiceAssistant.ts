import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isAbortError } from '../api/client';
import { VoiceDraftResponse } from '../types';

export type VoiceAssistantState = 'idle' | 'recording' | 'analyzing';
export type VoiceCaptureMode = 'speech' | 'audio';

const MAX_RECORDING_SECONDS = 120;
const MIN_KEY_RECORDING_MS = 300;
const MIN_BUTTON_RECORDING_MS = 120;
const MIN_AUDIO_BLOB_BYTES = 256;
const AUDIO_BITRATE_BPS = 24_000;
const SPEECH_FLUSH_TIMEOUT_MS = 450;
const RECORDER_STOP_FAILSAFE_MS = 1_500;

interface SpeechRecognitionEventLike {
  results: ArrayLike<{ isFinal: boolean; [i: number]: { transcript: string } }>;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function isAppleWebKit(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1);
  const isMacSafari = /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Firefox|FxiOS|Edg|OPR|Android/i.test(ua);
  return isIOS || isMacSafari;
}

/**
 * Liste blanche stricte : SpeechRecognition natif autorisé UNIQUEMENT sur Chrome Desktop et Edge Desktop.
 * Exclut iOS/iPadOS, Android/mobiles, Safari macOS, Firefox, Opera (OPR/), Brave et navigateurs sans Web Speech.
 */
export function canUseNativeSpeechRecognition(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!getSpeechRecognitionCtor() || 'brave' in navigator) return false;

  const ua = navigator.userAgent || '';
  const isIPadDesktopUA = navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
  const navMobile = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;

  if (
    isIPadDesktopUA ||
    navMobile === true ||
    /iPad|iPhone|iPod|Android|Mobile|CriOS|FxiOS|EdgiOS|OPiOS|Firefox\/|OPR\/|Opera|Vivaldi|YaBrowser|SamsungBrowser|DuckDuckGo|Brave/i.test(ua)
  ) {
    return false;
  }
  return /(?:Chrome|Chromium|Edg)\//i.test(ua);
}

function getSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const list = isAppleWebKit()
    ? ['audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm']
    : ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg', 'audio/mp4', 'audio/aac'];
  return list.find((m) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m)) || '';
}

function createAudioRecorder(stream: MediaStream, mimeType: string): MediaRecorder {
  const optsList: MediaRecorderOptions[] = mimeType
    ? [{ mimeType, audioBitsPerSecond: AUDIO_BITRATE_BPS }, { mimeType }]
    : [{ audioBitsPerSecond: AUDIO_BITRATE_BPS }];
  for (const opts of optsList) {
    try {
      return new MediaRecorder(stream, opts);
    } catch {
      // Option non supportée : tester la suivante
    }
  }
  return new MediaRecorder(stream);
}

function getShortMsg(source: 'key' | 'button'): string {
  return source === 'key'
    ? 'Enregistrement trop court — maintenez M pendant que vous parlez, ou cliquez sur le micro.'
    : 'Enregistrement trop court — parlez puis appuyez sur Analyser.';
}

function getMicErrorMsg(err: any): string {
  if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
    return 'Accès au microphone refusé. Autorisez le micro dans votre navigateur.';
  }
  if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') return 'Aucun microphone détecté sur cet appareil.';
  if (err?.name === 'NotReadableError' || err?.name === 'AbortError') return 'Microphone momentanément occupé ou indisponible. Réessayez.';
  return "Impossible d'accéder au microphone.";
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
 * Assistant vocal à 2 parcours déterministes :
 * - Parcours A (Chrome / Edge Desktop) : SpeechRecognition -> envoi JSON texte.
 * - Parcours B (iOS, Safari macOS, Firefox, Brave, Android, repli erreur) : MediaRecorder 24 kbps -> audio multipart.
 */
export function useVoiceAssistant({ enabled, aiAvailable, hasOpenModal, contextTab, sprintId, onDraftReady, onError, onInfo }: UseVoiceAssistantOptions) {
  const [voiceState, setVoiceState] = useState<VoiceAssistantState>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [captureMode, setCaptureMode] = useState<VoiceCaptureMode | null>(null);

  const ctxRef = useRef({ contextTab, sprintId, enabled, aiAvailable, onDraftReady, onError, onInfo });
  ctxRef.current = { contextTab, sprintId, enabled, aiAvailable, onDraftReady, onError, onInfo };

  const s = useRef({
    voiceState: 'idle' as VoiceAssistantState,
    speechDisabled: false,
    speechRec: null as SpeechRecognitionInstance | null,
    transcript: '',
    speechStopping: false,
    mediaRecorder: null as MediaRecorder | null,
    mediaStream: null as MediaStream | null,
    chunks: [] as Blob[],
    preferredMime: '',
    activeSource: 'key' as 'key' | 'button',
    startedAt: 0,
    timerId: null as number | null,
    flushTimerId: null as number | null,
    fallbackTimerId: null as number | null,
    analyzeAbort: null as AbortController | null,
    isStarting: false,
    cancelPending: false,
    stopAfterStart: false,
    activeKeyHeld: false,
    discardOnStop: false,
  });

  const setUiState = useCallback((next: VoiceAssistantState) => {
    s.current.voiceState = next;
    setVoiceState(next);
  }, []);

  const clearTimers = useCallback(() => {
    const st = s.current;
    if (st.timerId !== null) { window.clearInterval(st.timerId); st.timerId = null; }
    if (st.flushTimerId !== null) { window.clearTimeout(st.flushTimerId); st.flushTimerId = null; }
    if (st.fallbackTimerId !== null) { window.clearTimeout(st.fallbackTimerId); st.fallbackTimerId = null; }
  }, []);

  const detachAndDrainRecorder = useCallback((recorder: MediaRecorder | null, stopIfActive: boolean) => {
    const st = s.current;
    if (st.fallbackTimerId !== null) { window.clearTimeout(st.fallbackTimerId); st.fallbackTimerId = null; }
    const collected = st.chunks;
    const mime = recorder?.mimeType || st.preferredMime || (isAppleWebKit() ? 'audio/mp4' : 'audio/webm');
    st.chunks = [];
    st.mediaRecorder = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onerror = null;
      recorder.onstop = null;
      if (stopIfActive && recorder.state !== 'inactive') {
        try { recorder.stop(); } catch { /* Ignorer */ }
      }
    }
    if (st.mediaStream) {
      st.mediaStream.getTracks().forEach((t) => t.stop());
      st.mediaStream = null;
    }
    return { collected, mime };
  }, []);

  const cleanupSpeech = useCallback((shouldAbort: boolean) => {
    const st = s.current;
    if (st.flushTimerId !== null) { window.clearTimeout(st.flushTimerId); st.flushTimerId = null; }
    const rec = st.speechRec;
    st.speechRec = null;
    st.speechStopping = false;
    if (!rec) return;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    if (shouldAbort) {
      try { rec.abort(); } catch { /* Ignorer */ }
    }
  }, []);

  const resetToIdle = useCallback(() => {
    const st = s.current;
    clearTimers();
    cleanupSpeech(true);
    detachAndDrainRecorder(st.mediaRecorder, true);
    st.transcript = '';
    st.isStarting = false;
    st.cancelPending = false;
    st.stopAfterStart = false;
    st.activeKeyHeld = false;
    st.discardOnStop = false;
    setElapsedSeconds(0);
    setLiveTranscript('');
    setCaptureMode(null);
    setUiState('idle');
  }, [cleanupSpeech, clearTimers, detachAndDrainRecorder, setUiState]);

  const sendDraftRequest = useCallback(async (payload: { transcriptText: string } | { audioBlob: Blob; mimeType: string }, mode: VoiceCaptureMode) => {
    setCaptureMode(mode);
    setUiState('analyzing');
    const controller = new AbortController();
    s.current.analyzeAbort = controller;

    try {
      const res = await api.createVoiceDraft({ ...payload, contextTab: ctxRef.current.contextTab, sprintId: ctxRef.current.sprintId }, controller.signal);
      if (controller.signal.aborted) return;
      if (res.success && res.draft) ctxRef.current.onDraftReady(res);
      else ctxRef.current.onError("L'assistant vocal n'a pas pu structurer cette demande.");
    } catch (err: any) {
      if (!isAbortError(err) && !controller.signal.aborted) {
        ctxRef.current.onError(err?.message || "Impossible d'analyser la dictée vocale.");
      }
    } finally {
      if (s.current.analyzeAbort === controller) s.current.analyzeAbort = null;
      if (!controller.signal.aborted) {
        setLiveTranscript('');
        setCaptureMode(null);
        setUiState('idle');
      }
    }
  }, [setUiState]);

  const submitAudioBlob = useCallback(async (blob: Blob, mime: string) => {
    if (blob.size < MIN_AUDIO_BLOB_BYTES) {
      ctxRef.current.onInfo?.('Enregistrement trop court — parlez un peu plus longtemps.');
      setLiveTranscript('');
      setCaptureMode(null);
      setUiState('idle');
      return;
    }
    await sendDraftRequest({ audioBlob: blob, mimeType: mime }, 'audio');
  }, [sendDraftRequest, setUiState]);

  const startTimerLoop = useCallback((onMaxReached: () => void) => {
    if (s.current.timerId !== null) window.clearInterval(s.current.timerId);
    s.current.timerId = window.setInterval(() => {
      const sec = Math.floor((Date.now() - s.current.startedAt) / 1000);
      setElapsedSeconds(sec);
      if (sec >= MAX_RECORDING_SECONDS) onMaxReached();
    }, 250);
  }, []);

  const finalizeSpeechStop = useCallback((forcedAbort = false) => {
    const st = s.current;
    clearTimers();
    const shouldDiscard = st.discardOnStop;
    const text = st.transcript.trim();
    const source = st.activeSource;
    cleanupSpeech(forcedAbort);
    st.activeKeyHeld = false;
    st.transcript = '';
    setElapsedSeconds(0);

    if (shouldDiscard) { resetToIdle(); return; }
    if (text.length >= 2) {
      setLiveTranscript(text);
      void sendDraftRequest({ transcriptText: text }, 'speech');
      return;
    }
    resetToIdle();
    ctxRef.current.onInfo?.(
      source === 'button'
        ? 'Aucune parole détectée — parlez juste après avoir appuyé sur le micro.'
        : 'Aucune parole détectée — maintenez M pendant que vous parlez.'
    );
  }, [cleanupSpeech, clearTimers, resetToIdle, sendDraftRequest]);

  const stopMediaRecorder = useCallback((recorder: MediaRecorder, shouldDiscard: boolean) => {
    const st = s.current;
    st.discardOnStop = shouldDiscard;
    if (st.timerId !== null) { window.clearInterval(st.timerId); st.timerId = null; }
    st.activeKeyHeld = false;
    setElapsedSeconds(0);

    if (shouldDiscard || recorder.state === 'inactive') {
      const { collected, mime } = detachAndDrainRecorder(recorder, shouldDiscard);
      if (shouldDiscard) resetToIdle();
      else void submitAudioBlob(new Blob(collected, { type: mime }), mime);
      return;
    }

    setCaptureMode('audio');
    setUiState('analyzing');
    st.fallbackTimerId = window.setTimeout(() => {
      if (s.current.mediaRecorder !== recorder) return;
      const { collected, mime } = detachAndDrainRecorder(recorder, true);
      if (collected.length > 0) void submitAudioBlob(new Blob(collected, { type: mime }), mime);
      else resetToIdle();
    }, RECORDER_STOP_FAILSAFE_MS);

    try { recorder.stop(); } catch { detachAndDrainRecorder(recorder, true); resetToIdle(); }
  }, [detachAndDrainRecorder, resetToIdle, setUiState, submitAudioBlob]);

  const stopRecordingAndSend = useCallback(() => {
    const st = s.current;
    if (st.isStarting) { st.stopAfterStart = true; return; }
    const minMs = st.activeSource === 'button' ? MIN_BUTTON_RECORDING_MS : MIN_KEY_RECORDING_MS;
    const durationMs = Date.now() - st.startedAt;

    if (st.speechRec) {
      if (st.speechStopping) return;
      if (durationMs < minMs && st.transcript.trim() === '') {
        st.discardOnStop = true;
        resetToIdle();
        ctxRef.current.onInfo?.(getShortMsg(st.activeSource));
        return;
      }
      st.speechStopping = true;
      st.discardOnStop = false;
      st.activeKeyHeld = false;
      if (st.timerId !== null) { window.clearInterval(st.timerId); st.timerId = null; }
      try { st.speechRec.stop(); } catch { finalizeSpeechStop(true); return; }
      st.flushTimerId = window.setTimeout(() => finalizeSpeechStop(true), SPEECH_FLUSH_TIMEOUT_MS);
      return;
    }

    const recorder = st.mediaRecorder;
    if (!recorder) { resetToIdle(); return; }
    if (durationMs < minMs) {
      stopMediaRecorder(recorder, true);
      ctxRef.current.onInfo?.(getShortMsg(st.activeSource));
      return;
    }
    stopMediaRecorder(recorder, false);
  }, [finalizeSpeechStop, resetToIdle, stopMediaRecorder]);

  const cancelAll = useCallback(() => {
    const st = s.current;
    if (st.voiceState === 'analyzing' && st.analyzeAbort) {
      st.analyzeAbort.abort();
      st.analyzeAbort = null;
      resetToIdle();
      ctxRef.current.onInfo?.('Analyse vocale annulée.');
      return;
    }
    if (st.isStarting) { st.cancelPending = true; return; }
    st.discardOnStop = true;
    resetToIdle();
  }, [resetToIdle]);

  const startSpeechPath = useCallback((source: 'key' | 'button'): boolean => {
    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) return false;
    const st = s.current;

    try {
      const rec = new SpeechCtor();
      rec.lang = 'fr-FR';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      st.speechRec = rec;
      st.transcript = '';
      st.speechStopping = false;
      st.activeSource = source;
      st.discardOnStop = false;
      st.activeKeyHeld = source === 'key';
      st.startedAt = Date.now();
      setElapsedSeconds(0);
      setLiveTranscript('');
      setCaptureMode('speech');
      setUiState('recording');

      rec.onresult = (event) => {
        if (s.current.speechRec !== rec) return;
        const parts: string[] = [];
        for (let i = 0; i < event.results.length; i++) {
          const chunk = event.results[i]?.[0]?.transcript?.trim();
          if (chunk) parts.push(chunk);
        }
        const combined = parts.join(' ').trim();
        s.current.transcript = combined;
        setLiveTranscript(combined);
      };
      rec.onerror = (event) => {
        if (s.current.speechRec !== rec) return;
        const err = event?.error || '';
        if (err === 'aborted' && s.current.discardOnStop) return;
        if (err === 'not-allowed' || err === 'permission-denied') {
          resetToIdle();
          ctxRef.current.onError('Accès au microphone refusé. Autorisez le micro dans votre navigateur.');
        } else if (err === 'network' || err === 'service-not-allowed' || err === 'language-not-supported') {
          s.current.speechDisabled = true;
          if (s.current.transcript.trim().length >= 2) finalizeSpeechStop(false);
          else {
            resetToIdle();
            ctxRef.current.onInfo?.('Reconnaissance vocale indisponible — bascule en mode audio, appuyez sur le micro.');
          }
        } else if (err === 'audio-capture') {
          resetToIdle();
          ctxRef.current.onError('Microphone momentanément occupé ou indisponible. Réessayez.');
        }
      };
      rec.onend = () => {
        if (s.current.speechRec === rec && (s.current.speechStopping || s.current.voiceState === 'recording')) {
          finalizeSpeechStop(false);
        }
      };

      rec.start();
      startTimerLoop(() => stopRecordingAndSend());
      return true;
    } catch {
      cleanupSpeech(true);
      return false;
    }
  }, [cleanupSpeech, finalizeSpeechStop, resetToIdle, setUiState, startTimerLoop, stopRecordingAndSend]);

  const startAudioPath = useCallback(async (source: 'key' | 'button') => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof MediaRecorder === 'undefined') {
      ctxRef.current.onError("L'enregistrement micro n'est pas disponible sur ce navigateur (HTTPS requis).");
      return;
    }
    const st = s.current;
    st.isStarting = true;
    st.cancelPending = false;
    st.stopAfterStart = false;
    st.activeSource = source;
    st.activeKeyHeld = source === 'key';
    st.discardOnStop = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      st.isStarting = false;
      if (st.cancelPending || st.stopAfterStart) {
        const stoppedEarly = st.stopAfterStart && !st.cancelPending;
        stream.getTracks().forEach((t) => t.stop());
        resetToIdle();
        if (stoppedEarly) {
          ctxRef.current.onInfo?.(source === 'key' ? 'Maintenez la touche M pendant que vous parlez, puis relâchez pour envoyer.' : 'Appuyez sur le micro, parlez puis appuyez sur Analyser.');
        }
        return;
      }

      const preferredMime = getSupportedAudioMimeType();
      st.preferredMime = preferredMime;
      const recorder = createAudioRecorder(stream, preferredMime);
      st.mediaStream = stream;
      st.mediaRecorder = recorder;
      st.chunks = [];

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0 && !s.current.discardOnStop) s.current.chunks.push(e.data);
      };
      recorder.onerror = () => {
        if (s.current.mediaRecorder !== recorder) return;
        detachAndDrainRecorder(recorder, false);
        resetToIdle();
        ctxRef.current.onError("Erreur pendant l'enregistrement audio.");
      };
      recorder.onstop = () => {
        const shouldDiscard = s.current.discardOnStop;
        const { collected, mime } = detachAndDrainRecorder(recorder, false);
        clearTimers();
        if (shouldDiscard) { resetToIdle(); return; }
        void submitAudioBlob(new Blob(collected, { type: mime }), mime);
      };

      st.startedAt = Date.now();
      setElapsedSeconds(0);
      setLiveTranscript('');
      setCaptureMode('audio');
      setUiState('recording');
      recorder.start(250);
      startTimerLoop(() => {
        if (s.current.mediaRecorder && s.current.mediaRecorder.state !== 'inactive') stopMediaRecorder(s.current.mediaRecorder, false);
      });
    } catch (err: any) {
      resetToIdle();
      ctxRef.current.onError(getMicErrorMsg(err));
    }
  }, [clearTimers, detachAndDrainRecorder, resetToIdle, setUiState, startTimerLoop, stopMediaRecorder, submitAudioBlob]);

  const startRecording = useCallback(async (source: 'key' | 'button') => {
    const st = s.current;
    if (!ctxRef.current.enabled || st.isStarting || st.voiceState !== 'idle') return;
    if (!ctxRef.current.aiAvailable) {
      ctxRef.current.onError("L'assistant vocal IA nécessite une clé API Gemini configurée sur le serveur.");
      return;
    }
    if (!st.speechDisabled && canUseNativeSpeechRecognition() && startSpeechPath(source)) return;
    await startAudioPath(source);
  }, [startAudioPath, startSpeechPath]);

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === 'Escape' && s.current.voiceState === 'recording') { e.preventDefault(); cancelAll(); return; }
      if (e.key.toLowerCase() !== 'm') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (hasOpenModal || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (s.current.voiceState !== 'idle' || s.current.isStarting) return;
      e.preventDefault();
      void startRecording('key');
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'm' && s.current.activeKeyHeld) { e.preventDefault(); stopRecordingAndSend(); }
    };
    const onBlur = () => { if (s.current.activeKeyHeld) stopRecordingAndSend(); };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('blur', onBlur); };
  }, [cancelAll, enabled, hasOpenModal, startRecording, stopRecordingAndSend]);

  useEffect(() => {
    if (!enabled && s.current.voiceState !== 'idle') cancelAll();
  }, [cancelAll, enabled]);

  useEffect(() => () => { s.current.analyzeAbort?.abort(); resetToIdle(); }, [resetToIdle]);

  return { voiceState, elapsedSeconds, liveTranscript, captureMode, startRecording, stopRecordingAndSend, cancelAll };
}
