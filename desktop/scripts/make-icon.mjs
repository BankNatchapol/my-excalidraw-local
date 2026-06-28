import { mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const assetsDir = path.join(root, "desktop", "assets");
const sourceIcon = path.join(root, "public", "maskable_icon_x512.png");
const pngIcon = path.join(assetsDir, "icon.png");
const iconsetDir = path.join(assetsDir, "icon.iconset");
const icnsPath = path.join(assetsDir, "icon.icns");

await mkdir(assetsDir, { recursive: true });

if (!existsSync(sourceIcon)) {
  throw new Error(`Missing icon source at ${sourceIcon}`);
}

spawnSync("cp", [sourceIcon, pngIcon], { stdio: "inherit" });

if (process.platform !== "darwin") {
  console.warn("Skipping .icns generation because this is not macOS.");
  process.exit(0);
}

await rm(iconsetDir, { recursive: true, force: true });
await mkdir(iconsetDir, { recursive: true });

for (const size of [16, 32, 128, 256, 512]) {
  spawnSync(
    "sips",
    [
      "-z",
      String(size),
      String(size),
      sourceIcon,
      "--out",
      path.join(iconsetDir, `icon_${size}x${size}.png`),
    ],
    { stdio: "inherit" },
  );
  spawnSync(
    "sips",
    [
      "-z",
      String(size * 2),
      String(size * 2),
      sourceIcon,
      "--out",
      path.join(iconsetDir, `icon_${size}x${size}@2x.png`),
    ],
    { stdio: "inherit" },
  );
}

spawnSync("iconutil", ["-c", "icns", iconsetDir, "-o", icnsPath], {
  stdio: "inherit",
});
await rm(iconsetDir, { recursive: true, force: true });
