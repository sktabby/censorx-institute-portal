import rateLimit from "express-rate-limit";

export const publicRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { code: "RATE_LIMITED", message: "Too many requests. Please try again later." } },
});

/**
 * Code generation and replacement: each call can write hundreds of documents, so cap it well
 * below the general admin limit. Keyed per signed-in portal user, falling back to IP.
 */
export const codeGenerationRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as { firebaseUid?: string }).firebaseUid ?? req.ip ?? "unknown",
  message: { success: false, error: { code: "RATE_LIMITED", message: "Too many code requests. Please wait a few minutes." } },
});

export const adminRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: true,
  legacyHeaders: false,
});
