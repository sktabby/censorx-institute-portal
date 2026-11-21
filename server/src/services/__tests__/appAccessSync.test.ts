import { beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";

/**
 * The CensorX app decides school access from userOrganizationEntitlements/{uid} ALONE
 * (status ACTIVE and expiresAt in the future). These tests check that every portal action that
 * changes a licence reaches that document — and only within the agreed exception:
 * update existing documents only, only the allowed fields, only for the licence being changed.
 */

process.env.ORG_CODE_PEPPER = "a-very-long-test-pepper-value-1234567890";
process.env.CLIENT_ORIGINS = "http://localhost:5173";
process.env.GOOGLE_APPLICATION_CREDENTIALS = "/tmp/fake-service-account.json";

type StoredDoc = Record<string, unknown>;

const firestoreMock = vi.hoisted(() => {
  const stores = new Map<string, Map<string, StoredDoc>>();
  /** Every write to userOrganizationEntitlements, with its kind. */
  const entitlementWrites: Array<{ kind: string; id: string; data: StoredDoc }> = [];

  function getStore(name: string) {
    let store = stores.get(name);
    if (!store) {
      store = new Map();
      stores.set(name, store);
    }
    return store;
  }

  function write(kind: "set" | "update" | "create", ref: any, data: StoredDoc, merge = false) {
    const store = getStore(ref.collectionName);
    if (ref.collectionName === "userOrganizationEntitlements") entitlementWrites.push({ kind, id: ref.id, data });
    // Like Firestore: update() of a missing document fails instead of creating it.
    if (kind === "update" && !store.has(ref.id)) throw new Error(`NOT_FOUND: ${ref.collectionName}/${ref.id}`);
    const existing = kind === "update" || merge ? store.get(ref.id) ?? {} : {};
    store.set(ref.id, { ...existing, ...data });
  }

  function docRef(collectionName: string, id: string): any {
    return {
      id,
      collectionName,
      get: async () => docSnap(collectionName, id),
      set: async (d: StoredDoc, o?: { merge?: boolean }) => write("set", docRef(collectionName, id), d, o?.merge),
      update: async (d: StoredDoc) => write("update", docRef(collectionName, id), d),
      delete: async () => {
        if (collectionName === "userOrganizationEntitlements") entitlementWrites.push({ kind: "delete", id, data: {} });
        getStore(collectionName).delete(id);
      },
    };
  }

  function docSnap(collectionName: string, id: string): any {
    const data = getStore(collectionName).get(id);
    return { id, exists: !!data, ref: docRef(collectionName, id), data: () => (data ? { ...data } : undefined) };
  }

  function query(collectionName: string, filters: Array<[string, unknown]> = [], max?: number): any {
    return {
      where: (f: string, _o: string, v: unknown) => query(collectionName, [...filters, [f, v]], max),
      limit: (n: number) => query(collectionName, filters, n),
      startAfter: () => query(collectionName, filters, max),
      get: async () => {
        const docs = Array.from(getStore(collectionName).entries())
          .filter(([, d]) => filters.every(([f, v]) => d[f] === v))
          .slice(0, max)
          .map(([id]) => docSnap(collectionName, id));
        return { docs, size: docs.length, empty: docs.length === 0, forEach: (fn: any) => docs.forEach(fn) };
      },
    };
  }

  const db: any = {
    collection: vi.fn((name: string) => ({
      ...query(name),
      doc: (id?: string) => docRef(name, id ?? `${name}-auto`),
    })),
    batch: vi.fn(() => {
      const ops: Array<() => void> = [];
      return {
        update: (ref: any, d: StoredDoc) => ops.push(() => write("update", ref, d)),
        set: (ref: any, d: StoredDoc, o?: { merge?: boolean }) => ops.push(() => write("set", ref, d, o?.merge)),
        commit: async () => ops.forEach((op) => op()),
      };
    }),
    runTransaction: vi.fn(async (fn: (tx: any) => Promise<unknown>) => {
      const ops: Array<() => void> = [];
      const result = await fn({
        get: (refOrQuery: any) => refOrQuery.get(),
        update: (ref: any, d: StoredDoc) => ops.push(() => write("update", ref, d)),
        set: (ref: any, d: StoredDoc, o?: { merge?: boolean }) => ops.push(() => write("set", ref, d, o?.merge)),
        create: (ref: any, d: StoredDoc) => ops.push(() => write("create", ref, d)),
      });
      ops.forEach((op) => op());
      return result;
    }),
  };

  return {
    db,
    getStore,
    entitlementWrites,
    seed: (n: string, id: string, d: StoredDoc) => getStore(n).set(id, d),
    reset: () => {
      stores.clear();
      entitlementWrites.length = 0;
    },
  };
});

const authMock = vi.hoisted(() => ({
  getUserByEmail: vi.fn(),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  // deleteUser is deliberately absent: calling it would throw.
}));

vi.mock("../../repositories/firestoreRepository", () => ({
  db: firestoreMock.db,
  collection: vi.fn((n: string) => firestoreMock.db.collection(n)),
  newDocId: vi.fn((n: string) => `${n}-new`),
  serverTimestamp: vi.fn(() => "SERVER_TS"),
}));
vi.mock("../../config/firebaseAdmin", () => ({ adminAuth: authMock, db: firestoreMock.db }));
const auditMock = vi.hoisted(() => ({ writeAuditLog: vi.fn() }));
vi.mock("../../repositories/auditLogRepository", () => auditMock);
vi.mock("../emailService", () => ({
  sendBatchRenewalEmail: vi.fn(),
  sendBatchCreatedEmail: vi.fn(),
  sendBatchAccessEmail: vi.fn(),
  sendActivationCodesEmail: vi.fn(),
  sendSchoolAdminWelcomeEmail: vi.fn(),
}));
vi.mock("../notificationService", () => ({ createNotification: vi.fn() }));

/** The app's own access check, verbatim (Censorxtaramsa organizationService.isActiveEntitlement). */
function appSeesAccess(uid: string) {
  const entitlement = firestoreMock.getStore("userOrganizationEntitlements").get(uid) as
    | { status?: string; expiresAt?: Timestamp }
    | undefined;
  if (!entitlement || entitlement.status !== "ACTIVE") return false;
  return (entitlement.expiresAt?.toMillis() ?? 0) > Date.now();
}

const DAY = 24 * 60 * 60 * 1000;
const at = (offsetDays: number) => Timestamp.fromMillis(Date.now() + offsetDays * DAY);
const ALLOWED = new Set(["status", "expiresAt", "subscriptionId", "offlineValidUntil", "serverCheckedAt", "updatedAt"]);

/** One school, one live batch, one redeemed student — as the app leaves it after a redeem. */
function seedRedeemedStudent(opts: { batchEndsInDays?: number } = {}) {
  const ends = at(opts.batchEndsInDays ?? 90);
  firestoreMock.seed("organizations", "org-1", {
    organizationId: "org-1",
    name: "Test School",
    contactEmail: "admin@school.test",
    status: "ACTIVE",
    activatedSeats: 1,
    purchasedSeats: 10,
  });
  firestoreMock.seed("organizationSubscriptions", "sub-1", {
    subscriptionId: "sub-1",
    organizationId: "org-1",
    status: "ACTIVE",
    startAt: at(-30),
    expiresAt: ends,
    createdAt: at(-30),
    seatLimit: 10,
    batchNumber: 1,
  });
  firestoreMock.seed("organizationLicenses", "lic-1", {
    licenseId: "lic-1",
    organizationId: "org-1",
    subscriptionId: "sub-1",
    status: "ACTIVE",
    studentUid: "parent-1",
    expiresAt: ends,
    batchName: "Class 5",
  });
  firestoreMock.seed("organizationActivationCodes", "hash-1", {
    codeHash: "hash-1",
    licenseId: "lic-1",
    organizationId: "org-1",
    subscriptionId: "sub-1",
    batchName: "Class 5",
    status: "REDEEMED",
  });
  firestoreMock.seed("userOrganizationEntitlements", "parent-1", {
    uid: "parent-1",
    organizationId: "org-1",
    licenseId: "lic-1",
    subscriptionId: "sub-1",
    status: "ACTIVE",
    source: "ORGANIZATION_LICENSE",
    expiresAt: ends,
    deviceId: "device-1",
    deviceFingerprint: "fp-1",
  });
}

function expectOnlyAllowedEntitlementWrites() {
  for (const write of firestoreMock.entitlementWrites) {
    expect(write.kind).toBe("update");
    for (const key of Object.keys(write.data)) expect(ALLOWED.has(key)).toBe(true);
  }
}

describe("app access follows portal licence changes", () => {
  beforeEach(() => {
    firestoreMock.reset();
    vi.clearAllMocks();
    seedRedeemedStudent();
  });

  it("revoke: the app loses access at its next entitlement check", async () => {
    const { revokeLicense } = await import("../codeGenerationService");
    expect(appSeesAccess("parent-1")).toBe(true);

    await revokeLicense("lic-1", "Student left the school", "super-admin");

    expect(appSeesAccess("parent-1")).toBe(false);
    const entitlement = firestoreMock.getStore("userOrganizationEntitlements").get("parent-1")!;
    expect(entitlement.status).toBe("REVOKED");
    // The app's own fields are untouched.
    expect(entitlement).toMatchObject({ uid: "parent-1", licenseId: "lic-1", deviceId: "device-1", source: "ORGANIZATION_LICENSE" });
    expect(firestoreMock.getStore("organizationLicenses").get("lic-1")?.status).toBe("REVOKED");
    expect(firestoreMock.getStore("organizations").get("org-1")?.activatedSeats).toBe(0);
    expectOnlyAllowedEntitlementWrites();
  });

  it("delete licence: soft delete, and the app loses access", async () => {
    const { deleteLicense } = await import("../codeGenerationService");
    await deleteLicense("lic-1", "Duplicate entry", "super-admin");
    expect(appSeesAccess("parent-1")).toBe(false);
    expect(firestoreMock.getStore("organizationLicenses").get("lic-1")?.status).toBe("DELETED");
    expect(firestoreMock.getStore("organizationLicenses").get("lic-1")?.revocationReason).toContain("Duplicate entry");
    expectOnlyAllowedEntitlementWrites();
  });

  it("never creates an entitlement the app has not created", async () => {
    firestoreMock.getStore("userOrganizationEntitlements").delete("parent-1");
    const { revokeLicense } = await import("../codeGenerationService");
    await revokeLicense("lic-1", "Student left the school", "super-admin");
    expect(firestoreMock.getStore("userOrganizationEntitlements").has("parent-1")).toBe(false);
    expect(firestoreMock.entitlementWrites).toHaveLength(0);
  });

  it("leaves an entitlement alone when it points at a different licence", async () => {
    firestoreMock.getStore("userOrganizationEntitlements").get("parent-1")!.licenseId = "lic-other-school";
    const { revokeLicense } = await import("../codeGenerationService");
    await revokeLicense("lic-1", "Student left the school", "super-admin");
    expect(appSeesAccess("parent-1")).toBe(true);
    expect(firestoreMock.entitlementWrites).toHaveLength(0);
  });

  it("batch ends (sweep) -> access stops; batch renewed -> access comes back", async () => {
    firestoreMock.reset();
    seedRedeemedStudent({ batchEndsInDays: -1 });
    // The entitlement still says ACTIVE but with a past end date: the app already denies it.
    const { runExpirySweep } = await import("../expirySweepService");
    await runExpirySweep();
    expect(firestoreMock.getStore("userOrganizationEntitlements").get("parent-1")?.status).toBe("EXPIRED");
    expect(appSeesAccess("parent-1")).toBe(false);

    const { restoreCoverage } = await import("../coverageRenewalService");
    const newEnd = at(365);
    await restoreCoverage({
      organizationId: "org-1",
      targetSubscriptionId: "sub-1",
      expiresAt: newEnd,
      subscriptionIds: ["sub-1"],
      actorUid: "super-admin",
    });
    expect(appSeesAccess("parent-1")).toBe(true);
    expect((firestoreMock.getStore("userOrganizationEntitlements").get("parent-1")?.expiresAt as Timestamp).isEqual(newEnd)).toBe(true);
    expectOnlyAllowedEntitlementWrites();
  });

  it("a revoked licence is not brought back by a renewal", async () => {
    const { revokeLicense } = await import("../codeGenerationService");
    const { restoreCoverage } = await import("../coverageRenewalService");
    await revokeLicense("lic-1", "Student left the school", "super-admin");
    await restoreCoverage({ organizationId: "org-1", targetSubscriptionId: "sub-1", expiresAt: at(365), actorUid: "super-admin" });
    expect(appSeesAccess("parent-1")).toBe(false);
  });

  it("pause batch -> access stops; resume -> access comes back", async () => {
    const { pauseBatch, resumeBatch } = await import("../batchSubscriptionService");
    await pauseBatch("org-1", "sub-1", "Payment overdue", "super-admin");
    expect(appSeesAccess("parent-1")).toBe(false);
    await resumeBatch("org-1", "sub-1", "super-admin");
    expect(appSeesAccess("parent-1")).toBe(true);
    expectOnlyAllowedEntitlementWrites();
  });

  it("cancel batch -> access stops in the app too", async () => {
    const { cancelBatch } = await import("../batchSubscriptionService");
    await cancelBatch("org-1", "sub-1", "super-admin");
    expect(appSeesAccess("parent-1")).toBe(false);
  });

  it("suspend school -> SUSPENDED; reactivate -> ACTIVE again", async () => {
    const { setOrganizationStatus } = await import("../organizationService");
    await setOrganizationStatus("org-1", "SUSPENDED", "super-admin");
    expect(firestoreMock.getStore("userOrganizationEntitlements").get("parent-1")?.status).toBe("SUSPENDED");
    expect(appSeesAccess("parent-1")).toBe(false);
    await setOrganizationStatus("org-1", "ACTIVE", "super-admin");
    expect(appSeesAccess("parent-1")).toBe(true);
    expectOnlyAllowedEntitlementWrites();
  });
});

describe("entitlementSync guards", () => {
  it("refuses a field outside the agreed list", async () => {
    const { planEntitlementUpdate } = await import("../entitlementSync");
    expect(() =>
      planEntitlementUpdate(
        { licenseId: "lic-1", status: "ACTIVE" },
        { studentUid: "u", licenseIds: ["lic-1"], patch: { deviceId: "x" } as any },
        Timestamp.now()
      )
    ).toThrow(/may not write/);
  });

  it("skips missing documents and other licences", async () => {
    const { planEntitlementUpdate } = await import("../entitlementSync");
    const change = { studentUid: "u", licenseIds: ["lic-1"], patch: { status: "REVOKED" as const } };
    expect(planEntitlementUpdate(undefined, change, Timestamp.now())).toEqual({ skip: "missing" });
    expect(planEntitlementUpdate({ licenseId: "lic-2" }, change, Timestamp.now())).toEqual({ skip: "other_licence" });
    expect(planEntitlementUpdate({}, change, Timestamp.now())).toEqual({ skip: "other_licence" });
  });
});

describe("portal login guards (shared Firebase Auth)", () => {
  const input = { email: "head@school.test", displayName: "Head", password: "Temp#Pass1234567", organizationId: "org-9", actorUid: "super-admin" };
  const notFound = Object.assign(new Error("none"), { code: "auth/user-not-found" });

  beforeEach(() => {
    firestoreMock.reset();
    vi.clearAllMocks();
  });

  it("creates a new login and records it in portalAdmins", async () => {
    authMock.getUserByEmail.mockRejectedValueOnce(notFound);
    authMock.createUser.mockResolvedValueOnce({ uid: "new-uid" });
    const { provisionSchoolAdminLogin } = await import("../portalLoginService");
    await expect(provisionSchoolAdminLogin(input)).resolves.toEqual({ uid: "new-uid", reused: false });
    expect(firestoreMock.getStore("portalAdmins").get("new-uid")).toMatchObject({ createdByPortal: true, organizationId: "org-9" });
    expect(auditMock.writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "PORTAL_LOGIN_CREATED", targetId: "new-uid" }));
  });

  it("refuses a CensorX parent account (users/{uid}) the portal did not create", async () => {
    authMock.getUserByEmail.mockResolvedValueOnce({ uid: "parent-uid" });
    firestoreMock.seed("users", "parent-uid", { role: "PARENT" });
    const { provisionSchoolAdminLogin } = await import("../portalLoginService");
    await expect(provisionSchoolAdminLogin(input)).rejects.toMatchObject({ status: 409, code: "EMAIL_IS_APP_ACCOUNT" });
    expect(authMock.createUser).not.toHaveBeenCalled();
    expect(authMock.updateUser).not.toHaveBeenCalled();
    expect(auditMock.writeAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "PORTAL_LOGIN_REFUSED" }));
  });

  it("refuses any other login the portal did not create", async () => {
    authMock.getUserByEmail.mockResolvedValueOnce({ uid: "other-uid" });
    const { provisionSchoolAdminLogin } = await import("../portalLoginService");
    await expect(provisionSchoolAdminLogin(input)).rejects.toMatchObject({ status: 409, code: "SCHOOL_ADMIN_EMAIL_EXISTS" });
    expect(authMock.updateUser).not.toHaveBeenCalled();
  });

  it("reuses a portal-made login whose portal access is off", async () => {
    authMock.getUserByEmail.mockResolvedValueOnce({ uid: "old-uid" });
    firestoreMock.seed("portalAdmins", "old-uid", { uid: "old-uid", createdByPortal: true });
    firestoreMock.seed("portalUsers", "old-uid", { status: "DISABLED" });
    const { provisionSchoolAdminLogin } = await import("../portalLoginService");
    await expect(provisionSchoolAdminLogin(input)).resolves.toEqual({ uid: "old-uid", reused: true });
    expect(authMock.updateUser).toHaveBeenCalledOnce();
  });

  it("will not reset the password of a portal-made login that is now also used in the app", async () => {
    authMock.getUserByEmail.mockResolvedValueOnce({ uid: "both-uid" });
    firestoreMock.seed("portalAdmins", "both-uid", { uid: "both-uid", createdByPortal: true });
    firestoreMock.seed("portalUsers", "both-uid", { status: "DISABLED" });
    firestoreMock.seed("users", "both-uid", { role: "PARENT" });
    const { provisionSchoolAdminLogin } = await import("../portalLoginService");
    await expect(provisionSchoolAdminLogin(input)).rejects.toMatchObject({ code: "EMAIL_IS_APP_ACCOUNT" });
    expect(authMock.updateUser).not.toHaveBeenCalled();
  });
});
