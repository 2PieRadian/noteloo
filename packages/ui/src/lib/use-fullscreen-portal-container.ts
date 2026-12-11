import { useSyncExternalStore } from 'react';

function subscribeFullscreen(callback: () => void): () => void {
  if (typeof document === 'undefined') return () => {};
  document.addEventListener('fullscreenchange', callback);
  return () => document.removeEventListener('fullscreenchange', callback);
}

function getFullscreenElement(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.fullscreenElement instanceof HTMLElement
    ? document.fullscreenElement
    : null;
}

function getServerFullscreenElement(): null {
  return null;
}

/**
 * Resolves the portal target so Radix overlays render inside the active
 * `document.fullscreenElement` (top layer) instead of `document.body`.
 */
export function useFullscreenPortalContainer(
  explicitContainer?: Element | DocumentFragment | null,
): Element | DocumentFragment | undefined {
  const fullscreenElement = useSyncExternalStore(
    subscribeFullscreen,
    getFullscreenElement,
    getServerFullscreenElement,
  );
  return explicitContainer ?? fullscreenElement ?? undefined;
}
