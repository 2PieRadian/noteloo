import React, { useRef, useState } from 'react';
import type { BackgroundImageFit, EnvironmentConfig, ExportAspectRatio } from '@noteloo/shared';
import { compute2DBlackWindowDimensions } from '@noteloo/visual-engine';
import {
  Button,
  ColorPicker,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Slider,
  TooltipProvider,
} from '@noteloo/ui';
import { Crop, Image as ImageIcon, Trash2, Upload } from 'lucide-react';
import { ImageCropModal } from './ImageCropModal.js';
import { InfoLabel } from './InspectorControls.js';

const MAX_CACHED_ORIGINALS = 8;
const originalSourceByCroppedUrl = new Map<string, string>();

export function rememberCropped2DImageSource(croppedUrl: string, originalSrc: string): void {
  if (originalSourceByCroppedUrl.size >= MAX_CACHED_ORIGINALS) {
    const oldest = originalSourceByCroppedUrl.keys().next().value;
    if (oldest !== undefined) originalSourceByCroppedUrl.delete(oldest);
  }
  originalSourceByCroppedUrl.set(croppedUrl, originalSrc);
}

export type Background2DPatch = Partial<
  Pick<
    EnvironmentConfig,
    | 'background2DColor'
    | 'background2DOpacity'
    | 'background2DImageUrl'
    | 'background2DImageOpacity'
    | 'background2DImageFit'
  >
>;

export interface Background2DControlsProps {
  backgroundColor: string;
  backgroundOpacity: number;
  imageUrl: string | null;
  imageOpacity: number;
  imageFit: BackgroundImageFit;
  viewportWidth: number;
  viewportHeight: number;
  keyHeight2D: number;
  exportAspectRatio?: ExportAspectRatio;
  onChange: (patch: Background2DPatch) => void;
  portalContainer?: HTMLElement | null;
}

export function Background2DControls({
  backgroundColor,
  backgroundOpacity,
  imageUrl,
  imageOpacity,
  imageFit,
  viewportWidth,
  viewportHeight,
  keyHeight2D,
  exportAspectRatio,
  onChange,
  portalContainer,
}: Background2DControlsProps): React.JSX.Element {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [cropSrc, setCropSrc] = useState<string | null>(null);

  const blackWindow = compute2DBlackWindowDimensions(viewportWidth, viewportHeight, keyHeight2D);

  const handleImageSelect = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCropSrc(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleOpenRecrop = () => {
    if (!imageUrl) return;
    setCropSrc(originalSourceByCroppedUrl.get(imageUrl) ?? imageUrl);
  };

  return (
    <TooltipProvider delayDuration={180} skipDelayDuration={300}>
      <div className="space-y-2.5">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImageSelect(f);
            e.target.value = '';
          }}
        />

        <div className="flex items-center justify-between gap-2">
          <InfoLabel
            label="Backdrop Color"
            tooltip="Solid color shown behind falling notes in 2D mode (and behind transparent areas of a backdrop image)."
            portalContainer={portalContainer}
          />
          <div className="flex shrink-0 items-center gap-2">
            <span className="font-mono text-[10px] text-[#A1A1AA]">
              {backgroundColor.toUpperCase()}
            </span>
            <ColorPicker
              value={backgroundColor}
              onChange={(v) => onChange({ background2DColor: v })}
              aria-label="2D Background Color"
              align="end"
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <InfoLabel
              label="Backdrop Opacity"
              tooltip="Transparency of the entire 2D backdrop layer. Lower values let the dark canvas show through."
              portalContainer={portalContainer}
            />
            <span className="font-mono text-[11px] text-[#A1A1AA]">
              {backgroundOpacity.toFixed(2)}
            </span>
          </div>
          <Slider
            aria-label="2D Background Opacity"
            value={[backgroundOpacity]}
            min={0}
            max={1}
            step={0.05}
            onValueChange={([v]) => v !== undefined && onChange({ background2DOpacity: v })}
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <InfoLabel
              label="Backdrop Image"
              tooltip="Upload and crop a custom image fitted to the 2D falling-notes window above the piano keys."
              portalContainer={portalContainer}
            />
            <span className="font-mono text-[10px] text-[#A1A1AA]">
              {blackWindow.widthPx}×{blackWindow.heightPx}
            </span>
          </div>
          {imageUrl ? (
            <div className="space-y-2">
              <div className="relative h-14 w-full overflow-hidden rounded-lg border border-[#292933] bg-black">
                <div
                  className="absolute inset-0"
                  style={{
                    backgroundColor,
                    opacity: backgroundOpacity,
                  }}
                />
                <img
                  src={imageUrl}
                  alt="2D falling notes background preview"
                  draggable={false}
                  style={{
                    objectFit: imageFit === 'stretch' ? 'fill' : imageFit,
                    opacity: imageOpacity * backgroundOpacity,
                    WebkitUserDrag: 'none',
                  } as React.CSSProperties}
                  className="relative h-full w-full select-none"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 flex-1 gap-1 px-2 text-[11px]"
                  onClick={handleOpenRecrop}
                >
                  <Crop className="h-3 w-3 text-[#22D3EE]" />
                  Crop
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 flex-1 gap-1 px-2 text-[11px]"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-3 w-3" />
                  Replace
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Remove 2D Background Image"
                  title="Remove 2D Background Image"
                  className="h-7 w-7 text-[#A1A1AA] hover:text-[#EF4444]"
                  onClick={() => onChange({ background2DImageUrl: null })}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="w-full gap-2 text-xs"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImageIcon className="h-3.5 w-3.5 text-[#22D3EE]" />
              Upload &amp; Crop 2D Image
            </Button>
          )}
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <InfoLabel
              label="Image Opacity"
              tooltip="Controls how clearly the backdrop image shows over the solid backdrop color."
              portalContainer={portalContainer}
            />
            <span className="font-mono text-[11px] text-[#A1A1AA]">
              {imageOpacity.toFixed(2)}
            </span>
          </div>
          <Slider
            aria-label="2D Image Opacity"
            value={[imageOpacity]}
            min={0}
            max={1}
            step={0.05}
            onValueChange={([v]) => v !== undefined && onChange({ background2DImageOpacity: v })}
          />
        </div>

        {imageUrl && (
          <div className="space-y-1">
            <InfoLabel
              label="Image Fit"
              tooltip="Cover fills the entire area (cropping edges if needed), Contain shows the whole image inside, and Stretch fills edge-to-edge."
              portalContainer={portalContainer}
            />
            <Select
              value={imageFit}
              onValueChange={(v) => onChange({ background2DImageFit: v as BackgroundImageFit })}
            >
              <SelectTrigger aria-label="2D Image Fit" className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent container={portalContainer ?? undefined}>
                <SelectItem value="cover">Cover (Fill Area)</SelectItem>
                <SelectItem value="contain">Contain (Fit Inside)</SelectItem>
                <SelectItem value="stretch">Stretch</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}

        <ImageCropModal
          open={cropSrc !== null}
          imageSrc={cropSrc}
          viewportWidth={viewportWidth}
          viewportHeight={viewportHeight}
          keyHeight2D={keyHeight2D}
          exportAspectRatio={exportAspectRatio}
          portalContainer={portalContainer}
          onCancel={() => setCropSrc(null)}
          onConfirm={(croppedUrl, originalSrc) => {
            rememberCropped2DImageSource(croppedUrl, originalSrc);
            onChange({ background2DImageUrl: croppedUrl });
            setCropSrc(null);
          }}
        />
      </div>
    </TooltipProvider>
  );
}
