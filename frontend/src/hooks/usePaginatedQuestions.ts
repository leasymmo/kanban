import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, isAbortError, isNetworkError } from '../api/client';
import {
  PaginatedQuestionsResponse,
  PaginationMeta,
  Question,
  QuestionAnswersFilter,
  QuestionDecisionFilter,
  QuestionFacets,
  QuestionSortKey,
  User,
} from '../types';
import { AssigneeFilter, getUserPreferences, saveUserPreferences } from '../utils/cookies';
import {
  buildQuestionQueryParams,
  QuestionQueryCriteria,
  serializeQuestionCriteriaSignature,
} from '../utils/paginationParams';

const EMPTY_FACETS: QuestionFacets = {
  counts_by_user_id: {},
  summary: { total: 0, decided: 0, undecided: 0 },
  answered_progress: { with_answers: 0, total: 0 },
};

const EMPTY_PAGINATION: PaginationMeta = {
  limit: 20,
  has_more: false,
  has_previous: false,
  next_cursor: null,
  previous_cursor: null,
  total: 0,
};

function mergeUniqueQuestions(existing: Question[], incoming: Question[]): Question[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<number, Question>();
  for (const q of incoming) {
    byId.set(q.id, q);
  }
  const seen = new Set<number>();
  const next: Question[] = [];
  for (const q of existing) {
    seen.add(q.id);
    next.push(byId.get(q.id) ?? q);
  }
  for (const q of incoming) {
    if (!seen.has(q.id)) {
      seen.add(q.id);
      next.push(q);
    }
  }
  return next;
}

interface UsePaginatedQuestionsOptions {
  sprintId: number | null;
  currentUser: User | null;
  enabled: boolean;
  onError?: (msg: string) => void;
}

export function usePaginatedQuestions({
  sprintId,
  currentUser,
  enabled,
  onError,
}: UsePaginatedQuestionsOptions) {
  const userId = currentUser?.id ?? null;
  const loadedUserIdRef = useRef<number | null>(userId);
  const initialPrefs = userId ? getUserPreferences(userId) : {};

  const [userFilter, setUserFilterState] = useState<AssigneeFilter>(
    initialPrefs.questionUserFilter ?? 'me'
  );
  const [searchQuery, setSearchQueryState] = useState<string>(
    initialPrefs.questionSearchQuery ?? ''
  );
  const [debouncedSearch, setDebouncedSearch] = useState<string>(
    initialPrefs.questionSearchQuery ?? ''
  );
  const [decisionStatus, setDecisionStatusState] = useState<QuestionDecisionFilter>(
    initialPrefs.questionDecisionStatus ?? 'all'
  );
  const [hasAnswers, setHasAnswersState] = useState<QuestionAnswersFilter>(
    initialPrefs.questionHasAnswers ?? 'all'
  );
  const [answeredByMe, setAnsweredByMeState] = useState<boolean | null>(
    initialPrefs.questionAnsweredByMe ?? null
  );
  const [sortBy, setSortByState] = useState<QuestionSortKey>(
    initialPrefs.questionSortBy ?? 'created_at'
  );
  const [sortDir, setSortDirState] = useState<'asc' | 'desc'>(
    initialPrefs.questionSortDir ?? 'asc'
  );

  // Recharger les préférences uniquement si l'utilisateur connecté change réellement
  useEffect(() => {
    if (!userId || loadedUserIdRef.current === userId) return;
    loadedUserIdRef.current = userId;
    const prefs = getUserPreferences(userId);
    const savedSearch = prefs.questionSearchQuery ?? '';
    setUserFilterState(prefs.questionUserFilter ?? 'me');
    setSearchQueryState(savedSearch);
    setDebouncedSearch(savedSearch);
    setDecisionStatusState(prefs.questionDecisionStatus ?? 'all');
    setHasAnswersState(prefs.questionHasAnswers ?? 'all');
    setAnsweredByMeState(prefs.questionAnsweredByMe ?? null);
    setSortByState(prefs.questionSortBy ?? 'created_at');
    setSortDirState(prefs.questionSortDir ?? 'asc');
  }, [userId]);

  const setUserFilter = useCallback(
    (next: AssigneeFilter) => {
      setUserFilterState(next);
      if (userId) saveUserPreferences(userId, { questionUserFilter: next });
    },
    [userId]
  );

  const setSearchQuery = useCallback(
    (next: string) => {
      setSearchQueryState(next);
      if (userId) saveUserPreferences(userId, { questionSearchQuery: next });
    },
    [userId]
  );

  const setDecisionStatus = useCallback(
    (next: QuestionDecisionFilter) => {
      setDecisionStatusState(next);
      if (userId) saveUserPreferences(userId, { questionDecisionStatus: next });
    },
    [userId]
  );

  const setHasAnswers = useCallback(
    (next: QuestionAnswersFilter) => {
      setHasAnswersState(next);
      if (userId) saveUserPreferences(userId, { questionHasAnswers: next });
    },
    [userId]
  );

  const setAnsweredByMe = useCallback(
    (next: boolean | null) => {
      setAnsweredByMeState(next);
      if (userId) saveUserPreferences(userId, { questionAnsweredByMe: next });
    },
    [userId]
  );

  const [questions, setQuestions] = useState<Question[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>(EMPTY_PAGINATION);
  const [facets, setFacets] = useState<QuestionFacets>(EMPTY_FACETS);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed === debouncedSearch.trim()) return;
    if (trimmed === '') {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchQuery, debouncedSearch]);

  const criteria = useMemo<QuestionQueryCriteria | null>(() => {
    if (!sprintId) return null;
    return {
      sprintId,
      userFilter,
      search: debouncedSearch,
      decisionStatus,
      hasAnswers,
      answeredByMe,
      sortBy,
      sortDir,
    };
  }, [sprintId, userFilter, debouncedSearch, decisionStatus, hasAnswers, answeredByMe, sortBy, sortDir]);

  const signature = useMemo(
    () => (criteria ? serializeQuestionCriteriaSignature(criteria) : ''),
    [criteria]
  );

  const activeSignatureRef = useRef('');
  const lastCompletedSignatureRef = useRef('');
  const mainAbortRef = useRef<AbortController | null>(null);
  const moreAbortRef = useRef<AbortController | null>(null);
  const inFlightMoreRef = useRef(false);

  const criteriaRef = useRef(criteria);
  criteriaRef.current = criteria;
  const questionsRef = useRef(questions);
  questionsRef.current = questions;
  const paginationRef = useRef(pagination);
  paginationRef.current = pagination;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  activeSignatureRef.current = signature;

  const hydrateFromServerPayload = useCallback(
    (payload: PaginatedQuestionsResponse, usedCriteria: QuestionQueryCriteria) => {
      mainAbortRef.current?.abort();
      moreAbortRef.current?.abort();
      inFlightMoreRef.current = false;
      setIsLoadingMore(false);

      lastCompletedSignatureRef.current = serializeQuestionCriteriaSignature(usedCriteria);
      setQuestions(payload.data || []);
      setPagination(payload.pagination || EMPTY_PAGINATION);
      if (payload.facets) {
        setFacets(payload.facets);
      }
      setIsLoading(false);
    },
    []
  );

  const resetStore = useCallback(() => {
    mainAbortRef.current?.abort();
    moreAbortRef.current?.abort();
    inFlightMoreRef.current = false;
    lastCompletedSignatureRef.current = '';
    setQuestions([]);
    setPagination(EMPTY_PAGINATION);
    setFacets(EMPTY_FACETS);
    setIsLoading(false);
    setIsLoadingMore(false);
  }, []);

  const fetchFirstPage = useCallback(
    async (crit: QuestionQueryCriteria, sig: string) => {
      mainAbortRef.current?.abort();
      moreAbortRef.current?.abort();
      inFlightMoreRef.current = false;
      setIsLoadingMore(false);

      const controller = new AbortController();
      mainAbortRef.current = controller;
      setIsLoading(true);

      try {
        const res = await api.getQuestions(buildQuestionQueryParams(crit), controller.signal);
        if (activeSignatureRef.current !== sig) return;
        setQuestions(res.data || []);
        setPagination(res.pagination || EMPTY_PAGINATION);
        if (res.facets) {
          setFacets(res.facets);
        }
        lastCompletedSignatureRef.current = sig;
      } catch (err: any) {
        if (isAbortError(err)) return;
        if (!isNetworkError(err)) {
          onErrorRef.current?.(err?.message || 'Impossible de charger les questions.');
        }
      } finally {
        if (mainAbortRef.current === controller) {
          mainAbortRef.current = null;
          setIsLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const crit = criteriaRef.current;
    if (!enabled || !crit || !signature) return;
    if (lastCompletedSignatureRef.current === signature) {
      return;
    }
    fetchFirstPage(crit, signature);
    return () => {
      mainAbortRef.current?.abort();
    };
  }, [enabled, signature, fetchFirstPage]);

  const reloadCurrent = useCallback(async () => {
    const crit = criteriaRef.current;
    if (!crit) return;
    await fetchFirstPage(crit, activeSignatureRef.current);
  }, [fetchFirstPage]);

  const loadMore = useCallback(async () => {
    const crit = criteriaRef.current;
    const sig = activeSignatureRef.current;
    const pag = paginationRef.current;
    if (!crit || !pag.has_more || !pag.next_cursor || inFlightMoreRef.current) return;

    inFlightMoreRef.current = true;
    setIsLoadingMore(true);

    const controller = new AbortController();
    moreAbortRef.current = controller;

    try {
      const res = await api.getQuestions(
        {
          ...buildQuestionQueryParams(crit),
          cursor: pag.next_cursor,
          include_facets: 0,
        },
        controller.signal
      );

      if (activeSignatureRef.current !== sig) return;

      setQuestions((prev) => mergeUniqueQuestions(prev, res.data || []));
      setPagination((prev) => ({
        ...res.pagination,
        total: res.pagination.total ?? prev.total,
      }));
    } catch (err: any) {
      if (isAbortError(err)) return;
      if (!isNetworkError(err)) {
        onErrorRef.current?.(err?.message || 'Erreur lors du chargement des questions suivantes.');
      }
    } finally {
      if (moreAbortRef.current === controller) {
        moreAbortRef.current = null;
      }
      inFlightMoreRef.current = false;
      setIsLoadingMore(false);
    }
  }, []);

  const refreshFacetsSilently = useCallback(async () => {
    const crit = criteriaRef.current;
    if (!crit) return;
    try {
      const res = await api.getQuestions({
        ...buildQuestionQueryParams(crit),
        limit: 1,
        include_facets: 1,
      });
      if (res.facets && activeSignatureRef.current === serializeQuestionCriteriaSignature(crit)) {
        setFacets(res.facets);
      }
    } catch {
      // Ignore silent background refresh errors
    }
  }, []);

  const insertCreatedQuestion = useCallback(
    (created: Question, currentUserId?: number) => {
      const crit = criteriaRef.current;
      const resolvedTargetUid =
        crit?.userFilter === 'me'
          ? currentUserId
          : typeof crit?.userFilter === 'number'
          ? crit.userFilter
          : null;
      const matchesUser =
        !crit || crit.userFilter === 'all' || (resolvedTargetUid != null && created.user_id === resolvedTargetUid);

      if (matchesUser) {
        setQuestions((prev) =>
          crit?.sortBy === 'created_at' && crit.sortDir === 'desc'
            ? mergeUniqueQuestions([created], prev)
            : mergeUniqueQuestions(prev, [created])
        );
        const hasAnswersNow = (created.answers?.length ?? 0) > 0;
        setFacets((prevFacets) => {
          if (!prevFacets.answered_progress) return prevFacets;
          return {
            ...prevFacets,
            answered_progress: {
              with_answers: prevFacets.answered_progress.with_answers + (hasAnswersNow ? 1 : 0),
              total: prevFacets.answered_progress.total + 1,
            },
          };
        });
      }
      refreshFacetsSilently();
    },
    [refreshFacetsSilently]
  );

  const patchQuestionInStore = useCallback(
    (questionId: number, updater: (q: Question) => Question) => {
      const prevQ = questionsRef.current.find((q) => q.id === questionId);
      if (prevQ) {
        const nextQ = updater(prevQ);
        const hadAnswers = (prevQ.answers?.length ?? 0) > 0;
        const hasAnswersNow = (nextQ.answers?.length ?? 0) > 0;
        if (hadAnswers !== hasAnswersNow) {
          const delta = hasAnswersNow ? 1 : -1;
          setFacets((prevFacets) => {
            if (!prevFacets.answered_progress) return prevFacets;
            return {
              ...prevFacets,
              answered_progress: {
                ...prevFacets.answered_progress,
                with_answers: Math.max(
                  0,
                  Math.min(
                    prevFacets.answered_progress.total,
                    prevFacets.answered_progress.with_answers + delta
                  )
                ),
              },
            };
          });
        }
      }
      setQuestions((prev) => prev.map((q) => (q.id === questionId ? updater(q) : q)));
    },
    []
  );

  const removeQuestionFromStore = useCallback(
    (questionId: number) => {
      const removed = questionsRef.current.find((q) => q.id === questionId);
      setQuestions((prev) => prev.filter((q) => q.id !== questionId));
      if (removed) {
        const hadAnswers = (removed.answers?.length ?? 0) > 0;
        setFacets((prevFacets) => {
          if (!prevFacets.answered_progress) return prevFacets;
          return {
            ...prevFacets,
            answered_progress: {
              with_answers: Math.max(0, prevFacets.answered_progress.with_answers - (hadAnswers ? 1 : 0)),
              total: Math.max(0, prevFacets.answered_progress.total - 1),
            },
          };
        });
      }
      refreshFacetsSilently();
    },
    [refreshFacetsSilently]
  );

  const handleSelectSort = useCallback(
    (nextKey: QuestionSortKey) => {
      let nextDir: 'asc' | 'desc' = nextKey === 'answers_count' ? 'desc' : 'asc';
      if (sortBy === nextKey) {
        nextDir = sortDir === 'asc' ? 'desc' : 'asc';
      }
      setSortByState(nextKey);
      setSortDirState(nextDir);
      if (userId) {
        saveUserPreferences(userId, {
          questionSortBy: nextKey,
          questionSortDir: nextDir,
        });
      }
    },
    [sortBy, sortDir, userId]
  );

  const handleToggleSortDir = useCallback(() => {
    const nextDir: 'asc' | 'desc' = sortDir === 'asc' ? 'desc' : 'asc';
    setSortDirState(nextDir);
    if (userId) {
      saveUserPreferences(userId, { questionSortDir: nextDir });
    }
  }, [sortDir, userId]);

  const resetFilters = useCallback(() => {
    setSearchQueryState('');
    setDebouncedSearch('');
    setDecisionStatusState('all');
    setHasAnswersState('all');
    setAnsweredByMeState(null);
    if (userId) {
      saveUserPreferences(userId, {
        questionSearchQuery: '',
        questionDecisionStatus: 'all',
        questionHasAnswers: 'all',
        questionAnsweredByMe: null,
      });
    }
  }, [userId]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    decisionStatus !== 'all' ||
    hasAnswers !== 'all' ||
    answeredByMe !== null;

  return useMemo(
    () => ({
      questions,
      setQuestions,
      pagination,
      facets,
      isLoading,
      isLoadingMore,
      userFilter,
      setUserFilter,
      searchQuery,
      setSearchQuery,
      decisionStatus,
      setDecisionStatus,
      hasAnswers,
      setHasAnswers,
      answeredByMe,
      setAnsweredByMe,
      sortBy,
      sortDir,
      handleSelectSort,
      handleToggleSortDir,
      resetFilters,
      hasActiveFilters,
      hydrateFromServerPayload,
      resetStore,
      reloadCurrent,
      loadMore,
      refreshFacetsSilently,
      insertCreatedQuestion,
      patchQuestionInStore,
      removeQuestionFromStore,
    }),
    [
      questions,
      pagination,
      facets,
      isLoading,
      isLoadingMore,
      userFilter,
      setUserFilter,
      searchQuery,
      setSearchQuery,
      decisionStatus,
      setDecisionStatus,
      hasAnswers,
      setHasAnswers,
      answeredByMe,
      setAnsweredByMe,
      sortBy,
      sortDir,
      handleSelectSort,
      handleToggleSortDir,
      resetFilters,
      hasActiveFilters,
      hydrateFromServerPayload,
      resetStore,
      reloadCurrent,
      loadMore,
      refreshFacetsSilently,
      insertCreatedQuestion,
      patchQuestionInStore,
      removeQuestionFromStore,
    ]
  );
}
