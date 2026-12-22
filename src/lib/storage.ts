import {
  DEFAULT_SETTINGS,
  DEFAULT_SESSION,
  RecentProjectsSchema,
  SessionStateSchema,
  SettingsSchema,
  type RecentProject,
  type SessionState,
  type Settings,
} from "./types";

const SETTINGS_KEY = "velora.settings.v1";
const RECENTS_KEY = "velora.recents.v1";
const SCRATCH_KEY = "velora.scratch.v1";
const SESSION_KEY = "velora.session.v1";

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Preferences are a nicety, never a reason to interrupt editing.
  }
}

export function loadSettings(): Settings {
  const parsed = SettingsSchema.safeParse(readJson(SETTINGS_KEY) ?? {});
  return parsed.success ? { ...parsed.data, theme: "dark" } : DEFAULT_SETTINGS;
}

export function saveSettings(settings: Settings): void {
  write(SETTINGS_KEY, settings);
}

export function loadSession(): SessionState {
  const raw = readJson(SESSION_KEY);
  const parsed = SessionStateSchema.safeParse(raw ?? {});
  if (parsed.success && raw) return parsed.data;
  // Sessions arrived after sidebarOpen: inherit the older preference
  // once, rather than reopening a sidebar the person had closed.
  return { ...DEFAULT_SESSION, sidebarOpen: loadSettings().sidebarOpen };
}

export function saveSession(session: SessionState): void {
  write(SESSION_KEY, session);
}

export function clearSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // A stale reminder must never stop the studio from opening.
  }
}

export function loadRecents(): RecentProject[] {
  const parsed = RecentProjectsSchema.safeParse(readJson(RECENTS_KEY) ?? []);
  return parsed.success ? parsed.data.slice(0, 6) : [];
}

export function rememberProject(
  recents: RecentProject[],
  project: { name: string; path: string },
): RecentProject[] {
  const next = [
    { ...project, openedAt: Date.now() },
    ...recents.filter(
      (item) => item.path.toLowerCase() !== project.path.toLowerCase(),
    ),
  ].slice(0, 6);
  write(RECENTS_KEY, next);
  return next;
}

export function forgetProject(
  recents: RecentProject[],
  path: string,
): RecentProject[] {
  const next = recents.filter((item) => item.path !== path);
  write(RECENTS_KEY, next);
  return next;
}

export const SCRATCH_SEED = `# Scratch

A quiet page that lives inside Velora. Notes, a function you are
thinking through, a plan for the evening - write it here, press
Ctrl+S, and it will still be here next time.

Nothing on this page touches your projects.
`;

export function loadScratch(): string {
  try {
    return localStorage.getItem(SCRATCH_KEY) ?? SCRATCH_SEED;
  } catch {
    return SCRATCH_SEED;
  }
}

export function saveScratch(content: string): void {
  try {
    localStorage.setItem(SCRATCH_KEY, content);
  } catch {
    // See above: never interrupt editing for storage.
  }
}
