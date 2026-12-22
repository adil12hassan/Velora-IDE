import { useMemo, useState } from "react";
import {
  FolderOpen,
  RefreshCw,
  Search,
  TriangleAlert,
} from "lucide-react";
import { contributionSummary, extensionActive } from "../lib/extensions";
import type { ExtensionInfo, Settings } from "../lib/types";

interface ExtensionsPanelProps {
  extensions: ExtensionInfo[];
  loading: boolean;
  error: string | null;
  desktop: boolean;
  settings: Settings;
  /** Key of the extension whose page is open in the editor sheet. */
  openKey: string | null;
  onOpenExtension: (ext: ExtensionInfo) => void;
  onRefresh: () => void;
  onOpenFolder: () => void;
  onPublishRequest: () => void;
}

export function extensionKey(ext: ExtensionInfo): string {
  return `${ext.source}-${ext.folder}`;
}

/**
 * The extension list in the sidebar, the way people expect from an
 * IDE, in Velora's own glass design. The list only shows what each
 * extension is and its state; clicking one opens its page in the
 * editor sheet, like opening a file, and Install, Uninstall,
 * Disable and selection happen there.
 *
 * Honest limits, said in the panel itself: there is no online
 * marketplace yet, no download counts and no ratings. Official
 * ARQYON Tech extensions ship with Velora. Publishing is
 * official-only, by request. A folder you drop into the extensions
 * folder works locally on your machine; it is not published
 * anywhere.
 */
export function ExtensionsPanel(props: ExtensionsPanelProps) {
  const { extensions, settings } = props;
  const disabled = settings.disabledExtensions;
  const uninstalled = settings.uninstalledExtensions;
  const [filter, setFilter] = useState("");

  const isInstalled = (ext: ExtensionInfo) =>
    ext.source === "user" || !ext.id || !uninstalled.includes(ext.id);
  const isActive = (ext: ExtensionInfo) =>
    Boolean(ext.id) &&
    !ext.error &&
    extensionActive(ext.id ?? "", disabled, uninstalled);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return extensions;
    return extensions.filter((ext) =>
      [ext.name, ext.publisher ?? "", ext.description ?? "", ext.id ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [extensions, filter]);

  const installed = visible.filter(isInstalled);
  const available = visible.filter((ext) => !isInstalled(ext));

  const rowFor = (ext: ExtensionInfo) => {
    const active = isActive(ext);
    const isOpen = props.openKey === extensionKey(ext);
    return (
      <li key={extensionKey(ext)}>
        <div
          role="button"
          tabIndex={0}
          aria-pressed={isOpen}
          title={`Open ${ext.name}`}
          onClick={() => props.onOpenExtension(ext)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              props.onOpenExtension(ext);
            }
          }}
          className="cursor-pointer rounded-[18px] border px-3.5 py-3 transition-colors"
          style={{
            borderColor: isOpen ? "var(--accent)" : "var(--line)",
            background: isOpen ? "var(--accent-soft)" : "var(--glass-soft)",
            opacity: ext.error || active || !isInstalled(ext) ? 1 : 0.6,
          }}
        >
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="flex h-10 w-10 flex-none items-center justify-center rounded-[13px] text-[15px] font-[650]"
              style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
            >
              {ext.name.trim().charAt(0).toUpperCase() || "?"}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate text-[13.5px] font-[620] text-ink">{ext.name}</span>
                {ext.official && (
                  <span
                    className="flex-none rounded-full px-2 py-0.5 text-[9.5px] font-[650] tracking-wide"
                    style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                  >
                    OFFICIAL
                  </span>
                )}
                {ext.error && (
                  <TriangleAlert size={13} className="flex-none text-accent" aria-label="Did not load" />
                )}
              </span>
              <span className="mt-0.5 block text-[11.5px] leading-snug text-ink2">
                {ext.error ? "Did not load" : ext.description || contributionSummary(ext)}
              </span>
              <span className="mt-0.5 block truncate text-[11px] text-ink3">
                {ext.publisher ?? "Unknown publisher"}
                {ext.version ? ` · v${ext.version}` : ""}
                {ext.error
                  ? ""
                  : !isInstalled(ext)
                    ? " · not installed"
                    : active
                      ? " · installed"
                      : " · disabled"}
              </span>
            </span>
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="soft-scroll h-full overflow-y-auto px-4 pb-5">
      <p className="text-[12px] leading-relaxed text-ink2">
        Themes, fonts, snippets and language packs from a manifest. No
        extension code runs, so speed and security stay yours. Click an
        extension to open its page, where you install, disable and
        choose from it.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="field flex min-w-[140px] flex-1 items-center gap-2 !py-2">
          <Search size={14} className="flex-none text-ink3" />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Search extensions"
            aria-label="Search extensions"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-ink3"
          />
        </label>
        <button type="button" className="btn-quiet !px-3" onClick={props.onRefresh} disabled={props.loading} title="Refresh" aria-label="Refresh extensions">
          <RefreshCw size={13.5} className={props.loading ? "animate-spin" : ""} />
        </button>
        <button type="button" className="btn-quiet !px-3" onClick={props.onOpenFolder} disabled={!props.desktop} title="Open extensions folder" aria-label="Open extensions folder">
          <FolderOpen size={13.5} />
        </button>
      </div>

      {!props.desktop && (
        <p className="mt-3 rounded-2xl bg-glass-soft px-4 py-3 text-[12.5px] text-ink2">
          Extensions need the Velora desktop app. Run{" "}
          <code>npm run tauri dev</code> and the official extensions will
          be here.
        </p>
      )}
      {props.error && (
        <p className="mt-3 flex items-start gap-2 rounded-2xl bg-glass-soft px-4 py-3 text-[12.5px] text-ink2">
          <TriangleAlert size={14} className="mt-0.5 flex-none text-accent" />
          {props.error}
        </p>
      )}

      <p className="eyebrow mt-5 mb-2">Installed</p>
      {installed.length === 0 ? (
        <p className="rounded-2xl bg-glass-soft px-4 py-3 text-[12.5px] text-ink2">
          {filter ? `No installed extension matches "${filter}".` : "Nothing installed yet. Official extensions are below."}
        </p>
      ) : (
        <ul className="space-y-2">{installed.map(rowFor)}</ul>
      )}

      <p className="eyebrow mt-5 mb-2">Available</p>
      {available.length === 0 ? (
        <p className="rounded-2xl bg-glass-soft px-4 py-3 text-[12.5px] text-ink2">
          Every official extension is installed. The online marketplace is
          not built yet, so there is nothing else to download today - and
          Velora will not pretend otherwise.
        </p>
      ) : (
        <ul className="space-y-2">{available.map(rowFor)}</ul>
      )}

      <div className="mt-4 rounded-[20px] border border-line px-4 py-4">
        <p className="eyebrow">Publish by request</p>
        <p className="mt-2 text-[12px] leading-relaxed text-ink2">
          Only ARQYON Tech publishes official Velora extensions. If you
          have built one and want it published, request it through a
          GitHub issue on the Velora repository and it will be reviewed
          before anything ships. There is no self-serve marketplace yet.
        </p>
        <button type="button" className="btn-quiet mt-3" onClick={props.onPublishRequest}>
          Request publishing on GitHub
        </button>
        <p className="mt-3 text-[11.5px] leading-relaxed text-ink3">
          For your own machine, open the extensions folder, drop in a
          folder containing <code>velora-extension.json</code>, then
          Refresh. It works locally and is published nowhere. The format,
          with a complete example, is in <code>docs/extensions.md</code>.
        </p>
      </div>
    </div>
  );
}
