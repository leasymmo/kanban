import React, { useEffect, useState } from 'react';
import { ensureWhiteTextContrast } from '../../utils/color';
import { resolvePublicAssetUrl } from '../../utils/assetUrl';
import { TaskAssignee } from '../../types';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export interface AvatarProps {
  initials: string;
  name?: string;
  color?: string;
  src?: string | null;
  size?: AvatarSize;
  className?: string;
}

const SIZE_CLASSES: Record<AvatarSize, string> = {
  xs: 'w-5 h-5 text-[9px]',
  sm: 'w-6 h-6 text-[10px]',
  md: 'w-8 h-8 text-[11px]',
  lg: 'w-10 h-10 text-[13px]',
  xl: 'w-14 h-14 text-[18px]',
};

const SIZE_PX: Record<AvatarSize, number> = {
  xs: 20,
  sm: 24,
  md: 32,
  lg: 40,
  xl: 56,
};

/**
 * Avatar circulaire à initiales ou photo personnelle compressée.
 */
export const Avatar: React.FC<AvatarProps> = ({
  initials,
  name,
  color = '#007AFF',
  src,
  size = 'sm',
  className = '',
}) => {
  const accessibleBg = ensureWhiteTextContrast(color, '#007AFF');
  const resolvedSrc = resolvePublicAssetUrl(src);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [resolvedSrc]);

  const showImage = Boolean(resolvedSrc) && !hasError;
  const px = SIZE_PX[size];

  return (
    <span
      title={name}
      aria-label={name || initials}
      className={`inline-flex items-center justify-center rounded-full font-semibold text-white shrink-0 select-none overflow-hidden ring-1 ring-white/35 shadow-xs ${SIZE_CLASSES[size]} ${className}`.trim()}
      style={{ backgroundColor: accessibleBg }}
    >
      {showImage && resolvedSrc ? (
        <img
          src={resolvedSrc}
          alt={name || initials}
          width={px}
          height={px}
          loading="lazy"
          decoding="async"
          onError={() => setHasError(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        initials
      )}
    </span>
  );
};

export interface AvatarStackProps {
  assignees: TaskAssignee[];
  maxVisible?: number;
  size?: 'xs' | 'sm' | 'md';
  ringClassName?: string;
  className?: string;
}

const OVERLAP_CLASS: Record<'xs' | 'sm' | 'md', string> = {
  xs: '-space-x-1.5',
  sm: '-space-x-2',
  md: '-space-x-2.5',
};

const EXTRA_SIZE_CLASS: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'w-5 h-5 text-[9px]',
  sm: 'w-6 h-6 text-[9.5px]',
  md: 'w-8 h-8 text-[10.5px]',
};

/**
 * Pile d'avatars superposés pour l'affichage multi-associés :
 * - jusqu'à `maxVisible` (2 par défaut) : affiche tous les avatars
 * - au-delà : affiche `maxVisible - 1` avatar(s) puis un badge `+N` à la place du dernier créneau.
 */
export const AvatarStack: React.FC<AvatarStackProps> = ({
  assignees,
  maxVisible = 2,
  size = 'xs',
  ringClassName = 'ring-2 ring-[var(--cdh-surface-card)]',
  className = '',
}) => {
  if (assignees.length === 0) return null;
  if (assignees.length === 1) {
    const a = assignees[0];
    return (
      <Avatar
        initials={a.initials}
        name={a.name}
        color={a.avatar_color}
        src={a.avatar_url}
        size={size}
        className={className}
      />
    );
  }

  const showAll = assignees.length <= maxVisible;
  const visibleCount = showAll ? assignees.length : Math.max(1, maxVisible - 1);
  const visible = assignees.slice(0, visibleCount);
  const extraCount = assignees.length - visibleCount;

  return (
    <span className={`inline-flex items-center ${OVERLAP_CLASS[size]} ${className}`.trim()}>
      {visible.map((a) => (
        <Avatar
          key={a.id}
          initials={a.initials}
          name={a.name}
          color={a.avatar_color}
          src={a.avatar_url}
          size={size}
          className={ringClassName}
        />
      ))}
      {extraCount > 0 && (
        <span
          className={`inline-flex items-center justify-center rounded-full font-bold bg-[var(--cdh-avatar-extra-bg)] text-[var(--cdh-avatar-extra-ink)] shrink-0 tabular-nums ${ringClassName} ${EXTRA_SIZE_CLASS[size]}`}
          title={assignees.slice(visibleCount).map((a) => a.name).join(', ')}
        >
          +{extraCount}
        </span>
      )}
    </span>
  );
};
