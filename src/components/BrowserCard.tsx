import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Globe,
  LoaderCircle,
  Maximize2,
  Minimize2,
  RotateCw,
  X,
} from "lucide-react";
import { describeError, isDesktop, openExternalUrl } from "../lib/core";
import type { LogKind } from "../lib/types";
import { DevAddressSchema } from "../lib/types";

export interface BrowserRequest {
  nonce: number;
  url: string;
  /** "preview" pages reload themselves when you save. */
  kind: "page" | "preview";
  label?: string;
}

interface BrowserCardProps {
  visible: boolean;
  maximized: boolean;
  request: BrowserRequest | null;
  /** Used when a browser page must be remounted explicitly. */
  reloadNonce: number;
  projectPath: string | null;
  onToggleMaximized: () => void;
  onClose: () => void;
  onLog: (kind: LogKind, message: string) => void;
}

const DEV_PORTS: [number, string][] = [
  [5173, "Vite"],
  [3000, "Next · Express"],
  [8080, "General"],
  [4200, "Angular"],
  [1420, "Tauri dev"],
];

/** "5173", "localhost:5173", "127.0.0.1:8000/x", a full URL - all welcome. */
export function normaliseAddress(input: string): string | null {
  const value = input.trim();
  if (!value || /\s/.test(value)) return null;
  if (/^\d{2,5}$/.test(value)) return `http://localhost:${value}/`;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?([/?#].*)?$/i.test(value)) {
    return `http://${value}`;
  }
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/.test(value)) return `https://${value}`;
  return null;
}

/**
 * The browser, as another glass card in the studio.
 *
 * It's a sandboxed iframe rather than a native child webview, because
 * Velora's surfaces float and resize, and a native webview glued to
 * coordinates would always feel like a guest. Local dev servers and
 * Velora's own preview server frame happily; some public sites refuse,
 * and when a page looks like it refused, the card says so plainly and
 * offers your real browser instead of showing a mysterious blank.
 *
 * History here is Velora's own record of the addresses you asked for.
 * Links clicked inside a cross-origin page can't be read back - that's
 * the web's security model, not a Velora choice - so the address bar
 * honestly shows the last address you gave it.
 */
export default function BrowserCard({
  visible,
  maximized,
  request,
  reloadNonce,
  projectPath,
  onToggleMaximized,
  onClose,
  onLog,
}: BrowserCardProps) {
  const [history, setHistory] = useState<string[]>([]);
  const [at, setAt] = useState(-1);
  const [kind, setKind] = useState<"page" | "preview">("page");
  const [label, setLabel] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "ok" | "suspect" | "blocked">("idle");
  const [frameKey, setFrameKey] = useState(0);
  const [addressProblem, setAddressProblem] = useState(false);
  const [lastDevAddress, setLastDevAddress] = useState("");
  const [cacheBust, setCacheBust] = useState(0);

  const frameRef = useRef<HTMLIFrameElement>(null);
  const handledRequest = useRef(0);
  const seenReload = useRef(reloadNonce);
  const kindRef = useRef(kind);
  kindRef.current = kind;
  const current = at >= 0 ? (history[at] ?? null) : null;

  useEffect(() => {
    if (!projectPath) { setLastDevAddress(""); return; }
    try {
      const parsed = DevAddressSchema.safeParse(localStorage.getItem(`velora.dev-address:${projectPath}`));
      setLastDevAddress(parsed.success ? parsed.data : "");
    }
    catch { setLastDevAddress(""); }
  }, [projectPath]);

  const navigate = (url: string, nextKind: "page" | "preview", nextLabel?: string) => {
    setKind(nextKind);
    setLabel(nextLabel ?? null);
    setAddress(url);
    setStatus("loading");
    const kept = history.slice(0, at + 1);
    if (kept[kept.length - 1] === url) {
      setHistory(kept);
      setFrameKey((key) => key + 1);
      return;
    }
    setHistory([...kept, url]);
    setAt(kept.length);
  };
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    if (!request || request.nonce === handledRequest.current) return;
    handledRequest.current = request.nonce;
    navigateRef.current(request.url, request.kind, request.label);
  }, [request]);

  // Saving any file reloads an HTML preview - the CSS you just fixed is
  // usually the reason you saved. Dev servers have their own HMR.
  useEffect(() => {
    if (reloadNonce === seenReload.current) return;
    seenReload.current = reloadNonce;
    if (kindRef.current === "preview") {
      setStatus("loading");
      setFrameKey((key) => key + 1);
    }
  }, [reloadNonce]);

  // Iframe refusal can't be detected with certainty. What Velora can do
  // is notice a load that never arrives, or one that lands on
  // about:blank, and say "this looks refused" rather than pretending.
  useEffect(() => {
    if (status !== "loading") return;
    const timer = window.setTimeout(() => setStatus("suspect"), 7000);
    return () => window.clearTimeout(timer);
  }, [status, frameKey, current]);

  const onFrameLoad = () => {
    try {
      const href = frameRef.current?.contentWindow?.location.href;
      setStatus(href === "about:blank" ? "blocked" : "ok");
    } catch {
      setStatus("ok"); // Cross-origin and present: it loaded.
    }
  };

  const go = (to: number) => {
    const url = history[to];
    if (!url) return;
    setAt(to);
    setAddress(url);
    setStatus("loading");
  };

  const openExternal = async (url: string) => {
    if (!isDesktop) {
      window.open(url, "_blank", "noopener");
      return;
    }
    try {
      await openExternalUrl(url);
    } catch (cause) {
      onLog("error", `Could not open ${url}: ${describeError(cause)}`);
    }
  };

  const submitAddress = () => {
    const url = normaliseAddress(address);
    if (!url) {
      setAddressProblem(true);
      return;
    }
    setAddressProblem(false);
    navigate(url, "page");
    if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::|\/)/i.test(url) && projectPath) {
      setLastDevAddress(url);
      try { localStorage.setItem(`velora.dev-address:${projectPath}`, url); } catch { /* Recent address is optional. */ }
    }
  };

  return (
    <section
      className="glass-card anim-rise flex h-full min-w-0 flex-col overflow-hidden"
      style={{ display: visible ? undefined : "none" }}
      aria-label="Browser"
    >
      <header className="flex flex-none items-center gap-1 px-3.5 pt-3.5 pb-2.5">
        <button
          type="button"
          className="icon-btn !h-8 !w-8"
          title="Back"
          disabled={at <= 0}
          onClick={() => go(at - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          className="icon-btn !h-8 !w-8"
          title="Forward"
          disabled={at >= history.length - 1}
          onClick={() => go(at + 1)}
        >
          <ChevronRight size={16} />
        </button>
        <button
          type="button"
          className="icon-btn !h-8 !w-8"
          title="Hard reload (bypass cache)"
          disabled={!current}
          onClick={() => {
            setStatus("loading");
            setCacheBust(Date.now());
            setFrameKey((key) => key + 1);
          }}
        >
          {status === "loading" ? (
            <LoaderCircle size={14.5} className="animate-spin text-accent" />
          ) : (
            <RotateCw size={14} />
          )}
        </button>
        <button type="button" className="icon-btn !h-8 !w-8" title={current ? "Copy address" : "Nothing to copy"} disabled={!current} onClick={() => { if (current) void navigator.clipboard.writeText(current).catch((cause: unknown) => onLog("warn", `Could not copy the address: ${describeError(cause)}`)); }}><Copy size={13.5} /></button>

        <div
          className="mx-1.5 flex min-w-0 flex-1 items-center gap-2 rounded-full border px-3.5 transition-shadow"
          style={{
            background: "var(--glass-soft)",
            borderColor: addressProblem ? "var(--rose)" : "var(--line)",
            boxShadow: addressProblem
              ? "0 0 0 3px color-mix(in srgb, var(--rose) 16%, transparent)"
              : "none",
          }}
        >
          <Globe size={13} className="flex-none text-accent" />
          {label && kind === "preview" && (
            <span
              className="flex-none rounded-full px-2 py-px text-[10px] font-bold whitespace-nowrap"
              style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
              title="Velora's local preview server - saving reloads this page"
            >
              {label}
            </span>
          )}
          <input
            value={address}
            onChange={(event) => {
              setAddress(event.target.value);
              setAddressProblem(false);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") submitAddress();
            }}
            onFocus={(event) => event.currentTarget.select()}
            placeholder="5173, localhost:3000, or a full URL"
            aria-label="Address"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent py-[7px] font-mono text-[12px] text-ink outline-none placeholder:font-sans placeholder:text-ink3"
          />
        </div>

        <button
          type="button"
          className="icon-btn !h-8 !w-8"
          title={current ? "Open in your real browser" : "Nothing to open yet"}
          disabled={!current}
          onClick={() => current && void openExternal(current)}
        >
          <ExternalLink size={14} />
        </button>
        {lastDevAddress && lastDevAddress !== current && (
          <button type="button" className="icon-btn !h-8 !w-8" title={`Open last dev server: ${lastDevAddress}`} onClick={() => navigate(lastDevAddress, "page")}>
            <span className="font-mono text-[10px]">Last</span>
          </button>
        )}
        <button
          type="button"
          className="icon-btn !h-8 !w-8"
          title={maximized ? "Back beside the code" : "Give the page the whole sheet"}
          onClick={onToggleMaximized}
        >
          {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
        <button type="button" className="icon-btn !h-8 !w-8" title="Hide the browser" onClick={onClose}>
          <X size={15} />
        </button>
      </header>

      <div className="relative mx-3 mb-3 min-h-0 flex-1 overflow-hidden rounded-[20px] border border-line bg-white">
        {current ? (
          <iframe
            key={`${frameKey}:${current}`}
            ref={frameRef}
            src={cacheBust ? `${current}${current.includes("?") ? "&" : "?"}velora_reload=${cacheBust}` : current}
            title={label ?? current}
            // Security review (0.3.3): framed pages are always cross-origin
            // to Velora itself, so they get no Tauri IPC bridge (Tauri
            // injects it into the main frame only) and cannot reach this
            // document. allow-same-origin only lets a page keep its own
            // origin and storage, which local dev servers need; it cannot
            // turn into Velora's origin. No top-navigation, no popups.
            // Clipboard read is deliberately not granted: a page must
            // never read what the person copied elsewhere. Write stays,
            // so copy buttons inside a dev page still work.
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals"
            allow="clipboard-write"
            referrerPolicy="no-referrer"
            onLoad={onFrameLoad}
            className="h-full w-full border-0 bg-white"
          />
        ) : (
          <div
            className="flex h-full flex-col items-center justify-center px-8 text-center"
            style={{ background: "var(--sheet)" }}
          >
            <p className="eyebrow">In the studio</p>
            <h2
              className="font-display mt-3 text-ink"
              style={{ fontSize: 28, fontWeight: 540, lineHeight: 1.12 }}
            >
              Your dev server,
              <br />
              <span className="text-ink3 italic" style={{ fontWeight: 440 }}>
                without leaving Velora.
              </span>
            </h2>
            <p className="mt-3.5 max-w-[360px] text-[12.5px] leading-relaxed text-ink3">
              Type a port above, pick a usual suspect below, or start a
              server in the terminal - Velora notices the localhost URL
              and offers it here.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {DEV_PORTS.map(([port, name]) => (
                <button
                  key={port}
                  type="button"
                  onClick={() => navigate(`http://localhost:${port}/`, "page")}
                  className="btn-quiet !px-3.5 !py-2 !text-[12px]"
                  title={`${name} - http://localhost:${port}/`}
                >
                  <span className="font-mono font-[620] text-accent">:{port}</span>
                  {name}
                </button>
              ))}
            </div>
          </div>
        )}

        {(status === "suspect" || status === "blocked") && current && (
          <div className="anim-sheet absolute inset-x-3 bottom-3 flex justify-center">
            <div className="glass-island flex max-w-[520px] items-start gap-3 rounded-[22px] px-4.5 py-3.5">
              <span
                aria-hidden
                className="mt-[5px] h-2 w-2 flex-none rounded-full"
                style={{ background: "var(--amber)", boxShadow: "0 0 10px var(--amber)" }}
              />
              <div className="min-w-0">
                <p className="text-[12.5px] leading-relaxed text-ink">
                  {status === "blocked"
                    ? "This page looks like it refused to be framed - many public sites do, on purpose."
                    : /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(current)
                      ? "The local dev server did not answer in time. Check whether it is still running in the terminal."
                      : "This is taking a while. The server may still be starting, nothing may be listening there, or the site may refuse framing; from inside an iframe Velora can't tell those apart for certain."}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn-primary !px-3.5 !py-1.5 !text-[12px]"
                    onClick={() => void openExternal(current)}
                  >
                    <ExternalLink size={12.5} /> Open in your browser
                  </button>
                  <button
                    type="button"
                    className="btn-quiet !px-3.5 !py-1.5 !text-[12px]"
                    onClick={() => setStatus("ok")}
                  >
                    Keep waiting
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
