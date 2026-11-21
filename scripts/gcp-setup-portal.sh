#!/usr/bin/env bash
# ONE-TIME setup for the portal backend in project censorx-by-ata. Safe to re-run (idempotent).
# Creates two dedicated service accounts and grants ONLY the roles listed below.
# It never touches Firestore rules/indexes, Functions, or the app's secrets' values.
#
#   bash scripts/gcp-setup-portal.sh
#
set -euo pipefail

PROJECT="censorx-by-ata"
REGION="asia-south1"
RUNTIME_SA_NAME="portal-api"
INVOKER_SA_NAME="portal-sweep-invoker"
RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
INVOKER_SA="${INVOKER_SA_NAME}@${PROJECT}.iam.gserviceaccount.com"

# Secrets the portal reads. ORG_CODE_PEPPER already exists (shared with the app, read-only here).
# The PORTAL_* ones are portal-only and are created empty here if missing; add their values with
#   printf '%s' 'VALUE' | gcloud secrets versions add NAME --data-file=- --project censorx-by-ata
SHARED_SECRET="ORG_CODE_PEPPER"
PORTAL_SECRETS=("PORTAL_CODE_VAULT_KEY" "PORTAL_SMTP_PASSWORD")

cat <<EOF
This will, in project ${PROJECT}:
  1. Enable APIs: run, cloudbuild, artifactregistry, cloudscheduler, secretmanager, iamcredentials
  2. Create service account ${RUNTIME_SA}  (the Cloud Run service runs as this)
       project role : roles/datastore.user          (read/write Firestore documents; NOT rules/indexes)
       project role : roles/firebaseauth.admin      (create school-admin logins; see note below)
       secret role  : roles/secretmanager.secretAccessor on ${SHARED_SECRET} and ${PORTAL_SECRETS[*]} only
  3. Create service account ${INVOKER_SA}  (Cloud Scheduler signs its OIDC token as this)
       no project roles at all
  4. Create the portal-only secrets if missing (no values).
Nothing is granted Owner/Editor and the default compute account is not used.
EOF
read -r -p "Type 'yes' to continue: " answer
[[ "$answer" == "yes" ]] || { echo "Aborted."; exit 1; }

gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  cloudscheduler.googleapis.com secretmanager.googleapis.com iamcredentials.googleapis.com --project "$PROJECT"

create_sa() {
  local name="$1" display="$2"
  if ! gcloud iam service-accounts describe "${name}@${PROJECT}.iam.gserviceaccount.com" --project "$PROJECT" >/dev/null 2>&1; then
    gcloud iam service-accounts create "$name" --display-name "$display" --project "$PROJECT"
  fi
}
create_sa "$RUNTIME_SA_NAME" "CensorX portal API (Cloud Run runtime)"
create_sa "$INVOKER_SA_NAME" "CensorX portal expiry-sweep invoker (Cloud Scheduler)"

for role in roles/datastore.user roles/firebaseauth.admin; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:${RUNTIME_SA}" \
    --role "$role" --condition=None --quiet >/dev/null
done

for secret in "${PORTAL_SECRETS[@]}"; do
  if ! gcloud secrets describe "$secret" --project "$PROJECT" >/dev/null 2>&1; then
    gcloud secrets create "$secret" --replication-policy automatic --project "$PROJECT"
  fi
done

gcloud secrets describe "$SHARED_SECRET" --project "$PROJECT" >/dev/null \
  || { echo "Secret ${SHARED_SECRET} not found in ${PROJECT}. Stop: it must be the app's existing secret."; exit 1; }

for secret in "$SHARED_SECRET" "${PORTAL_SECRETS[@]}"; do
  gcloud secrets add-iam-policy-binding "$secret" --project "$PROJECT" \
    --member "serviceAccount:${RUNTIME_SA}" --role roles/secretmanager.secretAccessor --quiet >/dev/null
done

echo
echo "Done. Roles now held by ${RUNTIME_SA}:"
gcloud projects get-iam-policy "$PROJECT" --flatten="bindings[].members" \
  --filter="bindings.members:serviceAccount:${RUNTIME_SA}" --format="value(bindings.role)"
echo
echo "Next: add the PORTAL_* secret values (see top of this file), then run: bash scripts/deploy-backend.sh"
