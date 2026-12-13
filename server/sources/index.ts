import type { SourceId, SourceResult } from "../../shared/rpc.js";
import { loadAntigravity } from "./antigravity.js";
import { failure } from "./common.js";
import { loadCodex } from "./codex.js";
import { loadDroid } from "./droid.js";
import { loadWorkbuddy } from "./workbuddy.js";

const LOADERS: Record<SourceId, () => Promise<SourceResult>> = {
  codex: loadCodex,
  droid: loadDroid,
  antigravity: loadAntigravity,
  workbuddy: loadWorkbuddy,
};

// Only share concurrent requests. A later manual refresh always reads fresh data.
const pending = new Map<SourceId, Promise<SourceResult>>();

export function loadSource(source: SourceId): Promise<SourceResult> {
  const existing = pending.get(source);
  if (existing) return existing;
  const request = LOADERS[source]()
    .catch((error) => {
      console.warn("[paseo-usg]", source, error);
      return failure("用量查询失败");
    })
    .finally(() => pending.delete(source));
  pending.set(source, request);
  return request;
}
