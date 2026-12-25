import { Blocks, Plus, SquareTerminal, X } from "lucide-react";
import { FileIcon } from "./FileIcon";
import { dotColour } from "../lib/files";
import { beginTerminalDrag } from "../lib/terminal-drag";
import type { OpenDocument } from "../lib/types";

/**
 * The pill row above the editor sheet: open documents, extension
 * pages, and the terminal when it lives in the editor area but is
 * not the sheet on show. Extracted from App.tsx unchanged.
 */
export function DocumentPills({
  documents,
  extensionTabs,
  activePath,
  activeExtensionKey,
  showingExtension,
  terminalPlacement,
  terminalEditorOpen,
  iconsEnabled,
  hasWorkspace,
  onSelectDocument,
  onCloseDocument,
  onSelectExtension,
  onCloseExtension,
  onOpenTerminal,
  onMoveTerminalToPanel,
  onPlus,
}: {
  documents: OpenDocument[];
  extensionTabs: { key: string; name: string }[];
  activePath: string | null;
  activeExtensionKey: string | null;
  showingExtension: boolean;
  terminalPlacement: "panel" | "editor";
  terminalEditorOpen: boolean;
  iconsEnabled: boolean;
  hasWorkspace: boolean;
  onSelectDocument: (doc: OpenDocument) => void;
  onCloseDocument: (doc: OpenDocument) => void;
  onSelectExtension: (key: string) => void;
  onCloseExtension: (key: string) => void;
  onOpenTerminal: () => void;
  onMoveTerminalToPanel: () => void;
  onPlus: () => void;
}) {
  return (
    (documents.length > 0 || extensionTabs.length > 0 || terminalPlacement === "editor") && (
      <div className="flex flex-none items-center gap-2 px-4 pt-3.5">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-1">
          {documents.map((doc) => {
            const isActive = !showingExtension && !terminalEditorOpen && doc.path === activePath;
            const dirty = doc.dirty;
            return (
              <div
                key={doc.path}
                className="group flex flex-none items-center gap-2 rounded-full py-1.5 pr-1.5 pl-3.5 transition-all duration-200"
                style={{
                  background: isActive ? "var(--accent-soft)" : "var(--glass-soft)",
                  boxShadow: isActive
                    ? "inset 0 0 0 1px var(--line-strong), var(--shadow-lift)"
                    : "inset 0 0 0 1px var(--line)",
                }}
                onAuxClick={(event) => {
                  if (event.button === 1) onCloseDocument(doc);
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectDocument(doc);
                  }}
                  className="flex items-center gap-2"
                  title={doc.path}
                >
                  {iconsEnabled ? (
                    <FileIcon name={doc.name} size={15} />
                  ) : (
                    <span
                      aria-hidden
                      className="h-[7px] w-[7px] flex-none rounded-full"
                      style={{ background: dotColour(doc.name) }}
                    />
                  )}
                  <span
                    className="max-w-[170px] truncate text-[12.5px]"
                    style={{
                      color: isActive ? "var(--ink)" : "var(--ink-2)",
                      fontWeight: isActive ? 620 : 500,
                    }}
                  >
                    {doc.name}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Close ${doc.name}`}
                  title={dirty ? "Unsaved changes - close anyway?" : "Close"}
                  onClick={() => onCloseDocument(doc)}
                  className="relative flex h-5 w-5 flex-none items-center justify-center rounded-full text-ink3 transition-colors hover:bg-glass-hover hover:text-ink"
                >
                  {dirty && (
                    <span
                      aria-hidden
                      className="absolute h-[7px] w-[7px] rounded-full transition-opacity group-hover:opacity-0"
                      style={{ background: "var(--amber)" }}
                    />
                  )}
                  <X
                    size={12}
                    className={
                      dirty
                        ? "opacity-0 transition-opacity group-hover:opacity-100"
                        : isActive
                          ? "opacity-70"
                          : "opacity-0 transition-opacity group-hover:opacity-70"
                    }
                  />
                </button>
              </div>
            );
          })}
          {extensionTabs.map((tab) => {
            const isActive = tab.key === activeExtensionKey && !terminalEditorOpen;
            return (
              <div
                key={tab.key}
                className="group flex flex-none items-center gap-2 rounded-full py-1.5 pr-1.5 pl-3.5 transition-all duration-200"
                style={{
                  background: isActive ? "var(--accent-soft)" : "var(--glass-soft)",
                  boxShadow: isActive
                    ? "inset 0 0 0 1px var(--line-strong), var(--shadow-lift)"
                    : "inset 0 0 0 1px var(--line)",
                }}
                onAuxClick={(event) => {
                  if (event.button === 1) onCloseExtension(tab.key);
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectExtension(tab.key);
                  }}
                  className="flex items-center gap-2"
                  title={`${tab.name} extension`}
                >
                  <Blocks size={13} className="flex-none text-accent" />
                  <span
                    className="max-w-[170px] truncate text-[12.5px]"
                    style={{
                      color: isActive ? "var(--ink)" : "var(--ink-2)",
                      fontWeight: isActive ? 620 : 500,
                    }}
                  >
                    {tab.name}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Close ${tab.name} extension page`}
                  title="Close"
                  onClick={() => onCloseExtension(tab.key)}
                  className="relative flex h-5 w-5 flex-none items-center justify-center rounded-full text-ink3 transition-colors hover:bg-glass-hover hover:text-ink"
                >
                  <X
                    size={12}
                    className={
                      isActive
                        ? "opacity-70"
                        : "opacity-0 transition-opacity group-hover:opacity-70"
                    }
                  />
                </button>
              </div>
            );
          })}
          {terminalPlacement === "editor" && !terminalEditorOpen && (
            <div
              onPointerDown={(event) => beginTerminalDrag(event, "editor")}
              className="group flex flex-none cursor-grab items-center gap-2 rounded-full py-1.5 pr-1.5 pl-3.5 transition-all duration-200 active:cursor-grabbing"
              style={{
                background: terminalEditorOpen ? "var(--accent-soft)" : "var(--glass-soft)",
                boxShadow: terminalEditorOpen
                  ? "inset 0 0 0 1px var(--line-strong), var(--shadow-lift)"
                  : "inset 0 0 0 1px var(--line)",
              }}
            >
              <button
                type="button"
                onClick={() => {
                  onOpenTerminal();
                }}
                className="flex items-center gap-2"
                title="Terminal in the editor area - drag down to the bottom panel, sessions keep running"
              >
                <SquareTerminal size={13} className="flex-none text-accent" />
                <span
                  className="text-[12.5px]"
                  style={{
                    color: terminalEditorOpen ? "var(--ink)" : "var(--ink-2)",
                    fontWeight: terminalEditorOpen ? 620 : 500,
                  }}
                >
                  Terminal
                </span>
              </button>
              <button
                type="button"
                data-no-terminal-drag
                aria-label="Move terminal back to the bottom panel"
                title="Move back to the bottom panel - sessions keep running"
                onClick={onMoveTerminalToPanel}
                className="relative flex h-5 w-5 flex-none items-center justify-center rounded-full text-ink3 transition-colors hover:bg-glass-hover hover:text-ink"
              >
                <X
                  size={12}
                  className={
                    terminalEditorOpen
                      ? "opacity-70"
                      : "opacity-0 transition-opacity group-hover:opacity-70"
                  }
                />
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          className="icon-btn flex-none border border-line bg-glass-soft"
          title={hasWorkspace ? "Open a file (Ctrl+P)" : "Run a command (Ctrl+K)"}
          onClick={onPlus}
        >
          <Plus size={15} />
        </button>
      </div>
    )
  );
}
