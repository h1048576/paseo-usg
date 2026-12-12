import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import type {
  PluginClientContext,
  PluginHostProps,
  PluginPopoverProps,
  PluginSidebarItemProps,
} from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { usageRpc, type UsageSnapshot } from "./shared/rpc.js";

const POLL_MS = 60_000;

function useFactoryUsage(): UsageSnapshot | null {
  const call = useRpc(usageRpc);
  const callRef = useRef(call);
  callRef.current = call;
  const [snapshot, setSnapshot] = useState<UsageSnapshot | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      callRef
        .current({})
        .then((next) => {
          if (alive) setSnapshot(next);
        })
        .catch(() => {
          if (alive) setSnapshot({ status: "error", message: "Request failed", windows: [] });
        });
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  return snapshot;
}

const pad = (value: number) => (value < 10 ? "0" + value : String(value));

function formatReset(iso: string | null): string {
  if (!iso) return "-";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "-";
  return pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + " " + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

function toneColor(theme: PluginHostProps["theme"], usedPct: number): string {
  if (usedPct > 90) return theme.colors.statusDanger;
  if (usedPct >= 70) return theme.colors.statusWarning;
  return theme.colors.statusSuccess;
}

function summaryOf(snapshot: UsageSnapshot | null): string {
  if (!snapshot) return "Factory usage";
  if (snapshot.status !== "ok") return "Factory: " + (snapshot.message ?? "unavailable");
  const parts = snapshot.windows.slice(0, 2).map((window) => window.shortLabel + " " + Math.round(window.remainingPct) + "%");
  return parts.length > 0 ? "Factory " + parts.join(" | ") : "Factory: no data";
}

function UsagePopover(props: PluginPopoverProps) {
  const { theme } = props;
  const snapshot = useFactoryUsage();
  const { foreground, foregroundMuted, border } = theme.colors;

  return (
    <View style={{ padding: 12, gap: 10, minWidth: 260 }}>
      <Text style={{ color: foreground, fontWeight: "600" }}>Factory usage (remaining)</Text>
      {snapshot === null ? (
        <Text style={{ color: foregroundMuted }}>Loading...</Text>
      ) : snapshot.status !== "ok" ? (
        <Text style={{ color: foregroundMuted }}>{snapshot.message ?? "Unavailable"}</Text>
      ) : (
        snapshot.windows.map((window) => (
          <View key={window.id} style={{ gap: 4 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
              <Text style={{ color: foreground }}>{window.label}</Text>
              <Text style={{ color: foreground }}>{Math.round(window.remainingPct)}%</Text>
            </View>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: border, overflow: "hidden" }}>
              <View
                style={{
                  height: 4,
                  width: `${Math.max(0, Math.min(100, window.remainingPct))}%`,
                  backgroundColor: toneColor(theme, window.usedPct),
                }}
              />
            </View>
            <Text style={{ color: foregroundMuted, fontSize: 12 }}>Resets {formatReset(window.resetsAt)}</Text>
          </View>
        ))
      )}
    </View>
  );
}

function UsageSidebarItem(props: PluginSidebarItemProps) {
  const snapshot = useFactoryUsage();
  return <SidebarRow icon="Gauge" label={summaryOf(snapshot)} onPress={() => props.openPopover(UsagePopover)} />;
}

export default function contribute(client: PluginClientContext) {
  const remove = client.addSidebarFooterItem({
    id: "factory-usage",
    title: "Factory usage",
    Component: UsageSidebarItem,
  });
  return () => remove();
}
