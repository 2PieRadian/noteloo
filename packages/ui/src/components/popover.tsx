import React from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { useFullscreenPortalContainer } from '../lib/use-fullscreen-portal-container.js';
import { cn } from '../lib/utils.js';

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

export function PopoverContent({
  className,
  sideOffset = 6,
  container,
  ...props
}: React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content> & {
  container?: React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Portal>['container'];
}): React.JSX.Element {
  const portalContainer = useFullscreenPortalContainer(container);
  return (
    <PopoverPrimitive.Portal container={portalContainer}>
      <PopoverPrimitive.Content
        sideOffset={sideOffset}
        className={cn(
          'z-50 w-72 rounded-xl border border-[#292933] bg-[#1C1C23] p-4 text-[#E4E4E7] shadow-xl outline-none',
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}
