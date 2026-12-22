// Velora's own dependencies, checked before the dev server starts.
//
// After a `git pull` that adds packages, node_modules is stale and
// Vite fails at launch with a resolve error pointing at whichever
// import it met first - a confusing way to learn "run npm install".
// This check says it plainly and just does the install, so pulling
// and running `npm run tauri dev` heals itself.

import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const wanted = [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.devDependencies ?? {}),
];
const missing = wanted.filter(
  (name) => !existsSync(join(root, "node_modules", name, "package.json")),
);

if (missing.length > 0) {
  console.log(
    `New packages arrived with this pull (${missing.join(", ")}), installing them first...`,
  );
  const result = spawnSync("npm", ["install"], {
    cwd: root,
    stdio: "inherit",
    // npm is npm.cmd on Windows, which needs a shell to launch.
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    console.error(
      "npm install did not finish. Run it by hand and look at the error above, then start Velora again.",
    );
    process.exit(result.status ?? 1);
  }
}
