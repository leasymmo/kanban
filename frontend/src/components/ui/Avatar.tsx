import React, { useEffect, useState } from 'react';
import { ensureWhiteTextContrast } from '../../utils/color';
import { resolvePublicAssetUrl } from '../../utils/assetUrl';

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
