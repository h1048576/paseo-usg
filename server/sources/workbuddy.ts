import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SourceResult, UsageRow } from "../../shared/rpc.js";
import { failure, fetchWithTimeout } from "./common.js";

const USAGE_URL = "https://www.codebuddy.cn/billing/meter/get-enterprise-user-usage";
const DAILY_USAGE_URL = "https://www.codebuddy.cn/billing/meter/get-user-daily-usage";
const AUTH_PATH = ["AppData", "Local", "CodeBuddyExtension", "Data", "Public", "auth", "Tencent-Cloud.coding-copilot.info"];
const TIMEOUT_MS = 15_000;

/** The credits API counts the current day in Beijing time, whatever this machine's zone is. */
function beijingDate(): string {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** The response's `data` when the HTTP status and business `code` are both fine; null for a business error. */
async function post(url: string, headers: Record<string, string>, body: unknown) {
  const response = await fetchWithTimeout(url, { method: "POST", headers, body: JSON.stringify(body) }, TIMEOUT_MS);
  if (!response.ok) return { status: response.status, data: null };
  const result = (await response.json()) as { code?: number; data?: Record<string, unknown> };
  return { status: response.status, data: result.code === 0 ? (result.data ?? {}) : null };
}

function credits(value: unknown): number | null {
  const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
}

const formatCredit = (value: number) => String(Math.trunc(value));

async function loadToday(headers: Record<string, string>): Promise<string> {
  const date = beijingDate();
  try {
    const { data } = await post(DAILY_USAGE_URL, headers, {
      startTime: `${date} 00:00:00`,
      endTime: `${date} 23:59:59`,
      pageNum: 1,
      pageSize: 1,
    });
    if (!data) return "查询失败";
    const list = data.data;
    if (!Array.isArray(list)) return "数据异常";
    if (list.length === 0) return credits(data.total) === 0 ? "0" : "数据异常";
    const credit = credits((list[0] as { credit?: unknown } | undefined)?.credit);
    return credit === null ? "数据异常" : formatCredit(credit);
  } catch {
    return "查询失败";
  }
}

export async function loadWorkbuddy(): Promise<SourceResult> {
  let info: { account?: { enterpriseId?: unknown }; auth?: { accessToken?: unknown } };
  try {
    info = JSON.parse((await fs.readFile(join(homedir(), ...AUTH_PATH), "utf8")).replace(/^\uFEFF/, ""));
  } catch {
    return failure("无法读取登录信息，请先登录 CodeBuddy");
  }
  const enterpriseId = typeof info.account?.enterpriseId === "string" ? info.account.enterpriseId.trim() : "";
  const accessToken = typeof info.auth?.accessToken === "string" ? info.auth.accessToken.trim() : "";
  if (!enterpriseId || !accessToken) return failure("登录信息缺少 enterpriseId 或 accessToken");
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    "x-enterprise-id": enterpriseId,
    "Content-Type": "application/json",
  };
  // 两个接口相互独立，今日积分查询失败时仍然展示月度积分。
  const todayRequest = loadToday(headers);
  let result;
  try {
    result = await post(USAGE_URL, headers, {});
  } catch {
    return failure("积分查询失败，请检查网络或登录状态");
  }
  if (result.status === 401 || result.status === 403) return failure("登录失效或无权限，请重新登录 CodeBuddy");
  if (result.status < 200 || result.status >= 300) return failure(`积分查询失败（HTTP ${result.status}）`);
  if (!result.data) return failure("积分接口返回业务错误，请稍后重试");
  const used = credits(result.data.credit);
  const limit = credits(result.data.limitNum);
  if (used === null || limit === null) return failure("积分接口返回的数据格式异常");

  const today = await todayRequest;
  const percent = limit > 0 ? (used / limit) * 100 : null;
  const rows: UsageRow[] = [
    { label: "今日", value: /^\d+$/.test(today) ? `${today} 已用` : today },
    {
      label: "月度",
      value: `${formatCredit(used)} / ${formatCredit(limit)}`,
      percent,
      level: percent === null ? undefined : percent > 90 ? "danger" : percent >= 70 ? "warning" : "ok",
    },
  ];
  return { error: "", rows };
}
