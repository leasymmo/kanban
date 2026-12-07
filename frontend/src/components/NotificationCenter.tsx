import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Bell,
  Check,
  CheckCheck,
  HelpCircle,
} from 'lucide-react';
import {
  AppNotification,
  formatRelativeNotificationTime,
} from '../hooks/useNotifications';
import { useAnchoredPopover } from '../hooks/useAnchoredPopover';
import { Avatar } from './ui';

type NotificationFilterTab = 'all' | 'task' | 'question';

export interface NotificationCenterProps {
  notifications: AppNotification[];
  unreadCount: number;
  isLoading?: boolean;
  bellRingTick?: number;
  onMarkAsRead: (id: string) => void;
  onMarkAllAsRead: () => void;
  onRefresh?: () => void;
  onSelectNotification: (notification: AppNotification) => void;
  onViewMyTasks: () => void;
  onViewQuestions: () => void;
}

/**
 * Centre de notifications Liquid Glass (Prototype 1 — Popover à onglets « Toutes / Tâches / Questions »).
 * Intégré à la barre de menu via un bouton cloche 34×34px avec badge compteur `tabular-nums`.
 */
export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  notifications,
  unreadCount,
  isLoading = false,
  bellRingTick = 0,
  onMarkAsRead,
  onMarkAllAsRead,
  onRefresh,
  onSelectNotification,
  onViewMyTasks,
  onViewQuestions,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<NotificationFilterTab>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [isRinging, setIsRinging] = useState(false);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const handleClose = useCallback(() => setIsOpen(false), []);

  const popoverStyle = useAnchoredPopover({
    isOpen,
    onClose: handleClose,
    triggerRef,
    popoverRef,
    width: 396,
    preferredPlacement: 'below',
    align: 'right',
    minSpaceNeeded: 280,
    gap: 8,
    viewportPadding: 12,
  });

  useEffect(() => {
    if (bellRingTick <= 0) return;
    setIsRinging(true);
    const timer = window.setTimeout(() => setIsRinging(false), 560);
    return () => window.clearTimeout(timer);
  }, [bellRingTick]);

  const handleToggleOpen = () => {
    setIsOpen((prev) => {
      const next = !prev;
      if (next) {
        onRefresh?.();
      }
      return next;
    });
  };

  const counts = useMemo(() => {
    let tasks = 0;
    let questions = 0;
    for (const n of notifications) {
      if (n.type === 'task') tasks++;
      else questions++;
    }
    return {
      all: notifications.length,
      task: tasks,
      question: questions,
    };
  }, [notifications]);

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (unreadOnly && !n.isUnread) return false;
      if (activeTab !== 'all' && n.type !== activeTab) return false;
      return true;
    });
  }, [notifications, activeTab, unreadOnly]);

  const badgeText = unreadCount > 9 ? '9+' : String(unreadCount);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggleOpen}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} non lue${unreadCount > 1 ? 's' : ''})`
            : 'Notifications'
        }
        title={
          unreadCount > 0
            ? `${unreadCount} notification${unreadCount > 1 ? 's' : ''} non lue${unreadCount > 1 ? 's' : ''}`
            : 'Notifications'
        }
        className={`relative w-[34px] h-[34px] rounded-full flex items-center justify-center transition-all active:scale-95 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] ${
          isOpen
            ? 'bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)] ring-1 ring-[var(--cdh-accent)]/35'
            : 'bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)]'
        } ${isRinging ? 'cdh-bell-ringing' : ''}`}
      >
        <Bell className="w-4 h-4 shrink-0" strokeWidth={2} aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            key={unreadCount}
            aria-hidden="true"
            className="cdh-badge-pop absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[var(--cdh-danger-accent)] text-white text-[10px] font-bold tabular-nums leading-none flex items-center justify-center border-2 border-[var(--cdh-surface-card-hover)] shadow-xs pointer-events-none"
          >
            {badgeText}
          </span>
        )}
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Centre de notifications"
            style={popoverStyle}
            className="fixed z-50 cdh-glass-overlay rounded-cdh-xl overflow-hidden flex flex-col max-h-[min(78dvh,500px)] animate-fade-in"
          >
            {/* En-tête + Segmented Control (Prototype 1) */}
            <div className="px-3.5 pt-3 pb-2.5 border-b border-[var(--cdh-border-hairline)] space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-[14px] font-bold tracking-[-0.01em] text-[var(--cdh-text-primary)]">
                    Notifications
                  </h2>
                  {unreadCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold tabular-nums bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)]">
                      {unreadCount} non lue{unreadCount > 1 ? 's' : ''}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  disabled={unreadCount === 0}
                  onClick={onMarkAllAsRead}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-cdh-sm text-[11.5px] font-semibold text-[var(--cdh-accent)] hover:bg-[var(--cdh-accent-soft)] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                  <span>Tout marquer lu</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div
                  role="tablist"
                  aria-label="Filtrer les notifications par type"
                  className="inline-flex items-center p-[3px] rounded-cdh-md bg-[var(--cdh-surface-control)] gap-0.5"
                >
                  {(
                    [
                      { id: 'all', label: 'Toutes', count: counts.all },
                      { id: 'task', label: 'Tâches', count: counts.task },
                      { id: 'question', label: 'Questions', count: counts.question },
                    ] as const
                  ).map((tab) => {
                    const isSelected = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        onClick={() => setActiveTab(tab.id)}
                        className={`h-[26px] px-2.5 rounded-[7px] text-[11.5px] font-semibold tabular-nums transition-colors cursor-pointer inline-flex items-center gap-1 ${
                          isSelected
                            ? 'bg-[var(--cdh-surface-card-hover)] text-[var(--cdh-text-primary)] shadow-cdh-card'
                            : 'text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)]'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className="text-[10.5px] opacity-75">({tab.count})</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  aria-pressed={unreadOnly}
                  onClick={() => setUnreadOnly((v) => !v)}
                  className={`h-[26px] px-2.5 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                    unreadOnly
                      ? 'bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)] border-[var(--cdh-accent)]/30'
                      : 'border-[var(--cdh-border-hairline)] text-[var(--cdh-text-secondary)] hover:bg-[var(--cdh-surface-control)]'
                  }`}
                >
                  Non lues
                </button>
              </div>
            </div>

            {/* Flux de notifications scrollable */}
            <div className="flex-1 overflow-y-auto overscroll-contain p-2 space-y-1">
              {isLoading && notifications.length === 0 ? (
                <div className="space-y-2 p-1" aria-busy="true" aria-label="Chargement des notifications">
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2.5 p-2.5 rounded-cdh-md bg-[var(--cdh-surface-control)] animate-pulse"
                    >
                      <div className="w-8 h-8 rounded-full bg-[var(--cdh-surface-control-hover)] shrink-0" />
                      <div className="flex-1 space-y-1.5">
                        <div className="h-3 w-2/3 rounded bg-[var(--cdh-surface-control-hover)]" />
                        <div className="h-3 w-full rounded bg-[var(--cdh-surface-control-hover)]" />
                        <div className="h-2.5 w-1/2 rounded bg-[var(--cdh-surface-control-hover)]" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : filteredNotifications.length === 0 ? (
                <div className="py-9 px-5 text-center flex flex-col items-center gap-2">
                  <div className="w-10 h-10 rounded-full bg-[var(--cdh-surface-control)] text-[var(--cdh-text-tertiary)] flex items-center justify-center">
                    <Check className="w-5 h-5" strokeWidth={2} aria-hidden="true" />
                  </div>
                  <p className="text-[13px] font-bold text-[var(--cdh-text-primary)]">
                    {unreadOnly ? 'Aucune alerte non lue' : 'Tout est à jour'}
                  </p>
                  <p className="text-[12px] text-[var(--cdh-text-secondary)] max-w-[240px] text-pretty">
                    {unreadOnly
                      ? 'Toutes les notifications de cette catégorie ont déjà été consultées.'
                      : 'Aucune nouvelle tâche attribuée ni nouvelle question pour le moment.'}
                  </p>
                  {(unreadOnly || activeTab !== 'all') && (
                    <button
                      type="button"
                      onClick={() => {
                        setUnreadOnly(false);
                        setActiveTab('all');
                      }}
                      className="mt-1 px-3 py-1.5 rounded-cdh-md bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] text-[11.5px] font-semibold text-[var(--cdh-text-primary)] transition-colors cursor-pointer"
                    >
                      Tout afficher
                    </button>
                  )}
                </div>
              ) : (
                filteredNotifications.map((n) => (
                  <div
                    key={n.id}
                    className={`group relative flex items-start gap-2.5 p-2.5 rounded-cdh-lg border transition-colors ${
                      n.isUnread
                        ? 'bg-[var(--cdh-accent-soft)] border-[var(--cdh-accent)]/20 hover:bg-[var(--cdh-accent-soft)]'
                        : 'border-transparent hover:bg-[var(--cdh-surface-control)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onMarkAsRead(n.id);
                        setIsOpen(false);
                        onSelectNotification(n);
                      }}
                      className="flex-1 min-w-0 flex items-start gap-2.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)] rounded-cdh-md"
                    >
                      {/* Avatar émetteur + mini pastille type */}
                      <div className="relative shrink-0 mt-0.5">
                        <Avatar
                          initials={n.actorInitials}
                          name={n.actorName}
                          color={n.actorColor}
                          src={n.actorAvatarUrl}
                          size="md"
                        />
                        <span
                          aria-hidden="true"
                          className={`absolute -right-0.5 -bottom-0.5 w-4 h-4 rounded-full flex items-center justify-center text-white border-2 border-[var(--cdh-surface-popover)] ${
                            n.type === 'task' ? 'bg-[var(--cdh-accent)]' : 'bg-[var(--cdh-secondary)]'
                          }`}
                        >
                          {n.type === 'task' ? (
                            <Check className="w-2.5 h-2.5" strokeWidth={3} />
                          ) : (
                            <HelpCircle className="w-2.5 h-2.5" strokeWidth={2.75} />
                          )}
                        </span>
                      </div>

                      {/* Contenu principal */}
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-[var(--cdh-text-primary)] truncate">
                            {n.actorName}
                          </span>
                          <span className="font-mono text-[10.5px] tabular-nums text-[var(--cdh-text-tertiary)] shrink-0">
                            {formatRelativeNotificationTime(n.timestamp)}
                          </span>
                        </div>

                        <p className="text-[12.5px] font-semibold leading-snug text-[var(--cdh-text-primary)] line-clamp-2 break-words">
                          {n.title}
                        </p>

                        <p className="text-[11.5px] text-[var(--cdh-text-secondary)] truncate">
                          {n.subtitle}
                        </p>

                        <div className="flex items-center flex-wrap gap-1.5 pt-0.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold ${
                              n.type === 'task'
                                ? 'bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)]'
                                : 'bg-[var(--cdh-secondary-soft)] text-[var(--cdh-secondary)]'
                            }`}
                          >
                            {n.type === 'task' ? 'Tâche attribuée' : 'Question posée'}
                          </span>

                          {n.propertyName && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[var(--cdh-surface-control)] text-[var(--cdh-text-secondary)] max-w-[140px] truncate">
                              <span
                                aria-hidden="true"
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: n.propertyColor || '#007AFF' }}
                              />
                              <span className="truncate">{n.propertyName}</span>
                            </span>
                          )}

                          {n.type === 'question' && n.isTargetedToMe && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[var(--cdh-warning-soft)] text-[var(--cdh-warning)]">
                              Pour vous
                            </span>
                          )}

                          {n.statusLabel && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[var(--cdh-surface-control)] text-[var(--cdh-text-secondary)]">
                              {n.statusLabel}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    {/* Point bleu non lu + bouton rapide Marquer lu */}
                    <div className="flex flex-col items-end justify-between self-stretch shrink-0 pl-0.5">
                      {n.isUnread ? (
                        <>
                          <span
                            aria-label="Notification non lue"
                            className="w-2 h-2 rounded-full bg-[var(--cdh-accent)] mt-1.5"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onMarkAsRead(n.id);
                            }}
                            aria-label={`Marquer « ${n.title} » comme lue`}
                            title="Marquer comme lue"
                            className="opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 px-1.5 py-0.5 rounded-cdh-xs bg-[var(--cdh-surface-card)] hover:bg-[var(--cdh-surface-card-hover)] text-[10px] font-semibold text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)] shadow-xs transition-opacity cursor-pointer"
                          >
                            Lu
                          </button>
                        </>
                      ) : (
                        <span className="w-2" />
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Pied du Popover : accès directs */}
            <div className="px-3 py-2 border-t border-[var(--cdh-border-hairline)] bg-[var(--cdh-surface-chrome)] flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onViewMyTasks();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-cdh-sm bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] text-[11.5px] font-semibold text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)] transition-colors cursor-pointer"
              >
                <span>Voir mes tâches</span>
                <ArrowRight className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onViewQuestions();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-cdh-sm bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] text-[11.5px] font-semibold text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)] transition-colors cursor-pointer"
              >
                <span>Voir les questions</span>
                <ArrowRight className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
