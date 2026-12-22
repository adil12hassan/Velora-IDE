import { useEffect, useMemo, useRef, useState } from "react";
import { CaseSensitive, LoaderCircle, Search } from "lucide-react";
import { describeError, searchWorkspace } from "../lib/core";
import { baseName, dotColour, relativePath } from "../lib/files";
import type { SearchHit, SearchResult } from "../lib/types";

interface SearchPanelProps {
  root: string;
  /** The panel stays mounted while hidden, so focus has to follow visibility. */
  active: boolean;
  onOpenAt: (path: string, line: number, column: number) => void;
  onLog: (kind: "info" | "error", message: string) => void;
}

export function SearchPanel({ root, active, onOpenAt, onLog }: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [searchedFor, setSearchedFor] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Without this, Ctrl+Shift+F would open the panel while the keyboard
  // stayed in the editor, and your search would land in your code.
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [active]);

  const run = async (value: string, sensitive: boolean) => {
    const trimmed = value.trim();
    if (!trimmed) {
      setResult(null);
      setError(null);
      return;
    }
    const id = ++requestId.current;
    setBusy(true);
    setError(null);
    try {
      const found = await searchWorkspace(root, trimmed, sensitive);
      if (id !== requestId.current) return;
      setResult(found);
      setSearchedFor(trimmed);
      onLog(
        "info",
        `Search "${trimmed}" — ${found.hits.length} match${found.hits.length === 1 ? "" : "es"} across ${found.filesSearched} files in ${found.elapsedMs} ms (Rust).`,
      );
    } catch (cause) {
      if (id !== requestId.current) return;
      const message = describeError(cause);
      setError(message);
      onLog("error", `Search failed: ${message}`);
    } finally {
      if (id === requestId.current) setBusy(false);
    }
  };

  const grouped = useMemo(() => {
    const groups = new Map<string, SearchHit[]>();
    for (const hit of result?.hits ?? []) {
      const list = groups.get(hit.path) ?? [];
      list.push(hit);
      groups.set(hit.path, list);
    }
    return [...groups.entries()];
  }, [result]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3.5 pb-3">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run(query, caseSensitive);
          }}
        >
          <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink3"
            />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search the whole project"
              className="field !rounded-full !pr-11 !pl-9"
            />
            <button
              type="button"
              title={caseSensitive ? "Match case: on" : "Match case: off"}
              aria-pressed={caseSensitive}
              data-on={caseSensitive}
              onClick={() => {
                const next = !caseSensitive;
                setCaseSensitive(next);
                if (result) void run(query, next);
              }}
              className="icon-btn absolute top-1/2 right-1.5 !h-7 !w-7 -translate-y-1/2"
            >
              <CaseSensitive size={15} />
            </button>
          </div>
        </form>
        <p className="mt-2 px-1.5 text-[11px] text-ink3">
          Press Enter. The Rust core skips ignored folders and binary files.
        </p>
      </div>

      <div className="soft-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pb-3">
        {busy && (
          <p className="flex items-center gap-2 px-3 py-8 text-[12.5px] text-ink3">
            <LoaderCircle size={15} className="animate-spin text-accent" />
            Reading the project…
          </p>
        )}

        {error && !busy && (
          <p className="mx-1.5 rounded-2xl border border-line bg-glass-soft px-4 py-3 text-[12.5px] leading-relaxed text-ink2">
            {error}
          </p>
        )}

        {!busy && !error && result && (
          <>
            <p className="px-3 pt-1 pb-3 text-[11.5px] text-ink3">
              {result.hits.length === 0 ? (
                <>
                  No matches for “{searchedFor}” in {result.filesSearched} files.
                </>
              ) : (
                <>
                  <span className="font-semibold text-ink">{result.hits.length}</span>{" "}
                  match{result.hits.length === 1 ? "" : "es"} in {grouped.length} file
                  {grouped.length === 1 ? "" : "s"} · {result.elapsedMs} ms
                  {result.truncated && " · stopped at the limit, narrow it down"}
                </>
              )}
            </p>

            {grouped.map(([path, hits]) => (
              <div key={path} className="mb-2.5">
                <div className="flex items-center gap-2 px-3 py-1">
                  <span
                    aria-hidden
                    className="h-[7px] w-[7px] flex-none rounded-full"
                    style={{ background: dotColour(baseName(path)) }}
                  />
                  <span className="truncate text-[12.5px] font-[600] text-ink">
                    {baseName(path)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[10.5px] text-ink3">
                    {relativePath(root, path)}
                  </span>
                  <span className="flex-none rounded-full bg-glass-soft px-1.5 text-[10px] font-semibold text-ink3 tabular-nums">
                    {hits.length}
                  </span>
                </div>
                {hits.map((hit) => (
                  <button
                    key={`${hit.path}:${hit.line}:${hit.column}`}
                    type="button"
                    onClick={() => onOpenAt(hit.path, hit.line, hit.column)}
                    className="flex w-full items-baseline gap-2.5 rounded-xl py-[5px] pr-3 pl-3 text-left transition-colors duration-150 hover:bg-glass-hover"
                  >
                    <span className="w-8 flex-none text-right font-mono text-[10.5px] text-accent tabular-nums">
                      {hit.line}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink2">
                      {highlight(hit.preview, searchedFor, caseSensitive)}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </>
        )}

        {!busy && !error && !result && (
          <div className="px-4 py-10 text-center">
            <p className="font-display text-[17px] text-ink2 italic">
              Find anything, quickly.
            </p>
            <p className="mx-auto mt-2 max-w-[220px] text-[12px] leading-relaxed text-ink3">
              Search runs natively in Rust, so a large project still answers
              before you finish lifting your finger.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function highlight(preview: string, query: string, caseSensitive: boolean) {
  if (!query) return preview;
  const haystack = caseSensitive ? preview : preview.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const at = haystack.indexOf(needle);
  if (at === -1) return preview;
  return (
    <>
      {preview.slice(0, at)}
      <mark
        className="rounded-[4px] px-0.5"
        style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
      >
        {preview.slice(at, at + query.length)}
      </mark>
      {preview.slice(at + query.length)}
    </>
  );
}
