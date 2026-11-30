import { useCallback, useEffect, useRef, useState } from 'react';
import { CreatedEntityBatch } from '../utils/taskMotion';

/**
 * Gère l'état d'un batch d'éléments nouvellement créés avec consommation explicite
 * et nettoyage automatique si la vue cible n'est pas montée sous `timeoutMs`.
 */
export function useCreatedBatchState<T extends CreatedEntityBatch>(timeoutMs = 5000) {
  const [batch, setBatch] = useState<T | null>(null);
  const consume = useCallback(() => setBatch(null), []);

  useEffect(() => {
    if (!batch) return;
    const timer = window.setTimeout(() => setBatch(null), timeoutMs);
    return () => window.clearTimeout(timer);
  }, [batch, timeoutMs]);

  return [batch, setBatch, consume] as const;
}

interface UseCreatedBatchFocusOptions {
  batch: CreatedEntityBatch | null | undefined;
  isModalOpen: boolean;
  isReady: boolean;
  onConsume?: () => void;
  onFocus: (ids: number[]) => void;
}

/**
 * Orchestre le focus post-création (scroll, ouverture d'accordéon, halo Liquid Glass)
 * uniquement lorsque la modale est fermée et que l'élément créé est présent dans la vue.
 */
export function useCreatedBatchFocus({
  batch,
  isModalOpen,
  isReady,
  onConsume,
  onFocus,
}: UseCreatedBatchFocusOptions): void {
  const onConsumeRef = useRef(onConsume);
  onConsumeRef.current = onConsume;
  const onFocusRef = useRef(onFocus);
  onFocusRef.current = onFocus;
  const consumedSeqRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!batch || isModalOpen || !isReady || batch.ids.length === 0) return;
    if (consumedSeqRef.current === batch.seq) return;
    consumedSeqRef.current = batch.seq;

    const batchIds = batch.ids;
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
    }

    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      onConsumeRef.current?.();
      onFocusRef.current(batchIds);
    });
  }, [batch, isModalOpen, isReady]);
}
