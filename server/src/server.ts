import { createApp } from "./app";
import { env } from "./config/env";
import { logger } from "./config/logger";
import { startExpirySweepJob } from "./jobs/expirySweepJob";
import { ApiError } from "./middleware/errorHandler";
import { firebaseProjectId } from "./config/firebaseAdmin";

process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "Unhandled promise rejection");
});

process.on("uncaughtException", (err) => {
  if (err instanceof ApiError) {
    logger.warn({ err }, "Uncaught operational ApiError");
    return;
  }

  logger.error({ err }, "Uncaught exception");
});

/**
 * Not on Cloud Run (no K_SERVICE) and not on the Firestore emulator = a local server using a key
 * file for the shared, live project. Say so loudly: every write lands in the CensorX app's data.
 */
function warnIfLocalAgainstLiveProject() {
  if (env.K_SERVICE || process.env.FIRESTORE_EMULATOR_HOST) return;
  const project = firebaseProjectId();
  const line = "!".repeat(72);
  // eslint-disable-next-line no-console
  console.warn(
    [
      "",
      line,
      `  LOCAL – writing to LIVE project ${project}`,
      "  Schools, codes and licences you change here are real data shared with the CensorX app.",
      "  Codes made locally use the local test pepper and will NOT work in the app.",
      line,
      "",
    ].join("\n")
  );
  logger.warn({ project }, "LOCAL – writing to LIVE project");
}

warnIfLocalAgainstLiveProject();
const app = createApp();

app.listen(env.PORT, () => {
  logger.info(`CensorX Institute Portal API listening on port ${env.PORT} (${env.NODE_ENV})`);
  startExpirySweepJob();
});
