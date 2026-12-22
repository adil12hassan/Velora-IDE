import { useEffect, useMemo, useRef, useState } from "react";
import {
  CaseSensitive,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  Regex,
  ReplaceAll,
  Search,
  WholeWord,
} from "lucide-react";
import {
  describeError,
  replaceWorkspace,
  searchWorkspace,
  type SearchOptions,
} from "../lib/core";
import { baseName, dotColour, relativePath } from "../lib/files";
import type { ReplaceResult, SearchHit, SearchResult } from "../lib/types";

interface SearchPanelProps {
  root: string;
  /** The panel stays mounted while hidden, so focus has to follow visibility. */
  active: boolean;
  /** Open documents with unsaved changes: replace never touches these. */
  dirtyPaths: string[];
  onOpenAt: (path: string, line: number, column: number) => void;
  /** Files were rewritten on disk; App refreshes open buffers and git. */
  onReplaced: (result: ReplaceResult) => void;
  onLog: (kind: "info" | "error", message: string) => void;
}

/**
 * Find and replace across the project, VS Code style but in Velora's
 * clothes. Search runs in the Rust core; replace shows exactly how many
 * replacements in how many files before anything is written, lets each
 * file be included or left out, and never touches a file with unsaved
 * changes - those are named and skipped, not quietly overwritten.
 */
export function SearchPanel({
  root,
  active,
  dirtyPaths,
  onOpenAt,
  onReplaced,
  onLog,
}: SearchPanelProps) {
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [showReplace, setShowReplace] = useState(false);
  const [options, setOptions] = useState<SearchOptions>({
    caseSensitive: false,
    wholeWord: false,
    useRegex: false,
  });
  const [result, setResult] = useState<SearchResult | null>(null);
  const [searchedFor, setSearchedFor] = useState("");
  const [searchedOptions, setSearchedOptions] = useState<SearchOptions>(options);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [lastReplace, setLastReplace] = useState<ReplaceResult | null>(null);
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

  const run = async (value: string, opts: SearchOptions) => {
    if (!value) {
      setResult(null);
      setError(null);
      return;
    }
    const id = ++requestId.current;
    setBusy(true);
    setError(null);
    setConfirming(false);
    try {
      const found = await searchWorkspace(root, value, opts);
      if (id !== requestId.current) return;
      setResult(found);
      setSearchedFor(value);
      setSearchedOptions(opts);
      setExcluded(new Set());
      onLog(
        "info",
        `Search "${value}" - ${found.totalMatches} match${found.totalMatches === 1 ? "" : "es"} in ${found.matchingFiles} file${found.matchingFiles === 1 ? "" : "s"} across ${found.filesSearched} files in ${found.elapsedMs} ms (Rust).`,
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

  const toggle = (key: keyof SearchOptions) => {
    const next = { ...options, [key]: !options[key] };
    setOptions(next);
    if (result) void run(query, next);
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

  const dirty = useMemo(() => new Set(dirtyPaths), [dirtyPaths]);
  const selectedFiles = grouped
    .map(([path]) => path)
    .filter((path) => !excluded.has(path));
  const selectedMatches = grouped
    .filter(([path]) => !excluded.has(path))
    .reduce((sum, [, hits]) => sum + hits.length, 0);
  const dirtySelected = selectedFiles.filter((path) => dirty.has(path));
  const allSelected = excluded.size === 0 && grouped.length > 0;
  // When every listed file is included, Rust replaces across the whole
  // project, so matches past the display limit are not left behind.
  const replaceEverywhere = allSelected;
  const plannedMatches = replaceEverywhere
    ? (result?.totalMatches ?? 0)
    : selectedMatches;
  const plannedFiles = replaceEverywhere
    ? (result?.matchingFiles ?? 0)
    : selectedFiles.length;

  const doReplace = async () => {
    if (!result || plannedMatches === 0) return;
    setReplacing(true);
    setError(null);
    try {
      const done = await replaceWorkspace(
        root,
        searchedFor,
        replacement,
        searchedOptions,
        replaceEverywhere ? [] : selectedFiles,
        replaceEverywhere,
        dirtyPaths,
      );
      setLastReplace(done);
      setConfirming(false);
      onReplaced(done);
      onLog(
        "info",
        `Replace "${searchedFor}" - ${done.replacements} replacement${done.replacements === 1 ? "" : "s"} in ${done.filesChanged} file${done.filesChanged === 1 ? "" : "s"} in ${done.elapsedMs} ms (Rust).`,
      );
      // Show the new truth: whatever still matches is what is left.
      await run(searchedFor, searchedOptions);
    } catch (cause) {
      const message = describeError(cause);
      setError(message);
      onLog("error", `Replace failed: ${message}`);
    } finally {
      setReplacing(false);
    }
  };

  const toggleFile = (path: string) => {
    setExcluded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
    setConfirming(false);
  };

  const optionButton = (
    key: keyof SearchOptions,
    title: string,
    icon: React.ReactNode,
  ) => (
    <button
      type="button"
      title={`${title}: ${options[key] ? "on" : "off"}`}
      aria-pressed={options[key]}
      data-on={options[key]}
      onClick={() => toggle(key)}
      className="icon-btn !h-7 !w-7"
    >
      {icon}
    </button>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3.5 pb-3">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run(query, options);
          }}
        >
          <div className="flex items-start gap-1">
            <button
              type="button"
              title={showReplace ? "Hide replace" : "Show replace"}
              aria-expanded={showReplace}
              onClick={() => setShowReplace((value) => !value)}
              className="icon-btn mt-1 !h-7 !w-7 flex-none"
            >
              {showReplace ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
            <div className="min-w-0 flex-1">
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
                  className="field !rounded-full !pr-3 !pl-9"
                />
              </div>
              {showReplace && (
                <div className="relative mt-2">
                  <ReplaceAll
                    size={15}
                    className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-ink3"
                  />
                  <input
                    value={replacement}
                    onChange={(event) => {
                      setReplacement(event.target.value);
                      setConfirming(false);
                    }}
                    placeholder={
                      options.useRegex
                        ? "Replace with ($1 for groups)"
                        : "Replace with"
                    }
                    className="field !rounded-full !pr-3 !pl-9"
                  />
                </div>
              )}
            </div>
          </div>
          <div className="mt-2 flex items-center gap-1 pl-8">
            {optionButton("caseSensitive", "Match case", <CaseSensitive size={15} />)}
            {optionButton("wholeWord", "Whole word", <WholeWord size={15} />)}
            {optionButton("useRegex", "Regular expression", <Regex size={15} />)}
            <span className="ml-1 text-[11px] text-ink3">
              Enter to search. Ignored folders and binary files are skipped.
            </span>
          </div>
        </form>

        {showReplace && result && result.totalMatches > 0 && !confirming && (
          <button
            type="button"
            disabled={plannedMatches === 0 || replacing}
            onClick={() => setConfirming(true)}
            className="btn-primary mt-3 w-full justify-center disabled:opacity-50"
          >
            <ReplaceAll size={15} />
            Replace {plannedMatches} match{plannedMatches === 1 ? "" : "es"} in{" "}
            {plannedFiles} file{plannedFiles === 1 ? "" : "s"}
          </button>
        )}

        {confirming && result && (
          <div className="mt-3 rounded-2xl border border-line bg-glass-soft px-4 py-3">
            <p className="text-[12.5px] leading-relaxed text-ink">
              Replace <strong>{plannedMatches}</strong> match
              {plannedMatches === 1 ? "" : "es"} of “{searchedFor}” with “
              {replacement}” in <strong>{plannedFiles}</strong> file
              {plannedFiles === 1 ? "" : "s"}?
            </p>
            {result.truncated && !replaceEverywhere && (
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink3">
                Only the files listed below are included, because some files
                were left out and the search hit its display limit.
              </p>
            )}
            {dirtySelected.length > 0 && (
              <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink3">
                {dirtySelected.map((path) => baseName(path)).join(", ")}{" "}
                {dirtySelected.length === 1 ? "has" : "have"} unsaved changes
                and will be skipped untouched. Save first to include{" "}
                {dirtySelected.length === 1 ? "it" : "them"}.
              </p>
            )}
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                disabled={replacing}
                onClick={() => void doReplace()}
                className="btn-primary disabled:opacity-50"
              >
                {replacing && <LoaderCircle size={14} className="animate-spin" />}
                Replace all
              </button>
              <button
                type="button"
                disabled={replacing}
                onClick={() => setConfirming(false)}
                className="btn-quiet"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {lastReplace && !confirming && (
          <div className="mt-3 rounded-2xl border border-line bg-glass-soft px-4 py-3 text-[12px] leading-relaxed text-ink2">
            <p>
              Replaced {lastReplace.replacements} match
              {lastReplace.replacements === 1 ? "" : "es"} in{" "}
              {lastReplace.filesChanged} file
              {lastReplace.filesChanged === 1 ? "" : "s"}.
            </p>
            {lastReplace.skipped.length > 0 && (
              <p className="mt-1 text-ink3">
                Skipped with unsaved changes:{" "}
                {lastReplace.skipped.map((path) => baseName(path)).join(", ")}.
              </p>
            )}
            {lastReplace.errors.map((entry) => (
              <p key={entry.path} className="mt-1 text-ink3">
                {baseName(entry.path)}: {entry.message}
              </p>
            ))}
          </div>
        )}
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
              {result.totalMatches === 0 ? (
                <>
                  No matches for “{searchedFor}” in {result.filesSearched} files.
                </>
              ) : (
                <>
                  <span className="font-semibold text-ink">
                    {result.totalMatches}
                  </span>{" "}
                  match{result.totalMatches === 1 ? "" : "es"} in{" "}
                  {result.matchingFiles} file
                  {result.matchingFiles === 1 ? "" : "s"} · {result.elapsedMs} ms
                  {result.truncated &&
                    ` · showing the first ${result.hits.length}`}
                </>
              )}
            </p>

            {showReplace && grouped.length > 1 && (
              <div className="flex items-center gap-2 px-3 pb-2 text-[11px] text-ink3">
                <button
                  type="button"
                  className="hover:text-ink"
                  onClick={() => {
                    setExcluded(new Set());
                    setConfirming(false);
                  }}
                >
                  Include all files
                </button>
                <span aria-hidden>·</span>
                <button
                  type="button"
                  className="hover:text-ink"
                  onClick={() => {
                    setExcluded(new Set(grouped.map(([path]) => path)));
                    setConfirming(false);
                  }}
                >
                  Include none
                </button>
              </div>
            )}

            {grouped.map(([path, hits]) => (
              <div key={path} className="mb-2.5">
                <div className="flex items-center gap-2 px-3 py-1">
                  {showReplace && (
                    <input
                      type="checkbox"
                      checked={!excluded.has(path)}
                      onChange={() => toggleFile(path)}
                      title={
                        excluded.has(path)
                          ? `Include ${baseName(path)} in replace`
                          : `Leave ${baseName(path)} out of replace`
                      }
                      className="flex-none accent-[var(--accent)]"
                    />
                  )}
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
                  {dirty.has(path) && (
                    <span
                      title="Unsaved changes - replace will skip this file"
                      className="flex-none rounded-full bg-glass-soft px-1.5 text-[10px] font-semibold text-ink3"
                    >
                      unsaved
                    </span>
                  )}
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
                      {highlight(hit)}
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
              before you finish lifting your finger. Open the chevron to
              replace everywhere at once.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function highlight(hit: SearchHit) {
  const characters = [...hit.preview];
  const start = hit.previewColumn - 1;
  if (start < 0 || start >= characters.length) return hit.preview;
  return (
    <>
      {characters.slice(0, start).join("")}
      <mark
        className="rounded-[4px] px-0.5"
        style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
      >
        {characters.slice(start, start + hit.length).join("")}
      </mark>
      {characters.slice(start + hit.length).join("")}
    </>
  );
}
