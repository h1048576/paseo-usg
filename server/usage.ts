import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type {
  UsageAccount,
  UsageReport,
  UsageScope,
  UsageWindow,
} from "@getpaseo/plugin/server/usage";
import type { UsageInput } from "../shared/input.js";

const LIMITS_URL = "https://api.factory.ai/api/billing/limits";
const KEY_NAME = "FACTORY_API_KEY";

// A provider id is user-chosen, so the key in a session env is the stronger signal.
const FACTORY_PROVIDERS = new Set(["factory-droid", "droid", "factory"]);

const optionalNumber = z.preprocess(
  (value) =>
    typeof value === "number" || (typeof value === "string" && value.trim() !== "")
      ? value
      : undefined,
  z.coerce.number().finite().optional(),
);
const windowSchema = z
  .object({
    usedPercent: optionalNumber,
    windowEnd: z.string().nullish().catch(undefined),
  })
  .nullish();
const responseSchema = z.object({
  limits: z.object({
    standard: z.object({
      fiveHour: windowSchema,
      weekly: windowSchema,
      monthly: windowSchema,
    }),
  }),
});

const configSchema = z.object({
  agents: z
    .object({
      providers: z.record(
        z.string(),
        z.object({ env: z.record(z.string(), z.unknown()).optional() }).passthrough(),
      ),
    })
    .partial()
    .optional(),
});

/** Paseo's own config; the key can live in a provider's `env` rather than in the daemon's environment. */
function paseoConfigPath(): string {
  return join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "config.json");
}

/** Env names are matched after trimming: a stray space in config.json would otherwise hide the key. */
export function findKey(env: Record<string, unknown> | undefined): string | undefined {
  for (const [name, value] of Object.entries(env ?? {})) {
    if (name.trim() === KEY_NAME && typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

async function readProviderEnvs(): Promise<Map<string, Record<string, unknown>>> {
  try {
    const config = configSchema.parse(JSON.parse(await fs.readFile(paseoConfigPath(), "utf8")));
    const providers = new Map<string, Record<string, unknown>>();
    for (const [id, provider] of Object.entries(config.agents?.providers ?? {})) {
      if (provider.env) providers.set(id, provider.env);
    }
    return providers;
  } catch {
    return new Map();
  }
}

async function readToken(input: UsageInput): Promise<string | undefined> {
  if (input.store === "env") return findKey({ [input.locator]: process.env[input.locator] });
  return findKey((await readProviderEnvs()).get(input.locator));
}

function accountOf(token: string, input: UsageInput): UsageAccount {
  return {
    key: createHash("sha256").update(token).digest("hex"),
    label: `API key …${token.slice(-4)}`,
    harness: "Factory Droid",
    input,
  };
}

/** Lists each distinct key once, whichever store it was found in. */
async function discoverFromStores(): Promise<UsageAccount[]> {
  const accounts = new Map<string, UsageAccount>();
  const add = (token: string | undefined, input: UsageInput) => {
    if (!token) return;
    const account = accountOf(token, input);
    if (!accounts.has(account.key)) accounts.set(account.key, account);
  };
  add(findKey(process.env), { store: "env", locator: KEY_NAME });
  for (const [id, env] of await readProviderEnvs()) {
    add(findKey(env), { store: "paseo-config", locator: id });
  }
  return [...accounts.values()];
}

export async function discover(): Promise<UsageAccount[]> {
  return discoverFromStores();
}

export async function discoverSession(
  scope: Extract<UsageScope, { kind: "session" }>,
): Promise<UsageAccount[]> {
  const sessionToken = findKey(scope.env);
  if (!sessionToken && !FACTORY_PROVIDERS.has(scope.provider)) return [];
  const stored = await discoverFromStores();
  if (!sessionToken) {
    const own = stored.find(
      (account) => (account.input as UsageInput).locator === scope.provider,
    );
    return own ? [own] : stored.slice(0, 1);
  }
  // The input is a locator, so a key present only in this session's env cannot be reached later.
  const key = createHash("sha256").update(sessionToken).digest("hex");
  return stored.filter((account) => account.key === key);
}

function toWindow(
  slot: z.infer<typeof windowSchema>,
  meta: Pick<UsageWindow, "id" | "label" | "shortLabel" | "summary">,
): UsageWindow | null {
  if (slot?.usedPercent === undefined) return null;
  const usedPct = Math.max(0, Math.min(100, slot.usedPercent));
  const end = slot.windowEnd ? new Date(slot.windowEnd) : null;
  return {
    ...meta,
    usedPct,
    remainingPct: 100 - usedPct,
    resetsAt: end && !Number.isNaN(end.getTime()) ? end.toISOString() : null,
    tone: usedPct > 90 ? "danger" : usedPct >= 70 ? "warning" : "ok",
  };
}

export async function fetchUsage(
  input: UsageInput,
  fetchApi: typeof fetch = fetch,
): Promise<UsageReport> {
  const token = await readToken(input);
  if (!token) throw new Error("Factory API key no longer exists");
  return fetchApi === fetch ? requestUsage(token) : queryLimits(token, fetchApi);
}

/** The page needs only the first account, in the same order as discoverFromStores. */
export async function fetchFirstUsage(): Promise<UsageReport | undefined> {
  const token = process.env[KEY_NAME]?.trim();
  if (token) return requestUsage(token);
  for (const env of (await readProviderEnvs()).values()) {
    const key = findKey(env);
    if (key) return requestUsage(key);
  }
}

// The native usage panel and the plugin page may refresh the same account together.
const pending = new Map<string, Promise<UsageReport>>();

function requestUsage(token: string): Promise<UsageReport> {
  const key = createHash("sha256").update(token).digest("hex");
  const existing = pending.get(key);
  if (existing) return existing;
  const request = queryLimits(token, fetch).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

async function queryLimits(token: string, fetchApi: typeof fetch): Promise<UsageReport> {
  const res = await fetchApi(LIMITS_URL, {
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (res.status === 401 || res.status === 403) {
    return { status: "unavailable", problem: { kind: "rejected", status: res.status } };
  }
  if (!res.ok) throw new Error(`Factory usage API returned ${res.status}`);

  const { fiveHour, weekly, monthly } = responseSchema.parse(await res.json()).limits.standard;
  const windows = [
    toWindow(fiveHour, { id: "five_hour", label: "5-hour", shortLabel: "5h", summary: true }),
    toWindow(weekly, { id: "weekly", label: "Weekly", shortLabel: "wk", summary: true }),
    toWindow(monthly, { id: "monthly", label: "Monthly", shortLabel: "mo" }),
  ].filter((window): window is UsageWindow => window !== null);

  if (windows.length === 0) {
    return {
      status: "unavailable",
      problem: { kind: "no_quota", detail: "Factory reported no usage limits" },
    };
  }
  return { status: "available", windows, balances: [], details: [] };
}
