import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import {
  Eraser,
  Feather,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitBranch,
  ListOrdered,
  LoaderCircle,
  Map as MapIcon,
  Moon,
  PanelRight,
  Plus,
  RefreshCw,
  Save,
  ScrollText,
  Search,
  SlidersHorizontal,
  Sun,
  WrapText,
  X,
} from "lucide-react";
import {
  coreInfo as fetchCoreInfo,
  createEntry,
  describeError,
  gitStatus as fetchGitStatus,
  isDesktop,
  openWorkspace,
  pickFolder,
  readFile,
  writeFile,
} from "./lib/core";
import {
  baseName,
  dotColour,
  flattenFiles,
  languageFor,
  languageLabel,
  parentSegments,
} from "./lib/files";
import { applyEditorTheme } from "./lib/monaco";
import {
  forgetProject,
  loadRecents,
  loadScratch,
  loadSettings,
  rememberProject,
  saveScratch,
  saveSettings,
} from "./lib/storage";
import type {
  CoreInfo,
  GitStatus,
  LogEntry,
  LogKind,
  OpenDocument,
  RecentProject,
  Settings,
  SideView,
  Workspace,
} from "./lib/types";
import { FileTree } from "./components/FileTree";
import { GitPanel } from "./components/GitPanel";
import { Inspector } from "./components/Inspector";
import { VeloraMark, Wordmark } from "./components/Logo";
import {
  ConfirmSheet,
  NewEntrySheet,
  NoticePill,
  type ConfirmState,
  type Notice,
} from "./components/Overlays";
import { Palette, type Command } from "./components/Palette";
import { SearchPanel } from "./components/SearchPanel";
import { SettingsSheet } from "./components/SettingsSheet";
import { Welcome } from "./components/Welcome";

type MonacoEditor = Parameters<OnMount>[0];

const SCRATCH_PATH = "velora://scratch";

/**
 * Velora's studio.
 *
 * There is no activity bar, no tab strip and no status bar here, because
 * Velora is not trying to be another editor with the labels changed. A
 * command island floats at the top, the project lives in a glass card, the
 * code sits on a sheet, documents are pills, context appears on the right
 * when it has something to say, and a dock holds the rest.
 */
export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [documents, setDocuments] = useState<OpenDocument[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [sideView, setSideView] = useState<SideView>("project");
  const [showProject, setShowProject] = useState(true);
  const [showOutput, setShowOutput] = useState(false);
  const [palette, setPalette] = useState<"commands" | "files" | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [newEntry, setNewEntry] = useState<"file" | "directory" | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [gitLoading, setGitLoading] = useState(false);
  const [core, setCore] = useState<CoreInfo | null>(null);
  const [recents, setRecents] = useState<RecentProject[]>(loadRecents);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [loadingProject, setLoadingProject] = useState<string | null>(null);
  const [jumpRequest, setJumpRequest] = useState<{
    path: string;
    line: number;
    column: number;
  } | null>(null);

  const editorRef = useRef<MonacoEditor | null>(null);
  const logId = useRef(0);
  const noticeTimer = useRef<number | undefined>(undefined);
  const booted = useRef(false);

  const active = documents.find((doc) => doc.path === activePath) ?? null;
  const dirtyDocuments = documents.filter((doc) => doc.content !== doc.savedContent);
  const allFiles = useMemo(
    () => (workspace ? flattenFiles(workspace.tree) : []),
    [workspace],
  );
  const openPaths = useMemo(() => new Set(documents.map((doc) => doc.path)), [documents]);
  const dirtyPaths = useMemo(
    () => new Set(dirtyDocuments.map((doc) => doc.path)),
    [dirtyDocuments],
  );

  // --- Logging and notices -------------------------------------------

  const log = useCallback((kind: LogKind, message: string) => {
    setLogs((current) =>
      [...current, { id: ++logId.current, at: new Date(), kind, message }].slice(-300),
    );
  }, []);

  const notify = useCallback((kind: Notice["kind"], message: string) => {
    window.clearTimeout(noticeTimer.current);
    setNotice({ id: Date.now(), kind, message });
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4600);
  }, []);

  const fail = useCallback(
    (cause: unknown, context: string) => {
      const message = describeError(cause);
      log("error", `${context}: ${message}`);
      notify("error", message);
    },
    [log, notify],
  );

  // --- Preferences ----------------------------------------------------

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.dataset.accent = settings.accent;
    saveSettings(settings);
    applyEditorTheme(settings);
  }, [settings]);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    if (!isDesktop) {
      log("warn", "Browser preview: the interface is live, the Rust core is not. Run `npm run tauri dev` for the desktop app.");
      return;
    }
    fetchCoreInfo()
      .then((info) => {
        setCore(info);
        log("success", `Velora ${info.version} ready - Rust core on ${info.platform} (${info.arch}).`);
      })
      .catch((cause: unknown) => log("error", `Rust core did not answer: ${describeError(cause)}`));
  }, [log]);

  // --- Git ------------------------------------------------------------

  const refreshGit = useCallback(
    async (root: string, quiet = false) => {
      if (!isDesktop) return;
      setGitLoading(true);
      try {
        const status = await fetchGitStatus(root);
        setGit(status);
        if (!quiet) {
          log(
            "info",
            status.isRepository
              ? `Git: ${status.branch ?? "detached HEAD"}, ${status.entries.length} changed file${status.entries.length === 1 ? "" : "s"}.`
              : "Git: this folder is not a repository.",
          );
        }
      } catch (cause) {
        setGit(null);
        if (!quiet) log("warn", `Git status unavailable: ${describeError(cause)}`);
      } finally {
        setGitLoading(false);
      }
    },
    [log],
  );

  // --- Projects -------------------------------------------------------

  const loadProject = useCallback(
    async (path: string) => {
      setLoadingProject(path);
      try {
        const started = performance.now();
        const opened = await openWorkspace(path);
        const elapsed = Math.round(performance.now() - started);
        setWorkspace(opened);
        setDocuments((current) => current.filter((doc) => doc.source === "scratch"));
        setActivePath((current) => (current === SCRATCH_PATH ? current : null));
        setSideView("project");
        setShowProject(true);
        setGit(null);
        setRecents((current) =>
          rememberProject(current, { name: opened.name, path: opened.path }),
        );
        log(
          "success",
          `Opened ${opened.name} - ${opened.fileCount.toLocaleString()} files scanned by the Rust core in ${elapsed} ms.`,
        );
        if (opened.truncated) {
          log("warn", "This project is large, so Velora stopped scanning at its safety limit. Ignored folders such as node_modules and target never count toward it.");
          notify("info", "Large project: the scan hit Velora's safety limit, so the tree may be incomplete.");
        }
        void refreshGit(opened.path);
      } catch (cause) {
        fail(cause, "Could not open that folder");
      } finally {
        setLoadingProject(null);
      }
    },
    [fail, log, notify, refreshGit],
  );

  const saveDocument = useCallback(
    async (doc: OpenDocument): Promise<boolean> => {
      try {
        if (doc.source === "scratch") {
          saveScratch(doc.content);
          setDocuments((current) =>
            current.map((item) =>
              item.path === doc.path ? { ...item, savedContent: doc.content } : item,
            ),
          );
          log("success", "Scratch note saved inside Velora.");
          return true;
        }
        if (!workspace) throw new Error("No project is open, so there is nowhere to save this.");
        const saved = await writeFile(workspace.path, doc.path, doc.content);
        setDocuments((current) =>
          current.map((item) =>
            item.path === doc.path
              ? { ...item, savedContent: doc.content, size: saved.size, modifiedMs: Date.now() }
              : item,
          ),
        );
        log("success", `Saved ${doc.name} (${saved.size.toLocaleString()} bytes).`);
        void refreshGit(workspace.path, true);
        return true;
      } catch (cause) {
        fail(cause, `Could not save ${doc.name}`);
        return false;
      }
    },
    [workspace, fail, log, refreshGit],
  );

  const guardUnsaved = useCallback(
    (action: () => void | Promise<void>, verb: string) => {
      const dirty = dirtyDocuments.filter((doc) => doc.source === "disk");
      if (dirty.length === 0) {
        void action();
        return;
      }
      setConfirm({
        title: "Unsaved work is open",
        body: `${dirty.map((doc) => doc.name).join(", ")} ${dirty.length === 1 ? "has" : "have"} changes that are not on disk yet. Velora will not quietly throw them away to ${verb}.`,
        primaryLabel: "Save everything first",
        onPrimary: async () => {
          for (const doc of dirty) {
            const ok = await saveDocument(doc);
            if (!ok) return;
          }
          setConfirm(null);
          await action();
        },
        secondaryLabel: "Discard changes",
        onSecondary: async () => {
          log("warn", `Discarded unsaved changes in ${dirty.map((doc) => doc.name).join(", ")}.`);
          setConfirm(null);
          await action();
        },
      });
    },
    [dirtyDocuments, saveDocument, log],
  );

  const openFolder = useCallback(async () => {
    try {
      const chosen = await pickFolder();
      if (!chosen) return;
      guardUnsaved(() => loadProject(chosen), "open another project");
    } catch (cause) {
      fail(cause, "Folder picker");
    }
  }, [guardUnsaved, loadProject, fail]);

  const openRecent = useCallback(
    (path: string) => guardUnsaved(() => loadProject(path), "open another project"),
    [guardUnsaved, loadProject],
  );

  const refreshProject = useCallback(async () => {
    if (!workspace) return;
    try {
      const opened = await openWorkspace(workspace.path);
      setWorkspace(opened);
      log("info", `Rescanned ${opened.name}: ${opened.fileCount.toLocaleString()} files.`);
      void refreshGit(opened.path, true);
    } catch (cause) {
      fail(cause, "Rescan failed");
    }
  }, [workspace, log, refreshGit, fail]);

  // --- Documents ------------------------------------------------------

  const openFile = useCallback(
    async (path: string, line?: number, column = 1) => {
      if (documents.some((doc) => doc.path === path)) {
        setActivePath(path);
        if (line) setJumpRequest({ path, line, column });
        return;
      }
      if (!workspace) return;
      try {
        const file = await readFile(workspace.path, path);
        const name = baseName(path);
        setDocuments((current) => [
          ...current,
          {
            path,
            name,
            source: "disk",
            content: file.content,
            savedContent: file.content,
            language: languageFor(name),
            size: file.size,
            modifiedMs: file.modifiedMs,
          },
        ]);
        setActivePath(path);
        if (line) setJumpRequest({ path, line, column });
      } catch (cause) {
        fail(cause, `Could not open ${baseName(path)}`);
      }
    },
    [documents, workspace, fail],
  );

  const openScratch = useCallback(() => {
    if (!documents.some((doc) => doc.path === SCRATCH_PATH)) {
      const content = loadScratch();
      setDocuments((current) => [
        ...current,
        {
          path: SCRATCH_PATH,
          name: "Scratch.md",
          source: "scratch",
          content,
          savedContent: content,
          language: "markdown",
          size: content.length,
          modifiedMs: null,
        },
      ]);
      log("info", "Scratch note opened. It lives in Velora, not in a project.");
    }
    setActivePath(SCRATCH_PATH);
  }, [documents, log]);

  const closeDocument = useCallback(
    (doc: OpenDocument) => {
      const reallyClose = () => {
        setDocuments((current) => {
          const index = current.findIndex((item) => item.path === doc.path);
          const next = current.filter((item) => item.path !== doc.path);
          setActivePath((currentPath) => {
            if (currentPath !== doc.path) return currentPath;
            return next[Math.min(index, next.length - 1)]?.path ?? null;
          });
          return next;
        });
      };
      if (doc.content === doc.savedContent) {
        reallyClose();
        return;
      }
      setConfirm({
        title: `Save ${doc.name} before closing?`,
        body: "This document has changes that are not saved yet. Closing it without saving loses them for good.",
        primaryLabel: "Save and close",
        onPrimary: async () => {
          const ok = await saveDocument(doc);
          if (!ok) return;
          setConfirm(null);
          reallyClose();
        },
        secondaryLabel: "Discard",
        onSecondary: () => {
          setConfirm(null);
          reallyClose();
        },
      });
    },
    [saveDocument],
  );

  const createNewEntry = useCallback(
    async (relative: string): Promise<string | null> => {
      if (!workspace || !newEntry) return "No project is open.";
      try {
        const created = await createEntry(workspace.path, relative, newEntry);
        const kind = newEntry;
        setNewEntry(null);
        log("success", `Created ${kind === "file" ? "file" : "folder"} ${relative}.`);
        await refreshProject();
        if (kind === "file") await openFile(created.path);
        return null;
      } catch (cause) {
        const message = describeError(cause);
        log("error", `Could not create ${relative}: ${message}`);
        return message;
      }
    },
    [workspace, newEntry, log, refreshProject, openFile],
  );

  // Jumping waits until Monaco has switched to the right document.
  useEffect(() => {
    if (!jumpRequest || jumpRequest.path !== activePath) return;
    const timer = window.setTimeout(() => {
      const editor = editorRef.current;
      if (editor) {
        editor.setPosition({ lineNumber: jumpRequest.line, column: jumpRequest.column });
        editor.revealLineInCenter(jumpRequest.line);
        editor.focus();
      }
      setJumpRequest(null);
    }, 70);
    return () => window.clearTimeout(timer);
  }, [jumpRequest, activePath]);

  const jumpInActive = useCallback(
    (line: number) => {
      if (active) setJumpRequest({ path: active.path, line, column: 1 });
    },
    [active],
  );

  // --- Keyboard -------------------------------------------------------

  const shortcutRef = useRef<(event: KeyboardEvent) => void>(() => {});
  shortcutRef.current = (event: KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();

    if (key === "escape") {
      if (palette) setPalette(null);
      else if (showSettings) setShowSettings(false);
      else if (newEntry) setNewEntry(null);
      return;
    }
    if (!mod || palette || showSettings || newEntry || confirm) return;

    const take = (action: () => void) => {
      event.preventDefault();
      event.stopPropagation();
      action();
    };

    if (key === "k") take(() => setPalette("commands"));
    else if (key === "p") take(() => setPalette(event.shiftKey ? "commands" : "files"));
    else if (key === "s")
      take(() => {
        if (active) void saveDocument(active);
      });
    else if (key === "b") take(() => setShowProject((value) => !value));
    else if (key === "j") take(() => setShowOutput((value) => !value));
    else if (key === "f" && event.shiftKey)
      take(() => {
        setShowProject(true);
        setSideView("search");
      });
    else if (key === ",") take(() => setShowSettings(true));
    else if (key === "w")
      take(() => {
        if (active) closeDocument(active);
      });
    else if (key === "o") take(() => void openFolder());
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => shortcutRef.current(event);
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, []);

  // --- Commands -------------------------------------------------------

  const commands: Command[] = [
    {
      id: "open-folder",
      label: "Open a project…",
      hint: isDesktop ? "Choose a folder; the Rust core scans it" : "Needs the desktop app",
      keys: ["Ctrl", "O"],
      icon: <FolderOpen size={15} />,
      run: () => void openFolder(),
    },
    {
      id: "open-file",
      label: "Open a file by name",
      hint: workspace ? `${allFiles.length.toLocaleString()} files in ${workspace.name}` : "Open a project first",
      keys: ["Ctrl", "P"],
      icon: <Search size={15} />,
      disabled: !workspace,
      run: () => setPalette("files"),
    },
    {
      id: "save",
      label: active ? `Save ${active.name}` : "Save",
      hint: active && active.content !== active.savedContent ? "Unsaved changes" : "Already saved",
      keys: ["Ctrl", "S"],
      icon: <Save size={15} />,
      disabled: !active,
      run: () => active && void saveDocument(active),
    },
    {
      id: "save-all",
      label: "Save everything",
      hint: dirtyDocuments.length ? `${dirtyDocuments.length} document(s) waiting` : "Nothing is unsaved",
      icon: <Save size={15} />,
      disabled: dirtyDocuments.length === 0,
      run: () => {
        void (async () => {
          for (const doc of dirtyDocuments) await saveDocument(doc);
        })();
      },
    },
    {
      id: "new-file",
      label: "New file in this project…",
      icon: <FilePlus2 size={15} />,
      disabled: !workspace,
      run: () => setNewEntry("file"),
    },
    {
      id: "new-folder",
      label: "New folder in this project…",
      icon: <FolderPlus size={15} />,
      disabled: !workspace,
      run: () => setNewEntry("directory"),
    },
    {
      id: "scratch",
      label: "Open the scratch note",
      hint: "A page that lives inside Velora",
      icon: <Feather size={15} />,
      run: openScratch,
    },
    {
      id: "search",
      label: "Search the whole project",
      hint: "Runs natively in Rust",
      keys: ["Ctrl", "⇧", "F"],
      icon: <Search size={15} />,
      disabled: !workspace,
      run: () => {
        setShowProject(true);
        setSideView("search");
      },
    },
    {
      id: "git",
      label: "Show git status",
      hint: git?.isRepository ? `${git.branch ?? "detached"} · ${git.entries.length} changed` : "Read-only, honestly",
      icon: <GitBranch size={15} />,
      disabled: !workspace,
      run: () => {
        setShowProject(true);
        setSideView("git");
        if (workspace) void refreshGit(workspace.path);
      },
    },
    {
      id: "refresh",
      label: "Rescan the project",
      hint: "After files change outside Velora",
      icon: <RefreshCw size={15} />,
      disabled: !workspace,
      run: () => void refreshProject(),
    },
    {
      id: "close",
      label: active ? `Close ${active.name}` : "Close document",
      keys: ["Ctrl", "W"],
      icon: <X size={15} />,
      disabled: !active,
      run: () => active && closeDocument(active),
    },
    {
      id: "project-card",
      label: showProject ? "Hide the project card" : "Show the project card",
      keys: ["Ctrl", "B"],
      icon: <FolderTree size={15} />,
      disabled: !workspace,
      run: () => setShowProject((value) => !value),
    },
    {
      id: "inspector",
      label: settings.inspector ? "Hide the context card" : "Show the context card",
      hint: "File facts and outline",
      icon: <PanelRight size={15} />,
      run: () => setSettings({ ...settings, inspector: !settings.inspector }),
    },
    {
      id: "output",
      label: showOutput ? "Hide output" : "Show output",
      hint: "What Velora has actually done this session",
      keys: ["Ctrl", "J"],
      icon: <ScrollText size={15} />,
      run: () => setShowOutput((value) => !value),
    },
    {
      id: "theme",
      label: settings.theme === "dark" ? "Switch to Morning (light)" : "Switch to Evening (dark)",
      icon: settings.theme === "dark" ? <Sun size={15} /> : <Moon size={15} />,
      run: () =>
        setSettings({ ...settings, theme: settings.theme === "dark" ? "light" : "dark" }),
    },
    {
      id: "wrap",
      label: settings.wordWrap ? "Stop wrapping long lines" : "Wrap long lines",
      icon: <WrapText size={15} />,
      run: () => setSettings({ ...settings, wordWrap: !settings.wordWrap }),
    },
    {
      id: "minimap",
      label: settings.minimap ? "Hide the minimap" : "Show the minimap",
      icon: <MapIcon size={15} />,
      run: () => setSettings({ ...settings, minimap: !settings.minimap }),
    },
    {
      id: "line-numbers",
      label: settings.lineNumbers ? "Hide line numbers" : "Show line numbers",
      icon: <ListOrdered size={15} />,
      run: () => setSettings({ ...settings, lineNumbers: !settings.lineNumbers }),
    },
    {
      id: "settings",
      label: "Preferences…",
      hint: "Light, accent, code size",
      keys: ["Ctrl", ","],
      icon: <SlidersHorizontal size={15} />,
      run: () => setShowSettings(true),
    },
  ];

  const showSide = (view: SideView) => {
    if (showProject && sideView === view) {
      setShowProject(false);
      return;
    }
    setShowProject(true);
    setSideView(view);
    if (view === "git" && workspace) void refreshGit(workspace.path, true);
  };

  const suggested = useMemo(() => {
    const wanted = ["README.md", "package.json", "Cargo.toml", "src/App.tsx", "src/main.tsx", "src-tauri/src/lib.rs", "index.html", "tsconfig.json"];
    if (!workspace) return [];
    const found = wanted.flatMap((name) => {
      const file = allFiles.find(
        (item) =>
          item.path.replace(/\\/g, "/").endsWith(`/${name}`) || item.name === name,
      );
      return file ? [file] : [];
    });
    return found
      .filter((file, index, list) => list.indexOf(file) === index)
      .slice(0, 5);
  }, [workspace, allFiles]);

  // --- The studio -----------------------------------------------------

  return (
    <div className="studio-canvas">
      <div className="grain" aria-hidden />

      <div className="relative z-[1] flex h-full flex-col gap-3 p-3.5">
        {/* Top: three separate islands, never a bar across the window. */}
        <header className="grid flex-none grid-cols-[1fr_auto_1fr] items-center gap-3">
          <div className="glass-island flex min-w-0 items-center gap-3 justify-self-start rounded-full py-2 pr-5 pl-2.5">
            <VeloraMark size={32} />
            <Wordmark />
            {workspace && (
              <>
                <span className="h-5 w-px flex-none bg-line-strong" aria-hidden />
                <button
                  type="button"
                  onClick={() => void openFolder()}
                  className="min-w-0 text-left"
                  title={`${workspace.path}\nClick to open another project`}
                >
                  <span className="block max-w-[190px] truncate text-[13px] leading-tight font-[620] text-ink">
                    {workspace.name}
                  </span>
                  <span className="block text-[10.5px] leading-tight text-ink3">
                    {workspace.fileCount.toLocaleString()} files
                    {workspace.truncated ? " · partial scan" : ""}
                  </span>
                </button>
              </>
            )}
          </div>

          {/* The command island */}
          <button
            type="button"
            onClick={() => setPalette(workspace ? "files" : "commands")}
            className="glass-island group flex w-[min(470px,38vw)] items-center gap-3 rounded-full py-2.5 pr-3 pl-4.5 text-left transition-transform duration-200 hover:-translate-y-px"
          >
            <Search size={16} className="flex-none text-accent" />
            <span className="min-w-0 flex-1 truncate text-[13.5px] text-ink3">
              {workspace
                ? `Open a file in ${workspace.name}, or run a command…`
                : "Run a command…"}
            </span>
            <span className="flex flex-none gap-1">
              <span className="kbd">Ctrl</span>
              <span className="kbd">K</span>
            </span>
          </button>

          <div className="glass-island flex items-center gap-1 justify-self-end rounded-full p-1.5">
            <button
              type="button"
              className="icon-btn relative !h-9 !w-9"
              title={active ? `Save ${active.name} (Ctrl+S)` : "Nothing to save"}
              disabled={!active}
              onClick={() => active && void saveDocument(active)}
            >
              <Save size={16} />
              {active && active.content !== active.savedContent && (
                <span
                  aria-hidden
                  className="absolute top-1.5 right-1.5 h-[7px] w-[7px] rounded-full"
                  style={{ background: "var(--amber)", boxShadow: "0 0 8px var(--amber)" }}
                />
              )}
            </button>
            <button
              type="button"
              className="icon-btn !h-9 !w-9"
              title={workspace ? "New file" : "Scratch note"}
              onClick={() => (workspace ? setNewEntry("file") : openScratch())}
            >
              {workspace ? <FilePlus2 size={16} /> : <Feather size={16} />}
            </button>
            <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
            <button
              type="button"
              className="icon-btn !h-9 !w-9"
              title={settings.theme === "dark" ? "Morning light" : "Evening light"}
              onClick={() =>
                setSettings({
                  ...settings,
                  theme: settings.theme === "dark" ? "light" : "dark",
                })
              }
            >
              {settings.theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              type="button"
              className="icon-btn !h-9 !w-9"
              title="Preferences (Ctrl+,)"
              onClick={() => setShowSettings(true)}
            >
              <SlidersHorizontal size={16} />
            </button>
          </div>
        </header>

        {/* Middle: the cards */}
        <main className="flex min-h-0 flex-1 gap-3">
          {workspace && showProject && (
            <aside className="glass-card anim-rise flex w-[288px] flex-none flex-col overflow-hidden">
              <div className="flex-none px-4.5 pt-4.5 pb-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display truncate text-[19px] font-[560] text-ink">
                    {sideView === "project"
                      ? workspace.name
                      : sideView === "search"
                        ? "Search"
                        : "Git"}
                  </h2>
                  {sideView === "project" && (
                    <div className="flex flex-none gap-0.5">
                      <button type="button" className="icon-btn !h-7 !w-7" title="New file" onClick={() => setNewEntry("file")}>
                        <FilePlus2 size={14} />
                      </button>
                      <button type="button" className="icon-btn !h-7 !w-7" title="New folder" onClick={() => setNewEntry("directory")}>
                        <FolderPlus size={14} />
                      </button>
                      <button type="button" className="icon-btn !h-7 !w-7" title="Rescan the project" onClick={() => void refreshProject()}>
                        <RefreshCw size={13.5} />
                      </button>
                    </div>
                  )}
                </div>
                <div className="segmented mt-3">
                  {(
                    [
                      ["project", "Project"],
                      ["search", "Search"],
                      ["git", "Git"],
                    ] as [SideView, string][]
                  ).map(([view, label]) => (
                    <button
                      key={view}
                      type="button"
                      data-on={sideView === view}
                      onClick={() => {
                        setSideView(view);
                        if (view === "git") void refreshGit(workspace.path, true);
                      }}
                    >
                      {label}
                      {view === "git" && git?.isRepository && git.entries.length > 0
                        ? ` · ${git.entries.length}`
                        : ""}
                    </button>
                  ))}
                </div>
              </div>

              <div className="min-h-0 flex-1">
                {/* All three stay mounted, so a search survives a glance
                    at the tree and the tree keeps its open folders. */}
                <div className={sideView === "project" ? "soft-scroll h-full overflow-y-auto px-2" : "hidden"}>
                  <FileTree
                    nodes={workspace.tree}
                    activePath={activePath}
                    openPaths={openPaths}
                    dirtyPaths={dirtyPaths}
                    onOpen={(path) => void openFile(path)}
                    projectPath={workspace.path}
                  />
                </div>
                <div className={sideView === "search" ? "h-full" : "hidden"}>
                  <SearchPanel
                    root={workspace.path}
                    active={sideView === "search"}
                    onOpenAt={(path, line, column) => void openFile(path, line, column)}
                    onLog={log}
                  />
                </div>
                <div className={sideView === "git" ? "h-full" : "hidden"}>
                  <GitPanel
                    status={git}
                    loading={gitLoading}
                    onRefresh={() => void refreshGit(workspace.path)}
                    onOpenRelative={(relative) => {
                      const separator = workspace.path.includes("\\") ? "\\" : "/";
                      void openFile(
                        `${workspace.path}${separator}${relative.replace(/\//g, separator)}`,
                      );
                    }}
                  />
                </div>
              </div>

              {git?.isRepository && (
                <button
                  type="button"
                  onClick={() => setSideView("git")}
                  className="m-3 flex flex-none items-center gap-2.5 rounded-2xl border border-line bg-glass-soft px-3.5 py-2.5 text-left transition-colors hover:bg-glass-hover"
                >
                  <GitBranch size={13.5} className="flex-none text-accent" />
                  <span className="min-w-0 flex-1 truncate text-[12px] font-[580] text-ink">
                    {git.branch ?? "Detached HEAD"}
                  </span>
                  <span className="flex-none text-[11px] text-ink3">
                    {git.entries.length === 0 ? "clean" : `${git.entries.length} changed`}
                  </span>
                </button>
              )}
            </aside>
          )}

          {/* The sheet */}
          <section className="editor-sheet anim-rise flex min-w-0 flex-1 flex-col overflow-hidden" style={{ animationDelay: "40ms" }}>
            {documents.length > 0 && (
              <div className="flex flex-none items-center gap-2 px-4 pt-3.5">
                <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-1">
                  {documents.map((doc) => {
                    const isActive = doc.path === activePath;
                    const dirty = doc.content !== doc.savedContent;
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
                          if (event.button === 1) closeDocument(doc);
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setActivePath(doc.path)}
                          className="flex items-center gap-2"
                          title={doc.path}
                        >
                          <span
                            aria-hidden
                            className="h-[7px] w-[7px] flex-none rounded-full"
                            style={{ background: dotColour(doc.name) }}
                          />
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
                          onClick={() => closeDocument(doc)}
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
                </div>
                <button
                  type="button"
                  className="icon-btn flex-none border border-line bg-glass-soft"
                  title={workspace ? "Open a file (Ctrl+P)" : "Scratch note"}
                  onClick={() => (workspace ? setPalette("files") : openScratch())}
                >
                  <Plus size={15} />
                </button>
              </div>
            )}

            {active && (
              <div className="flex flex-none items-center gap-1.5 px-6 pt-2 pb-1 text-[11.5px] text-ink3">
                {active.source === "scratch" ? (
                  <span>Velora · kept for you, not part of a project</span>
                ) : (
                  <>
                    <span className="font-[580] text-ink2">{workspace?.name}</span>
                    {workspace &&
                      parentSegments(workspace.path, active.path).map((segment) => (
                        <span key={segment} className="flex items-center gap-1.5">
                          <span aria-hidden className="text-ink3">›</span>
                          {segment}
                        </span>
                      ))}
                    <span aria-hidden>›</span>
                    <span className="text-ink2">{active.name}</span>
                  </>
                )}
                <span className="ml-auto flex-none">
                  {active.content !== active.savedContent ? (
                    <span style={{ color: "var(--amber)" }}>Unsaved changes</span>
                  ) : (
                    "Saved"
                  )}
                </span>
              </div>
            )}

            <div className="min-h-0 flex-1">
              {active ? (
                <Editor
                  path={active.path}
                  language={active.language}
                  value={active.content}
                  theme={settings.theme === "dark" ? "velora-dark" : "velora-light"}
                  beforeMount={() => applyEditorTheme(settings)}
                  onMount={(editor) => {
                    editorRef.current = editor;
                    editor.onDidChangeCursorPosition((event) =>
                      setCursor({
                        line: event.position.lineNumber,
                        column: event.position.column,
                      }),
                    );
                    editor.focus();
                  }}
                  onChange={(value) => {
                    const next = value ?? "";
                    setDocuments((current) =>
                      current.map((doc) =>
                        doc.path === active.path && doc.content !== next
                          ? { ...doc, content: next }
                          : doc,
                      ),
                    );
                  }}
                  loading={
                    <p className="flex h-full items-center justify-center gap-2 text-[12.5px] text-ink3">
                      <LoaderCircle size={15} className="animate-spin text-accent" />
                      Preparing the sheet…
                    </p>
                  }
                  options={{
                    fontFamily: '"JetBrains Mono Variable", "Cascadia Code", Consolas, monospace',
                    fontSize: settings.fontSize,
                    lineHeight: 1.65,
                    fontLigatures: true,
                    wordWrap: settings.wordWrap ? "on" : "off",
                    minimap: { enabled: settings.minimap, scale: 1, renderCharacters: false },
                    lineNumbers: settings.lineNumbers ? "on" : "off",
                    lineNumbersMinChars: 3,
                    glyphMargin: false,
                    folding: true,
                    foldingHighlight: false,
                    renderLineHighlight: "line",
                    renderWhitespace: "selection",
                    smoothScrolling: true,
                    cursorBlinking: "smooth",
                    cursorSmoothCaretAnimation: "on",
                    cursorWidth: 2,
                    roundedSelection: true,
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    padding: { top: 16, bottom: 28 },
                    tabSize: 2,
                    insertSpaces: true,
                    detectIndentation: true,
                    bracketPairColorization: { enabled: true, independentColorPoolPerBracketType: true },
                    guides: { indentation: true, bracketPairs: "active" },
                    stickyScroll: { enabled: true },
                    suggest: { showWords: true },
                    quickSuggestions: { other: true, comments: false, strings: true },
                    scrollbar: {
                      verticalScrollbarSize: 11,
                      horizontalScrollbarSize: 11,
                      useShadows: false,
                      alwaysConsumeMouseWheel: false,
                    },
                    overviewRulerBorder: false,
                    hideCursorInOverviewRuler: true,
                    links: true,
                    contextmenu: true,
                  }}
                />
              ) : workspace ? (
                <div className="flex h-full flex-col items-center justify-center px-10 text-center">
                  <p className="eyebrow">{workspace.fileCount.toLocaleString()} files, scanned in Rust</p>
                  <h2
                    className="font-display mt-3 max-w-[560px] text-ink"
                    style={{ fontSize: 42, fontWeight: 520, lineHeight: 1.08, letterSpacing: "-0.012em" }}
                  >
                    {workspace.name} is open.
                    <br />
                    <span className="text-ink3 italic" style={{ fontWeight: 440 }}>
                      Where shall we start?
                    </span>
                  </h2>
                  <div className="mt-8 flex flex-wrap justify-center gap-2.5">
                    <button type="button" className="btn-primary" onClick={() => setPalette("files")}>
                      <Search size={15} /> Open a file
                      <span className="kbd !bg-black/15 !text-inherit">Ctrl P</span>
                    </button>
                    <button type="button" className="btn-quiet" onClick={() => showSide("search")}>
                      Search the project
                    </button>
                    <button type="button" className="btn-quiet" onClick={() => setNewEntry("file")}>
                      <FilePlus2 size={14} /> New file
                    </button>
                  </div>
                  {suggested.length > 0 && (
                    <div className="mt-12 w-full max-w-[440px] text-left">
                      <p className="eyebrow text-center">Likely places to begin</p>
                      <div className="mt-3 space-y-1">
                        {suggested.map((file) => (
                          <button
                            key={file.path}
                            type="button"
                            onClick={() => void openFile(file.path)}
                            className="flex w-full items-center gap-3 rounded-2xl border border-transparent px-4 py-2.5 text-left transition-all hover:border-line hover:bg-glass-soft"
                          >
                            <span aria-hidden className="h-2 w-2 flex-none rounded-full" style={{ background: dotColour(file.name) }} />
                            <span className="text-[13px] font-[580] text-ink">{file.name}</span>
                            <span className="min-w-0 flex-1 truncate text-right text-[11px] text-ink3">
                              {file.path.replace(/\\/g, "/").split("/").slice(-3).join("/")}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <Welcome
                  desktop={isDesktop}
                  recents={recents}
                  onOpenFolder={() => void openFolder()}
                  onOpenRecent={openRecent}
                  onForgetRecent={(path) => setRecents((current) => forgetProject(current, path))}
                  onScratch={openScratch}
                  onCommands={() => setPalette("commands")}
                />
              )}
            </div>
          </section>

          {settings.inspector && active && (
            <aside className="glass-card anim-rise w-[266px] flex-none overflow-hidden" style={{ animationDelay: "80ms" }}>
              <Inspector
                document={active}
                root={workspace?.path ?? null}
                cursorLine={cursor.line}
                onJump={jumpInActive}
              />
            </aside>
          )}
        </main>

        {showOutput && (
          <OutputCard logs={logs} onClear={() => setLogs([])} onClose={() => setShowOutput(false)} />
        )}

        {/* Bottom: a dock, with a quiet capsule on either side. */}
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
              onClick={() => showSide("project")}
            >
              <FolderTree size={17} />
            </DockButton>
            <DockButton
              label="Search"
              on={Boolean(workspace && showProject && sideView === "search")}
              disabled={!workspace}
              onClick={() => showSide("search")}
            >
              <Search size={17} />
            </DockButton>
            <DockButton
              label="Git"
              badge={git?.isRepository ? git.entries.length : 0}
              on={Boolean(workspace && showProject && sideView === "git")}
              disabled={!workspace}
              onClick={() => showSide("git")}
            >
              <GitBranch size={17} />
            </DockButton>
            <span className="mx-1 h-6 w-px bg-line" aria-hidden />
            <DockButton label="Output" on={showOutput} onClick={() => setShowOutput((value) => !value)}>
              <ScrollText size={17} />
            </DockButton>
            <DockButton
              label="Context"
              on={settings.inspector && Boolean(active)}
              onClick={() => setSettings({ ...settings, inspector: !settings.inspector })}
            >
              <PanelRight size={17} />
            </DockButton>
            <DockButton label="Scratch" on={activePath === SCRATCH_PATH} onClick={openScratch}>
              <Feather size={17} />
            </DockButton>
            <span className="mx-1 h-6 w-px bg-line" aria-hidden />
            <DockButton label="Preferences" on={showSettings} onClick={() => setShowSettings(true)}>
              <SlidersHorizontal size={17} />
            </DockButton>
          </nav>

          <div className="glass-island flex max-w-full items-center gap-3 justify-self-end rounded-full px-4 py-2 text-[11.5px] text-ink2 tabular-nums">
            {active ? (
              <>
                <span>
                  Line {cursor.line}, Column {cursor.column}
                </span>
                <span className="h-3.5 w-px bg-line" aria-hidden />
                <span className="truncate">{languageLabel(active.language, active.name)}</span>
                <span className="hidden text-ink3 xl:inline">UTF-8</span>
              </>
            ) : (
              <span className="text-ink3">
                Velora {core?.version ?? "0.1.0"} · ARQYON Tech
              </span>
            )}
          </div>
        </footer>
      </div>

      {loadingProject && (
        <div className="anim-fade pointer-events-none fixed inset-0 z-40 flex items-center justify-center">
          <div className="glass-island flex items-center gap-3.5 rounded-full py-3 pr-6 pl-4">
            <LoaderCircle size={17} className="animate-spin text-accent" />
            <span className="text-[13px] text-ink">
              Scanning <span className="font-[620]">{baseName(loadingProject)}</span> in Rust…
            </span>
          </div>
        </div>
      )}

      {palette && (
        <Palette
          mode={palette}
          commands={commands}
          files={allFiles}
          root={workspace?.path ?? null}
          onClose={() => setPalette(null)}
          onOpenFile={(path) => void openFile(path)}
          onSwitchMode={setPalette}
        />
      )}

      {showSettings && (
        <SettingsSheet
          settings={settings}
          core={core}
          desktop={isDesktop}
          onChange={setSettings}
          onClose={() => setShowSettings(false)}
        />
      )}

      {newEntry && workspace && (
        <NewEntrySheet
          kind={newEntry}
          projectName={workspace.name}
          onClose={() => setNewEntry(null)}
          onCreate={createNewEntry}
        />
      )}

      {confirm && <ConfirmSheet confirm={confirm} onCancel={() => setConfirm(null)} />}
      {notice && <NoticePill notice={notice} />}
    </div>
  );
}

function DockButton({
  label,
  on,
  disabled,
  badge,
  onClick,
  children,
}: {
  label: string;
  on: boolean;
  disabled?: boolean;
  badge?: number;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className="group relative flex h-10 w-10 items-center justify-center rounded-full transition-all duration-200 enabled:hover:-translate-y-[3px] disabled:opacity-30"
      style={{
        background: on ? "var(--accent-soft)" : "transparent",
        color: on ? "var(--accent)" : "var(--ink-2)",
        boxShadow: on ? "inset 0 0 0 1px var(--line)" : "none",
      }}
    >
      {children}
      {/* The little light under a running app, borrowed from macOS. */}
      <span
        aria-hidden
        className="absolute -bottom-[3px] h-[4px] w-[4px] rounded-full transition-opacity duration-200"
        style={{ background: "var(--accent)", opacity: on ? 1 : 0 }}
      />
      {badge !== undefined && badge > 0 && (
        <span
          className="absolute -top-0.5 -right-0.5 flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-1 text-[9.5px] font-bold"
          style={{ background: "var(--accent-deep)", color: "#fff" }}
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
      <span className="glass-island pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 rounded-full px-2.5 py-1 text-[10.5px] font-[580] whitespace-nowrap text-ink opacity-0 transition-all duration-150 group-hover:-top-10 group-hover:opacity-100">
        {label}
      </span>
    </button>
  );
}

/**
 * Real output: what Velora has actually done this session, with times.
 * There is no pretend terminal here - the terminal is coming, and until it
 * exists Velora would rather say so than draw one.
 */
function OutputCard({
  logs,
  onClear,
  onClose,
}: {
  logs: LogEntry[];
  onClear: () => void;
  onClose: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [logs]);

  const colours: Record<LogKind, string> = {
    info: "var(--ink-3)",
    success: "var(--jade)",
    warn: "var(--amber)",
    error: "var(--rose)",
  };

  return (
    <section className="glass-card anim-sheet flex h-[190px] flex-none flex-col overflow-hidden">
      <header className="flex flex-none items-center gap-3 px-5 pt-3.5 pb-2">
        <ScrollText size={14.5} className="text-accent" />
        <h2 className="text-[13px] font-[620] text-ink">Output</h2>
        <span className="rounded-full border border-dashed border-line px-2.5 py-0.5 text-[10px] font-semibold text-ink3">
          Terminal - coming
        </span>
        <span className="ml-auto text-[11px] text-ink3">
          {logs.length} event{logs.length === 1 ? "" : "s"} this session
        </span>
        <button type="button" className="icon-btn !h-7 !w-7" title="Clear output" onClick={onClear}>
          <Eraser size={13.5} />
        </button>
        <button type="button" className="icon-btn !h-7 !w-7" title="Hide output (Ctrl+J)" onClick={onClose}>
          <X size={14} />
        </button>
      </header>
      <div ref={scrollRef} className="soft-scroll min-h-0 flex-1 overflow-y-auto px-5 pb-4">
        {logs.length === 0 ? (
          <p className="py-6 text-center text-[12px] text-ink3">
            Quiet so far. Opening, saving and searching will leave a line here.
          </p>
        ) : (
          logs.map((entry) => (
            <p key={entry.id} className="flex gap-3 py-[3px] font-mono text-[11.5px] leading-relaxed">
              <span className="flex-none text-ink3 tabular-nums">
                {entry.at.toLocaleTimeString(undefined, { hour12: false })}
              </span>
              <span
                aria-hidden
                className="mt-[6px] h-[6px] w-[6px] flex-none rounded-full"
                style={{ background: colours[entry.kind] }}
              />
              <span className="text-ink2 select-text">{entry.message}</span>
            </p>
          ))
        )}
      </div>
    </section>
  );
}
