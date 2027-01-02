import React from 'react';
import type { LiveRecording } from '@noteloo/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@noteloo/ui';

export interface RecordingDialogsProps {
  renameTarget: LiveRecording | null;
  renameTitle: string;
  savingRename: boolean;
  onRenameTitleChange: (value: string) => void;
  onCloseRename: () => void;
  onSubmitRename: (e: React.FormEvent) => void;
  deleteTarget: LiveRecording | null;
  deleting: boolean;
  onCloseDelete: () => void;
  onConfirmDelete: () => void;
}

export function RecordingDialogs({
  renameTarget,
  renameTitle,
  savingRename,
  onRenameTitleChange,
  onCloseRename,
  onSubmitRename,
  deleteTarget,
  deleting,
  onCloseDelete,
  onConfirmDelete,
}: RecordingDialogsProps): React.JSX.Element {
  return (
    <>
      <Dialog open={Boolean(renameTarget)} onOpenChange={(open) => !open && onCloseRename()}>
        <DialogContent className="max-w-lg border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-elevated)] p-6">
          <DialogHeader className="mb-5 space-y-1.5">
            <DialogTitle className="noteloo-recordings-heading font-display text-lg font-semibold tracking-[-0.02em]">
              Rename Live Recording
            </DialogTitle>
            <DialogDescription className="noteloo-recordings-prose text-[13px] leading-[1.5] text-[var(--noteloo-text-secondary)]">
              Give this live performance take a memorable name.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmitRename} className="space-y-5">
            <div className="space-y-2">
              <Label
                htmlFor="live-recording-rename"
                className="text-xs font-medium text-[var(--noteloo-text-secondary)]"
              >
                Recording Title
              </Label>
              <Input
                id="live-recording-rename"
                value={renameTitle}
                onChange={(e) => onRenameTitleChange(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                autoFocus
                maxLength={120}
                className="h-9 border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-background)] text-[14px]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={onCloseRename}
                className="noteloo-press h-9 text-[13px]"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!renameTitle.trim() || savingRename}
                className="noteloo-press h-9 text-[13px] shadow-none"
              >
                {savingRename ? 'Saving…' : 'Save Name'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && onCloseDelete()}>
        <DialogContent className="max-w-md border-[rgb(var(--noteloo-border-rgb)/0.85)] bg-[var(--noteloo-elevated)] p-6">
          <DialogHeader className="mb-5 space-y-1.5">
            <DialogTitle className="noteloo-recordings-heading font-display text-lg font-semibold tracking-[-0.02em]">
              Delete Live Recording
            </DialogTitle>
            <DialogDescription className="noteloo-recordings-prose text-[13px] leading-[1.55] text-[var(--noteloo-text-secondary)]">
              Are you sure you want to delete &ldquo;{deleteTarget?.title}&rdquo;? This cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={onCloseDelete}
              disabled={deleting}
              className="noteloo-press h-9 text-[13px]"
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={onConfirmDelete}
              disabled={deleting}
              className="noteloo-press h-9 text-[13px] shadow-none"
            >
              {deleting ? 'Deleting…' : 'Delete Recording'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
