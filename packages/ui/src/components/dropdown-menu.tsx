import React from 'react';
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu';
import { useFullscreenPortalContainer } from '../lib/use-fullscreen-portal-container.js';
import { cn } from '../lib/utils.js';

export const DropdownMenu = DropdownPrimitive.Root;
export const DropdownMenuTrigger = DropdownPrimitive.Trigger;

export function DropdownMenuContent({
  className,
  sideOffset = 6,
  container,
  ...props
}: React.ComponentPropsWithoutRef<typeof DropdownPrimitive.Content> & {
  container?: React.ComponentPropsWithoutRef<typeof DropdownPrimitive.Portal>['container'];
}): React.JSX.Element {
  const portalContainer = useFullscreenPortalContainer(container);
  return (
    <DropdownPrimitive.Portal container={portalContainer}>
      <DropdownPrimitive.Content
        sideOffset={sideOffset}
        className={cn(
          'z-50 min-w-[11rem] overflow-hidden rounded-lg border border-[#292933] bg-[#1C1C23] p-1 text-[#E4E4E7] shadow-xl',
          className,
        )}
        {...props}
      />
    </DropdownPrimitive.Portal>
  );
}

export function DropdownMenuItem({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DropdownPrimitive.Item>): React.JSX.Element {
  return (
    <DropdownPrimitive.Item
      className={cn(
        'relative flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-xs outline-none transition-colors focus:bg-[#292933] data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DropdownPrimitive.Separator>): React.JSX.Element {
  return (
    <DropdownPrimitive.Separator className={cn('my-1 h-px bg-[#292933]', className)} {...props} />
  );
}
