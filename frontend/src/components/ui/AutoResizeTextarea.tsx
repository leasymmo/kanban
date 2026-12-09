import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

export interface AutoResizeTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Empêche l'insertion de sauts de ligne (idéal pour les titres multi-lignes par retour à la ligne visuel). */
  singleLine?: boolean;
  /** En mode singleLine, action déclenchée sur Entrée : 'blur' retire le focus, 'submit' soumet le formulaire parent. */
  enterAction?: 'blur' | 'submit' | 'ignore';
}

const SUPPORTS_CSS_FIELD_SIZING =
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('field-sizing', 'content');

const observedWidths = new Map<HTMLTextAreaElement, number>();
let sharedResizeObserver: ResizeObserver | null = null;

function getSharedResizeObserver(): ResizeObserver | null {
  if (typeof ResizeObserver === 'undefined') return null;
  if (!sharedResizeObserver) {
    sharedResizeObserver = new ResizeObserver((entries) => {
      const resized: HTMLTextAreaElement[] = [];
      for (const entry of entries) {
        const el = entry.target as HTMLTextAreaElement;
        const nextWidth = Math.round(entry.contentRect.width);
        const prevWidth = observedWidths.get(el);
        if (prevWidth !== nextWidth) {
          observedWidths.set(el, nextWidth);
          resized.push(el);
        }
      }
      if (resized.length === 0) return;

      // Passe 1 : réinitialiser les hauteurs en groupe avant toute lecture layout
      for (const el of resized) {
        el.style.height = 'auto';
      }
      // Passe 2 : lire scrollHeight en groupe puis appliquer
      const heights = resized.map((el) => el.scrollHeight);
      for (let i = 0; i < resized.length; i += 1) {
        resized[i].style.height = `${heights[i]}px`;
      }
    });
  }
  return sharedResizeObserver;
}

/**
 * Zone de texte dont la hauteur s'ajuste automatiquement au contenu saisi (desktop et mobile).
 */
export const AutoResizeTextarea = React.forwardRef<HTMLTextAreaElement, AutoResizeTextareaProps>(
  (
    {
      value,
      onChange,
      onKeyDown,
      singleLine = false,
      enterAction = 'ignore',
      rows = 1,
      className = '',
      style,
      ...rest
    },
    forwardedRef
  ) => {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);
    const useNativeFieldSizing = SUPPORTS_CSS_FIELD_SIZING && rows === 1;

    const setRefs = useCallback(
      (el: HTMLTextAreaElement | null) => {
        innerRef.current = el;
        if (typeof forwardedRef === 'function') {
          forwardedRef(el);
        } else if (forwardedRef) {
          forwardedRef.current = el;
        }
      },
      [forwardedRef]
    );

    useLayoutEffect(() => {
      if (useNativeFieldSizing) return;
      const el = innerRef.current;
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }, [value, useNativeFieldSizing]);

    useEffect(() => {
      if (useNativeFieldSizing) return;
      const el = innerRef.current;
      const observer = getSharedResizeObserver();
      if (!el || !observer) return;
      observedWidths.set(el, Math.round(el.clientWidth));
      observer.observe(el);
      return () => {
        observer.unobserve(el);
        observedWidths.delete(el);
      };
    }, [useNativeFieldSizing]);

    const handleChange: React.ChangeEventHandler<HTMLTextAreaElement> = (e) => {
      if (singleLine && /[\r\n]/.test(e.target.value)) {
        const cleaned = e.target.value.replace(/[\r\n]+/g, ' ');
        e.target.value = cleaned;
      }
      onChange?.(e);
    };

    const handleKeyDown: React.KeyboardEventHandler<HTMLTextAreaElement> = (e) => {
      if (singleLine && e.key === 'Enter') {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        if (enterAction === 'blur') {
          e.currentTarget.blur();
        } else if (enterAction === 'submit') {
          e.currentTarget.form?.requestSubmit();
        }
      }
      onKeyDown?.(e);
    };

    const mergedStyle: React.CSSProperties | undefined = useNativeFieldSizing
      ? ({ fieldSizing: 'content', ...style } as React.CSSProperties)
      : style;

    return (
      <textarea
        ref={setRefs}
        rows={rows}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        style={mergedStyle}
        className={`resize-none overflow-hidden ${className}`.trim()}
        {...rest}
      />
    );
  }
);

AutoResizeTextarea.displayName = 'AutoResizeTextarea';
