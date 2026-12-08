import React, { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

export interface AutoResizeTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Empêche l'insertion de sauts de ligne (idéal pour les titres multi-lignes par retour à la ligne visuel). */
  singleLine?: boolean;
  /** En mode singleLine, action déclenchée sur Entrée : 'blur' retire le focus, 'submit' soumet le formulaire parent. */
  enterAction?: 'blur' | 'submit' | 'ignore';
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
      ...rest
    },
    forwardedRef
  ) => {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);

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

    const syncHeight = useCallback(() => {
      const el = innerRef.current;
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }, []);

    useLayoutEffect(() => {
      syncHeight();
    }, [value, syncHeight]);

    useEffect(() => {
      const el = innerRef.current;
      if (!el || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        syncHeight();
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, [syncHeight]);

    const handleChange: React.ChangeEventHandler<HTMLTextAreaElement> = (e) => {
      if (singleLine && /[\r\n]/.test(e.target.value)) {
        const cleaned = e.target.value.replace(/[\r\n]+/g, ' ');
        e.target.value = cleaned;
      }
      onChange?.(e);
    };

    const handleKeyDown: React.KeyboardEventHandler<HTMLTextAreaElement> = (e) => {
      if (singleLine && e.key === 'Enter') {
        e.preventDefault();
        if (enterAction === 'blur') {
          e.currentTarget.blur();
        } else if (enterAction === 'submit') {
          e.currentTarget.form?.requestSubmit();
        }
      }
      onKeyDown?.(e);
    };

    return (
      <textarea
        ref={setRefs}
        rows={rows}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        className={`resize-none overflow-hidden ${className}`.trim()}
        {...rest}
      />
    );
  }
);

AutoResizeTextarea.displayName = 'AutoResizeTextarea';
