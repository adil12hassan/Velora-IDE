import { useEffect, useMemo, useState } from "react";
import { Braces, Hash, Layers, Shapes, SquareFunction, Type } from "lucide-react";
import { dotColour, formatBytes, languageLabel, relativePath } from "../lib/files";
import { outlineFor, type OutlineItem } from "../lib/outline";
import { documentContent, useCursorLine, useDocumentVersion } from "../lib/documents";
import type { OpenDocument } from "../lib/types";

interface InspectorProps {
  document: OpenDocument | null;
  root: string | null;
  onJump: (line: number) => void;
}

const KIND_ICON: Record<OutlineItem["kind"], typeof Hash> = {
  function: SquareFunction,
  type: Shapes,
  class: Layers,
  constant: Type,
  heading: Hash,
  section: Braces,
};

/**
 * The context card. It answers "what am I looking at, and where can I go
 * inside it?" - real facts about the open document, and an outline read
 * from the text itself. No invented metrics.
 */
export function Inspector({ document: doc, root, onJump }: InspectorProps) {
  const cursorLine = useCursorLine();
  // The outline follows the text, a beat behind the keys: re-reading a
  // whole file on every keystroke would compete with the editor for the
  // thread, and nobody's outline needs to be that eager.
  const version = useDocumentVersion(doc?.path ?? null);
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(version), 240);
    return () => window.clearTimeout(timer);
  }, [version, doc?.path]);
  const content = useMemo(() => {
    void settled;
    return doc ? documentContent(doc.path) : "";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.path, settled]);
  const outline = useMemo(
    () => (doc ? outlineFor(content, doc.language) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc?.path, doc?.language, content],
  );

  const stats = useMemo(() => {
    if (!doc) return null;
    const lines = content === "" ? 0 : content.split("\n").length;
    const words = content.trim() ? content.trim().split(/\s+/).length : 0;
    return { lines, words, characters: content.length };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.path, content]);

  if (!doc || !stats) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6 text-center">
        <p className="font-display text-[17px] text-ink2 italic">Nothing open yet.</p>
        <p className="mt-2 text-[12px] leading-relaxed text-ink3">
          Open a file and this card will describe it, then list everywhere
          worth jumping to inside it.
        </p>
      </div>
    );
  }

  const dirty = doc.dirty;
  // The outline entry you are currently inside.
  const current = [...outline].reverse().find((item) => item.line <= cursorLine);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-5 pt-5 pb-4">
        <p className="eyebrow">{doc.kind === "image" ? "Now viewing" : "Now editing"}</p>
        <div className="mt-2.5 flex items-start gap-2.5">
          <span
            aria-hidden
            className="mt-[7px] h-2 w-2 flex-none rounded-full"
            style={{ background: dotColour(doc.name) }}
          />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-[630] text-ink" title={doc.name}>
              {doc.name}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-ink3" title={doc.path}>
              {doc.source === "scratch"
                ? "Kept inside Velora"
                : root
                  ? relativePath(root, doc.path)
                  : doc.path}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          <Chip>{languageLabel(doc.language, doc.name)}</Chip>
          <Chip>{formatBytes(doc.kind === "image" ? doc.size : new Blob([content]).size)}</Chip>
          <Chip tone={dirty ? "amber" : "jade"}>{dirty ? "Unsaved" : "Saved"}</Chip>
          {doc.saveState && <Chip tone="rose">{doc.saveState === "conflict" ? "Disk conflict" : "Missing on disk"}</Chip>}
        </div>

        {doc.kind === "image" ? (
          <dl className="mt-5 grid grid-cols-3 gap-2">
            <Fact label="Width" value={doc.imageWidth ? `${doc.imageWidth.toLocaleString()}px` : "—"} />
            <Fact label="Height" value={doc.imageHeight ? `${doc.imageHeight.toLocaleString()}px` : "—"} />
            <Fact label="Format" value={(doc.imageMime ?? "image").replace("image/", "").toUpperCase()} />
          </dl>
        ) : (
          <dl className="mt-5 grid grid-cols-3 gap-2">
            <Fact label="Lines" value={compact(stats.lines)} />
            <Fact label="Words" value={compact(stats.words)} />
            <Fact label="Chars" value={compact(stats.characters)} />
          </dl>
        )}

        {doc.modifiedMs !== null && doc.source === "disk" && (
          <p className="mt-4 text-[11px] text-ink3">
            On disk since{" "}
            {new Date(doc.modifiedMs).toLocaleString(undefined, {
              day: "numeric",
              month: "short",
              hour: "numeric",
              minute: "2-digit",
            })}
          </p>
        )}
      </div>

      <div className="mx-5 h-px bg-line" />

      <div className="flex items-baseline justify-between px-5 pt-4 pb-2">
        <p className="eyebrow">Outline</p>
        <span className="text-[10.5px] text-ink3 tabular-nums">
          {outline.length > 0 ? outline.length : ""}
        </span>
      </div>

      <div className="soft-scroll min-h-0 flex-1 overflow-y-auto px-2.5 pb-4">
        {outline.length === 0 ? (
          <p className="px-3 py-4 text-[12px] leading-relaxed text-ink3">
            {doc.kind === "image"
              ? "Images are shown, never edited. Zoom from the sheet; autosave and crash recovery leave this file alone."
              : "No declarations or headings to list in this file. The outline reads the text directly - real symbol services arrive with language servers."}
          </p>
        ) : (
          outline.map((item) => {
            const Icon = KIND_ICON[item.kind];
            const isCurrent = current?.line === item.line && current.name === item.name;
            return (
              <button
                key={`${item.line}:${item.name}`}
                type="button"
                onClick={() => onJump(item.line)}
                className="flex w-full items-center gap-2.5 rounded-xl py-[5px] pr-3 text-left transition-colors duration-150 hover:bg-glass-hover"
                style={{
                  paddingLeft: 12 + Math.min(item.depth, 3) * 13,
                  background: isCurrent ? "var(--accent-soft)" : undefined,
                }}
                title={`Line ${item.line}`}
              >
                <Icon
                  size={13}
                  className="flex-none"
                  style={{ color: isCurrent ? "var(--accent)" : "var(--ink-3)" }}
                />
                <span
                  className="min-w-0 flex-1 truncate text-[12.5px]"
                  style={{
                    color: isCurrent ? "var(--ink)" : "var(--ink-2)",
                    fontWeight: isCurrent ? 600 : 470,
                  }}
                >
                  {item.name}
                </span>
                <span className="flex-none font-mono text-[10px] text-ink3 tabular-nums">
                  {item.line}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function Chip({
  children,
  tone,
}: {
  children: string;
  tone?: "amber" | "jade" | "rose";
}) {
  return (
    <span
      className="rounded-full border border-line bg-glass-soft px-2.5 py-1 text-[10.5px] font-semibold"
      style={{
        color:
          tone === "amber" ? "var(--amber)" : tone === "jade" ? "var(--jade)" : tone === "rose" ? "var(--rose)" : "var(--ink-2)",
      }}
    >
      {children}
    </span>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-line bg-glass-soft px-3 py-2.5">
      <dt className="text-[9.5px] font-semibold tracking-[0.14em] text-ink3 uppercase">
        {label}
      </dt>
      <dd className="mt-0.5 truncate text-[13.5px] font-[620] text-ink tabular-nums">
        {value}
      </dd>
    </div>
  );
}

/** 54,612 does not fit a small card; 54.6k does. */
function compact(value: number): string {
  if (value < 10_000) return value.toLocaleString();
  if (value < 1_000_000) return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${(value / 1_000_000).toFixed(2)}M`;
}
