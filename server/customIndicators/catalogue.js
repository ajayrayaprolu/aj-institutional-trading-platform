// Lists what really exists in src/indicators (read-only scan, nothing is imported or executed).
import fs from "node:fs/promises";
import path from "node:path";
import { readMeta } from "./validator.js";

const SKIP_DIRS = new Set(["CustomIndicators", "_catalog"]);
const SKIP_FILES = /^(_|[a-z]).*\.ts$|^(IndicatorManager|IndicatorLibrary)\.ts$|(Types|Result|Store|Debug|Log)\.ts$|\.(d|test|worker)\.ts$/;
// Folders that together make one indicator.
const SINGLE_FOLDERS = new Set(["AJIndicator", "AJSpotSniper", "ADX"]);

export async function listBuiltin(indicatorsDir) {
  const items = [];
  const walk = async (dir, group) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const file = path.relative(indicatorsDir, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (SINGLE_FOLDERS.has(entry.name)) items.push({ name: entry.name, group: "AJ core", file: `${file}/`, chartReady: false });
        else await walk(full, entry.name);
      } else if (entry.name.endsWith(".ts") && !SKIP_FILES.test(entry.name)) {
        let meta = null;
        try { meta = readMeta(await fs.readFile(full, "utf8")); } catch { /* computed meta: list by file name */ }
        items.push({
          name: meta?.name ?? entry.name.slice(0, -3),
          group: meta?.category ?? group,
          description: meta?.description,
          file,
          chartReady: Boolean(meta),
        });
      }
    }
  };
  await walk(indicatorsDir, "Core");
  return items.sort((a, b) => a.name.localeCompare(b.name));
}
