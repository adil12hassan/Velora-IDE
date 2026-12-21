import { memo, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { dotColour } from "../lib/files";
import type { FileNode } from "../lib/types";

interface TreeProps {
  nodes: FileNode[];
  activePath: string | null;
  openPaths: Set<string>;
  dirtyPaths: Set<string>;
  onOpen: (path: string) => void;
  /** Changes when a different project loads, so expansion starts fresh. */
  projectPath: string;
}

export function FileTree({
  nodes,
  activePath,
  openPaths,
  dirtyPaths,
  onOpen,
  projectPath,
}: TreeProps) {
  // The first level of folders opens itself, because a closed tree tells
  // you nothing about the project you just opened.
  const initial = useMemo(() => {
    const set = new Set<string>();
    for (const node of nodes) {
      if (node.kind === "directory" && ["src", "app", "lib", "client", "server"].includes(node.name)) {
        set.add(node.path);
      }
    }
    return set;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPath]);

  const [expanded, setExpanded] = useState<Set<string>>(initial);
  const [seenProject, setSeenProject] = useState(projectPath);
  if (seenProject !== projectPath) {
    setSeenProject(projectPath);
    setExpanded(initial);
  }

  const toggle = (path: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  if (nodes.length === 0) {
    return (
      <p className="px-4 py-10 text-center text-[12.5px] leading-relaxed text-ink3">
        This folder is empty, or everything in it is ignored.
      </p>
    );
  }

  return (
    <div className="pb-3">
      {nodes.map((node) => (
        <TreeRow
          key={node.path}
          node={node}
          depth={0}
          expanded={expanded}
          toggle={toggle}
          activePath={activePath}
          openPaths={openPaths}
          dirtyPaths={dirtyPaths}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}

interface RowProps {
  node: FileNode;
  depth: number;
  expanded: Set<string>;
  toggle: (path: string) => void;
  activePath: string | null;
  openPaths: Set<string>;
  dirtyPaths: Set<string>;
  onOpen: (path: string) => void;
}

const TreeRow = memo(function TreeRow({
  node,
  depth,
  expanded,
  toggle,
  activePath,
  openPaths,
  dirtyPaths,
  onOpen,
}: RowProps) {
  const indent = 10 + depth * 14;

  if (node.kind === "directory") {
    const isOpen = expanded.has(node.path);
    return (
      <div>
        <button
          type="button"
          onClick={() => toggle(node.path)}
          className="group flex w-full items-center gap-1.5 rounded-xl py-[5px] pr-3 text-left transition-colors duration-150 hover:bg-glass-hover"
          style={{ paddingLeft: indent }}
          title={node.path}
        >
          <ChevronRight
            size={13}
            strokeWidth={2.4}
            className="flex-none text-ink3 transition-transform duration-200"
            style={{ transform: isOpen ? "rotate(90deg)" : "none" }}
          />
          <span className="truncate text-[13px] font-[560] tracking-[-0.005em] text-ink">
            {node.name}
          </span>
          <span className="ml-auto flex-none pl-2 text-[10.5px] tabular-nums text-ink3 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
            {node.children.length}
          </span>
        </button>
        {isOpen && (
          <div className="relative">
            {/* A single hairline guide, rather than a fence of them. */}
            <span
              aria-hidden
              className="absolute top-0.5 bottom-1 w-px bg-line"
              style={{ left: indent + 6 }}
            />
            {node.children.map((child) => (
              <TreeRow
                key={child.path}
                node={child}
                depth={depth + 1}
                expanded={expanded}
                toggle={toggle}
                activePath={activePath}
                openPaths={openPaths}
                dirtyPaths={dirtyPaths}
                onOpen={onOpen}
              />
            ))}
            {node.children.length === 0 && (
              <p
                className="py-1 text-[12px] text-ink3 italic"
                style={{ paddingLeft: indent + 26 }}
              >
                empty
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  const isActive = node.path === activePath;
  const isDirty = dirtyPaths.has(node.path);
  const isOpenFile = openPaths.has(node.path);

  return (
    <button
      type="button"
      onClick={() => onOpen(node.path)}
      className="flex w-full items-center gap-2.5 rounded-xl py-[5px] pr-3 text-left transition-all duration-150"
      style={{
        paddingLeft: indent + 19,
        background: isActive ? "var(--accent-soft)" : "transparent",
        boxShadow: isActive ? "inset 0 0 0 1px var(--line)" : "none",
      }}
      onMouseEnter={(event) => {
        if (!isActive) event.currentTarget.style.background = "var(--glass-hover)";
      }}
      onMouseLeave={(event) => {
        if (!isActive) event.currentTarget.style.background = "transparent";
      }}
      title={node.path}
    >
      <span
        aria-hidden
        className="flex-none rounded-full"
        style={{
          width: 7,
          height: 7,
          background: dotColour(node.name),
          boxShadow: isActive ? `0 0 0 3px var(--accent-soft)` : "none",
          opacity: isOpenFile || isActive ? 1 : 0.72,
        }}
      />
      <span
        className="truncate text-[13px]"
        style={{
          color: isActive ? "var(--ink)" : "var(--ink-2)",
          fontWeight: isActive ? 600 : 460,
        }}
      >
        {node.name}
      </span>
      {isDirty && (
        <span
          aria-label="Unsaved changes"
          className="ml-auto h-[6px] w-[6px] flex-none rounded-full"
          style={{ background: "var(--amber)" }}
        />
      )}
    </button>
  );
});
