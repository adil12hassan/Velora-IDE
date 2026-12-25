// Velora's own dependencies, checked before the dev server starts.
//
// After a `git pull` that adds or bumps packages, node_modules is
// stale and Vite fails at launch with a resolve error pointing at
// whichever import it met first - a confusing way to learn "run npm
// install". A folder merely existing is not enough: monaco-editor
// 0.53 sitting where 0.58 belongs has no
// language/json/json.worker entry point, so Vite reports that import
// as unresolvable even though the package is "installed". This check
// compares every direct dependency's installed version with the exact
// version package-lock.json pins, verifies the Monaco worker files
// the editor imports actually exist (a partial install can report
// the right version with files missing), and reinstalls cleanly
// with `npm ci` when anything differs, so pulling and running
// `npm run tauri dev` heals itself. Note: this runs before the dev
// server starts, so pulling while dev is already running cannot
// heal until Velora is stopped and started again.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const wanted = [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.devDependencies ?? {}),
];

// The lockfile is the truth for exact versions. If it cannot be read,
// fall back to the old existence check rather than blocking startup.
let locked = {};
try {
  const lock = JSON.parse(
    readFileSync(join(root, "package-lock.json"), "utf8"),
  );
  locked = lock.packages ?? {};
} catch {
  locked = {};
}

function installedVersion(name) {
  try {
    const pkg = JSON.parse(
      readFileSync(join(root, "node_modules", name, "package.json"), "utf8"),
    );
    return typeof pkg.version === "string" ? pkg.version : null;
  } catch {
    return null;
  }
}

const stale = [];
for (const name of wanted) {
  const installed = installedVersion(name);
  if (installed === null) {
    stale.push(`${name} (missing)`);
    continue;
  }
  const pinned = locked[`node_modules/${name}`]?.version;
  if (typeof pinned === "string" && pinned !== installed) {
    stale.push(`${name} ${installed} -> ${pinned}`);
  }
}

// The exact files src/lib/monaco.ts imports as workers. If any is
// missing, the install is partial or from the old layout, whatever
// the version number claims.
const monacoWorkers = [
  "esm/vs/editor/editor.worker.js",
  "esm/vs/language/json/json.worker.js",
  "esm/vs/language/css/css.worker.js",
  "esm/vs/language/html/html.worker.js",
  "esm/vs/language/typescript/ts.worker.js",
];
for (const worker of monacoWorkers) {
  if (!existsSync(join(root, "node_modules", "monaco-editor", worker))) {
    stale.push(`monaco-editor worker missing (${worker})`);
    break;
  }
}

// Monaco is special: the editor code uses the 0.58 worker paths
// and monaco.typescript API, which do not exist in 0.53. A local
// "update dependencies" once downgraded the lockfile itself, so
// installed matched locked and this check stayed silent while Vite
// failed on the worker imports. Enforce the floor regardless of
// what the lockfile says, and always print the versions so the
// terminal log proves which Monaco is actually installed.
const monacoInstalled = installedVersion("monaco-editor");
const monacoPinned = locked["node_modules/monaco-editor"]?.version ?? null;
console.log(
  `check-deps: monaco-editor installed=${monacoInstalled ?? "missing"} locked=${monacoPinned ?? "unknown"} (need 0.58.0)`,
);
function belowMonacoFloor(version) {
  if (typeof version !== "string") return true;
  const [major, minor] = version.split(".").map((n) => Number.parseInt(n, 10));
  return !(major > 0 || (major === 0 && minor >= 58));
}
if (belowMonacoFloor(monacoPinned)) {
  console.error(
    "check-deps: package-lock.json pins monaco-editor " +
      `${monacoPinned ?? "unknown"}, but Velora needs 0.58.0. ` +
      "The lockfile was downgraded locally. Restore it from the branch, then reinstall:\n" +
      "  git checkout origin/release/0.3.6 -- package.json package-lock.json vite.config.ts\n" +
      "  npm ci",
  );
  process.exit(1);
}
if (belowMonacoFloor(monacoInstalled)) {
  stale.push(`monaco-editor ${monacoInstalled ?? "missing"} -> ${monacoPinned}`);
}

if (stale.length > 0) {
  console.log(
    `Packages changed with this pull (${stale.join(", ")}), reinstalling cleanly first...`,
  );
  const result = spawnSync("npm", ["ci"], {
    cwd: root,
    stdio: "inherit",
    // npm is npm.cmd on Windows, which needs a shell to launch.
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    console.error(
      "npm ci did not finish. Run it by hand and look at the error above, then start Velora again.",
    );
    process.exit(result.status ?? 1);
  }
  // Vite's optimized-dependency cache can still point at the old
  // package layout after an upgrade; drop it so the next start
  // re-resolves against what is actually installed now.
  rmSync(join(root, "node_modules", ".vite"), {
    recursive: true,
    force: true,
  });
  const healed = installedVersion("monaco-editor");
  const missingWorker = monacoWorkers.find(
    (worker) =>
      !existsSync(join(root, "node_modules", "monaco-editor", worker)),
  );
  if (belowMonacoFloor(healed) || missingWorker) {
    console.error(
      `check-deps: after npm ci, monaco-editor is ${healed ?? "missing"}` +
        (missingWorker ? ` and worker ${missingWorker} is missing` : "") +
        ". Delete node_modules by hand, run npm ci, and check the output above.",
    );
    process.exit(1);
  }
  console.log(`check-deps: healed, monaco-editor ${healed}, workers present.`);
}
