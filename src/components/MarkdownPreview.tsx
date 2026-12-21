import { useEffect, useMemo, useRef, useState } from "react";
import { Marked } from "marked";
import DOMPurify from "dompurify";
import "./markdown.css";
import { documentContent, useDocumentVersion } from "../lib/documents";

interface MarkdownPreviewProps {
  path: string;
  /** Preview-server base URL for the project, or null (scratch, browser). */
  baseUrl: string | null;
  /** The file's folder, project-relative with forward slashes ("" = root). */
  folder: string;
  onOpenExternal: (url: string) => void;
  /** A relative link, resolved to a project-relative path plus fragment. */
  onOpenProjectFile: (relative: string) => void;
}

const marked = new Marked({ gfm: true, breaks: false });

// Heading anchors, GitHub-style, so a README's own table of contents works.
marked.use({
  renderer: {
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens);
      const slug = text
        .replace(/<[^>]*>/g, "")
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, "")
        .replace(/\s+/g, "-");
      return `<h${depth} id="${slug}">${text}</h${depth}>\n`;
    },
  },
});

/** Resolves `../img/x.png` against the file's folder, staying project-relative. */
function resolveRelative(folder: string, target: string): string {
  const parts = folder ? folder.split("/") : [];
  for (const part of target.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

/**
 * A README the way Velora would typeset it.
 *
 * The pipeline is a security boundary, not a convenience: marked turns
 * the text into HTML, DOMPurify strips anything that could run — scripts,
 * event handlers, iframes, javascript: URLs — and only then does Velora
 * touch the result, pointing relative images at the local preview server
 * and making sure the only inputs left standing are disabled checkboxes.
 * A hostile README is just an ugly document here.
 *
 * It renders the document store, not the disk, so unsaved edits appear
 * as you type them (a beat later — rendering on every keystroke would
 * be rude to the editor sharing the thread).
 */
export default function MarkdownPreview({
  path,
  baseUrl,
  folder,
  onOpenExternal,
  onOpenProjectFile,
}: MarkdownPreviewProps) {
  const version = useDocumentVersion(path);
  const [settled, setSettled] = useState(version);
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(version), 160);
    return () => window.clearTimeout(timer);
  }, [version, path]);

  const html = useMemo(() => {
    void settled;
    const source = documentContent(path);
    const raw = marked.parse(source, { async: false });
    const clean = DOMPurify.sanitize(raw, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ["style", "form", "button", "select", "textarea", "object", "embed", "iframe", "video", "audio", "source"],
      ADD_TAGS: ["input"],
      ADD_ATTR: ["checked", "disabled", "type", "id", "align"],
      ALLOW_DATA_ATTR: false,
    });

    const doc = new DOMParser().parseFromString(clean, "text/html");
    for (const input of doc.querySelectorAll("input")) {
      if (input.getAttribute("type") !== "checkbox") input.remove();
      else {
        input.setAttribute("disabled", "");
        input.closest("li")?.classList.add("task-item");
        input.closest("ul")?.classList.add("task-list");
      }
    }
    for (const img of doc.querySelectorAll("img")) {
      const src = img.getAttribute("src") ?? "";
      img.setAttribute("loading", "lazy");
      if (/^(https?:|data:)/i.test(src)) continue;
      if (baseUrl && src) {
        const [target, fragment] = src.split("#");
        const relative = resolveRelative(folder, decodeURIComponent(target ?? ""));
        img.setAttribute(
          "src",
          `${baseUrl}${relative.split("/").map(encodeURIComponent).join("/")}${fragment ? `#${fragment}` : ""}`,
        );
      } else {
        img.removeAttribute("src");
        img.setAttribute("alt", img.getAttribute("alt") || "image (needs the desktop app)");
      }
    }
    // Wide tables scroll inside their own frame instead of breaking the page.
    for (const table of doc.querySelectorAll("table")) {
      const frame = doc.createElement("div");
      frame.className = "table-frame";
      table.replaceWith(frame);
      frame.appendChild(table);
    }
    return doc.body.innerHTML;
  }, [path, settled, baseUrl, folder]);

  const onClick = (event: React.MouseEvent) => {
    const anchor = (event.target as HTMLElement).closest("a");
    if (!anchor) return;
    event.preventDefault();
    const href = anchor.getAttribute("href") ?? "";
    if (!href) return;
    if (href.startsWith("#")) {
      hostRef.current
        ?.querySelector(`#${CSS.escape(href.slice(1))}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (/^https?:\/\//i.test(href)) {
      onOpenExternal(href);
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return; // mailto and friends stay put
    const [target] = href.split("#");
    if (target) onOpenProjectFile(resolveRelative(folder, decodeURIComponent(target)));
  };

  return (
    <div className="soft-scroll h-full overflow-y-auto" onClick={onClick}>
      <article
        ref={hostRef}
        className="velora-md mx-auto max-w-[760px] px-10 py-9"
        // Sanitised above with DOMPurify, then post-processed in an inert
        // document. Nothing in here can run.
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
