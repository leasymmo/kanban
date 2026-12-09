import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  clearModalVisualViewportVars,
  collectScrollableAncestors,
  scrollFieldAcrossContainers,
  syncModalVisualViewportVars,
} from '../utils/modalViewport';

let openModalCounter = 0;
let lockedScrollX = 0;
let lockedScrollY = 0;
let previousHtmlOverscroll = '';
let activeScrollLockHandler: (() => void) | null = null;
const modalStack: symbol[] = [];

const SCROLL_KEYS = new Set([
  ' ',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'ArrowUp',
  'ArrowDown',
]);

const FIRST_FIELD_SELECTOR = [
  'input:not([disabled]):not([type="hidden"])',
  'textarea:not([disabled])',
  'select:not([disabled])',
].join(', ');

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

interface UseModalDialogOptions {
  isOpen: boolean;
  onClose: () => void;
  canClose?: boolean;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
}

/**
 * Gère l'accessibilité et l'ergonomie d'une modale :
 * - Fermeture via Échap (strictement sur la modale au sommet de la pile)
 * - Verrouillage du scroll du body (compatible modales empilées)
 * - Focus initial à l'ouverture, piège Tab/Shift+Tab interne et restauration du focus à la fermeture
 */
export function useModalDialog<T extends HTMLElement = HTMLDivElement>({
  isOpen,
  onClose,
  canClose = true,
  initialFocusRef,
}: UseModalDialogOptions) {
  const dialogRef = useRef<T>(null);
  const onCloseRef = useRef(onClose);
  const canCloseRef = useRef(canClose);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
    canCloseRef.current = canClose;
  });

  useEffect(() => {
    if (!isOpen) return;

    const modalToken = Symbol('modal');
    modalStack.push(modalToken);
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialogElSnapshot = dialogRef.current;

    if (openModalCounter === 0) {
      lockedScrollX = window.scrollX;
      lockedScrollY = window.scrollY;
      previousHtmlOverscroll = document.documentElement.style.overscrollBehavior;
      document.documentElement.style.overscrollBehavior = 'none';

      // Conserver la scrollbar et le contexte sticky intacts pour éviter tout saut de largeur/position
      activeScrollLockHandler = () => {
        if (window.scrollX !== lockedScrollX || window.scrollY !== lockedScrollY) {
          window.scrollTo({ left: lockedScrollX, top: lockedScrollY, behavior: 'instant' as ScrollBehavior });
        }
      };
      window.addEventListener('scroll', activeScrollLockHandler, { passive: true });
    }
    openModalCounter += 1;

    const rafId = window.requestAnimationFrame(() => {
      const dialogEl = dialogRef.current;
      if (!dialogEl) return;
      if (dialogEl.contains(document.activeElement) && document.activeElement !== dialogEl) {
        return;
      }
      const target = initialFocusRef?.current;
      if (target && document.contains(target)) {
        target.focus({ preventScroll: true });
        return;
      }
      const firstField = dialogEl.querySelector<HTMLElement>(FIRST_FIELD_SELECTOR);
      if (firstField) {
        firstField.focus({ preventScroll: true });
        return;
      }
      const firstFocusable = dialogEl.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      if (firstFocusable) {
        firstFocusable.focus({ preventScroll: true });
      } else {
        dialogEl.focus({ preventScroll: true });
      }
    });

    let focusScrollTimers: number[] = [];
    let focusScrollRaf: number | null = null;
    let pendingImmediateScroll = false;
    let focusedFieldEl: HTMLElement | null = null;
    let focusedFieldHeight = 0;

    const clearFocusScrollTimers = () => {
      for (const timerId of focusScrollTimers) {
        window.clearTimeout(timerId);
      }
      focusScrollTimers = [];
    };

    const isTopModal = () => modalStack[modalStack.length - 1] === modalToken;

    const scrollFocusedFieldInModal = (immediate = false) => {
      const dialogEl = dialogRef.current;
      const activeEl = document.activeElement;
      if (
        !dialogEl ||
        !(activeEl instanceof HTMLElement) ||
        !dialogEl.contains(activeEl) ||
        !activeEl.matches('input, textarea, select')
      ) {
        return;
      }

      const scrollableAncestors = collectScrollableAncestors(activeEl, dialogEl);
      if (scrollableAncestors.length === 0) return;

      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      scrollFieldAcrossContainers(activeEl, scrollableAncestors, {
        behavior: reduceMotion || immediate ? 'auto' : 'smooth',
      });
    };

    const scheduleFocusScroll = (immediate = false) => {
      pendingImmediateScroll = pendingImmediateScroll || immediate;
      if (focusScrollRaf !== null) return;
      focusScrollRaf = window.requestAnimationFrame(() => {
        focusScrollRaf = null;
        const useImmediate = pendingImmediateScroll;
        pendingImmediateScroll = false;
        scrollFocusedFieldInModal(useImmediate);
      });
    };

    const syncVisualViewport = () => {
      if (!isTopModal()) return;
      syncModalVisualViewportVars(dialogRef.current);

      const dialogEl = dialogRef.current;
      const activeEl = document.activeElement;
      if (
        dialogEl &&
        activeEl instanceof HTMLElement &&
        dialogEl.contains(activeEl) &&
        activeEl.matches('input, textarea, select')
      ) {
        scheduleFocusScroll(true);
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (!isTopModal()) return;
      const target = e.target;
      if (!(target instanceof HTMLElement) || !target.matches('input, textarea, select')) return;

      focusedFieldEl = target;
      focusedFieldHeight = target.offsetHeight;

      scheduleFocusScroll(false);
      clearFocusScrollTimers();
      // Re-vérifier à mi-course et après la fin de l'animation du clavier virtuel mobile (iOS/Android)
      focusScrollTimers.push(
        window.setTimeout(() => scheduleFocusScroll(true), 140),
        window.setTimeout(() => scheduleFocusScroll(true), 360)
      );
    };

    const handleFieldInput = (e: Event) => {
      if (!isTopModal()) return;
      const target = e.target;
      if (!(target instanceof HTMLTextAreaElement)) return;
      const nextHeight = target.offsetHeight;
      if (target === focusedFieldEl && nextHeight === focusedFieldHeight) return;
      focusedFieldEl = target;
      focusedFieldHeight = nextHeight;
      scheduleFocusScroll(true);
    };

    const mutationObserver =
      typeof MutationObserver !== 'undefined' && dialogElSnapshot
        ? new MutationObserver(() => {
            if (!isTopModal()) return;
            const dialogEl = dialogRef.current;
            const activeEl = document.activeElement;
            if (
              dialogEl &&
              activeEl instanceof HTMLElement &&
              dialogEl.contains(activeEl) &&
              activeEl.matches('input, textarea, select')
            ) {
              scheduleFocusScroll(true);
            }
          })
        : null;

    if (mutationObserver && dialogElSnapshot) {
      mutationObserver.observe(dialogElSnapshot, { childList: true, subtree: true });
    }

    syncVisualViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncVisualViewport);
    vv?.addEventListener('scroll', syncVisualViewport);
    window.addEventListener('resize', syncVisualViewport);
    dialogElSnapshot?.addEventListener('focusin', handleFocusIn);
    dialogElSnapshot?.addEventListener('input', handleFieldInput);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopModal()) return;

      if (e.key === 'Escape') {
        if (canCloseRef.current) {
          e.preventDefault();
          e.stopImmediatePropagation();
          onCloseRef.current();
        }
        return;
      }

      if (SCROLL_KEYS.has(e.key)) {
        const target = e.target as HTMLElement | null;
        const isEditable =
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement ||
          Boolean(target?.isContentEditable);
        const dialogEl = dialogRef.current;

        if (!isEditable && (!dialogEl || !target || !dialogEl.contains(target))) {
          e.preventDefault();
          return;
        }
        // Dans la modale sur un bouton/conteneur non scrollable, empêcher le scroll fenêtre
        if (!isEditable && target && dialogEl) {
          let node: HTMLElement | null = target;
          let hasInternalScroller = false;
          while (node && node !== dialogEl.parentElement) {
            if (node.scrollHeight > node.clientHeight + 2) {
              const st = window.getComputedStyle(node);
              if (st.overflowY === 'auto' || st.overflowY === 'scroll') {
                hasInternalScroller = true;
                break;
              }
            }
            node = node.parentElement;
          }
          if (!hasInternalScroller) {
            e.preventDefault();
          }
        }
      }

      if (e.key !== 'Tab') return;
      const dialogEl = dialogRef.current;
      if (!dialogEl) return;

      const focusables = Array.from(dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.getClientRects().length > 0 || el === document.activeElement
      );

      if (focusables.length === 0) {
        e.preventDefault();
        dialogEl.focus({ preventScroll: true });
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !dialogEl.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialogEl.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    const handleBackgroundScroll = (e: WheelEvent | TouchEvent) => {
      if (!isTopModal()) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const dialogEl = dialogRef.current;
      if (dialogEl && dialogEl.contains(target)) return;
      if (target.closest('.cdh-glass-overlay, [role="listbox"]')) return;
      e.preventDefault();
    };

    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('wheel', handleBackgroundScroll, { passive: false });
    document.addEventListener('touchmove', handleBackgroundScroll, { passive: false });

    return () => {
      const idx = modalStack.lastIndexOf(modalToken);
      if (idx !== -1) modalStack.splice(idx, 1);

      window.cancelAnimationFrame(rafId);
      if (focusScrollRaf !== null) {
        window.cancelAnimationFrame(focusScrollRaf);
      }
      clearFocusScrollTimers();
      mutationObserver?.disconnect();
      vv?.removeEventListener('resize', syncVisualViewport);
      vv?.removeEventListener('scroll', syncVisualViewport);
      window.removeEventListener('resize', syncVisualViewport);
      dialogElSnapshot?.removeEventListener('focusin', handleFocusIn);
      dialogElSnapshot?.removeEventListener('input', handleFieldInput);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('wheel', handleBackgroundScroll);
      document.removeEventListener('touchmove', handleBackgroundScroll);

      openModalCounter = Math.max(0, openModalCounter - 1);
      if (openModalCounter === 0) {
        if (activeScrollLockHandler) {
          window.removeEventListener('scroll', activeScrollLockHandler);
          activeScrollLockHandler = null;
        }
        document.documentElement.style.overscrollBehavior = previousHtmlOverscroll;
        clearModalVisualViewportVars();
      }
      if (opener && document.contains(opener)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [isOpen, initialFocusRef]);

  return dialogRef;
}
