import type { SourceResult, UsageRow } from "../../shared/rpc.js";

export interface UsageItem {
  label: string;
  /** Percent used, or null when the provider did not report it. */
  used: number | null;
  reset: string;
}

const LABELS: Record<string, string> = { "5h": "5 小时", "7d": "7 天", "1m": "月度" };

export const failure = (error: string): SourceResult => ({ error, rows: [] });

const pad = (value: number) => String(value).padStart(2, "0");

export function formatLocal(date: Date, style: "minutes" | "seconds"): string {
  const day = `${date.getFullYear()}${style === "minutes" ? "-" : "/"}${pad(date.getMonth() + 1)}${style === "minutes" ? "-" : "/"}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}${style === "seconds" ? ":" + pad(date.getSeconds()) : ""}`;
  return `${day} ${time}`;
}

export function levelOfRemaining(remaining: number): UsageRow["level"] {
  if (remaining < 10) return "danger";
  if (remaining <= 30) return "warning";
  return "ok";
}

/** Remaining quota rows, one per window, as deck's usage page shows them. */
export function rowsFromItems(items: UsageItem[]): UsageRow[] {
  return items.map((item) => {
    const remaining = item.used === null ? null : Math.round(Math.max(0, Math.min(100, 100 - item.used)));
    return {
      label: LABELS[item.label] ?? item.label,
      value: remaining === null ? "—" : `${remaining}% 剩余`,
      detail: `重置时间：${item.reset || "—"}`,
      percent: remaining,
      level: remaining === null ? undefined : levelOfRemaining(remaining),
    };
  });
}

export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
}
