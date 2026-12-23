import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CornerDownLeft, Search } from "lucide-react";
import { dotColour, fuzzyScore, relativePath } from "../lib/files";
import type { FileNode } from "../lib/types";
import { FileIcon } from "./FileIcon";

export interface Command {
  id: string;
  label: string;
  hint?: string;
  keys?: string[];
  icon: ReactNode;
  disabled?: boolean;
  run: () => void;
}

interface PaletteProps {
  mode: "commands" | "files";
  commands: Command[];
  files: FileNode[];
  root: string | null;
  onClose: () => void;
  onOpenFile: (path: string) => void;
  onSwitchMode: (mode: "commands" | "files") => void;
  /** VS Icons extension state; off means the coloured dot. */
  iconsEnabled: boolean;
}

/**
 * One floating sheet for both jobs: commands and files. It drops from the
 * command island rather than sliding in from an edge, because in Velora
 * everything arrives from the middle of the room.
 */
export function Palette({
  mode,
  commands,
  files,
  root,
  onClose,
  onOpenFile,
  onSwitchMode,
  iconsEnabled,
}: PaletteProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [mode]);

  useEffect(() => {
    setSelected(0);
  }, [query, mode]);

  const visibleCommands = useMemo(() => {
    if (mode !== "commands") return [];
    return commands
      .map((command) => ({
        command,
        score: fuzzyScore(query, `${command.label} ${command.hint ?? ""}`),
      }))
      .filter((item) => item.score !== null)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .map((item) => item.command);
  }, [commands, query, mode]);

  const visibleFiles = useMemo(() => {
    if (mode !== "files" || !root) return [];
    const scored = files
      .map((file) => {
        const relative = relativePath(root, file.path);
        const nameScore = fuzzyScore(query, file.name);
        const pathScore = fuzzyScore(query, relative);
        const best =
          nameScore === null
            ? pathScore
            : pathScore === null
              ? nameScore + 40
              : Math.max(nameScore + 40, pathScore);
        return { file, relative, score: best };
      })
      .filter((item) => item.score !== null)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    return scored.slice(0, 60);
  }, [files, query, mode, root]);

  const count = mode === "commands" ? visibleCommands.length : visibleFiles.length;

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${selected}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const choose = (index: number) => {
    if (mode === "commands") {
      const command = visibleCommands[index];
      if (!command || command.disabled) return;
      onClose();
      command.run();
    } else {
      const item = visibleFiles[index];
      if (!item) return;
      onClose();
      onOpenFile(item.file.path);
    }
  };

  return (
    <div
      className="scrim anim-fade fixed inset-0 z-50 flex items-start justify-center px-6 pt-[11vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="glass-island anim-settle w-full max-w-[620px] overflow-hidden rounded-[28px]">
        <div className="flex items-center gap-3 px-5 pt-4 pb-3">
          <Search size={18} className="flex-none text-accent" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setSelected((value) => Math.min(value + 1, Math.max(count - 1, 0)));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setSelected((value) => Math.max(value - 1, 0));
              } else if (event.key === "Enter") {
                event.preventDefault();
                choose(selected);
              } else if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              } else if (event.key === "Tab") {
                event.preventDefault();
                onSwitchMode(mode === "commands" ? "files" : "commands");
                setQuery("");
              }
            }}
            placeholder={
              mode === "commands"
                ? "What would you like to do?"
                : "Type part of a file name…"
            }
            className="min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink3"
          />
          <div className="segmented flex-none">
            <button
              type="button"
              data-on={mode === "commands"}
              onClick={() => {
                onSwitchMode("commands");
                setQuery("");
              }}
            >
              Commands
            </button>
            <button
              type="button"
              data-on={mode === "files"}
              onClick={() => {
                onSwitchMode("files");
                setQuery("");
              }}
            >
              Files
            </button>
          </div>
        </div>

        <div className="mx-5 h-px bg-line" />

        <div ref={listRef} className="soft-scroll max-h-[46vh] overflow-y-auto p-2.5">
          {count === 0 && (
            <p className="px-4 py-10 text-center text-[13px] text-ink3">
              {mode === "files" && !root
                ? "Open a project first, and every file in it will be one keystroke away."
                : "Nothing matches that yet."}
            </p>
          )}

          {mode === "commands" &&
            visibleCommands.map((command, index) => (
              <button
                key={command.id}
                type="button"
                data-index={index}
                disabled={command.disabled}
                onMouseEnter={() => setSelected(index)}
                onClick={() => choose(index)}
                className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left transition-colors duration-100 disabled:opacity-35"
                style={{
                  background: index === selected ? "var(--accent-soft)" : "transparent",
                }}
              >
                <span
                  className="flex h-8 w-8 flex-none items-center justify-center rounded-[10px] border border-line bg-glass-soft"
                  style={{ color: index === selected ? "var(--accent)" : "var(--ink-2)" }}
                >
                  {command.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-[560] text-ink">
                    {command.label}
                  </span>
                  {command.hint && (
                    <span className="block truncate text-[11.5px] text-ink3">
                      {command.hint}
                    </span>
                  )}
                </span>
                {command.keys && (
                  <span className="flex flex-none gap-1">
                    {command.keys.map((key) => (
                      <span key={key} className="kbd">
                        {key}
                      </span>
                    ))}
                  </span>
                )}
              </button>
            ))}

          {mode === "files" &&
            visibleFiles.map((item, index) => (
              <button
                key={item.file.path}
                type="button"
                data-index={index}
                onMouseEnter={() => setSelected(index)}
                onClick={() => choose(index)}
                className="flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left transition-colors duration-100"
                style={{
                  background: index === selected ? "var(--accent-soft)" : "transparent",
                }}
              >
                {iconsEnabled ? (
                  <FileIcon name={item.file.name} size={18} />
                ) : (
                  <span
                    aria-hidden
                    className="h-2 w-2 flex-none rounded-full"
                    style={{ background: dotColour(item.file.name) }}
                  />
                )}
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-[560] text-ink">
                  {item.file.name}
                </span>
                <span className="max-w-[55%] flex-none truncate text-[11.5px] text-ink3">
                  {item.relative}
                </span>
              </button>
            ))}
        </div>

        <div className="flex items-center gap-4 border-t border-line px-5 py-2.5 text-[11px] text-ink3">
          <span className="flex items-center gap-1.5">
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> move
          </span>
          <span className="flex items-center gap-1.5">
            <span className="kbd">
              <CornerDownLeft size={11} />
            </span>{" "}
            open
          </span>
          <span className="flex items-center gap-1.5">
            <span className="kbd">Tab</span> switch
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            <span className="kbd">Esc</span> close
          </span>
        </div>
      </div>
    </div>
  );
}
