import React from 'react';
import { X } from 'lucide-react';

export interface ActiveFilterChipItem {
  id: string;
  label: string;
  dotColor?: string;
  dotClass?: string;
  onRemove: () => void;
}

interface ActiveFilterChipsProps {
  chips: ActiveFilterChipItem[];
  onResetAll: () => void;
}

/**
 * Bandeau discret de filtres actifs sous la barre d'outils permettant un retrait en 1 clic.
 */
export const ActiveFilterChips: React.FC<ActiveFilterChipsProps> = ({
  chips,
  onResetAll,
}) => {
  if (chips.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Filtres actifs"
      className="flex flex-wrap items-center gap-1.5 px-1 pt-0.5"
    >
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          onClick={chip.onRemove}
          title={`Retirer le filtre : ${chip.label}`}
          className="cdh-chip-enter group inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-0.5 min-h-[24px] rounded-full bg-[var(--cdh-surface-card)] hover:bg-[var(--cdh-surface-card-hover)] border border-[var(--cdh-border-hairline)] text-[11px] font-medium text-[var(--cdh-text-primary)] shadow-cdh-card transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cdh-border-focus)]"
        >
          {(chip.dotColor || chip.dotClass) && (
            <span
              aria-hidden="true"
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${chip.dotClass || ''}`}
              style={chip.dotColor ? { backgroundColor: chip.dotColor } : undefined}
            />
          )}
          <span className="max-w-[180px] truncate">{chip.label}</span>
          <span className="w-4 h-4 rounded-full flex items-center justify-center text-[var(--cdh-text-tertiary)] group-hover:text-[var(--cdh-text-primary)] group-hover:bg-[var(--cdh-surface-control)] transition-colors">
            <X className="w-2.5 h-2.5" strokeWidth={2.25} />
          </span>
        </button>
      ))}

      {chips.length >= 2 && (
        <button
          type="button"
          onClick={onResetAll}
          className="inline-flex items-center px-2 py-0.5 min-h-[24px] rounded-full text-[11px] font-semibold text-[var(--cdh-accent)] hover:bg-[var(--cdh-accent-soft)] transition-colors cursor-pointer"
        >
          Tout effacer
        </button>
      )}
    </div>
  );
};
