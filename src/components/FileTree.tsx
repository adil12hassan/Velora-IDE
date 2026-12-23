import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ChevronRight,
  ClipboardCopy,
  FilePlus2,
  FolderPlus,
  LoaderCircle,
  Pencil,
  Route,
  Trash2,
  FileCode2,
} from "lucide-react";
import {
  ancestorFolders,
  dotColour,
  isInside,
  parentPath,
  relativePath,
} from "../lib/files";
import { describeError, listDirectory } from "../lib/core";
import type { FileNode } from "../lib/types";
import { FileIcon } from "./FileIcon";
import { fileIconUrl } from "../lib/file-icons";

export type TreeOutcome = { path: string } | { error: string };

function FileBadge({ name, active = false, muted = false, icons = false }: { name: string; active?: boolean; muted?: boolean; icons?: boolean }) {
  // VS Icons on: the bundled picture replaces the letter chip, in
  // the same 17px box so rows never shift. A missing asset falls
  // back to the chip below.
  if (icons && fileIconUrl(name)) {
    return (
      <span aria-hidden className={`flex h-[17px] w-[17px] flex-none items-center justify-center ${muted ? "opacity-80" : ""}`}>
        <FileIcon name={name} size={17} />
      </span>
    );
  }
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  const text = ({ ts: "TS", tsx: "TS", js: "JS", jsx: "JS", rs: "RS", py: "PY", json: "{}", md: "M", css: "#", html: "H" } as Record<string, string>)[ext];
  return <span aria-hidden className={`flex h-[17px] w-[17px] flex-none items-center justify-center rounded-[5px] ${muted ? "opacity-70" : ""}`} style={{ color: dotColour(name), background: active ? "var(--accent-soft)" : "transparent" }}>{text ? <span className="font-mono text-[8px] font-bold">{text}</span> : <FileCode2 size={14} strokeWidth={1.8} />}</span>;
}

interface TreeProps {
  nodes: FileNode[];
  activePath: string | null;
  openPaths: Set<string>;
  dirtyPaths: Set<string>;
  onOpen: (path: string) => void;
  projectPath: string;
  /** "New file" pressed somewhere else in the studio. */
  createRequest: { kind: "file" | "directory"; nonce: number } | null;
  onCreateRequestHandled: (nonce: number) => void;
  onCreate: (
    parentPath: string | null,
    input: string,
    kind: "file" | "directory",
  ) => Promise<TreeOutcome>;
  onRename: (node: FileNode, newName: string) => Promise<TreeOutcome>;
  /** App owns the confirmation; resolves true only when it really deleted. */
  onDelete: (node: FileNode) => Promise<boolean>;
  onNotify: (message: string) => void;
  /** VS Icons extension state; off means letter chips and no folder pictures. */
  iconsEnabled: boolean;
}

const ROW = 29;
const ERROR_EXTRA = 54;

type Edit =
  | { mode: "create"; kind: "file" | "directory"; parent: string | null }
  | { mode: "rename"; node: FileNode };

type Row =
  | { type: "node"; node: FileNode; depth: number }
  | { type: "create"; depth: number }
  | { type: "empty"; depth: number; key: string }
  | { type: "note"; depth: number; key: string; text: string };

/**
 * The project tree, with the manners people expect from VS Code and the
 * clothes Velora already wore.
 *
 * Selection decides where new things land - a folder takes the new entry
 * inside itself, a file gives it to its own folder, nothing selected
 * means the project root - and the name is typed in place, at the right
 * indentation, with errors shown under the input instead of in a modal
 * that throws the name away. Visible rows are windowed, so a project
 * with ten thousand files costs the same handful of DOM nodes as one
 * with fifty.
 */
export function FileTree({
  nodes,
  activePath,
  openPaths,
  dirtyPaths,
  onOpen,
  projectPath,
  createRequest,
  onCreateRequestHandled,
  onCreate,
  onRename,
  onDelete,
  onNotify,
  iconsEnabled,
}: TreeProps) {
  const initial = useMemo(() => {
    const set = new Set<string>();
    for (const node of nodes) {
      if (
        node.kind === "directory" &&
        ["src", "app", "lib", "client", "server"].includes(node.name)
      ) {
        set.add(node.path);
      }
    }
    return set;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPath]);

  const [expanded, setExpanded] = useState<Set<string>>(initial);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [editValue, setEditValue] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; node: FileNode | null } | null>(null);
  const [seenProject, setSeenProject] = useState(projectPath);
  // Children of lazy folders (node_modules, gitignored folders),
  // loaded one level at a time when expanded. The opening scan never
  // walks them, so a huge dependency folder costs one tree node
  // until the person actually opens it.
  const [lazyChildren, setLazyChildren] = useState<Map<string, FileNode[]>>(new Map());
  const [lazyErrors, setLazyErrors] = useState<Map<string, string>>(new Map());
  const lazyLoading = useRef<Set<string>>(new Set());
  const [seenNodes, setSeenNodes] = useState(nodes);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const handledRequest = useRef(0);
  const revealRef = useRef<string | null>(null);
  const scrollFrame = useRef(0);

  if (seenProject !== projectPath) {
    setSeenProject(projectPath);
    setExpanded(initial);
    setSelectedPath(null);
    setEdit(null);
    setMenu(null);
    setLazyChildren(new Map());
    setLazyErrors(new Map());
  }
  // A rescan hands us a fresh tree; lazy levels loaded against the
  // old one may be stale, so they load again when still expanded.
  if (seenNodes !== nodes) {
    setSeenNodes(nodes);
    if (lazyChildren.size > 0) setLazyChildren(new Map());
    if (lazyErrors.size > 0) setLazyErrors(new Map());
  }

  const childrenOf = useCallback(
    (node: FileNode): FileNode[] | null =>
      node.lazy ? (lazyChildren.get(node.path) ?? null) : node.children,
    [lazyChildren],
  );

  const byPath = useMemo(() => {
    const map = new Map<string, FileNode>();
    const walk = (list: FileNode[]) => {
      for (const node of list) {
        map.set(node.path, node);
        walk(node.lazy ? (lazyChildren.get(node.path) ?? []) : node.children);
      }
    };
    walk(nodes);
    return map;
  }, [nodes, lazyChildren]);

  // Expanding a lazy folder loads exactly that one level.
  useEffect(() => {
    for (const path of expanded) {
      const node = byPath.get(path);
      if (!node?.lazy || lazyChildren.has(path) || lazyErrors.has(path)) continue;
      if (lazyLoading.current.has(path)) continue;
      lazyLoading.current.add(path);
      void listDirectory(path)
        .then((children) => {
          setLazyChildren((current) => new Map(current).set(path, children));
        })
        .catch((cause: unknown) => {
          setLazyErrors((current) =>
            new Map(current).set(path, describeError(cause)),
          );
        })
        .finally(() => {
          lazyLoading.current.delete(path);
        });
    }
  }, [expanded, byPath, lazyChildren, lazyErrors]);

  const selected = selectedPath ? (byPath.get(selectedPath) ?? null) : null;

  const expand = useCallback((paths: string[]) => {
    setExpanded((current) => {
      if (paths.every((path) => current.has(path))) return current;
      const next = new Set(current);
      for (const path of paths) next.add(path);
      return next;
    });
  }, []);

  // --- Editing ---------------------------------------------------------

  const startCreate = useCallback(
    (kind: "file" | "directory", target?: FileNode | null) => {
      const from = target === undefined ? selected : target;
      const parent =
        from === null
          ? null
          : from.kind === "directory"
            ? from.path
            : parentPath(from.path) === projectPath
              ? null
              : parentPath(from.path);
      if (parent) expand([...ancestorFolders(projectPath, parent), parent]);
      setEditValue("");
      setEditError(null);
      setEdit({ mode: "create", kind, parent });
    },
    [selected, projectPath, expand],
  );

  const startRename = useCallback((node: FileNode) => {
    setSelectedPath(node.path);
    setEditValue(node.name);
    setEditError(null);
    setEdit({ mode: "rename", node });
  }, []);

  useEffect(() => {
    if (!createRequest || createRequest.nonce === handledRequest.current) return;
    handledRequest.current = createRequest.nonce;
    onCreateRequestHandled(createRequest.nonce);
    startCreate(createRequest.kind);
  }, [createRequest, startCreate, onCreateRequestHandled]);

  // Focus the inline input as soon as it exists; for a rename, select the
  // name but not the extension, the way every good explorer does.
  useEffect(() => {
    if (!edit) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    if (edit.mode === "rename") {
      const dot = edit.node.name.lastIndexOf(".");
      input.setSelectionRange(
        0,
        edit.node.kind === "file" && dot > 0 ? dot : edit.node.name.length,
      );
    }
  }, [edit]);

  const submitEdit = useCallback(async () => {
    if (!edit || editBusy) return;
    const value = editValue.trim();
    if (!value) {
      setEdit(null);
      scrollRef.current?.focus();
      return;
    }
    if (edit.mode === "rename" && value === edit.node.name) {
      setEdit(null);
      scrollRef.current?.focus();
      return;
    }
    if (edit.mode === "rename" && /[\\/]/.test(value)) {
      setEditError("A name, not a path - rename doesn't move things between folders.");
      inputRef.current?.focus();
      return;
    }
    if (value.split(/[\\/]/).includes("..")) {
      setEditError("Paths stay inside the project - no “..” here.");
      inputRef.current?.focus();
      return;
    }
    setEditBusy(true);
    const outcome =
      edit.mode === "create"
        ? await onCreate(edit.parent, value.replace(/^[\\/]+/, ""), edit.kind)
        : await onRename(edit.node, value);
    setEditBusy(false);
    if ("error" in outcome) {
      // The input and everything typed into it survive the refusal.
      setEditError(outcome.error);
      requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    setEdit(null);
    setEditError(null);
    expand(ancestorFolders(projectPath, outcome.path));
    setSelectedPath(outcome.path);
    revealRef.current = outcome.path;
    // A new file opens in the editor and takes the keys with it; a new
    // folder or a rename leaves you standing in the tree.
    if (!(edit.mode === "create" && edit.kind === "file")) {
      scrollRef.current?.focus();
    }
  }, [edit, editBusy, editValue, onCreate, onRename, expand, projectPath]);

  const requestDelete = useCallback(
    (node: FileNode) => {
      void onDelete(node).then((deleted) => {
        if (deleted) {
          setSelectedPath((current) =>
            current && isInside(node.path, current) ? null : current,
          );
        }
        scrollRef.current?.focus();
      });
    },
    [onDelete],
  );

  const copy = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const helper = document.createElement("textarea");
        helper.value = text;
        document.body.appendChild(helper);
        helper.select();
        document.execCommand("copy");
        helper.remove();
      }
      onNotify(`${label} copied.`);
    },
    [onNotify],
  );

  // --- Rows --------------------------------------------------------------

  const rows = useMemo(() => {
    const out: Row[] = [];
    const creating = edit?.mode === "create" ? edit : null;
    if (creating && creating.parent === null) out.push({ type: "create", depth: 0 });
    const walk = (list: FileNode[], depth: number) => {
      for (const node of list) {
        out.push({ type: "node", node, depth });
        if (node.kind === "directory" && expanded.has(node.path)) {
          if (creating && creating.parent === node.path) {
            out.push({ type: "create", depth: depth + 1 });
          }
          const children = childrenOf(node);
          if (children === null) {
            const error = lazyErrors.get(node.path);
            out.push({
              type: "note",
              depth: depth + 1,
              key: `${node.path}:note`,
              text: error ?? "loading…",
            });
          } else {
            if (children.length === 0 && creating?.parent !== node.path) {
              out.push({ type: "empty", depth: depth + 1, key: `${node.path}:empty` });
            }
            walk(children, depth + 1);
          }
        }
      }
    };
    walk(nodes, 0);
    return out;
  }, [nodes, expanded, edit, childrenOf, lazyErrors]);

  const rowHeight = useCallback(
    (row: Row) => {
      const isEditing =
        row.type === "create" ||
        (row.type === "node" && edit?.mode === "rename" && edit.node.path === row.node.path);
      return ROW + (isEditing && editError ? ERROR_EXTRA : 0);
    },
    [edit, editError],
  );

  const offsets = useMemo(() => {
    const out = new Array<number>(rows.length + 1);
    out[0] = 0;
    rows.forEach((row, index) => {
      out[index + 1] = (out[index] ?? 0) + rowHeight(row);
    });
    return out;
  }, [rows, rowHeight]);

  const ensureVisible = useCallback(
    (index: number) => {
      const node = scrollRef.current;
      if (!node || index < 0) return;
      const top = offsets[index] ?? 0;
      const bottom = offsets[index + 1] ?? top + ROW;
      if (top < node.scrollTop) node.scrollTop = top;
      else if (bottom > node.scrollTop + node.clientHeight) {
        node.scrollTop = bottom - node.clientHeight;
      }
    },
    [offsets],
  );

  // After a create or rename the tree rescans; once the new row exists,
  // bring it into view.
  useEffect(() => {
    const path = revealRef.current;
    if (!path) return;
    const index = rows.findIndex((row) => row.type === "node" && row.node.path === path);
    if (index >= 0) {
      revealRef.current = null;
      ensureVisible(index);
    }
  }, [rows, ensureVisible]);

  // Opening a file from the palette reveals it here, quietly.
  const lastActive = useRef<string | null>(null);
  useEffect(() => {
    if (!activePath || activePath === lastActive.current) return;
    lastActive.current = activePath;
    if (edit || !byPath.has(activePath)) return;
    expand(ancestorFolders(projectPath, activePath));
    setSelectedPath(activePath);
    revealRef.current = activePath;
  }, [activePath, byPath, edit, expand, projectPath]);

  const emptyProject = nodes.length === 0 && !edit;
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setViewport(node.clientHeight));
    observer.observe(node);
    setViewport(node.clientHeight);
    return () => observer.disconnect();
  }, [emptyProject]);

  // --- Row actions (stable identity, so memoised rows stay memoised) -----

  const actionsRef = useRef({
    click: (_node: FileNode) => {},
    context: (_node: FileNode, _x: number, _y: number) => {},
    createIn: (_node: FileNode, _kind: "file" | "directory") => {},
  });
  actionsRef.current = {
    click: (node) => {
      setSelectedPath(node.path);
      scrollRef.current?.focus();
      if (node.kind === "directory") {
        setExpanded((current) => {
          const next = new Set(current);
          if (next.has(node.path)) next.delete(node.path);
          else next.add(node.path);
          return next;
        });
      } else {
        onOpen(node.path);
      }
    },
    context: (node, x, y) => {
      setSelectedPath(node.path);
      setMenu({ x, y, node });
    },
    createIn: (node, kind) => {
      setSelectedPath(node.path);
      startCreate(kind, node);
    },
  };
  const actions = useMemo(
    () => ({
      click: (node: FileNode) => actionsRef.current.click(node),
      context: (node: FileNode, x: number, y: number) =>
        actionsRef.current.context(node, x, y),
      createIn: (node: FileNode, kind: "file" | "directory") =>
        actionsRef.current.createIn(node, kind),
    }),
    [],
  );

  // --- Keyboard ------------------------------------------------------------

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (edit) return;
    const nodeRows = rows
      .map((row, index) => ({ row, index }))
      .filter(
        (item): item is { row: Extract<Row, { type: "node" }>; index: number } =>
          item.row.type === "node",
      );
    const at = nodeRows.findIndex((item) => item.row.node.path === selectedPath);
    const move = (to: number) => {
      const target = nodeRows[Math.max(0, Math.min(to, nodeRows.length - 1))];
      if (!target) return;
      setSelectedPath(target.row.node.path);
      ensureVisible(target.index);
    };

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(at + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        move(at <= 0 ? 0 : at - 1);
        break;
      case "ArrowRight":
        if (selected?.kind === "directory") {
          event.preventDefault();
          if (!expanded.has(selected.path)) expand([selected.path]);
          else move(at + 1);
        }
        break;
      case "ArrowLeft":
        if (selected) {
          event.preventDefault();
          if (selected.kind === "directory" && expanded.has(selected.path)) {
            setExpanded((current) => {
              const next = new Set(current);
              next.delete(selected.path);
              return next;
            });
          } else {
            const parent = parentPath(selected.path);
            const index = nodeRows.findIndex((item) => item.row.node.path === parent);
            if (index >= 0) move(index);
          }
        }
        break;
      case "Enter":
        if (selected) {
          event.preventDefault();
          actions.click(selected);
        }
        break;
      case "F2":
        if (selected) {
          event.preventDefault();
          startRename(selected);
        }
        break;
      case "Delete":
        if (selected) {
          event.preventDefault();
          requestDelete(selected);
        }
        break;
      case "Home":
        event.preventDefault();
        move(0);
        break;
      case "End":
        event.preventDefault();
        move(nodeRows.length - 1);
        break;
      default:
        break;
    }
  };

  // --- Windowing -------------------------------------------------------------

  const total = offsets[rows.length] ?? 0;
  const overscan = 240;
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((offsets[middle + 1] ?? 0) < scrollTop - overscan) low = middle + 1;
    else high = middle;
  }
  const first = low;
  let last = first;
  while (last < rows.length && (offsets[last] ?? 0) < scrollTop + viewport + overscan) last += 1;
  const visible = new Set<number>();
  for (let index = first; index < last; index += 1) visible.add(index);
  // The inline input must survive being scrolled past, or the name being
  // typed would vanish with its DOM node.
  if (edit) rows.forEach((row, index) => {
    if (
      row.type === "create" ||
      (row.type === "node" && edit?.mode === "rename" && edit.node.path === row.node.path)
    ) {
      visible.add(index);
    }
  });

  const renderEditRow = (depth: number, top: number, key: string) => {
    if (!edit) return null;
    const kind = edit.mode === "create" ? edit.kind : edit.node.kind;
    const typedName = editValue.split(/[\\/]/).filter(Boolean).pop() ?? "";
    const indent = Math.min(10 + depth * 14, 150);
    return (
      <div key={key} className="absolute right-0 left-0" style={{ top }}>
        <Guides depth={depth} />
        <div
          className="flex items-center gap-2 pr-3"
          style={{
            height: ROW,
            paddingLeft: kind === "directory" ? indent : indent + 19,
          }}
        >
          {kind === "directory" ? (
            <>
              <ChevronRight size={13} strokeWidth={2.4} className="flex-none text-accent" />
              {iconsEnabled && <FileIcon name={typedName || "folder"} kind="directory" size={17} />}
            </>
          ) : (
            <FileBadge name={typedName || "file"} icons={iconsEnabled} />
          )}
          <input
            ref={inputRef}
            value={editValue}
            disabled={editBusy}
            onChange={(event) => {
              setEditValue(event.target.value);
              if (editError) setEditError(null);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") {
                event.preventDefault();
                void submitEdit();
              } else if (event.key === "Escape") {
                event.preventDefault();
                setEdit(null);
                setEditError(null);
                scrollRef.current?.focus();
              }
            }}
            onBlur={() => {
              if (editBusy) return;
              if (editValue.trim() && !editError) void submitEdit();
              else if (!editValue.trim()) setEdit(null);
            }}
            placeholder={
              edit.mode === "create"
                ? kind === "file"
                  ? "name.ts - folders in the path work too"
                  : "folder name"
                : undefined
            }
            aria-label={
              edit.mode === "create"
                ? `New ${kind === "file" ? "file" : "folder"} name`
                : `Rename ${edit.node.name}`
            }
            className="min-w-0 flex-1 rounded-lg px-2 py-[3px] text-[13px] text-ink outline-none"
            style={{
              background: "var(--glass-strong)",
              boxShadow: editError
                ? "inset 0 0 0 1px var(--rose), 0 0 0 3px color-mix(in srgb, var(--rose) 18%, transparent)"
                : "inset 0 0 0 1px var(--accent), 0 0 0 3px var(--accent-soft)",
            }}
          />
          {editBusy && <LoaderCircle size={13} className="flex-none animate-spin text-accent" />}
        </div>
        {editError && (
          <p
            className="line-clamp-3 pr-3 text-[11px] leading-snug"
            style={{
              height: ERROR_EXTRA,
              paddingLeft: indent + 19,
              paddingTop: 3,
              color: "var(--rose)",
            }}
            role="alert"
          >
            {editError}
          </p>
        )}
      </div>
    );
  };

  const menuElement = menu && (
    <TreeMenu
      menu={menu}
      projectPath={projectPath}
      onClose={() => setMenu(null)}
      onCreate={(kind) => startCreate(kind, menu.node)}
      onRename={() => menu.node && startRename(menu.node)}
      onDelete={() => menu.node && requestDelete(menu.node)}
      onCopy={copy}
    />
  );

  if (emptyProject) {
    return (
      <div
        className="h-full px-4 py-10 text-center"
        onContextMenu={(event) => {
          event.preventDefault();
          setMenu({ x: event.clientX, y: event.clientY, node: null });
        }}
      >
        <p className="text-[12.5px] leading-relaxed text-ink3">
          This folder is empty.
          <br />
          Right-click to make the first file.
        </p>
        {menuElement}
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      tabIndex={0}
      role="tree"
      aria-label="Project files"
      className="soft-scroll h-full overflow-x-hidden overflow-y-auto px-2 outline-none"
      onKeyDown={onKeyDown}
      onScroll={(event) => {
        const top = event.currentTarget.scrollTop;
        cancelAnimationFrame(scrollFrame.current);
        scrollFrame.current = requestAnimationFrame(() => setScrollTop(top));
        if (menu) setMenu(null);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) setSelectedPath(null);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        setSelectedPath(null);
        setMenu({ x: event.clientX, y: event.clientY, node: null });
      }}
    >
      <div
        className="relative"
        style={{ height: total + 12 }}
        onClick={(event) => {
          if (event.target === event.currentTarget) setSelectedPath(null);
        }}
      >
        {[...visible].sort((a, b) => a - b).map((index) => {
          const row = rows[index];
          if (!row) return null;
          const top = offsets[index] ?? 0;
          if (row.type === "create") return renderEditRow(row.depth, top, "create");
          if (row.type === "empty" || row.type === "note") {
            return (
              <div
                key={row.key}
                className="absolute right-0 left-0 flex items-center text-[12px] text-ink3 italic"
                style={{ top, height: ROW, paddingLeft: Math.min(10 + row.depth * 14, 150) + 19 }}
              >
                <Guides depth={row.depth} />
                {row.type === "note" ? row.text : "empty"}
              </div>
            );
          }
          if (edit?.mode === "rename" && edit.node.path === row.node.path) {
            return renderEditRow(row.depth, top, `rename:${row.node.path}`);
          }
          return (
            <TreeRow
              key={row.node.path}
              node={row.node}
              depth={row.depth}
              top={top}
              isExpanded={expanded.has(row.node.path)}
              isActive={row.node.path === activePath}
              isSelected={row.node.path === selectedPath}
              isOpenFile={openPaths.has(row.node.path)}
              isDirty={dirtyPaths.has(row.node.path)}
              childCount={childrenOf(row.node)?.length ?? null}
              iconsEnabled={iconsEnabled}
              actions={actions}
            />
          );
        })}
      </div>
      {menuElement}
    </div>
  );
}

function Guides({ depth }: { depth: number }) {
  return (
    <>
      {Array.from({ length: depth }, (_, level) => (
        <span
          key={level}
          aria-hidden
          className="absolute top-0 bottom-0 w-px bg-line"
          style={{ left: 10 + level * 14 + 6 }}
        />
      ))}
    </>
  );
}

interface RowProps {
  node: FileNode;
  depth: number;
  top: number;
  isExpanded: boolean;
  isActive: boolean;
  isSelected: boolean;
  isOpenFile: boolean;
  isDirty: boolean;
  /** Null while a lazy folder has not been loaded yet. */
  childCount: number | null;
  iconsEnabled: boolean;
  actions: {
    click: (node: FileNode) => void;
    context: (node: FileNode, x: number, y: number) => void;
    createIn: (node: FileNode, kind: "file" | "directory") => void;
  };
}

const TreeRow = memo(function TreeRow({
  node,
  depth,
  top,
  isExpanded,
  isActive,
  isSelected,
  isOpenFile,
  isDirty,
  childCount,
  iconsEnabled,
  actions,
}: RowProps) {
  const indent = Math.min(10 + depth * 14, 150);
  const directory = node.kind === "directory";
  return (
    <div className="absolute right-0 left-0" style={{ top, height: ROW }}>
      <Guides depth={depth} />
      <div
        role="treeitem"
        aria-selected={isSelected}
        aria-expanded={directory ? isExpanded : undefined}
        onClick={() => actions.click(node)}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          actions.context(node, event.clientX, event.clientY);
        }}
        className={`group flex h-full cursor-pointer items-center gap-1.5 rounded-xl pr-2 text-left transition-colors duration-150 ${node.ignored ? "opacity-55" : ""}`}
        style={{
          paddingLeft: directory ? indent : indent + 19,
          background:
            isSelected || isActive ? "var(--accent-soft)" : "transparent",
          boxShadow: isSelected
            ? "inset 0 0 0 1px var(--line-strong)"
            : isActive
              ? "inset 0 0 0 1px var(--line)"
              : "none",
        }}
        onMouseEnter={(event) => {
          if (!isSelected && !isActive)
            event.currentTarget.style.background = "var(--glass-hover)";
        }}
        onMouseLeave={(event) => {
          if (!isSelected && !isActive)
            event.currentTarget.style.background = "transparent";
        }}
        title={
          node.ignored
            ? `${node.path} - ignored, shown dimmed; search and replace skip it`
            : node.path
        }
      >
        {directory ? (
          <>
            <ChevronRight
              size={13}
              strokeWidth={2.4}
              className="flex-none text-ink3 transition-transform duration-200"
              style={{ transform: isExpanded ? "rotate(90deg)" : "none" }}
            />
            {iconsEnabled && (
              <FileIcon name={node.name} kind="directory" opened={isExpanded} size={17} />
            )}
            <span className="min-w-0 flex-1 truncate text-[13px] font-[560] tracking-[-0.005em] text-ink">
              {node.name}
            </span>
            <span className="flex-none pl-2 text-[10.5px] tabular-nums text-ink3 group-hover:hidden">
              {childCount !== null && childCount > 0 ? childCount : ""}
            </span>
            <span className="hidden flex-none gap-0.5 group-hover:flex">
              <button
                type="button"
                className="icon-btn !h-6 !w-6"
                title={`New file in ${node.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  actions.createIn(node, "file");
                }}
              >
                <FilePlus2 size={12.5} />
              </button>
              <button
                type="button"
                className="icon-btn !h-6 !w-6"
                title={`New folder in ${node.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  actions.createIn(node, "directory");
                }}
              >
                <FolderPlus size={12.5} />
              </button>
            </span>
          </>
        ) : (
          <>
            <FileBadge name={node.name} active={isActive} muted={!isOpenFile && !isActive} icons={iconsEnabled} />
            <span
              className="min-w-0 flex-1 truncate text-[13px]"
              style={{
                color: isActive || isSelected ? "var(--ink)" : "var(--ink-2)",
                fontWeight: isActive ? 600 : 460,
              }}
            >
              {node.name}
            </span>
            {isDirty && (
              <span
                aria-label="Unsaved changes"
                className="h-[6px] w-[6px] flex-none rounded-full"
                style={{ background: "var(--amber)" }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
});

/** The context menu, in glass like everything else - never the OS default. */
function TreeMenu({
  menu,
  projectPath,
  onClose,
  onCreate,
  onRename,
  onDelete,
  onCopy,
}: {
  menu: { x: number; y: number; node: FileNode | null };
  projectPath: string;
  onClose: () => void;
  onCreate: (kind: "file" | "directory") => void;
  onRename: () => void;
  onDelete: () => void;
  onCopy: (text: string, label: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", away, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [onClose]);

  const { node } = menu;
  const width = 232;
  const height = node ? 252 : 118;
  const x = Math.max(8, Math.min(menu.x, window.innerWidth - width - 8));
  const y = Math.max(8, Math.min(menu.y, window.innerHeight - height - 8));
  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  // A portal, because backdrop-filter on the glass card would otherwise
  // become this menu's containing block and clip it at the card's edge.
  return createPortal(
    <div
      ref={ref}
      role="menu"
      className="glass-menu anim-settle fixed z-[80] rounded-[20px] p-1.5"
      style={{ left: x, top: y, width }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {node && (
        <p className="truncate px-3 pt-2 pb-1.5 text-[11px] font-[620] text-ink3">
          {node.name}
        </p>
      )}
      <MenuItem
        icon={<FilePlus2 size={14} />}
        label="New file"
        hint={
          node === null
            ? "in the project"
            : node.kind === "directory"
              ? `in ${node.name}`
              : "beside this file"
        }
        onClick={run(() => onCreate("file"))}
      />
      <MenuItem
        icon={<FolderPlus size={14} />}
        label="New folder"
        onClick={run(() => onCreate("directory"))}
      />
      {node && (
        <>
          <div className="mx-3 my-1.5 h-px bg-line" />
          <MenuItem icon={<Pencil size={14} />} label="Rename" keys="F2" onClick={run(onRename)} />
          <MenuItem
            icon={<Trash2 size={14} />}
            label="Delete"
            keys="Del"
            danger
            onClick={run(onDelete)}
          />
          <div className="mx-3 my-1.5 h-px bg-line" />
          <MenuItem
            icon={<ClipboardCopy size={14} />}
            label="Copy path"
            onClick={run(() => void onCopy(node.path, "Path"))}
          />
          <MenuItem
            icon={<Route size={14} />}
            label="Copy relative path"
            onClick={run(() => void onCopy(relativePath(projectPath, node.path), "Relative path"))}
          />
        </>
      )}
    </div>,
    document.body,
  );
}

function MenuItem({
  icon,
  label,
  hint,
  keys,
  danger,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  keys?: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-[13px] px-3 py-[7px] text-left text-[12.5px] transition-colors duration-100 hover:bg-glass-hover"
      style={{ color: danger ? "var(--rose)" : "var(--ink)" }}
    >
      <span className="flex-none" style={{ color: danger ? "var(--rose)" : "var(--accent)" }}>
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate font-[540]">
        {label}
        {hint && <span className="text-ink3"> · {hint}</span>}
      </span>
      {keys && <span className="kbd flex-none">{keys}</span>}
    </button>
  );
}
