#!/usr/bin/env bash
# Deploys the portal BACKEND to Cloud Run, and nothing else.
#   bash scripts/deploy-backend.sh
# Runs only `gcloud run deploy` (no firebase CLI, no rules, no indexes, no Functions).
set -euo pipefail

PROJECT="censorx-by-ata"
REGION="asia-south1"
SERVICE="censorx-portal-api"
RUNTIME_SA="portal-api@${PROJECT}.iam.gserviceaccount.com"
ENV_FILE="deploy/cloudrun.env.yaml"

cd "$(dirname "$0")/.."

command -v gcloud >/dev/null || { echo "gcloud CLI not found. Install the Google Cloud SDK and run: gcloud auth login"; exit 1; }

if grep -q "FILL_ME" "$ENV_FILE"; then
  echo "Fill in the FILL_ME values in ${ENV_FILE} first."; exit 1
fi

echo "==> Typecheck and tests (deploy stops if anything fails)"
npm run typecheck --workspace server
npm run test --workspace server

echo "==> Checking the shared ORG_CODE_PEPPER secret"
# Pin the exact version so the portal can never drift from the pepper the app is using.
mapfile -t PEPPER_VERSIONS < <(gcloud secrets versions list ORG_CODE_PEPPER --project "$PROJECT" \
  --filter="state=ENABLED" --format="value(name)")
if [[ ${#PEPPER_VERSIONS[@]} -ne 1 ]]; then
  echo "Expected exactly ONE enabled version of ORG_CODE_PEPPER, found ${#PEPPER_VERSIONS[@]}."
  echo "Stop: find out which version the app's 'api' function uses before deploying."; exit 1
fi
PEPPER_VERSION="${PEPPER_VERSIONS[0]##*/}"

SECRETS="ORG_CODE_PEPPER=ORG_CODE_PEPPER:${PEPPER_VERSION},CODE_VAULT_KEY=PORTAL_CODE_VAULT_KEY:latest,SMTP_PASSWORD=PORTAL_SMTP_PASSWORD:latest"

CMD=(gcloud run deploy "$SERVICE"
  --project "$PROJECT"
  --region "$REGION"
  --source .
  --service-account "$RUNTIME_SA"
  --allow-unauthenticated
  --env-vars-file "$ENV_FILE"
  --set-secrets "$SECRETS"
  --min-instances 0
  --max-instances 3
  --concurrency 40
  --cpu 1
  --memory 512Mi
  --timeout 300
  --execution-environment gen2
  --labels app=censorx-portal
  --quiet)

echo
echo "==> About to run:"
printf '  %q' "${CMD[@]}"; echo
echo
read -r -p "Deploy to ${PROJECT}? Type 'deploy' to continue: " answer
[[ "$answer" == "deploy" ]] || { echo "Aborted."; exit 1; }

"${CMD[@]}"

URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format='value(status.url)')"
echo
echo "==> Live at ${URL}"
echo "==> Health: $(curl -s -m 20 "${URL}/api/v1/health" || echo 'no response')"
echo "    Revision list / rollback: see docs/DEPLOY-CLOUD-RUN.md"
