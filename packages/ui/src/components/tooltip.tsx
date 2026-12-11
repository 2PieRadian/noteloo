import React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { useFullscreenPortalContainer } from '../lib/use-fullscreen-portal-container.js';
import { cn } from '../lib/utils.js';

export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  container,
  ...props
}: React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content> & {
  container?: React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Portal>['container'];
}): React.JSX.Element {
  const portalContainer = useFullscreenPortalContainer(container);
  return (
    <TooltipPrimitive.Portal container={portalContainer}>
      <TooltipPrimitive.Content
        sideOffset={sideOffset}
        className={cn(
          'z-50 overflow-hidden rounded-md border border-[#292933] bg-[#1C1C23] px-2.5 py-1 text-xs text-[#E4E4E7] shadow-lg',
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}
