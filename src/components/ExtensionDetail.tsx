import { useEffect, useState } from "react";
import {
  Blocks,
  Download,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  contributionSummary,
  extensionActive,
  VS_ICONS_EXTENSION_ID,
} from "../lib/extensions";
import { FileIcon } from "./FileIcon";
import { loadAllCodeFonts } from "../lib/fonts";
import type { ExtensionInfo, Settings } from "../lib/types";

interface ExtensionDetailProps {
  /** Null after a user extension was uninstalled and left the list. */
  extension: ExtensionInfo | null;
  extensions: ExtensionInfo[];
  settings: Settings;
  onChange: (settings: Settings) => void;
  onUninstallUser: (ext: ExtensionInfo) => Promise<void>;
  onClose: () => void;
}

/**
 * One extension, opened in the editor sheet like a file. The sidebar
 * is only the list; everything you do to an extension - Install,
 * Uninstall, Disable, Enable, and choosing what it offers, like
 * Select theme or Select font - happens here.
 *
 * Honest semantics, said on the page: uninstalling a built-in
 * official extension removes it from Installed and stops its
 * contributions, but nothing is deleted from disk because its files
 * ship with the app. Uninstalling your own extension folder sends
 * that folder to the Recycle Bin.
 */
export function ExtensionDetail(props: ExtensionDetailProps) {
  const { extension: ext, extensions, settings } = props;
  const disabled = settings.disabledExtensions;
  const uninstalled = settings.uninstalledExtensions;
  const [confirmUninstall, setConfirmUninstall] = useState(false);
  const [busy, setBusy] = useState(false);

  const installed = ext
    ? ext.source === "user" || !ext.id || !uninstalled.includes(ext.id)
    : false;
  const active = Boolean(
    ext?.id && !ext.error && extensionActive(ext.id, disabled, uninstalled),
  );
  const hasFonts = Boolean(ext?.fonts.length);

  // Font preview lines need the files; they load when the Fonts
  // extension page is open, never at launch.
  useEffect(() => {
    if (hasFonts && active) void loadAllCodeFonts();
  }, [ext?.id, hasFonts, active]);

  if (!ext) {
    return (
      <div className="soft-scroll h-full overflow-y-auto px-8 py-10">
        <div className="mx-auto w-full max-w-2xl">
          <p className="eyebrow">Extension</p>
          <h2 className="font-display mt-3 text-3xl text-ink">
            This extension is no longer here.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-ink2">
            It was uninstalled or its folder was removed, so there is
            nothing left to show. The sidebar list is up to date.
          </p>
          <button type="button" className="btn-primary mt-6" onClick={props.onClose}>
            <X size={14} /> Close this page
          </button>
        </div>
      </div>
    );
  }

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

  const install = () => {
    if (!ext.id) return;
    props.onChange({
      ...settings,
      uninstalledExtensions: uninstalled.filter((id) => id !== ext.id),
      disabledExtensions: disabled.filter((id) => id !== ext.id),
    });
  };

  const setEnabled = (enable: boolean) => {
    if (!ext.id) return;
    const nextDisabled = enable
      ? disabled.filter((id) => id !== ext.id)
      : [...disabled, ext.id];
    props.onChange(withoutContributions(nextDisabled, uninstalled));
  };

  const uninstall = async () => {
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
        setConfirmUninstall(false);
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
    setConfirmUninstall(false);
  };

  const selectTheme = (themeId: string) => {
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

  const stateLabel = ext.error
    ? "Did not load"
    : !installed
      ? "Not installed"
      : active
        ? "Installed"
        : "Installed, disabled";

  return (
    <div className="soft-scroll h-full overflow-y-auto px-8 py-8">
      <div className="mx-auto w-full max-w-2xl">
        <div className="flex items-start gap-4">
          <span
            aria-hidden
            className="flex h-14 w-14 flex-none items-center justify-center rounded-[18px] text-[22px] font-[650]"
            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
          >
            {ext.name.trim().charAt(0).toUpperCase() || "?"}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="flex flex-wrap items-center gap-2.5 text-[22px] font-[650] text-ink">
              {ext.name}
              {ext.official && (
                <span
                  className="rounded-full px-2.5 py-0.5 text-[10px] font-[650] tracking-wide"
                  style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                >
                  OFFICIAL
                </span>
              )}
              <span className="rounded-full border border-line px-2.5 py-0.5 text-[10.5px] font-[600] text-ink2">
                {stateLabel}
              </span>
            </h2>
            <p className="mt-1 text-[12px] text-ink3">
              {ext.publisher ?? "Unknown publisher"}
              {ext.version ? ` · v${ext.version}` : ""}
              {ext.source === "user" ? ` · folder ${ext.folder}` : " · built in"}
              {ext.id ? ` · ${ext.id}` : ""}
            </p>
          </div>
        </div>

        {ext.description && (
          <p className="mt-4 text-[13.5px] leading-relaxed text-ink2">{ext.description}</p>
        )}

        {ext.error ? (
          <p className="mt-4 flex items-start gap-2 rounded-2xl bg-glass-soft px-4 py-3 text-[13px] text-ink2">
            <TriangleAlert size={15} className="mt-0.5 flex-none text-accent" />
            This extension did not load: {ext.error}
          </p>
        ) : (
          <>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {!installed ? (
                <button type="button" className="btn-primary" onClick={install}>
                  <Download size={14} /> Install
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn-quiet"
                    onClick={() => setEnabled(!active)}
                  >
                    {active ? "Disable" : "Enable"}
                  </button>
                  <button
                    type="button"
                    className="btn-quiet"
                    disabled={busy}
                    onClick={() => {
                      if (confirmUninstall) void uninstall();
                      else setConfirmUninstall(true);
                    }}
                  >
                    <Trash2 size={14} /> {confirmUninstall ? "Uninstall?" : "Uninstall"}
                  </button>
                  {confirmUninstall && (
                    <button
                      type="button"
                      className="btn-quiet"
                      onClick={() => setConfirmUninstall(false)}
                    >
                      Keep it
                    </button>
                  )}
                </>
              )}
            </div>

            {ext.source === "builtin" && installed && (
              <p className="mt-3 text-[12px] leading-relaxed text-ink3">
                Uninstalling a built-in extension removes it from Installed
                and stops its contributions. Its files ship with the app,
                so nothing is deleted from disk, and you can install it
                again from Available in the sidebar.
              </p>
            )}
            {ext.source === "user" && (
              <p className="mt-3 text-[12px] leading-relaxed text-ink3">
                Uninstalling sends this extension folder to the Recycle Bin.
              </p>
            )}
            {installed && !active && (
              <p className="mt-3 text-[12px] leading-relaxed text-ink3">
                This extension is disabled, so what it offers is off.
                Enable it to choose from it again.
              </p>
            )}

            <div className="mt-6 rounded-[20px] border border-line bg-glass-soft px-5 py-4">
              <p className="flex items-center gap-2 text-[13px] font-[620] text-ink">
                <Blocks size={15} className="text-accent" /> What it adds
              </p>
              <p className="mt-1.5 text-[12.5px] text-ink2">{contributionSummary(ext)}</p>
              <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink3">
                <ShieldCheck size={13} className="flex-none text-accent" />
                {ext.permissions.length === 0
                  ? "Permissions: none. It only declares data, and no extension code runs."
                  : `Declares: ${ext.permissions.join(", ")}. Nothing is granted to declarative extensions.`}
              </p>

              {ext.snippets.length > 0 && (
                <div className="mt-4">
                  <p className="eyebrow mb-2">Snippets</p>
                  <ul className="space-y-1.5 text-[12.5px] text-ink2">
                    {ext.snippets.map((group) => (
                      <li key={group.language}>
                        <span className="font-[600] text-ink">{group.language}</span>
                        {" - "}
                        {group.items.map((item) => item.prefix).join(", ")}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[11.5px] text-ink3">
                    Type a prefix in the editor and pick it from the
                    suggestions. Nothing to select here.
                  </p>
                </div>
              )}

              {ext.fileIcons.length > 0 && (
                <div className="mt-4">
                  <p className="eyebrow mb-2">File icons</p>
                  <ul className="space-y-1.5 text-[12.5px] text-ink2">
                    {ext.fileIcons.map((pack) => (
                      <li key={pack.id}>
                        <span className="font-[600] text-ink">{pack.label}</span>
                        {pack.note ? ` - ${pack.note}` : ""}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 flex items-center gap-1.5" aria-hidden>
                    {["App.tsx", "main.rs", "README.md", "package.json"].map(
                      (name) => (
                        <FileIcon key={name} name={name} size={18} />
                      ),
                    )}
                    <FileIcon name="src" kind="directory" size={18} />
                    <FileIcon name="node_modules" kind="directory" size={18} />
                  </p>
                  <p className="mt-2 text-[11.5px] leading-relaxed text-ink3">
                    Applied in the Explorer, on document pills and in the
                    file palette while this extension is enabled. Disable
                    or uninstall it and Velora returns to its letter
                    chips and dots at once, with no restart.
                  </p>
                  {ext.id === VS_ICONS_EXTENSION_ID && (
                    <p className="mt-2 text-[11.5px] leading-relaxed text-ink3">
                      Icons from the vscode-icons project, licensed
                      CC BY-SA 4.0; branded icons remain their
                      owners' copyright. Source:{" "}
                      https://github.com/vscode-icons/vscode-icons -
                      full credit and licence in docs/icon-licences.md.
                    </p>
                  )}
                </div>
              )}

              {ext.languages.length > 0 && (
                <div className="mt-4">
                  <p className="eyebrow mb-2">File types</p>
                  <ul className="space-y-1.5 text-[12.5px] text-ink2">
                    {ext.languages.map((language) => (
                      <li key={language.id}>
                        {language.extensions.map((e) => `.${e}`).join(", ")}
                        {" open as "}
                        <span className="font-[600] text-ink">{language.id}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[11.5px] text-ink3">
                    Applied automatically while this extension is enabled.
                    Nothing to select here.
                  </p>
                </div>
              )}
            </div>

            {active && ext.themes.length > 0 && (
              <div className="mt-6">
                <p className="eyebrow mb-2.5">Themes</p>
                <div className="space-y-2">
                  {ext.themes.map((theme) => {
                    const on = settings.extensionTheme?.id === theme.id;
                    return (
                      <div
                        key={theme.id}
                        className="flex items-center gap-3 rounded-2xl border px-4 py-3"
                        style={{
                          borderColor: on ? "var(--accent)" : "var(--line)",
                          background: on ? "var(--accent-soft)" : "transparent",
                        }}
                      >
                        <span
                          aria-hidden
                          className="h-8 w-8 flex-none rounded-full border border-line"
                          style={{
                            background: `linear-gradient(135deg, ${theme.colors.accent}, ${theme.colors.background})`,
                          }}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] font-[620] text-ink">
                            {theme.label}
                            {on ? " · in use" : ""}
                          </span>
                          <span className="block text-[11.5px] text-ink3">
                            Accent {theme.colors.accent} on {theme.colors.background}
                          </span>
                        </span>
                        <button
                          type="button"
                          className={on ? "btn-quiet" : "btn-primary !px-4 !py-2 text-[12.5px]"}
                          disabled={on}
                          onClick={() => selectTheme(theme.id)}
                        >
                          {on ? "Selected" : "Select theme"}
                        </button>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2.5 text-[11.5px] text-ink3">
                  The same choice lives in Preferences and in the command
                  palette under Change theme.
                </p>
              </div>
            )}

            {active && ext.fonts.length > 0 && (
              <div className="mt-6">
                <p className="eyebrow mb-2.5">Code fonts</p>
                <div className="space-y-2">
                  {ext.fonts.map((font) => {
                    const on = settings.codeFont === font.id;
                    return (
                      <div
                        key={font.id}
                        className="rounded-2xl border px-4 py-3"
                        style={{
                          borderColor: on ? "var(--accent)" : "var(--line)",
                          background: on ? "var(--accent-soft)" : "transparent",
                        }}
                      >
                        <div className="flex items-center gap-3">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13.5px] font-[620] text-ink">
                              {font.label}
                              {on ? " · in use" : ""}
                            </span>
                            <span className="block text-[11.5px] text-ink3">{font.note}</span>
                          </span>
                          <button
                            type="button"
                            className={on ? "btn-quiet" : "btn-primary !px-4 !py-2 text-[12.5px]"}
                            disabled={on}
                            onClick={() => props.onChange({ ...settings, codeFont: font.id })}
                          >
                            {on ? "Selected" : "Select font"}
                          </button>
                        </div>
                        <span
                          className="mt-2 block truncate text-[14px] text-ink2"
                          style={{ fontFamily: `"${font.family}", monospace` }}
                        >
                          {"const velora = (a) => a !== null && a >= 0; // 0O1lI"}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2.5 text-[11.5px] text-ink3">
                  The same choice lives in Preferences and in the command
                  palette under Change font.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
