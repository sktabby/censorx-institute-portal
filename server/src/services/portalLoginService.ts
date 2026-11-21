import { Collections } from "../config/collections";
import { adminAuth } from "../config/firebaseAdmin";
import { db, serverTimestamp } from "../repositories/firestoreRepository";
import { writeAuditLog } from "../repositories/auditLogRepository";
import { ApiError } from "../middleware/errorHandler";

/**
 * Guards around Firebase Auth, which the portal shares with the CensorX app (parents' logins live
 * in the same Auth). The portal's service account needs roles/firebaseauth.admin to create school
 * admin logins, so the limits are enforced here in code:
 *
 *   1. The portal changes only logins it created itself. Each one is recorded in portalAdmins/{uid}
 *      at the moment it is created.
 *   2. A uid that has users/{uid} (a CensorX app account) is refused, unless it is already in
 *      portalAdmins (the portal created it first; the person later also used the app).
 *   3. Firebase Auth users are never deleted. "Disable" means portal access only
 *      (portalUsers.status DISABLED); the login itself keeps working in the app.
 *   4. Every one of these actions is written to organizationAuditLogs.
 */

export interface PortalAdminRecord {
  uid: string;
  email: string;
  /** School the login was last provisioned for. */
  organizationId: string;
  createdByPortal: true;
  createdAt: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp;
  createdBy: string;
  updatedAt: FirebaseFirestore.FieldValue | FirebaseFirestore.Timestamp;
}

export function portalAdminRef(uid: string) {
  return db.collection(Collections.portalAdmins).doc(uid);
}

async function exists(collectionName: string, uid: string) {
  return (await db.collection(collectionName).doc(uid).get()).exists;
}

function isUserNotFound(err: unknown) {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "auth/user-not-found";
}

/**
 * Creates the school admin's login, or reuses one the portal created earlier for the same email
 * (a school that was archived, or a creation that failed halfway). Refuses everything else.
 */
export async function provisionSchoolAdminLogin(input: {
  email: string;
  displayName: string;
  password: string;
  organizationId: string;
  actorUid: string;
}): Promise<{ uid: string; reused: boolean }> {
  let existing: { uid: string } | null = null;
  try {
    existing = await adminAuth.getUserByEmail(input.email);
  } catch (err) {
    if (!isUserNotFound(err)) throw err;
  }

  if (existing) {
    const uid = existing.uid;
    const [createdByPortal, isAppAccount, portalUserSnap] = await Promise.all([
      exists(Collections.portalAdmins, uid),
      exists(Collections.users, uid),
      db.collection(Collections.portalUsers).doc(uid).get(),
    ]);

    if (!createdByPortal) {
      await writeAuditLog({
        actorUid: input.actorUid,
        actorRole: "SUPER_ADMIN",
        action: "PORTAL_LOGIN_REFUSED",
        organizationId: input.organizationId,
        targetType: "login",
        targetId: uid,
        metadata: { reason: isAppAccount ? "censorx_app_account" : "not_created_by_portal" },
      });
      throw new ApiError(
        409,
        isAppAccount ? "EMAIL_IS_APP_ACCOUNT" : "SCHOOL_ADMIN_EMAIL_EXISTS",
        isAppAccount
          ? "This email is already a CensorX app account. Use a different email for the school admin login."
          : "A login already exists for this email and was not created by the portal. Use a different email."
      );
    }

    const portalUser = portalUserSnap.data() as { status?: string } | undefined;
    if (portalUser?.status === "ACTIVE") {
      throw new ApiError(409, "SCHOOL_ADMIN_EMAIL_EXISTS", "A portal account already exists for this email.");
    }

    if (isAppAccount) {
      // The portal made this login, but the person now also uses it in the CensorX app. Giving it
      // a new temporary password would change their app password too, so the portal will not.
      await writeAuditLog({
        actorUid: input.actorUid,
        actorRole: "SUPER_ADMIN",
        action: "PORTAL_LOGIN_REFUSED",
        organizationId: input.organizationId,
        targetType: "login",
        targetId: uid,
        metadata: { reason: "portal_login_now_used_in_app" },
      });
      throw new ApiError(
        409,
        "EMAIL_IS_APP_ACCOUNT",
        "This email's login is also used in the CensorX app, so the portal will not reset its password. Use a different email for the school admin login."
      );
    }

    // A login the portal made earlier whose portal access is off: give it the new password.
    await adminAuth.updateUser(uid, { password: input.password, displayName: input.displayName, disabled: false });
    await portalAdminRef(uid).set(
      { email: input.email, organizationId: input.organizationId, updatedAt: serverTimestamp() },
      { merge: true }
    );
    await writeAuditLog({
      actorUid: input.actorUid,
      actorRole: "SUPER_ADMIN",
      action: "PORTAL_LOGIN_REUSED",
      organizationId: input.organizationId,
      targetType: "login",
      targetId: uid,
      metadata: {},
    });
    return { uid, reused: true };
  }

  const created = await adminAuth.createUser({
    email: input.email,
    password: input.password,
    displayName: input.displayName,
  });
  const record: PortalAdminRecord = {
    uid: created.uid,
    email: input.email,
    organizationId: input.organizationId,
    createdByPortal: true,
    createdAt: serverTimestamp(),
    createdBy: input.actorUid,
    updatedAt: serverTimestamp(),
  };
  await portalAdminRef(created.uid).set(record);
  await writeAuditLog({
    actorUid: input.actorUid,
    actorRole: "SUPER_ADMIN",
    action: "PORTAL_LOGIN_CREATED",
    organizationId: input.organizationId,
    targetType: "login",
    targetId: created.uid,
    metadata: {},
  });
  return { uid: created.uid, reused: false };
}

/**
 * Audit entries for portal access that was turned off (portalUsers.status DISABLED, written by the
 * caller in its own batch). The Firebase Auth login is left as it is: the same person may also use
 * it as a parent in the app.
 */
export async function auditPortalAccessDisabled(input: {
  uids: string[];
  organizationId: string;
  reason: string;
  actorUid: string;
}) {
  for (const uid of input.uids) {
    await writeAuditLog({
      actorUid: input.actorUid,
      actorRole: "SUPER_ADMIN",
      action: "PORTAL_LOGIN_DISABLED",
      organizationId: input.organizationId,
      targetType: "login",
      targetId: uid,
      metadata: { reason: input.reason, firebaseAuthUserKept: true },
    });
  }
}
