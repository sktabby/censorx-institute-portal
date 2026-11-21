import { Timestamp } from "firebase-admin/firestore";
import { Collections } from "../config/collections";
import { db } from "../repositories/firestoreRepository";

/**
 * The ONLY portal code allowed to write `userOrganizationEntitlements`.
 *
 * That collection belongs to the CensorX app: the app creates the document when a parent redeems
 * a code, and decides access from it alone (status ACTIVE and expiresAt in the future). The agreed
 * exception (2026-11-20) lets the portal pass its own licence changes on to the app, and nothing more:
 *
 *   - UPDATE only. A missing document is skipped: the portal never creates or deletes one.
 *   - Only the fields in ENTITLEMENT_UPDATABLE_FIELDS.
 *   - Only for the student whose licence the portal is changing: the document must point at
 *     that licence (licenseId), otherwise it describes a different licence and is left alone.
 *   - Read, check and update inside one transaction, so a redeem by the app at the same moment
 *     is never overwritten with stale data.
 *   - Status values from the app's own enum only.
 */
export const ENTITLEMENT_UPDATABLE_FIELDS = [
  "status",
  "expiresAt",
  "subscriptionId",
  "offlineValidUntil",
  "serverCheckedAt",
  "updatedAt",
] as const;

/** The app's USER_ORGANIZATION_ENTITLEMENT_STATUSES (Censorxtaramsa functions/src/models/organizationModel.ts). */
export type EntitlementStatus = "ACTIVE" | "REVOKED" | "EXPIRED" | "SUSPENDED";

export interface EntitlementPatch {
  status?: EntitlementStatus;
  expiresAt?: Timestamp;
  subscriptionId?: string;
  offlineValidUntil?: Timestamp;
}

export interface EntitlementChange {
  studentUid: string;
  /** The licence(s) being changed for this student. The entitlement must point at one of them. */
  licenseIds: Iterable<string>;
  patch: EntitlementPatch;
  /** Leave the entitlement alone unless its current status is one of these. */
  onlyIfStatus?: readonly string[];
}

export type EntitlementSkipReason = "missing" | "other_licence" | "status_not_allowed" | "no_change";

export function entitlementRef(studentUid: string) {
  return db.collection(Collections.userOrganizationEntitlements).doc(studentUid);
}

/**
 * Pure decision: the exact fields to update, or why nothing is written.
 * `current` is the stored document (undefined when it does not exist).
 */
export function planEntitlementUpdate(
  current: Record<string, unknown> | undefined,
  change: EntitlementChange,
  now: Timestamp
): { update: Record<string, unknown> } | { skip: EntitlementSkipReason } {
  if (!current) return { skip: "missing" };

  const licenseIds = new Set(change.licenseIds);
  const pointsAt = typeof current.licenseId === "string" ? current.licenseId : null;
  if (!pointsAt || !licenseIds.has(pointsAt)) return { skip: "other_licence" };

  if (change.onlyIfStatus && !change.onlyIfStatus.includes(String(current.status ?? ""))) {
    return { skip: "status_not_allowed" };
  }

  const update: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(change.patch)) {
    if (value === undefined) continue;
    if (!(ENTITLEMENT_UPDATABLE_FIELDS as readonly string[]).includes(key)) {
      // Defensive: the type already forbids this. A wrong field must never reach the app's data.
      throw new Error(`Portal may not write userOrganizationEntitlements.${key}`);
    }
    update[key] = value;
  }
  const unchanged = Object.entries(update).every(([key, value]) => sameValue(current[key], value));
  if (unchanged) return { skip: "no_change" };

  update.serverCheckedAt = now;
  update.updatedAt = now;
  return { update };
}

function sameValue(a: unknown, b: unknown) {
  if (a instanceof Timestamp && b instanceof Timestamp) return a.isEqual(b);
  return a === b;
}

/**
 * For callers that change a licence in their own transaction. Firestore needs every read before
 * any write, so call `read` with the other reads, then `apply` with the other writes.
 */
export async function readEntitlementInTransaction(tx: FirebaseFirestore.Transaction, studentUid: string) {
  const snap = await tx.get(entitlementRef(studentUid));
  return snap.exists ? (snap.data() as Record<string, unknown>) : undefined;
}

export function applyEntitlementChangeInTransaction(
  tx: FirebaseFirestore.Transaction,
  current: Record<string, unknown> | undefined,
  change: EntitlementChange,
  now: Timestamp
): boolean {
  const plan = planEntitlementUpdate(current, change, now);
  if (!("update" in plan)) return false;
  tx.update(entitlementRef(change.studentUid), plan.update);
  return true;
}

/** Transactions stay small: a few dozen students each, well under Firestore's 500-write cap. */
const CHANGES_PER_TRANSACTION = 50;

/**
 * Applies many changes, each student read and updated inside a transaction (chunks of 50).
 * One student's changes are merged into a single change before writing, last patch winning.
 */
export async function updateEntitlements(
  changes: EntitlementChange[],
  now = Timestamp.now()
): Promise<{ updated: number; skipped: number }> {
  const result = { updated: 0, skipped: 0 };
  const byStudent = new Map<string, EntitlementChange>();
  for (const change of changes) {
    const previous = byStudent.get(change.studentUid);
    byStudent.set(
      change.studentUid,
      previous
        ? {
            studentUid: change.studentUid,
            licenseIds: new Set([...previous.licenseIds, ...change.licenseIds]),
            patch: { ...previous.patch, ...change.patch },
            onlyIfStatus: change.onlyIfStatus ?? previous.onlyIfStatus,
          }
        : change
    );
  }
  const unique = Array.from(byStudent.values());

  for (let start = 0; start < unique.length; start += CHANGES_PER_TRANSACTION) {
    const chunk = unique.slice(start, start + CHANGES_PER_TRANSACTION);
    const written = await db.runTransaction(async (tx) => {
      const currents = await Promise.all(chunk.map((change) => readEntitlementInTransaction(tx, change.studentUid)));
      let count = 0;
      chunk.forEach((change, index) => {
        if (applyEntitlementChangeInTransaction(tx, currents[index], change, now)) count++;
      });
      return count;
    });
    result.updated += written;
    result.skipped += chunk.length - written;
  }
  return result;
}

/** Patch that ends access now (revoke, delete, suspend, pause, expiry). */
export function endAccessPatch(status: Exclude<EntitlementStatus, "ACTIVE">, now: Timestamp): EntitlementPatch {
  return { status, offlineValidUntil: now };
}
