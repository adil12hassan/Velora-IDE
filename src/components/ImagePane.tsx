import { useState } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { formatBytes } from "../lib/files";
import type { OpenDocument } from "../lib/types";

/**
 * An image, shown rather than edited. Fit by default, zoom in steps,
 * actual size on request. A checkerboard sits behind it so transparency
 * reads as transparency instead of as part of the picture.
 */
export function ImagePane({
  document: doc,
  onDimensions,
}: {
  document: OpenDocument;
  onDimensions: (path: string, width: number, height: number) => void;
}) {
  const [zoom, setZoom] = useState<number | null>(null); // null = fit
  const step = (factor: number) =>
    setZoom((current) => {
      const base = current ?? 1;
      return Math.min(8, Math.max(0.1, Math.round(base * factor * 100) / 100));
    });

  if (!doc.imageDataUrl) {
    return (
      <div className="flex h-full items-center justify-center px-8 text-center text-sm text-ink3">
        Velora could not load this image.
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="soft-scroll min-h-0 flex-1 overflow-auto p-6">
        <div
          className="mx-auto w-fit max-w-full rounded-2xl border border-line p-3"
          style={{
            background:
              "repeating-conic-gradient(var(--glass-soft) 0% 25%, transparent 0% 50%) 0 0 / 18px 18px",
          }}
        >
          <img
            src={doc.imageDataUrl}
            alt={doc.name}
            draggable={false}
            onLoad={(event) =>
              onDimensions(
                doc.path,
                event.currentTarget.naturalWidth,
                event.currentTarget.naturalHeight,
              )
            }
            style={
              zoom === null
                ? { maxWidth: "100%", maxHeight: "calc(100vh - 320px)" }
                : {
                    width: doc.imageWidth ? doc.imageWidth * zoom : undefined,
                    maxWidth: "none",
                  }
            }
            className="block h-auto rounded-lg"
          />
        </div>
      </div>
      <div className="flex flex-none items-center justify-center gap-2 pb-4 text-[11.5px] text-ink3">
        <span className="tabular-nums">
          {doc.imageWidth && doc.imageHeight
            ? `${doc.imageWidth.toLocaleString()} × ${doc.imageHeight.toLocaleString()} · `
            : ""}
          {formatBytes(doc.size)}
          {doc.imageMime ? ` · ${doc.imageMime.replace("image/", "").toUpperCase()}` : ""}
        </span>
        <span aria-hidden className="h-3.5 w-px bg-line" />
        <button type="button" className="icon-btn border border-line bg-glass-soft" title="Zoom out" onClick={() => step(0.8)}>
          <ZoomOut size={13} />
        </button>
        <button
          type="button"
          className="rounded-full border border-line bg-glass-soft px-3 py-1 font-[580] text-ink2"
          title="Fit to the sheet"
          onClick={() => setZoom(null)}
        >
          {zoom === null ? "Fit" : `${Math.round(zoom * 100)}%`}
        </button>
        <button type="button" className="icon-btn border border-line bg-glass-soft" title="Zoom in" onClick={() => step(1.25)}>
          <ZoomIn size={13} />
        </button>
        <button type="button" className="icon-btn border border-line bg-glass-soft" title="Actual size (100%)" onClick={() => setZoom(1)}>
          <Maximize2 size={13} />
        </button>
      </div>
    </div>
  );
}
