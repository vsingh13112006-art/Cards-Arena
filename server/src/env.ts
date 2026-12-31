import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_ORIGINS: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.string().url().optional(),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1).optional(),
}).superRefine((value, context) => {
  if (Boolean(value.SUPABASE_URL) !== Boolean(value.SUPABASE_PUBLISHABLE_KEY)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY must be configured together",
    });
  }
});

export function parseServerEnv(source: NodeJS.ProcessEnv) {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid server environment: ${parsed.error.message}`);
  }

  const origins: string[] = [];
  for (const entry of parsed.data.WEB_ORIGINS.split(",")) {
    const candidate = entry.trim();
    if (!candidate) continue;

    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      throw new Error("Invalid server environment: WEB_ORIGINS contains an invalid URL");
    }

    const isHttpOrigin = url.protocol === "http:" || url.protocol === "https:";
    const hasOnlyOrigin = url.pathname === "/" && !url.search && !url.hash &&
      !url.username && !url.password;
    if (!isHttpOrigin || !hasOnlyOrigin || candidate.includes("*") ||
        (parsed.data.NODE_ENV === "production" && url.protocol !== "https:")) {
      throw new Error("Invalid server environment: WEB_ORIGINS must contain explicit safe origins");
    }
    origins.push(url.origin);
  }

  if (origins.length === 0) {
    throw new Error("Invalid server environment: WEB_ORIGINS must contain at least one origin");
  }
  if (new Set(origins).size !== origins.length) {
    throw new Error("Invalid server environment: WEB_ORIGINS contains duplicate origins");
  }

  if (parsed.data.NODE_ENV === "production") {
    if (!parsed.data.DATABASE_URL || !parsed.data.SUPABASE_URL ||
        !parsed.data.SUPABASE_PUBLISHABLE_KEY) {
      throw new Error("Invalid server environment: production requires database and Supabase credentials");
    }
    if (new URL(parsed.data.SUPABASE_URL).protocol !== "https:") {
      throw new Error("Invalid server environment: production SUPABASE_URL must use HTTPS");
    }
  }

  return {
    ...parsed.data,
    webOrigins: origins,
  };
}

export const env = parseServerEnv(process.env);
