import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';

gsap.registerPlugin(useGSAP);

export const DOCK_EASE = 'power3.out';

/**
 * Rayon lumineux périmétrique Magic UI réservé exclusivement aux états actifs
 * de l'assistant vocal (dictée en cours ou analyse IA).
 */
export const DockBorderBeam: React.FC<{
  active: boolean;
  colorFrom?: string;
  colorTo?: string;
  durationSec?: number;
}> = ({
  active,
  colorFrom = '#ef4444',
  colorTo = '#f59e0b',
  durationSec = 2.1,
}) => {
  if (!active) return null;
  return (
    <span
      className="cdh-border-beam-track"
      style={
        {
          '--beam-from': colorFrom,
          '--beam-to': colorTo,
          '--beam-dur': `${durationSec}s`,
        } as React.CSSProperties
      }
      aria-hidden="true"
    >
      <span className="cdh-border-beam-runner" />
    </span>
  );
};

/**
 * Crossfade vertical flouté (Rare UI AiStatus) avec option shimmer pour l'état Analyse.
 */
export const BlurredTextSwap: React.FC<{
  text: string;
  shimmer?: boolean;
  className?: string;
}> = ({ text, shimmer = false, className = '' }) => {
  const spanRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo(
      el,
      { y: 6, opacity: 0, filter: 'blur(4px)' },
      { y: 0, opacity: 1, filter: 'blur(0px)', duration: 0.24, ease: DOCK_EASE, clearProps: 'filter,transform' }
    );
  }, [text]);

  return (
    <span
      ref={spanRef}
      className={`inline-block ${shimmer ? 'cdh-ai-shimmer' : ''} ${className}`}
    >
      {text}
    </span>
  );
};

/**
 * Égaliseur acoustique réactif lors de l'enregistrement vocal.
 */
export const VoiceEqualizer: React.FC<{ active: boolean; color?: string }> = ({
  active,
  color = '#ef4444',
}) => {
  const heights = [0.55, 0.92, 0.68, 1.0, 0.48];
  const delays = [0, 120, 240, 80, 180];
  return (
    <span className="inline-flex h-4 items-center gap-[2.5px] shrink-0" aria-hidden="true">
      {heights.map((h, i) => (
        <span
          key={i}
          className={active ? 'cdh-voice-bar w-[2.5px] rounded-full' : 'w-[2.5px] rounded-full'}
          style={{
            height: `${Math.round(h * 14)}px`,
            backgroundColor: color,
            animationDelay: `${delays[i]}ms`,
          }}
        />
      ))}
    </span>
  );
};

/**
 * Attraction magnétique douce du pointeur sur les cibles desktop (React Bits Magnet).
 * Désactivée sur écrans tactiles ou si prefers-reduced-motion est actif.
 */
export function useMagnetElement(strength = 0.26, maxOffset = 4.5, disabled = false) {
  const ref = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || disabled) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (window.matchMedia?.('(pointer: coarse)').matches) return;

    const xTo = gsap.quickTo(el, 'x', { duration: 0.34, ease: 'power3.out' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.34, ease: 'power3.out' });

    const handleMove = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      const dx = (e.clientX - (rect.left + rect.width / 2)) * strength;
      const dy = (e.clientY - (rect.top + rect.height / 2)) * strength;
      xTo(Math.max(-maxOffset, Math.min(maxOffset, dx)));
      yTo(Math.max(-maxOffset, Math.min(maxOffset, dy)));
    };

    const handleLeave = () => {
      xTo(0);
      yTo(0);
    };

    el.addEventListener('mousemove', handleMove);
    el.addEventListener('mouseleave', handleLeave);
    return () => {
      el.removeEventListener('mousemove', handleMove);
      el.removeEventListener('mouseleave', handleLeave);
    };
  }, [strength, maxOffset, disabled]);

  return ref;
}

/**
 * Mesure les dimensions avant/après changement de DOM et anime physiquement
 * l'étirement ou la contraction de la capsule Noyau Cristal avec GSAP.
 */
export function useLivingCapsule(
  containerRef: React.RefObject<HTMLElement | null>,
  deps: React.DependencyList,
  isDesktop: boolean,
  options?: { duration?: number; ease?: string }
) {
  const prevBoxRef = useRef<{ w: number; h: number; isDesktop: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    gsap.killTweensOf(el, 'width,height,scale');
    gsap.set(el, { clearProps: 'width,height' });
    const nextW = el.offsetWidth;
    const nextH = el.offsetHeight;

    const prev = prevBoxRef.current;
    prevBoxRef.current = { w: nextW, h: nextH, isDesktop };

    if (!prev || reduceMotion || prev.isDesktop !== isDesktop) {
      if (!reduceMotion && prev && prev.isDesktop !== isDesktop) {
        gsap.fromTo(
          el,
          { opacity: 0.45, scale: 0.92 },
          { opacity: 1, scale: 1, duration: 0.26, ease: DOCK_EASE, clearProps: 'opacity,transform' }
        );
      }
      return;
    }

    if (Math.abs(prev.w - nextW) < 1.5 && Math.abs(prev.h - nextH) < 1.5) return;

    gsap.fromTo(
      el,
      { width: prev.w, height: prev.h },
      {
        width: nextW,
        height: nextH,
        duration: options?.duration ?? 0.42,
        ease: options?.ease ?? 'power3.out',
        clearProps: 'width,height',
        onUpdate: () => {
          prevBoxRef.current = { w: el.offsetWidth, h: el.offsetHeight, isDesktop };
        },
        onComplete: () => {
          prevBoxRef.current = { w: nextW, h: nextH, isDesktop };
        },
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, isDesktop]);
}

export type DockTabKey = 'tasks' | 'questions' | 'meeting';
export const DOCK_TAB_ORDER: readonly DockTabKey[] = ['tasks', 'questions', 'meeting'];

function resolvePageBackdropColor(): string {
  const bodyBg = window.getComputedStyle(document.body).backgroundColor;
  if (bodyBg && bodyBg !== 'rgba(0, 0, 0, 0)' && bodyBg !== 'transparent') {
    return bodyBg;
  }
  return document.documentElement.getAttribute('data-theme') === 'dark' ? '#0f172a' : '#f8fafc';
}

function syncScrollOffsets(source: HTMLElement, clone: HTMLElement): void {
  const srcNodes = source.querySelectorAll<HTMLElement>('*');
  const dstNodes = clone.querySelectorAll<HTMLElement>('*');
  const len = Math.min(srcNodes.length, dstNodes.length);
  for (let i = 0; i < len; i++) {
    const s = srcNodes[i];
    const d = dstNodes[i];
    if (s.scrollTop > 0) d.scrollTop = s.scrollTop;
    if (s.scrollLeft > 0) d.scrollLeft = s.scrollLeft;
  }
}

/**
 * Option 3 · Transition Prisme 3D sur mobile (< 1024px) lors du changement d'onglet :
 * l'écran sortant recule en profondeur (rotateY ±6.5°, scale 0.90) dans un calque éphémère
 * pendant que la nouvelle vue entre au premier plan (340 ms), puis nettoie toute transformation.
 */
export function usePrismTabStage(activeTab: DockTabKey) {
  const stageRef = useRef<HTMLElement>(null);
  const activeTabRef = useRef<DockTabKey>(activeTab);
  activeTabRef.current = activeTab;
  const pendingRef = useRef<{ dir: 1 | -1; bgColor: string } | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  const prepareTabChange = useCallback((nextTab: DockTabKey) => {
    const currentTab = activeTabRef.current;
    if (nextTab === currentTab) return;
    if (typeof window === 'undefined' || window.innerWidth >= 1024) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const stageEl = stageRef.current;
    if (!stageEl) return;

    cleanupRef.current?.();

    const dir: 1 | -1 =
      DOCK_TAB_ORDER.indexOf(nextTab) > DOCK_TAB_ORDER.indexOf(currentTab) ? 1 : -1;
    const rect = stageEl.getBoundingClientRect();
    const headerEl = document.querySelector('header');
    const headerBottom = headerEl ? Math.max(0, headerEl.getBoundingClientRect().bottom) : 0;
    const bgColor = resolvePageBackdropColor();

    const ghostWrap = document.createElement('div');
    ghostWrap.setAttribute('aria-hidden', 'true');
    Object.assign(ghostWrap.style, {
      position: 'fixed',
      left: '0px',
      right: '0px',
      top: `${headerBottom}px`,
      bottom: '0px',
      overflow: 'hidden',
      pointerEvents: 'none',
      zIndex: '25',
      perspective: '950px',
    });

    const clone = stageEl.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    Object.assign(clone.style, {
      width: `${rect.width}px`,
      minHeight: `${rect.height}px`,
      margin: `${rect.top - headerBottom}px auto 0`,
      backgroundColor: bgColor,
      transformOrigin: 'center center',
      willChange: 'transform, opacity',
    });

    ghostWrap.appendChild(clone);
    document.body.appendChild(ghostWrap);
    syncScrollOffsets(stageEl, clone);

    if (window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }

    const outTween = gsap.to(clone, {
      x: dir * -110,
      rotateY: dir * 6.5,
      scale: 0.9,
      opacity: 0.22,
      duration: 0.32,
      ease: 'power2.out',
    });

    const cleanup = () => {
      outTween.kill();
      gsap.killTweensOf(stageEl);
      gsap.set(stageEl, {
        clearProps:
          'transform,opacity,boxShadow,transformPerspective,backgroundColor,willChange,position,zIndex',
      });
      ghostWrap.remove();
      if (cleanupRef.current === cleanup) {
        cleanupRef.current = null;
      }
    };

    cleanupRef.current = cleanup;
    pendingRef.current = { dir, bgColor };
  }, []);

  useLayoutEffect(() => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending) return;

    const stageEl = stageRef.current;
    if (!stageEl) {
      cleanupRef.current?.();
      return;
    }

    const { dir, bgColor } = pending;
    const travelX = Math.min(window.innerWidth * 0.88, 380);
    const shadow =
      dir > 0
        ? '-18px 0 36px rgba(15, 23, 42, 0.16)'
        : '18px 0 36px rgba(15, 23, 42, 0.16)';

    const inTween = gsap.fromTo(
      stageEl,
      {
        position: 'relative',
        zIndex: 28,
        x: dir * travelX,
        rotateY: dir * -4,
        scale: 0.985,
        opacity: 0.94,
        transformPerspective: 950,
        backgroundColor: bgColor,
        boxShadow: shadow,
        willChange: 'transform, opacity',
      },
      {
        x: 0,
        rotateY: 0,
        scale: 1,
        opacity: 1,
        boxShadow: '0 0 0 rgba(0, 0, 0, 0)',
        duration: 0.34,
        ease: 'power3.out',
        clearProps:
          'transform,opacity,boxShadow,transformPerspective,backgroundColor,willChange,position,zIndex',
        onComplete: () => {
          cleanupRef.current?.();
        },
      }
    );

    return () => {
      inTween.kill();
    };
  }, [activeTab]);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
    };
  }, []);

  return { stageRef, prepareTabChange };
}
