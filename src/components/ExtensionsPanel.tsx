import { useEffect, useMemo, useState } from "react";
import {
  Blocks,
  Download,
  FolderOpen,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { contributionSummary, extensionActive } from "../lib/extensions";
import { loadAllCodeFonts } from "../lib/fonts";
import type { ExtensionInfo, Settings } from "../lib/types";

interface ExtensionsPanelProps {
  extensions: ExtensionInfo[];
  loading: boolean;
  error: string | null;
  desktop: boolean;
  settings: Settings;
  onChange: (settings: Settings) => void;
  onRefresh: () => void;
  onOpenFolder: () => void;
  onUninstallUser: (ext: ExtensionInfo) => Promise<void>;
  onPublishRequest: () => void;
}

/**
 * Extension management in the sidebar, the way people expect from an
 * IDE, in Velora's own glass design.
 *
 * Honest limits, said in the panel itself: there is no online
 * marketplace yet, no download counts and no ratings. Official
 * ARQYON Tech extensions ship with Velora and can be installed,
 * disabled and uninstalled here. Publishing is official-only, by
 * request. A folder you drop into the extensions folder works
 * locally on your machine; it is not published anywhere.
 */
export function ExtensionsPanel(props: ExtensionsPanelProps) {
  const { extensions, settings } = props;
  const disabled = settings.disabledExtensions;
  const uninstalled = settings.uninstalledExtensions;
  const [filter, setFilter] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [confirmUninstall, setConfirmUninstall] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const keyOf = (ext: ExtensionInfo) => `${ext.source}-${ext.folder}`;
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
  const selected =
    visible.find((ext) => keyOf(ext) === selectedKey) ??
    installed[0] ??
    available[0] ??
    null;
  const selectedId = selected?.id ?? null;
  const selectedHasFonts = Boolean(selected?.fonts.length);
  const selectedActive = selected ? isActive(selected) : false;

  // Font preview lines in the Fonts extension details need the files;
  // they load when that extension is selected, never at launch.
  useEffect(() => {
    if (selectedHasFonts && selectedActive) void loadAllCodeFonts();
  }, [selectedId, selectedHasFonts, selectedActive]);

  /** Settings after removing an extension's live contributions. */
  const withoutContributions = (
    nextDisabled: string[],
    nextUninstalled: string[],
  ): Settings => {
    const themeStillActive =
      settings.extensionTheme &&
      extensions.some(
        (e) =>
          e.id &&
          extensionActive(e.id, nextDisabled, nextUninstalled) &&
          e.themes.some((t) => t.id === settings.extensionTheme?.id),
      );
    return {
      ...settings,
      disabledExtensions: nextDisabled,
      uninstalledExtensions: nextUninstalled,
      extensionTheme: themeStillActive ? settings.extensionTheme : null,
    };
  };

  const install = (ext: ExtensionInfo) => {
    if (!ext.id) return;
    props.onChange({
      ...settings,
      uninstalledExtensions: uninstalled.filter((id) => id !== ext.id),
      disabledExtensions: disabled.filter((id) => id !== ext.id),
    });
  };

  const setEnabled = (ext: ExtensionInfo, enable: boolean) => {
    if (!ext.id) return;
    const nextDisabled = enable
      ? disabled.filter((id) => id !== ext.id)
      : [...disabled, ext.id];
    props.onChange(withoutContributions(nextDisabled, uninstalled));
  };

  const uninstall = async (ext: ExtensionInfo) => {
    if (!ext.id) return;
    if (ext.source === "user") {
      setBusy(true);
      try {
        await props.onUninstallUser(ext);
        props.onChange(
          withoutContributions(
            disabled.filter((id) => id !== ext.id),
            uninstalled,
          ),
        );
      } finally {
        setBusy(false);
        setConfirmUninstall(null);
      }
      return;
    }
    // Built-in official extension: it leaves the installed list and
    // its contributions stop. Its files ship with the app, so Velora
    // does not pretend anything was deleted from disk.
    props.onChange(
      withoutContributions(
        disabled.filter((id) => id !== ext.id),
        [...uninstalled, ext.id],
      ),
    );
    setConfirmUninstall(null);
  };

  const useTheme = (ext: ExtensionInfo, themeId: string) => {
    const theme = ext.themes.find((t) => t.id === themeId);
    if (!theme) return;
    props.onChange({
      ...settings,
      accent: "custom",
      customAccent: theme.colors.accent,
      customBackground: theme.colors.background,
      customText: theme.colors.text,
      customSurface: theme.colors.surface,
      extensionTheme: { id: theme.id, label: theme.label, ...theme.colors },
    });
  };

  const actionsFor = (ext: ExtensionInfo) => {
    if (!ext.id || ext.error) return null;
    if (!isInstalled(ext)) {
      return (
        <button
          type="button"
          className="btn-primary !px-3.5 !py-1.5 text-[12px]"
          onClick={(event) => {
            event.stopPropagation();
            install(ext);
          }}
        >
          <Download size={13} /> Install
        </button>
      );
    }
    const active = isActive(ext);
    const confirming = confirmUninstall === keyOf(ext);
    return (
      <span className="flex flex-none flex-wrap items-center gap-1.5">
        <button
          type="button"
          className="btn-quiet !px-3 !py-1.5 text-[12px]"
          onClick={(event) => {
            event.stopPropagation();
            setEnabled(ext, !active);
          }}
        >
          {active ? "Disable" : "Enable"}
        </button>
        <button
          type="button"
          className="btn-quiet !px-3 !py-1.5 text-[12px]"
          disabled={busy}
          onClick={(event) => {
            event.stopPropagation();
            if (confirming) void uninstall(ext);
            else setConfirmUninstall(keyOf(ext));
          }}
        >
          <Trash2 size={13} /> {confirming ? "Uninstall?" : "Uninstall"}
        </button>
      </span>
    );
  };

  const rowFor = (ext: ExtensionInfo) => {
    const active = isActive(ext);
    const isSelected = selected !== null && keyOf(ext) === keyOf(selected);
    return (
      <li key={keyOf(ext)}>
        <div
          role="button"
          tabIndex={0}
          aria-pressed={isSelected}
          onClick={() => setSelectedKey(keyOf(ext))}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setSelectedKey(keyOf(ext));
            }
          }}
          className="cursor-pointer rounded-[18px] border px-3.5 py-3 transition-colors"
          style={{
            borderColor: isSelected ? "var(--accent)" : "var(--line)",
            background: isSelected ? "var(--accent-soft)" : "var(--glass-soft)",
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
                      ? ""
                      : " · disabled"}
              </span>
            </span>
          </div>
          <div className="mt-2.5 flex justify-end">{actionsFor(ext)}</div>
        </div>
      </li>
    );
  };

  return (
    <div className="soft-scroll h-full overflow-y-auto px-4 pb-5">
      <p className="text-[12px] leading-relaxed text-ink2">
        Themes, fonts, snippets and language packs from a manifest. No
        extension code runs, so speed and security stay yours.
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

      {selected && (
        <article className="mt-4 rounded-[20px] border border-line bg-glass-soft px-4 py-4">
          <h3 className="flex items-center gap-2 text-[14.5px] font-[620] text-ink">
            <Blocks size={15} className="text-accent" /> {selected.name}
          </h3>
          <p className="mt-0.5 text-[11px] text-ink3">
            {selected.publisher ?? "Unknown publisher"}
            {selected.version ? ` · v${selected.version}` : ""}
            {selected.source === "user" ? ` · folder ${selected.folder}` : " · built in"}
            {selected.id ? ` · ${selected.id}` : ""}
          </p>
          {selected.description && (
            <p className="mt-2 text-[12px] leading-relaxed text-ink2">{selected.description}</p>
          )}
          {selected.error ? (
            <p className="mt-2 flex items-start gap-2 text-[12px] text-ink2">
              <TriangleAlert size={14} className="mt-0.5 flex-none text-accent" />
              This extension did not load: {selected.error}
            </p>
          ) : (
            <>
              <p className="mt-2 text-[11.5px] text-ink3">{contributionSummary(selected)}</p>
              <p className="mt-1 flex items-center gap-1.5 text-[11.5px] text-ink3">
                <ShieldCheck size={12.5} className="flex-none text-accent" />
                {selected.permissions.length === 0
                  ? "Permissions: none. It only declares data."
                  : `Declares: ${selected.permissions.join(", ")}. Nothing is granted to declarative extensions.`}
              </p>
              {selected.source === "builtin" && isInstalled(selected) && (
                <p className="mt-1 text-[11.5px] text-ink3">
                  Uninstalling a built-in extension removes it from Installed
                  and stops its contributions. Its files ship with the app,
                  so nothing is deleted from disk, and you can install it
                  again from Available.
                </p>
              )}
              {selected.source === "user" && (
                <p className="mt-1 text-[11.5px] text-ink3">
                  Uninstalling sends this extension folder to the Recycle Bin.
                </p>
              )}

              {isActive(selected) && selected.themes.length > 0 && (
                <div className="mt-3">
                  <p className="eyebrow mb-2">Themes</p>
                  <div className="flex flex-wrap gap-2">
                    {selected.themes.map((theme) => (
                      <button
                        key={theme.id}
                        type="button"
                        className="btn-quiet"
                        onClick={() => useTheme(selected, theme.id)}
                      >
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-line"
                          style={{ background: `linear-gradient(135deg, ${theme.colors.accent}, ${theme.colors.background})` }}
                        />
                        {settings.extensionTheme?.id === theme.id
                          ? `${theme.label} in use`
                          : `Use ${theme.label}`}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {isActive(selected) && selected.fonts.length > 0 && (
                <div className="mt-3">
                  <p className="eyebrow mb-2">Code fonts</p>
                  <div className="space-y-2">
                    {selected.fonts.map((font) => {
                      const on = settings.codeFont === font.id;
                      return (
                        <button
                          key={font.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => props.onChange({ ...settings, codeFont: font.id })}
                          className="w-full rounded-2xl border px-3.5 py-2.5 text-left transition-colors"
                          style={{
                            borderColor: on ? "var(--accent)" : "var(--line)",
                            background: on ? "var(--accent-soft)" : "transparent",
                          }}
                        >
                          <span className="flex items-baseline justify-between gap-3">
                            <span className="text-[12.5px] font-[620] text-ink">
                              {font.label}
                              {on ? " · in use" : ""}
                            </span>
                            <span className="text-[10.5px] text-ink3">{font.note}</span>
                          </span>
                          <span
                            className="mt-1 block truncate text-[13px] text-ink2"
                            style={{ fontFamily: `"${font.family}", monospace` }}
                          >
                            {"const velora = (a) => a !== null && a >= 0; // 0O1lI"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-[11.5px] text-ink3">
                    The same choice lives in Preferences and in the command
                    palette under Change font.
                  </p>
                </div>
              )}
            </>
          )}
        </article>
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
