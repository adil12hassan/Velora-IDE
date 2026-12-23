// Velora's app icons are generated from public/velora.svg. This runs
// after `npm install` / `npm ci`. It regenerates the icons when any
// needed icon is missing OR when the source SVG has changed since the
// icons were last generated, tracked by a hash stamp written beside
// the icons. When nothing changed it does nothing at all, so installs
// stay fast and the release pipeline always ships the current mark.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "public", "velora.svg");
const iconsDir = join(root, "src-tauri", "icons");
const stamp = join(iconsDir, ".velora-icon-source.sha256");
const needed = ["32x32.png", "128x128.png", "icon.ico", "icon.icns"];
const missing = needed.filter((name) => !existsSync(join(iconsDir, name)));

const sourceHash = createHash("sha256").update(readFileSync(source)).digest("hex");
const stampedHash = existsSync(stamp) ? readFileSync(stamp, "utf8").trim() : null;

if (missing.length === 0 && stampedHash === sourceHash) process.exit(0);

const reason =
  missing.length > 0
    ? `${missing.join(", ")} missing`
    : "public/velora.svg changed since the icons were generated";
console.log(`[velora] generating app icons from public/velora.svg (${reason})`);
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
writeFileSync(stamp, `${sourceHash}\n`);
