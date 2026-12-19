import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginClientContext, PluginScreenProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { ScrollView, SettingsCard, SettingsRow, SettingsSection, SidebarRow } from "@getpaseo/plugin/client/ui";
import { SOURCES, codexPreviewRpc, usageRpc, type SourceId, type SourceResult, type UsageRow } from "./shared/rpc.js";

const SCREEN_ID = "usage";
const REFRESH_INTERVAL_MS = 5 * 60 * 1000;

const SOURCE_NAMES: Record<SourceId, string> = {
  codex: "Codex",
  droid: "Droid",
  antigravity: "Antigravity",
  workbuddy: "WorkBuddy",
};

interface SourceState {
  data: SourceResult | null;
  loading: boolean;
  error: string;
}

type RecentUsage = Map<SourceId, { data: SourceResult; expires: number }>;

function initialStates(recent: RecentUsage) {
  const states = {} as Record<SourceId, SourceState>;
  const now = Date.now();
  for (const source of SOURCES) {
    const entry = recent.get(source);
    states[source] = { data: entry && entry.expires > now ? entry.data : null, loading: true, error: "" };
  }
  return states;
}

/** Same window as deck: weekdays, 08:00-22:00. */
function canAutoRefresh(date: Date): boolean {
  const day = date.getDay();
  return day !== 0 && day !== 6 && date.getHours() >= 8 && date.getHours() < 22;
}

function useUsage(recent: RecentUsage) {
  const call = useRpc(usageRpc);
  const preview = useRpc(codexPreviewRpc);
  const callRef = useRef(call);
  callRef.current = call;
  const busy = useRef<Record<string, boolean>>({});
  const [states, setStates] = useState(() => initialStates(recent));

  const patch = useCallback((source: SourceId, next: Partial<SourceState>) => {
    setStates((current) => ({ ...current, [source]: { ...current[source], ...next } }));
  }, []);

  const load = useCallback(
    async (source: SourceId) => {
      if (busy.current[source]) return;
      busy.current[source] = true;
      setStates((current) => current[source].loading ? current : {
        ...current, [source]: { ...current[source], loading: true },
      });
      try {
        const data = await callRef.current({ source });
        if (data.error || !data.rows.length) recent.delete(source);
        else recent.set(source, { data, expires: Date.now() + REFRESH_INTERVAL_MS });
        patch(source, { data, error: data.error, loading: false });
      } catch {
        recent.delete(source);
        patch(source, { error: "请求失败，请稍后重试", loading: false });
      } finally {
        busy.current[source] = false;
      }
    },
    [patch, recent],
  );

  const loadAll = useCallback(() => SOURCES.forEach(load), [load]);

  useEffect(() => {
    loadAll();
    const timer = setInterval(() => {
      if (canAutoRefresh(new Date())) loadAll();
    }, REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [loadAll]);

  const needsPreview = states.codex.loading && !states.codex.data && !states.codex.error;
  useEffect(() => {
    if (!needsPreview) return;
    let active = true;
    void preview({}).then((data) => {
      if (!active || !data) return;
      // A late disk read must never overwrite the live result.
      setStates((current) => current.codex.loading && !current.codex.data
        ? { ...current, codex: { ...current.codex, data } }
        : current);
    }).catch(() => {}); // The main request owns errors.
    return () => { active = false; };
  }, [needsPreview, preview]);

  return { states, load, loadAll };
}

type Colors = PluginScreenProps["theme"]["colors"];

const levelColor = (colors: Colors, level: UsageRow["level"]) =>
  level === "danger" ? colors.statusDanger : level === "warning" ? colors.statusWarning : colors.statusSuccess;

function RefreshButton(props: { colors: Colors; loading: boolean; label: string; onPress(): void }) {
  return (
    <Pressable disabled={props.loading} onPress={props.onPress} accessibilityRole="button" accessibilityLabel={props.label}>
      <Text style={{ color: props.loading ? props.colors.foregroundMuted : props.colors.accent }}>
        {props.loading ? "查询中…" : props.label}
      </Text>
    </Pressable>
  );
}

function UsageRowView(props: { colors: Colors; row: UsageRow }) {
  const { colors, row } = props;
  return (
    <SettingsRow label={row.label} hint={row.detail}>
      <View style={{ alignItems: "flex-end", gap: 6, minWidth: 140 }}>
        <Text style={{ color: colors.foreground }}>{row.value}</Text>
        {typeof row.percent === "number" ? (
          <View style={{ width: 140, height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: "hidden" }}>
            <View
              style={{
                height: 4,
                width: `${Math.max(0, Math.min(100, row.percent))}%`,
                backgroundColor: levelColor(colors, row.level),
              }}
            />
          </View>
        ) : null}
      </View>
    </SettingsRow>
  );
}

const SourceSection = memo(function SourceSection(props: { colors: Colors; source: SourceId; state: SourceState; onRefresh(source: SourceId): void }) {
  const { colors, source, state } = props;
  const name = SOURCE_NAMES[source];
  const note = (text: string, color: string) => (
    <View style={{ padding: 12 }}>
      <Text style={{ color }}>{text}</Text>
    </View>
  );
  return (
    <SettingsSection
      title={name}
      trailing={<RefreshButton colors={colors} loading={state.loading} label="刷新" onPress={() => props.onRefresh(source)} />}
    >
      <SettingsCard>
        {state.error
          ? note(state.error, colors.statusDanger)
          : !state.data
            ? note(state.loading ? "正在查询用量…" : "暂无用量数据，可手动刷新", colors.foregroundMuted)
            : state.data.rows.length === 0
              ? note("暂无用量数据", colors.foregroundMuted)
              : state.data.rows.map((row) => <UsageRowView key={row.label} colors={colors} row={row} />)}
      </SettingsCard>
    </SettingsSection>
  );
});

function UsageScreen(props: PluginScreenProps & { recent: RecentUsage }) {
  const { colors } = props.theme;
  const { states, load, loadAll } = useUsage(props.recent);
  const loading = SOURCES.some((source) => states[source].loading);
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 16, width: "100%", maxWidth: 720, alignSelf: "center" }}>
      <View style={{ alignItems: "flex-end" }}>
        <RefreshButton colors={colors} loading={loading} label="刷新全部" onPress={loadAll} />
      </View>
      {SOURCES.map((source) => (
        <SourceSection key={source} colors={colors} source={source} state={states[source]} onRefresh={load} />
      ))}
    </ScrollView>
  );
}

function UsageSidebarItem(props: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Gauge"
      label="用量"
      active={props.currentScreen?.screenId === SCREEN_ID}
      onPress={() => props.openScreen({ screenId: SCREEN_ID })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  // Scoped to this host's plugin instance. Reopening always revalidates all sources.
  const recent: RecentUsage = new Map();
  const removeScreen = client.addScreen({
    id: SCREEN_ID,
    title: "用量",
    Component: (props) => <UsageScreen {...props} recent={recent} />,
  });
  const removeItem = client.addSidebarHeaderItem({ id: "paseo-usg", title: "用量", Component: UsageSidebarItem });
  return () => {
    removeItem();
    removeScreen();
  };
}
