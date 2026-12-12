import { z } from "zod";

/**
 * Where a Factory API key lives. It is a locator, never the key itself.
 * - env: name of a variable in the daemon's own environment.
 * - paseo-config: id of a provider in Paseo's config.json whose `env` holds the key.
 */
export const inputSchema = z
  .object({
    store: z.enum(["env", "paseo-config"]),
    locator: z.string().min(1),
  })
  .strict();
export type UsageInput = z.infer<typeof inputSchema>;
