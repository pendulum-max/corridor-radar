import fs from "node:fs";
import { SEED_ANCHORS, type AnchorProfile } from "@corridor-radar/core";

/**
 * Load an optional custom JSON anchor registry from `ANCHORS_CONFIG_PATH`,
 * falling back to the curated `SEED_ANCHORS`.
 */
export function loadAnchorRegistry(configPath?: string): readonly AnchorProfile[] {
  if (!configPath) {
    return SEED_ANCHORS;
  }
  const raw = fs.readFileSync(configPath, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`ANCHORS_CONFIG_PATH (${configPath}) must be a non-empty JSON array`);
  }
  return parsed as AnchorProfile[];
}
