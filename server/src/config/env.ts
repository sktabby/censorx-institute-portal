import { z } from "zod";
import "dotenv/config";

const optionalString = z.preprocess((value) => (value === "" ? undefined : value), z.string().optional());
const optionalEmail = z.preprocess((value) => (value === "" ? undefined : value), z.string().email().optional());
const optionalPort = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.coerce.number().int().positive().optional()
);

/**
 * All backend environment variables are validated at process startup.
 * If a required variable is missing/invalid, the process fails fast
 * with a clear error instead of failing later at request time.
 */
const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(8080),
    CLIENT_ORIGINS: z.string().min(1, "CLIENT_ORIGINS is required (comma separated list)"),

    GOOGLE_APPLICATION_CREDENTIALS: z.string().optional(),
    FIREBASE_PROJECT_ID: z.string().optional(),
    FIREBASE_CLIENT_EMAIL: z.string().optional(),
    FIREBASE_PRIVATE_KEY: z.string().optional(),

    ORG_CODE_PEPPER: z
      .string()
      .min(32, "ORG_CODE_PEPPER must be a long, high-entropy secret (>=32 chars)"),

    /**
     * Encrypts the full activation codes stored for school download (AES-256-GCM).
     * Optional: when missing, codes are not stored and the portal's download shows them as
     * unavailable. Independent of ORG_CODE_PEPPER — changing one never affects the other.
     * Rotating or losing this key makes every stored code unreadable; back it up.
     */
    CODE_VAULT_KEY: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z.string().min(32, "CODE_VAULT_KEY must be a long, high-entropy secret (>=32 chars)").optional()
    ),

    SMTP_HOST: optionalString,
    SMTP_PORT: optionalPort,
    SMTP_USER: optionalString,
    SMTP_PASSWORD: optionalString,
    SMTP_FROM_EMAIL: optionalEmail,

    APP_CHECK_ENFORCED: z
      .string()
      .default("false")
      .transform((v) => v === "true"),

    ALLOW_ADMIN_BOOTSTRAP: z
      .string()
      .default("false")
      .transform((v) => v === "true"),

    TRUST_PROXY: z.string().default("1"),
    LOG_LEVEL: z.string().default("info"),

    /**
     * Expiry sweep: materialises EXPIRED onto past-due subscriptions,
     * licenses and codes. Read-time projection remains the fallback, so
     * disabling the sweep degrades data freshness but never correctness.
     */
    EXPIRY_SWEEP_ENABLED: z
      .string()
      .default("true")
      .transform((v) => v === "true"),
    /**
     * Cron is evaluated in the SERVER's local timezone, which on Render is UTC.
     *
     * Default "45 21 * * *" = 21:45 UTC = 03:15 AM IST (Asia/Kolkata) the NEXT
     * day. IST is UTC+5:30 with no DST, so this holds year-round.
     *
     * Do NOT "correct" this to "15 3 * * *" — that reads as 3:15 AM but would
     * actually fire at 08:45 IST, in the middle of the school working day.
     */
    EXPIRY_SWEEP_CRON: z.string().default("45 21 * * *"),
    EXPIRY_SWEEP_RUN_ON_BOOT: z
      .string()
      .default("false")
      .transform((v) => v === "true"),

    /**
     * Batch notifications run right after the expiry sweep on the same schedule:
     * "ends in N days" (email + in-app) and "batch ended" (email with our contact
     * details + in-app). Disable to send nothing.
     */
    BATCH_NOTIFICATIONS_ENABLED: z
      .string()
      .default("true")
      .transform((v) => v === "true"),
    BATCH_REMINDER_DAYS: z.coerce.number().int().min(1).max(60).default(3),

    /**
     * Cloud Run sets K_SERVICE. There the Admin SDK uses the service's own service account
     * (Application Default Credentials), so no key file or private key is needed or wanted.
     */
    K_SERVICE: optionalString,

    /**
     * POST /api/v1/internal/expiry-sweep accepts only a Google-signed OIDC token whose
     * audience is SWEEP_OIDC_AUDIENCE and whose email is SWEEP_INVOKER_SERVICE_ACCOUNT
     * (the Cloud Scheduler job's service account). Both unset = the endpoint is off (404).
     */
    SWEEP_OIDC_AUDIENCE: optionalString,
    SWEEP_INVOKER_SERVICE_ACCOUNT: optionalEmail,
  })
  .superRefine((val, ctx) => {
    const hasServiceAccountFile = !!val.GOOGLE_APPLICATION_CREDENTIALS;
    const hasDiscreteCreds =
      !!val.FIREBASE_PROJECT_ID && !!val.FIREBASE_CLIENT_EMAIL && !!val.FIREBASE_PRIVATE_KEY;
    const onCloudRun = !!val.K_SERVICE && !!val.FIREBASE_PROJECT_ID;

    if (!hasServiceAccountFile && !hasDiscreteCreds && !onCloudRun) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Provide GOOGLE_APPLICATION_CREDENTIALS (local dev), or FIREBASE_PROJECT_ID on Cloud Run " +
          "(uses the service's own service account), or FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY.",
      });
    }

    if (!!val.SWEEP_OIDC_AUDIENCE !== !!val.SWEEP_INVOKER_SERVICE_ACCOUNT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Set both SWEEP_OIDC_AUDIENCE and SWEEP_INVOKER_SERVICE_ACCOUNT, or neither.",
      });
    }

    if (val.NODE_ENV === "production" && val.ORG_CODE_PEPPER.startsWith("local-test-pepper")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "ORG_CODE_PEPPER is the local test pepper. In production it must come from Secret Manager.",
      });
    }

    if (val.NODE_ENV === "production") {
      const origins = val.CLIENT_ORIGINS.split(",").map((o) => o.trim());
      const bad = origins.filter((o) => o === "*" || !/^https:\/\/[a-z0-9.-]+$/i.test(o));
      if (bad.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `In production CLIENT_ORIGINS must list exact https:// origins only (no "*", no paths). Rejected: ${bad.join(", ")}`,
        });
      }
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // eslint-disable-next-line no-console
  const flat = parsed.error.flatten();
  console.error("Invalid environment configuration:", flat.fieldErrors, flat.formErrors);
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;

const smtpKeys = ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM_EMAIL"] as const;
const missingSmtpKeys = smtpKeys.filter((key) => !parsed.data[key]);
if (missingSmtpKeys.length > 0) {
  // eslint-disable-next-line no-console
  console.warn(`SMTP email is not fully configured. Missing: ${missingSmtpKeys.join(", ")}`);
}

if (!parsed.data.CODE_VAULT_KEY) {
  // eslint-disable-next-line no-console
  console.warn(
    "CODE_VAULT_KEY is not set. Full activation codes will not be stored, so schools cannot download them from the portal."
  );
}
