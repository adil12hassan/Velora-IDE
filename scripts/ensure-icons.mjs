// Velora's icons are generated from public/velora.svg rather than committed
// as binaries. This runs after `npm install` / `npm ci` and does nothing at
// all once the icons exist, so it's safe to leave in place.
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const needed = ["32x32.png", "128x128.png", "icon.ico", "icon.icns"];
const missing = needed.filter((n) => !existsSync(join(root, "src-tauri", "icons", n)));

if (missing.length === 0) process.exit(0);

console.log(`[velora] generating app icons from public/velora.svg (${missing.join(", ")} missing)`);
const bin = join(root, "node_modules", ".bin", process.platform === "win32" ? "tauri.cmd" : "tauri");
const result = spawnSync(bin, ["icon", join("public", "velora.svg")], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (result.status !== 0) {
  console.error("[velora] icon generation failed. Run: npx tauri icon public/velora.svg");
  process.exit(result.status ?? 1);
}
