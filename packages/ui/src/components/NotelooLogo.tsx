import React from 'react';
import { cn } from '../lib/utils.js';

export interface NotelooLogoProps {
  className?: string;
  showWordmark?: boolean;
  size?: 'sm' | 'md' | 'lg';
}

export const NotelooLogo: React.FC<NotelooLogoProps> = ({
  className,
  showWordmark = true,
  size = 'md',
}) => {
  const iconSize = size === 'sm' ? 24 : size === 'lg' ? 36 : 28;
  const textClass =
    size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-xl' : 'text-base';

  return (
    <div className={cn('inline-flex items-center gap-2.5 noteloo-interactive', className)}>
      <svg
        width={iconSize}
        height={iconSize}
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="34"
          height="34"
          rx="9"
          fill="var(--noteloo-elevated, #121216)"
          stroke="var(--noteloo-border, #292933)"
          strokeWidth="1.5"
        />
        {/* Rising musical bars / stylized piano keys in motion */}
        <rect x="7" y="15" width="4" height="13" rx="2" fill="var(--noteloo-text-primary, #E4E4E7)" />
        <rect x="13" y="10" width="4" height="18" rx="2" fill="var(--noteloo-primary, #8B5CF6)" />
        <rect x="19" y="7" width="4" height="21" rx="2" fill="var(--noteloo-secondary, #22D3EE)" />
        <rect x="25" y="13" width="4" height="15" rx="2" fill="var(--noteloo-text-primary, #E4E4E7)" />
        {/* Sharp key bridge */}
        <rect x="11" y="21" width="3" height="6" rx="1" fill="var(--noteloo-background, #09090B)" />
        <rect x="22" y="21" width="3" height="6" rx="1" fill="var(--noteloo-background, #09090B)" />
      </svg>
      {showWordmark && (
        <span
          className={cn(
            'font-display font-semibold tracking-tight text-[#E4E4E7]',
            textClass,
          )}
        >
          noteloo
        </span>
      )}
    </div>
  );
};
