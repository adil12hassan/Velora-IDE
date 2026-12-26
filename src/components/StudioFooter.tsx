/**
 * The studio footer: core/branch capsule, the dock, and the status
 * capsule (cursor, words and lines, problems, language).
 * Extracted from App.tsx unchanged (0.3.7 split, step 3).
 */
import {
  Blocks,
  CircleAlert,
  FolderTree,
  GitBranch,
  Globe,
  PanelRight,
  ScrollText,
  Search,
  SlidersHorizontal,
  Sparkles,
  SquareTerminal,
  TriangleAlert,
} from "lucide-react";
import { languageLabel } from "../lib/files";
import type {
  CoreInfo,
  GitStatus,
  OpenDocument,
  SideView,
  Workspace,
} from "../lib/types";
import {
  CursorCapsule,
  DockButton,
  DocumentCountsCapsule,
} from "./StudioChrome";

export interface StudioFooterProps {
  isDesktop: boolean;
  core: CoreInfo | null;
  workspace: Workspace | null;
  git: GitStatus | null;
  showProject: boolean;
  sideView: SideView;
  showTerminal: boolean;
  showBrowser: boolean;
  showOutput: boolean;
  showSettings: boolean;
  inspectorOn: boolean;
  active: OpenDocument | null;
  problemCounts: { errors: number; warnings: number };
  onShowSide: (view: SideView) => void;
  onToggleTerminal: () => void;
  onToggleBrowser: () => void;
  onToggleOutput: () => void;
  onToggleInspector: () => void;
  onOpenSettings: () => void;
  onOpenProblems: () => void;
}

export function StudioFooter({
  isDesktop,
  core,
  workspace,
  git,
  showProject,
  sideView,
  showTerminal,
  showBrowser,
  showOutput,
  showSettings,
  inspectorOn,
  active,
  problemCounts,
  onShowSide,
  onToggleTerminal,
  onToggleBrowser,
  onToggleOutput,
  onToggleInspector,
  onOpenSettings,
  onOpenProblems,
}: StudioFooterProps) {
  return (
    <footer className="grid flex-none grid-cols-[1fr_auto_1fr] items-center gap-3">
      <div className="glass-island flex max-w-full items-center gap-2.5 justify-self-start rounded-full px-4 py-2 text-[11.5px] text-ink2">
        <span
          aria-hidden
          className="h-[7px] w-[7px] flex-none rounded-full"
          style={{
            background: isDesktop ? "var(--jade)" : "var(--amber)",
            boxShadow: isDesktop ? "0 0 9px var(--jade)" : "0 0 9px var(--amber)",
          }}
        />
        <span className="truncate">
          {isDesktop
            ? core
              ? `Rust core · ${core.platform}`
              : "Rust core starting…"
            : "Browser preview"}
          {workspace && git?.isRepository
            ? `  ·  ${git.branch ?? "detached"}`
            : workspace
              ? `  ·  ${workspace.name}`
              : ""}
        </span>
      </div>

      <nav className="glass-island flex items-center gap-1 rounded-full p-1.5" aria-label="Velora dock">
        <DockButton
          label="Project"
          on={Boolean(workspace && showProject && sideView === "project")}
          disabled={!workspace}
          onClick={() => onShowSide("project")}
        >
          <FolderTree size={17} />
        </DockButton>
        <DockButton
          label="Search"
          on={Boolean(workspace && showProject && sideView === "search")}
          disabled={!workspace}
          onClick={() => onShowSide("search")}
        >
          <Search size={17} />
        </DockButton>
        <DockButton
          label="Git"
          badge={git?.isRepository ? git.entries.length : 0}
          on={Boolean(workspace && showProject && sideView === "git")}
          disabled={!workspace}
          onClick={() => onShowSide("git")}
        >
          <GitBranch size={17} />
        </DockButton>
        <span className="mx-1 h-6 w-px bg-line" aria-hidden />
        <DockButton
          label="Terminal"
          on={showTerminal}
          onClick={onToggleTerminal}
        >
          <SquareTerminal size={17} />
        </DockButton>
        <DockButton
          label="Browser"
          on={showBrowser}
          onClick={onToggleBrowser}
        >
          <Globe size={17} />
        </DockButton>
        <DockButton label="Output" on={showOutput} onClick={onToggleOutput}>
          <ScrollText size={17} />
        </DockButton>
        <DockButton
          label="Context"
          on={inspectorOn}
          onClick={onToggleInspector}
        >
          <PanelRight size={17} />
        </DockButton>
        <span className="mx-1 h-6 w-px bg-line" aria-hidden />
        <DockButton label="Extensions" on={Boolean(showProject && sideView === "extensions")} onClick={() => onShowSide("extensions")}>
          <Blocks size={17} />
        </DockButton>
        <DockButton label="Preferences" on={showSettings} onClick={onOpenSettings}>
          <SlidersHorizontal size={17} />
        </DockButton>
        <DockButton label="Upcoming" on={Boolean(showProject && sideView === "upcoming")} onClick={() => onShowSide("upcoming")}>
          <Sparkles size={17} />
        </DockButton>
      </nav>

      <div className="glass-island flex max-w-full items-center gap-3 justify-self-end rounded-full px-4 py-2 text-[11.5px] text-ink2 tabular-nums">
        {active ? (
          <>
            <CursorCapsule />
            {active.kind !== "image" && (
              <>
                <span className="hidden h-3.5 w-px bg-line lg:block" aria-hidden />
                <DocumentCountsCapsule path={active.path} />
              </>
            )}
            <span className="h-3.5 w-px bg-line" aria-hidden />
            <button
              type="button"
              className="flex flex-none items-center gap-2 rounded-full px-1 py-0.5 transition-colors hover:text-ink"
              title="Problems: open files live, plus the last project check (Ctrl+Shift+M)"
              aria-label={`Problems: ${problemCounts.errors} errors, ${problemCounts.warnings} warnings. Show problems`}
              onClick={onOpenProblems}
            >
              <span
                className="flex items-center gap-1"
                style={{
                  color: problemCounts.errors ? "var(--rose)" : "var(--ink-3)",
                }}
              >
                <CircleAlert size={12.5} />
                {problemCounts.errors}
              </span>
              <span
                className="flex items-center gap-1"
                style={{
                  color: problemCounts.warnings ? "var(--amber)" : "var(--ink-3)",
                }}
              >
                <TriangleAlert size={12.5} />
                {problemCounts.warnings}
              </span>
            </button>
            <span className="h-3.5 w-px bg-line" aria-hidden />
            <span className="truncate">{languageLabel(active.language, active.name)}</span>
            <span className="hidden text-ink3 xl:inline">UTF-8</span>
          </>
        ) : (
          <span className="text-ink3">
            Velora {core?.version ?? "0.3.7"} · ARQYON Tech
          </span>
        )}
      </div>
    </footer>
  );
}
