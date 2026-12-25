import { useEffect } from "react";
import { Check, Moon, X } from "lucide-react";
import { bundledFontsAvailable, CODE_FONTS, codeFontLabel, loadAllCodeFonts } from "../lib/fonts";
import type { Accent, CoreInfo, Settings } from "../lib/types";
import { VeloraMark } from "./Logo";

interface SettingsSheetProps {
  settings: Settings;
  core: CoreInfo | null;
  desktop: boolean;
  onChange: (settings: Settings) => void;
  onClose: () => void;
}

const ACCENTS: { id: Accent; name: string; swatch: string }[] = [
  { id: "iris", name: "Iris", swatch: "linear-gradient(135deg,#c4b5fd,#7c6cf0)" },
  { id: "champagne", name: "Champagne", swatch: "linear-gradient(135deg,#f4dcb0,#d9a84e)" },
  { id: "jade", name: "Jade", swatch: "linear-gradient(135deg,#a8e8d8,#2fae93)" },
  { id: "rose", name: "Rose", swatch: "linear-gradient(135deg,#f6c8d4,#e07a99)" },
];

/**
 * Preferences as a sheet that rises over the canvas. Every control here
 * changes something real and persists immediately - there are no decorative
 * toggles in Velora.
 */
export function SettingsSheet({
  settings,
  core,
  desktop,
  onChange,
  onClose,
}: SettingsSheetProps) {
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    onChange({ ...settings, [key]: value });

  // Preview lines need every bundled font; they load when
  // Preferences opens, never at launch.
  const fontsAvailable = bundledFontsAvailable(settings);
  useEffect(() => {
    if (fontsAvailable) void loadAllCodeFonts();
  }, [fontsAvailable]);

  return (
    <div
      className="scrim anim-fade fixed inset-0 z-50 flex items-center justify-center p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="glass-island anim-sheet soft-scroll max-h-[88vh] w-full max-w-[560px] overflow-y-auto rounded-[32px]">
        <header className="flex items-start justify-between px-7 pt-6 pb-2">
          <div>
            <p className="eyebrow">Velora</p>
            <h2
              className="font-display mt-1.5 text-ink"
              style={{ fontSize: 30, fontWeight: 540, letterSpacing: "-0.01em" }}
            >
              Preferences
            </h2>
          </div>
          <button type="button" className="icon-btn border border-line bg-glass-soft" onClick={onClose} aria-label="Close preferences">
            <X size={15} />
          </button>
        </header>

        <div className="px-7 pb-7">
          <section className="mt-4">
            <p className="eyebrow">Light</p>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <ThemeCard label="Monochrome" hint="Black, white, and your custom colors" icon={<Moon size={15} />} on onClick={() => set("theme", "dark")} preview="linear-gradient(150deg,#343434,#101010)" sheet="#242424" lines={["#ddd", "#999", "#555"]} />
            </div>
          </section>

          <section className="mt-7">
            <p className="eyebrow">Your theme</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {([['Background', 'customBackground'], ['Text', 'customText'], ['Surface', 'customSurface'], ['Accent', 'customAccent']] as const).map(([label, key]) => <label key={key} className="flex items-center justify-between rounded-2xl border border-line bg-glass-soft px-3 py-2.5 text-[12px] text-ink2">{label}<input aria-label={`Theme ${label.toLowerCase()} color`} type="color" value={settings[key]} onChange={(event) => set(key, event.target.value)} className="h-8 w-10 cursor-pointer rounded-lg border-0 bg-transparent" /></label>)}
            </div>
            <div className="mt-3 flex gap-3">
              {ACCENTS.map((accent) => {
                const on = settings.accent === accent.id;
                return (
                  <button
                    key={accent.id}
                    type="button"
                    onClick={() => set("accent", accent.id)}
                    className="flex flex-1 flex-col items-center gap-2 rounded-3xl border px-2 py-3.5 transition-all duration-200"
                    style={{
                      borderColor: on ? "var(--accent)" : "var(--line)",
                      background: on ? "var(--accent-soft)" : "var(--glass-soft)",
                    }}
                    aria-pressed={on}
                  >
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-full"
                      style={{
                        background: accent.swatch,
                        boxShadow: "0 6px 14px -4px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.5)",
                      }}
                    >
                      {on && <Check size={15} strokeWidth={3} color="#fff" />}
                    </span>
                    <span className="text-[11.5px] font-[580] text-ink2">{accent.name}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="mt-7">
            <p className="eyebrow">The editor</p>
            <div className="mt-3 overflow-hidden rounded-3xl border border-line bg-glass-soft">
              <Row label="Interface zoom" hint={`${settings.uiZoom}% · Ctrl+- / Ctrl++ / Ctrl+0`}>
                <div className="flex items-center gap-2"><button type="button" className="btn-quiet !px-3 !py-1" aria-label="Zoom out" onClick={() => set("uiZoom", Math.max(70, settings.uiZoom - 10))}>−</button><span className="min-w-10 text-center text-xs tabular-nums text-ink2">{settings.uiZoom}%</span><button type="button" className="btn-quiet !px-3 !py-1" aria-label="Zoom in" onClick={() => set("uiZoom", Math.min(150, settings.uiZoom + 10))}>+</button><button type="button" className="btn-quiet !px-3 !py-1" onClick={() => set("uiZoom", 100)}>Reset</button></div>
              </Row>
              <Row label="Code size" hint={`${settings.fontSize} pt · ${codeFontLabel(settings)}`}>
                <div className="flex items-center gap-3">
                  <span className="text-[11px] text-ink3">A</span>
                  <input
                    type="range"
                    className="velora-range"
                    min={11}
                    max={22}
                    step={1}
                    value={settings.fontSize}
                    onChange={(event) => set("fontSize", Number(event.target.value))}
                    aria-label="Code size"
                  />
                  <span className="text-[16px] text-ink3">A</span>
                </div>
              </Row>

              <div className="border-b border-line px-5 py-4">
                <p className="text-[13px] font-[580] text-ink">Code font</p>
                <p className="mt-0.5 text-[11.5px] text-ink3">From the official Fonts extension. Applies to the editor and terminal.</p>
                {!fontsAvailable && (
                  <p className="mt-2 rounded-2xl bg-glass-soft px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink2">
                    The Fonts extension is disabled or uninstalled, so Velora is using the built-in JetBrains Mono. Install or enable Fonts in Extensions to choose again. Your own system font below still works.
                  </p>
                )}
                <div className="mt-3 grid grid-cols-1 gap-2">
                  {CODE_FONTS.map((font) => {
                    const on = settings.codeFont === font.id;
                    return (
                      <button key={font.id} type="button" aria-pressed={on} disabled={!fontsAvailable} onClick={() => set("codeFont", font.id)}
                        className="rounded-2xl border px-4 py-3 text-left transition-all duration-200 disabled:opacity-45"
                        style={{ borderColor: on ? "var(--accent)" : "var(--line)", background: on ? "var(--accent-soft)" : "transparent" }}>
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="text-[12.5px] font-[620] text-ink">{font.label}</span>
                          <span className="text-[10.5px] text-ink3">{font.note}</span>
                        </span>
                        <span className="mt-1.5 block truncate text-[13px] text-ink2" style={{ fontFamily: `"${font.family}", monospace` }}>
                          {"const velora = (a) => a !== null && a >= 0; // 0O1lI"}
                        </span>
                      </button>
                    );
                  })}
                  <div className="rounded-2xl border px-4 py-3" style={{ borderColor: settings.codeFont === "custom" ? "var(--accent)" : "var(--line)", background: settings.codeFont === "custom" ? "var(--accent-soft)" : "transparent" }}>
                    <p className="text-[12.5px] font-[620] text-ink">Your own font</p>
                    <p className="mt-0.5 text-[10.5px] text-ink3">A font installed on this computer, by name. Velora cannot bundle it for you.</p>
                    <input className="mt-2 w-full rounded-full border border-line bg-glass-soft px-3 py-2 text-[12px] text-ink" placeholder="e.g. Consolas" value={settings.customCodeFont}
                      onChange={(event) => onChange({ ...settings, customCodeFont: event.target.value, codeFont: "custom" })} aria-label="Custom code font name" />
                  </div>
                </div>
              </div>
              <Row label="Ligatures" hint="Join !=, => and -> into single symbols where the font supports it">
                <Switch on={settings.fontLigatures} onClick={() => set("fontLigatures", !settings.fontLigatures)} label="Ligatures" />
              </Row>
              <Row label="Wrap long lines" hint="Soft-wrap instead of scrolling sideways">
                <Switch on={settings.wordWrap} onClick={() => set("wordWrap", !settings.wordWrap)} label="Wrap long lines" />
              </Row>
              <Row label="Tab size" hint="Spaces per indent, unless the project's .editorconfig says otherwise">
                <div className="flex items-center gap-1.5" role="group" aria-label="Tab size">
                  {[2, 4, 8].map((size) => (
                    <button key={size} type="button" aria-pressed={settings.tabSize === size}
                      className="btn-quiet !px-3 !py-1"
                      style={settings.tabSize === size ? { borderColor: "var(--accent)", background: "var(--accent-soft)" } : undefined}
                      onClick={() => set("tabSize", size)}>
                      {size}
                    </button>
                  ))}
                </div>
              </Row>
              <Row label="Line numbers" hint="Quiet, in the margin">
                <Switch on={settings.lineNumbers} onClick={() => set("lineNumbers", !settings.lineNumbers)} label="Line numbers" />
              </Row>
              <Row label="Minimap" hint="Off by default - Velora prefers the outline">
                <Switch on={settings.minimap} onClick={() => set("minimap", !settings.minimap)} label="Minimap" />
              </Row>
              <Row label="Context card" hint="File facts and outline on the right" last>
                <Switch on={settings.inspector} onClick={() => set("inspector", !settings.inspector)} label="Context card" />
              </Row>
            </div>
          </section>

          <section className="mt-7">
            <p className="eyebrow">Saving</p>
            <div className="mt-3 overflow-hidden rounded-3xl border border-line bg-glass-soft">
              <Row label="Autosave" hint="Recovery copies are always kept separately">
                <select className="rounded-full border border-line bg-glass-soft px-3 py-2 text-[11px] text-ink" value={settings.autoSave} onChange={(event) => set("autoSave", event.target.value as Settings["autoSave"])} aria-label="Autosave mode">
                  <option value="off">Off</option><option value="afterDelay">After a pause</option><option value="onFocusChange">When leaving a document</option><option value="onWindowChange">When leaving Velora</option>
                </select>
              </Row>
              <Row label="Autosave delay" hint="Used after a pause; 200 to 10,000 ms">
                <input className="w-24 rounded-full border border-line bg-glass-soft px-3 py-2 text-right text-[11px] text-ink disabled:opacity-40" type="number" min={200} max={10000} step={100} value={settings.autoSaveDelayMs} disabled={settings.autoSave !== "afterDelay"} onChange={(event) => set("autoSaveDelayMs", Math.min(10000, Math.max(200, Number(event.target.value))))} aria-label="Autosave delay in milliseconds" />
              </Row>
              <Row label="Ask before closing" hint="Otherwise Velora writes recovery copies and closes">
                <Switch on={settings.hotExit === "ask"} onClick={() => set("hotExit", settings.hotExit === "ask" ? "restore" : "ask")} label="Ask before closing" />
              </Row>
              <Row label="Format on manual save" hint="Monaco formatters, and rustfmt for Rust; autosave skips formatting">
                <Switch on={settings.formatOnSave} onClick={() => set("formatOnSave", !settings.formatOnSave)} label="Format on manual save" />
              </Row>
              <Row label="Trim trailing spaces" hint="Remove spaces at the ends of lines when saving">
                <Switch on={settings.trimTrailingWhitespace} onClick={() => set("trimTrailingWhitespace", !settings.trimTrailingWhitespace)} label="Trim trailing spaces" />
              </Row>
              <Row label="Final newline" hint="Add one newline at the end of saved files">
                <Switch on={settings.insertFinalNewline} onClick={() => set("insertFinalNewline", !settings.insertFinalNewline)} label="Final newline" />
              </Row>
              <Row label="Remove extra final newlines" hint="Keep at most one newline at the end" last>
                <Switch on={settings.trimFinalNewlines} onClick={() => set("trimFinalNewlines", !settings.trimFinalNewlines)} label="Remove extra final newlines" />
              </Row>
            </div>
            <div className="mt-3 overflow-hidden rounded-3xl border border-line bg-glass-soft">
              <Row label="Editor to preview sync" hint="Moving through source moves the preview">
                <Switch on={settings.markdownSyncEditorToPreview} onClick={() => set("markdownSyncEditorToPreview", !settings.markdownSyncEditorToPreview)} label="Editor to preview sync" />
              </Row>
              <Row label="Preview to editor sync" hint="Moving through preview moves the source">
                <Switch on={settings.markdownSyncPreviewToEditor} onClick={() => set("markdownSyncPreviewToEditor", !settings.markdownSyncPreviewToEditor)} label="Preview to editor sync" />
              </Row>
              <Row label="Markdown cursor marker" hint="Mark the preview block at the editor cursor">
                <Switch on={settings.markdownCursorMarker} onClick={() => set("markdownCursorMarker", !settings.markdownCursorMarker)} label="Markdown cursor marker" />
              </Row>
              <Row label="HTML preview refresh" hint="Reload local previews after saving files">
                <select className="rounded-full border border-line bg-glass-soft px-3 py-2 text-[11px] text-ink" value={settings.previewRefresh} onChange={(event) => set("previewRefresh", event.target.value as Settings["previewRefresh"])} aria-label="HTML preview refresh policy"><option value="onSave">On save</option><option value="never">Never</option></select>
              </Row>
              <Row label="Terminal colours (TermTint)" hint="Coloured Velora lines in the terminal, on by default. NO_COLOR is respected.">
                <Switch on={settings.terminalColors} onClick={() => set("terminalColors", !settings.terminalColors)} label="Terminal colours" />
              </Row>
              <Row label="Preview request log" hint="Show local preview paths and response codes in Output">
                <Switch on={settings.previewRequestLogs} onClick={() => set("previewRequestLogs", !settings.previewRequestLogs)} label="Preview request log" />
              </Row>
              <Row label="HTML reload client" hint="Reloads local HTML previews and restores scroll position" last>
                <span className="text-[11px] text-ink3">On save</span>
              </Row>
            </div>
          </section>

          <section className="mt-7 flex items-center gap-4 rounded-3xl border border-line bg-glass-soft p-5">
            <VeloraMark size={46} />
            <div className="min-w-0 text-[12.5px] leading-relaxed text-ink2">
              <p className="text-[13.5px] font-[620] text-ink">
                Velora {core?.version ?? "0.3.6"} · by ARQYON Tech
              </p>
              <p className="mt-0.5">
                {desktop && core
                  ? `Rust core running natively on ${core.platform} (${core.arch}). No network, no telemetry, no account.`
                  : "Browser preview - the Rust core joins when you run the desktop app. No network, no telemetry, no account."}
              </p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function ThemeCard(props: {
  label: string;
  hint: string;
  icon: React.ReactNode;
  on: boolean;
  onClick: () => void;
  preview: string;
  sheet: string;
  lines: string[];
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-pressed={props.on}
      className="overflow-hidden rounded-3xl border text-left transition-all duration-200"
      style={{
        borderColor: props.on ? "var(--accent)" : "var(--line)",
        background: "var(--glass-soft)",
        boxShadow: props.on ? "0 0 0 3px var(--accent-soft)" : "none",
      }}
    >
      <span className="block p-3" style={{ background: props.preview }}>
        <span
          className="block rounded-[14px] p-3"
          style={{ background: props.sheet, boxShadow: "0 10px 22px -8px rgba(0,0,0,0.35)" }}
        >
          <span className="mb-2.5 flex gap-1.5">
            <span className="h-2 w-9 rounded-full" style={{ background: props.lines[0], opacity: 0.85 }} />
            <span className="h-2 w-7 rounded-full" style={{ background: props.lines[2], opacity: 0.7 }} />
          </span>
          {[86, 64, 76, 48].map((width, index) => (
            <span
              key={width}
              className="mb-1.5 block h-[5px] rounded-full"
              style={{
                width: `${width}%`,
                marginLeft: index === 1 || index === 2 ? 12 : 0,
                background: props.lines[index % 3],
                opacity: index === 3 ? 0.55 : 0.8,
              }}
            />
          ))}
        </span>
      </span>
      <span className="flex items-center gap-2 px-4 py-3">
        <span className="text-accent">{props.icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-[620] text-ink">{props.label}</span>
          <span className="block truncate text-[11px] text-ink3">{props.hint}</span>
        </span>
        {props.on && <Check size={15} className="flex-none text-accent" strokeWidth={3} />}
      </span>
    </button>
  );
}

function Row({
  label,
  hint,
  last,
  children,
}: {
  label: string;
  hint: string;
  last?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className="flex items-center gap-4 px-5 py-3.5"
      style={{ borderBottom: last ? "none" : "1px solid var(--line)" }}
    >
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-[580] text-ink">{label}</p>
        <p className="text-[11.5px] text-ink3">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function Switch({
  on,
  onClick,
  label,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button type="button" className="switch" data-on={on} onClick={onClick} aria-label={label} aria-pressed={on} />
  );
}
