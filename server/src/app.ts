import express from "express";
import helmet from "helmet";
import cors from "cors";
import pinoHttp from "pino-http";
import { env } from "./config/env";
import { logger } from "./config/logger";
import { notFoundHandler, globalErrorHandler } from "./middleware/errorHandler";

import publicRoutes from "./routes/publicRoutes";
import authRoutes from "./routes/authRoutes";
import adminRoutes from "./routes/adminRoutes";
import schoolRoutes from "./routes/schoolRoutes";
import internalRoutes from "./routes/internalRoutes";
// The portal has no redeem or entitlement endpoints: redeeming a code is done only by the
// CensorX app backend (Firebase Functions). The portal creates codes; it never redeems them.
// Its only writes to userOrganizationEntitlements are the field-limited updates in
// services/entitlementSync.ts.

export function createApp() {
  const app = express();

  app.set("trust proxy", Number(env.TRUST_PROXY));

  const allowedOrigins = env.CLIENT_ORIGINS.split(",").map((o) => o.trim());

  app.use(helmet());
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
      // Lets the portal read the file name and counts of a codes download.
      exposedHeaders: ["Content-Disposition", "X-Codes-Rows", "X-Codes-Unavailable"],
    })
  );
  // Create Codes sends the codes just made (Excel download) and student ID files: allow bigger
  // bodies on these two admin-only paths. Everything else, the app included, keeps 1 MB.
  app.use(["/api/v1/admin/codes/workbook", "/api/v1/admin/student-ids/parse"], express.json({ limit: "8mb" }));
  app.use(express.json({ limit: "1mb" }));
  // Never log the Authorization header (Firebase ID tokens, Scheduler OIDC tokens).
  app.use(pinoHttp({ logger, redact: ["req.headers.authorization", "req.headers.cookie"] }));

  const v1 = express.Router();
  v1.use(publicRoutes);
  v1.use(internalRoutes);
  v1.use(authRoutes);
  v1.use(adminRoutes);
  v1.use(schoolRoutes);

  app.use("/api/v1", v1);

  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}
