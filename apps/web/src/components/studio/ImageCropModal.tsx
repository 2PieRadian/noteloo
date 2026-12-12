import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ExportAspectRatio } from '@noteloo/shared';
import {
  compute2DBlackWindowDimensions,
  computeDefault2DCropRect,
  moveCropRect,
  resizeCropRect,
  type CropRect,
  type CropResizeHandle,
} from '@noteloo/visual-engine';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Label,
  Switch,
} from '@noteloo/ui';
import { Crop, RotateCcw } from 'lucide-react';

const MAX_CROPPED_OUTPUT_EDGE = 2560;
const EXPORT_BASE_DIMS: Record<ExportAspectRatio, { width: number; height: number }> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
};

const HANDLE_SPECS: {
  id: CropResizeHandle;
  className: string;
}[] = [
  { id: 'nw', className: '-left-1.5 -top-1.5 cursor-nwse-resize' },
  { id: 'ne', className: '-right-1.5 -top-1.5 cursor-nesw-resize' },
  { id: 'sw', className: '-bottom-1.5 -left-1.5 cursor-nesw-resize' },
  { id: 'se', className: '-bottom-1.5 -right-1.5 cursor-nwse-resize' },
  { id: 'n', className: 'left-1/2 -top-1.5 -translate-x-1/2 cursor-ns-resize' },
  { id: 's', className: 'left-1/2 -bottom-1.5 -translate-x-1/2 cursor-ns-resize' },
  { id: 'w', className: '-left-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize' },
  { id: 'e', className: '-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize' },
];

type DragState =
  | {
      mode: 'move';
      startX: number;
      startY: number;
      startRect: CropRect;
      scaleX: number;
      scaleY: number;
    }
  | {
      mode: 'resize';
      handle: CropResizeHandle;
      startX: number;
      startY: number;
      startRect: CropRect;
      scaleX: number;
      scaleY: number;
    };

export interface ImageCropModalProps {
  open: boolean;
  imageSrc: string | null;
  viewportWidth: number;
  viewportHeight: number;
  keyHeight2D: number;
  exportAspectRatio?: ExportAspectRatio;
  portalContainer?: HTMLElement | null;
  onCancel: () => void;
  onConfirm: (croppedDataUrl: string, originalSrc: string) => void;
}

export function ImageCropModal({
  open,
  imageSrc,
  viewportWidth,
  viewportHeight,
  keyHeight2D,
  exportAspectRatio,
  portalContainer,
  onCancel,
  onConfirm,
}: ImageCropModalProps): React.JSX.Element {
  const imgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const [targetMode, setTargetMode] = useState<'viewport' | 'export'>('viewport');
  const [lockAspect, setLockAspect] = useState(true);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [cropRect, setCropRect] = useState<CropRect | null>(null);

  const blackWindow = useMemo(() => {
    if (targetMode === 'export' && exportAspectRatio) {
      const exp = EXPORT_BASE_DIMS[exportAspectRatio];
      return compute2DBlackWindowDimensions(exp.width, exp.height, keyHeight2D);
    }
    return compute2DBlackWindowDimensions(viewportWidth, viewportHeight, keyHeight2D);
  }, [targetMode, exportAspectRatio, viewportWidth, viewportHeight, keyHeight2D]);

  useEffect(() => {
    if (!open) {
      setTargetMode('viewport');
      setLockAspect(true);
      setNaturalSize(null);
      setCropRect(null);
      dragRef.current = null;
    }
  }, [open]);

  // Recompute default crop rectangle dynamically when image loads or black window dimensions change
  useEffect(() => {
    if (!open || !naturalSize) return;
    setCropRect(
      computeDefault2DCropRect(naturalSize.width, naturalSize.height, blackWindow.aspect),
    );
  }, [open, naturalSize, blackWindow.aspect]);

  const handleImageLoad = () => {
    const img = imgRef.current;
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
    const dims = { width: img.naturalWidth, height: img.naturalHeight };
    setNaturalSize(dims);
    setCropRect(computeDefault2DCropRect(dims.width, dims.height, blackWindow.aspect));
  };

  const handleResetCrop = () => {
    if (!naturalSize) return;
    setCropRect(
      computeDefault2DCropRect(naturalSize.width, naturalSize.height, blackWindow.aspect),
    );
  };

  const beginDrag = (
    e: React.PointerEvent,
    mode: 'move' | 'resize',
    handle?: CropResizeHandle,
  ) => {
    const img = imgRef.current;
    if (!img || !cropRect || !naturalSize) return;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);

    const scaleX = naturalSize.width / rect.width;
    const scaleY = naturalSize.height / rect.height;

    dragRef.current =
      mode === 'move'
        ? {
            mode: 'move',
            startX: e.clientX,
            startY: e.clientY,
            startRect: cropRect,
            scaleX,
            scaleY,
          }
        : {
            mode: 'resize',
            handle: handle!,
            startX: e.clientX,
            startY: e.clientY,
            startRect: cropRect,
            scaleX,
            scaleY,
          };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || !naturalSize) return;
    const dx = (e.clientX - drag.startX) * drag.scaleX;
    const dy = (e.clientY - drag.startY) * drag.scaleY;

    if (drag.mode === 'move') {
      setCropRect(moveCropRect(drag.startRect, dx, dy, naturalSize.width, naturalSize.height));
    } else {
      setCropRect(
        resizeCropRect(
          drag.startRect,
          drag.handle,
          dx,
          dy,
          naturalSize.width,
          naturalSize.height,
          lockAspect ? blackWindow.aspect : null,
        ),
      );
    }
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const handleApplyCrop = () => {
    const img = imgRef.current;
    if (!img || !cropRect || !imageSrc) return;

    const srcW = Math.max(1, Math.round(cropRect.width));
    const srcH = Math.max(1, Math.round(cropRect.height));
    const downscale = Math.min(1, MAX_CROPPED_OUTPUT_EDGE / Math.max(srcW, srcH));
    const outW = Math.max(1, Math.round(srcW * downscale));
    const outH = Math.max(1, Math.round(srcH * downscale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      onConfirm(imageSrc, imageSrc);
      return;
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      img,
      cropRect.x,
      cropRect.y,
      cropRect.width,
      cropRect.height,
      0,
      0,
      outW,
      outH,
    );

    const webpUrl = canvas.toDataURL('image/webp', 0.92);
    const outUrl = webpUrl.startsWith('data:image/webp')
      ? webpUrl
      : canvas.toDataURL('image/png');
    onConfirm(outUrl, imageSrc);
  };

  const pctBox =
    naturalSize && cropRect
      ? {
          left: `${(cropRect.x / naturalSize.width) * 100}%`,
          top: `${(cropRect.y / naturalSize.height) * 100}%`,
          width: `${(cropRect.width / naturalSize.width) * 100}%`,
          height: `${(cropRect.height / naturalSize.height) * 100}%`,
        }
      : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent
        container={portalContainer ?? undefined}
        className="max-w-2xl select-none noteloo-interactive"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Crop className="h-4 w-4 text-[#22D3EE]" />
            Crop 2D Falling-Notes Background
          </DialogTitle>
          <DialogDescription>
            Default crop window matches the exact dimensions of the 2D falling-notes black window
            above your keys.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* Dynamic Black Window Info + Optional Export Preset Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#292933] bg-[#09090B] px-3 py-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="cyan" className="font-mono text-[10px]">
                Window: {blackWindow.widthPx}×{blackWindow.heightPx} px ({blackWindow.aspect.toFixed(2)}:1)
              </Badge>
              <span className="font-mono text-[#A1A1AA]">
                Key Height {keyHeight2D.toFixed(2)}x
              </span>
              {cropRect && (
                <span className="font-mono text-[#E4E4E7]">
                  • Crop: {Math.round(cropRect.width)}×{Math.round(cropRect.height)} px
                </span>
              )}
            </div>

            {exportAspectRatio && (
              <div className="flex items-center rounded-md border border-[#292933] bg-[#121216] p-0.5">
                <Button
                  type="button"
                  size="sm"
                  variant={targetMode === 'viewport' ? 'default' : 'ghost'}
                  className="h-6 px-2 text-[10px]"
                  onClick={() => setTargetMode('viewport')}
                >
                  Current Window
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={targetMode === 'export' ? 'default' : 'ghost'}
                  className="h-6 px-2 text-[10px]"
                  onClick={() => setTargetMode('export')}
                >
                  Export {exportAspectRatio}
                </Button>
              </div>
            )}
          </div>

          {/* Interactive Crop Canvas */}
          <div className="flex max-h-[52vh] min-h-[220px] w-full items-center justify-center overflow-hidden rounded-lg border border-[#292933] bg-[#050507] p-3">
            {imageSrc && (
              <div className="relative inline-block max-h-[48vh] max-w-full overflow-hidden select-none">
                <img
                  ref={imgRef}
                  src={imageSrc}
                  alt="Crop 2D background"
                  onLoad={handleImageLoad}
                  draggable={false}
                  style={{ WebkitUserDrag: 'none' } as React.CSSProperties}
                  className="block max-h-[48vh] max-w-full select-none object-contain"
                />

                {pctBox && (
                  <div
                    role="region"
                    aria-label="Crop selection window"
                    onPointerDown={(e) => beginDrag(e, 'move')}
                    onPointerMove={handlePointerMove}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    style={{
                      ...pctBox,
                      boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.65)',
                    }}
                    className="absolute cursor-move touch-none border-2 border-[#22D3EE]"
                  >
                    {/* Rule of thirds guides */}
                    <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/20" />
                    <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/20" />
                    <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/20" />
                    <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/20" />

                    {/* 8 Resize handles */}
                    {HANDLE_SPECS.map((h) => (
                      <div
                        key={h.id}
                        aria-label={`Resize ${h.id}`}
                        onPointerDown={(e) => beginDrag(e, 'resize', h.id)}
                        onPointerMove={handlePointerMove}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        className={`absolute h-3 w-3 rounded-sm border border-[#09090B] bg-[#22D3EE] shadow ${h.className}`}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <Switch
                  aria-label="Lock Black Window Ratio"
                  checked={lockAspect}
                  onCheckedChange={(v) => {
                    setLockAspect(v);
                    if (v && naturalSize) {
                      setCropRect(
                        computeDefault2DCropRect(
                          naturalSize.width,
                          naturalSize.height,
                          blackWindow.aspect,
                        ),
                      );
                    }
                  }}
                />
                <Label className="text-xs">Lock Black Window Ratio</Label>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs text-[#A1A1AA]"
                onClick={handleResetCrop}
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
              {imageSrc && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => onConfirm(imageSrc, imageSrc)}
                >
                  Use Full Image
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={!cropRect}
                onClick={handleApplyCrop}
                className="gap-1.5"
              >
                <Crop className="h-3.5 w-3.5" />
                Apply Crop
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
