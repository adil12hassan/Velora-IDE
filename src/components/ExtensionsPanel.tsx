import { useMemo, useState } from "react";
import { Blocks, FolderOpen, RefreshCw, Search, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { contributionSummary } from "../lib/extensions";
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
  onClose: () => void;
}

/**
 * Extensions, honestly: declarative contributions only. Nothing here
 * runs code, there is no marketplace and no ratings - official
 * extensions ship with Velora, yours arrive by folder.
 *
 * Layout follows the familiar installed-extensions structure: a
 * filter, a compact list, and details for the selected extension
 * below it, in Velora's own glass design.
 */
export function ExtensionsPanel(props: ExtensionsPanelProps) {
  const { extensions, settings } = props;
  const disabled = settings.disabledExtensions;
  const [filter, setFilter] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const keyOf = (ext: ExtensionInfo) => `${ext.source}-${ext.folder}`;
  const isEnabled = (ext: ExtensionInfo) =>
    Boolean(ext.id) && !disabled.includes(ext.id ?? "");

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

  const selected =
    visible.find((ext) => keyOf(ext) === selectedKey) ?? visible[0] ?? null;

  const toggle = (ext: ExtensionInfo) => {
    if (!ext.id) return;
    const next = disabled.includes(ext.id)
      ? disabled.filter((id) => id !== ext.id)
      : [...disabled, ext.id];
    const themeStillEnabled =
      settings.extensionTheme &&
      extensions.some(
        (e) =>
          e.id &&
          !next.includes(e.id) &&
          e.themes.some((t) => t.id === settings.extensionTheme?.id),
      );
    props.onChange({
      ...settings,
      disabledExtensions: next,
      extensionTheme: themeStillEnabled ? settings.extensionTheme : null,
    });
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

  const switchFor = (ext: ExtensionInfo) => {
    if (!ext.id || ext.error) return null;
    const enabled = isEnabled(ext);
    return (
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={`${enabled ? "Disable" : "Enable"} ${ext.name}`}
        onClick={(event) => {
          event.stopPropagation();
          toggle(ext);
        }}
        className="relative h-6 w-11 flex-none rounded-full transition-colors"
        style={{ background: enabled ? "var(--accent)" : "var(--line)" }}
      >
        <span
          className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all"
          style={{ left: enabled ? 22 : 2 }}
        />
      </button>
    );
  };

  return (
    <div className="scrim anim-fade fixed inset-0 z-[55] flex items-center justify-center p-6">
      <section className="glass-island anim-sheet flex max-h-[86vh] w-full max-w-[680px] flex-col overflow-hidden rounded-[32px]">
        <header className="flex flex-none items-start justify-between gap-3 px-6 pt-6 pb-4">
          <div>
            <h2 className="font-display flex items-center gap-2 text-[20px] font-[560] text-ink">
              <Blocks size={18} className="text-accent" /> Extensions
            </h2>
            <p className="mt-1 max-w-[500px] text-[12.5px] leading-relaxed text-ink2">
              Themes, snippets and language packs from a manifest. No
              extension code runs, so speed and security stay yours.
              Code extensions come later, in a separate process with
              permissions you approve.
            </p>
          </div>
          <button type="button" className="icon-btn flex-none" aria-label="Close extensions" onClick={props.onClose}>
            <X size={15} />
          </button>
        </header>

        <div className="flex flex-none flex-wrap items-center gap-2 px-6 pb-4">
          <label className="field flex min-w-[180px] flex-1 items-center gap-2 !py-2">
            <Search size={14} className="flex-none text-ink3" />
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter installed extensions"
              aria-label="Filter installed extensions"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink3"
            />
          </label>
          <button type="button" className="btn-quiet" onClick={props.onRefresh} disabled={props.loading}>
            <RefreshCw size={13.5} className={props.loading ? "animate-spin" : ""} /> Refresh
          </button>
          <button type="button" className="btn-quiet" onClick={props.onOpenFolder} disabled={!props.desktop}>
            <FolderOpen size={13.5} /> Open extensions folder
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
          {!props.desktop && (
            <p className="rounded-2xl bg-glass-soft px-4 py-3 text-[12.5px] text-ink2">
              Extensions need the Velora desktop app. Run{" "}
              <code>npm run tauri dev</code> and the official extensions
              will be here.
            </p>
          )}
          {props.error && (
            <p className="mb-3 flex items-start gap-2 rounded-2xl bg-glass-soft px-4 py-3 text-[12.5px] text-ink2">
              <TriangleAlert size={14} className="mt-0.5 flex-none text-accent" />
              {props.error}
            </p>
          )}

          <p className="eyebrow mb-2">Installed</p>
          {visible.length === 0 ? (
            <p className="rounded-2xl bg-glass-soft px-4 py-3 text-[12.5px] text-ink2">
              No installed extension matches "{filter}".
            </p>
          ) : (
            <ul className="overflow-hidden rounded-[22px] border border-line">
              {visible.map((ext) => {
                const enabled = isEnabled(ext);
                const active = selected !== null && keyOf(ext) === keyOf(selected);
                return (
                  <li key={keyOf(ext)}>
                    <button
                      type="button"
                      onClick={() => setSelectedKey(keyOf(ext))}
                      aria-pressed={active}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors"
                      style={{
                        background: active ? "var(--accent-soft)" : "transparent",
                        opacity: ext.error || enabled ? 1 : 0.55,
                      }}
                    >
                      <span
                        aria-hidden
                        className="flex h-10 w-10 flex-none items-center justify-center rounded-[13px] text-[15px] font-[650]"
                        style={{ background: "var(--glass-soft, var(--accent-soft))", color: "var(--accent)" }}
                      >
                        {ext.name.trim().charAt(0).toUpperCase() || "?"}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-[14px] font-[620] text-ink">{ext.name}</span>
                          {ext.official && (
                            <span className="flex-none rounded-full px-2 py-0.5 text-[10px] font-[650] tracking-wide" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                              OFFICIAL
                            </span>
                          )}
                          {ext.error && (
                            <TriangleAlert size={13} className="flex-none text-accent" aria-label="Did not load" />
                          )}
                        </span>
                        <span className="mt-0.5 block truncate text-[12px] text-ink2">
                          {ext.error ? "Did not load" : ext.description ?? contributionSummary(ext)}
                        </span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-ink3">
                          {ext.publisher ?? "Unknown publisher"}
                          {ext.version ? ` · v${ext.version}` : ""}
                          {!ext.error && !enabled ? " · disabled" : ""}
                        </span>
                      </span>
                      {switchFor(ext)}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {selected && (
            <article className="mt-4 rounded-[22px] border border-line bg-glass-soft px-4.5 py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-[15px] font-[620] text-ink">{selected.name}</h3>
                  <p className="mt-0.5 text-[11.5px] text-ink3">
                    {selected.publisher ?? "Unknown publisher"}
                    {selected.version ? ` · v${selected.version}` : ""}
                    {selected.source === "user" ? ` · folder ${selected.folder}` : " · built in"}
                    {selected.id ? ` · ${selected.id}` : ""}
                  </p>
                </div>
                {switchFor(selected)}
              </div>
              {selected.description && (
                <p className="mt-2 text-[12.5px] leading-relaxed text-ink2">{selected.description}</p>
              )}
              {selected.error ? (
                <p className="mt-2 flex items-start gap-2 text-[12.5px] text-ink2">
                  <TriangleAlert size={14} className="mt-0.5 flex-none text-accent" />
                  This extension did not load: {selected.error}
                </p>
              ) : (
                <>
                  <p className="mt-2 text-[11.5px] text-ink3">{contributionSummary(selected)}</p>
                  <p className="mt-1 flex items-center gap-1.5 text-[11.5px] text-ink3">
                    <ShieldCheck size={12.5} className="text-accent" />
                    {selected.permissions.length === 0
                      ? "Permissions: none. It only declares data."
                      : `Declares: ${selected.permissions.join(", ")}. Nothing is granted to declarative extensions.`}
                  </p>
                  {isEnabled(selected) && selected.themes.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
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
                  )}
                </>
              )}
            </article>
          )}

          <p className="mt-4 text-[12px] leading-relaxed text-ink3">
            Add your own: open the extensions folder, drop in a folder
            containing <code>velora-extension.json</code>, then Refresh.
            The format, with a complete example, is in{" "}
            <code>docs/extensions.md</code>. Installing from a zip or a
            marketplace is not built yet, and Velora will not pretend
            otherwise.
          </p>
        </div>
      </section>
    </div>
  );
}
