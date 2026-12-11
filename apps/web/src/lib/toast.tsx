import React from 'react';
import { create } from 'zustand';
import { CheckCircle2, AlertTriangle, XCircle, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: 'success' | 'warning' | 'error' | 'info';
}

interface ToastStore {
  items: ToastItem[];
  push: (item: Omit<ToastItem, 'id'>) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastStore>((set) => ({
  items: [],
  push: (item) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ items: [...s.items.slice(-3), { ...item, id }] }));
    setTimeout(() => {
      set((s) => ({ items: s.items.filter((t) => t.id !== id) }));
    }, 4500);
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}));

export function notifyToast(
  title: string,
  options?: { description?: string; variant?: ToastItem['variant'] },
): void {
  useToastStore.getState().push({
    title,
    description: options?.description,
    variant: options?.variant ?? 'info',
  });
}

export function ToastViewport(): React.JSX.Element {
  const items = useToastStore((s) => s.items);
  const dismiss = useToastStore((s) => s.dismiss);

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[100] flex w-full max-w-sm flex-col gap-2 pointer-events-none"
    >
      <AnimatePresence>
        {items.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={{ duration: 0.18 }}
            className="pointer-events-auto flex items-start gap-3 rounded-xl border border-[#292933] bg-[#1C1C23] p-3.5 shadow-2xl"
          >
            {t.variant === 'success' && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#22C55E]" />}
            {t.variant === 'warning' && <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />}
            {t.variant === 'error' && <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-[#E4E4E7]">{t.title}</p>
              {t.description && <p className="mt-0.5 text-[11px] text-[#A1A1AA]">{t.description}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              className="rounded p-0.5 text-[#A1A1AA] hover:text-[#E4E4E7]"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
