import React, { useEffect, useRef } from 'react';

export interface AnimatedNumberProps {
  value: number;
  suffix?: string;
  className?: string;
}

/**
 * Compteur numérique animé qui re-pop doucement uniquement lorsque sa valeur change après montage.
 */
export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  suffix = '',
  className = '',
}) => {
  const prevValueRef = useRef<number>(value);
  const shouldAnimate = prevValueRef.current !== value;

  useEffect(() => {
    prevValueRef.current = value;
  }, [value]);

  return (
    <span
      key={shouldAnimate ? value : 'stable'}
      className={`tabular-nums ${shouldAnimate ? 'cdh-number-pop' : ''} ${className}`.trim()}
    >
      {value}
      {suffix}
    </span>
  );
};
