import React from 'react';
import { Link } from 'react-router-dom';
import { Button, Input, NotelooLogo } from '@noteloo/ui';
import {
  ArrowLeft,
  BookmarkPlus,
  Download,
  PanelLeft,
  PanelRight,
  Redo2,
  Save,
  Undo2,
} from 'lucide-react';

export interface StudioTopBarProps {
  title: string;
  saveStatus: 'saved' | 'saving' | 'unsaved' | 'error';
  canUndo: boolean;
  canRedo: boolean;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  onLeave: () => void;
  onTitleChange: (title: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleLeftPanel: () => void;
  onToggleRightPanel: () => void;
  onOpenSavePreset: () => void;
  onSave: () => void;
  onOpenExport: () => void;
}

export function StudioTopBar({
  title,
  saveStatus,
  canUndo,
  canRedo,
  leftPanelOpen,
  rightPanelOpen,
  onLeave,
  onTitleChange,
  onUndo,
  onRedo,
  onToggleLeftPanel,
  onToggleRightPanel,
  onOpenSavePreset,
  onSave,
  onOpenExport,
}: StudioTopBarProps): React.JSX.Element {
  const statusLabel =
    saveStatus === 'saving'
      ? 'Saving…'
      : saveStatus === 'saved'
        ? 'Saved'
        : saveStatus === 'error'
          ? 'Offline'
          : 'Unsaved';

  const statusTone =
    saveStatus === 'error'
      ? 'text-[var(--noteloo-error)]'
      : saveStatus === 'unsaved' || saveStatus === 'saving'
        ? 'text-[var(--noteloo-text-secondary)]'
        : 'text-[var(--noteloo-text-muted)]';

  return (
    <header className="noteloo-interactive flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[rgb(var(--noteloo-border-rgb)/0.75)] bg-[var(--noteloo-elevated)] px-3">
      {/* Leading: Back, Brand Mark, Editable Title, Quiet Save State */}
      <div className="flex min-w-0 items-center gap-2">
        <Button
          variant="ghost"
          size="icon-sm"
          asChild
          title="Back to Dashboard"
          className="noteloo-studio-press h-8 w-8 text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)]"
        >
          <Link to="/dashboard" onClick={onLeave} aria-label="Back to Dashboard">
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
          </Link>
        </Button>

        <NotelooLogo size="sm" showWordmark={false} />

        <span aria-hidden="true" className="noteloo-studio-sep mx-0.5" />

        <Input
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          aria-label="Project title"
          className="h-8 w-44 select-text border-transparent bg-transparent px-2 font-display text-[14px] font-medium tracking-[-0.012em] text-[var(--noteloo-text-primary)] hover:border-[rgb(var(--noteloo-border-rgb)/0.85)] focus:border-[rgb(var(--noteloo-primary-rgb)/0.7)] focus:bg-[var(--noteloo-background)] sm:w-56"
        />

        <span
          role="status"
          aria-live="polite"
          className={`hidden whitespace-nowrap text-xs font-medium sm:inline ${statusTone}`}
        >
          {statusLabel}
        </span>
      </div>

      {/* Trailing: Grouped History | Layout | Document Actions */}
      <div className="flex items-center gap-1.5">
        <div className="flex items-center gap-0.5">
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={!canUndo}
            onClick={onUndo}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="noteloo-studio-press h-8 w-8"
          >
            <Undo2 aria-hidden="true" className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={!canRedo}
            onClick={onRedo}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            className="noteloo-studio-press h-8 w-8"
          >
            <Redo2 aria-hidden="true" className="h-3.5 w-3.5" />
          </Button>
        </div>

        <span aria-hidden="true" className="noteloo-studio-sep mx-0.5" />

        <div className="flex items-center gap-0.5">
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={onToggleLeftPanel}
            aria-label="Toggle left assets panel"
            aria-pressed={leftPanelOpen}
            title="Toggle left assets panel"
            className={`noteloo-studio-press h-8 w-8 ${
              leftPanelOpen
                ? 'bg-[var(--noteloo-panel)] text-[var(--noteloo-text-primary)]'
                : 'text-[var(--noteloo-text-muted)]'
            }`}
          >
            <PanelLeft aria-hidden="true" className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={onToggleRightPanel}
            aria-label="Toggle right inspector"
            aria-pressed={rightPanelOpen}
            title="Toggle right inspector"
            className={`noteloo-studio-press h-8 w-8 ${
              rightPanelOpen
                ? 'bg-[var(--noteloo-panel)] text-[var(--noteloo-text-primary)]'
                : 'text-[var(--noteloo-text-muted)]'
            }`}
          >
            <PanelRight aria-hidden="true" className="h-3.5 w-3.5" />
          </Button>
        </div>

        <span aria-hidden="true" className="noteloo-studio-sep mx-0.5 hidden md:inline-block" />

        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            onClick={onOpenSavePreset}
            className="noteloo-studio-press hidden h-8 gap-1.5 px-2.5 text-xs text-[var(--noteloo-text-secondary)] hover:text-[var(--noteloo-text-primary)] md:inline-flex"
          >
            <BookmarkPlus aria-hidden="true" className="h-3.5 w-3.5" />
            Save Preset
          </Button>

          <Button
            size="sm"
            variant="secondary"
            onClick={onSave}
            className="noteloo-studio-press h-8 gap-1.5 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-panel)] px-3 text-xs font-medium text-[var(--noteloo-text-primary)] hover:bg-[var(--noteloo-panel-hover)]"
          >
            <Save aria-hidden="true" className="h-3.5 w-3.5 text-[var(--noteloo-text-secondary)]" />
            Save
          </Button>

          <Button
            size="sm"
            onClick={onOpenExport}
            className="noteloo-studio-press noteloo-studio-cta h-8 gap-1.5 border-0 px-3 text-xs shadow-none"
            title="Export Video, Studio Audio, or MIDI"
          >
            <Download aria-hidden="true" className="h-3.5 w-3.5" />
            Export
          </Button>
        </div>
      </div>
    </header>
  );
}
