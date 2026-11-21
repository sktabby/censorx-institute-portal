import type { NextFunction, Request, Response } from "express";
import { OAuth2Client } from "google-auth-library";
import { env } from "../config/env";
import { logger } from "../config/logger";

const client = new OAuth2Client();

/**
 * Lets a request through only when it carries a Google-signed OIDC ID token minted by Cloud
 * Scheduler for our one invoker service account, with our audience. Everything else gets 404
 * (when the endpoint is not configured) or 401, never a reason.
 */
export async function requireSchedulerOidc(req: Request, res: Response, next: NextFunction) {
  const audience = env.SWEEP_OIDC_AUDIENCE;
  const invoker = env.SWEEP_INVOKER_SERVICE_ACCOUNT;
  if (!audience || !invoker) {
    return res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "The requested resource was not found." } });
  }

  const header = req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const deny = () => res.status(401).json({ success: false, error: { code: "UNAUTHORIZED", message: "Unauthorized." } });
  if (!token) return deny();

  try {
    const ticket = await client.verifyIdToken({ idToken: token, audience });
    const payload = ticket.getPayload();
    const issuerOk = payload?.iss === "https://accounts.google.com" || payload?.iss === "accounts.google.com";
    if (!payload || !issuerOk || payload.email_verified !== true || payload.email !== invoker) {
      logger.warn({ email: payload?.email ?? null }, "Sweep call rejected: token not from the scheduler service account");
      return deny();
    }
    return next();
  } catch (err) {
    logger.warn({ err: (err as Error)?.message }, "Sweep call rejected: invalid OIDC token");
    return deny();
  }
}
