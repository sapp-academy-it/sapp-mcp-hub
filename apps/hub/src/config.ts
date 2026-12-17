import { MIN_SHARED_KEY_LENGTH } from '@sapp-mcp-hub/core';
import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HUB_SHARED_KEY: z
    .string({ error: 'HUB_SHARED_KEY is required.' })
    .min(MIN_SHARED_KEY_LENGTH, `HUB_SHARED_KEY must be at least ${MIN_SHARED_KEY_LENGTH} characters.`),
  HUB_ALLOWED_EMAIL_DOMAIN: z.string().trim().min(1).default('sapp.edu.vn'),
  // An explicit list: "all" would silently grow, and a new connector with settings would stop a running hub.
  HUB_CONNECTORS: z
    .string({ error: 'HUB_CONNECTORS is required: the comma-separated connector ids to serve.' })
    .transform((value) =>
      value
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    )
    .refine((ids) => ids.length > 0, 'HUB_CONNECTORS is required: the comma-separated connector ids to serve.'),
  HUB_MAX_CONCURRENT: z.coerce.number().int().min(1).default(20),
  HUB_BODY_LIMIT: z
    .string()
    .trim()
    .regex(/^[1-9]\d*(kb|mb)$/i, 'HUB_BODY_LIMIT must be a size in kb or mb, like 512kb or 1mb.')
    .default('1mb'),
});

export type HubConfig = z.output<typeof schema>;

/** Reads the configuration from environment variables; throws one message listing every problem. */
export function loadConfig(env: Record<string, string | undefined> = process.env): HubConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `- ${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
  }
  return parsed.data;
}
