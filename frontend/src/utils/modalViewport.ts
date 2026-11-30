export interface VisualViewportMetrics {
  vvTop: number;
  vvHeight: number;
  keyboardBottom: number;
  isKeyboardLikelyOpen: boolean;
}

export interface ScrollableContainerBox {
  clientHeight: number;
  scrollHeight: number;
  scrollTop: number;
  getBoundingClientRect: () => Pick<DOMRect, 'top' | 'bottom' | 'height'>;
  scrollTo: (options: ScrollToOptions) => void;
}

export interface ScrollTargetField {
  getBoundingClientRect: () => Pick<DOMRect, 'top' | 'bottom' | 'height' | 'width'>;
}

/**
 * Classes Tailwind partagées pour positionner les overlays modaux exactement dans le visualViewport
 * (au-dessus du clavier virtuel mobile, même lorsque iOS Safari décale vv.offsetTop).
 */
export const MODAL_BACKDROP_VIEWPORT_CLASS =
  'pt-[var(--cdh-vv-top,0px)] pb-[var(--cdh-vv-bottom,0px)] sm:px-4 sm:pt-[max(1rem,var(--cdh-vv-top,0px))] sm:pb-[max(1rem,var(--cdh-vv-bottom,0px))]';

export const MODAL_SHEET_MAX_HEIGHT_CLASS =
  'max-h-[min(92dvh,calc(var(--cdh-vv-height,100dvh)-16px))] sm:max-h-[min(90dvh,calc(var(--cdh-vv-height,100dvh)-32px))]';

export const MODAL_FORM_BODY_CLASS =
  'p-4 sm:px-5 sm:py-4 space-y-3 overflow-y-auto overflow-x-hidden flex-1 min-w-0';

export const MODAL_FORM_FOOTER_CLASS =
  'px-4 sm:px-5 py-3 pb-[max(0.75rem,var(--cdh-modal-safe-bottom,env(safe-area-inset-bottom)))] sm:py-3 bg-[var(--cdh-surface-control)] border-t border-[var(--cdh-border-hairline)] shrink-0';

export function computeVisualViewportMetrics(params: {
  layoutHeight: number;
  vvHeight: number;
  vvOffsetTop: number;
}): VisualViewportMetrics {
  const layoutHeight = Math.max(0, Math.round(params.layoutHeight));
  const vvTop = Math.max(0, Math.round(params.vvOffsetTop));
  const vvHeight = Math.max(0, Math.round(params.vvHeight));
  const keyboardBottom = Math.max(0, layoutHeight - (vvTop + vvHeight));
  const isKeyboardLikelyOpen = layoutHeight - vvHeight > 80 || keyboardBottom > 40;

  return {
    vvTop,
    vvHeight,
    keyboardBottom,
    isKeyboardLikelyOpen,
  };
}

export function syncModalVisualViewportVars(
  dialogEl: HTMLElement | null,
  rootStyle: CSSStyleDeclaration = document.documentElement.style
): VisualViewportMetrics | null {
  const vv = window.visualViewport;
  if (!vv) return null;

  const backdropEl = dialogEl?.parentElement;
  const isFixedBackdrop =
    backdropEl instanceof HTMLElement && window.getComputedStyle(backdropEl).position === 'fixed';
  const layoutHeight =
    isFixedBackdrop && backdropEl.clientHeight > 0 ? backdropEl.clientHeight : window.innerHeight;

  const metrics = computeVisualViewportMetrics({
    layoutHeight,
    vvHeight: vv.height,
    vvOffsetTop: vv.offsetTop,
  });

  rootStyle.setProperty('--cdh-vv-top', `${metrics.vvTop}px`);
  rootStyle.setProperty('--cdh-vv-bottom', `${metrics.keyboardBottom}px`);
  rootStyle.setProperty('--cdh-vv-height', `${metrics.vvHeight}px`);

  // Lorsque le clavier recouvre le bas de l'écran, la modale ne touche plus la barre Home :
  // libérer la safe-area du footer redonne de l'espace vertical au formulaire.
  if (metrics.isKeyboardLikelyOpen) {
    rootStyle.setProperty('--cdh-modal-safe-bottom', '0px');
  } else {
    rootStyle.removeProperty('--cdh-modal-safe-bottom');
  }

  return metrics;
}

export function clearModalVisualViewportVars(
  rootStyle: CSSStyleDeclaration = document.documentElement.style
): void {
  rootStyle.removeProperty('--cdh-vv-top');
  rootStyle.removeProperty('--cdh-vv-bottom');
  rootStyle.removeProperty('--cdh-vv-height');
  rootStyle.removeProperty('--cdh-modal-safe-bottom');
}

export function collectScrollableAncestors(
  element: HTMLElement,
  boundary: HTMLElement
): HTMLElement[] {
  if (!boundary.contains(element)) return [];

  const ancestors: HTMLElement[] = [];
  let cursor: HTMLElement | null = element.parentElement;

  while (cursor) {
    const style = window.getComputedStyle(cursor);
    const isScrollableY =
      (style.overflowY === 'auto' || style.overflowY === 'scroll' || style.overflowY === 'overlay') &&
      cursor.scrollHeight > cursor.clientHeight + 2;
    if (isScrollableY) {
      ancestors.push(cursor);
    }
    if (cursor === boundary) break;
    cursor = cursor.parentElement;
  }

  return ancestors;
}

/**
 * Fait défiler de l'intérieur vers l'extérieur chaque conteneur scrollable ancêtre
 * (ex: liste interne des sous-tâches puis corps de la modale) en projetant le décalage
 * cumulé afin de garantir la visibilité complète du champ actif même avec scroll fluide asynchrone.
 */
export function scrollFieldAcrossContainers(
  field: ScrollTargetField,
  containers: readonly ScrollableContainerBox[],
  options: { behavior?: ScrollBehavior } = {}
): number {
  const initialRect = field.getBoundingClientRect();
  if (initialRect.width === 0 && initialRect.height === 0) return 0;

  let simTop = initialRect.top;
  let simBottom = initialRect.bottom;
  const fieldHeight = initialRect.height;
  const behavior = options.behavior ?? 'smooth';
  let scrolledCount = 0;

  for (const container of containers) {
    if (container.scrollHeight <= container.clientHeight + 2) continue;

    const containerRect = container.getBoundingClientRect();
    if (containerRect.height <= 0) continue;

    const topPad = Math.min(12, Math.floor(containerRect.height * 0.15));
    const bottomPad = Math.min(16, Math.floor(containerRect.height * 0.2));
    const canFitComfortably = fieldHeight + topPad + bottomPad < containerRect.height;

    const isOutOfComfortZone = canFitComfortably
      ? simTop < containerRect.top + topPad || simBottom > containerRect.bottom - bottomPad
      : simBottom > containerRect.bottom - bottomPad || simTop > containerRect.top + topPad;

    if (!isOutOfComfortZone) continue;

    const currentScrollTop = container.scrollTop;
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const offsetInContainer = simTop - containerRect.top + currentScrollTop;

    const desiredTop = canFitComfortably
      ? offsetInContainer - (containerRect.height - fieldHeight) / 2
      : offsetInContainer + fieldHeight - (containerRect.height - bottomPad);

    const targetTop = Math.min(maxScrollTop, Math.max(0, desiredTop));
    const deltaY = targetTop - currentScrollTop;

    if (Math.abs(deltaY) > 1) {
      container.scrollTo({
        top: targetTop,
        behavior,
      });
      simTop -= deltaY;
      simBottom -= deltaY;
      scrolledCount += 1;
    }
  }

  return scrolledCount;
}
