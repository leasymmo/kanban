import React, { useMemo, useRef, useState } from 'react';
import { Check, Home, Search, X } from 'lucide-react';
import { Property } from '../../types';

export interface PropertyMultiSelectProps {
  properties: Property[];
  selectedIds: number[];
  onToggle: (id: number) => void;
  onSelectNone?: () => void;
}

interface PropertyGridCardProps {
  property: Property;
  isSelected: boolean;
  onToggle: (id: number) => void;
}

const MAX_COLLAPSED_CHIPS = 3;

const PropertyGridCard = React.memo<PropertyGridCardProps>(({ property, isSelected, onToggle }) => {
  const isDeactivated = Number(property.is_active) === 0;
  const accentColor = property.color || '#007AFF';

  return (
    <button
      type="button"
      onClick={() => onToggle(property.id)}
      aria-pressed={isSelected}
      className={`cdh-cv-prop-card w-full min-h-[38px] sm:min-h-[32px] px-2 py-1 rounded-[9px] border text-[11.5px] font-semibold flex items-center justify-between gap-1.5 text-left transition-colors cursor-pointer touch-manipulation ${
        isSelected
          ? 'text-white border-transparent shadow-xs'
          : 'bg-[var(--cdh-surface-card)] text-[var(--cdh-text-primary)] border-[var(--cdh-border-hairline)] hover:border-[var(--cdh-accent)]'
      }`}
      style={isSelected ? { backgroundColor: accentColor } : undefined}
    >
      <span className="flex items-center gap-1.5 min-w-0">
        <span
          className="w-[7px] h-[7px] rounded-full shrink-0"
          style={{ backgroundColor: isSelected ? '#FFFFFF' : accentColor }}
          aria-hidden="true"
        />
        <span className="truncate">
          {isDeactivated ? `${property.name} (désactivé)` : property.name}
        </span>
      </span>
      {isSelected && <Check className="w-3 h-3 shrink-0" strokeWidth={2.5} />}
    </button>
  );
});

PropertyGridCard.displayName = 'PropertyGridCard';

/**
 * Sélecteur multi-logements compact (Prototype 1 — Bandeau adaptatif + Grille verticale bornée) :
 * - Rail supérieur adaptatif à hauteur maîtrisée (chips visibles d'un coup d'œil, badge +N dépliable, ou « Tous (N) »)
 * - Mini-recherche discrète intégrée pour 100+ logements
 * - Grille verticale tactile 2 colonnes (mobile) / 3 colonnes (desktop) à scroll vertical naturel
 */
export const PropertyMultiSelect: React.FC<PropertyMultiSelectProps> = React.memo(
  ({ properties, selectedIds, onToggle, onSelectNone }) => {
    const [filterQuery, setFilterQuery] = useState('');
    const [isSelectionExpanded, setIsSelectionExpanded] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
    const propertyById = useMemo(() => {
      const map = new Map<number, Property>();
      for (const p of properties) map.set(p.id, p);
      return map;
    }, [properties]);

    const allSelected = properties.length > 1 && selectedIds.length === properties.length;

    const selectedProperties = useMemo(() => {
      if (allSelected) return [];
      const limit = isSelectionExpanded ? selectedIds.length : MAX_COLLAPSED_CHIPS;
      return selectedIds
        .slice(0, limit)
        .map((id) => propertyById.get(id))
        .filter((p): p is Property => Boolean(p));
    }, [allSelected, isSelectionExpanded, selectedIds, propertyById]);

    const hiddenCount = allSelected ? 0 : Math.max(0, selectedIds.length - selectedProperties.length);

    const filteredProperties = useMemo(() => {
      const q = filterQuery.trim().toLowerCase();
      if (!q) return properties;
      return properties.filter((p) => p.name.toLowerCase().includes(q));
    }, [properties, filterQuery]);

    const handleClearAll = () => {
      if (onSelectNone) {
        onSelectNone();
      } else {
        for (const id of selectedIds) onToggle(id);
      }
      setIsSelectionExpanded(false);
    };

    const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (!filterQuery.trim() || filteredProperties.length === 0) return;

      const firstMatch = filteredProperties[0];
      if (!selectedSet.has(firstMatch.id)) {
        onToggle(firstMatch.id);
      }
      setFilterQuery('');
      inputRef.current?.focus({ preventScroll: true });
    };

    return (
      <div className="w-full min-w-0 space-y-1.5">
        <div className="w-full min-w-0 rounded-cdh-xl border border-[var(--cdh-border-subtle)] bg-[var(--cdh-surface-control)] overflow-hidden">
          {/* Rail supérieur adaptatif : sélection visible d'un coup d'œil sans faire exploser la hauteur */}
          <div
            className={`px-2 py-1.5 bg-[var(--cdh-surface-card)] border-b border-[var(--cdh-border-hairline)] flex items-center gap-1 min-h-[34px] ${
              isSelectionExpanded
                ? 'flex-wrap overflow-x-hidden overflow-y-auto max-h-[76px] overscroll-contain'
                : 'flex-nowrap overflow-x-auto overflow-y-hidden'
            }`}
            style={{ WebkitOverflowScrolling: 'touch', scrollbarWidth: 'thin' }}
          >
            {selectedIds.length === 0 ? (
              <span className="text-[11px] text-[var(--cdh-text-tertiary)] font-medium whitespace-nowrap px-0.5">
                Tâche générale (aucun logement sélectionné)
              </span>
            ) : allSelected ? (
              <span className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-[7px] bg-[var(--cdh-accent)] text-white text-[11px] font-semibold whitespace-nowrap shrink-0 shadow-xs">
                <Check className="w-3 h-3 shrink-0" strokeWidth={2.5} />
                <span>Tous les logements ({properties.length}/{properties.length})</span>
                <button
                  type="button"
                  onClick={handleClearAll}
                  aria-label="Désélectionner tous les logements"
                  className="w-3.5 h-3.5 rounded-full bg-white/25 hover:bg-white/40 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" strokeWidth={2.5} />
                </button>
              </span>
            ) : (
              <>
                {selectedProperties.map((prop) => (
                  <span
                    key={prop.id}
                    className="inline-flex items-center gap-1 pl-1.5 pr-1 py-0.5 rounded-[7px] text-white text-[11px] font-semibold whitespace-nowrap shrink-0 shadow-xs"
                    style={{ backgroundColor: prop.color || '#007AFF' }}
                  >
                    <Home className="w-2.5 h-2.5 shrink-0 opacity-90" strokeWidth={2.1} />
                    <span className="max-w-[130px] truncate">{prop.name}</span>
                    <button
                      type="button"
                      onClick={() => onToggle(prop.id)}
                      aria-label={`Retirer ${prop.name}`}
                      className="w-3.5 h-3.5 rounded-full bg-white/25 hover:bg-white/40 flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" strokeWidth={2.5} />
                    </button>
                  </span>
                ))}

                {hiddenCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsSelectionExpanded(true)}
                    className="px-2 py-0.5 rounded-[7px] bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] border border-[var(--cdh-border-hairline)] text-[11px] font-bold text-[var(--cdh-text-primary)] tabular-nums whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    +{hiddenCount} autre{hiddenCount > 1 ? 's' : ''}
                  </button>
                )}

                {isSelectionExpanded && selectedIds.length > MAX_COLLAPSED_CHIPS && (
                  <button
                    type="button"
                    onClick={() => setIsSelectionExpanded(false)}
                    className="px-2 py-0.5 rounded-[7px] bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] border border-[var(--cdh-border-hairline)] text-[11px] font-semibold text-[var(--cdh-text-secondary)] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Réduire
                  </button>
                )}
              </>
            )}
          </div>

          {/* Mini-barre de recherche discrète */}
          {properties.length > 0 && (
            <div className="px-2 py-1.5 border-b border-[var(--cdh-border-hairline)] flex items-center gap-2">
              <div className="relative flex items-center flex-1 min-w-0">
                <Search
                  className="w-3.5 h-3.5 text-[var(--cdh-text-tertiary)] absolute left-2 pointer-events-none"
                  strokeWidth={2}
                />
                <input
                  ref={inputRef}
                  type="text"
                  enterKeyHint="search"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={`Filtrer (${properties.length} logements)…`}
                  aria-label="Filtrer les logements"
                  className="w-full h-[30px] pl-7 pr-6 text-xs bg-[var(--cdh-surface-input)] border border-[var(--cdh-border-hairline)] rounded-[8px] text-[var(--cdh-text-primary)] placeholder:text-[var(--cdh-text-tertiary)] focus:outline-none focus:border-[var(--cdh-border-focus)] focus:ring-2 focus:ring-[var(--cdh-accent-soft)]"
                />
                {filterQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterQuery('');
                      inputRef.current?.focus();
                    }}
                    aria-label="Effacer le filtre logement"
                    className="absolute right-1.5 p-0.5 rounded-full text-[var(--cdh-text-tertiary)] hover:text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control)] cursor-pointer"
                  >
                    <X className="w-3 h-3" strokeWidth={2.25} />
                  </button>
                )}
              </div>
              <span className="text-[10.5px] font-semibold text-[var(--cdh-text-tertiary)] tabular-nums shrink-0">
                {filteredProperties.length}/{properties.length}
              </span>
            </div>
          )}

          {/* Grille verticale bornée à 2 lignes visibles (scroll vertical tactile à 1 doigt) */}
          <div
            className="p-2 max-h-[100px] sm:max-h-[88px] overflow-y-auto overscroll-contain grid grid-cols-2 sm:grid-cols-3 gap-1.5"
            style={{
              WebkitOverflowScrolling: 'touch',
              touchAction: 'pan-y',
              scrollbarWidth: 'thin',
            }}
          >
            {filteredProperties.length === 0 ? (
              <div className="col-span-full py-3 text-center text-xs text-[var(--cdh-text-tertiary)]">
                Aucun logement correspondant à « {filterQuery.trim()} ».
              </div>
            ) : (
              filteredProperties.map((p) => (
                <PropertyGridCard
                  key={p.id}
                  property={p}
                  isSelected={selectedSet.has(p.id)}
                  onToggle={onToggle}
                />
              ))
            )}
          </div>
        </div>

        <p className="text-[11px] text-[var(--cdh-text-secondary)] px-0.5">
          {selectedIds.length === 0
            ? 'Sans logement (1 tâche générale).'
            : selectedIds.length === 1
            ? '1 logement sélectionné.'
            : `${selectedIds.length} logements → ${selectedIds.length} tâches créées.`}
        </p>
      </div>
    );
  }
);

PropertyMultiSelect.displayName = 'PropertyMultiSelect';
