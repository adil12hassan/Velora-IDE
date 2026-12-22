import { useEffect, useMemo, useState } from "react";
import { documentContent, useDocumentVersion } from "../lib/documents";

/**
 * A live SVG preview. The source is rendered through an <img> data URL,
 * which is the sandbox: scripts inside an SVG never run in an image
 * context, and external references are not fetched. Editing the source
 * — or another tool changing the file on disk, which the watcher
 * reports — re-renders within a beat.
 */
export function SvgPreview({ path, name }: { path: string; name: string }) {
  const version = useDocumentVersion(path);
  const [settled, setSettled] = useState(version);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(version), 200);
    return () => window.clearTimeout(timer);
  }, [version]);

  const source = useMemo(() => {
    void settled;
    return documentContent(path);
  }, [path, settled]);

  const looksLikeSvg = /<svg[\s>]/i.test(source);
  const dataUrl = useMemo(
    () =>
      looksLikeSvg
        ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`
        : null,
    [source, looksLikeSvg],
  );
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [dataUrl]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="soft-scroll flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
        {dataUrl && !failed ? (
          <div
            className="rounded-2xl border border-line p-4"
            style={{
              background:
                "repeating-conic-gradient(var(--glass-soft) 0% 25%, transparent 0% 50%) 0 0 / 18px 18px",
            }}
          >
            <img
              src={dataUrl}
              alt={`Preview of ${name}`}
              draggable={false}
              onError={() => setFailed(true)}
              style={{ maxWidth: "min(720px, 80vw)", maxHeight: "calc(100vh - 340px)" }}
              className="block h-auto w-auto min-w-[120px]"
            />
          </div>
        ) : (
          <p className="max-w-sm text-center text-[12.5px] leading-relaxed text-ink3">
            {looksLikeSvg
              ? "This SVG does not render yet — the preview returns as soon as the markup is valid again."
              : "No <svg> element yet. The preview appears as soon as the source has one."}
          </p>
        )}
      </div>
      <p className="flex-none pb-4 text-center text-[11px] text-ink3">
        Live preview · sandboxed, scripts inside the SVG never run
      </p>
    </div>
  );
}
