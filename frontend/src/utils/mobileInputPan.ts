const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password']);

interface ActivePanState {
  input: HTMLInputElement;
  startX: number;
  startY: number;
  startOffset: number;
  baseMaxScroll: number;
  axis: 'x' | 'y' | null;
  lastX: number;
  lastTime: number;
  velocityPxPerMs: number;
}

const momentumRafs = new WeakMap<HTMLInputElement, number>();
const virtualOffsets = new WeakMap<HTMLInputElement, number>();
let measureCanvasCtx: CanvasRenderingContext2D | null = null;

function isModalTextInput(target: EventTarget | null): target is HTMLInputElement {
  if (!(target instanceof HTMLInputElement)) return false;
  if (target.disabled) return false;
  if (!TEXT_INPUT_TYPES.has(target.type)) return false;
  return !!target.closest('[role="dialog"], [role="alertdialog"]');
}

function getBaseMaxScroll(input: HTMLInputElement): number {
  const prevIndent = input.style.textIndent;
  if (prevIndent) input.style.textIndent = '';
  const max = Math.max(0, input.scrollWidth - input.clientWidth);
  if (prevIndent) input.style.textIndent = prevIndent;
  return max;
}

function applyHorizontalOffset(input: HTMLInputElement, offset: number, maxScroll: number): void {
  const clamped = Math.max(0, Math.min(maxScroll, offset));
  input.scrollLeft = clamped;

  // Fallback pour navigateurs mobiles (ex: WebKit non focalisé) qui ignorent scrollLeft hors focus
  if (clamped > 2 && input.scrollLeft === 0) {
    virtualOffsets.set(input, clamped);
    input.style.textIndent = `-${clamped}px`;
  } else {
    virtualOffsets.delete(input);
    if (input.style.textIndent) {
      input.style.textIndent = '';
    }
  }
}

function clearVirtualOffset(input: HTMLInputElement): number {
  const saved = virtualOffsets.get(input) ?? 0;
  virtualOffsets.delete(input);
  if (input.style.textIndent) {
    input.style.textIndent = '';
  }
  return saved;
}

function cancelMomentum(input: HTMLInputElement): void {
  const raf = momentumRafs.get(input);
  if (raf !== undefined) {
    window.cancelAnimationFrame(raf);
    momentumRafs.delete(input);
  }
}

export function measureInputCaretX(input: HTMLInputElement, caretIndex: number): number {
  if (caretIndex >= input.value.length) {
    return input.scrollWidth;
  }
  if (caretIndex <= 0) {
    return 0;
  }

  const style = window.getComputedStyle(input);
  const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;

  if (!measureCanvasCtx && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    measureCanvasCtx = canvas.getContext('2d');
  }
  if (!measureCanvasCtx) {
    return (caretIndex / Math.max(1, input.value.length)) * input.scrollWidth;
  }

  measureCanvasCtx.font =
    style.font || `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const textBeforeCaret = input.value.slice(0, caretIndex);
  return paddingLeft + measureCanvasCtx.measureText(textBeforeCaret).width;
}

/**
 * Ramène automatiquement le défilement horizontal du champ sur le curseur lorsque l'utilisateur
 * reprend la frappe après avoir fait défiler le texte vers la gauche pour le relire.
 */
export function ensureInputCaretVisible(input: HTMLInputElement): void {
  clearVirtualOffset(input);
  const maxScroll = Math.max(0, input.scrollWidth - input.clientWidth);
  if (maxScroll <= 1) return;

  const caretIndex = input.selectionEnd ?? input.value.length;
  const caretX = measureInputCaretX(input, caretIndex);
  const visibleLeft = input.scrollLeft;
  const visibleRight = visibleLeft + input.clientWidth;

  if (caretIndex >= input.value.length) {
    if (caretX > visibleRight - 12 || visibleLeft < maxScroll - 2) {
      input.scrollLeft = maxScroll;
    }
    return;
  }

  if (caretX > visibleRight - 12) {
    input.scrollLeft = Math.min(maxScroll, Math.max(0, caretX - input.clientWidth + 24));
  } else if (caretX < visibleLeft + 12) {
    input.scrollLeft = Math.max(0, caretX - 24);
  }
}

/**
 * Active sur toutes les modales le glissement horizontal au doigt dans les champs texte
 * qui dépassent la largeur de l'écran, ainsi que le retour automatique au curseur à la frappe.
 */
export function installModalInputHorizontalSwipe(): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return () => {};
  }

  let active: ActivePanState | null = null;

  const onTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) {
      active = null;
      return;
    }
    if (!isModalTextInput(e.target)) return;

    const input = e.target;
    cancelMomentum(input);
    const baseMaxScroll = getBaseMaxScroll(input);
    if (baseMaxScroll <= 2) return;

    const touch = e.touches[0];
    const startOffset = virtualOffsets.get(input) ?? input.scrollLeft;

    active = {
      input,
      startX: touch.clientX,
      startY: touch.clientY,
      startOffset,
      baseMaxScroll,
      axis: null,
      lastX: touch.clientX,
      lastTime: performance.now(),
      velocityPxPerMs: 0,
    };
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!active || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - active.startX;
    const dy = touch.clientY - active.startY;

    if (active.axis === null) {
      if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
      active.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }

    if (active.axis !== 'x') return;
    if (e.cancelable) e.preventDefault();

    const now = performance.now();
    const dt = Math.max(1, now - active.lastTime);
    active.velocityPxPerMs = (touch.clientX - active.lastX) / dt;
    active.lastX = touch.clientX;
    active.lastTime = now;

    applyHorizontalOffset(
      active.input,
      active.startOffset - dx,
      active.baseMaxScroll
    );
  };

  const onTouchEnd = () => {
    if (!active) return;
    const { input, axis, velocityPxPerMs, baseMaxScroll } = active;
    active = null;

    if (axis !== 'x' || Math.abs(velocityPxPerMs) < 0.15) return;

    let v = velocityPxPerMs * 16; // px par frame (~60fps)
    let currentOffset = virtualOffsets.get(input) ?? input.scrollLeft;
    let lastFrame = performance.now();

    const glide = () => {
      if (!input.isConnected) return;
      const now = performance.now();
      const scale = Math.min(2.5, Math.max(0.5, (now - lastFrame) / 16));
      lastFrame = now;

      currentOffset = Math.max(0, Math.min(baseMaxScroll, currentOffset - v * scale));
      applyHorizontalOffset(input, currentOffset, baseMaxScroll);

      v *= Math.pow(0.9, scale);
      if (Math.abs(v) < 0.25 || currentOffset <= 0 || currentOffset >= baseMaxScroll) {
        momentumRafs.delete(input);
        return;
      }
      momentumRafs.set(input, window.requestAnimationFrame(glide));
    };

    momentumRafs.set(input, window.requestAnimationFrame(glide));
  };

  const onFocusIn = (e: FocusEvent) => {
    if (!isModalTextInput(e.target)) return;
    const input = e.target;
    cancelMomentum(input);
    const savedOffset = clearVirtualOffset(input);
    if (savedOffset > 0) {
      window.requestAnimationFrame(() => {
        if (input.isConnected) {
          input.scrollLeft = savedOffset;
        }
      });
    }
  };

  const onInput = (e: Event) => {
    if (!isModalTextInput(e.target)) return;
    const input = e.target;
    cancelMomentum(input);
    window.requestAnimationFrame(() => {
      if (input.isConnected) {
        ensureInputCaretVisible(input);
      }
    });
  };

  document.addEventListener('touchstart', onTouchStart, { passive: true });
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  document.addEventListener('touchend', onTouchEnd, { passive: true });
  document.addEventListener('touchcancel', onTouchEnd, { passive: true });
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('input', onInput);

  return () => {
    document.removeEventListener('touchstart', onTouchStart);
    document.removeEventListener('touchmove', onTouchMove);
    document.removeEventListener('touchend', onTouchEnd);
    document.removeEventListener('touchcancel', onTouchEnd);
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('input', onInput);
  };
}
