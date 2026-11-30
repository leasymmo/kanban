import { TaskStatus } from '../types';

export type TaskHaloTone = 'accent';
type TaskTransitionMode = 'appear' | 'move' | 'update' | 'disappear';

const haloTimers = new WeakMap<HTMLElement, number>();
const flipAnimations = new WeakMap<HTMLElement, Animation>();
const enterAnimations = new WeakMap<HTMLElement, Animation>();

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function getScrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}

/**
 * Fait défiler un conteneur horizontal (ex: rail Kanban mobile) jusqu'à centrer `targetEl`,
 * puis exécute `onSettled` uniquement une fois le conteneur arrivé à l'écran.
 */
export function scrollHorizontalContainerToElement(
  container: HTMLElement | null,
  targetEl: HTMLElement | null,
  onSettled: () => void
): () => void {
  if (typeof window === 'undefined' || !container || !targetEl) {
    onSettled();
    return () => {};
  }

  const cRect = container.getBoundingClientRect();
  const tRect = targetEl.getBoundingClientRect();
  const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
  const targetLeft = Math.max(
    0,
    Math.min(
      maxScroll,
      container.scrollLeft + (tRect.left - cRect.left) - (cRect.width - tRect.width) / 2
    )
  );

  if (Math.abs(targetLeft - container.scrollLeft) <= 2 || maxScroll <= 2) {
    onSettled();
    return () => {};
  }

  const prevSnap = container.style.scrollSnapType;
  container.style.scrollSnapType = 'none';
  container.scrollTo({ left: targetLeft, behavior: getScrollBehavior() });

  const finish = () => {
    container.style.scrollSnapType = prevSnap;
    onSettled();
  };

  if (prefersReducedMotion()) {
    const rafId = window.requestAnimationFrame(finish);
    return () => {
      container.style.scrollSnapType = prevSnap;
      window.cancelAnimationFrame(rafId);
    };
  }

  const start = performance.now();
  let lastLeft = container.scrollLeft;
  let settledFrames = 0;
  let rafId = 0;
  let cancelled = false;

  const checkSettled = () => {
    if (cancelled) return;
    const elapsed = performance.now() - start;
    const curLeft = container.scrollLeft;
    const moved = Math.abs(curLeft - lastLeft) > 0.75;
    settledFrames = moved ? 0 : settledFrames + 1;
    lastLeft = curLeft;

    const nearTarget = Math.abs(curLeft - targetLeft) <= 4;
    if ((settledFrames >= 2 && (nearTarget || elapsed >= 120)) || elapsed >= 750) {
      finish();
      return;
    }
    rafId = window.requestAnimationFrame(checkSettled);
  };

  rafId = window.requestAnimationFrame(checkSettled);
  return () => {
    cancelled = true;
    container.style.scrollSnapType = prevSnap;
    window.cancelAnimationFrame(rafId);
  };
}

function isRectInViewport(rect: DOMRect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom >= 0 &&
    rect.right >= 0 &&
    rect.top <= window.innerHeight &&
    rect.left <= window.innerWidth
  );
}

function isRectFullyInViewport(rect: DOMRect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.top >= 4 &&
    rect.left >= 4 &&
    rect.bottom <= window.innerHeight - 4 &&
    rect.right <= window.innerWidth - 4
  );
}

function checkScrollAncestors(el: HTMLElement, rect: DOMRect, requireFull: boolean): boolean {
  const inViewport = requireFull ? isRectFullyInViewport(rect) : isRectInViewport(rect);
  if (!inViewport) return false;

  let parent = el.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const style = window.getComputedStyle(parent);
    const clipsY =
      style.overflowY === 'auto' ||
      style.overflowY === 'scroll' ||
      style.overflowY === 'hidden' ||
      style.overflowY === 'clip';
    const clipsX =
      style.overflowX === 'auto' ||
      style.overflowX === 'scroll' ||
      style.overflowX === 'hidden' ||
      style.overflowX === 'clip';

    if (clipsY || clipsX) {
      const pRect = parent.getBoundingClientRect();
      if (requireFull) {
        if (clipsY && (rect.top < pRect.top + 4 || rect.bottom > pRect.bottom - 4)) return false;
        if (clipsX && (rect.left < pRect.left + 4 || rect.right > pRect.right - 4)) return false;
      } else {
        if (clipsY && (rect.bottom <= pRect.top || rect.top >= pRect.bottom)) return false;
        if (clipsX && (rect.right <= pRect.left || rect.left >= pRect.right)) return false;
      }
    }
    parent = parent.parentElement;
  }

  return true;
}

function isVisibleInScrollAncestors(el: HTMLElement, rect: DOMRect): boolean {
  return checkScrollAncestors(el, rect, false);
}

function isFullyVisibleInScrollAncestors(el: HTMLElement, rect: DOMRect): boolean {
  return checkScrollAncestors(el, rect, true);
}

export interface TaskDepartureSnapshot {
  rect: DOMRect;
  clone: HTMLElement | null;
}

export function findVisibleEntityCard(
  entityId: number,
  attrName: 'data-task-card-id' | 'data-question-card-id' = 'data-task-card-id'
): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const matches = document.querySelectorAll<HTMLElement>(`[${attrName}="${entityId}"]`);
  if (matches.length === 0) return null;
  for (const el of Array.from(matches)) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return matches[0];
}

export function findVisibleTaskCard(taskId: number): HTMLElement | null {
  return findVisibleEntityCard(taskId, 'data-task-card-id');
}

/**
 * Capture synchrone O(1) de la position et d'un clone visuel si la carte est visible à l'écran.
 */
export function captureTaskSnapshot(taskId: number): TaskDepartureSnapshot | null {
  if (typeof document === 'undefined') return null;
  const el = findVisibleTaskCard(taskId);
  if (!el) return null;

  const rect = el.getBoundingClientRect();
  if (!isVisibleInScrollAncestors(el, rect)) return null;

  let clone: HTMLElement | null = null;
  if (!prefersReducedMotion()) {
    clone = el.cloneNode(true) as HTMLElement;
    clone.removeAttribute('data-task-card-id');
    clone.removeAttribute('id');
    clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
    clone.setAttribute('aria-hidden', 'true');
  }
  return { rect, clone };
}

/**
 * Déclenche une onde lumineuse Liquid Glass interne sans double bordure ni reflow forcé.
 */
export function triggerHaloOnElement(el: HTMLElement, _tone: TaskHaloTone = 'accent'): void {
  const prevTimer = haloTimers.get(el);
  if (prevTimer !== undefined) {
    window.clearTimeout(prevTimer);
  }

  const wasActive = el.classList.contains('cdh-task-halo');
  el.classList.add('cdh-task-halo');

  if (wasActive) {
    const haloAnim =
      typeof el.getAnimations === 'function'
        ? el.getAnimations({ subtree: true }).find(
            (anim) => (anim as CSSAnimation).animationName === 'cdh-halo-fade'
          )
        : undefined;

    if (haloAnim) {
      haloAnim.currentTime = 0;
      haloAnim.play();
    } else {
      el.classList.remove('cdh-task-halo');
      window.requestAnimationFrame(() => {
        if (el.isConnected) el.classList.add('cdh-task-halo');
      });
    }
  }

  const durationMs = prefersReducedMotion() ? 920 : 2250;
  const timer = window.setTimeout(() => {
    el.classList.remove('cdh-task-halo');
    haloTimers.delete(el);
  }, durationMs);
  haloTimers.set(el, timer);
}

function triggerEnterOnElement(el: HTMLElement): void {
  if (prefersReducedMotion() || typeof el.animate !== 'function') return;

  enterAnimations.get(el)?.cancel();
  const anim = el.animate(
    [
      { opacity: 0.4, transform: 'translate3d(0, 6px, 0) scale(0.975)' },
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1.012)', offset: 0.45 },
      { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
    ],
    {
      duration: 420,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    }
  );
  enterAnimations.set(el, anim);

  const cleanup = () => {
    if (enterAnimations.get(el) === anim) enterAnimations.delete(el);
  };
  anim.finished.then(cleanup, cleanup);
}

function spawnDepartureGhost(snapshot: TaskDepartureSnapshot): void {
  if (prefersReducedMotion() || !snapshot.clone || typeof document === 'undefined') return;
  const { rect, clone } = snapshot;

  clone.classList.remove('cdh-task-halo');
  clone.classList.add('cdh-task-ghost');
  clone.style.top = `${rect.top}px`;
  clone.style.left = `${rect.left}px`;
  clone.style.width = `${rect.width}px`;
  clone.style.height = `${rect.height}px`;

  document.body.appendChild(clone);

  if (typeof clone.animate === 'function') {
    const anim = clone.animate(
      [
        { opacity: 0.72, transform: 'scale(1)' },
        { opacity: 0, transform: 'scale(0.96)' },
      ],
      {
        duration: 200,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'forwards',
      }
    );
    const removeClone = () => clone.remove();
    anim.finished.then(removeClone, removeClone);
  } else {
    window.setTimeout(() => clone.remove(), 210);
  }
}

function scrollAndPlayAppear(el: HTMLElement, tone: TaskHaloTone): void {
  const rect = el.getBoundingClientRect();
  if (isFullyVisibleInScrollAncestors(el, rect)) {
    triggerEnterOnElement(el);
    triggerHaloOnElement(el, tone);
    return;
  }

  el.scrollIntoView({
    behavior: getScrollBehavior(),
    block: 'center',
    inline: 'center',
  });

  if (prefersReducedMotion()) {
    triggerHaloOnElement(el, tone);
    return;
  }

  const start = performance.now();
  let lastTop = rect.top;
  let lastLeft = rect.left;
  let settledFrames = 0;

  const waitUntilSettled = () => {
    if (!el.isConnected) return;
    const elapsed = performance.now() - start;
    const currentRect = el.getBoundingClientRect();
    const moved =
      Math.abs(currentRect.top - lastTop) > 0.75 ||
      Math.abs(currentRect.left - lastLeft) > 0.75;

    if (!moved && isFullyVisibleInScrollAncestors(el, currentRect)) {
      settledFrames += 1;
    } else {
      settledFrames = 0;
    }

    lastTop = currentRect.top;
    lastLeft = currentRect.left;

    const inView = isVisibleInScrollAncestors(el, currentRect);

    if ((settledFrames >= 2 && inView && elapsed >= 90) || elapsed >= 1200) {
      triggerEnterOnElement(el);
      triggerHaloOnElement(el, tone);
      return;
    }

    window.requestAnimationFrame(waitUntilSettled);
  };

  window.requestAnimationFrame(waitUntilSettled);
}

export interface CreatedTaskBatch {
  ids: number[];
  status: TaskStatus | 'pending';
  propertyId: number | null;
  seq: number;
  tasks?: import('../types').Task[];
}

export interface CreatedQuestionBatch {
  ids: number[];
  seq: number;
}

/**
 * Fait défiler verticalement le conteneur cible (ou la fenêtre si verticalEl est absent)
 * jusqu'à la carte créée, attend la stabilisation des scrolls, puis joue l'onde Liquid Glass.
 */
export function scrollContainersAndHighlightTasks(options: {
  horizontalEl?: HTMLElement | null;
  verticalEl?: HTMLElement | null;
  taskIds: number[];
  entityAttr?: 'data-task-card-id' | 'data-question-card-id';
  tone?: TaskHaloTone;
  targetMode?: 'bottom' | 'first-task';
  stickyTopOffset?: number;
}): void {
  if (typeof window === 'undefined' || options.taskIds.length === 0) return;
  const {
    horizontalEl = null,
    verticalEl = null,
    taskIds,
    entityAttr = 'data-task-card-id',
    tone = 'accent',
    targetMode = 'first-task',
    stickyTopOffset = 12,
  } = options;

  const behavior = getScrollBehavior();
  let didScrollVertical = false;
  let didScrollWindow = false;

  if (verticalEl && verticalEl.scrollHeight > verticalEl.clientHeight + 2) {
    const firstCardEl = targetMode === 'first-task' ? findVisibleEntityCard(taskIds[0], entityAttr) : null;
    if (firstCardEl) {
      const elRect = firstCardEl.getBoundingClientRect();
      const vRect = verticalEl.getBoundingClientRect();
      const isAlreadyVisible =
        elRect.top >= vRect.top + stickyTopOffset &&
        elRect.bottom <= vRect.bottom - 8;

      if (!isAlreadyVisible) {
        const centeredOffset = Math.max(stickyTopOffset, (vRect.height - elRect.height) / 2);
        const targetTop = Math.max(
          0,
          Math.min(
            verticalEl.scrollHeight - verticalEl.clientHeight,
            verticalEl.scrollTop + (elRect.top - vRect.top) - centeredOffset
          )
        );
        if (Math.abs(targetTop - verticalEl.scrollTop) > 2) {
          verticalEl.scrollTo({ top: targetTop, behavior });
          didScrollVertical = true;
        }
      }
    } else if (targetMode === 'bottom') {
      verticalEl.scrollTo({
        top: verticalEl.scrollHeight,
        behavior,
      });
      didScrollVertical = true;
    }
  } else if (!verticalEl) {
    const firstCardEl = findVisibleEntityCard(taskIds[0], entityAttr);
    if (firstCardEl) {
      const rect = firstCardEl.getBoundingClientRect();
      if (!isFullyVisibleInScrollAncestors(firstCardEl, rect)) {
        firstCardEl.scrollIntoView({ behavior, block: 'center', inline: 'nearest' });
        didScrollWindow = true;
      }
    }
  }

  const playHighlights = () => {
    taskIds.forEach((id) => {
      const cardEl = findVisibleEntityCard(id, entityAttr);
      if (cardEl && cardEl.isConnected) {
        triggerEnterOnElement(cardEl);
        triggerHaloOnElement(cardEl, tone);
      }
    });
  };

  if (prefersReducedMotion()) {
    window.requestAnimationFrame(playHighlights);
    return;
  }

  const start = performance.now();
  let lastTop = verticalEl ? verticalEl.scrollTop : window.scrollY;
  let lastLeft = horizontalEl ? horizontalEl.scrollLeft : window.scrollX;
  let settledFrames = 0;
  const needsScroll =
    didScrollVertical ||
    didScrollWindow ||
    (horizontalEl !== null && horizontalEl.scrollWidth > horizontalEl.clientWidth + 2);

  if (!needsScroll) {
    window.requestAnimationFrame(playHighlights);
    return;
  }

  const waitUntilSettled = () => {
    const elapsed = performance.now() - start;
    const curTop = verticalEl ? verticalEl.scrollTop : window.scrollY;
    const curLeft = horizontalEl ? horizontalEl.scrollLeft : window.scrollX;

    const moved = Math.abs(curTop - lastTop) > 0.75 || Math.abs(curLeft - lastLeft) > 0.75;
    if (!moved) {
      settledFrames += 1;
    } else {
      settledFrames = 0;
    }

    lastTop = curTop;
    lastLeft = curLeft;

    const firstEl = findVisibleEntityCard(taskIds[0], entityAttr);
    const isInView = firstEl
      ? isVisibleInScrollAncestors(firstEl, firstEl.getBoundingClientRect())
      : true;

    if ((settledFrames >= 2 && isInView && elapsed >= 80) || elapsed >= 1200) {
      playHighlights();
      return;
    }

    window.requestAnimationFrame(waitUntilSettled);
  };

  window.requestAnimationFrame(waitUntilSettled);
}

export function scheduleTaskMotionFeedback(options: {
  taskId: number;
  tone?: TaskHaloTone;
  mode: TaskTransitionMode;
  snapshot?: TaskDepartureSnapshot | null;
  fallbackSelector?: string | null;
  scrollIfOffscreen?: boolean;
}): void {
  if (typeof window === 'undefined') return;
  const {
    taskId,
    tone = 'accent',
    mode,
    snapshot = null,
    fallbackSelector = null,
    scrollIfOffscreen = mode === 'appear',
  } = options;

  let attempts = 0;
  const runWhenReady = () => {
    attempts += 1;
    const hasOpenModal = !!document.querySelector('[role="dialog"], [role="alertdialog"]');
    const el = findVisibleTaskCard(taskId);

    // Attendre que la modale d'édition/création soit fermée (et que le DOM soit monté) avant de scroller
    if ((hasOpenModal || (mode === 'appear' && !el)) && attempts < 15) {
      window.requestAnimationFrame(runWhenReady);
      return;
    }

    if (!el || mode === 'disappear') {
      if (snapshot) {
        spawnDepartureGhost(snapshot);
      }
      if (fallbackSelector) {
        const fallbackEl = document.querySelector<HTMLElement>(fallbackSelector);
        if (fallbackEl) {
          triggerHaloOnElement(fallbackEl, tone);
        }
      }
      return;
    }

    if (mode === 'appear') {
      if (scrollIfOffscreen) {
        scrollAndPlayAppear(el, tone);
      } else {
        triggerEnterOnElement(el);
        triggerHaloOnElement(el, tone);
      }
      return;
    }

    if (mode === 'move' && snapshot) {
      const prevFlip = flipAnimations.get(el);
      if (prevFlip) {
        prevFlip.cancel();
        flipAnimations.delete(el);
      }

      const nextRect = el.getBoundingClientRect();
      const dx = snapshot.rect.left - nextRect.left;
      const dy = snapshot.rect.top - nextRect.top;
      const sameColumnVerticalMove =
        Math.abs(dx) < 60 && Math.abs(dy) > 3 && Math.abs(dy) < 900;

      if (sameColumnVerticalMove && !prefersReducedMotion() && typeof el.animate === 'function') {
        const anim = el.animate(
          [
            { transform: `translate3d(${dx}px, ${dy}px, 0)` },
            { transform: 'translate3d(0, 0, 0)' },
          ],
          {
            duration: 220,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          }
        );
        flipAnimations.set(el, anim);
        const cleanup = () => {
          if (flipAnimations.get(el) === anim) flipAnimations.delete(el);
        };
        anim.finished.then(cleanup, cleanup);
      } else if (Math.abs(dx) >= 60 || Math.abs(dy) >= 900) {
        spawnDepartureGhost(snapshot);
        triggerEnterOnElement(el);
      }
      triggerHaloOnElement(el, tone);
      return;
    }

    triggerHaloOnElement(el, tone);
  };

  window.requestAnimationFrame(runWhenReady);
}
