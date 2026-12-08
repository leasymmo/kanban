import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Building2,
  Calendar,
  CheckSquare,
  Columns3,
  CornerDownLeft,
  HelpCircle,
  List,
  Lock,
  Moon,
  Plus,
  Search,
  Settings,
  Shield,
  Sun,
  UserCheck,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Sprint, Task, User } from '../types';
import { TaskViewMode } from '../utils/cookies';
import { formatAssigneesSummary, getTaskAssignees } from '../utils/assignees';
import { useModalDialog } from '../hooks/useModalDialog';
import { Avatar } from './ui';

interface CommandPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User | null;
  users: User[];
  sprints: Sprint[];
  currentSprintId: number | null;
  loadedTasks: Task[];
  activeTab: 'tasks' | 'questions' | 'meeting';
  taskViewMode: TaskViewMode;
  theme: 'light' | 'dark';
  soundEnabled: boolean;
  canWrite: boolean;
  isReadOnly: boolean;
  onChangeTab: (tab: 'tasks' | 'questions' | 'meeting') => void;
  onChangeViewMode: (mode: TaskViewMode) => void;
  onSelectSprint: (sprintId: number) => void;
  onFilterByAssignee: (filter: 'me' | 'all' | number) => void;
  onCreateTask: () => void;
  onCreateQuestion: () => void;
  onOpenTask: (task: Task) => void;
  onToggleTheme: () => void;
  onToggleSound: () => void;
  onOpenSettings: () => void;
  onOpenAdminPanel?: () => void;
  onOpenCloseSprintModal?: () => void;
}

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords?: string;
  icon: React.ReactNode;
  active?: boolean;
  onSelect: () => void;
}

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/**
 * Palette de commandes clavier desktop (⌘K / Ctrl+K) Liquid Glass.
 */
export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  users,
  sprints,
  currentSprintId,
  loadedTasks,
  activeTab,
  taskViewMode,
  theme,
  soundEnabled,
  canWrite,
  isReadOnly,
  onChangeTab,
  onChangeViewMode,
  onSelectSprint,
  onFilterByAssignee,
  onCreateTask,
  onCreateQuestion,
  onOpenTask,
  onToggleTheme,
  onToggleSound,
  onOpenSettings,
  onOpenAdminPanel,
  onOpenCloseSprintModal,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const dialogRef = useModalDialog<HTMLDivElement>({
    isOpen,
    onClose,
    initialFocusRef: inputRef,
  });

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
    }
  }, [isOpen]);

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];

    if (canWrite && !isReadOnly) {
      items.push(
        {
          id: 'act-new-task',
          group: 'Actions rapides',
          label: 'Créer une tâche',
          hint: 'Raccourci N',
          keywords: 'nouvelle tache ajouter add',
          icon: <Plus className="w-4 h-4 text-[var(--cdh-accent)]" strokeWidth={2.2} />,
          onSelect: () => {
            onClose();
            onCreateTask();
          },
        },
        {
          id: 'act-new-question',
          group: 'Actions rapides',
          label: 'Poser une question',
          hint: 'Raccourci Q',
          keywords: 'nouvelle question ajouter',
          icon: <HelpCircle className="w-4 h-4 text-[var(--cdh-accent)]" strokeWidth={2.1} />,
          onSelect: () => {
            onClose();
            onCreateQuestion();
          },
        }
      );
    }

    items.push(
      {
        id: 'nav-tasks',
        group: 'Navigation',
        label: 'Aller à l’onglet Tâches',
        hint: activeTab === 'tasks' ? 'Actif' : undefined,
        keywords: 'kanban board taches',
        icon: <CheckSquare className="w-4 h-4" strokeWidth={2} />,
        active: activeTab === 'tasks',
        onSelect: () => {
          onChangeTab('tasks');
          onClose();
        },
      },
      {
        id: 'nav-questions',
        group: 'Navigation',
        label: 'Aller à l’onglet Questions',
        hint: activeTab === 'questions' ? 'Actif' : undefined,
        keywords: 'questions decisions',
        icon: <HelpCircle className="w-4 h-4" strokeWidth={2} />,
        active: activeTab === 'questions',
        onSelect: () => {
          onChangeTab('questions');
          onClose();
        },
      },
      {
        id: 'nav-meeting',
        group: 'Navigation',
        label: 'Aller à la Vue Réunion',
        hint: activeTab === 'meeting' ? 'Actif' : undefined,
        keywords: 'reunion point hebdo retro',
        icon: <Users className="w-4 h-4" strokeWidth={2} />,
        active: activeTab === 'meeting',
        onSelect: () => {
          onChangeTab('meeting');
          onClose();
        },
      },
      {
        id: 'view-kanban',
        group: 'Navigation',
        label: 'Vue Kanban (par statut)',
        hint: taskViewMode === 'kanban' ? 'Actif' : undefined,
        keywords: 'colonnes statuts kanban',
        icon: <Columns3 className="w-4 h-4" strokeWidth={2} />,
        active: activeTab === 'tasks' && taskViewMode === 'kanban',
        onSelect: () => {
          onChangeTab('tasks');
          onChangeViewMode('kanban');
          onClose();
        },
      },
      {
        id: 'view-property',
        group: 'Navigation',
        label: 'Vue Par logement',
        hint: taskViewMode === 'property' ? 'Actif' : undefined,
        keywords: 'hebergement appartement maison bien',
        icon: <Building2 className="w-4 h-4" strokeWidth={2} />,
        active: activeTab === 'tasks' && taskViewMode === 'property',
        onSelect: () => {
          onChangeTab('tasks');
          onChangeViewMode('property');
          onClose();
        },
      },
      {
        id: 'view-list',
        group: 'Navigation',
        label: 'Vue Tableau (liste globale)',
        hint: taskViewMode === 'list' ? 'Actif' : undefined,
        keywords: 'liste tableau table tri',
        icon: <List className="w-4 h-4" strokeWidth={2} />,
        active: activeTab === 'tasks' && taskViewMode === 'list',
        onSelect: () => {
          onChangeTab('tasks');
          onChangeViewMode('list');
          onClose();
        },
      }
    );

    items.push(
      {
        id: 'filter-me',
        group: 'Filtrer par associé',
        label: 'Afficher uniquement mes tâches',
        keywords: 'moi mes taches filtre',
        icon: <UserCheck className="w-4 h-4 text-[var(--cdh-accent)]" strokeWidth={2} />,
        onSelect: () => {
          onChangeTab('tasks');
          onFilterByAssignee('me');
          onClose();
        },
      },
      {
        id: 'filter-all',
        group: 'Filtrer par associé',
        label: 'Afficher les tâches de tous les associés',
        keywords: 'tous associes equipe filtre',
        icon: <Users className="w-4 h-4" strokeWidth={2} />,
        onSelect: () => {
          onChangeTab('tasks');
          onFilterByAssignee('all');
          onClose();
        },
      }
    );

    users
      .filter((u) => u.role !== 'read' && u.id !== currentUser?.id)
      .forEach((u) => {
        items.push({
          id: `filter-user-${u.id}`,
          group: 'Filtrer par associé',
          label: `Tâches de ${u.name}`,
          keywords: `${u.name} associe filtre`,
          icon: (
            <Avatar
              initials={u.initials}
              color={u.avatar_color || '#007AFF'}
              src={u.avatar_url}
              size="xs"
            />
          ),
          onSelect: () => {
            onChangeTab('tasks');
            onFilterByAssignee(u.id);
            onClose();
          },
        });
      });

    items.push(
      {
        id: 'pref-theme',
        group: 'Préférences',
        label: theme === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre',
        keywords: 'theme dark light clair sombre apparence',
        icon: theme === 'dark' ? <Sun className="w-4 h-4" strokeWidth={2} /> : <Moon className="w-4 h-4" strokeWidth={2} />,
        onSelect: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: 'pref-sound',
        group: 'Préférences',
        label: soundEnabled ? 'Couper les sons de l’interface' : 'Activer les sons de l’interface',
        hint: soundEnabled ? 'Activé' : 'Coupé',
        keywords: 'audio mute volume son soie eau',
        icon: soundEnabled ? <Volume2 className="w-4 h-4" strokeWidth={2} /> : <VolumeX className="w-4 h-4" strokeWidth={2} />,
        onSelect: () => {
          onToggleSound();
          onClose();
        },
      },
      {
        id: 'pref-settings',
        group: 'Préférences',
        label: 'Ouvrir Paramètres & profil',
        keywords: 'avatar photo reglages parametres audio',
        icon: <Settings className="w-4 h-4" strokeWidth={2} />,
        onSelect: () => {
          onClose();
          onOpenSettings();
        },
      }
    );

    if (currentUser?.role === 'admin' && onOpenAdminPanel) {
      items.push({
        id: 'pref-admin',
        group: 'Préférences',
        label: 'Ouvrir Administration',
        keywords: 'admin associes logements sprints',
        icon: <Shield className="w-4 h-4 text-[var(--cdh-secondary)]" strokeWidth={2} />,
        onSelect: () => {
          onClose();
          onOpenAdminPanel();
        },
      });
    }

    if (onOpenCloseSprintModal && canWrite && !isReadOnly) {
      items.push({
        id: 'sprint-close',
        group: 'Préférences',
        label: 'Clôturer le sprint et passer au suivant',
        keywords: 'cloture fermer sprint point suivant reunion',
        icon: <ArrowRight className="w-4 h-4 text-[var(--cdh-success)]" strokeWidth={2} />,
        onSelect: () => {
          onClose();
          onOpenCloseSprintModal();
        },
      });
    }

    sprints.slice(0, 8).forEach((sp) => {
      items.push({
        id: `sprint-${sp.id}`,
        group: 'Sprints',
        label: sp.name,
        hint: sp.id === currentSprintId ? 'Actuel' : sp.status === 'closed' ? 'Clôturé' : 'Ouvert',
        keywords: `sprint point ${sp.number} ${sp.name}`,
        icon:
          sp.status === 'closed' ? (
            <Lock className="w-3.5 h-3.5 text-[var(--cdh-text-tertiary)]" strokeWidth={2} />
          ) : (
            <Calendar className="w-3.5 h-3.5 text-[var(--cdh-accent)]" strokeWidth={2} />
          ),
        active: sp.id === currentSprintId,
        onSelect: () => {
          onSelectSprint(sp.id);
          onClose();
        },
      });
    });

    loadedTasks.forEach((task) => {
      const assignees = getTaskAssignees(task, users);
      const assigneeNames = assignees.map((a) => a.name).join(' ');
      items.push({
        id: `task-${task.id}`,
        group: 'Tâches du sprint',
        label: task.title,
        hint: task.property_name || (assignees.length > 0 ? formatAssigneesSummary(assignees) : undefined),
        keywords: `${task.title} ${task.property_name || ''} ${assigneeNames}`,
        icon: <CheckSquare className="w-3.5 h-3.5 text-[var(--cdh-text-secondary)]" strokeWidth={2} />,
        onSelect: () => {
          onClose();
          onOpenTask(task);
        },
      });
    });

    return items;
  }, [
    canWrite,
    isReadOnly,
    activeTab,
    taskViewMode,
    users,
    currentUser,
    theme,
    soundEnabled,
    sprints,
    currentSprintId,
    loadedTasks,
    onClose,
    onCreateTask,
    onCreateQuestion,
    onChangeTab,
    onChangeViewMode,
    onFilterByAssignee,
    onToggleTheme,
    onToggleSound,
    onOpenSettings,
    onOpenAdminPanel,
    onOpenCloseSprintModal,
    onSelectSprint,
    onOpenTask,
  ]);

  const filteredItems = useMemo(() => {
    const q = normalizeQuery(query);
    if (!q) {
      return allItems.filter((item) => item.group !== 'Tâches du sprint');
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    return allItems
      .filter((item) => {
        const hay = normalizeQuery(`${item.label} ${item.group} ${item.keywords || ''}`);
        return tokens.every((tok) => hay.includes(tok));
      })
      .slice(0, 18);
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [filteredItems.length, query]);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-cmd-idx="${selectedIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (!isOpen) return null;

  const grouped = new Map<string, Array<{ item: PaletteItem; flatIndex: number }>>();
  filteredItems.forEach((item, flatIndex) => {
    const existing = grouped.get(item.group) || [];
    existing.push({ item, flatIndex });
    grouped.set(item.group, existing);
  });

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % filteredItems.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredItems.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredItems[selectedIndex];
      if (target) target.onSelect();
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-[var(--cdh-backdrop-scrim)] backdrop-blur-[6px] flex items-start justify-center p-3 sm:p-6 pt-[10vh] sm:pt-[14vh] animate-fade-in motion-reduce:animate-none"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Palette de commandes"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="cdh-glass-overlay bg-[var(--cdh-surface-elevated)] w-full max-w-xl rounded-cdh-2xl overflow-hidden flex flex-col max-h-[70vh] animate-modal-in motion-reduce:animate-none focus:outline-none"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--cdh-border-hairline)] bg-[var(--cdh-surface-card)]/50">
          <Search className="w-4 h-4 text-[var(--cdh-accent)] shrink-0" strokeWidth={2.2} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Aller vers, filtrer un associé, changer de sprint ou créer…"
            className="w-full bg-transparent text-[13.5px] text-[var(--cdh-text-primary)] placeholder:text-[var(--cdh-text-tertiary)] focus:outline-none"
          />
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono font-medium rounded bg-[var(--cdh-surface-card)] border border-[var(--cdh-border-subtle)] text-[var(--cdh-text-secondary)] shadow-2xs shrink-0">
            Esc
          </kbd>
        </div>

        <div ref={listRef} className="overflow-y-auto px-2 py-2 space-y-2.5">
          {filteredItems.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--cdh-text-secondary)]">
              Aucune commande trouvée pour « {query} ».
            </p>
          ) : (
            Array.from(grouped.entries()).map(([groupName, entries]) => (
              <div key={groupName}>
                <p className="px-2.5 pb-1 text-[10.5px] font-bold uppercase tracking-wider text-[var(--cdh-text-tertiary)]">
                  {groupName}
                </p>
                <div className="space-y-0.5">
                  {entries.map(({ item, flatIndex }) => {
                    const isSelected = flatIndex === selectedIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-cmd-idx={flatIndex}
                        onMouseEnter={() => setSelectedIndex(flatIndex)}
                        onClick={item.onSelect}
                        className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-cdh-md text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[var(--cdh-accent-soft)] text-[var(--cdh-text-primary)]'
                            : 'text-[var(--cdh-text-secondary)] hover:bg-[var(--cdh-surface-control)] hover:text-[var(--cdh-text-primary)]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-6 h-6 rounded-cdh-sm flex items-center justify-center shrink-0 transition-colors ${
                              isSelected
                                ? 'bg-[var(--cdh-surface-card)] text-[var(--cdh-accent)] shadow-2xs border border-[var(--cdh-border-hairline)]'
                                : 'bg-[var(--cdh-surface-control)] text-[var(--cdh-text-secondary)]'
                            }`}
                          >
                            {item.icon}
                          </span>
                          <span className="text-[13px] font-medium truncate text-[var(--cdh-text-primary)]">
                            {item.label}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.hint && (
                            <span
                              className={
                                item.active
                                  ? 'px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[var(--cdh-accent-soft)] text-[var(--cdh-info)] max-w-[140px] truncate'
                                  : 'text-[11px] font-medium text-[var(--cdh-text-secondary)] max-w-[140px] truncate'
                              }
                            >
                              {item.hint}
                            </span>
                          )}
                          {isSelected && (
                            <CornerDownLeft className="w-3.5 h-3.5 text-[var(--cdh-accent)] shrink-0" strokeWidth={2.2} />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="hidden sm:flex items-center justify-between px-4 py-2 border-t border-[var(--cdh-border-hairline)] bg-[var(--cdh-surface-control)]/45 text-[11px] text-[var(--cdh-text-secondary)]">
          <span>↑↓ Naviguer • Entrée Exécuter</span>
          <span>⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>,
    document.body
  );
};
