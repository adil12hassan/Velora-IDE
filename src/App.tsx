import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  AlignLeft,
  ArrowLeft,
  Blocks,
  CircleAlert,
  CodeXml,
  Columns2,
  Eraser,
  ExternalLink,
  Eye,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  FolderTree,
  GitBranch,
  Globe,
  ListOrdered,
  LoaderCircle,
  Map as MapIcon,
  Moon,
  PanelLeftClose,
  PanelRight,
  Play,
  Plus,
  RefreshCw,
  Save,
  ScrollText,
  SquareTerminal,
  TriangleAlert,
  Search,
  SlidersHorizontal,
  Sparkles,
  Type,
  Palette as PaletteIcon,
  Sun,
  WrapText,
  X,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import {
  coreInfo as fetchCoreInfo,
  createEntry,
  backupDiscard,
  backupClear,
  backupList,
  backupRead,
  backupWrite,
  cancelCheckProject,
  checkProject,
  closeWorkspace,
  deleteEntry,
  describeError,
  formatRust,
  gitDiff as fetchGitDiff,
  gitStatus as fetchGitStatus,
  isDesktop,
  listExtensions,
  openExtensionsFolder,
  openExternalUrl,
  openInBrowser,
  openWorkspace,
  uninstallExtension,
  pickFolder,
  planRun,
  previewServerStart,
  previewServerReload,
  previewServerLogs,
  readEditorConfig,
  readFile,
  readImage,
  renameEntry,
  statFiles,
  watchFiles,
  watchStop,
  writeFile,
} from "./lib/core";
import {
  documentContent,
  editDocument,
  forgetDocument,
  isDocumentDirty,
  markDocumentSaved,
  replaceDocumentContent,
  moveDocumentText,
  setDocumentText,
  useCursor,
} from "./lib/documents";
import {
  baseName,
  dotColour,
  extensionOf,
  flattenFiles,
  isImageFile,
  isLicenseFile,
  isInside,
  joinPath,
  languageFor,
  languageLabel,
  parentSegments,
  relativePath,
  rerootPath,
} from "./lib/files";
import {
  clearSession,
  forgetProject,
  loadRecents,
  clearLegacyScratch,
  loadSession,
  loadSettings,
  rememberProject,
  saveSession,
  saveSettings,
} from "./lib/storage";
import { bundledFontsAvailable, CODE_FONTS, loadCodeFont } from "./lib/fonts";
import type {
  CoreInfo,
  FileNode,
  GitDiff,
  GitStatus,
  LogEntry,
  LogKind,
  OpenDocument,
  ReplaceResult,
  ExtensionInfo,
  RecentProject,
  SessionState,
  SessionViewState,
  Settings,
  SideView,
  Workspace,
} from "./lib/types";
import { accentHex } from "./lib/theme";
import { runSaveParticipants } from "./lib/save-participants";
import {
  checkSummaryLine,
  countProblems,
  mergeProblems,
  sameProblems,
  type Problem,
} from "./lib/problems";
import { ProblemsPane } from "./components/ProblemsPane";
import { resolveIndent } from "./lib/editorconfig";
import {
  extensionActive,
  extensionKey,
  fileIconsEnabled,
  publishExtensions,
} from "./lib/extensions";
import { FileIcon } from "./components/FileIcon";
import { FileTree } from "./components/FileTree";
import { VeloraMark, Wordmark } from "./components/Logo";
import {
  ConfirmSheet,
  NoticePill,
  type ConfirmState,
  type Notice,
} from "./components/Overlays";
import type { Command } from "./components/Palette";
import { Welcome } from "./components/Welcome";
import type { MonacoEditor } from "./components/EditorPane";
import type { RunRequest } from "./components/TerminalCard";
import type { BrowserRequest } from "./components/BrowserCard";

/**
 * The heavy furniture arrives when it's first needed. Monaco alone was
 * nearly the entire 0.1.0 bundle, and the welcome screen never showed a
 * line of code; xterm, the markdown pipeline, the browser and the
 * sheets nobody has opened yet get the same treatment.
 */
const EditorPane = lazy(() => import("./components/EditorPane"));
const DiffPane = lazy(() => import("./components/DiffPane"));
const TerminalCard = lazy(() => import("./components/TerminalCard"));
const BrowserCard = lazy(() => import("./components/BrowserCard"));
const MarkdownPreview = lazy(() => import("./components/MarkdownPreview"));
const Palette = lazy(() =>
  import("./components/Palette").then((module) => ({ default: module.Palette })),
);
const SettingsSheet = lazy(() =>
  import("./components/SettingsSheet").then((module) => ({
    default: module.SettingsSheet,
  })),
);

// Sidebar panels are first-visit furniture too: the project tree is
// what launch shows, so Search, Git, Extensions and Upcoming load
// when first opened and then stay mounted, keeping their state.
const SearchPanel = lazy(() =>
  import("./components/SearchPanel").then((module) => ({
    default: module.SearchPanel,
  })),
);
const GitPanel = lazy(() =>
  import("./components/GitPanel").then((module) => ({
    default: module.GitPanel,
  })),
);
const ExtensionsPanel = lazy(() =>
  import("./components/ExtensionsPanel").then((module) => ({
    default: module.ExtensionsPanel,
  })),
);
const UpcomingPanel = lazy(() =>
  import("./components/UpcomingPanel").then((module) => ({
    default: module.UpcomingPanel,
  })),
);
const ExtensionDetail = lazy(() =>
  import("./components/ExtensionDetail").then((module) => ({
    default: module.ExtensionDetail,
  })),
);
const Inspector = lazy(() =>
  import("./components/Inspector").then((module) => ({
    default: module.Inspector,
  })),
);
const ImagePane = lazy(() =>
  import("./components/ImagePane").then((module) => ({
    default: module.ImagePane,
  })),
);
const SvgPreview = lazy(() =>
  import("./components/SvgPreview").then((module) => ({
    default: module.SvgPreview,
  })),
);
const LicensePreview = lazy(() =>
  import("./components/LicensePreview").then((module) => ({
    default: module.LicensePreview,
  })),
);

type MarkdownMode = "source" | "split" | "preview";

/** The bottom panel's three tabs, in header order. */
type PanelTab = "problems" | "output" | "terminal";

/** Legacy scratch backups are cleared once on launch; the note itself is gone. */
const LEGACY_SCRATCH_ROOT = "velora://scratch";

function canAffectPreview(name: string): boolean {
  return ["html", "htm", "css", "js", "mjs", "cjs", "json", "svg", "png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "woff", "woff2", "ttf", "otf"].includes(extensionOf(name));
}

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
  const [initialSession] = useState<SessionState>(loadSession);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [editorConfigText, setEditorConfigText] = useState<string | null>(null);
  const [documents, setDocuments] = useState<OpenDocument[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [sideView, setSideView] = useState<SideView>(initialSession.sideView);
  // Panels mount on first visit, not at launch: opening a project
  // used to mount Search and Git hidden beside the tree, paying
  // their render and effects before anyone looked at them. Once
  // visited they stay mounted, so a search survives a glance away.
  const [visitedSideViews, setVisitedSideViews] = useState<SideView[]>([
    initialSession.sideView,
  ]);
  useEffect(() => {
    setVisitedSideViews((views) =>
      views.includes(sideView) ? views : [...views, sideView],
    );
  }, [sideView]);
  const [showProject, setShowProjectState] = useState(initialSession.sidebarOpen);
  // One bottom panel, three tabs on one header line: Problems,
  // Output and Terminal share a single sheet, the way Ctrl+J behaves
  // in the editors people know.
  const [panelOpen, setPanelOpen] = useState(initialSession.panelOpen);
  const [panelTab, setPanelTab] = useState<PanelTab>(initialSession.panelTab);
  // Real Monaco markers across the open models, published by
  // EditorPane (Monaco itself stays in its lazy chunk). The badge,
  // the footer capsule and the Problems tab all read this one list.
  const [problems, setProblems] = useState<Problem[]>([]);
  const onProblems = useCallback((next: Problem[]) => {
    setProblems((current) => (sameProblems(current, next) ? current : next));
  }, []);
  // The last Check project run: whole-project tsc/cargo diagnostics,
  // replaced wholesale by each run and cleared when the project
  // closes or changes. Merged with the live open-file list (the live
  // copy wins a duplicate) for the tab, the badge and the capsule.
  const [checkProblems, setCheckProblems] = useState<Problem[]>([]);
  const [checkRunning, setCheckRunning] = useState(false);
  const [checkSummary, setCheckSummary] = useState<string | null>(null);
  const checkRunRef = useRef(0);
  const allProblems = useMemo(
    () => mergeProblems(problems, checkProblems),
    [problems, checkProblems],
  );
  const problemCounts = useMemo(() => countProblems(allProblems), [allProblems]);
  const [newTerminalNonce, setNewTerminalNonce] = useState(0);
  const [palette, setPalette] = useState<"commands" | "files" | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [extensions, setExtensions] = useState<ExtensionInfo[]>([]);
  const [extensionsLoading, setExtensionsLoading] = useState(false);
  const [extensionsError, setExtensionsError] = useState<string | null>(null);
  // Extension pages open in the editor sheet like files, one pill
  // each. They are not part of the saved session: on relaunch the
  // project and its documents return, extension pages do not.
  const [extensionTabs, setExtensionTabs] = useState<{ key: string; name: string }[]>([]);
  const [activeExtensionKey, setActiveExtensionKey] = useState<string | null>(null);
  const [createRequest, setCreateRequest] = useState<{
    kind: "file" | "directory";
    nonce: number;
  } | null>(null);
  const [terminalPlacement, setTerminalPlacement] = useState<"panel" | "editor">(
    initialSession.terminalPlacement,
  );
  const [terminalEditorOpen, setTerminalEditorOpen] = useState(
    initialSession.terminalPlacement === "editor" && initialSession.terminalEditorOpen,
  );
  const [terminalMounted, setTerminalMounted] = useState(
    (initialSession.panelOpen && initialSession.panelTab === "terminal") ||
      (initialSession.terminalPlacement === "editor" && initialSession.terminalEditorOpen),
  );
  const showTerminal =
    terminalPlacement === "editor"
      ? terminalEditorOpen
      : panelOpen && panelTab === "terminal";
  // One TerminalCard, one host node. Moving the terminal between the
  // bottom panel and the editor sheet re-parents this node instead of
  // remounting the card, so PTY sessions and scrollback survive the move.
  const [terminalHost] = useState(() => {
    const host = document.createElement("div");
    host.className = "flex min-h-0 flex-1 flex-col";
    return host;
  });
  const [panelTerminalSlot, setPanelTerminalSlot] = useState<HTMLDivElement | null>(null);
  const [editorTerminalSlot, setEditorTerminalSlot] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const slot = terminalPlacement === "editor" ? editorTerminalSlot : panelTerminalSlot;
    if (slot && terminalHost.parentElement !== slot) slot.appendChild(terminalHost);
  }, [terminalPlacement, editorTerminalSlot, panelTerminalSlot, terminalHost]);
  const showOutput = panelOpen && panelTab === "output";
  const showProblems = panelOpen && panelTab === "problems";
  const [runRequest, setRunRequest] = useState<RunRequest | null>(null);
  const [runBusy, setRunBusy] = useState(false);
  const [showBrowser, setShowBrowser] = useState(false);
  const [browserMounted, setBrowserMounted] = useState(false);
  const [browserMaximized, setBrowserMaximized] = useState(false);
  const [browserRequest, setBrowserRequest] = useState<BrowserRequest | null>(null);
  const [previewServer, setPreviewServer] = useState<{
    root: string;
    baseUrl: string;
  } | null>(null);
  const [diffView, setDiffView] = useState<{
    path: string;
    staged: boolean;
    deleted: boolean;
    diff: GitDiff;
    conflict?: boolean;
  } | null>(null);
  const [markdownModes, setMarkdownModes] = useState<Record<string, MarkdownMode>>(initialSession.markdownModes);
  const [svgModes, setSvgModes] = useState<Record<string, MarkdownMode>>(initialSession.svgModes);
  const [licenseModes, setLicenseModes] = useState<Record<string, MarkdownMode>>(initialSession.licenseModes);
  const [focusNonce, setFocusNonce] = useState(0);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [git, setGit] = useState<GitStatus | null>(null);
  const [gitLoading, setGitLoading] = useState(false);
  const [core, setCore] = useState<CoreInfo | null>(null);
  const [recents, setRecents] = useState<RecentProject[]>(loadRecents);
  const [loadingProject, setLoadingProject] = useState<string | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [sessionRevision, setSessionRevision] = useState(0);
  const [jumpRequest, setJumpRequest] = useState<{
    path: string;
    line: number;
    column: number;
  } | null>(null);
  const [, setEditorRevision] = useState(0);
  const [recovery, setRecovery] = useState<{ root: string; entries: import("./lib/types").BackupEntry[] } | null>(null);
  const backupTimers = useRef(new Map<string, number>());
  const autoTimers = useRef(new Map<string, number>());
  const saveInFlight = useRef(new Map<string, Promise<boolean>>());
  const saveQueued = useRef(new Set<string>());
  const autoFailures = useRef(new Map<string, string>());
  const previewReloadTimer = useRef<number | undefined>(undefined);
  const previewLogCursor = useRef(0);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const sidebarRef = useRef<HTMLDivElement | null>(null);
  const setShowProject = useCallback((value: boolean | ((current: boolean) => boolean)) => {
    setShowProjectState((current) => {
      const next = typeof value === "function" ? value(current) : value;
      if (next !== current) {
        setSettings((prev) => (prev.sidebarOpen === next ? prev : { ...prev, sidebarOpen: next }));
      }
      return next;
    });
  }, []);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const editorRef = useRef<MonacoEditor | null>(null);
  const nonce = useRef(0);
  const documentsRef = useRef<OpenDocument[]>([]);
  documentsRef.current = documents;
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const sideViewRef = useRef(sideView);
  sideViewRef.current = sideView;
  const showProjectRef = useRef(showProject);
  showProjectRef.current = showProject;
  const panelOpenRef = useRef(panelOpen);
  panelOpenRef.current = panelOpen;
  const panelTabRef = useRef(panelTab);
  panelTabRef.current = panelTab;
  const terminalPlacementRef = useRef(terminalPlacement);
  terminalPlacementRef.current = terminalPlacement;
  const terminalEditorOpenRef = useRef(terminalEditorOpen);
  terminalEditorOpenRef.current = terminalEditorOpen;
  const markdownModesRef = useRef(markdownModes);
  markdownModesRef.current = markdownModes;
  const svgModesRef = useRef(svgModes);
  svgModesRef.current = svgModes;
  const licenseModesRef = useRef(licenseModes);
  licenseModesRef.current = licenseModes;
  const viewStatesRef = useRef<Record<string, SessionViewState>>({ ...initialSession.viewStates });
  const sessionReadyRef = useRef(false);
  const sessionSuspendedRef = useRef(true);
  const sessionSaveTimer = useRef<number | undefined>(undefined);
  const loadingDocumentsRef = useRef(new Set<string>());
  const logId = useRef(0);
  const noticeTimer = useRef<number | undefined>(undefined);
  const booted = useRef(false);
  const closingRef = useRef(false);

  const active = documents.find((doc) => doc.path === activePath) ?? null;
  const activeExtension = activeExtensionKey
    ? (extensions.find((ext) => extensionKey(ext) === activeExtensionKey) ?? null)
    : null;
  const showingExtension = activeExtensionKey !== null;
  const dirtyDocuments = documents.filter((doc) => doc.dirty);
  // VS Icons: installed and enabled by default; the settings lists
  // alone decide, so icons show at first paint and disabling the
  // extension brings the letter chips back at once.
  const iconsEnabled = fileIconsEnabled(
    settings.disabledExtensions,
    settings.uninstalledExtensions,
  );
  // Indentation for the active document: the project's .editorconfig
  // where it speaks, the person's tab size setting everywhere else.
  const activeIndent = useMemo(
    () =>
      resolveIndent(
        editorConfigText,
        workspace && active && isInside(workspace.path, active.path)
          ? relativePath(workspace.path, active.path)
          : null,
        settings.tabSize,
      ),
    [editorConfigText, workspace, active, settings.tabSize],
  );
  const allFiles = useMemo(
    () => (workspace ? flattenFiles(workspace.tree) : []),
    [workspace],
  );
  const openPaths = useMemo(() => new Set(documents.map((doc) => doc.path)), [documents]);
  const dirtyPaths = useMemo(
    () => new Set(dirtyDocuments.map((doc) => doc.path)),
    [dirtyDocuments],
  );

  const persistSessionNow = useCallback(() => {
    if (!isDesktop || !sessionReadyRef.current || sessionSuspendedRef.current) return;
    const docs = documentsRef.current.slice(0, 100);
    const paths = new Set(docs.map((doc) => doc.path));
    const prune = <T,>(record: Record<string, T>) =>
      Object.fromEntries(Object.entries(record).filter(([path]) => paths.has(path)));
    saveSession({
      version: 1,
      projectPath: workspaceRef.current?.path ?? null,
      documents: docs.map((doc) => ({
        path: doc.path,
        source: doc.source,
        kind: doc.kind ?? "text",
      })),
      activePath:
        activePathRef.current && paths.has(activePathRef.current)
          ? activePathRef.current
          : null,
      sideView: sideViewRef.current,
      sidebarOpen: showProjectRef.current,
      panelOpen: panelOpenRef.current,
      panelTab: panelTabRef.current,
      terminalPlacement: terminalPlacementRef.current,
      terminalEditorOpen: terminalEditorOpenRef.current,
      viewStates: prune(viewStatesRef.current),
      markdownModes: prune(markdownModesRef.current),
      svgModes: prune(svgModesRef.current),
      licenseModes: prune(licenseModesRef.current),
    });
  }, []);

  const scheduleSessionSave = useCallback(() => {
    window.clearTimeout(sessionSaveTimer.current);
    sessionSaveTimer.current = window.setTimeout(persistSessionNow, 250);
  }, [persistSessionNow]);

  const rememberViewState = useCallback(
    (path: string, state: SessionViewState) => {
      viewStatesRef.current[path] = state;
      scheduleSessionSave();
    },
    [scheduleSessionSave],
  );

  useEffect(() => {
    if (sessionReady) persistSessionNow();
  }, [
    sessionReady,
    sessionRevision,
    workspace,
    documents,
    activePath,
    sideView,
    showProject,
    panelOpen,
    panelTab,
    terminalPlacement,
    terminalEditorOpen,
    markdownModes,
    svgModes,
    licenseModes,
    persistSessionNow,
  ]);

  useEffect(
    () => () => window.clearTimeout(sessionSaveTimer.current),
    [],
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

  /** Forget the last check; a run in flight is cancelled and its
   * result, when it lands, belongs to a project that is gone. */
  const clearCheck = useCallback(() => {
    checkRunRef.current += 1;
    setCheckProblems([]);
    setCheckSummary(null);
    setCheckRunning(false);
    if (isDesktop) void cancelCheckProject().catch(() => undefined);
  }, []);

  // The root .editorconfig is re-read whenever the workspace object
  // changes - opening a project and rescanning both replace it, so an
  // edited .editorconfig is picked up on rescan.
  useEffect(() => {
    if (!workspace || !isDesktop) {
      setEditorConfigText(null);
      return;
    }
    let cancelled = false;
    readEditorConfig()
      .then((text) => {
        if (!cancelled) setEditorConfigText(text);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setEditorConfigText(null);
          log("warn", `.editorconfig could not be read: ${describeError(cause)}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [workspace, log]);

  useEffect(() => {
    previewLogCursor.current = 0;
    if (!isDesktop || !settings.previewRequestLogs || !previewServer) return;
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      try {
        const entries = await previewServerLogs(previewLogCursor.current);
        for (const entry of entries) {
          previewLogCursor.current = Math.max(previewLogCursor.current, entry.id);
          log(
            entry.status >= 400 ? "warn" : "info",
            `Preview ${entry.method} ${entry.path} - ${entry.status}`,
          );
        }
      } catch (cause) {
        if (!cancelled) log("warn", `Preview request log stopped: ${describeError(cause)}`);
        return;
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), 750);
    };
    void poll();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [settings.previewRequestLogs, previewServer, log]);

  // --- Preferences ----------------------------------------------------

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.dataset.accent = settings.accent;
    document.documentElement.style.setProperty("--custom-accent", settings.customAccent);
    document.documentElement.style.setProperty("--custom-background", settings.customBackground);
    document.documentElement.style.setProperty("--custom-text", settings.customText);
    document.documentElement.style.setProperty("--custom-surface", settings.customSurface);
    document.documentElement.style.zoom = `${settings.uiZoom}%`;
    saveSettings(settings);
    // Only the chosen code font loads, and only when it changes.
    // Bundled fonts belong to the official Fonts extension; when it
    // is off, the built-in default needs no loading at all.
    if (bundledFontsAvailable(settings)) void loadCodeFont(settings.codeFont);
    // Monaco and the terminal read these settings themselves, in their
    // own lazy chunks, so the studio shell never imports either engine.
  }, [settings]);

  const refreshExtensions = useCallback(async () => {
    if (!isDesktop) return;
    setExtensionsLoading(true);
    try {
      const list = await listExtensions();
      setExtensions(list);
      setExtensionsError(null);
    } catch (cause) {
      setExtensionsError(describeError(cause));
    } finally {
      setExtensionsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshExtensions();
  }, [refreshExtensions]);

  // Enabled declarative contributions go live immediately: language
  // packs re-detect open documents, snippets read the registry.
  useEffect(() => {
    publishExtensions(extensions, settings.disabledExtensions, settings.uninstalledExtensions);
    setDocuments((docs) =>
      docs.map((doc) =>
        doc.source === "disk" && doc.kind !== "image"
          ? { ...doc, language: languageFor(doc.name) }
          : doc,
      ),
    );
  }, [extensions, settings.disabledExtensions, settings.uninstalledExtensions]);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    if (!isDesktop) {
      clearLegacyScratch();
      sessionSuspendedRef.current = false;
      sessionReadyRef.current = true;
      setSessionReady(true);
      log("warn", "Browser preview: the interface is live, the Rust core is not. Run `npm run tauri dev` for the desktop app.");
      return;
    }
    // The shell paints first; the editor engine arrives during idle
    // time afterwards, so the first file usually opens without a wait.
    window.setTimeout(() => {
      const idle = window.requestIdleCallback ?? ((run: () => void) => run());
      idle(() => void import("./components/EditorPane"));
    }, 1400);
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
    async (
      path: string,
      options: { session?: SessionState; startup?: boolean } = {},
    ): Promise<boolean> => {
      setLoadingProject(path);
      sessionSuspendedRef.current = true;
      try {
        const started = performance.now();
        // Stored paths are only a reminder. This is the same Rust
        // command a folder picked by hand goes through, so canonical
        // root and directory checks are identical on restore.
        const opened = await openWorkspace(path);
        const elapsed = Math.round(performance.now() - started);
        const restoring = options.session;
        let projectEntries: import("./lib/types").BackupEntry[] = [];
        try {
          projectEntries = await backupList(opened.path);
        } catch (cause) {
          log("warn", `Recovery copies could not be listed: ${describeError(cause)}`);
        }
        const projectBackups = new Map(projectEntries.map((entry) => [entry.path, entry]));
        const consumedProjectBackups = new Set<string>();

        const restored: OpenDocument[] = [];
        const seen = new Set<string>();
        let skipped = 0;

        if (restoring) {
          const wanted = restoring.documents.filter((doc) => {
            if (seen.has(doc.path)) return false;
            seen.add(doc.path);
            return doc.source === "disk" && isInside(opened.path, doc.path);
          });
          const diskPaths = wanted
            .filter((doc) => doc.source === "disk")
            .map((doc) => doc.path);
          const baselines = diskPaths.length
            ? await statFiles(opened.path, diskPaths).catch(() => [])
            : [];
          const baselineByPath = new Map(baselines.map((item) => [item.path, item]));

          for (const item of wanted) {
            const baseline = baselineByPath.get(item.path);
            if (!baseline?.exists) {
              skipped += 1;
              continue;
            }
            const name = baseName(item.path);
            const kind = item.kind === "image" || isImageFile(name) ? "image" : "text";
            const entry = projectBackups.get(item.path);
            const isActive = restoring.activePath === item.path;

            try {
              if (kind === "image") {
                if (isActive) {
                  const image = await readImage(opened.path, item.path);
                  restored.push({
                    path: item.path,
                    name,
                    source: "disk",
                    dirty: false,
                    language: "image",
                    size: image.size,
                    modifiedMs: image.modifiedMs,
                    kind,
                    imageDataUrl: image.dataUrl,
                    imageMime: image.mime,
                    loaded: true,
                  });
                } else {
                  // Inactive images are metadata only until opened;
                  // decoding every restored image would slow launch.
                  restored.push({
                    path: item.path,
                    name,
                    source: "disk",
                    dirty: false,
                    language: "image",
                    size: baseline.size ?? 0,
                    modifiedMs: baseline.modifiedMs,
                    kind,
                    loaded: false,
                  });
                }
                continue;
              }

              if (entry || isActive) {
                const disk = await readFile(opened.path, item.path);
                setDocumentText(item.path, disk.content);
                let dirty = false;
                let saveState: OpenDocument["saveState"];
                if (entry) {
                  try {
                    const recovered = await backupRead(opened.path, item.path);
                    dirty = recovered !== disk.content;
                    if (dirty) {
                      editDocument(item.path, recovered);
                      if (entry.modifiedMs !== disk.modifiedMs || entry.size !== disk.size) {
                        saveState = "conflict";
                      }
                    } else {
                      void backupDiscard(opened.path, item.path).catch(() => undefined);
                    }
                    consumedProjectBackups.add(item.path);
                  } catch (cause) {
                    log("warn", `Recovery copy for ${name} could not be read: ${describeError(cause)}`);
                  }
                }
                restored.push({
                  path: item.path,
                  name,
                  source: "disk",
                  dirty,
                  language: languageFor(name),
                  size: disk.size,
                  modifiedMs: disk.modifiedMs,
                  lineEnding: disk.lineEnding,
                  kind,
                  loaded: true,
                  ...(saveState ? { saveState } : {}),
                });
              } else {
                // Lazy tab: the pill and metadata return now, contents
                // are read through Rust only when the tab is activated.
                restored.push({
                  path: item.path,
                  name,
                  source: "disk",
                  dirty: false,
                  language: languageFor(name),
                  size: baseline.size ?? 0,
                  modifiedMs: baseline.modifiedMs,
                  kind,
                  loaded: false,
                });
              }
            } catch (cause) {
              skipped += 1;
              forgetDocument(item.path);
              log("warn", `Could not restore ${name}: ${describeError(cause)}`);
            }
          }
        }

        for (const doc of documentsRef.current) {
          if (doc.source === "disk") forgetDocument(doc.path);
        }
        clearCheck();
        setWorkspace(opened);
        if (restoring) {
          setDocuments(restored);
          setActivePath(
            restored.some((doc) => doc.path === restoring.activePath)
              ? restoring.activePath
              : (restored[0]?.path ?? null),
          );
          setSideView(restoring.sideView);
          setShowProject(restoring.sidebarOpen);
          setPanelTab(restoring.panelTab);
          setPanelOpen(restoring.panelOpen);
          if (restoring.panelOpen && restoring.panelTab === "terminal") {
            setTerminalMounted(true);
          }
        } else {
          setDocuments([]);
          setActivePath(null);
          setSideView("project");
          setShowProject(true);
        }

        const remainingProject = projectEntries.filter(
          (entry) => !consumedProjectBackups.has(entry.path),
        );
        setRecovery(
          remainingProject.length
            ? { root: opened.path, entries: remainingProject }
            : null,
        );
        setDiffView(null);
        setGit(null);
        setRestoreNotice(null);
        setRecents((current) =>
          rememberProject(current, { name: opened.name, path: opened.path }),
        );
        log(
          "success",
          restoring
            ? `Restored ${opened.name} with ${restored.length} open document${restored.length === 1 ? "" : "s"} - ${opened.fileCount.toLocaleString()} files scanned by the Rust core in ${elapsed} ms.`
            : `Opened ${opened.name} - ${opened.fileCount.toLocaleString()} files scanned by the Rust core in ${elapsed} ms.`,
        );
        if (skipped > 0) {
          log("warn", `${skipped} restored document${skipped === 1 ? " was" : "s were"} skipped because the file is missing or could not be read.`);
        }
        if (opened.truncated) {
          log("warn", "This project is large, so Velora stopped scanning at its safety limit. Ignored folders such as node_modules and target never count toward it.");
          notify("info", "Large project: the scan hit Velora's safety limit, so the tree may be incomplete.");
        }
        void refreshGit(opened.path, Boolean(restoring));
        return true;
      } catch (cause) {
        if (options.startup) {
          const message = describeError(cause);
          clearSession();
          setRestoreNotice(
            `Velora could not reopen your last project at ${path}. ${message} The project is still in Recent projects if the folder comes back.`,
          );
          log("warn", `Last project could not be restored: ${message}`);
        } else {
          fail(cause, "Could not open that folder");
        }
        return false;
      } finally {
        sessionSuspendedRef.current = false;
        setLoadingProject(null);
        setSessionRevision((value) => value + 1);
      }
    },
    [fail, log, notify, refreshGit, clearCheck],
  );

  // The scratch note was removed in 0.3.3. Old sessions may still name
  // it and old recovery copies may still exist; clear both quietly
  // instead of resurrecting a feature that is gone.
  const clearLegacyScratchData = useCallback(async () => {
    clearLegacyScratch();
    await backupClear(LEGACY_SCRATCH_ROOT).catch(() => undefined);
  }, []);

  const sessionStarted = useRef(false);
  useEffect(() => {
    if (!isDesktop || sessionStarted.current) return;
    sessionStarted.current = true;
    void (async () => {
      try {
        if (initialSession.projectPath) {
          await loadProject(initialSession.projectPath, {
            session: initialSession,
            startup: true,
          });
        }
        void clearLegacyScratchData();
      } finally {
        sessionSuspendedRef.current = false;
        sessionReadyRef.current = true;
        setSessionReady(true);
        setSessionRevision((value) => value + 1);
      }
    })();
  }, [initialSession, loadProject, clearLegacyScratchData]);

  // Formatting edits the buffer only - saving stays the person's own
  // action. Monaco's bundled formatters cover TypeScript, JavaScript,
  // JSON, CSS/SCSS/Less and HTML; Rust goes through the system
  // rustfmt in the core; anything else is told honestly that no
  // formatter exists for it yet, never silently left or faked.
  const formatDocument = useCallback(
    async (
      doc: OpenDocument,
      selection = false,
      options: { quiet?: boolean } = {},
    ): Promise<boolean> => {
      const editor = editorRef.current;
      if (
        !editor ||
        doc.kind === "image" ||
        doc.loaded === false ||
        activePathRef.current !== doc.path
      ) {
        if (!options.quiet)
          notify("info", "Open a text file first, then formatting works on it.");
        return false;
      }
      if (selection && editor.getSelection()?.isEmpty()) {
        notify("info", "Select some code first, then format the selection.");
        return false;
      }
      if (doc.language === "rust") {
        if (selection) {
          notify(
            "info",
            "rustfmt formats the whole file. Use Format document for Rust.",
          );
          return false;
        }
        const before = editor.getValue();
        try {
          const formatted = await formatRust(doc.path, before);
          // The buffer moved while rustfmt ran: applying now would
          // throw away whatever was just typed.
          if (editorRef.current !== editor || editor.getValue() !== before) {
            notify(
              "info",
              `${doc.name} changed while formatting, so nothing was applied. Format again when ready.`,
            );
            return false;
          }
          if (formatted === before) return true;
          const model = editor.getModel();
          if (!model) return false;
          const selections = editor.getSelections();
          const scrollTop = editor.getScrollTop();
          editor.pushUndoStop();
          editor.executeEdits("velora-rustfmt", [
            { range: model.getFullModelRange(), text: formatted },
          ]);
          editor.pushUndoStop();
          if (selections) editor.setSelections(selections);
          editor.setScrollTop(scrollTop);
          return true;
        } catch (cause) {
          fail(cause, `Could not format ${doc.name}`);
          return false;
        }
      }
      const action = editor.getAction(
        selection
          ? "editor.action.formatSelection"
          : "editor.action.formatDocument",
      );
      if (!action || !action.isSupported()) {
        if (!options.quiet)
          notify(
            "info",
            `No formatter available yet for ${languageLabel(doc.language, doc.name)}.`,
          );
        return false;
      }
      const scrollTop = editor.getScrollTop();
      await action.run();
      editor.setScrollTop(scrollTop);
      return true;
    },
    [notify, fail],
  );

  const performSaveDocument = useCallback(
    async (doc: OpenDocument, reason: "manual" | "auto" | "unformatted" = "manual"): Promise<boolean> => {
      if (doc.loaded === false) return false;
      let content = documentContent(doc.path);
      try {
        if (reason === "manual" && settings.formatOnSave && activePath === doc.path) {
          // Quiet: a language with no formatter, or a missing
          // rustfmt, must never block the save itself.
          await formatDocument(doc, false, { quiet: true });
        }
        const options = settings;
        const prepared = runSaveParticipants(documentContent(doc.path), options);
        if (prepared !== documentContent(doc.path) && activePath === doc.path && editorRef.current?.getModel()) {
          const editor = editorRef.current;
          const model = editor.getModel();
          if (model) {
            const selections = editor.getSelections();
            const scrollTop = editor.getScrollTop();
            editor.executeEdits("velora-save-participants", [{ range: model.getFullModelRange(), text: prepared }]);
            if (selections) editor.setSelections(selections);
            editor.setScrollTop(scrollTop);
          }
        } else if (prepared !== documentContent(doc.path)) replaceDocumentContent(doc.path, prepared);
        content = prepared;
        if (!workspace) throw new Error("No project is open, so there is nowhere to save this.");
        const outcome = await writeFile(workspace.path, doc.path, content, doc.modifiedMs, doc.size, false);
        if (outcome.kind === "missing") {
          setDocuments((current) => current.map((item) => item.path === doc.path ? { ...item, saveState: "missing" } : item));
          setConfirm({
            title: `${doc.name} was removed`,
            body: "The buffer is still here. Restore it to the same project path or discard the open copy.",
            primaryLabel: "Restore file to disk",
            onPrimary: async () => {
              const created = await createEntry(workspace.path, relativePath(workspace.path, doc.path), "file");
              const baseline = await readFile(workspace.path, created.path);
              const saved = await writeFile(workspace.path, created.path, documentContent(doc.path), baseline.modifiedMs, baseline.size, true);
              if (saved.kind === "saved") {
                markDocumentSaved(doc.path, documentContent(doc.path));
                setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, saveState: undefined, dirty: false, size: saved.size, modifiedMs: saved.modifiedMs ?? null } : item));
                await backupDiscard(workspace.path, doc.path).catch(() => undefined);
                setConfirm(null);
              }
            },
            secondaryLabel: "Discard buffer",
            onSecondary: async () => {
              forgetDocument(doc.path);
              setDocuments((items) => items.filter((item) => item.path !== doc.path));
              await backupDiscard(workspace.path, doc.path).catch(() => undefined);
              setConfirm(null);
            },
          });
          return false;
        }
        if (outcome.kind === "conflict") {
          setDocuments((current) => current.map((item) => item.path === doc.path ? { ...item, saveState: "conflict" } : item));
          setConfirm({
            title: `${doc.name} changed on disk`,
            body: "The file changed since Velora opened it. Compare the versions, overwrite the disk copy, or revert to the disk copy.",
            primaryLabel: "Compare",
            onPrimary: async () => {
              const disk = await readFile(workspace.path, doc.path);
              setDiffView({ path: doc.path, staged: false, deleted: false, conflict: true, diff: { path: doc.path, original: disk.content, modified: documentContent(doc.path), language: doc.language } });
              setConfirm(null);
            },
            secondaryLabel: "Overwrite",
            onSecondary: async () => {
              const snapshot = documentContent(doc.path);
              const saved = await writeFile(workspace.path, doc.path, snapshot, outcome.modifiedMs ?? null, outcome.size, true);
              if (saved.kind !== "saved") { notify("error", "Velora could not overwrite the changed file."); return; }
              markDocumentSaved(doc.path, snapshot);
              const remainsDirty = isDocumentDirty(doc.path);
              setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, dirty: remainsDirty, saveState: undefined, size: saved.size, modifiedMs: saved.modifiedMs ?? null } : item));
              if (!remainsDirty) {
                await backupDiscard(workspace.path, doc.path).catch(() => undefined);
                if (doc.recoveryPath && doc.recoveryPath !== doc.path) await backupDiscard(workspace.path, doc.recoveryPath).catch(() => undefined);
              }
              setConfirm(null);
            },
            tertiaryLabel: "Revert",
            onTertiary: async () => {
              const disk = await readFile(workspace.path, doc.path);
              setDocumentText(doc.path, disk.content);
              if (editorRef.current && activePath === doc.path) editorRef.current.getModel()?.setValue(disk.content);
              setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, dirty: false, saveState: undefined, size: disk.size, modifiedMs: disk.modifiedMs, lineEnding: disk.lineEnding } : item));
              await backupDiscard(workspace.path, doc.path).catch(() => undefined);
              setConfirm(null);
            },
          });
          log("warn", `${doc.name} changed on disk; save paused to prevent overwriting it.`);
          return false;
        }
        const saved = outcome;
        markDocumentSaved(doc.path, content);
        setDocuments((current) =>
          current.map((item) =>
            item.path === doc.path
              ? { ...item, dirty: isDocumentDirty(doc.path), saveState: undefined, size: saved.size, modifiedMs: saved.modifiedMs ?? null }
              : item,
          ),
        );
        const remainsDirty = isDocumentDirty(doc.path);
        if (!remainsDirty) {
          await backupDiscard(workspace.path, doc.path).catch(() => undefined);
          if (doc.recoveryPath && doc.recoveryPath !== doc.path) await backupDiscard(workspace.path, doc.recoveryPath).catch(() => undefined);
        }
        log("success", `Saved ${doc.name} (${saved.size.toLocaleString()} bytes).`);
        // An HTML preview reloads on any save - the CSS you just fixed is
        // usually the whole reason you saved.
        if (settings.previewRefresh === "onSave" && browserRequest?.kind === "preview" && previewServer?.root === workspace.path && canAffectPreview(doc.name)) {
          window.clearTimeout(previewReloadTimer.current);
          previewReloadTimer.current = window.setTimeout(() => { void previewServerReload().catch((cause: unknown) => log("warn", `Preview reload signal failed: ${describeError(cause)}`)); }, 160);
        }
        void refreshGit(workspace.path, true);
        return !remainsDirty;
      } catch (cause) {
        if (reason === "auto") {
          const message = describeError(cause);
          if (autoFailures.current.get(doc.path) !== message) {
            autoFailures.current.set(doc.path, message);
            log("error", `Could not autosave ${doc.name}: ${message}`);
            notify("error", message);
          }
        } else {
          autoFailures.current.delete(doc.path);
          fail(cause, `Could not save ${doc.name}`);
        }
        return false;
      }
    },
    [workspace, fail, log, notify, refreshGit, settings, activePath, previewServer, browserRequest, formatDocument],
  );

  const saveDocument = useCallback(function save(doc: OpenDocument, reason: "manual" | "auto" | "unformatted" = "manual"): Promise<boolean> {
    const existing = saveInFlight.current.get(doc.path);
    if (existing) { saveQueued.current.add(doc.path); return existing; }
    const pending = performSaveDocument(doc, reason);
    saveInFlight.current.set(doc.path, pending);
    void pending.finally(() => {
      saveInFlight.current.delete(doc.path);
      if (!saveQueued.current.delete(doc.path)) return;
      const latest = documentsRef.current.find((item) => item.path === doc.path);
      if (latest?.dirty && !latest.saveState) window.setTimeout(() => { void save(latest, "auto"); }, 0);
    });
    return pending;
  }, [performSaveDocument]);

  const checkOpenFiles = useCallback(async () => {
    const currentWorkspace = workspaceRef.current;
    if (!currentWorkspace) return;
    const diskDocs = documentsRef.current.filter((doc) => doc.source === "disk");
    if (diskDocs.length === 0) return;
    try {
      const baselines = await statFiles(currentWorkspace.path, diskDocs.map((doc) => doc.path));
      for (const baseline of baselines) {
        const doc = documentsRef.current.find((item) => item.path === baseline.path);
        if (!doc) continue;
        if (!baseline.exists) {
          if (doc.dirty) {
            setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, saveState: "missing" } : item));
            if (doc.saveState !== "missing") notify("info", `${doc.name} was removed from disk; its open buffer is safe.`);
          }
          else {
            forgetDocument(doc.path);
            setDocuments((items) => items.filter((item) => item.path !== doc.path));
            setActivePath((path) => path === doc.path ? null : path);
            void backupDiscard(currentWorkspace.path, doc.path).catch(() => undefined);
            notify("info", `${doc.name} was removed from disk and closed.`);
          }
          continue;
        }
        if (baseline.modifiedMs === doc.modifiedMs && baseline.size === doc.size) continue;
        if (doc.loaded === false) {
          setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, size: baseline.size ?? item.size, modifiedMs: baseline.modifiedMs, saveState: undefined } : item));
          continue;
        }
        if (doc.dirty) {
          setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, saveState: "conflict" } : item));
          if (doc.saveState !== "conflict") notify("info", `${doc.name} changed on disk. Save it to compare before overwriting.`);
          continue;
        }
        if (doc.kind === "image") {
          const image = await readImage(currentWorkspace.path, doc.path);
          setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, size: image.size, modifiedMs: image.modifiedMs, imageDataUrl: image.dataUrl, imageMime: image.mime, saveState: undefined, loaded: true } : item));
          continue;
        }
        const fresh = await readFile(currentWorkspace.path, doc.path);
        setDocumentText(doc.path, fresh.content);
        if (editorRef.current && activePath === doc.path) {
          const view = editorRef.current.saveViewState();
          editorRef.current.getModel()?.setValue(fresh.content);
          if (view) editorRef.current.restoreViewState(view);
        }
        setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, size: fresh.size, modifiedMs: fresh.modifiedMs, lineEnding: fresh.lineEnding, saveState: undefined, loaded: true } : item));
      }
    } catch (cause) { log("warn", `Open files could not be checked against disk: ${describeError(cause)}`); }
  }, [activePath, log, notify]);

  useEffect(() => { void checkOpenFiles(); }, [workspace, activePath, checkOpenFiles]);
  useEffect(() => {
    const onFocus = () => { void checkOpenFiles(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [checkOpenFiles]);


  // Project-wide replace rewrote files on disk. Open documents that were
  // clean follow the disk; dirty ones were skipped by the core and their
  // buffers are untouched, exactly as promised in the panel.
  const onReplaced = useCallback(
    async (result: ReplaceResult) => {
      const currentWorkspace = workspaceRef.current;
      if (!currentWorkspace || result.changed.length === 0) return;
      for (const changed of result.changed) {
        const doc = documentsRef.current.find((item) => item.path === changed.path);
        if (!doc || doc.dirty || doc.kind === "image") continue;
        if (doc.loaded === false) {
          setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, size: changed.size, modifiedMs: changed.modifiedMs } : item));
          continue;
        }
        try {
          const fresh = await readFile(currentWorkspace.path, doc.path);
          setDocumentText(doc.path, fresh.content);
          if (editorRef.current && activePath === doc.path) {
            const view = editorRef.current.saveViewState();
            editorRef.current.getModel()?.setValue(fresh.content);
            if (view) editorRef.current.restoreViewState(view);
          }
          setDocuments((items) =>
            items.map((item) =>
              item.path === doc.path
                ? { ...item, size: fresh.size, modifiedMs: fresh.modifiedMs, lineEnding: fresh.lineEnding, saveState: undefined }
                : item,
            ),
          );
        } catch (cause) {
          log("warn", `${doc.name} was replaced on disk but could not be re-read: ${describeError(cause)}`);
        }
      }
      void refreshGit(currentWorkspace.path, true);
    },
    [activePath, log, refreshGit],
  );

  // Live files — SVGs and images — refresh themselves when another tool
  // changes them on disk. The Rust watcher polls only those paths,
  // debounced, and stops with the project.
  const livePaths = documents
    .filter((doc) => doc.source === "disk" && (doc.kind === "image" || extensionOf(doc.name) === "svg"))
    .map((doc) => doc.path)
    .join("\n");
  useEffect(() => {
    if (!workspace || !isDesktop) return;
    const paths = livePaths ? livePaths.split("\n") : [];
    if (paths.length === 0) {
      void watchStop().catch(() => undefined);
      return;
    }
    void watchFiles(workspace.path, paths).catch(() => undefined);
    let unlisten: (() => void) | undefined;
    void listen("file-changed", () => { void checkOpenFiles(); })
      .then((dispose) => { unlisten = dispose; })
      .catch(() => undefined);
    return () => {
      unlisten?.();
      void watchStop().catch(() => undefined);
    };
  }, [workspace, livePaths, checkOpenFiles]);

  const overwriteConflict = useCallback(async () => {
    if (!workspace || !diffView?.conflict) return;
    const doc = documentsRef.current.find((item) => item.path === diffView.path);
    if (!doc) return;
    try {
      const disk = await readFile(workspace.path, doc.path);
      const snapshot = documentContent(doc.path);
      const saved = await writeFile(workspace.path, doc.path, snapshot, disk.modifiedMs, disk.size, true);
      if (saved.kind !== "saved") { notify("error", "Velora could not overwrite the changed file."); return; }
      markDocumentSaved(doc.path, snapshot);
      const remainsDirty = isDocumentDirty(doc.path);
      setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, dirty: remainsDirty, saveState: undefined, size: saved.size, modifiedMs: saved.modifiedMs ?? null, lineEnding: disk.lineEnding } : item));
      if (!remainsDirty) {
        await backupDiscard(workspace.path, doc.path).catch(() => undefined);
        if (doc.recoveryPath && doc.recoveryPath !== doc.path) await backupDiscard(workspace.path, doc.recoveryPath).catch(() => undefined);
      }
      setDiffView(null);
      notify("info", `Overwrote the disk copy of ${doc.name}.`);
    } catch (cause) { fail(cause, `Could not overwrite ${doc.name}`); }
  }, [workspace, diffView, notify, fail]);

  const revertConflict = useCallback(async () => {
    if (!workspace || !diffView?.conflict) return;
    const doc = documentsRef.current.find((item) => item.path === diffView.path);
    if (!doc) return;
    try {
      const disk = await readFile(workspace.path, doc.path);
      setDocumentText(doc.path, disk.content);
      if (editorRef.current && activePath === doc.path) editorRef.current.getModel()?.setValue(disk.content);
      setDocuments((items) => items.map((item) => item.path === doc.path ? { ...item, dirty: false, saveState: undefined, size: disk.size, modifiedMs: disk.modifiedMs, lineEnding: disk.lineEnding } : item));
      await backupDiscard(workspace.path, doc.path).catch(() => undefined);
      if (doc.recoveryPath && doc.recoveryPath !== doc.path) await backupDiscard(workspace.path, doc.recoveryPath).catch(() => undefined);
      setDiffView(null);
      notify("info", `Reverted ${doc.name} to the disk copy.`);
    } catch (cause) { fail(cause, `Could not revert ${doc.name}`); }
  }, [workspace, diffView, activePath, notify, fail]);

  const guardUnsaved = useCallback(
    (action: () => void | Promise<unknown>, verb: string) => {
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
          const root = workspaceRef.current?.path;
          if (root) for (const doc of dirty) {
            await backupDiscard(root, doc.path).catch(() => undefined);
            if (doc.recoveryPath && doc.recoveryPath !== doc.path) await backupDiscard(root, doc.recoveryPath).catch(() => undefined);
          }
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

  const closeProject = useCallback(async () => {
    const current = workspaceRef.current;
    if (!current) return;
    try {
      await closeWorkspace();
    } catch (cause) {
      fail(cause, "Could not close the project cleanly");
      return;
    }
    for (const doc of documentsRef.current) {
      if (doc.source === "disk") forgetDocument(doc.path);
    }
    clearCheck();
    setWorkspace(null);
    setDocuments([]);
    setActivePath(null);
    setDiffView(null);
    setGit(null);
    setPreviewServer(null);
    setShowBrowser(false);
    setSideView("project");
    setRestoreNotice(null);
    log("info", `Closed ${current.name}. Velora will start on the welcome screen next time unless you open a project.`);
  }, [fail, log, clearCheck]);

  const requestCloseProject = useCallback(() => {
    guardUnsaved(closeProject, "close this project");
  }, [closeProject, guardUnsaved]);

  const refreshProject = useCallback(
    async (quiet = false) => {
      if (!workspace) return;
      try {
        const opened = await openWorkspace(workspace.path);
        setWorkspace(opened);
        if (!quiet) {
          log("info", `Rescanned ${opened.name}: ${opened.fileCount.toLocaleString()} files.`);
        }
        await refreshGit(opened.path, true);
      } catch (cause) {
        fail(cause, "Rescan failed");
      }
    },
    [workspace, log, refreshGit, fail],
  );

  // --- Documents ------------------------------------------------------

  const loadRestoredDocument = useCallback(
    async (doc: OpenDocument) => {
      const currentWorkspace = workspaceRef.current;
      if (!currentWorkspace || doc.source !== "disk" || doc.loaded !== false) return;
      if (loadingDocumentsRef.current.has(doc.path)) return;
      loadingDocumentsRef.current.add(doc.path);
      setDocuments((items) =>
        items.map((item) =>
          item.path === doc.path ? { ...item, loadError: undefined } : item,
        ),
      );
      try {
        if (doc.kind === "image") {
          const image = await readImage(currentWorkspace.path, doc.path);
          setDocuments((items) =>
            items.map((item) =>
              item.path === doc.path
                ? {
                    ...item,
                    size: image.size,
                    modifiedMs: image.modifiedMs,
                    imageDataUrl: image.dataUrl,
                    imageMime: image.mime,
                    loaded: true,
                    loadError: undefined,
                  }
                : item,
            ),
          );
        } else {
          const file = await readFile(currentWorkspace.path, doc.path);
          setDocumentText(doc.path, file.content);
          setDocuments((items) =>
            items.map((item) =>
              item.path === doc.path
                ? {
                    ...item,
                    size: file.size,
                    modifiedMs: file.modifiedMs,
                    lineEnding: file.lineEnding,
                    loaded: true,
                    loadError: undefined,
                  }
                : item,
            ),
          );
        }
      } catch (cause) {
        const message = describeError(cause);
        setDocuments((items) =>
          items.map((item) =>
            item.path === doc.path ? { ...item, loadError: message } : item,
          ),
        );
        log("warn", `Could not open restored ${doc.name}: ${message}`);
      } finally {
        loadingDocumentsRef.current.delete(doc.path);
      }
    },
    [log],
  );

  useEffect(() => {
    const doc = documents.find((item) => item.path === activePath);
    if (doc?.loaded === false && !doc.loadError) void loadRestoredDocument(doc);
  }, [activePath, documents, loadRestoredDocument]);

  const openFile = useCallback(
    async (path: string, line?: number, column = 1, focus = false) => {
      setDiffView(null);
      setActiveExtensionKey(null);
      const existing = documentsRef.current.find((doc) => doc.path === path);
      if (existing) {
        setActivePath(path);
        if (existing.loaded === false) void loadRestoredDocument(existing);
        if (line) setJumpRequest({ path, line, column });
        else if (focus) setFocusNonce((value) => value + 1);
        return;
      }
      if (!workspace) return;
      try {
        if (isImageFile(baseName(path))) {
          const image = await readImage(workspace.path, path);
          setDocuments((current) =>
            current.some((doc) => doc.path === path)
              ? current
              : [...current, {
                  path, name: baseName(path), source: "disk" as const, dirty: false,
                  language: "image", size: image.size, modifiedMs: image.modifiedMs,
                  kind: "image" as const, imageDataUrl: image.dataUrl, imageMime: image.mime, loaded: true,
                }],
          );
          setActivePath(path);
          return;
        }
        const file = await readFile(workspace.path, path);
        const name = baseName(path);
        setDocumentText(path, file.content);
        setDocuments((current) =>
          current.some((doc) => doc.path === path)
            ? current
            : [
              ...current,
              {
                path,
                name,
                source: "disk" as const,
                dirty: false,
                language: languageFor(name),
                size: file.size,
                modifiedMs: file.modifiedMs,
                lineEnding: file.lineEnding,
                loaded: true,
              },
            ],
        );
        setActivePath(path);
        if (line) setJumpRequest({ path, line, column });
        else if (focus) setFocusNonce((value) => value + 1);
      } catch (cause) {
        fail(cause, `Could not open ${baseName(path)}`);
      }
    },
    [workspace, fail, loadRestoredDocument],
  );

  const closeDocument = useCallback(
    (doc: OpenDocument) => {
      const reallyClose = () => {
        const backupRoot = workspaceRef.current?.path;
        const pendingBackup = backupTimers.current.get(doc.path);
        if (pendingBackup !== undefined) window.clearTimeout(pendingBackup);
        backupTimers.current.delete(doc.path);
        const pendingAuto = autoTimers.current.get(doc.path);
        if (pendingAuto !== undefined) window.clearTimeout(pendingAuto);
        autoTimers.current.delete(doc.path);
        if (backupRoot) {
          void backupDiscard(backupRoot, doc.path).catch(() => undefined);
          if (doc.recoveryPath && doc.recoveryPath !== doc.path) void backupDiscard(backupRoot, doc.recoveryPath).catch(() => undefined);
        }
        forgetDocument(doc.path);
        delete viewStatesRef.current[doc.path];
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
      if (!doc.dirty) {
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

  const openExtension = useCallback((ext: ExtensionInfo) => {
    const key = extensionKey(ext);
    setExtensionTabs((current) =>
      current.some((tab) => tab.key === key)
        ? current.map((tab) => (tab.key === key ? { key, name: ext.name } : tab))
        : [...current, { key, name: ext.name }],
    );
    setDiffView(null);
    setTerminalEditorOpen(false);
    setActiveExtensionKey(key);
  }, []);

  const closeExtensionTab = useCallback((key: string) => {
    setExtensionTabs((current) => {
      const index = current.findIndex((tab) => tab.key === key);
      const next = current.filter((tab) => tab.key !== key);
      setActiveExtensionKey((activeKey) => {
        if (activeKey !== key) return activeKey;
        return next[Math.min(index, next.length - 1)]?.key ?? null;
      });
      return next;
    });
  }, []);

  // --- Files that change shape -----------------------------------------
  // The tree decides where and asks in place; these do the disk work and
  // keep every open document honest about what just happened to it.

  const requestCreate = useCallback((kind: "file" | "directory") => {
    setShowProject(true);
    setSideView("project");
    setCreateRequest({ kind, nonce: ++nonce.current });
  }, []);

  const createInTree = useCallback(
    async (parent: string | null, input: string, kind: "file" | "directory") => {
      if (!workspace) return { error: "No project is open." };
      const relative = parent
        ? `${relativePath(workspace.path, parent)}/${input.replace(/\\/g, "/")}`
        : input;
      try {
        const created = await createEntry(workspace.path, relative, kind);
        log("success", `Created ${kind === "file" ? "file" : "folder"} ${relative}.`);
        await refreshProject(true);
        if (kind === "file") await openFile(created.path, undefined, 1, true);
        return { path: created.path };
      } catch (cause) {
        const message = describeError(cause);
        log("error", `Could not create ${relative}: ${message}`);
        return { error: message };
      }
    },
    [workspace, log, refreshProject, openFile],
  );

  const renameInTree = useCallback(
    async (node: FileNode, newName: string) => {
      if (!workspace) return { error: "No project is open." };
      try {
        const renamed = await renameEntry(workspace.path, node.path, newName);
        // Documents follow their files, including everything open inside
        // a renamed folder, unsaved edits and all.
        const moves = documentsRef.current
          .filter((doc) => doc.source === "disk" && isInside(node.path, doc.path))
          .map((doc) => ({ from: doc.path, to: rerootPath(doc.path, node.path, renamed.path) }));
        for (const move of moves) {
          const timer = backupTimers.current.get(move.from);
          if (timer !== undefined) window.clearTimeout(timer);
          backupTimers.current.delete(move.from);
          const sourceDoc = documentsRef.current.find((doc) => doc.path === move.from);
          moveDocumentText(move.from, move.to);
          if (viewStatesRef.current[move.from]) {
            viewStatesRef.current[move.to] = viewStatesRef.current[move.from];
            delete viewStatesRef.current[move.from];
          }
          if (sourceDoc?.dirty) await backupWrite(workspace.path, move.to, documentContent(move.to), sourceDoc.modifiedMs, sourceDoc.size).catch(() => undefined);
          await backupDiscard(workspace.path, move.from).catch(() => undefined);
          if (sourceDoc?.recoveryPath) await backupDiscard(workspace.path, sourceDoc.recoveryPath).catch(() => undefined);
        }
        if (moves.length > 0) {
          const byFrom = new Map(moves.map((move) => [move.from, move.to]));
          setDocuments((current) =>
            current.map((doc) => {
              const to = byFrom.get(doc.path);
              if (!to) return doc;
              const name = baseName(to);
              return { ...doc, path: to, name, language: languageFor(name), recoveryPath: undefined };
            }),
          );
          setActivePath((current) =>
            current && byFrom.has(current) ? (byFrom.get(current) ?? current) : current,
          );
        }
        log(
          "success",
          `Renamed ${node.name} to ${newName}${moves.length ? ` - ${moves.length} open document${moves.length === 1 ? "" : "s"} followed` : ""}.`,
        );
        await refreshProject(true);
        return { path: renamed.path };
      } catch (cause) {
        const message = describeError(cause);
        log("error", `Could not rename ${node.name}: ${message}`);
        return { error: message };
      }
    },
    [workspace, log, refreshProject],
  );

  const deleteInTree = useCallback(
    (node: FileNode): Promise<boolean> => {
      if (!workspace) return Promise.resolve(false);
      const affected = documentsRef.current.filter(
        (doc) => doc.source === "disk" && isInside(node.path, doc.path),
      );
      const unsaved = affected.filter((doc) => doc.dirty);
      const fileCount = node.kind === "directory" ? flattenFiles([node]).length : 1;
      return new Promise((resolve) => {
        setConfirm({
          title:
            node.kind === "directory"
              ? `Delete the folder ${node.name}?`
              : `Delete ${node.name}?`,
          body: [
            node.kind === "directory"
              ? `Everything inside it goes too - ${fileCount.toLocaleString()} file${fileCount === 1 ? "" : "s"} that Velora can see, plus anything ignored.`
              : "The file leaves the project, not just the tree.",
            affected.length
              ? `${affected.length} open document${affected.length === 1 ? "" : "s"} will close${unsaved.length ? `, and the unsaved changes in ${unsaved.map((doc) => doc.name).join(", ")} will be lost` : ""}.`
              : "",
            "It goes to the Recycle Bin, so you can restore it from there.",
          ]
            .filter(Boolean)
            .join(" "),
          primaryLabel: node.kind === "directory" ? "Delete the folder" : "Delete the file",
          danger: true,
          onCancel: () => resolve(false),
          onPrimary: async () => {
            try {
              await deleteEntry(workspace.path, node.path);
              for (const doc of affected) {
                forgetDocument(doc.path);
                const timer = backupTimers.current.get(doc.path);
                if (timer !== undefined) window.clearTimeout(timer);
                backupTimers.current.delete(doc.path);
                await backupDiscard(workspace.path, doc.path).catch(() => undefined);
                if (doc.recoveryPath && doc.recoveryPath !== doc.path) await backupDiscard(workspace.path, doc.recoveryPath).catch(() => undefined);
              }
              setDocuments((current) => {
                const next = current.filter(
                  (doc) => !(doc.source === "disk" && isInside(node.path, doc.path)),
                );
                setActivePath((active) =>
                  active && next.some((doc) => doc.path === active)
                    ? active
                    : (next[next.length - 1]?.path ?? null),
                );
                return next;
              });
              setDiffView(null);
              log("warn", `Moved ${relativePath(workspace.path, node.path)} to the Recycle Bin.`);
              setConfirm(null);
              await refreshProject(true);
              resolve(true);
            } catch (cause) {
              setConfirm(null);
              fail(cause, `Could not delete ${node.name}`);
              resolve(false);
            }
          },
        });
      });
    },
    [workspace, log, refreshProject, fail],
  );

  // --- Terminal, browser, previews ---------------------------------------

  const openPanel = useCallback((tab: PanelTab) => {
    if (tab === "terminal") setTerminalMounted(true);
    setPanelTab(tab);
    setPanelOpen(true);
  }, []);

  /** Show the terminal wherever it lives: editor sheet or bottom panel. */
  const showTerminalNow = useCallback(() => {
    setTerminalMounted(true);
    if (terminalPlacementRef.current === "editor") {
      setDiffView(null);
      setActiveExtensionKey(null);
      setTerminalEditorOpen(true);
    } else {
      setPanelTab("terminal");
      setPanelOpen(true);
    }
  }, []);

  const moveTerminalToEditor = useCallback(() => {
    setTerminalMounted(true);
    setTerminalPlacement("editor");
    setDiffView(null);
    setActiveExtensionKey(null);
    setTerminalEditorOpen(true);
    // The bottom panel keeps Problems and Output; the terminal has
    // moved upstairs, so its tab steps back to Output.
    if (panelTabRef.current === "terminal") setPanelTab("output");
    setPanelOpen(false);
  }, []);

  const moveTerminalToPanel = useCallback(() => {
    setTerminalMounted(true);
    setTerminalPlacement("panel");
    setTerminalEditorOpen(false);
    setPanelTab("terminal");
    setPanelOpen(true);
  }, []);

  const toggleTerminalPlacement = useCallback(() => {
    if (terminalPlacementRef.current === "editor") moveTerminalToPanel();
    else moveTerminalToEditor();
  }, [moveTerminalToEditor, moveTerminalToPanel]);

  const closePanel = useCallback(() => {
    setPanelOpen(false);
    // Commands change files. Closing the panel is a cheap, natural
    // moment to ask git where things stand now.
    if (workspace) void refreshGit(workspace.path, true);
  }, [workspace, refreshGit]);

  /**
   * The last terminal session was closed. In the panel, the whole
   * bottom section closes by itself, like VS Code; the tab is left
   * on Terminal so reopening (Ctrl+`, Ctrl+J, the dock) brings the
   * panel back with Problems, Output and Terminal on one header line and
   * a fresh shell. In the editor, the Terminal pill goes away and
   * the panel is not forced open - a Problems or Output tab showing
   * its logs is left exactly as it is.
   */
  const handleLastTerminalClosed = useCallback(() => {
    if (terminalPlacementRef.current === "editor") {
      setTerminalEditorOpen(false);
      setTerminalPlacement("panel");
      if (panelOpenRef.current && panelTabRef.current === "terminal") {
        closePanel();
      }
    } else {
      setPanelTab("terminal");
      closePanel();
    }
  }, [closePanel]);

  /** Ctrl+J: the whole bottom panel, whichever tab it was left on. */
  const togglePanel = useCallback(() => {
    if (panelOpen) closePanel();
    else openPanel(panelTab);
  }, [panelOpen, panelTab, openPanel, closePanel]);

  /** Ctrl+`: the terminal itself, wherever it is living. */
  const toggleTerminal = useCallback(
    (next?: boolean) => {
      const value = next ?? !showTerminal;
      if (value) showTerminalNow();
      else if (terminalPlacementRef.current === "editor") setTerminalEditorOpen(false);
      else closePanel();
    },
    [showTerminal, showTerminalNow, closePanel],
  );

  const toggleOutput = useCallback(() => {
    if (showOutput) closePanel();
    else openPanel("output");
  }, [showOutput, openPanel, closePanel]);

  /** Ctrl+Shift+M: Problems, or away again if it is already showing. */
  const toggleProblems = useCallback(() => {
    if (showProblems) closePanel();
    else openPanel("problems");
  }, [showProblems, openPanel, closePanel]);

  /**
   * A problem row was clicked: bring its document to the sheet - out
   * of the terminal, out of any preview - and jump to the exact spot.
   * The panel stays open, so the next problem is one click away.
   */
  const openProblem = useCallback(
    (problem: Problem) => {
      setTerminalEditorOpen(false);
      const doc = documentsRef.current.find((item) => item.path === problem.path);
      if (doc) showSource(doc);
      void openFile(problem.path, problem.line, problem.column, true);
    },
    // showSource and openFile are stable enough for this jump; the
    // document lookup reads the ref, never a stale list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [openFile],
  );

  /**
   * Check project: the project's own tsc and cargo check over the
   * whole project, replacing the previous run's results. The live
   * open-file list is untouched; the two merge for display.
   */
  const runCheckProject = useCallback(async () => {
    const current = workspaceRef.current;
    if (!current || checkRunning) return;
    openPanel("problems");
    const run = ++checkRunRef.current;
    setCheckRunning(true);
    try {
      const result = await checkProject();
      // Closed or switched project mid-check: the result is stale.
      if (checkRunRef.current !== run) return;
      const at = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      });
      const summary = `${checkSummaryLine(result)} - ${at}`;
      const notes = result.tools
        .map((tool) => tool.note)
        .filter((note): note is string => Boolean(note));
      setCheckSummary(notes.length ? `${summary}. ${notes.join(" ")}` : summary);
      // A cancelled run keeps the previous results, unless a tool
      // finished first and brought fresh ones with it.
      if (!result.cancelled || result.problems.length > 0) {
        setCheckProblems(result.problems.map((problem) => ({ ...problem })));
      }
      log(
        result.cancelled
          ? "warn"
          : result.problems.length > 0
            ? "warn"
            : "success",
        `Check project: ${checkSummaryLine(result)} (${(result.elapsedMs / 1000).toFixed(1)}s).${notes.length ? ` ${notes.join(" ")}` : ""}`,
      );
    } catch (cause) {
      if (checkRunRef.current !== run) return;
      const message = describeError(cause);
      setCheckSummary(message);
      log("error", `Check project: ${message}`);
    } finally {
      if (checkRunRef.current === run) setCheckRunning(false);
    }
  }, [checkRunning, openPanel, log]);

  const cancelCheck = useCallback(() => {
    void cancelCheckProject().catch(() => undefined);
  }, []);

  /** Ctrl+Shift+`: a brand-new terminal, every single press. */
  const newTerminal = useCallback(() => {
    showTerminalNow();
    setNewTerminalNonce((value) => value + 1);
  }, [showTerminalNow]);

  const openBrowser = useCallback((request: Omit<BrowserRequest, "nonce">) => {
    setBrowserMounted(true);
    setShowBrowser(true);
    setBrowserRequest({ ...request, nonce: ++nonce.current });
  }, []);

  const ensurePreviewServer = useCallback(async (): Promise<string | null> => {
    if (!workspace || !isDesktop) return null;
    if (previewServer?.root === workspace.path) return previewServer.baseUrl;
    try {
      const server = await previewServerStart(workspace.path);
      setPreviewServer({ root: workspace.path, baseUrl: server.baseUrl });
      log(
        "info",
        `Preview server up for ${workspace.name} on 127.0.0.1:${server.port} - local only, nothing leaves this machine.`,
      );
      return server.baseUrl;
    } catch (cause) {
      fail(cause, "Preview server");
      return null;
    }
  }, [workspace, previewServer, log, fail]);

  const previewUrlFor = useCallback(
    (baseUrl: string, path: string) =>
      workspace
        ? `${baseUrl}${relativePath(workspace.path, path)
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`
        : baseUrl,
    [workspace],
  );

  const previewHtml = useCallback(
    async (doc: OpenDocument) => {
      if (doc.dirty && !(await saveDocument(doc, "unformatted"))) return;
      const baseUrl = await ensurePreviewServer();
      if (!baseUrl) return;
      openBrowser({
        url: previewUrlFor(baseUrl, doc.path),
        kind: "preview",
        label: doc.name,
      });
      log("info", `Previewing ${doc.name} in Velora - relevant saves reload in place.`);
    },
    [ensurePreviewServer, openBrowser, previewUrlFor, saveDocument, log],
  );

  const runActive = useCallback(async () => {
    await checkOpenFiles();
    const doc = documentsRef.current.find((item) => item.path === activePath);
    if (!workspace || !doc) {
      notify("info", "Open a project file first, then Velora can run it.");
      return;
    }
    // HTML's obvious home is the in-app preview; the system browser is
    // the secondary button beside it.
    if (["html", "htm"].includes(extensionOf(doc.name))) {
      await previewHtml(doc);
      return;
    }
    if (doc.dirty && !(await saveDocument(doc, "unformatted"))) return;
    setRunBusy(true);
    try {
      const plan = await planRun(workspace.path, doc.path, settings.terminalColors, accentHex(settings));
      if (plan.kind === "terminal" && plan.command) {
        log("info", `Run: ${plan.label} - ${plan.command}`);
        showTerminalNow();
        setRunRequest({
          nonce: ++nonce.current,
          command: plan.command,
          label: plan.label,
          cwd: workspace.path,
          banner: plan.banner,
        });
      } else if (plan.kind === "browser") {
        await previewHtml(doc);
      } else {
        const message =
          plan.message ?? `Velora doesn't know how to run ${doc.name} yet.`;
        log("warn", `Run ${doc.name}: ${message}`);
        notify("info", message);
        openPanel("output");
      }
    } catch (cause) {
      fail(cause, `Could not run ${doc.name}`);
    } finally {
      setRunBusy(false);
    }
  }, [workspace, activePath, notify, previewHtml, saveDocument, log, fail, checkOpenFiles, openPanel, showTerminalNow, settings]);

  const openDiff = useCallback(
    async (path: string, staged: boolean, deleted: boolean) => {
      if (!workspace) return;
      try {
        const diff = await fetchGitDiff(workspace.path, path, staged);
        setDiffView({ path, staged, deleted, diff });
        setBrowserMaximized(false);
      } catch (cause) {
        fail(cause, `No diff for ${baseName(path)}`);
      }
    },
    [workspace, fail],
  );

  /** A relative link in a README, opened where it belongs: in Velora. */
  const openProjectLink = useCallback(
    (relative: string) => {
      if (!workspace) return;
      const target = joinPath(workspace.path, relative);
      const exists = allFiles.some(
        (file) => file.path.toLowerCase() === target.toLowerCase(),
      );
      if (!exists) {
        notify("info", `That link points at ${relative}, which isn't in ${workspace.name} - or Velora's scan ignored it.`);
        return;
      }
      void openFile(
        allFiles.find((file) => file.path.toLowerCase() === target.toLowerCase())
          ?.path ?? target,
        undefined,
        1,
        true,
      );
    },
    [workspace, allFiles, notify, openFile],
  );

  const openExternal = useCallback(
    (url: string) => {
      if (!isDesktop) {
        window.open(url, "_blank", "noopener");
        return;
      }
      void openExternalUrl(url).catch((cause: unknown) =>
        fail(cause, "Could not open that link"),
      );
    },
    [fail],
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


  // In-file find and replace is Monaco's own widget - match count, next
  // and previous, replace one and all, case, whole word and regex -
  // wired to the shortcuts people already know and made discoverable in
  // the command palette instead of rebuilt worse.
  // A preview-only sheet has no editor standing on it; step back to
  // the source first, then the caller opens its widget once Monaco
  // is there.
  const showSource = useCallback((doc: OpenDocument) => {
    if (isLicenseFile(doc.name)) {
      setLicenseModes((current) => ({ ...current, [doc.path]: "source" }));
    } else if (["md", "markdown", "mdx"].includes(extensionOf(doc.name))) {
      setMarkdownModes((current) => ({ ...current, [doc.path]: "source" }));
    } else if (extensionOf(doc.name) === "svg") {
      setSvgModes((current) => ({ ...current, [doc.path]: "source" }));
    }
    setDiffView(null);
  }, []);

  const openFindInFile = useCallback(
    (replace: boolean) => {
      const doc = documentsRef.current.find((item) => item.path === activePath);
      if (!doc || doc.kind === "image") {
        notify("info", "Open a text file first, then find works inside it.");
        return;
      }
      showSource(doc);
      window.setTimeout(() => {
        const editor = editorRef.current;
        if (!editor) return;
        editor.focus();
        const action = editor.getAction(
          replace ? "editor.action.startFindReplaceAction" : "actions.find",
        );
        if (action) void action.run();
        else notify("info", "Find is not available in this view yet.");
      }, 90);
    },
    [activePath, notify, showSource],
  );

  const goToLine = useCallback(() => {
    const doc = documentsRef.current.find((item) => item.path === activePath);
    if (!doc || doc.kind === "image") {
      notify("info", "Open a text file first, then go to line works inside it.");
      return;
    }
    showSource(doc);
    window.setTimeout(() => {
      const editor = editorRef.current;
      if (!editor) return;
      editor.focus();
      const action = editor.getAction("editor.action.gotoLine");
      if (action) void action.run();
      else notify("info", "Go to line is not available in this view yet.");
    }, 90);
  }, [activePath, notify, showSource]);

  // --- Keyboard -------------------------------------------------------

  const shortcutRef = useRef<(event: KeyboardEvent) => void>(() => { });
  shortcutRef.current = (event: KeyboardEvent) => {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();

    const take = (action: () => void) => {
      event.preventDefault();
      event.stopPropagation();
      action();
    };

    if (key === "escape") {
      if (palette) setPalette(null);
      else if (showSettings) setShowSettings(false);
      else if (confirm) {
        confirm.onCancel?.();
        setConfirm(null);
      }
      return;
    }

    // Inside the terminal the shell owns the keyboard - Ctrl+W deletes a
    // word there, it doesn't close your document. Velora only borrows
    // the toggle that brings you back out, and F5.
    const inTerminal = Boolean(
      (event.target as HTMLElement | null)?.closest?.("[data-velora-terminal]"),
    );
    if (mod && event.code === "Backquote") {
      take(() => (event.shiftKey ? newTerminal() : toggleTerminal()));
      return;
    }
    if (mod && !event.shiftKey && key === "j") {
      take(() => togglePanel());
      return;
    }
    if (event.key === "F5") {
      if (!palette && !confirm) take(() => void runActive());
      return;
    }
    if (mod && event.shiftKey && key === "v" && active && ["md", "markdown", "mdx"].includes(extensionOf(active.name))) {
      take(() => setMarkdownModes((current) => ({ ...current, [active.path]: (current[active.path] ?? "source") === "source" ? "preview" : "source" })));
      return;
    }
    if (inTerminal) return;
    // Alt combinations Velora owns. Monaco binds Alt+Shift+F and
    // Alt+Z itself, but its word-wrap toggle would desync from the
    // setting, and its formatter knows nothing of rustfmt - so these
    // are taken here, in the capture phase, before Monaco sees them.
    // event.code, not event.key: with Shift held the key reads "F",
    // and on some layouts Alt rewrites it entirely.
    if (event.altKey && !mod && !palette && !showSettings && !confirm) {
      const target = event.target as HTMLElement | null;
      const typingElsewhere =
        target?.closest?.("input, textarea, [contenteditable='true']") &&
        !target?.closest?.(".monaco-editor");
      if (!typingElsewhere && event.shiftKey && event.code === "KeyF") {
        take(() => {
          if (active) void formatDocument(active);
          else notify("info", "Open a text file first, then formatting works on it.");
        });
        return;
      }
      if (!typingElsewhere && !event.shiftKey && event.code === "KeyZ") {
        take(() =>
          setSettings((current) => ({ ...current, wordWrap: !current.wordWrap })),
        );
        return;
      }
    }
    if (mod && (key === "-" || key === "_")) {
      take(() => setSettings((current) => ({ ...current, uiZoom: Math.max(70, current.uiZoom - 10) })));
      return;
    }
    if (mod && (key === "+" || key === "=")) {
      take(() => setSettings((current) => ({ ...current, uiZoom: Math.min(150, current.uiZoom + 10) })));
      return;
    }
    if (mod && key === "0") {
      take(() => setSettings((current) => ({ ...current, uiZoom: 100 })));
      return;
    }
    if (!mod || palette || showSettings || confirm) return;

    if (key === "k") take(() => setPalette("commands"));
    else if (key === "p") take(() => setPalette(event.shiftKey ? "commands" : "files"));
    else if (key === "s")
      take(() => {
        if (active) void saveDocument(active);
      });
    else if (key === "b") take(() => setShowProject((value) => !value));
    else if (key === "f" && event.shiftKey)
      take(() => {
        setShowProject(true);
        setSideView("search");
      });
    else if (key === "f" && !event.shiftKey) take(() => openFindInFile(false));
    else if (key === "h") take(() => openFindInFile(true));
    else if (key === "g" && !event.shiftKey) take(() => goToLine());
    else if (key === "m" && event.shiftKey) take(() => toggleProblems());
    else if (key === ",") take(() => setShowSettings(true));
    else if (key === "w")
      take(() => {
        if (terminalPlacement === "editor" && terminalEditorOpen)
          setTerminalEditorOpen(false);
        else if (activeExtensionKey) closeExtensionTab(activeExtensionKey);
        else if (active) closeDocument(active);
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
      id: "close-project",
      label: workspace ? `Close ${workspace.name}` : "Close project",
      hint: workspace ? "Back to the welcome screen; next launch starts there" : "No project is open",
      icon: <X size={15} />,
      disabled: !workspace,
      run: requestCloseProject,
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
      hint: active?.dirty ? "Unsaved changes" : "Already saved",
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
      id: "save-unformatted",
      label: "Save without formatting",
      hint: "Apply trim and newline settings, skip Monaco formatting",
      icon: <Save size={15} />,
      disabled: !active,
      run: () => active && void saveDocument(active, "unformatted"),
    },
    {
      id: "markdown-split",
      label: "Split Markdown preview",
      hint: active && ["md", "markdown", "mdx"].includes(extensionOf(active.name)) ? "Show source and preview together" : "Open a Markdown file first",
      icon: <Columns2 size={15} />,
      disabled: !active || !["md", "markdown", "mdx"].includes(extensionOf(active.name)),
      run: () => { if (active) setMarkdownModes((current) => ({ ...current, [active.path]: "split" })); },
    },
    {
      id: "new-file",
      label: "New file",
      hint: "Beside whatever's selected in the tree; nested paths work",
      icon: <FilePlus2 size={15} />,
      disabled: !workspace,
      run: () => requestCreate("file"),
    },
    {
      id: "new-folder",
      label: "New folder",
      hint: "Beside whatever's selected in the tree",
      icon: <FolderPlus size={15} />,
      disabled: !workspace,
      run: () => requestCreate("directory"),
    },
    {
      id: "search",
      label: "Search the whole project",
      hint: "Runs natively in Rust",
      keys: ["Ctrl", "\u21e7", "F"],
      icon: <Search size={15} />,
      disabled: !workspace,
      run: () => {
        setShowProject(true);
        setSideView("search");
      },
    },
    {
      id: "find-in-file",
      label: "Find in this file",
      hint: "Monaco find, with match count and next/previous",
      keys: ["Ctrl", "F"],
      icon: <Search size={15} />,
      disabled: !active || active.kind === "image",
      run: () => openFindInFile(false),
    },
    {
      id: "replace-in-file",
      label: "Replace in this file",
      hint: "Replace one or all, case, whole word, regex",
      keys: ["Ctrl", "H"],
      icon: <Search size={15} />,
      disabled: !active || active.kind === "image",
      run: () => openFindInFile(true),
    },
    {
      id: "format-document",
      label: "Format document",
      hint: active?.language === "rust"
        ? "Through your system rustfmt; the buffer only, no save"
        : "The language formatter in Monaco; the buffer only, no save",
      keys: ["Alt", "\u21e7", "F"],
      icon: <AlignLeft size={15} />,
      disabled: !active || active.kind === "image",
      run: () => active && void formatDocument(active),
    },
    {
      id: "format-selection",
      label: "Format selection",
      hint: active?.language === "rust"
        ? "rustfmt formats the whole file, not a selection"
        : "Format just the selected code",
      icon: <AlignLeft size={15} />,
      disabled: !active || active.kind === "image",
      run: () => active && void formatDocument(active, true),
    },
    {
      id: "go-to-line",
      label: "Go to line",
      hint: "Jump to a line number in this file",
      keys: ["Ctrl", "G"],
      icon: <ListOrdered size={15} />,
      disabled: !active || active.kind === "image",
      run: () => goToLine(),
    },
    {
      id: "replace-in-project",
      label: "Find and replace in the whole project",
      hint: "Every match, grouped by file, confirmed before writing",
      keys: ["Ctrl", "\u21e7", "F"],
      icon: <Search size={15} />,
      disabled: !workspace,
      run: () => {
        setShowProject(true);
        setSideView("search");
      },
    },
    {
      id: "git",
      label: "Git - stage, commit, push",
      hint: git?.isRepository ? `${git.branch ?? "detached"} · ${git.entries.length} changed` : "Through your own git",
      icon: <GitBranch size={15} />,
      disabled: !workspace,
      run: () => {
        setShowProject(true);
        setSideView("git");
        if (workspace) void refreshGit(workspace.path);
      },
    },
    {
      id: "terminal",
      label: showTerminal ? "Hide the terminal" : "Terminal",
      hint: "A real shell; sessions keep running while it's hidden",
      keys: ["Ctrl", "`"],
      icon: <SquareTerminal size={15} />,
      run: () => toggleTerminal(),
    },
    {
      id: "new-terminal",
      label: "New terminal",
      hint: "Another shell, alongside the ones already running",
      keys: ["Ctrl", "\u21e7", "`"],
      icon: <SquareTerminal size={15} />,
      run: () => newTerminal(),
    },
    {
      id: "move-terminal",
      label:
        terminalPlacement === "editor"
          ? "Move terminal to the bottom panel"
          : "Move terminal to the editor area",
      hint: "Sessions and scrollback keep running through the move",
      icon: <SquareTerminal size={15} />,
      run: () => toggleTerminalPlacement(),
    },
    {
      id: "panel",
      label: panelOpen ? "Hide the bottom panel" : "Show the bottom panel",
      hint: "Problems, output and terminal, one sheet",
      keys: ["Ctrl", "J"],
      icon: <ScrollText size={15} />,
      run: () => togglePanel(),
    },
    {
      id: "run",
      label: active && active.source === "disk" ? `Run ${active.name}` : "Run this file",
      hint: "Saves first, then runs it in the terminal - or previews HTML",
      keys: ["F5"],
      icon: <Play size={15} />,
      disabled: !active || active.source !== "disk",
      run: () => void runActive(),
    },
    {
      id: "browser",
      label: showBrowser ? "Hide the browser" : "Browser",
      hint: "Your dev server, in the studio",
      icon: <Globe size={15} />,
      run: () => {
        if (showBrowser) setShowBrowser(false);
        else {
          setBrowserMounted(true);
          setShowBrowser(true);
        }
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
      label: showingExtension
        ? "Close extension page"
        : active
          ? `Close ${active.name}`
          : "Close document",
      keys: ["Ctrl", "W"],
      icon: <X size={15} />,
      disabled: !active && !showingExtension,
      run: () => {
        if (activeExtensionKey) closeExtensionTab(activeExtensionKey);
        else if (active) closeDocument(active);
      },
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
      icon: <ScrollText size={15} />,
      run: () => toggleOutput(),
    },
    {
      id: "problems",
      label: showProblems ? "Hide problems" : "Show problems",
      hint:
        problemCounts.errors + problemCounts.warnings > 0
          ? `${problemCounts.errors} error${problemCounts.errors === 1 ? "" : "s"}, ${problemCounts.warnings} warning${problemCounts.warnings === 1 ? "" : "s"}`
          : "Open files live, plus the last project check",
      keys: ["Ctrl", "\u21e7", "M"],
      icon: <CircleAlert size={15} />,
      run: () => toggleProblems(),
    },
    {
      id: "check-project",
      label: "Check project",
      hint: checkRunning
        ? "A check is already running"
        : "Whole-project tsc and cargo check into Problems",
      icon: <CircleAlert size={15} />,
      disabled: !workspace || checkRunning,
      run: () => void runCheckProject(),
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
      keys: ["Alt", "Z"],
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
      id: "extensions",
      label: "Extensions",
      hint: "Installed and available, official publishing",
      icon: <Blocks size={15} />,
      run: () => showSide("extensions"),
    },
    {
      id: "upcoming",
      label: "Upcoming",
      hint: "What is coming, honestly labelled not built yet",
      icon: <Sparkles size={15} />,
      run: () => showSide("upcoming"),
    },
    ...CODE_FONTS.map((font) => ({
      id: `change-font-${font.id}`,
      label: `Change font: ${font.label}`,
      hint: bundledFontsAvailable(settings)
        ? settings.codeFont === font.id
          ? "In use"
          : font.note
        : "Fonts extension is disabled or uninstalled",
      icon: <Type size={15} />,
      disabled: !bundledFontsAvailable(settings),
      run: () => setSettings({ ...settings, codeFont: font.id }),
    })),
    {
      id: "change-theme-evening",
      label: "Change theme: Evening (built in)",
      hint: "Dark, no extension needed",
      icon: <Moon size={15} />,
      run: () => setSettings({ ...settings, theme: "dark", extensionTheme: null, accent: "custom", customAccent: "#c8c8c8", customBackground: "#101010", customText: "#f4f4f4", customSurface: "#292929" }),
    },
    {
      id: "change-theme-morning",
      label: "Change theme: Morning (built in)",
      hint: "Light, no extension needed",
      icon: <Sun size={15} />,
      run: () => setSettings({ ...settings, theme: "light", extensionTheme: null, accent: "custom", customAccent: "#c8c8c8", customBackground: "#101010", customText: "#f4f4f4", customSurface: "#292929" }),
    },
    ...extensions
      .filter((ext) => ext.id && !ext.error && extensionActive(ext.id, settings.disabledExtensions, settings.uninstalledExtensions))
      .flatMap((ext) =>
        ext.themes.map((theme) => ({
          id: `change-theme-${theme.id}`,
          label: `Change theme: ${theme.label}`,
          hint: settings.extensionTheme?.id === theme.id ? "In use" : `From ${ext.name}`,
          icon: <PaletteIcon size={15} />,
          run: () =>
            setSettings({
              ...settings,
              accent: "custom" as const,
              customAccent: theme.colors.accent,
              customBackground: theme.colors.background,
              customText: theme.colors.text,
              customSurface: theme.colors.surface,
              extensionTheme: { id: theme.id, label: theme.label, ...theme.colors },
            }),
        })),
      ),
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
    if (view === "extensions") void refreshExtensions();
  };

  const isLicense = Boolean(active && isLicenseFile(active.name));
  const licenseMode: MarkdownMode = active
    ? (licenseModes[active.path] ?? "preview")
    : "preview";
  const showingLicense = isLicense && licenseMode !== "source" && !diffView;
  const isMarkdown = Boolean(
    active && !isLicense && ["md", "markdown", "mdx"].includes(extensionOf(active.name)),
  );
  const isHtml = Boolean(
    active?.source === "disk" && ["html", "htm"].includes(extensionOf(active.name)),
  );
  const markdownMode: MarkdownMode = active
    ? (markdownModes[active.path] ?? "source")
    : "source";
  const showingMarkdown = isMarkdown && markdownMode !== "source" && !diffView;
  const isSvg = Boolean(active && extensionOf(active.name) === "svg");
  const svgMode: MarkdownMode = active ? (svgModes[active.path] ?? "split") : "split";
  const showingSvg = isSvg && svgMode !== "source" && !diffView;

  // Relative images in a README come from the local preview server, so
  // opening a preview is what starts it - not startup, not a guess.
  useEffect(() => {
    if (showingMarkdown && active?.source === "disk") void ensurePreviewServer();
  }, [showingMarkdown, active?.source, active?.path, ensurePreviewServer]);

  const flushBackups = useCallback(async () => {
    for (const timer of backupTimers.current.values()) window.clearTimeout(timer);
    backupTimers.current.clear();
    for (const doc of documentsRef.current) {
      if (!doc.dirty) continue;
      const root = workspaceRef.current?.path;
      if (!root) continue;
      try { await backupWrite(root, doc.path, documentContent(doc.path), doc.modifiedMs, doc.size); }
      catch (cause) { log("warn", `Recovery copy failed for ${doc.name}: ${describeError(cause)}`); }
    }
  }, [log]);

  const onEdit = useCallback((path: string, content: string) => {
    // The text goes to the store. React only hears about the rare moment
    // the dirty flag flips, so typing never re-renders the studio.
    const changed = editDocument(path, content);
    if (!autoFailures.current.get(path)?.startsWith("This file is read-only")) autoFailures.current.delete(path);
    if (changed) {
      setDocuments((current) =>
        current.map((doc) =>
          doc.path === path
            ? { ...doc, dirty: isDocumentDirty(path) }
            : doc,
        ),
      );
    }
    const doc = documentsRef.current.find((item) => item.path === path);
    if (!doc || !isDocumentDirty(path)) return;
    const backupTimer = backupTimers.current.get(path);
    if (backupTimer !== undefined) window.clearTimeout(backupTimer);
    backupTimers.current.set(path, window.setTimeout(() => {
      const root = workspaceRef.current?.path;
      if (!root || !isDocumentDirty(path)) return;
      void backupWrite(root, path, documentContent(path), doc.modifiedMs, doc.size).catch((cause: unknown) => log("warn", `Recovery copy failed for ${doc.name}: ${describeError(cause)}`));
    }, 1000));
    if (settingsRef.current.autoSave === "afterDelay") {
      const autoTimer = autoTimers.current.get(path);
      if (autoTimer !== undefined) window.clearTimeout(autoTimer);
      autoTimers.current.set(path, window.setTimeout(() => {
        const current = documentsRef.current.find((item) => item.path === path);
        if (current?.dirty && !current.saveState && !confirm) void saveDocument(current, "auto");
      }, settingsRef.current.autoSaveDelayMs));
    }
  }, [confirm, log, saveDocument]);

  const restoreBackup = useCallback(async (entry: import("./lib/types").BackupEntry) => {
    if (!recovery) return;
    try {
      const content = await backupRead(recovery.root, entry.path);
      let path = entry.path;
      let diskContent = "";
      let modifiedMs: number | null = null;
      let size = 0;
      let lineEnding: "lf" | "crlf" = "lf";
      let missing = false;
      try {
        const disk = await readFile(recovery.root, path);
        diskContent = disk.content; modifiedMs = disk.modifiedMs; size = disk.size;
        lineEnding = disk.lineEnding;
      } catch {
        missing = true;
        const recoveredName = `${baseName(entry.path)}.recovered`;
        const created = await createEntry(recovery.root, recoveredName, "file");
        path = created.path;
        const fresh = await readFile(recovery.root, path);
        modifiedMs = fresh.modifiedMs; size = fresh.size;
      }
      setDocumentText(path, diskContent);
      editDocument(path, content);
      const doc: OpenDocument = { path, name: baseName(path), source: "disk", dirty: true, language: languageFor(baseName(path)), size, modifiedMs, lineEnding, ...(missing ? { recoveryPath: entry.path } : (modifiedMs !== entry.modifiedMs || size !== entry.size ? { saveState: "conflict" as const } : {})) };
      setDocuments((current) => [...current.filter((item) => item.path !== path), doc]);
      setActivePath(path);
      setRecovery((current) => current && current.entries.length > 1 ? { ...current, entries: current.entries.filter((item) => item.path !== entry.path) } : null);
      if (missing) notify("info", `${baseName(entry.path)} was restored as ${baseName(path)} because the original file is gone.`);
      else if (doc.saveState) notify("info", `${doc.name} changed on disk after its recovery copy was made; compare before saving.`);
    } catch (cause) { fail(cause, `Could not restore ${baseName(entry.path)}`); }
  }, [recovery, fail, notify]);

  const discardRecovery = useCallback(async () => {
    if (!recovery) return;
    try { await backupClear(recovery.root); setRecovery(null); }
    catch (cause) { fail(cause, "Could not discard recovery copies"); }
  }, [recovery, fail]);

  useEffect(() => {
    if (settings.autoSave === "off") {
      for (const timer of autoTimers.current.values()) window.clearTimeout(timer);
      autoTimers.current.clear();
      return;
    }
    if (confirm || diffView) return;
    if (settings.autoSave === "afterDelay") {
      for (const doc of documentsRef.current.filter((item) => item.dirty)) {
        if (doc.saveState) continue;
        const timer = autoTimers.current.get(doc.path);
        if (timer !== undefined) window.clearTimeout(timer);
        autoTimers.current.set(doc.path, window.setTimeout(() => { if (!confirm && !diffView) void saveDocument(doc, "auto"); }, settings.autoSaveDelayMs));
      }
    } else if (settings.autoSave === "onWindowChange" || settings.autoSave === "onFocusChange") {
      for (const doc of documentsRef.current.filter((item) => item.dirty)) if (!doc.saveState) void saveDocument(doc, "auto");
    }
  }, [settings.autoSave, settings.autoSaveDelayMs, saveDocument, confirm, diffView]);

  const previousActive = useRef(activePath);
  useEffect(() => {
    if (settings.autoSave === "onFocusChange" && previousActive.current && previousActive.current !== activePath) {
      const doc = documentsRef.current.find((item) => item.path === previousActive.current);
      if (doc?.dirty && !doc.saveState && !confirm) void saveDocument(doc, "auto");
    }
    previousActive.current = activePath;
  }, [activePath, settings.autoSave, confirm, saveDocument]);

  useEffect(() => {
    if (settings.autoSave !== "onWindowChange") return;
    const onBlur = () => {
      for (const doc of documentsRef.current) if (doc.dirty && !doc.saveState && !confirm) void saveDocument(doc, "auto");
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [settings.autoSave, confirm, saveDocument]);

  useEffect(() => () => {
    for (const timer of backupTimers.current.values()) window.clearTimeout(timer);
    for (const timer of autoTimers.current.values()) window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isDesktop) return;
    let unlisten: (() => void) | undefined;
    // Registering this listener routes every OS close through here:
    // Tauri prevents the native close and expects us to destroy the
    // window ourselves, which needs core:window:allow-destroy in the
    // capability file. Without that permission the destroy call is
    // denied over IPC and the window silently stays open, which is
    // exactly what shipped in 0.3.0.
    const closeNow = async () => {
      await Promise.race([flushBackups(), new Promise<void>((resolve) => window.setTimeout(resolve, 2500))]);
      closingRef.current = true;
      try {
        await getCurrentWindow().destroy();
      } catch (cause) {
        // Never stay stuck: a failed destroy must leave the next close
        // request free to try again, and say what happened.
        closingRef.current = false;
        fail(cause, "Velora could not close its window");
      }
    };
    void getCurrentWindow().onCloseRequested(async (event) => {
      if (closingRef.current) return;
      event.preventDefault();
      if (settingsRef.current.hotExit === "ask" && documentsRef.current.some((doc) => doc.dirty)) {
        setConfirm({
          title: "Keep unsaved work?",
          body: "Velora can close after saving recovery copies, or stay open so you can save or discard your changes first.",
          primaryLabel: "Close with recovery copies",
          secondaryLabel: "Stay in Velora",
          onPrimary: async () => {
            setConfirm(null);
            await closeNow();
          },
          onSecondary: () => setConfirm(null),
        });
        return;
      }
      await closeNow();
    }).then((dispose) => { unlisten = dispose; });
    return () => unlisten?.();
  }, []);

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
              {active?.dirty && (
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
              title={workspace ? "New file" : "Open a project first"}
              disabled={!workspace}
              onClick={() => requestCreate("file")}
            >
              <FilePlus2 size={16} />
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
          {showProject && (workspace || sideView === "extensions" || sideView === "upcoming") && (
            <div
              ref={sidebarRef}
              className="relative flex-none"
              style={{ width: settings.sidebarWidth, maxWidth: "45vw" }}
            >
            <aside className="glass-card anim-rise flex h-full flex-col overflow-hidden">
              <div className="flex-none px-4.5 pt-4.5 pb-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-display truncate text-[19px] font-[560] text-ink">
                    {sideView === "extensions"
                      ? "Extensions"
                      : sideView === "upcoming"
                        ? "Upcoming"
                        : sideView === "search"
                          ? "Search"
                          : sideView === "git"
                            ? "Git"
                            : (workspace?.name ?? "Project")}
                  </h2>
                  {(sideView === "extensions" || sideView === "upcoming") && (
                    <button type="button" className="icon-btn !h-7 !w-7 flex-none" title="Hide the sidebar (Ctrl+B)" aria-label="Hide the sidebar" onClick={() => setShowProject(false)}>
                      <PanelLeftClose size={14} />
                    </button>
                  )}
                  {sideView === "project" && workspace && (
                    <div className="flex flex-none gap-0.5">
                      <button type="button" className="icon-btn !h-7 !w-7" title="Hide the sidebar (Ctrl+B)" aria-label="Hide the sidebar" onClick={() => setShowProject(false)}>
                        <PanelLeftClose size={14} />
                      </button>
                      <button type="button" className="icon-btn !h-7 !w-7" title="New file" onClick={() => requestCreate("file")}>
                        <FilePlus2 size={14} />
                      </button>
                      <button type="button" className="icon-btn !h-7 !w-7" title="New folder" onClick={() => requestCreate("directory")}>
                        <FolderPlus size={14} />
                      </button>
                      <button type="button" className="icon-btn !h-7 !w-7" title="Rescan the project" onClick={() => void refreshProject()}>
                        <RefreshCw size={13.5} />
                      </button>
                    </div>
                  )}
                </div>
                {workspace && sideView !== "extensions" && sideView !== "upcoming" && (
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
                )}
              </div>

              <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                {/* Project views stay mounted, so a search survives a
                    glance at the tree and the tree keeps its folders. */}
                {workspace && (<>
                <div className={sideView === "project" ? "h-full" : "hidden"}>
                  <FileTree
                    nodes={workspace.tree}
                    activePath={activePath}
                    openPaths={openPaths}
                    dirtyPaths={dirtyPaths}
                    onOpen={(path) => void openFile(path)}
                    projectPath={workspace.path}
                    createRequest={createRequest}
                    onCreateRequestHandled={(requestNonce) =>
                      setCreateRequest((current) =>
                        current?.nonce === requestNonce ? null : current,
                      )
                    }
                    onCreate={createInTree}
                    onRename={renameInTree}
                    onDelete={deleteInTree}
                    onNotify={(message) => notify("success", message)}
                    iconsEnabled={iconsEnabled}
                  />
                </div>
                {visitedSideViews.includes("search") && (
                <div className={sideView === "search" ? "h-full" : "hidden"}>
                  <Suspense fallback={null}>
                  <SearchPanel
                    root={workspace.path}
                    active={sideView === "search"}
                    dirtyPaths={dirtyDocuments
                      .filter((doc) => doc.source === "disk")
                      .map((doc) => doc.path)}
                    onOpenAt={(path, line, column) => void openFile(path, line, column)}
                    onReplaced={(result) => void onReplaced(result)}
                    onLog={log}
                  />
                  </Suspense>
                </div>
                )}
                {visitedSideViews.includes("git") && (
                <div className={sideView === "git" ? "h-full" : "hidden"}>
                  <Suspense fallback={null}>
                  <GitPanel
                    root={workspace.path}
                    status={git}
                    loading={gitLoading}
                    onRefresh={() => void refreshGit(workspace.path)}
                    onAfterAction={async (treeToo) => {
                      if (treeToo) await refreshProject(true);
                      else await refreshGit(workspace.path, true);
                    }}
                    onDiff={(path, staged, deleted) =>
                      void openDiff(path, staged, deleted)
                    }
                    onOpenRelative={(relative) => {
                      // Git paths are repo-relative, and the project may
                      // be a folder inside the repo, so match against the
                      // scanned tree rather than gluing paths together.
                      const exact = joinPath(workspace.path, relative);
                      const found =
                        allFiles.find((file) => file.path === exact) ??
                        allFiles.find((file) =>
                          file.path
                            .replace(/\\/g, "/")
                            .toLowerCase()
                            .endsWith(`/${relative.toLowerCase()}`),
                        );
                      if (found) void openFile(found.path, undefined, 1, true);
                      else
                        notify(
                          "info",
                          `${relative} is in the repository but outside the folder Velora scanned, so the diff is the view it can offer.`,
                        );
                    }}
                    onLog={log}
                    onConfirm={(request) =>
                      setConfirm({
                        ...request,
                        onPrimary: async () => {
                          setConfirm(null);
                          await request.onPrimary();
                        },
                      })
                    }
                  />
                  </Suspense>
                </div>
                )}
                </>)}
                {sideView === "extensions" && (
                  <Suspense fallback={null}>
                  <ExtensionsPanel
                    extensions={extensions}
                    loading={extensionsLoading}
                    error={extensionsError}
                    desktop={isDesktop}
                    settings={settings}
                    openKey={activeExtensionKey}
                    onOpenExtension={openExtension}
                    onRefresh={() => void refreshExtensions()}
                    onOpenFolder={() => {
                      void openExtensionsFolder()
                        .then((path) => log("info", `Extensions folder: ${path}`))
                        .catch((cause: unknown) => setExtensionsError(describeError(cause)));
                    }}
                    onPublishRequest={() => {
                      void openExternalUrl("https://github.com/adil12hassan/velora-ide/issues/new").catch((cause: unknown) =>
                        setExtensionsError(describeError(cause)),
                      );
                    }}
                  />
                  </Suspense>
                )}
                {sideView === "upcoming" && (
                  <Suspense fallback={null}>
                    <UpcomingPanel />
                  </Suspense>
                )}
              </div>

              {workspace && git?.isRepository && sideView !== "extensions" && sideView !== "upcoming" && (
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
                    {git.ahead > 0 ? ` · ↑${git.ahead}` : ""}
                    {git.behind > 0 ? ` · ↓${git.behind}` : ""}
                  </span>
                </button>
              )}
            </aside>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize the sidebar. Drag to resize, double-click to reset."
              title="Drag to resize the sidebar - double-click to reset"
              className="group absolute top-0 left-full z-30 flex h-full w-3 cursor-col-resize touch-none items-center justify-center"
              onDoubleClick={() => setSettings((prev) => ({ ...prev, sidebarWidth: 288 }))}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.preventDefault();
                const startX = event.clientX;
                // UI zoom scales getBoundingClientRect and clientX, but
                // style.width is written in unzoomed CSS pixels. Mixing
                // the two made the sidebar jump backward or forward on
                // the first move whenever zoom was not 100%, so convert
                // both back to CSS pixels before doing the drag maths.
                const zoom = settingsRef.current.uiZoom / 100;
                const startWidth =
                  (sidebarRef.current?.getBoundingClientRect().width ??
                    settingsRef.current.sidebarWidth * zoom) / zoom;
                let width = Math.round(startWidth);
                let moved = false;
                let frame = 0;
                document.body.style.cursor = "col-resize";
                document.body.style.userSelect = "none";
                const move = (moveEvent: PointerEvent) => {
                  moved = true;
                  const max = Math.min(520, Math.floor(window.innerWidth * 0.45));
                  width = Math.round(Math.min(max, Math.max(220, startWidth + (moveEvent.clientX - startX) / zoom)));
                  if (frame) return;
                  frame = requestAnimationFrame(() => {
                    frame = 0;
                    if (sidebarRef.current) sidebarRef.current.style.width = `${width}px`;
                  });
                };
                const finish = (commit: boolean) => {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", up);
                  window.removeEventListener("pointercancel", cancel);
                  if (frame) cancelAnimationFrame(frame);
                  document.body.style.cursor = "";
                  document.body.style.userSelect = "";
                  if (commit && moved) {
                    if (sidebarRef.current) sidebarRef.current.style.width = `${width}px`;
                    setSettings((prev) => (prev.sidebarWidth === width ? prev : { ...prev, sidebarWidth: width }));
                  } else if (sidebarRef.current) {
                    sidebarRef.current.style.width = `${settingsRef.current.sidebarWidth}px`;
                  }
                };
                const up = () => finish(true);
                const cancel = () => finish(false);
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", up);
                window.addEventListener("pointercancel", cancel);
              }}
            >
              <span
                className="h-14 w-[4px] rounded-full opacity-45 shadow-sm transition-all duration-150 group-hover:h-20 group-hover:opacity-100"
                style={{ background: "var(--accent)" }}
                aria-hidden
              />
            </div>
            </div>
          )}

          {/* The sheet */}
          <section
            className="editor-sheet anim-rise flex min-w-0 flex-1 flex-col overflow-hidden"
            style={{
              animationDelay: "40ms",
              display: showBrowser && browserMaximized ? "none" : undefined,
            }}
          >
            {(documents.length > 0 || extensionTabs.length > 0 || terminalPlacement === "editor") && (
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
                          if (event.button === 1) closeDocument(doc);
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setDiffView(null);
                            setTerminalEditorOpen(false);
                            setActiveExtensionKey(null);
                            setActivePath(doc.path);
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
                          if (event.button === 1) closeExtensionTab(tab.key);
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setDiffView(null);
                            setTerminalEditorOpen(false);
                            setActiveExtensionKey(tab.key);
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
                          onClick={() => closeExtensionTab(tab.key)}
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
                  {terminalPlacement === "editor" && (
                    <div
                      className="group flex flex-none items-center gap-2 rounded-full py-1.5 pr-1.5 pl-3.5 transition-all duration-200"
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
                          setDiffView(null);
                          setActiveExtensionKey(null);
                          setTerminalMounted(true);
                          setTerminalEditorOpen(true);
                        }}
                        className="flex items-center gap-2"
                        title="Terminal in the editor area - sessions keep running"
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
                        aria-label="Move terminal back to the bottom panel"
                        title="Move back to the bottom panel - sessions keep running"
                        onClick={() => moveTerminalToPanel()}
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
                  title={workspace ? "Open a file (Ctrl+P)" : "Run a command (Ctrl+K)"}
                  onClick={() => setPalette(workspace ? "files" : "commands")}
                >
                  <Plus size={15} />
                </button>
              </div>
            )}

            {active && !showingExtension && !terminalEditorOpen && (
              <div className="flex flex-none items-center gap-1.5 px-6 pt-2 pb-1 text-[11.5px] text-ink3">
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
                <span className="ml-auto flex flex-none items-center gap-2.5">
                  {active.kind === "image" ? (
                    <span>Image · read-only</span>
                  ) : active.dirty ? (
                    <span style={{ color: "var(--amber)" }}>Unsaved changes</span>
                  ) : (
                    <span>Saved</span>
                  )}
                  {isMarkdown && !diffView && (
                    <span className="segmented !p-[2px]" role="group" aria-label="Markdown view">
                      {(
                        [
                          ["source", "Source", <CodeXml key="i" size={13} />],
                          ["split", "Split", <Columns2 key="i" size={13} />],
                          ["preview", "Preview", <Eye key="i" size={13} />],
                        ] as [MarkdownMode, string, React.ReactNode][]
                      ).map(([mode, label, icon]) => (
                        <button
                          key={mode}
                          type="button"
                          data-on={markdownMode === mode}
                          title={`${label}${mode === "preview" ? " - unsaved edits included" : ""}`}
                          className="!flex items-center gap-1.5 !px-3 !py-1 !text-[11.5px]"
                          onClick={() =>
                            setMarkdownModes((current) => ({
                              ...current,
                              [active.path]: mode,
                            }))
                          }
                        >
                          {icon}
                          {label}
                        </button>
                      ))}
                    </span>
                  )}
                  {isSvg && !diffView && (
                    <span className="segmented !p-[2px]" role="group" aria-label="SVG view">
                      {(
                        [
                          ["source", "Source", <CodeXml key="i" size={13} />],
                          ["split", "Split", <Columns2 key="i" size={13} />],
                          ["preview", "Preview", <Eye key="i" size={13} />],
                        ] as [MarkdownMode, string, React.ReactNode][]
                      ).map(([mode, label, icon]) => (
                        <button key={mode} type="button" data-on={svgMode === mode}
                          title={`${label} — the preview updates live as the SVG changes`}
                          className="!flex items-center gap-1.5 !px-3 !py-1 !text-[11.5px]"
                          onClick={() => setSvgModes((current) => ({ ...current, [active.path]: mode }))}>
                          {icon}{label}
                        </button>
                      ))}
                    </span>
                  )}
                  {isLicense && !diffView && (
                    <span className="segmented !p-[2px]" role="group" aria-label="Licence view">
                      {(
                        [
                          ["source", "Source", <CodeXml key="i" size={13} />],
                          ["split", "Split", <Columns2 key="i" size={13} />],
                          ["preview", "Preview", <Eye key="i" size={13} />],
                        ] as [MarkdownMode, string, React.ReactNode][]
                      ).map(([mode, label, icon]) => (
                        <button key={mode} type="button" data-on={licenseMode === mode}
                          title={`${label} - the licence preview updates as you edit`}
                          className="!flex items-center gap-1.5 !px-3 !py-1 !text-[11.5px]"
                          onClick={() => setLicenseModes((current) => ({ ...current, [active.path]: mode }))}>
                          {icon}{label}
                        </button>
                      ))}
                    </span>
                  )}
                  {isHtml && !diffView && (
                    <>
                      <button
                        type="button"
                        className="flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-[620] text-ink transition-transform duration-150 hover:-translate-y-px"
                        style={{
                          background: "var(--accent-soft)",
                          boxShadow: "inset 0 0 0 1px var(--line-strong), var(--shadow-lift)",
                        }}
                        title="Preview in Velora (F5) - relative CSS and images just work, saving reloads"
                        onClick={() => void previewHtml(active)}
                      >
                        <Eye size={13.5} className="text-accent" />
                        Preview
                      </button>
                      <button
                        type="button"
                        className="icon-btn border border-line bg-glass-soft !h-7.5 !w-7.5"
                        title="Open in your real browser instead"
                        onClick={() =>
                          workspace &&
                          void openInBrowser(workspace.path, active.path).catch(
                            (cause: unknown) => fail(cause, "Could not open the browser"),
                          )
                        }
                      >
                        <ExternalLink size={13} />
                      </button>
                    </>
                  )}
                  {active.source === "disk" && active.kind !== "image" && !isMarkdown && !isHtml && !isSvg && !isLicense && !diffView && (
                    <button
                      type="button"
                      className="flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-[620] text-ink transition-transform duration-150 hover:-translate-y-px"
                      style={{
                        background: "var(--accent-soft)",
                        boxShadow: "inset 0 0 0 1px var(--line-strong), var(--shadow-lift)",
                      }}
                      title={`Run ${active.name} (F5) - Velora saves first`}
                      disabled={runBusy}
                      onClick={() => void runActive()}
                    >
                      {runBusy ? (
                        <LoaderCircle size={13.5} className="animate-spin text-accent" />
                      ) : (
                        <Play size={12.5} className="text-accent" fill="currentColor" />
                      )}
                      Run
                    </button>
                  )}
                </span>
              </div>
            )}

            <div className="flex min-h-0 flex-1 flex-col">
              {diffView && (
                <div className="anim-settle mx-4 mt-2 flex flex-none items-center gap-3 rounded-2xl border border-line bg-glass-soft px-3 py-2">
                  <button
                    type="button"
                    className="btn-quiet flex-none !px-3.5 !py-1.5 !text-[12px]"
                    onClick={() => setDiffView(null)}
                  >
                    <ArrowLeft size={13.5} /> Back to code
                  </button>
                  <span
                    aria-hidden
                    className="h-2 w-2 flex-none rounded-full"
                    style={{ background: dotColour(baseName(diffView.path)) }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-[620] text-ink">
                      {baseName(diffView.path)}
                    </span>
                    <span className="block truncate text-[10.5px] text-ink3">
                      {diffView.path} · {diffView.staged ? "last commit → staged" : "staged or last commit → your working tree"}
                    </span>
                  </span>
                  <span
                    className="flex-none rounded-full px-2.5 py-1 text-[10.5px] font-bold"
                    style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                  >
                    {diffView.staged ? "Staged diff" : "Changes diff"}
                  </span>
                  <span className="hidden flex-none text-[10.5px] text-ink3 lg:inline">
                    read-only, both sides
                  </span>
                  {diffView.conflict && (
                    <>
                      <button type="button" className="btn-primary !px-3.5 !py-1.5 !text-[12px]" onClick={() => void overwriteConflict()}>Accept mine</button>
                      <button type="button" className="btn-quiet !px-3.5 !py-1.5 !text-[12px]" onClick={() => void revertConflict()}>Revert to disk</button>
                    </>
                  )}
                </div>
              )}

              <div className="flex min-h-0 flex-1">
                {active && active.loaded === false && !diffView && !showingExtension && !terminalEditorOpen && (
                  <div className="flex min-w-0 flex-1 items-center justify-center px-8">
                    {active.loadError ? (
                      <div className="glass-card w-full max-w-lg rounded-[28px] p-8 text-center">
                        <p className="eyebrow">{active.name}</p>
                        <h2 className="font-display mt-3 text-3xl text-ink">This tab could not be opened.</h2>
                        <p className="mt-3 text-sm leading-relaxed text-ink3">{active.loadError}</p>
                        <button
                          type="button"
                          className="btn-primary mt-6"
                          onClick={() => void loadRestoredDocument(active)}
                        >
                          <RefreshCw size={14} /> Try again
                        </button>
                      </div>
                    ) : (
                      <SheetLoading label={`Opening ${active.name}…`} />
                    )}
                  </div>
                )}

                {active && active.loaded !== false && (
                  <div
                    className="min-w-0 flex-1"
                    style={{
                      display:
                        showingExtension || terminalEditorOpen || diffView || active.kind === "image" || (showingMarkdown && markdownMode === "preview") || (showingSvg && svgMode === "preview") || (showingLicense && licenseMode === "preview")
                          ? "none"
                          : undefined,
                    }}
                  >
                    <Suspense fallback={<SheetLoading label="Preparing the sheet…" />}>
                      <EditorPane
                        document={active}
                        openPaths={documents.map((doc) => doc.path)}
                        openDocuments={documents}
                        onProblems={onProblems}
                        settings={settings}
                        indent={activeIndent}
                        focusNonce={focusNonce}
                        initialViewStates={viewStatesRef.current}
                        onViewState={rememberViewState}
                        onEdit={onEdit}
                        onBlur={(path) => {
                          const doc = documentsRef.current.find((item) => item.path === path);
                          if (settingsRef.current.autoSave === "onFocusChange" && doc?.dirty && !doc.saveState && !confirm && !diffView) void saveDocument(doc, "auto");
                        }}
                        onEditor={(editor) => {
                          editorRef.current = editor;
                          setEditorRevision((value) => value + 1);
                        }}
                      />
                    </Suspense>
                  </div>
                )}

                {active?.kind === "image" && active.loaded !== false && !diffView && !showingExtension && !terminalEditorOpen && (
                  <div className="min-w-0 flex-1">
                    <Suspense fallback={null}>
                    <ImagePane
                      document={active}
                      onDimensions={(path, width, height) =>
                        setDocuments((items) => items.map((item) =>
                          item.path === path && (item.imageWidth !== width || item.imageHeight !== height)
                            ? { ...item, imageWidth: width, imageHeight: height } : item))
                      }
                    />
                    </Suspense>
                  </div>
                )}

                {showingSvg && active && active.loaded !== false && !showingExtension && !terminalEditorOpen && (
                  <div className={`min-w-0 flex-1 ${svgMode === "split" ? "border-l border-line" : ""}`}>
                    <Suspense fallback={null}><SvgPreview path={active.path} name={active.name} /></Suspense>
                  </div>
                )}

                {showingLicense && active && active.loaded !== false && !showingExtension && !terminalEditorOpen && (
                  <div className={`min-w-0 flex-1 ${licenseMode === "split" ? "border-l border-line" : ""}`}>
                    <Suspense fallback={null}><LicensePreview path={active.path} name={active.name} /></Suspense>
                  </div>
                )}

                {showingMarkdown && active && active.loaded !== false && !showingExtension && !terminalEditorOpen && (
                  <div
                    className={`min-w-0 flex-1 ${markdownMode === "split" ? "border-l border-line" : ""}`}
                  >
                    <Suspense fallback={<SheetLoading label="Typesetting the preview…" />}>
                      <MarkdownPreview
                        path={active.path}
                        baseUrl={
                          previewServer && workspace && previewServer.root === workspace.path
                            ? previewServer.baseUrl
                            : null
                        }
                        folder={
                          workspace && active.source === "disk"
                            ? relativePath(workspace.path, active.path)
                              .split("/")
                              .slice(0, -1)
                              .join("/")
                            : ""
                        }
                        onOpenExternal={openExternal}
                        onOpenProjectFile={openProjectLink}
                        editor={editorRef.current}
                        settings={settings}
                        onOpenLine={(line) => {
                          if (active) {
                            setMarkdownModes((current) => ({ ...current, [active.path]: "source" }));
                            setJumpRequest({ path: active.path, line, column: 1 });
                          }
                        }}
                      />
                    </Suspense>
                  </div>
                )}

                {diffView && !showingExtension && !terminalEditorOpen && (
                  <div className="min-w-0 flex-1 pt-2">
                    <Suspense fallback={<SheetLoading label="Laying out the diff…" />}>
                      <DiffPane
                        diff={diffView.diff}
                        language={languageFor(baseName(diffView.path))}
                        settings={settings}
                      />
                    </Suspense>
                  </div>
                )}

                {showingExtension && activeExtensionKey && (
                  <div className="min-w-0 flex-1">
                    <Suspense fallback={<SheetLoading label="Opening the extension…" />}>
                    <ExtensionDetail
                      extension={activeExtension}
                      extensions={extensions}
                      settings={settings}
                      onChange={setSettings}
                      onUninstallUser={async (ext) => {
                        try {
                          await uninstallExtension(ext.folder);
                          log("success", `Uninstalled ${ext.name}; its folder went to the Recycle Bin.`);
                          await refreshExtensions();
                        } catch (cause) {
                          setExtensionsError(describeError(cause));
                          throw cause;
                        }
                      }}
                      onClose={() => closeExtensionTab(activeExtensionKey)}
                    />
                    </Suspense>
                  </div>
                )}

                {terminalPlacement === "editor" && (
                  <div
                    ref={setEditorTerminalSlot}
                    className="min-w-0 flex-1 flex-col pt-2"
                    style={{ display: terminalEditorOpen ? "flex" : "none" }}
                  />
                )}

                {!active && !diffView && !showingExtension && !terminalEditorOpen && (
                  <div className="min-w-0 flex-1">
                    {workspace ? (
                      <div className="flex h-full items-center justify-center px-8">
                        <div className="glass-card w-full max-w-lg rounded-[28px] p-8 text-center">
                          <p className="eyebrow">{workspace.name}</p>
                          <h2 className="font-display mt-3 text-3xl text-ink">Ready when you are.</h2>
                          <p className="mt-3 text-sm text-ink3">Open a file from the project, or start a new one.</p>
                          <div className="mt-6 flex justify-center gap-2">
                            <button type="button" className="btn-primary" onClick={() => requestCreate("file")}><FilePlus2 size={14} /> New file</button>
                            <button type="button" className="btn-quiet" onClick={() => setPalette("files")}><Search size={15} /> Open a file</button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <Welcome
                        desktop={isDesktop}
                        recents={recents}
                        onOpenFolder={() => void openFolder()}
                        onOpenRecent={openRecent}
                        onForgetRecent={(path) => setRecents((current) => forgetProject(current, path))}
                        onCommands={() => setPalette("commands")}
                        restoreNotice={restoreNotice}
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {browserMounted && (
            <div
              className={
                browserMaximized
                  ? "min-w-0 flex-1"
                  : "w-[44%] max-w-[860px] min-w-[370px] flex-none"
              }
              style={{ display: showBrowser ? undefined : "none" }}
            >
              <Suspense fallback={null}>
                <BrowserCard
                  visible={showBrowser}
                  maximized={browserMaximized}
                  request={browserRequest}
                  reloadNonce={0}
                  projectPath={workspace?.path ?? null}
                  onToggleMaximized={() => setBrowserMaximized((value) => !value)}
                  onClose={() => setShowBrowser(false)}
                  onLog={log}
                />
              </Suspense>
            </div>
          )}

          {settings.inspector && active && active.loaded !== false && !showBrowser && !diffView && !showingExtension && !terminalEditorOpen && (
            <aside className="glass-card anim-rise w-[266px] flex-none overflow-hidden" style={{ animationDelay: "80ms" }}>
              <Suspense fallback={null}>
              <Inspector
                document={active}
                root={workspace?.path ?? null}
                onJump={jumpInActive}
              />
              </Suspense>
            </aside>
          )}
        </main>

        {(panelOpen || terminalMounted) && (
          <BottomPanel
            open={panelOpen}
            tab={panelTab}
            onTab={openPanel}
            onClose={closePanel}
            outputCount={logs.length}
            onClearOutput={() => setLogs([])}
            problemCounts={problemCounts}
            problems={
              <ProblemsPane
                problems={allProblems}
                root={workspace?.path ?? null}
                onOpenProblem={openProblem}
                checkRunning={checkRunning}
                checkSummary={checkSummary}
                onCheckProject={() => void runCheckProject()}
                onCancelCheck={cancelCheck}
              />
            }
            terminal={
              terminalPlacement === "editor" ? (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
                  <p className="font-display text-[17px] text-ink2 italic">
                    The terminal is in the editor area.
                  </p>
                  <p className="max-w-[440px] text-[12px] leading-relaxed text-ink3">
                    Its sessions are still running there. Bring it back here
                    whenever you like - nothing restarts.
                  </p>
                  <button
                    type="button"
                    className="btn-quiet !px-4 !py-2 !text-[12.5px]"
                    onClick={() => moveTerminalToPanel()}
                  >
                    <SquareTerminal size={13.5} /> Move terminal here
                  </button>
                </div>
              ) : (
                <div ref={setPanelTerminalSlot} className="flex min-h-0 flex-1 flex-col" />
              )
            }
            output={<OutputPane logs={logs} />}
          />
        )}

        {terminalMounted &&
          createPortal(
            <Suspense fallback={null}>
              <TerminalCard
                visible={showTerminal}
                placement={terminalPlacement}
                onMove={toggleTerminalPlacement}
                settings={settings}
                root={workspace?.path ?? null}
                runRequest={runRequest}
                newTerminalNonce={newTerminalNonce}
                onHide={() =>
                  terminalPlacement === "editor"
                    ? setTerminalEditorOpen(false)
                    : closePanel()
                }
                onLog={log}
                onOpenBrowser={(url) => openBrowser({ url, kind: "page" })}
                onSessionExit={() => {
                  if (workspace) void refreshGit(workspace.path, true);
                }}
                onLastSessionClosed={handleLastTerminalClosed}
              />
            </Suspense>,
            terminalHost,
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
            <DockButton
              label="Terminal"
              on={showTerminal}
              onClick={() => toggleTerminal()}
            >
              <SquareTerminal size={17} />
            </DockButton>
            <DockButton
              label="Browser"
              on={showBrowser}
              onClick={() => {
                if (showBrowser) setShowBrowser(false);
                else {
                  setBrowserMounted(true);
                  setShowBrowser(true);
                }
              }}
            >
              <Globe size={17} />
            </DockButton>
            <DockButton label="Output" on={showOutput} onClick={() => toggleOutput()}>
              <ScrollText size={17} />
            </DockButton>
            <DockButton
              label="Context"
              on={settings.inspector && Boolean(active) && !showBrowser && !diffView}
              onClick={() => setSettings({ ...settings, inspector: !settings.inspector })}
            >
              <PanelRight size={17} />
            </DockButton>
            <span className="mx-1 h-6 w-px bg-line" aria-hidden />
            <DockButton label="Extensions" on={Boolean(showProject && sideView === "extensions")} onClick={() => showSide("extensions")}>
              <Blocks size={17} />
            </DockButton>
            <DockButton label="Preferences" on={showSettings} onClick={() => setShowSettings(true)}>
              <SlidersHorizontal size={17} />
            </DockButton>
            <DockButton label="Upcoming" on={Boolean(showProject && sideView === "upcoming")} onClick={() => showSide("upcoming")}>
              <Sparkles size={17} />
            </DockButton>
          </nav>

          <div className="glass-island flex max-w-full items-center gap-3 justify-self-end rounded-full px-4 py-2 text-[11.5px] text-ink2 tabular-nums">
            {active ? (
              <>
                <CursorCapsule />
                <span className="h-3.5 w-px bg-line" aria-hidden />
                <button
                  type="button"
                  className="flex flex-none items-center gap-2 rounded-full px-1 py-0.5 transition-colors hover:text-ink"
                  title="Problems: open files live, plus the last project check (Ctrl+Shift+M)"
                  aria-label={`Problems: ${problemCounts.errors} errors, ${problemCounts.warnings} warnings. Show problems`}
                  onClick={() => openPanel("problems")}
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
                Velora {core?.version ?? "0.3.5"} · ARQYON Tech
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
        <Suspense fallback={null}>
          <Palette
            mode={palette}
            commands={commands}
            files={allFiles}
            root={workspace?.path ?? null}
            onClose={() => setPalette(null)}
            onOpenFile={(path) => void openFile(path, undefined, 1, true)}
            onSwitchMode={setPalette}
            iconsEnabled={iconsEnabled}
          />
        </Suspense>
      )}

      {showSettings && (
        <Suspense fallback={null}>
          <SettingsSheet
            settings={settings}
            core={core}
            desktop={isDesktop}
            onChange={setSettings}
            onClose={() => setShowSettings(false)}
          />
        </Suspense>
      )}

      {recovery && (
        <div className="scrim anim-fade fixed inset-0 z-[55] flex items-center justify-center p-6">
          <section className="glass-island anim-sheet max-h-[82vh] w-full max-w-[560px] overflow-hidden rounded-[32px]">
            <header className="px-7 pt-6 pb-3">
              <p className="eyebrow">Crash recovery</p>
              <h2 className="font-display mt-1 text-ink" style={{ fontSize: 25 }}>Velora found unsaved work</h2>
              <p className="mt-2 text-[13px] text-ink2">Choose which recovery copies to restore. They remain dirty until you save them.</p>
            </header>
            <div className="soft-scroll max-h-[45vh] overflow-y-auto px-5">
              {recovery.entries.map((entry) => (
                <div key={entry.path} className="flex items-center gap-3 border-t border-line px-2 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-[600] text-ink">{baseName(entry.path)}</p>
                    <p className="text-[11px] text-ink3">Recovery copy from {new Date(entry.backupMs).toLocaleString()}</p>
                  </div>
                  <button type="button" className="btn-primary" onClick={() => void restoreBackup(entry)}>Restore</button>
                </div>
              ))}
            </div>
            <footer className="flex justify-end gap-2 px-7 py-5">
              <button type="button" className="btn-quiet" onClick={() => void discardRecovery()}>Discard copies</button>
              <button type="button" className="btn-primary" onClick={() => { for (const entry of recovery.entries) void restoreBackup(entry); }}>Restore all</button>
            </footer>
          </section>
        </div>
      )}
      {confirm && <ConfirmSheet confirm={confirm} onCancel={() => setConfirm(null)} />}
      {notice && <NoticePill notice={notice} />}
    </div>
  );
}

/**
 * The cursor's own capsule. It subscribes to the cursor store alone, so
 * moving through code re-renders eleven characters, not the studio.
 */
function CursorCapsule() {
  const cursor = useCursor();
  return (
    <span>
      Line {cursor.line}, Column {cursor.column}
    </span>
  );
}

function SheetLoading({ label }: { label: string }) {
  return (
    <p className="flex h-full items-center justify-center gap-2 text-[12.5px] text-ink3">
      <LoaderCircle size={15} className="animate-spin text-accent" />
      {label}
    </p>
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
 * Real output: what Velora has actually done this session, with times -
 * including git's own words when a push or a commit had something to say.
 * The terminal is its own card now, and this stays the honest log.
 */
function OutputPane({ logs }: { logs: LogEntry[] }) {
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
    <div ref={scrollRef} className="soft-scroll min-h-0 flex-1 overflow-y-auto px-5 py-3">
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
            <span className="text-ink2 break-words whitespace-pre-wrap select-text">{entry.message}</span>
          </p>
        ))
      )}
    </div>
  );
}

/**
 * The bottom panel: Problems, Output and Terminal as tabs on one
 * header line in one sheet, Ctrl+J to toggle, drag the top edge to
 * resize. The terminal stays mounted while hidden, so sessions and
 * scrollback survive; output is the honest session log; problems are
 * real Monaco markers from the open files, with the error and
 * warning counts on the tab itself.
 */
function BottomPanel({
  open,
  tab,
  onTab,
  onClose,
  outputCount,
  onClearOutput,
  problemCounts,
  problems,
  terminal,
  output,
}: {
  open: boolean;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  outputCount: number;
  onClearOutput: () => void;
  problemCounts: { errors: number; warnings: number };
  problems: React.ReactNode;
  terminal: React.ReactNode;
  output: React.ReactNode;
}) {
  const [height, setHeight] = useState(() => {
    const saved = Number(
      localStorage.getItem("velora.bottomPanelHeight") ??
        localStorage.getItem("velora.terminalHeight"),
    );
    return saved >= 150 && saved <= 900 ? saved : 300;
  });

  const startDrag = (event: React.PointerEvent) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = height;
    const clamp = (value: number) =>
      Math.max(150, Math.min(window.innerHeight * 0.75, value));
    const move = (pointer: PointerEvent) =>
      setHeight(clamp(startHeight + (startY - pointer.clientY)));
    const up = (pointer: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      localStorage.setItem(
        "velora.bottomPanelHeight",
        String(Math.round(clamp(startHeight + (startY - pointer.clientY)))),
      );
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const tabButton = (
    value: PanelTab,
    label: string,
    icon: React.ReactNode,
    badge?: React.ReactNode,
  ) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === value}
      aria-label={
        value === "problems"
          ? `Problems, ${problemCounts.errors} errors, ${problemCounts.warnings} warnings`
          : label
      }
      onClick={() => onTab(value)}
      className="flex flex-none items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] whitespace-nowrap transition-colors sm:px-3.5"
      style={{
        background: tab === value ? "var(--accent-soft)" : "transparent",
        color: tab === value ? "var(--ink)" : "var(--ink-2)",
        fontWeight: tab === value ? 620 : 500,
        boxShadow: tab === value ? "inset 0 0 0 1px var(--line-strong)" : undefined,
      }}
    >
      {icon}
      {label}
      {badge}
    </button>
  );

  // The counts ride on the Problems tab: a rose pill for errors, an
  // amber one for warnings, each only when it has something to say.
  const countPill = (count: number, colour: string) =>
    count > 0 ? (
      <span
        className="flex h-[17px] min-w-[17px] items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums"
        style={{
          background: "var(--glass-soft)",
          color: colour,
          boxShadow: "inset 0 0 0 1px var(--line-strong)",
        }}
      >
        {count > 99 ? "99+" : count}
      </span>
    ) : null;
  const problemsBadge =
    problemCounts.errors + problemCounts.warnings > 0 ? (
      <span className="flex items-center gap-1">
        {countPill(problemCounts.errors, "var(--rose)")}
        {countPill(problemCounts.warnings, "var(--amber)")}
      </span>
    ) : undefined;

  return (
    <section
      className="glass-card anim-sheet relative flex flex-none flex-col overflow-hidden"
      style={{ height, display: open ? undefined : "none" }}
      aria-label="Bottom panel"
    >
      <div
        role="separator"
        aria-label="Resize bottom panel"
        onPointerDown={startDrag}
        className="group absolute inset-x-0 top-0 z-10 flex h-[14px] cursor-ns-resize items-start justify-center"
      >
        <span className="mt-[5px] h-[4px] w-11 rounded-full bg-line-strong transition-colors group-hover:bg-accent" />
      </div>
      <header className="flex flex-none items-center gap-1 px-3 pt-3.5 pb-1.5 sm:gap-1.5 sm:px-4.5" role="tablist" aria-label="Bottom panel tabs">
        {tabButton("problems", "Problems", <CircleAlert size={13.5} className="text-accent" />, problemsBadge)}
        {tabButton("output", "Output", <ScrollText size={13.5} className="text-accent" />)}
        {tabButton("terminal", "Terminal", <SquareTerminal size={13.5} className="text-accent" />)}
        {tab === "output" && (
          <>
            <span className="ml-2 hidden text-[11px] whitespace-nowrap text-ink3 md:inline">
              {outputCount} event{outputCount === 1 ? "" : "s"} this session
            </span>
            <button type="button" className="icon-btn !h-7 !w-7" title="Clear output" onClick={onClearOutput}>
              <Eraser size={13.5} />
            </button>
          </>
        )}
        <button
          type="button"
          className="icon-btn ml-auto !h-7 !w-7"
          title="Hide panel (Ctrl+J)"
          aria-label="Hide bottom panel"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col" style={{ display: tab === "terminal" ? undefined : "none" }}>
        {terminal}
      </div>
      {tab === "problems" && problems}
      {tab === "output" && output}
    </section>
  );
}
