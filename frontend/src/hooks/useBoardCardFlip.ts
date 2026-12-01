import { useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { Flip } from 'gsap/Flip';
import { prefersReducedMotion } from '../utils/taskMotion';

gsap.registerPlugin(Flip);

interface StoredCardSnapshot {
  left: number;
  top: number;
  width: number;
  height: number;
  scrollEl: HTMLElement | null;
  scrollTop: number;
}

interface UseBoardCardFlipOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  signature: string;
  enabled?: boolean;
}

function findColumnScrollParent(el: HTMLElement): HTMLElement | null {
  return el.closest<HTMLElement>('[data-kanban-col-scroll], [data-property-col-scroll], .overflow-y-auto');
}

function isElementVisibleInViewport(rect: DOMRect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom >= -40 &&
    rect.top <= window.innerHeight + 40 &&
    rect.right >= -40 &&
    rect.left <= window.innerWidth + 40
  );
}

/**
 * Anime physiquement les déplacements de cartes (inter-colonnes et réordonnancements)
 * à l'aide de GSAP et d'une couche de vol temporaire non clippée.
 */
export function useBoardCardFlip({
  containerRef,
  signature,
  enabled = true,
}: UseBoardCardFlipOptions): void {
  const prevMapRef = useRef<Map<string, StoredCardSnapshot>>(new Map());
  const prevOuterScrollLeftRef = useRef<number>(0);
  const prevSignatureRef = useRef<string>('');
  const activeClonesRef = useRef<Set<HTMLElement>>(new Set());

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const cleanupClones = () => {
      activeClonesRef.current.forEach((clone) => {
        gsap.killTweensOf(clone);
        clone.remove();
      });
      activeClonesRef.current.clear();
    };

    const currentCards = Array.from(container.querySelectorAll<HTMLElement>('[data-task-card-id]'));
    const currOuterScrollLeft = container.scrollLeft;
    const outerScrollDx = currOuterScrollLeft - prevOuterScrollLeftRef.current;

    const captureCurrent = () => {
      const nextMap = new Map<string, StoredCardSnapshot>();
      currentCards.forEach((el) => {
        const id = el.dataset.taskCardId;
        if (!id) return;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const scrollEl = findColumnScrollParent(el);
        nextMap.set(id, {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          scrollEl,
          scrollTop: scrollEl ? scrollEl.scrollTop : 0,
        });
      });
      prevMapRef.current = nextMap;
      prevOuterScrollLeftRef.current = currOuterScrollLeft;
      prevSignatureRef.current = signature;
    };

    if (!enabled || prefersReducedMotion() || prevSignatureRef.current === '' || prevSignatureRef.current === signature) {
      captureCurrent();
      return;
    }

    cleanupClones();

    const prevMap = prevMapRef.current;
    const crossColumnMoves: Array<{
      el: HTMLElement;
      prevRect: StoredCardSnapshot;
      nextRect: DOMRect;
    }> = [];
    const verticalMoves: Array<{ el: HTMLElement; dy: number }> = [];

    currentCards.forEach((el) => {
      const id = el.dataset.taskCardId;
      if (!id) return;
      const prev = prevMap.get(id);
      if (!prev) return;

      const nextRect = el.getBoundingClientRect();
      if (nextRect.width <= 0 || nextRect.height <= 0) return;

      const currScrollEl = findColumnScrollParent(el);
      const sameScrollParent = prev.scrollEl && currScrollEl && prev.scrollEl === currScrollEl;

      if (sameScrollParent && currScrollEl) {
        const scrollDy = currScrollEl.scrollTop - prev.scrollTop;
        const dy = prev.top - scrollDy - nextRect.top;
        const dx = prev.left - outerScrollDx - nextRect.left;
        if (Math.abs(dx) < 40 && Math.abs(dy) > 3 && Math.abs(dy) < 540) {
          verticalMoves.push({ el, dy });
        }
      } else {
        const dx = nextRect.left - (prev.left - outerScrollDx);
        if (
          Math.abs(dx) >= 60 &&
          Math.abs(dx) < 1500 &&
          isElementVisibleInViewport(nextRect)
        ) {
          crossColumnMoves.push({ el, prevRect: prev, nextRect });
        }
      }
    });

    // Mise à jour immédiate de l'état de référence avant les tweens visuels
    captureCurrent();

    // Glissement vertical fluide des cartes réordonnées / décalées
    verticalMoves.forEach(({ el, dy }) => {
      gsap.killTweensOf(el);
      el.dataset.cdhFlipping = '1';
      gsap.fromTo(
        el,
        { y: dy },
        {
          y: 0,
          duration: 0.34,
          ease: 'power3.out',
          clearProps: 'transform',
          onComplete: () => {
            delete el.dataset.cdhFlipping;
          },
        }
      );
    });

    // Glissement physique non-clippé uniquement pour les déplacements ciblés (1 à 2 cartes)
    if (crossColumnMoves.length > 0 && crossColumnMoves.length <= 2) {
      crossColumnMoves.forEach(({ el, prevRect, nextRect }) => {
        const startLeft = prevRect.left - outerScrollDx;
        const startTop = prevRect.top;
        const deltaX = nextRect.left - startLeft;
        const deltaY = nextRect.top - startTop;

        const clone = el.cloneNode(true) as HTMLElement;
        clone.removeAttribute('data-task-card-id');
        clone.classList.remove('cdh-task-halo', 'cdh-cv-card');
        clone.style.position = 'fixed';
        clone.style.left = `${startLeft}px`;
        clone.style.top = `${startTop}px`;
        clone.style.width = `${prevRect.width}px`;
        clone.style.height = `${prevRect.height}px`;
        clone.style.margin = '0';
        clone.style.zIndex = '55';
        clone.style.pointerEvents = 'none';
        clone.style.boxShadow = 'var(--cdh-shadow-elevated, 0 18px 36px -12px rgba(15, 23, 42, 0.25))';
        clone.style.transformOrigin = 'center center';
        clone.style.willChange = 'transform, opacity';

        document.body.appendChild(clone);
        activeClonesRef.current.add(clone);

        el.dataset.cdhFlipping = '1';
        const prevVisibility = el.style.visibility;
        el.style.visibility = 'hidden';

        const finishFlight = () => {
          el.style.visibility = prevVisibility;
          delete el.dataset.cdhFlipping;
          clone.remove();
          activeClonesRef.current.delete(clone);
        };

        gsap.fromTo(
          clone,
          { x: 0, y: 0, scale: 1.025 },
          {
            x: deltaX,
            y: deltaY,
            scale: 1,
            duration: 0.36,
            ease: 'power3.out',
            onComplete: finishFlight,
            onInterrupt: finishFlight,
          }
        );
      });
    }

    return cleanupClones;
  }, [containerRef, signature, enabled]);
}
