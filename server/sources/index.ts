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

export async function loadSource(source: SourceId): Promise<SourceResult> {
  try {
    return await LOADERS[source]();
  } catch (error) {
    console.warn("[paseo-usg]", source, error);
    return failure("用量查询失败");
  }
}
