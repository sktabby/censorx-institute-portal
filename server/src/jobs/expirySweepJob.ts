import cron, { type ScheduledTask } from "node-cron";
import { Timestamp } from "firebase-admin/firestore";
import { env } from "../config/env";
import { logger } from "../config/logger";
import { Collections } from "../config/collections";
import { db } from "../repositories/firestoreRepository";
import { runExpirySweep, type ExpirySweepResult } from "../services/expirySweepService";
import { runBatchNotifications } from "../services/notificationService";

let task: ScheduledTask | null = null;
/** Guards against a slow sweep overlapping the next tick on the same instance. */
let running = false;

/** A lease older than this is treated as abandoned (a crashed run), so the job cannot stick. */
const LEASE_MS = 30 * 60 * 1000;
const LOCK_ID = "expirySweep";

export type SweepTrigger = "cron" | "boot" | "scheduler";

export interface SweepRunOutcome {
  ran: boolean;
  skippedReason?: "ALREADY_RUNNING";
  sweep?: ExpirySweepResult;
  sweepError?: boolean;
  notificationsError?: boolean;
}

/**
 * Takes a Firestore lease so only one sweep runs at a time across ALL instances
 * (Cloud Run may run several, and Cloud Scheduler retries). Returns the lease id or null.
 */
async function acquireLease(trigger: SweepTrigger): Promise<string | null> {
  const ref = db.collection(Collections.portalJobLocks).doc(LOCK_ID);
  const leaseId = `${trigger}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const acquired = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const heldUntil = (snap.get("heldUntil") as Timestamp | undefined)?.toMillis() ?? 0;
    if (heldUntil > Date.now()) return false;
    tx.set(ref, {
      leaseId,
      trigger,
      heldUntil: Timestamp.fromMillis(Date.now() + LEASE_MS),
      startedAt: Timestamp.now(),
    });
    return true;
  });
  return acquired ? leaseId : null;
}

async function releaseLease(leaseId: string) {
  const ref = db.collection(Collections.portalJobLocks).doc(LOCK_ID);
  await db
    .runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.get("leaseId") !== leaseId) return; // someone else's lease; leave it
      tx.set(ref, { heldUntil: Timestamp.fromMillis(0), finishedAt: Timestamp.now() }, { merge: true });
    })
    .catch((err) => logger.warn({ err }, "Could not release the expiry-sweep lease; it will lapse on its own"));
}

/**
 * One sweep + batch notifications. Idempotent: the sweep only moves ACTIVE/UNUSED to EXPIRED
 * and notifications are de-duplicated per batch, so running it twice changes nothing more.
 */
export async function runSweepOnce(trigger: SweepTrigger): Promise<SweepRunOutcome> {
  if (running) {
    logger.warn({ trigger }, "Expiry sweep already in progress on this instance; skipping");
    return { ran: false, skippedReason: "ALREADY_RUNNING" };
  }
  running = true;
  let leaseId: string | null = null;
  try {
    leaseId = await acquireLease(trigger);
    if (!leaseId) {
      logger.warn({ trigger }, "Expiry sweep already running elsewhere; skipping");
      return { ran: false, skippedReason: "ALREADY_RUNNING" };
    }

    const outcome: SweepRunOutcome = { ran: true };
    try {
      outcome.sweep = await runExpirySweep();
      if (outcome.sweep.writes > 0) logger.info({ trigger, ...outcome.sweep }, "Expiry sweep applied updates");
      else logger.debug({ trigger, durationMs: outcome.sweep.durationMs }, "Expiry sweep found nothing to expire");
    } catch (err) {
      // Read-time projection still returns correct statuses until the next successful run.
      logger.error({ err, trigger }, "Expiry sweep failed");
      outcome.sweepError = true;
    }

    // Batch notices run after the sweep on the same tick: "ends in N days" and "has ended".
    if (env.BATCH_NOTIFICATIONS_ENABLED) {
      try {
        const notified = await runBatchNotifications();
        const changed =
          notified.remindersCreated +
          notified.reminderEmailsSent +
          notified.endedNoticesCreated +
          notified.endedEmailsSent +
          notified.paymentRemindersSent;
        if (changed > 0 || notified.emailFailures > 0) logger.info({ trigger, ...notified }, "Batch notifications sent");
        else logger.debug({ trigger, durationMs: notified.durationMs }, "Batch notifications found nothing to send");
      } catch (err) {
        logger.error({ err, trigger }, "Batch notifications failed");
        outcome.notificationsError = true;
      }
    }
    return outcome;
  } finally {
    if (leaseId) await releaseLease(leaseId);
    running = false;
  }
}

/**
 * Starts the in-process timer. Called from server.ts only — importing the Express app (as route
 * tests do) must not start background timers. On Cloud Run keep EXPIRY_SWEEP_ENABLED=false:
 * idle instances are paused, so Cloud Scheduler calls POST /api/v1/internal/expiry-sweep instead.
 */
export function startExpirySweepJob(): ScheduledTask | null {
  if (!env.EXPIRY_SWEEP_ENABLED) {
    logger.info("In-process expiry sweep timer is off (EXPIRY_SWEEP_ENABLED=false)");
    return null;
  }

  if (!cron.validate(env.EXPIRY_SWEEP_CRON)) {
    logger.error(
      { cronExpression: env.EXPIRY_SWEEP_CRON },
      "Invalid EXPIRY_SWEEP_CRON expression; expiry sweep not scheduled"
    );
    return null;
  }

  task = cron.schedule(env.EXPIRY_SWEEP_CRON, () => void runSweepOnce("cron"));
  logger.info({ cronExpression: env.EXPIRY_SWEEP_CRON }, "Expiry sweep scheduled");

  if (env.EXPIRY_SWEEP_RUN_ON_BOOT) {
    void runSweepOnce("boot");
  }

  return task;
}

export function stopExpirySweepJob() {
  task?.stop();
  task = null;
}
