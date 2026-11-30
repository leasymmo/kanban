import { useEffect, useRef } from 'react';

interface UseCreatedBatchFocusOptions {
  batch: { ids: number[]; seq: number } | null | undefined;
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

  useEffect(() => {
    if (!batch || isModalOpen || !isReady || batch.ids.length === 0) return;

    const batchIds = batch.ids;
    onConsumeRef.current?.();

    const rafId = window.requestAnimationFrame(() => {
      onFocusRef.current(batchIds);
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [batch, isModalOpen, isReady]);
}
