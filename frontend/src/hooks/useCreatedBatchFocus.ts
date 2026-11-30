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
