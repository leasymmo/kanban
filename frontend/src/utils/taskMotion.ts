import { Task, TaskStatus } from '../types';

export type TaskHaloTone = 'accent';
type TaskTransitionMode = 'appear' | 'move' | 'update' | 'disappear';
export type EntityCardAttr = 'data-task-card-id' | 'data-question-card-id';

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

interface WaitForScrollSettleOptions {
  readPosition: () => { x: number; y: number };
  isReadyToFinish?: (elapsedMs: number, pos: { x: number; y: number }) => boolean;
  isConnected?: () => boolean;
  minDurationMs?: number;
  maxDurationMs?: number;
  onSettled: () => void;
  onCleanup?: () => void;
}

/**
 * Attend la stabilisation d'un scroll (horizontal, vertical ou fenêtre) sur 2 frames consécutives,
 * ou jusqu'au plafond `maxDurationMs`, avant de déclencher le callback.
 */
function waitForScrollSettle({
  readPosition,
  isReadyToFinish,
  isConnected,
  minDurationMs = 80,
  maxDurationMs = 1200,
  onSettled,
  onCleanup,
}: WaitForScrollSettleOptions): () => void {
  const start = performance.now();
  let last = readPosition();
  let settledFrames = 0;
  let rafId = 0;
  let cancelled = false;

  const step = () => {
    if (cancelled) return;
    if (isConnected && !isConnected()) {
      onCleanup?.();
      return;
    }

    const elapsed = performance.now() - start;
    const cur = readPosition();
    const moved = Math.abs(cur.x - last.x) > 0.75 || Math.abs(cur.y - last.y) > 0.75;
    settledFrames = moved ? 0 : settledFrames + 1;
    last = cur;

    const ready = isReadyToFinish ? isReadyToFinish(elapsed, cur) : true;
    if ((settledFrames >= 2 && ready && elapsed >= minDurationMs) || elapsed >= maxDurationMs) {
      onSettled();
      return;
    }

    rafId = window.requestAnimationFrame(step);
  };

  rafId = window.requestAnimationFrame(step);
  return () => {
    cancelled = true;
    window.cancelAnimationFrame(rafId);
    onCleanup?.();
  };
}

/**
 * Fait défiler un conteneur horizontal (ex: rail Kanban mobile) jusqu'à centrer `targetEl`,
 * en désactivant temporairement `scroll-snap-type` pour éviter les conflits natifs,
 * puis exécute `onSettled` une fois le conteneur à l'écran.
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

  const restoreSnap = () => {
    container.style.scrollSnapType = prevSnap;
  };

  if (prefersReducedMotion()) {
    const rafId = window.requestAnimationFrame(() => {
      restoreSnap();
      onSettled();
    });
    return () => {
      restoreSnap();
      window.cancelAnimationFrame(rafId);
    };
  }

  return waitForScrollSettle({
    readPosition: () => ({ x: container.scrollLeft, y: 0 }),
    isReadyToFinish: (elapsed, pos) => Math.abs(pos.x - targetLeft) <= 4 || elapsed >= 120,
    minDurationMs: 0,
    maxDurationMs: 750,
    onSettled: () => {
      restoreSnap();
      onSettled();
    },
    onCleanup: restoreSnap,
  });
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
  attrName: EntityCardAttr = 'data-task-card-id'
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

function playAppearHighlight(el: HTMLElement, tone: TaskHaloTone): void {
  triggerEnterOnElement(el);
  triggerHaloOnElement(el, tone);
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
    playAppearHighlight(el, tone);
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

  waitForScrollSettle({
    readPosition: () => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top };
    },
    isConnected: () => el.isConnected,
    isReadyToFinish: () => isVisibleInScrollAncestors(el, el.getBoundingClientRect()),
    minDurationMs: 90,
    maxDurationMs: 1200,
    onSettled: () => playAppearHighlight(el, tone),
  });
}

export interface CreatedEntityBatch {
  ids: number[];
  seq: number;
}

export interface CreatedTaskBatch extends CreatedEntityBatch {
  status: TaskStatus | 'pending';
  propertyId: number | null;
  tasks?: Task[];
}

export interface CreatedQuestionBatch extends CreatedEntityBatch {}

/**
 * Fait défiler verticalement le conteneur cible (ou la fenêtre si verticalEl est absent)
 * jusqu'à la carte ancre créée, attend la stabilisation des scrolls, puis joue l'onde Liquid Glass.
 */
export function scrollContainersAndHighlightTasks(options: {
  horizontalEl?: HTMLElement | null;
  verticalEl?: HTMLElement | null;
  taskIds: number[];
  entityAttr?: EntityCardAttr;
  tone?: TaskHaloTone;
  stickyTopOffset?: number;
}): void {
  if (typeof window === 'undefined' || options.taskIds.length === 0) return;
  const {
    horizontalEl = null,
    verticalEl = null,
    taskIds,
    entityAttr = 'data-task-card-id',
    tone = 'accent',
    stickyTopOffset = 12,
  } = options;

  const behavior = getScrollBehavior();
  const firstCardEl = findVisibleEntityCard(taskIds[0], entityAttr);
  let didScrollVertical = false;
  let didScrollWindow = false;

  if (verticalEl && verticalEl.scrollHeight > verticalEl.clientHeight + 2 && firstCardEl) {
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
  } else if (!verticalEl && firstCardEl) {
    const rect = firstCardEl.getBoundingClientRect();
    if (!isFullyVisibleInScrollAncestors(firstCardEl, rect)) {
      firstCardEl.scrollIntoView({ behavior, block: 'center', inline: 'nearest' });
      didScrollWindow = true;
    }
  }

  const playHighlights = () => {
    taskIds.forEach((id) => {
      const cardEl = findVisibleEntityCard(id, entityAttr);
      if (cardEl && cardEl.isConnected) {
        playAppearHighlight(cardEl, tone);
      }
    });
  };

  const needsScroll =
    didScrollVertical ||
    didScrollWindow ||
    (horizontalEl !== null && horizontalEl.scrollWidth > horizontalEl.clientWidth + 2);

  if (prefersReducedMotion() || !needsScroll) {
    window.requestAnimationFrame(playHighlights);
    return;
  }

  waitForScrollSettle({
    readPosition: () => ({
      x: horizontalEl ? horizontalEl.scrollLeft : window.scrollX,
      y: verticalEl ? verticalEl.scrollTop : window.scrollY,
    }),
    isReadyToFinish: () => {
      const targetEl = findVisibleEntityCard(taskIds[0], entityAttr);
      return targetEl ? isVisibleInScrollAncestors(targetEl, targetEl.getBoundingClientRect()) : true;
    },
    minDurationMs: 80,
    maxDurationMs: 1200,
    onSettled: playHighlights,
  });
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
        playAppearHighlight(el, tone);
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
