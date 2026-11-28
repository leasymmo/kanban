import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { RotateCcw, Upload, ZoomIn, ZoomOut } from 'lucide-react';

const STAGE_SIZE = 240;
const CROP_SIZE = 224;
const CROP_MARGIN = (STAGE_SIZE - CROP_SIZE) / 2;
const OUTPUT_SIZE = 256;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3.5;
const MAX_CLIENT_BYTES = 8 * 1024 * 1024;

export interface AvatarCropperHandle {
  exportBlob: () => Promise<Blob>;
  hasImage: boolean;
}

interface AvatarCropperProps {
  onImageReadyChange?: (ready: boolean) => void;
  onError?: (msg: string | null) => void;
  disabled?: boolean;
}

interface ImageMetrics {
  naturalWidth: number;
  naturalHeight: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function computePanBounds(metrics: ImageMetrics | null, zoom: number) {
  if (!metrics) {
    return { scale: 1, renderW: CROP_SIZE, renderH: CROP_SIZE, maxOffsetX: 0, maxOffsetY: 0 };
  }
  const minSide = Math.min(metrics.naturalWidth, metrics.naturalHeight);
  const baseScale = CROP_SIZE / Math.max(1, minSide);
  const scale = baseScale * zoom;
  const renderW = metrics.naturalWidth * scale;
  const renderH = metrics.naturalHeight * scale;
  return {
    scale,
    renderW,
    renderH,
    maxOffsetX: Math.max(0, (renderW - CROP_SIZE) / 2),
    maxOffsetY: Math.max(0, (renderH - CROP_SIZE) / 2),
  };
}

/**
 * Éditeur de recadrage et de zoom circulaire sans dépendance externe pour l'avatar utilisateur.
 */
export const AvatarCropper = React.forwardRef<AvatarCropperHandle, AvatarCropperProps>(
  ({ onImageReadyChange, onError, disabled = false }, ref) => {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const imgRef = useRef<HTMLImageElement | null>(null);
    const objectUrlRef = useRef<string | null>(null);
    const dragStateRef = useRef<{
      pointerId: number;
      startX: number;
      startY: number;
      originOffsetX: number;
      originOffsetY: number;
    } | null>(null);

    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [metrics, setMetrics] = useState<ImageMetrics | null>(null);
    const [zoom, setZoom] = useState<number>(1);
    const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [isDropActive, setIsDropActive] = useState(false);

    useEffect(() => {
      return () => {
        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
          objectUrlRef.current = null;
        }
      };
    }, []);

    const clearImage = useCallback(() => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      setPreviewUrl(null);
      setMetrics(null);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      onImageReadyChange?.(false);
    }, [onImageReadyChange]);

    const handleFile = useCallback(
      (file: File | null | undefined) => {
        if (!file || disabled) return;
        onError?.(null);

        if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
          onError?.('Format non supporté. Sélectionnez une image JPG, PNG, WebP ou GIF.');
          return;
        }

        if (file.size <= 0 || file.size > MAX_CLIENT_BYTES) {
          onError?.('L\'image est trop volumineuse (maximum 8 Mo).');
          return;
        }

        const nextUrl = URL.createObjectURL(file);
        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
        }
        objectUrlRef.current = nextUrl;
        setMetrics(null);
        setZoom(1);
        setOffset({ x: 0, y: 0 });
        setPreviewUrl(nextUrl);
      },
      [disabled, onError]
    );

    const handleImageLoaded = useCallback(
      (e: React.SyntheticEvent<HTMLImageElement>) => {
        const img = e.currentTarget;
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        if (w < 16 || h < 16) {
          clearImage();
          onError?.('L\'image est trop petite (minimum 16 × 16 pixels).');
          return;
        }
        imgRef.current = img;
        setMetrics({ naturalWidth: w, naturalHeight: h });
        setZoom(1);
        setOffset({ x: 0, y: 0 });
        onImageReadyChange?.(true);
      },
      [clearImage, onError, onImageReadyChange]
    );

    const handleImageError = useCallback(() => {
      clearImage();
      onError?.('Impossible de lire ce fichier image.');
    }, [clearImage, onError]);

    const applyZoom = useCallback(
      (nextZoomRaw: number) => {
        const nextZoom = clamp(Math.round(nextZoomRaw * 100) / 100, MIN_ZOOM, MAX_ZOOM);
        setZoom(nextZoom);
        setOffset((prev) => {
          const bounds = computePanBounds(metrics, nextZoom);
          return {
            x: clamp(prev.x, -bounds.maxOffsetX, bounds.maxOffsetX),
            y: clamp(prev.y, -bounds.maxOffsetY, bounds.maxOffsetY),
          };
        });
      },
      [metrics]
    );

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!metrics || disabled) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originOffsetX: offset.x,
        originOffsetY: offset.y,
      };
      setIsDragging(true);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== e.pointerId || !metrics) return;
      const bounds = computePanBounds(metrics, zoom);
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      setOffset({
        x: clamp(drag.originOffsetX + dx, -bounds.maxOffsetX, bounds.maxOffsetX),
        y: clamp(drag.originOffsetY + dy, -bounds.maxOffsetY, bounds.maxOffsetY),
      });
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragStateRef.current?.pointerId === e.pointerId) {
        dragStateRef.current = null;
        setIsDragging(false);
      }
    };

    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      if (!metrics || disabled) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      applyZoom(zoom + delta);
    };

    useImperativeHandle(
      ref,
      () => ({
        hasImage: Boolean(previewUrl && metrics),
        exportBlob: async () => {
          const img = imgRef.current;
          if (!img || !metrics) {
            throw new Error('Aucune image sélectionnée.');
          }
          const bounds = computePanBounds(metrics, zoom);
          const imgLeft = STAGE_SIZE / 2 + offset.x - bounds.renderW / 2;
          const imgTop = STAGE_SIZE / 2 + offset.y - bounds.renderH / 2;
          const sx = (CROP_MARGIN - imgLeft) / bounds.scale;
          const sy = (CROP_MARGIN - imgTop) / bounds.scale;
          const sSize = CROP_SIZE / bounds.scale;

          const canvas = document.createElement('canvas');
          canvas.width = OUTPUT_SIZE;
          canvas.height = OUTPUT_SIZE;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            throw new Error('Canvas indisponible pour exporter l\'image.');
          }

          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, sx, sy, sSize, sSize, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);

          const toBlobWithMime = (mime: string, quality: number) =>
            new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));

          const webpBlob = await toBlobWithMime('image/webp', 0.88);
          if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0) {
            return webpBlob;
          }

          const jpegBlob = await toBlobWithMime('image/jpeg', 0.88);
          if (jpegBlob && jpegBlob.size > 0) {
            return jpegBlob;
          }

          const pngBlob = await toBlobWithMime('image/png', 1);
          if (pngBlob && pngBlob.size > 0) {
            return pngBlob;
          }

          throw new Error('Impossible de générer l\'image recadrée.');
        },
      }),
      [metrics, offset.x, offset.y, previewUrl, zoom]
    );

    const bounds = computePanBounds(metrics, zoom);
    const previewSize = 44;
    const previewRatio = previewSize / CROP_SIZE;

    return (
      <div className="space-y-3.5">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
          disabled={disabled}
          onChange={(e) => {
            const chosen = e.target.files?.[0];
            handleFile(chosen);
            e.target.value = '';
          }}
          className="sr-only"
          aria-label="Sélectionner une image d'avatar"
        />

        {!previewUrl ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!disabled) setIsDropActive(true);
            }}
            onDragLeave={() => setIsDropActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDropActive(false);
              handleFile(e.dataTransfer.files?.[0]);
            }}
            className={`rounded-cdh-xl border border-dashed p-5 text-center transition-colors ${
              isDropActive
                ? 'border-[var(--cdh-accent)] bg-[var(--cdh-accent-soft)]'
                : 'border-[var(--cdh-border-subtle)] bg-[var(--cdh-surface-control)]/70 hover:bg-[var(--cdh-surface-control)]'
            }`}
          >
            <div className="mx-auto w-11 h-11 rounded-full bg-[var(--cdh-accent-soft)] text-[var(--cdh-accent)] flex items-center justify-center mb-2.5">
              <Upload className="w-5 h-5" strokeWidth={2} />
            </div>
            <p className="text-[13px] font-semibold text-[var(--cdh-text-primary)]">
              Importer une photo de profil
            </p>
            <p className="text-[11.5px] text-[var(--cdh-text-secondary)] mt-1">
              Glissez une image ici ou parcourez vos fichiers (JPG, PNG, WebP · 8 Mo max)
            </p>
            <button
              type="button"
              disabled={disabled}
              onClick={() => fileInputRef.current?.click()}
              className="mt-3.5 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-cdh-md bg-[var(--cdh-accent)] hover:opacity-90 text-white text-[12px] font-semibold shadow-sm transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" strokeWidth={2.2} />
              Choisir une image
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3.5">
            {/* Scène interactive de rognage */}
            <div className="flex flex-col sm:flex-row items-center gap-4 w-full justify-center">
              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onWheel={handleWheel}
                style={{ width: STAGE_SIZE, height: STAGE_SIZE, touchAction: 'none' }}
                className={`relative rounded-cdh-xl overflow-hidden bg-slate-950/90 border border-[var(--cdh-border-subtle)] select-none shrink-0 ${
                  isDragging ? 'cursor-grabbing' : 'cursor-grab'
                }`}
                aria-label="Zone de recadrage : glissez pour repositionner et utilisez le curseur pour zoomer"
              >
                <img
                  src={previewUrl}
                  alt="Aperçu du recadrage"
                  onLoad={handleImageLoaded}
                  onError={handleImageError}
                  draggable={false}
                  style={
                    metrics
                      ? {
                          width: `${bounds.renderW}px`,
                          height: `${bounds.renderH}px`,
                          maxWidth: 'none',
                          left: `${STAGE_SIZE / 2 + offset.x - bounds.renderW / 2}px`,
                          top: `${STAGE_SIZE / 2 + offset.y - bounds.renderH / 2}px`,
                        }
                      : undefined
                  }
                  className="absolute pointer-events-none select-none"
                />

                {/* Masque circulaire sombre autour de la zone conservée */}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    background: `radial-gradient(circle ${CROP_SIZE / 2}px at center, transparent ${
                      CROP_SIZE / 2 - 1
                    }px, rgba(10, 15, 28, 0.62) ${CROP_SIZE / 2}px)`,
                  }}
                />
                <div
                  aria-hidden="true"
                  style={{
                    width: CROP_SIZE,
                    height: CROP_SIZE,
                    left: CROP_MARGIN,
                    top: CROP_MARGIN,
                  }}
                  className="absolute rounded-full border-2 border-white/85 shadow-[0_0_0_1px_rgba(0,0,0,0.25)] pointer-events-none"
                />
              </div>

              {/* Aperçu temps réel + changement rapide */}
              <div className="flex sm:flex-col items-center gap-3">
                <div className="flex flex-col items-center gap-1.5">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cdh-text-tertiary)]">
                    Rendu final
                  </span>
                  <div
                    style={{ width: previewSize, height: previewSize }}
                    className="relative rounded-full overflow-hidden ring-2 ring-[var(--cdh-accent)]/40 shadow-sm bg-slate-900"
                  >
                    {metrics && (
                      <img
                        src={previewUrl}
                        alt=""
                        aria-hidden="true"
                        style={{
                          width: `${bounds.renderW * previewRatio}px`,
                          height: `${bounds.renderH * previewRatio}px`,
                          maxWidth: 'none',
                          left: `${previewSize / 2 + offset.x * previewRatio - (bounds.renderW * previewRatio) / 2}px`,
                          top: `${previewSize / 2 + offset.y * previewRatio - (bounds.renderH * previewRatio) / 2}px`,
                        }}
                        className="absolute pointer-events-none select-none"
                      />
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-cdh-md bg-[var(--cdh-surface-control)] hover:bg-[var(--cdh-surface-control-hover)] border border-[var(--cdh-border-hairline)] text-[11.5px] font-semibold text-[var(--cdh-text-primary)] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" strokeWidth={2} />
                  Changer
                </button>
              </div>
            </div>

            {/* Contrôles de zoom et recentrage */}
            <div className="w-full max-w-sm bg-[var(--cdh-surface-control)] border border-[var(--cdh-border-hairline)] rounded-cdh-lg px-3 py-2 flex items-center gap-2.5">
              <button
                type="button"
                disabled={disabled || zoom <= MIN_ZOOM}
                onClick={() => applyZoom(zoom - 0.15)}
                aria-label="Dézoomer"
                className="w-7 h-7 rounded-cdh-sm flex items-center justify-center text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control-hover)] disabled:opacity-35 transition-colors cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" strokeWidth={2} />
              </button>

              <input
                type="range"
                aria-label="Niveau de zoom"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={0.02}
                value={zoom}
                disabled={disabled || !metrics}
                onChange={(e) => applyZoom(Number(e.target.value))}
                className="flex-1 accent-[var(--cdh-accent)] cursor-pointer"
              />

              <button
                type="button"
                disabled={disabled || zoom >= MAX_ZOOM}
                onClick={() => applyZoom(zoom + 0.15)}
                aria-label="Zoomer"
                className="w-7 h-7 rounded-cdh-sm flex items-center justify-center text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control-hover)] disabled:opacity-35 transition-colors cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" strokeWidth={2} />
              </button>

              <span className="text-[11px] font-mono tabular-nums text-[var(--cdh-text-secondary)] w-9 text-right">
                {zoom.toFixed(1)}×
              </span>

              <button
                type="button"
                disabled={disabled}
                onClick={() => {
                  setZoom(1);
                  setOffset({ x: 0, y: 0 });
                }}
                title="Recentrer"
                aria-label="Recentrer et réinitialiser le zoom"
                className="w-7 h-7 rounded-cdh-sm flex items-center justify-center text-[var(--cdh-text-secondary)] hover:text-[var(--cdh-text-primary)] hover:bg-[var(--cdh-surface-control-hover)] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" strokeWidth={2} />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }
);

AvatarCropper.displayName = 'AvatarCropper';
