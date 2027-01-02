import React from 'react';

export interface SettingsSectionProps {
  title: string;
  description: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  borderedTop?: boolean;
}

/**
 * Two-column editorial settings section: anchored heading + prose on the left,
 * clean interactive controls on the right, separated by whisper-quiet hairlines.
 */
export function SettingsSection({
  title,
  description,
  action,
  children,
  borderedTop = true,
}: SettingsSectionProps): React.JSX.Element {
  return (
    <section
      className={`grid grid-cols-1 gap-x-10 gap-y-5 lg:grid-cols-[248px_minmax(0,1fr)] ${
        borderedTop
          ? 'border-t border-[rgb(var(--noteloo-border-rgb)/0.65)] pt-8'
          : 'pt-1'
      }`}
    >
      <div className="space-y-1.5">
        <h2 className="noteloo-settings-heading font-display text-[15px] font-semibold leading-[1.3] tracking-[-0.015em] text-[var(--noteloo-text-primary)]">
          {title}
        </h2>
        <p className="noteloo-settings-prose max-w-[34ch] text-[13px] leading-[1.55] text-[var(--noteloo-text-secondary)]">
          {description}
        </p>
        {action && <div className="pt-2.5">{action}</div>}
      </div>

      <div className="min-w-0">{children}</div>
    </section>
  );
}
