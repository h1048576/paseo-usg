import type { SourceResult } from "../../shared/rpc.js";
import type { UsageInput } from "../../shared/input.js";
import { discover, fetchUsage } from "../usage.js";
import { failure, formatLocal, rowsFromItems, type UsageItem } from "./common.js";

const WINDOW_LABELS: Record<string, string> = { five_hour: "5h", weekly: "7d", monthly: "1m" };

export async function loadDroid(): Promise<SourceResult> {
  const [account] = await discover();
  if (!account) return failure("未设置环境变量 FACTORY_API_KEY，无法查询用量");
  let report;
  try {
    report = await fetchUsage(account.input as UsageInput);
  } catch {
    return failure("用量查询失败，请检查网络");
  }
  if (report.status !== "available") {
    return failure(
      report.status === "unavailable" && report.problem.kind === "rejected"
        ? "FACTORY_API_KEY 无效或无权限"
        : "暂无用量数据",
    );
  }
  const items: UsageItem[] = report.windows.map((window) => ({
    label: WINDOW_LABELS[window.id] ?? window.label,
    used: typeof window.usedPct === "number" ? Math.round(window.usedPct) : null,
    reset: window.resetsAt ? formatLocal(new Date(window.resetsAt), "minutes") : "-",
  }));
  return { error: "", rows: rowsFromItems(items) };
}
