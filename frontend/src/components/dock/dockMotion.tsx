import React, { useEffect, useLayoutEffect, useRef } from 'react';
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
