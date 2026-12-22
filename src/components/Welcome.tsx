import { ArrowUpRight, Feather, FolderOpen, TriangleAlert, X } from "lucide-react";
import type { RecentProject } from "../lib/types";
import { VeloraMark } from "./Logo";

interface WelcomeProps {
  desktop: boolean;
  recents: RecentProject[];
  onOpenFolder: () => void;
  onOpenRecent: (path: string) => void;
  onForgetRecent: (path: string) => void;
  onScratch: () => void;
  onCommands: () => void;
  restoreNotice?: string | null;
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Still up";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  if (hour < 21) return "Good evening";
  return "Good night";
}

function when(at: number): string {
  const minutes = Math.round((Date.now() - at) / 60000);
  if (minutes < 2) return "just now";
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
}

const SHORTCUTS: [string, string[]][] = [
  ["Command palette", ["Ctrl", "K"]],
  ["Open a file by name", ["Ctrl", "P"]],
  ["Search the project", ["Ctrl", "⇧", "F"]],
  ["Save", ["Ctrl", "S"]],
  ["Terminal", ["Ctrl", "`"]],
  ["Run this file", ["F5"]],
  ["Hide the project card", ["Ctrl", "B"]],
];

export function Welcome({
  desktop,
  recents,
  onOpenFolder,
  onOpenRecent,
  onForgetRecent,
  onScratch,
  onCommands,
  restoreNotice,
}: WelcomeProps) {
  return (
    <div className="soft-scroll h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-[880px] flex-col justify-center px-10 py-9">
        <div className="anim-rise">
          <VeloraMark size={64} />
          <p className="eyebrow mt-7">ARQYON Tech · Personal studio</p>
          <h1
            className="font-display mt-3 text-ink"
            style={{
              fontSize: 52,
              lineHeight: 1.04,
              fontWeight: 520,
              letterSpacing: "-0.015em",
              fontVariationSettings: '"opsz" 120, "SOFT" 50',
            }}
          >
            {greeting()}, Adil.
            <br />
            <span className="text-ink3" style={{ fontStyle: "italic", fontWeight: 440 }}>
              What are we building?
            </span>
          </h1>
          <p className="mt-5 max-w-[520px] text-[14.5px] leading-relaxed text-ink2">
            Velora is your own editor - a quiet canvas, a Rust core that does
            the heavy work, and nothing on screen that you did not ask for.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button type="button" className="btn-primary" onClick={onOpenFolder}>
              <FolderOpen size={16} strokeWidth={2.2} />
              Open a project
            </button>
            <button type="button" className="btn-quiet" onClick={onScratch}>
              <Feather size={15} />
              Scratch note
            </button>
            <button
              type="button"
              onClick={onCommands}
              className="flex items-center gap-2 rounded-full px-3 py-2 text-[12.5px] text-ink3 transition-colors hover:text-ink"
            >
              <span className="kbd">Ctrl</span>
              <span className="kbd">K</span>
              for every command
            </button>
          </div>

          {restoreNotice && (
            <div
              className="mt-8 flex max-w-[620px] items-start gap-3 rounded-3xl border border-line p-4"
              style={{ background: "var(--accent-soft)" }}
              role="status"
            >
              <TriangleAlert size={17} className="mt-0.5 flex-none text-accent" />
              <p className="text-[13px] leading-relaxed text-ink2">{restoreNotice}</p>
            </div>
          )}

          {!desktop && (
            <div
              className="mt-8 flex max-w-[620px] items-start gap-3 rounded-3xl border border-line p-4"
              style={{ background: "var(--accent-soft)" }}
            >
              <TriangleAlert size={17} className="mt-0.5 flex-none text-accent" />
              <div className="text-[13px] leading-relaxed text-ink2">
                <span className="font-semibold text-ink">This is the browser preview.</span>{" "}
                The design is all here, and the scratch note works, but opening
                real folders needs Velora's Rust core. Run{" "}
                <code className="rounded-md bg-glass-soft px-1.5 py-0.5 font-mono text-[12px] text-ink">
                  npm run tauri dev
                </code>{" "}
                and the desktop app will do the rest.
              </div>
            </div>
          )}
        </div>

        <div
          className="anim-rise mt-8 grid gap-10 md:grid-cols-[1.35fr_1fr]"
          style={{ animationDelay: "90ms" }}
        >
          <section>
            <h2 className="eyebrow">Recent projects</h2>
            {recents.length === 0 ? (
              <p className="mt-4 max-w-[340px] text-[13px] leading-relaxed text-ink3">
                Nothing yet. The first project you open will wait for you here,
                and Velora will remember the last six.
              </p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {recents.map((recent) => (
                  <li key={recent.path} className="group relative">
                    <button
                      type="button"
                      onClick={() => onOpenRecent(recent.path)}
                      className="flex w-full items-center gap-4 rounded-2xl border border-transparent px-4 py-3 text-left transition-all duration-200 hover:border-line hover:bg-glass-soft"
                    >
                      <span
                        aria-hidden
                        className="flex h-10 w-10 flex-none items-center justify-center rounded-[13px] font-display text-[17px] text-accent"
                        style={{
                          background: "var(--accent-soft)",
                          boxShadow: "inset 0 0 0 1px var(--line)",
                        }}
                      >
                        {recent.name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-[590] text-ink">
                          {recent.name}
                        </span>
                        <span className="block truncate text-[11.5px] text-ink3">
                          {recent.path}
                        </span>
                      </span>
                      <span className="flex-none text-[11.5px] text-ink3">
                        {when(recent.openedAt)}
                      </span>
                      <ArrowUpRight
                        size={15}
                        className="flex-none text-ink3 opacity-0 transition-all duration-200 group-hover:translate-x-0.5 group-hover:opacity-100"
                      />
                    </button>
                    <button
                      type="button"
                      aria-label={`Forget ${recent.name}`}
                      title="Forget this project"
                      onClick={() => onForgetRecent(recent.path)}
                      className="absolute -top-1.5 -right-1.5 hidden h-5 w-5 items-center justify-center rounded-full border border-line bg-glass-strong text-ink3 group-hover:flex hover:text-ink"
                    >
                      <X size={11} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2 className="eyebrow">Worth knowing</h2>
            <ul className="mt-3 space-y-2">
              {SHORTCUTS.map(([label, keys]) => (
                <li key={label} className="flex items-center justify-between gap-4">
                  <span className="text-[12.5px] text-ink2">{label}</span>
                  <span className="flex gap-1">
                    {keys.map((key) => (
                      <span key={key} className="kbd">
                        {key}
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-5 border-t border-line pt-4 text-[12px] leading-relaxed text-ink3">
              Coming later, and not pretended at today: proper
              C++ project configuration, language servers for real
              diagnostics and go-to-definition, a background file watcher,
              local history, external formatters, preview request logs, and
              as-you-type HTML preview.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
