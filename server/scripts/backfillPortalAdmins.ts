/**
 * ONE-TIME, run by hand (never on deploy): records the school admin logins the portal created
 * before portalAdmins existed (2026-11-20), so the login guards in portalLoginService know them.
 *
 * A login is backfilled only when ALL of these hold:
 *   - portalUsers/{uid} has role SCHOOL_ADMIN and was created before the cutoff;
 *   - portalAdmins/{uid} does not exist yet;
 *   - users/{uid} does NOT exist (not a CensorX app account);
 *   - the Firebase Auth user exists and its email matches portalUsers.email.
 * It writes portalAdmins/{uid} (create only, never overwrites) and one organizationAuditLogs
 * entry per login. It reads Firebase Auth but never changes it.
 *
 * Usage (from server/):
 *   npx tsx scripts/backfillPortalAdmins.ts                 # dry run: report only, writes nothing
 *   npx tsx scripts/backfillPortalAdmins.ts --apply         # write the records
 *   npx tsx scripts/backfillPortalAdmins.ts --before 2026-11-20T00:00:00+05:30   # other cutoff
 */
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { Collections } from "../src/config/collections";
import { adminAuth, db, firebaseProjectId } from "../src/config/firebaseAdmin";
import { writeAuditLog } from "../src/repositories/auditLogRepository";
import { getAllPaged } from "../src/utils/pagedQuery";

const APPLY = process.argv.includes("--apply");
const beforeArg = process.argv[process.argv.indexOf("--before") + 1];
const CUTOFF = new Date(process.argv.includes("--before") && beforeArg ? beforeArg : "2026-11-20T00:00:00+05:30");
const ACTOR = "script:backfill-portal-admins";

type Outcome = "backfill" | "already_recorded" | "app_account" | "created_after_cutoff" | "no_auth_user" | "email_mismatch";

function mask(email: string) {
  const [name, domain] = email.split("@");
  return `${(name ?? "").slice(0, 2)}***@${domain ?? "?"}`;
}

function millis(value: unknown) {
  return value instanceof Timestamp ? value.toMillis() : 0;
}

async function main() {
  if (Number.isNaN(CUTOFF.getTime())) throw new Error("--before is not a valid date");
  const projectId = firebaseProjectId();
  // eslint-disable-next-line no-console
  console.log(`${APPLY ? "APPLY" : "DRY RUN"} — project ${projectId} — cutoff ${CUTOFF.toISOString()}\n`);

  const schoolAdmins = await getAllPaged(
    db.collection(Collections.portalUsers).where("role", "==", "SCHOOL_ADMIN")
  );
  const counts = new Map<Outcome, number>();
  const toWrite: Array<{ uid: string; email: string; organizationId: string; createdAt: unknown; createdBy: unknown }> = [];

  for (const doc of schoolAdmins) {
    const user = doc.data() as { uid?: string; email?: string; organizationId?: string; createdAt?: unknown; createdBy?: unknown };
    const uid = doc.id;
    const email = String(user.email ?? "");
    let outcome: Outcome;

    const [recorded, appAccount] = await Promise.all([
      db.collection(Collections.portalAdmins).doc(uid).get(),
      db.collection(Collections.users).doc(uid).get(),
    ]);
    if (recorded.exists) outcome = "already_recorded";
    else if (appAccount.exists) outcome = "app_account";
    else if (millis(user.createdAt) >= CUTOFF.getTime()) outcome = "created_after_cutoff";
    else {
      const authUser = await adminAuth.getUser(uid).catch((err: { code?: string }) => {
        if (err?.code === "auth/user-not-found") return null;
        throw err;
      });
      if (!authUser) outcome = "no_auth_user";
      else if ((authUser.email ?? "").toLowerCase() !== email.toLowerCase()) outcome = "email_mismatch";
      else outcome = "backfill";
    }

    counts.set(outcome, (counts.get(outcome) ?? 0) + 1);
    // eslint-disable-next-line no-console
    console.log(`${outcome.padEnd(22)} ${uid}  org=${user.organizationId ?? "-"}  ${email ? mask(email) : "(no email)"}`);
    if (outcome === "backfill") {
      toWrite.push({ uid, email, organizationId: String(user.organizationId ?? ""), createdAt: user.createdAt, createdBy: user.createdBy });
    }
  }

  // eslint-disable-next-line no-console
  console.log(`\n${schoolAdmins.length} school admin login(s) checked:`, Object.fromEntries(counts));

  if (!APPLY) {
    // eslint-disable-next-line no-console
    console.log(`\nDry run: nothing written. Run again with --apply to record ${toWrite.length} login(s).`);
    return;
  }

  for (const item of toWrite) {
    // create(): fails if the record appeared meanwhile, so nothing is ever overwritten.
    await db.collection(Collections.portalAdmins).doc(item.uid).create({
      uid: item.uid,
      email: item.email,
      organizationId: item.organizationId,
      createdByPortal: true,
      backfilled: true,
      createdAt: item.createdAt instanceof Timestamp ? item.createdAt : FieldValue.serverTimestamp(),
      createdBy: typeof item.createdBy === "string" ? item.createdBy : "unknown",
      backfilledAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    await writeAuditLog({
      actorUid: ACTOR,
      actorRole: "SYSTEM",
      action: "PORTAL_LOGIN_BACKFILLED",
      organizationId: item.organizationId || null,
      targetType: "login",
      targetId: item.uid,
      metadata: { cutoff: CUTOFF.toISOString() },
    });
  }
  // eslint-disable-next-line no-console
  console.log(`\nWrote ${toWrite.length} portalAdmins record(s).`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error("Backfill failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
