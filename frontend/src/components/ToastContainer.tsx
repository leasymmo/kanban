import React from 'react';
import { CheckCircle2, AlertCircle, Info, RotateCcw, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
  action?: ToastAction;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
  hasBottomDock?: boolean;
}

const TOAST_STYLES: Record<
  ToastType,
  { iconColor: string; textColor: string; border: string; icon: React.ReactNode; role: 'status' | 'alert' }
> = {
  success: {
    iconColor: 'text-[var(--cdh-success)]/85',
    textColor: 'text-[var(--cdh-text-secondary)]',
    border: 'border-[var(--cdh-border-hairline)]',
    icon: <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />,
    role: 'status'
  },
  error: {
    iconColor: 'text-[var(--cdh-danger)]',
    textColor: 'text-[var(--cdh-text-primary)]',
    border: 'border-[var(--cdh-danger-accent)]/25',
    icon: <AlertCircle className="w-3.5 h-3.5" strokeWidth={2} />,
    role: 'alert'
  },
  info: {
    iconColor: 'text-[var(--cdh-info)]/85',
    textColor: 'text-[var(--cdh-text-secondary)]',
    border: 'border-[var(--cdh-border-hairline)]',
    icon: <Info className="w-3.5 h-3.5" strokeWidth={2} />,
    role: 'status'
  }
};

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  onDismiss,
  hasBottomDock = false
}) => {
  if (toasts.length === 0) return null;

  return (
    <div
      className={`fixed z-[60] ${
        hasBottomDock
          ? 'bottom-[max(4.75rem,calc(4.15rem+env(safe-area-inset-bottom)))] sm:bottom-[4.75rem]'
          : 'bottom-[max(0.875rem,env(safe-area-inset-bottom))] sm:bottom-4'
      } left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-5 w-max max-w-[calc(100vw-2rem)] sm:max-w-xs flex flex-col items-center sm:items-end gap-1.5 pointer-events-none`}
    >
      {toasts.map((toast, idx) => {
        const style = TOAST_STYLES[toast.type];
        const depth = toasts.length - 1 - idx;
        const stackScale = Math.max(0.92, 1 - depth * 0.03);
        const stackOpacity = Math.max(0.76, 1 - depth * 0.12);
        return (
          <div
            key={toast.id}
            role={style.role}
            aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
            aria-atomic="true"
            style={{
              transform: `scale(${stackScale})`,
              opacity: stackOpacity,
              transformOrigin: 'bottom center',
            }}
            className={`pointer-events-auto bg-[var(--cdh-surface-chrome)] backdrop-blur-md border ${style.border} shadow-[var(--cdh-shadow-card)] rounded-2xl px-3 py-1.5 flex items-center gap-2 max-w-full cdh-toast-enter transition-[transform,opacity] duration-200 motion-reduce:transition-none`}
          >
            <span className={`flex items-center justify-center shrink-0 ${style.iconColor}`} aria-hidden="true">
              {style.icon}
            </span>
            <p className={`text-[12px] font-medium leading-snug ${style.textColor} min-w-0 break-words`}>
              {toast.message}
            </p>
            {toast.action && (
              <button
                type="button"
                onClick={() => {
                  toast.action?.onClick();
                  onDismiss(toast.id);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--cdh-accent-soft)] hover:bg-[var(--cdh-accent)] text-[var(--cdh-accent)] hover:text-white text-[11px] font-semibold shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)]"
              >
                <RotateCcw className="w-2.5 h-2.5" strokeWidth={2.25} />
                <span>{toast.action.label}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Fermer la notification"
              className="p-1 -mr-1 flex items-center justify-center rounded-full cursor-pointer shrink-0 transition-opacity active:scale-95 text-[var(--cdh-text-tertiary)] opacity-60 hover:opacity-100 hover:text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)]"
            >
              <X className="w-3 h-3" strokeWidth={2} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
