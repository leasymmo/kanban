import React, { useState, useEffect, useId, useRef } from 'react';
import {
  Question,
  QuestionSimilarityMode,
  SimilarQuestionMatch,
  User,
  VoiceDraftPayload,
} from '../types';
import { api, isAbortError } from '../api/client';
import { formatQuestionDate } from '../utils/questions';
import { MODAL_FORM_BODY_CLASS, MODAL_FORM_FOOTER_CLASS } from '../utils/modalViewport';
import { AutoResizeTextarea, Badge, Button, Modal } from './ui';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  Mic,
  Search,
  Sparkles,
} from 'lucide-react';

interface QuestionModalProps {
  isOpen: boolean;
  onClose: () => void;
  sprintId: number;
  users: User[];
  currentUser: User | null;
  editingQuestion?: Question | null;
  initialUserId?: number;
  aiSimilarityAvailable?: boolean;
  initialDraft?: VoiceDraftPayload | null;
  voiceTranscript?: string | null;
  onAddQuestion: (data: { sprint_id: number; title: string; details?: string; user_id?: number }) => Promise<void>;
  onUpdateQuestion?: (id: number, data: Partial<Question>) => Promise<void>;
}

const MIN_SIMILARITY_QUERY_CHARS = 4;

/**
 * Extrait les mots significatifs (>= 2 caractères) pour détecter l'ajout ou la suppression d'un mot.
 */
function extractSimilarityWords(title: string, details: string): string[] {
  const combined = `${title} ${details}`.trim().toLowerCase();
  if (!combined) return [];
  return combined
    .split(/[\s'’\-/,.;:!?()]+/)
    .filter((word) => word.length >= 2);
}

/**
 * Indique si une nouvelle requête IA est justifiée (premier appel, mot en plus/en moins,
 * ou remplacement d'au moins 2 mots différents comme un copier-coller).
 */
function shouldTriggerAiSearch(prevWords: string[], nextWords: string[]): boolean {
  if (prevWords.length === 0) {
    return nextWords.length > 0;
  }
  if (prevWords.length !== nextWords.length) {
    return true;
  }
  let diffCount = 0;
  for (let i = 0; i < nextWords.length; i++) {
    if (prevWords[i] !== nextWords[i]) {
      diffCount += 1;
      if (diffCount >= 2) {
        return true;
      }
    }
  }
  return false;
}

export const QuestionModal: React.FC<QuestionModalProps> = ({
  isOpen,
  onClose,
  sprintId,
  users,
  currentUser,
  editingQuestion = null,
  initialUserId,
  aiSimilarityAvailable = false,
  initialDraft = null,
  voiceTranscript = null,
  onAddQuestion,
  onUpdateQuestion
}) => {
  const isAdmin = currentUser?.role === 'admin';
  const isEdit = !!editingQuestion;

  const titleInputId = useId();
  const detailsInputId = useId();
  const userSelectId = useId();

  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [targetUserId, setTargetUserId] = useState<number>(currentUser?.id || users[0]?.id || 0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [serverAiAvailable, setServerAiAvailable] = useState<boolean>(aiSimilarityAvailable);
  const [preferredMode, setPreferredMode] = useState<QuestionSimilarityMode>(
    aiSimilarityAvailable ? 'ai' : 'lexical'
  );
  const [similarMatches, setSimilarMatches] = useState<SimilarQuestionMatch[]>([]);
  const [isSearchingSimilar, setIsSearchingSimilar] = useState(false);
  const [usedMode, setUsedMode] = useState<QuestionSimilarityMode>(
    aiSimilarityAvailable ? 'ai' : 'lexical'
  );
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [hasSearchedSimilar, setHasSearchedSimilar] = useState(false);

  const lastSentAiWordsRef = useRef<string[]>([]);
  const aiTimerRef = useRef<number | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const aiPendingRef = useRef(false);

  const clearAiSearchSchedule = () => {
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current);
      aiTimerRef.current = null;
    }
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    aiPendingRef.current = false;
  };

  useEffect(() => {
    setServerAiAvailable(aiSimilarityAvailable);
  }, [aiSimilarityAvailable]);

  useEffect(() => {
    if (!isOpen) {
      clearAiSearchSchedule();
      lastSentAiWordsRef.current = [];
      return;
    }

    if (editingQuestion) {
      setTitle(editingQuestion.title);
      setDetails(editingQuestion.details || '');
      setTargetUserId(editingQuestion.user_id);
    } else if (initialDraft) {
      setTitle(initialDraft.title || '');
      setDetails(initialDraft.description || '');
      if (
        isAdmin &&
        initialDraft.assigned_user_id &&
        users.some((u) => u.id === initialDraft.assigned_user_id)
      ) {
        setTargetUserId(initialDraft.assigned_user_id);
      } else {
        setTargetUserId(initialUserId || currentUser?.id || users[0]?.id || 0);
      }
    } else {
      setTitle('');
      setDetails('');
      setTargetUserId(initialUserId || currentUser?.id || users[0]?.id || 0);
    }
    setError(null);
    setServerAiAvailable(aiSimilarityAvailable);
    setPreferredMode(aiSimilarityAvailable ? 'ai' : 'lexical');
    setSimilarMatches([]);
    setIsSearchingSimilar(false);
    setUsedMode(aiSimilarityAvailable ? 'ai' : 'lexical');
    setFallbackReason(null);
    setHasSearchedSimilar(false);
    clearAiSearchSchedule();
    lastSentAiWordsRef.current = [];
    // Intentionally omit `users` reference to avoid resetting draft fields mid-typing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editingQuestion?.id, initialUserId, initialDraft, currentUser?.id, aiSimilarityAvailable]);

  const effectiveMode: QuestionSimilarityMode = serverAiAvailable ? preferredMode : 'lexical';

  useEffect(() => {
    if (!isOpen || isEdit) {
      return;
    }

    const trimmedTitle = title.trim();
    const trimmedDetails = details.trim();

    if (trimmedTitle.length < MIN_SIMILARITY_QUERY_CHARS) {
      clearAiSearchSchedule();
      lastSentAiWordsRef.current = [];
      setSimilarMatches([]);
      setIsSearchingSimilar(false);
      setHasSearchedSimilar(false);
      setFallbackReason(null);
      return;
    }

    if (effectiveMode === 'ai') {
      const currentWords = extractSimilarityWords(trimmedTitle, trimmedDetails);
      const shouldRun =
        aiPendingRef.current ||
        shouldTriggerAiSearch(lastSentAiWordsRef.current, currentWords);

      if (!shouldRun) {
        return;
      }

      if (aiTimerRef.current !== null) {
        window.clearTimeout(aiTimerRef.current);
      }
      aiAbortRef.current?.abort();

      const controller = new AbortController();
      aiAbortRef.current = controller;
      aiPendingRef.current = true;
      setIsSearchingSimilar(true);

      aiTimerRef.current = window.setTimeout(async () => {
        aiTimerRef.current = null;
        aiPendingRef.current = false;
        lastSentAiWordsRef.current = currentWords;
        try {
          const res = await api.findSimilarQuestions(
            {
              query: trimmedTitle,
              details: trimmedDetails || undefined,
              mode: 'ai',
              limit: 5,
            },
            controller.signal
          );
          if (controller.signal.aborted) return;

          setServerAiAvailable(res.ai_available);
          if (!res.ai_available && preferredMode === 'ai') {
            setPreferredMode('lexical');
          }
          setSimilarMatches(res.matches || []);
          setUsedMode(res.used_mode);
          setFallbackReason(res.fallback_reason || null);
          setHasSearchedSimilar(true);
        } catch (err) {
          if (isAbortError(err) || controller.signal.aborted) return;
          lastSentAiWordsRef.current = [];
          setFallbackReason("Impossible de vérifier l'historique pour le moment.");
          setHasSearchedSimilar(true);
        } finally {
          if (!controller.signal.aborted) {
            setIsSearchingSimilar(false);
          }
        }
      }, 600);

      return;
    }

    // Mode lexical : réactif localement sans coût API
    clearAiSearchSchedule();
    lastSentAiWordsRef.current = [];
    const controller = new AbortController();
    setIsSearchingSimilar(true);

    const timerId = window.setTimeout(async () => {
      try {
        const res = await api.findSimilarQuestions(
          {
            query: trimmedTitle,
            details: trimmedDetails || undefined,
            mode: 'lexical',
            limit: 5,
          },
          controller.signal
        );
        if (controller.signal.aborted) return;

        setServerAiAvailable(res.ai_available);
        setSimilarMatches(res.matches || []);
        setUsedMode(res.used_mode);
        setFallbackReason(res.fallback_reason || null);
        setHasSearchedSimilar(true);
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        setFallbackReason("Impossible de vérifier l'historique pour le moment.");
        setHasSearchedSimilar(true);
      } finally {
        if (!controller.signal.aborted) {
          setIsSearchingSimilar(false);
        }
      }
    }, 280);

    return () => {
      window.clearTimeout(timerId);
      controller.abort();
    };
  }, [isOpen, isEdit, title, details, effectiveMode, preferredMode]);

  useEffect(() => {
    return () => clearAiSearchSchedule();
  }, []);

  const hasOrphanAuthor =
    isEdit && editingQuestion && !users.some((u) => u.id === editingQuestion.user_id);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("L'intitulé de la question est obligatoire.");
      return;
    }
    if (trimmedTitle.length > 255) {
      setError("L'intitulé ne doit pas dépasser 255 caractères.");
      return;
    }
    if (isAdmin && !targetUserId) {
      setError('Veuillez sélectionner un associé concerné.');
      return;
    }
    if (isEdit && (!editingQuestion || !onUpdateQuestion)) {
      setError('Modification indisponible pour cette question.');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      if (isEdit && editingQuestion && onUpdateQuestion) {
        await onUpdateQuestion(editingQuestion.id, {
          title: trimmedTitle,
          details: details.trim(),
          user_id: isAdmin ? targetUserId : editingQuestion.user_id
        });
      } else {
        await onAddQuestion({
          sprint_id: sprintId,
          title: trimmedTitle,
          details: details.trim(),
          user_id: isAdmin ? targetUserId : currentUser?.id
        });
      }
      onClose();
    } catch (err: any) {
      setError(err?.message || "Impossible d'enregistrer la question.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const footer = (
    <div className="w-full flex items-center justify-end gap-2.5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onClose}
        disabled={isSubmitting}
      >
        Annuler
      </Button>
      <Button
        type="submit"
        variant="primary"
        size="sm"
        isLoading={isSubmitting}
        disabled={isSubmitting}
      >
        {isSubmitting ? 'Enregistrement...' : isEdit ? 'Enregistrer' : 'Ajouter la question'}
      </Button>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? 'Modifier la question' : 'Poser une question'}
      headerBadge={<Badge variant="accent">Réunion</Badge>}
      maxWidthClass={isEdit ? 'max-w-lg' : 'max-w-xl'}
      canClose={!isSubmitting}
      asForm
      onSubmit={handleSubmit}
      bodyClassName={MODAL_FORM_BODY_CLASS}
      footerClassName={MODAL_FORM_FOOTER_CLASS}
      footer={footer}
    >
      {!isEdit && initialDraft && (
        <div className="px-3 py-2 bg-[var(--cdh-accent-soft)] text-[var(--cdh-text-primary)] border border-[var(--cdh-accent)]/25 rounded-cdh-md text-xs flex items-start gap-2">
          <Mic className="w-3.5 h-3.5 text-[var(--cdh-accent)] shrink-0 mt-0.5" strokeWidth={2} />
          <div className="min-w-0">
            <span className="font-semibold text-[var(--cdh-info)]">Pré-rempli par l’assistant vocal</span>
            {voiceTranscript && (
              <p className="text-[11px] text-[var(--cdh-text-secondary)] italic line-clamp-2 mt-0.5">
                « {voiceTranscript} »
              </p>
            )}
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-3 py-2 bg-[var(--cdh-danger-soft)] text-[var(--cdh-danger)] border border-[var(--cdh-danger-accent)]/30 rounded-cdh-md text-xs flex items-center gap-2 font-medium"
        >
          <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
          <span>{error}</span>
        </div>
      )}

      <div>
        <label
          htmlFor={titleInputId}
          className="block text-[11px] font-bold text-[var(--cdh-text-secondary)] uppercase tracking-wider mb-1"
        >
          Intitulé de la question *
        </label>
        <AutoResizeTextarea
          id={titleInputId}
          rows={1}
          singleLine
          enterAction="submit"
          autoFocus={!isEdit}
          enterKeyHint="done"
          required
          maxLength={255}
          placeholder="Ex: Choix du prestataire serrurerie, point propriétaire..."
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-2 bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-subtle)] rounded-cdh-md text-sm leading-snug text-[var(--cdh-text-primary)] font-medium placeholder:text-[var(--cdh-text-tertiary)] focus:border-[var(--cdh-border-focus)] focus:ring-2 focus:ring-[var(--cdh-accent-soft)] focus:outline-none"
        />
      </div>

      <div>
        <label
          htmlFor={detailsInputId}
          className="block text-[11px] font-bold text-[var(--cdh-text-secondary)] uppercase tracking-wider mb-1"
        >
          Détails &amp; arguments
        </label>
        <AutoResizeTextarea
          id={detailsInputId}
          rows={3}
          placeholder="Précisions pour la discussion en séance..."
          value={details}
          onChange={(e) => setDetails(e.target.value)}
          className="w-full px-3 py-2 bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-subtle)] rounded-cdh-md text-sm leading-snug text-[var(--cdh-text-primary)] placeholder:text-[var(--cdh-text-tertiary)] focus:border-[var(--cdh-border-focus)] focus:ring-2 focus:ring-[var(--cdh-accent-soft)] focus:outline-none"
        />
      </div>

      {isAdmin && (
        <div>
          <label
            htmlFor={userSelectId}
            className="block text-[11px] font-bold text-[var(--cdh-text-secondary)] uppercase tracking-wider mb-1"
          >
            Associé concerné
          </label>
          <select
            id={userSelectId}
            value={targetUserId}
            onChange={(e) => setTargetUserId(Number(e.target.value))}
            className="w-full px-2.5 py-1.5 bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-subtle)] rounded-cdh-md text-sm text-[var(--cdh-text-primary)] cursor-pointer focus:border-[var(--cdh-border-focus)] focus:ring-2 focus:ring-[var(--cdh-accent-soft)] focus:outline-none"
          >
            {hasOrphanAuthor && editingQuestion && (
              <option value={editingQuestion.user_id}>
                {editingQuestion.user_name || 'Ancien associé'} (archivé)
              </option>
            )}
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {!isEdit && (
        <section
          aria-live="polite"
          className="rounded-cdh-lg border border-[var(--cdh-border-subtle)] bg-[var(--cdh-surface-control)]/60 p-3 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {isSearchingSimilar ? (
                <Loader2
                  className="w-3.5 h-3.5 text-[var(--cdh-accent)] animate-spin shrink-0"
                  strokeWidth={2}
                />
              ) : (
                <Sparkles
                  className={`w-3.5 h-3.5 shrink-0 ${
                    effectiveMode === 'ai'
                      ? 'text-[var(--cdh-accent)]'
                      : 'text-[var(--cdh-text-tertiary)]'
                  }`}
                  strokeWidth={2}
                />
              )}
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--cdh-text-secondary)]">
                Questions similaires
              </span>
              {hasSearchedSimilar && similarMatches.length > 0 && (
                <Badge variant="warning" pill>
                  {similarMatches.length} trouvée{similarMatches.length > 1 ? 's' : ''}
                </Badge>
              )}
            </div>

            <div
              role="group"
              aria-label="Mode de recherche des questions similaires"
              className="inline-flex items-center p-0.5 rounded-cdh-md bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-hairline)]"
            >
              <button
                type="button"
                disabled={!serverAiAvailable}
                aria-pressed={effectiveMode === 'ai'}
                title={
                  serverAiAvailable
                    ? 'Recherche sémantique par IA (Google Gemini)'
                    : 'Recherche IA indisponible : clé API Gemini non configurée sur le serveur'
                }
                onClick={() => {
                  if (serverAiAvailable) setPreferredMode('ai');
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-[7px] text-[11px] font-semibold transition-colors ${
                  !serverAiAvailable
                    ? 'text-[var(--cdh-text-tertiary)] opacity-60 cursor-not-allowed'
                    : effectiveMode === 'ai'
                    ? 'bg-[var(--cdh-accent)] text-[var(--cdh-on-accent)] shadow-sm cursor-pointer'
                    : 'text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)] cursor-pointer'
                }`}
              >
                {serverAiAvailable ? (
                  <Sparkles className="w-3 h-3 shrink-0" strokeWidth={2} />
                ) : (
                  <Lock className="w-3 h-3 shrink-0" strokeWidth={2} />
                )}
                <span>IA</span>
              </button>

              <button
                type="button"
                aria-pressed={effectiveMode === 'lexical'}
                title="Recherche lexicale rapide par mots-clés et tolérance aux fautes de frappe"
                onClick={() => setPreferredMode('lexical')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-[7px] text-[11px] font-semibold transition-colors cursor-pointer ${
                  effectiveMode === 'lexical'
                    ? 'bg-[var(--cdh-accent)] text-[var(--cdh-on-accent)] shadow-sm'
                    : 'text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)]'
                }`}
              >
                <Search className="w-3 h-3 shrink-0" strokeWidth={2} />
                <span>Lexicale</span>
              </button>
            </div>
          </div>

          {!serverAiAvailable && (
            <p className="text-[11px] text-[var(--cdh-text-tertiary)] flex items-center gap-1.5">
              <Lock className="w-3 h-3 shrink-0" strokeWidth={1.75} />
              <span>
                Mode IA verrouillé sur lexical (clé API Gemini non configurée côté serveur).
              </span>
            </p>
          )}

          {fallbackReason && serverAiAvailable && (
            <p className="text-[11px] text-[var(--cdh-warning)] flex items-center gap-1.5 font-medium">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
              <span>{fallbackReason}</span>
            </p>
          )}

          {title.trim().length < MIN_SIMILARITY_QUERY_CHARS ? (
            <p className="text-[11px] text-[var(--cdh-text-tertiary)]">
              Saisissez au moins {MIN_SIMILARITY_QUERY_CHARS} caractères dans l’intitulé pour vérifier si une question proche existe déjà sur un point passé ou en cours.
            </p>
          ) : isSearchingSimilar && similarMatches.length === 0 ? (
            <p className="text-[11px] text-[var(--cdh-text-secondary)]">
              {effectiveMode === 'ai'
                ? 'Analyse sémantique des sprints en cours…'
                : 'Recherche lexicale dans les sprints…'}
            </p>
          ) : hasSearchedSimilar && similarMatches.length === 0 ? (
            <p className="text-[11px] text-[var(--cdh-text-tertiary)]">
              Aucune question similaire détectée ({usedMode === 'ai' ? 'IA Gemini' : 'recherche lexicale'}).
            </p>
          ) : similarMatches.length > 0 ? (
            <div className="space-y-2">
              <div className="max-h-56 overflow-y-auto pr-1 space-y-2">
                {similarMatches.map((match) => {
                  const scoreVariant =
                    match.score >= 85 ? 'danger' : match.score >= 68 ? 'warning' : 'accent';
                  const matchDate = formatQuestionDate(match.created_at);
                  const hasDecision = Boolean(match.final_answer && match.final_answer.trim() !== '');

                  return (
                    <div
                      key={match.id}
                      className="rounded-cdh-md bg-[var(--cdh-surface-card)] border border-[var(--cdh-border-hairline)] p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Badge variant={scoreVariant} pill>
                            {match.score} % similaire
                          </Badge>
                          <Badge
                            variant={match.sprint_status === 'active' ? 'accent' : 'neutral'}
                            pill
                          >
                            Point #{match.sprint_number} ·{' '}
                            {match.sprint_status === 'active' ? 'En cours' : 'Archivé'}
                          </Badge>
                        </div>
                        <span className="text-[11px] text-[var(--cdh-text-tertiary)] tabular-nums">
                          {match.user_name}
                          {matchDate ? ` · ${matchDate}` : ''}
                        </span>
                      </div>

                      <p className="text-xs font-semibold text-[var(--cdh-text-primary)] leading-snug break-words">
                        {match.title}
                      </p>

                      {match.details && (
                        <p className="text-[11px] text-[var(--cdh-text-secondary)] line-clamp-2 leading-snug break-words">
                          {match.details}
                        </p>
                      )}

                      {hasDecision ? (
                        <div className="text-[11px] px-2 py-1 rounded-cdh-sm bg-[var(--cdh-success-soft)] text-[var(--cdh-text-primary)] flex items-start gap-1.5">
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-[var(--cdh-success)] shrink-0 mt-0.5"
                            strokeWidth={2}
                          />
                          <span className="break-words">
                            <strong className="text-[var(--cdh-success)]">Décision : </strong>
                            {match.final_answer}
                          </span>
                        </div>
                      ) : (
                        <p className="text-[11px] italic text-[var(--cdh-text-tertiary)]">
                          Aucune décision définitive enregistrée.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              <p className="text-[11px] text-[var(--cdh-text-tertiary)]">
                Indication non bloquante ({usedMode === 'ai' ? 'IA Gemini' : 'lexicale'}) — vous pouvez tout de même ajouter cette question.
              </p>
            </div>
          ) : null}
        </section>
      )}
    </Modal>
  );
};
