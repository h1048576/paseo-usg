import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SourceResult } from "../../shared/rpc.js";
import { failure, fetchWithTimeout, formatLocal, rowsFromItems, type UsageItem } from "./common.js";

const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const TAIL_BYTES = 2 << 20;

interface Auth {
  accessToken: string;
  accountId: string;
}

interface Window {
  usedPercent: number | null;
  windowSeconds: number;
  resetAt: number;
}

const codexHome = () => process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");

function jwtExpired(token: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const claims = JSON.parse(Buffer.from(parts[1] ?? "", "base64url").toString("utf8")) as { exp?: number };
    return typeof claims.exp === "number" && claims.exp > 0 && Date.now() / 1000 >= claims.exp;
  } catch {
    return false;
  }
}

/** Reads the ChatGPT login only. It never refreshes or writes, so it cannot fight Codex's own token rotation. */
async function readAuth(home: string): Promise<{ auth: Auth } | { message: string }> {
  let file: { tokens?: { access_token?: string; account_id?: string } };
  try {
    file = JSON.parse(await fs.readFile(join(home, "auth.json"), "utf8"));
  } catch {
    return { message: "未找到 Codex 登录信息，请先登录 Codex" };
  }
  const accessToken = file.tokens?.access_token?.trim();
  if (!accessToken) return { message: "Codex 未使用 ChatGPT 账号登录，无法查询用量" };
  if (jwtExpired(accessToken)) return { message: "Codex 登录已过期，请打开一次 Codex 后刷新" };
  return { auth: { accessToken, accountId: file.tokens?.account_id ?? "" } };
}

function windowLabel(seconds: number, index: number): string {
  if (seconds <= 0) return index === 0 ? "主要周期" : "次要周期";
  if (seconds % 604800 === 0) return `${seconds / 604800} 周`;
  if (seconds % 86400 === 0) return `${seconds / 86400} 天`;
  if (seconds % 3600 === 0) return `${seconds / 3600} 小时`;
  return `${Math.round(seconds / 60)} 分钟`;
}

function itemsOf(windows: Array<Window | null | undefined>, suffix: string): UsageItem[] {
  const items: UsageItem[] = [];
  windows.forEach((window, index) => {
    if (!window) return;
    items.push({
      label: windowLabel(window.windowSeconds, index) + suffix,
      used: window.usedPercent === null ? null : Math.round(window.usedPercent),
      reset: window.resetAt > 0 ? formatLocal(new Date(window.resetAt * 1000), "seconds") : "—",
    });
  });
  return items;
}

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

async function fetchUsage(auth: Auth): Promise<{ items: UsageItem[] } | { message: string }> {
  let response: Response;
  try {
    response = await fetchWithTimeout(
      USAGE_URL,
      {
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          "User-Agent": "codex-cli",
          ...(auth.accountId ? { "chatgpt-account-id": auth.accountId } : {}),
        },
      },
      10_000,
    );
  } catch {
    return { message: "Codex 用量查询失败，请检查网络" };
  }
  if (response.status === 401 || response.status === 403) return { message: "Codex 登录已失效，请打开一次 Codex 后刷新" };
  if (!response.ok) return { message: `Codex 用量查询失败（HTTP ${response.status}）` };
  type Raw = { used_percent?: unknown; limit_window_seconds?: unknown; reset_at?: unknown } | null | undefined;
  let rateLimit: { primary_window?: Raw; secondary_window?: Raw } | undefined;
  try {
    rateLimit = ((await response.json()) as { rate_limit?: typeof rateLimit }).rate_limit;
  } catch {
    rateLimit = undefined;
  }
  if (!rateLimit) return { message: "当前 Codex 账号暂无用量数据，请检查登录状态或账号类型" };
  const toWindow = (raw: Raw): Window | null =>
    raw ? { usedPercent: num(raw.used_percent), windowSeconds: num(raw.limit_window_seconds) ?? 0, resetAt: num(raw.reset_at) ?? 0 } : null;
  const items = itemsOf([toWindow(rateLimit.primary_window), toWindow(rateLimit.secondary_window)], "");
  return items.length > 0 ? { items } : { message: "当前 Codex 账号暂无用量数据" };
}

/** Keep the five newest files across all days, including resumed older sessions. */
async function recentRollouts(root: string) {
  const newest: Array<{ path: string; time: number }> = [];
  const batch: string[] = [];
  async function flush() {
    const files = await Promise.all(batch.splice(0).map(async (path) => {
      const info = await fs.stat(path).catch(() => null);
      return info && { path, time: info.mtimeMs };
    }));
    for (const file of files) {
      if (!file || (newest.length === 5 && file.time <= newest[4]!.time)) continue;
      newest.push(file);
      newest.sort((a, b) => b.time - a.time);
      if (newest.length > 5) newest.pop();
    }
  }
  async function visit(dir: string) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory()) {
        await visit(join(dir, entry.name));
      } else if (entry.name.startsWith("rollout-") && entry.name.endsWith(".jsonl")) {
        batch.push(join(dir, entry.name));
        if (batch.length === 16) await flush();
      }
    }
  }
  await visit(root);
  if (batch.length) await flush();
  return newest;
}

const RATE_LIMITS = Buffer.from('"rate_limits"');

/** Read backwards until a usable quota is found. Keep split UTF-8 lines as bytes. */
async function* quotaLines(path: string) {
  const handle = await fs.open(path, "r").catch(() => null);
  if (!handle) return;
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - TAIL_BYTES);
    let end = size;
    const pieces: Buffer[] = [];
    while (end > start) {
      const length = Math.min(end - start, 64 * 1024);
      const chunk = Buffer.allocUnsafe(length);
      end -= length;
      const { bytesRead } = await handle.read(chunk, 0, length, end);
      if (bytesRead !== length) return;
      let right = length;
      while (right > 0) {
        const newline = chunk.lastIndexOf(10, right - 1);
        const part = chunk.subarray(newline + 1, right);
        if (newline < 0) {
          pieces.push(part);
          break;
        }
        const line = pieces.length ? Buffer.concat([part, ...pieces.reverse()]) : part;
        pieces.length = 0;
        if (line.includes(RATE_LIMITS)) yield line.toString("utf8");
        right = newline;
      }
    }
    if (start === 0 && pieces.length) {
      const first = Buffer.concat(pieces.reverse());
      if (first.includes(RATE_LIMITS)) yield first.toString("utf8");
    }
  } finally {
    await handle.close();
  }
}
/** The quota Codex last wrote to its session log: offline, but only as fresh as the last conversation. */
async function readSessionUsage(home: string): Promise<UsageItem[]> {
  const files = await recentRollouts(join(home, "sessions"));
  type Limit = { used_percent?: unknown; window_minutes?: unknown; resets_at?: unknown } | null | undefined;
  for (const file of files) {
    for await (const line of quotaLines(file.path)) {
      let limits: { primary?: Limit; secondary?: Limit } | undefined;
      try {
        limits = (JSON.parse(line) as { payload?: { rate_limits?: typeof limits } }).payload?.rate_limits;
      } catch {
        continue;
      }
      if (!limits) continue;
      const now = Date.now() / 1000;
      const windows = [limits.primary, limits.secondary].map((source): Window | null => {
        if (!source) return null;
        const resetAt = num(source.resets_at) ?? 0;
        // A logged period that already ended means no newer usage: the current one starts at 0.
        if (resetAt > 0 && resetAt <= now) return { usedPercent: 0, windowSeconds: (num(source.window_minutes) ?? 0) * 60, resetAt: 0 };
        return { usedPercent: num(source.used_percent), windowSeconds: (num(source.window_minutes) ?? 0) * 60, resetAt };
      });
      const items = itemsOf(windows, "（会话记录）");
      if (items.length > 0) return items;
    }
  }
  return [];
}

export async function loadCodex(): Promise<SourceResult> {
  const home = codexHome();
  const auth = await readAuth(home);
  let message = "";
  if ("auth" in auth) {
    const result = await fetchUsage(auth.auth);
    if ("items" in result) return { error: "", rows: rowsFromItems(result.items) };
    message = result.message;
  } else {
    message = auth.message;
  }
  const items = await readSessionUsage(home);
  return items.length > 0 ? { error: "", rows: rowsFromItems(items) } : failure(message);
}
