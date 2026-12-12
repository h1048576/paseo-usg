import type { PluginServerContext } from "@getpaseo/plugin/server";
import { inputSchema } from "./shared/input.js";
import { usageRpc } from "./shared/rpc.js";
import { discover, discoverSession, fetchUsage, loadSnapshot } from "./server/usage.js";

export default function contribute(server: PluginServerContext) {
  server.registerUsageSource({
    id: "factory",
    label: "Factory",
    icon: "icon.svg",
    input: inputSchema,
    discover: (scope) => (scope.kind === "global" ? discover() : discoverSession(scope)),
    fetch: fetchUsage,
  });
  // The sidebar item asks for this directly, so it works even with daemon.usage.enabled off.
  server.handle(usageRpc, () => loadSnapshot());
  return () => {};
}
