import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const windowSchema = z.object({
  id: z.string(),
  label: z.string(),
  shortLabel: z.string(),
  usedPct: z.number(),
  remainingPct: z.number(),
  resetsAt: z.string().nullable(),
});

const snapshotSchema = z.object({
  status: z.enum(["ok", "no-key", "rejected", "error"]),
  message: z.string().optional(),
  windows: z.array(windowSchema),
});

export type UsageSnapshot = z.infer<typeof snapshotSchema>;

export const usageRpc = defineRpc({
  name: "factory-usage.get",
  input: z.object({}),
  output: snapshotSchema,
});
