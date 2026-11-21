import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { requireSchedulerOidc } from "../middleware/requireSchedulerOidc";

/**
 * Machine-only routes. Each one is called by exactly one Google service account
 * (Cloud Scheduler) and is never reachable with a portal login.
 */
const router = Router();

router.post(
  "/internal/expiry-sweep",
  requireSchedulerOidc,
  asyncHandler(async (_req, res) => {
    // Loaded on demand so building the app (route tests) never initialises Firestore.
    const { runSweepOnce } = await import("../jobs/expirySweepJob");
    const outcome = await runSweepOnce("scheduler");
    // 200 also when skipped (already running): retrying would not help, and a 5xx would make
    // Cloud Scheduler retry into the same lease. A failed sweep returns 500 so it is retried.
    const status = outcome.sweepError ? 500 : 200;
    res.status(status).json({
      success: !outcome.sweepError,
      data: {
        ran: outcome.ran,
        skippedReason: outcome.skippedReason ?? null,
        writes: outcome.sweep?.writes ?? 0,
        notificationsError: outcome.notificationsError ?? false,
      },
    });
  })
);

export default router;
