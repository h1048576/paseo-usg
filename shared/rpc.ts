import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const SOURCES = ["codex", "droid", "antigravity", "workbuddy"] as const;
export type SourceId = (typeof SOURCES)[number];

const rowSchema = z.object({
  label: z.string(),
  value: z.string(),
  detail: z.string().optional(),
  /** 0-100, fill of the progress bar. */
  percent: z.number().nullable().optional(),
  level: z.enum(["ok", "warning", "danger"]).optional(),
});

const resultSchema = z.object({
  error: z.string(),
  rows: z.array(rowSchema),
});

export type UsageRow = z.infer<typeof rowSchema>;
export type SourceResult = z.infer<typeof resultSchema>;

export const usageRpc = defineRpc({
  name: "paseo-usg.usage",
  input: z.object({ source: z.enum(SOURCES) }),
  output: resultSchema,
});

export const codexPreviewRpc = defineRpc({
  name: "paseo-usg.codex-preview",
  input: z.object({}),
  output: resultSchema.nullable(),
});
