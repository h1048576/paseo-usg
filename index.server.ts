import type { PluginServerContext } from "@getpaseo/plugin/server";
import { inputSchema } from "./shared/input.js";
import { codexPreviewRpc, usageRpc } from "./shared/rpc.js";
import { loadCodexSession } from "./server/sources/codex.js";
import { loadSource } from "./server/sources/index.js";
import { discover, discoverSession, fetchUsage } from "./server/usage.js";

export default function contribute(server: PluginServerContext) {
  server.registerUsageSource({
    id: "factory",
    label: "Factory",
    icon: "icon.svg",
    input: inputSchema,
    discover: (scope) => (scope.kind === "global" ? discover() : discoverSession(scope)),
    fetch: fetchUsage,
  });
  // The usage page asks for each source directly, so it works with daemon.usage.enabled off.
  server.handle(usageRpc, ({ source }) => loadSource(source));
  server.handle(codexPreviewRpc, loadCodexSession);
  return () => {};
}
