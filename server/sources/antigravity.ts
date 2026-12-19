import { execFile } from "node:child_process";
import type { SourceResult } from "../../shared/rpc.js";
import { failure, formatLocal, rowsFromItems, type UsageItem } from "./common.js";

interface Bucket {
  name?: string;
  window?: string;
  remaining_fraction?: number | null;
  reset_time?: string;
}

type Group = { name?: string; buckets?: Bucket[] };

function parseUsage(stdout: string) {
  return JSON.parse(stdout) as { status?: string; command?: { name?: string; data?: { groups?: Group[] } } };
}

function queryUsage(): Promise<Group[]> {
  return new Promise((resolve, reject) => {
    const child = execFile("agy", ["usage", "--json"], {
      timeout: 20_000, windowsHide: true, maxBuffer: 4 << 20,
    }, (error, stdout) => {
      if (error) return reject(error);
      try {
        resolve(parseUsage(stdout).command?.data?.groups ?? []);
      } catch (error) {
        reject(error);
      }
    });
    // agy can spend another second shutting down after printing a complete
    // success response. For split output, let execFile assemble the full JSON.
    child.stdout?.once("data", (chunk) => {
      try {
        const { status, command } = parseUsage(chunk.toString());
        if (status === "SUCCESS" && command?.name === "usage" && command.data?.groups?.length) {
          resolve(command.data.groups);
        }
      } catch {
        // A partial first chunk is normal.
      }
    });
  });
}

const WINDOW_PATTERN = /^(\d+)([smhd])$/;
const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };
const UNIT_NAMES: Record<string, string> = { s: "秒", m: "分钟", h: "小时", d: "天" };

const windowOf = (bucket: Bucket) => (bucket.window ?? "").trim().toLowerCase();

/** Window length in seconds, for sorting short to long; unknown windows sort last. */
function windowSeconds(bucket: Bucket): number {
  const window = windowOf(bucket);
  if (window === "daily") return 86400;
  if (window === "weekly") return 604800;
  const match = WINDOW_PATTERN.exec(window);
  return match ? Number(match[1]) * (UNIT_SECONDS[match[2] ?? ""] ?? 0) : Number.MAX_SAFE_INTEGER;
}

function windowLabel(bucket: Bucket): string {
  const window = windowOf(bucket);
  if (window === "daily") return "每日";
  if (window === "weekly") return "每周";
  const match = WINDOW_PATTERN.exec(window);
  if (match) return `${match[1]} ${UNIT_NAMES[match[2] ?? ""]}`;
  return (bucket.name ?? "").trim();
}

export async function loadAntigravity(): Promise<SourceResult> {
  let groups: Group[];
  try {
    groups = await queryUsage();
  } catch (error) {
    if (error instanceof SyntaxError) return failure("agy usage 返回的数据格式异常");
    return failure(
      (error as NodeJS.ErrnoException).code === "ENOENT"
        ? "未找到 agy 命令，请先安装 Antigravity CLI 并加入 PATH"
        : "agy usage 执行失败，请检查网络或登录状态后刷新",
    );
  }
  const items: UsageItem[] = [];
  for (const group of groups) {
    const title = (group.name ?? "").trim();
    const buckets = [...(group.buckets ?? [])].sort((a, b) => windowSeconds(a) - windowSeconds(b));
    for (const bucket of buckets) {
      const fraction = bucket.remaining_fraction;
      const used = typeof fraction === "number" && fraction >= 0 && fraction <= 1 ? Math.round((1 - fraction) * 100) : null;
      const resetAt = bucket.reset_time ? new Date(bucket.reset_time) : null;
      const reset = resetAt && !Number.isNaN(resetAt.getTime()) ? formatLocal(resetAt, "seconds") : "";
      if (used === null && reset === "") continue;
      let window = windowLabel(bucket);
      if (window === title) window = "";
      items.push({ label: [title, window].filter(Boolean).join(" · ") || "模型配额", used, reset });
    }
  }
  return items.length > 0 ? { error: "", rows: rowsFromItems(items) } : failure("当前 Antigravity 账号暂无模型用量数据");
}
