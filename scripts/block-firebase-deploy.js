// Runs as the predeploy hook of firebase.json. Always fails, on purpose.
console.error(
  [
    "",
    "  STOP: `firebase deploy` is blocked in the CensorX portal repo.",
    "",
    "  Project censorx-by-ata is shared with the live CensorX app. Firestore rules, indexes,",
    "  storage rules and Functions are deployed ONLY from the app repo (Censorxtaramsa).",
    "  Deploy the portal backend with:  bash scripts/deploy-backend.sh",
    "",
  ].join("\n")
);
process.exit(1);
