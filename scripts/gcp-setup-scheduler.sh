#!/usr/bin/env bash
# Creates/updates the nightly Cloud Scheduler job that calls the expiry sweep. Run once after
# the first successful deploy-backend.sh. 03:15 Asia/Kolkata, outside school hours.
set -euo pipefail

PROJECT="censorx-by-ata"
REGION="asia-south1"
SERVICE="censorx-portal-api"
JOB="portal-expiry-sweep"
INVOKER_SA="portal-sweep-invoker@${PROJECT}.iam.gserviceaccount.com"
AUDIENCE="censorx-portal-expiry-sweep"   # must equal SWEEP_OIDC_AUDIENCE in deploy/cloudrun.env.yaml

URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format='value(status.url)')"
[[ -n "$URL" ]] || { echo "Service not found. Run scripts/deploy-backend.sh first."; exit 1; }

ARGS=(--project "$PROJECT" --location "$REGION"
  --schedule "15 3 * * *" --time-zone "Asia/Kolkata"
  --uri "${URL}/api/v1/internal/expiry-sweep" --http-method POST
  --oidc-service-account-email "$INVOKER_SA" --oidc-token-audience "$AUDIENCE"
  --attempt-deadline 300s --max-retry-attempts 2 --min-backoff 60s)

if gcloud scheduler jobs describe "$JOB" --project "$PROJECT" --location "$REGION" >/dev/null 2>&1; then
  gcloud scheduler jobs update http "$JOB" "${ARGS[@]}"
else
  gcloud scheduler jobs create http "$JOB" "${ARGS[@]}"
fi
echo "Scheduler job ${JOB} -> ${URL}/api/v1/internal/expiry-sweep (03:15 IST daily)."
echo "Run it once now to check:  gcloud scheduler jobs run ${JOB} --project ${PROJECT} --location ${REGION}"
