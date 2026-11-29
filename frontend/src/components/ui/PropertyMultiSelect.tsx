import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Home, X } from 'lucide-react';
import { Property } from '../../types';
import { useAnchoredPopover } from '../../hooks/useAnchoredPopover';

export interface PropertyMultiSelectProps {
  properties: Property[];
  selectedIds: number[];
  onToggle: (id: number) => void;
  onSelectNone?: () => void;
}

interface PropertyOptionRowProps {
  property: Property;
  isSelected: boolean;
  onToggle: (id: number) => void;
}

const MAX_INLINE_CHIPS = 2;

const PropertyOptionRow = React.memo<PropertyOptionRowProps>(({ property, isSelected, onToggle }) => {
  const isDeactivated = Number(property.is_active) === 0;
  const accentColor = property.color || '#007AFF';

  return (
    <button
      type="button"
      role="option"
      aria-selected={isSelected}
      onClick={() => onToggle(property.id)}
      className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 sm:py-1.5 min-h-[42px] sm:min-h-[34px] rounded-cdh-md text-left text-[13px] sm:text-xs transition-colors cursor-pointer touch-manipulation ${
        isSelected
          ? 'bg-[var(--cdh-accent-soft)] text-[var(--cdh-text-primary)] font-semibold'
          : 'text-[var(--cdh-text-primary)] font-medium hover:bg-[var(--cdh-surface-control)]'
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span
          className="w-2 h-2 rounded-full shrink-0"
          style={{ backgroundColor: accentColor }}
          aria-hidden="true"
        />
        <span className="truncate">
          {isDeactivated ? `${property.name} (désactivé)` : property.name}
        </span>
      </span>

      <span
        className={`w-[18px] h-[18px] rounded-[5px] border flex items-center justify-center shrink-0 transition-colors ${
          isSelected
            ? 'border-transparent text-white'
            : 'border-[var(--cdh-border-subtle)] bg-[var(--cdh-surface-input)]'
        }`}
        style={isSelected ? { backgroundColor: accentColor } : undefined}
        aria-hidden="true"
      >
        {isSelected && <Check className="w-3 h-3" strokeWidth={2.5} />}
      </span>
    </button>
  );
});

PropertyOptionRow.displayName = 'PropertyOptionRow';

/**
 * Sélecteur multi-logements compact (Prototype 2 — Tokens inline + Tiroir Liquid Glass en Overlay) :
 * - Champ unique compact (~38-42 px) affichant les biens cochés en chips amovibles (ou badge « Tous (N) » si tout est coché)
 * - Recherche discrète intégrée en direct dans le champ, adaptée à 100+ logements
 * - Tiroir Liquid Glass portaled (`createPortal`) positionné sans rallonger la modale ni être rogné par le scroll
 */
export const PropertyMultiSelect: React.FC<PropertyMultiSelectProps> = React.memo(
  ({ properties, selectedIds, onToggle, onSelectNone }) => {
    const [filterQuery, setFilterQuery] = useState('');
    const [isOpen, setIsOpen] = useState(false);
    const [triggerWidth, setTriggerWidth] = useState(360);

    const triggerRef = useRef<HTMLDivElement>(null);
    const popoverRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    const closeDrawer = useCallback(() => setIsOpen(false), []);

    useLayoutEffect(() => {
      const el = triggerRef.current;
      if (!el) return;
      const syncWidth = () => {
        if (el.offsetWidth > 0) {
          setTriggerWidth(el.offsetWidth);
        }
      };
      syncWidth();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(syncWidth);
      observer.observe(el);
      return () => observer.disconnect();
    }, [isOpen]);

    const popoverStyle = useAnchoredPopover({
      isOpen,
      onClose: closeDrawer,
      triggerRef,
      popoverRef,
      width: triggerWidth,
      align: 'left',
      preferredPlacement: 'below',
      minSpaceNeeded: 210,
      gap: 6,
      viewportPadding: 12,
    });

    const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
    const propertyById = useMemo(() => {
      const map = new Map<number, Property>();
      for (const p of properties) map.set(p.id, p);
      return map;
    }, [properties]);

    const allSelected = properties.length > 1 && selectedIds.length === properties.length;
    const visibleChips = useMemo(() => {
      if (allSelected) return [];
      return selectedIds
        .slice(0, MAX_INLINE_CHIPS)
        .map((id) => propertyById.get(id))
        .filter((p): p is Property => Boolean(p));
    }, [allSelected, selectedIds, propertyById]);
    const hiddenSelectedCount = allSelected ? 0 : Math.max(0, selectedIds.length - visibleChips.length);

    const filteredProperties = useMemo(() => {
      const q = filterQuery.trim().toLowerCase();
      const base = q ? properties.filter((p) => p.name.toLowerCase().includes(q)) : properties;
      if (selectedIds.length === 0) return base;
      // Garder les logements déjà sélectionnés en tête pour faciliter la relecture/désélection
      return [...base].sort((a, b) => {
        const aOn = selectedSet.has(a.id) ? 0 : 1;
        const bOn = selectedSet.has(b.id) ? 0 : 1;
        return aOn - bOn;
      });
    }, [properties, filterQuery, selectedIds.length, selectedSet]);

    const handleTriggerMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest('button')) return;
      setIsOpen(true);
      inputRef.current?.focus();
    };

    const handleClearAllOrLast = () => {
      if (onSelectNone) {
        onSelectNone();
      } else {
        for (const id of selectedIds) onToggle(id);
      }
    };

    return (
      <div className="w-full min-w-0 space-y-1.5">
        <div
          ref={triggerRef}
          onMouseDown={handleTriggerMouseDown}
          className={`w-full min-h-[40px] px-2 py-1 rounded-cdh-md border bg-[var(--cdh-surface-input)] flex items-center justify-between gap-1.5 transition-all cursor-text ${
            isOpen
              ? 'border-[var(--cdh-border-focus)] ring-2 ring-[var(--cdh-accent-soft)]'
              : 'border-[var(--cdh-border-subtle)] hover:border-[var(--cdh-border-focus)]/50'
          }`}
        >
          <div className="flex items-center gap-1 flex-1 min-w-0">
            {allSelected && (
              <span className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-[7px] bg-[var(--cdh-accent)] text-white text-[11px] font-semibold whitespace-nowrap shrink-0 shadow-xs">
                <Check className="w-3 h-3 shrink-0" strokeWidth={2.5} />
                <span>Tous ({properties.length})</span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleClearAllOrLast}
                  aria-label="Désélectionner tous les logements"
                  className="w-3.5 h-3.5 rounded-full bg-white/25 hover:bg-white/40 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" strokeWidth={2.5} />
                </button>
              </span>
            )}

            {!allSelected && visibleChips.length > 0 && (
              <div
                className="flex items-center gap-1 max-w-[62%] overflow-x-auto shrink-0"
                style={{ scrollbarWidth: 'none' }}
              >
                {visibleChips.map((prop) => (
                  <span
                    key={prop.id}
                    className="inline-flex items-center gap-1 pl-1.5 pr-1 py-0.5 rounded-[7px] text-white text-[11px] font-semibold whitespace-nowrap shrink-0 shadow-xs"
                    style={{ backgroundColor: prop.color || '#007AFF' }}
                  >
                    <Home className="w-2.5 h-2.5 shrink-0 opacity-90" strokeWidth={2.1} />
                    <span className="max-w-[110px] truncate">{prop.name}</span>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => onToggle(prop.id)}
                      aria-label={`Retirer ${prop.name}`}
                      className="w-3.5 h-3.5 rounded-full bg-white/25 hover:bg-white/40 flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" strokeWidth={2.5} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {hiddenSelectedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setIsOpen(true);
                  inputRef.current?.focus();
                }}
                aria-label={`Voir les ${hiddenSelectedCount} autres logements sélectionnés`}
                className="px-1.5 py-0.5 rounded-[7px] bg-[var(--cdh-surface-control)] border border-[var(--cdh-border-hairline)] text-[11px] font-bold text-[var(--cdh-text-primary)] tabular-nums whitespace-nowrap shrink-0 hover:bg-[var(--cdh-surface-control-hover)] cursor-pointer"
              >
                +{hiddenSelectedCount}
              </button>
            )}

            <input
              ref={inputRef}
              type="text"
              value={filterQuery}
              onFocus={() => setIsOpen(true)}
              onChange={(e) => {
                setFilterQuery(e.target.value);
                if (!isOpen) setIsOpen(true);
              }}
              placeholder={
                selectedIds.length > 0
                  ? 'Filtrer…'
                  : properties.length > 8
                  ? `Rechercher parmi ${properties.length} logements…`
                  : 'Rechercher ou sélectionner…'
              }
              aria-label="Filtrer les logements"
              aria-expanded={isOpen}
              className="flex-1 min-w-[76px] py-0.5 px-1 text-xs bg-transparent text-[var(--cdh-text-primary)] placeholder:text-[var(--cdh-text-tertiary)] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {filterQuery && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setFilterQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Effacer la recherche logement"
                className="p-1 rounded-full text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control)] cursor-pointer"
              >
                <X className="w-3 h-3" strokeWidth={2.25} />
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsOpen((prev) => !prev)}
              aria-label={isOpen ? 'Fermer la liste des logements' : 'Ouvrir la liste des logements'}
              aria-expanded={isOpen}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-[7px] bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] border border-[var(--cdh-border-hairline)] text-[11px] font-semibold text-[var(--cdh-text-secondary)] tabular-nums cursor-pointer transition-colors"
            >
              <span>
                {selectedIds.length}/{properties.length}
              </span>
              <ChevronDown
                className={`w-3 h-3 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
                strokeWidth={2.2}
              />
            </button>
          </div>
        </div>

        <p className="text-[11px] text-[var(--cdh-text-secondary)] px-0.5">
          {selectedIds.length === 0
            ? 'Sans logement (1 tâche générale).'
            : selectedIds.length === 1
            ? '1 logement sélectionné.'
            : `${selectedIds.length} logements → ${selectedIds.length} tâches créées.`}
        </p>

        {isOpen &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={popoverRef}
              style={popoverStyle}
              data-cdh-popover-open="true"
              className="fixed z-[80] cdh-glass-overlay rounded-cdh-xl overflow-hidden flex flex-col animate-fade-in"
            >
              <div className="px-3 py-1.5 border-b border-[var(--cdh-border-hairline)] flex items-center justify-between gap-2 shrink-0">
                <span className="text-[11px] font-semibold text-[var(--cdh-text-secondary)]">
                  {filterQuery.trim()
                    ? `${filteredProperties.length} résultat${filteredProperties.length > 1 ? 's' : ''}`
                    : selectedIds.length > 0
                    ? `Sélectionnés en tête · ${selectedIds.length} coché${selectedIds.length > 1 ? 's' : ''}`
                    : `${properties.length} logements disponibles`}
                </span>
                <button
                  type="button"
                  onClick={closeDrawer}
                  className="text-[11px] font-semibold text-[var(--cdh-accent)] hover:underline cursor-pointer"
                >
                  Fermer
                </button>
              </div>

              <div
                role="listbox"
                aria-multiselectable="true"
                aria-label="Liste des logements"
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-1 space-y-0.5"
                style={{ WebkitOverflowScrolling: 'touch', maxHeight: 230 }}
              >
                {filteredProperties.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-[var(--cdh-text-tertiary)]">
                    Aucun logement pour « {filterQuery.trim()} »
                  </div>
                ) : (
                  filteredProperties.map((p) => (
                    <PropertyOptionRow
                      key={p.id}
                      property={p}
                      isSelected={selectedSet.has(p.id)}
                      onToggle={onToggle}
                    />
                  ))
                )}
              </div>
            </div>,
            document.body
          )}
      </div>
    );
  }
);

PropertyMultiSelect.displayName = 'PropertyMultiSelect';
