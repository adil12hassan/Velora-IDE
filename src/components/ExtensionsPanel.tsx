import { Blocks, FolderOpen, RefreshCw, ShieldCheck, TriangleAlert, X } from "lucide-react";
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
 */
export function ExtensionsPanel(props: ExtensionsPanelProps) {
  const { extensions, settings } = props;
  const disabled = settings.disabledExtensions;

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

  return (
    <div className="scrim anim-fade fixed inset-0 z-[55] flex items-center justify-center p-6">
      <section className="glass-island anim-sheet flex max-h-[86vh] w-full max-w-[640px] flex-col overflow-hidden rounded-[32px]">
        <header className="flex flex-none items-start justify-between gap-3 px-6 pt-6 pb-4">
          <div>
            <h2 className="font-display flex items-center gap-2 text-[20px] font-[560] text-ink">
              <Blocks size={18} className="text-accent" /> Extensions
            </h2>
            <p className="mt-1 max-w-[480px] text-[12.5px] leading-relaxed text-ink2">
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

        <div className="flex flex-none flex-wrap gap-2 px-6 pb-4">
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
          <div className="flex flex-col gap-3">
            {extensions.map((ext) => {
              const enabled = Boolean(ext.id) && !disabled.includes(ext.id ?? "");
              return (
                <article
                  key={`${ext.source}-${ext.folder}`}
                  className="rounded-[22px] border border-line bg-glass-soft px-4.5 py-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-[14.5px] font-[620] text-ink">
                        {ext.name}
                        {ext.official && (
                          <span className="ml-2 rounded-full px-2 py-0.5 align-middle text-[10px] font-[650] tracking-wide" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                            OFFICIAL
                          </span>
                        )}
                      </h3>
                      <p className="mt-0.5 text-[11.5px] text-ink3">
                        {ext.publisher ?? "Unknown publisher"}
                        {ext.version ? ` · v${ext.version}` : ""}
                        {ext.source === "user" ? ` · folder ${ext.folder}` : " · built in"}
                      </p>
                    </div>
                    {ext.id && !ext.error && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                        aria-label={`${enabled ? "Disable" : "Enable"} ${ext.name}`}
                        onClick={() => toggle(ext)}
                        className="relative h-6 w-11 flex-none rounded-full transition-colors"
                        style={{ background: enabled ? "var(--accent)" : "var(--line)" }}
                      >
                        <span
                          className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all"
                          style={{ left: enabled ? 22 : 2 }}
                        />
                      </button>
                    )}
                  </div>
                  {ext.description && (
                    <p className="mt-2 text-[12.5px] leading-relaxed text-ink2">{ext.description}</p>
                  )}
                  {ext.error ? (
                    <p className="mt-2 flex items-start gap-2 text-[12.5px] text-ink2">
                      <TriangleAlert size={14} className="mt-0.5 flex-none text-accent" />
                      This extension did not load: {ext.error}
                    </p>
                  ) : (
                    <>
                      <p className="mt-2 text-[11.5px] text-ink3">{contributionSummary(ext)}</p>
                      <p className="mt-1 flex items-center gap-1.5 text-[11.5px] text-ink3">
                        <ShieldCheck size={12.5} className="text-accent" />
                        {ext.permissions.length === 0
                          ? "Permissions: none. It only declares data."
                          : `Declares: ${ext.permissions.join(", ")}. Nothing is granted to declarative extensions.`}
                      </p>
                      {enabled && ext.themes.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {ext.themes.map((theme) => (
                            <button
                              key={theme.id}
                              type="button"
                              className="btn-quiet"
                              onClick={() => useTheme(ext, theme.id)}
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
              );
            })}
          </div>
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
