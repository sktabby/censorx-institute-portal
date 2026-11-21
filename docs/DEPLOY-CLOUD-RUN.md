# Deploying the portal (backend on Cloud Run, frontend on Hostinger)

Project **censorx-by-ata** is shared with the live CensorX app. Its Firestore, Auth, rules,
indexes and Functions belong to the app repo (Censorxtaramsa). From this repo:

- **Never** run `firebase deploy`. `firebase.json` here is a guard that makes it fail.
- The backend deploys only with `bash scripts/deploy-backend.sh` (one `gcloud run deploy`).
- A new Firestore composite index goes into `Censorxtaramsa/firestore.indexes.json`, and only after asking.

## One-time setup

1. Install the Google Cloud SDK, then `gcloud auth login`.
2. `bash scripts/gcp-setup-portal.sh` creates the two service accounts and their roles (it lists them and asks first).
3. Add the portal-only secret values. Use the **same** CODE_VAULT_KEY as the local `server/.env`, or codes stored so far cannot be downloaded. ORG_CODE_PEPPER is NOT added here: it already exists (the app uses it), and `server/.env` only holds a test pepper:
   ```
   printf '%s' 'VALUE' | gcloud secrets versions add PORTAL_CODE_VAULT_KEY --data-file=- --project censorx-by-ata
   printf '%s' 'VALUE' | gcloud secrets versions add PORTAL_SMTP_PASSWORD  --data-file=- --project censorx-by-ata
   ```
4. Fill in the `FILL_ME` SMTP values in `deploy/cloudrun.env.yaml`.
5. Set a **budget alert**: Console → Billing → Budgets & alerts → for censorx-by-ata, alerts at 50/90/100 %.

## Deploy

```
bash scripts/deploy-backend.sh        # typecheck + tests, shows the exact command, asks, deploys
bash scripts/gcp-setup-scheduler.sh   # once, after the first deploy: nightly sweep at 03:15 IST
```

## Frontend (Hostinger, school.censorx.in)

1. Make `client/.env.production` (not committed): the `VITE_FIREBASE_*` values from `client/.env`, plus
   `VITE_API_BASE_URL=<Cloud Run URL>/api/v1`.
2. `npm run build:client`, then upload the **contents** of `client/dist/` (including `.htaccess`) to the subdomain's folder.
3. Turn on SSL for the subdomain in Hostinger.
4. Firebase console → Authentication → Settings → Authorized domains → add `school.censorx.in`.

## Who writes what in the shared Firestore

| Collection | Portal | CensorX app |
|---|---|---|
| organizations, organizationSubscriptions | creates and updates | on redeem: `activatedSeats` +1, `updatedAt` |
| organizationLicenses, organizationActivationCodes | creates and updates | on redeem: licence ACTIVE + student/device fields, code REDEEMED; on account deletion: licence REMOVED_BY_PARENT |
| organizationAuditLogs | writes | writes (ORGANIZATION_LICENSE_REDEEMED) |
| userOrganizationEntitlements | **update only**: `status`, `expiresAt`, `subscriptionId`, `offlineValidUntil`, `serverCheckedAt`, `updatedAt`, only for the licence it changes, in transactions (`server/src/services/entitlementSync.ts`) | creates on redeem, deletes on account deletion |
| portalUsers, portalAdmins, portalJobLocks, organizationNotifications, organizationCodeVault, organizationBatches, instituteEnquiries | portal only | never |
| users, parents, organizationMembers and every other app collection | never writes (reads `users/{uid}` only, to refuse app accounts as school admin logins) | owns |

Firebase Auth: the portal creates school admin logins and records each in `portalAdmins`. It refuses any
email that is a CensorX app account (has `users/{uid}`) unless the portal created that login first. It never
deletes an Auth user. "Delete school" only turns off portal access. Every login action is in organizationAuditLogs
(PORTAL_LOGIN_CREATED / _REUSED / _REFUSED / _DISABLED / _CREATE_ROLLED_BACK).

## Rollout test, step 9c (before any real school)

The app re-checks access every 15 minutes while online. A child phone that is offline trusts its last answer for
at most 24 hours.

**Setup (portal):**
- [ ] Create ONE test school, using an email that is **not** a CensorX app account.
- [ ] Give it a batch with 1 class and **1** code.
- [ ] Check organizationAuditLogs has `PORTAL_LOGIN_CREATED` and `ORGANIZATION_CREATED`.
- [ ] Optional: try to create a second test school with your own parent email. It must be refused with "This email is already a CensorX app account".

**Redeem (test phone, test parent account, never a real parent):**
- [ ] Enter the code in the CensorX app. It is accepted.
- [ ] Plans screen shows "School licence", the test school's name and the batch end date.
- [ ] Link **1** child phone. Adding a 2nd is refused.
- [ ] Portal: the code shows REDEEMED and the licence ACTIVE with the student. Activated seats go from 0 to 1.
- [ ] Firestore `userOrganizationEntitlements/{test parent uid}`: status ACTIVE, licenseId = that licence.

**Access follows the portal:**
- [ ] **Pause** the batch (reason: "rollout test"). Within about 15 min the child phone stops protecting, and the entitlement status is EXPIRED.
- [ ] **Resume** the batch. Protection comes back, and the entitlement is ACTIVE again.
- [ ] **Suspend** the school. Protection stops, and the entitlement is SUSPENDED. **Reactivate** the school. Protection comes back.
- [ ] Note: during a pause or suspend, the Plans card still says "Active", because it reads the licence, not the entitlement (an app-side wording fix). Protection itself is off.
- [ ] **Delete** the code in Manage Codes (reason required; this is the portal's "revoke"). Protection stops, the entitlement is REVOKED, the licence and code show Deleted, and seats go back to 0.
- [ ] A deleted or revoked code is final. Renewing the batch does **not** bring it back; the school gets a new code instead. To test "renew brings access back", let a short test batch end (or run the sweep after its end date), then Renew it.
- [ ] Only the six allowed fields changed on the entitlement. `uid`, `licenseId`, `deviceId`, `deviceFingerprint` and `source` are untouched.

**Nightly job:**
- [ ] `gcloud scheduler jobs run portal-expiry-sweep --project censorx-by-ata --location asia-south1` gives HTTP 200, and the Cloud Run logs show the run.
- [ ] Run it again: nothing changes the second time.

**Clean up:** delete the test school (reason + type its name). Check it is ARCHIVED, its batches CANCELLED, and its
portal login DISABLED, and that the Firebase Auth user still exists.

## Rollback

- **Bad revision:** `gcloud run revisions list --service censorx-portal-api --project censorx-by-ata --region asia-south1`, then
  `gcloud run services update-traffic censorx-portal-api --to-revisions <previous-revision>=100 --project censorx-by-ata --region asia-south1`.
- **Switch the backend off at once (reversible):**
  `gcloud run services remove-iam-policy-binding censorx-portal-api --member allUsers --role roles/run.invoker --project censorx-by-ata --region asia-south1`.
  Every request then gets 403. Turn it back on with `add-iam-policy-binding` and the same arguments. Firestore data is untouched, and the app keeps working because it never calls the portal.
- **Pause the nightly job:** `gcloud scheduler jobs pause portal-expiry-sweep --project censorx-by-ata --location asia-south1`.
- **Disable the test school:** in the portal, delete its code(s), then delete the school (a reason and the typed name are required). That is a soft delete: status ARCHIVED, subscriptions CANCELLED, portal logins DISABLED. Nothing is hard-deleted, and Firebase Auth users are never deleted.
- **Undo a wrong pause or suspend:** Resume the batch, or Reactivate the school. The entitlements come back as ACTIVE.
- **The portal can't take access away from the app by itself:** with the backend switched off, every entitlement stays exactly as it was.

## Local development

`server/.env` holds a **local test pepper** (`local-test-pepper-…`), so codes made by a local server never work in the
app. A production start refuses that pepper. Note that the local key file points at the **live** project
censorx-by-ata, so a local server still reads and writes live data. Don't generate codes or edit schools locally;
use the deployed portal.
