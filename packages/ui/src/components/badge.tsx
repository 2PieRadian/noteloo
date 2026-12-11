import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../lib/utils.js';

const badgeVariants = cva(
  'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors',
  {
    variants: {
      variant: {
        default: 'border-[#8B5CF6]/40 bg-[#8B5CF6]/15 text-[#C4B5FD]',
        cyan: 'border-[#22D3EE]/40 bg-[#22D3EE]/15 text-[#67E8F9]',
        secondary: 'border-[#292933] bg-[#1C1C23] text-[#A1A1AA]',
        success: 'border-[#22C55E]/40 bg-[#22C55E]/15 text-[#86EFAC]',
        warning: 'border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#FCD34D]',
        destructive: 'border-[#EF4444]/40 bg-[#EF4444]/15 text-[#FCA5A5]',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps): React.JSX.Element {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
