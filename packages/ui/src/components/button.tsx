import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../lib/utils.js';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8B5CF6] disabled:pointer-events-none disabled:opacity-50 noteloo-interactive',
  {
    variants: {
      variant: {
        default: 'bg-[#8B5CF6] text-white hover:bg-[#7C3AED] shadow-sm',
        secondary: 'bg-[#1C1C23] text-[#E4E4E7] border border-[#292933] hover:bg-[#252530]',
        outline: 'border border-[#292933] bg-transparent text-[#E4E4E7] hover:bg-[#1C1C23]',
        ghost: 'text-[#A1A1AA] hover:text-[#E4E4E7] hover:bg-[#1C1C23]',
        cyan: 'bg-[#22D3EE] text-[#09090B] font-semibold hover:bg-[#06B6D4]',
        destructive: 'bg-[#EF4444] text-white hover:bg-[#DC2626]',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 rounded-md px-3 text-xs',
        lg: 'h-10 rounded-lg px-5',
        icon: 'h-9 w-9',
        'icon-sm': 'h-7 w-7 rounded-md',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';
