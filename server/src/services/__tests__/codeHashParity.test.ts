import { describe, it, expect } from "vitest";
import { createHmac } from "node:crypto";
import { existsSync } from "node:fs";

/**
 * Rule: a code made in the portal must hash to exactly the document id the CensorX app looks up
 * when a parent types it. If this test fails, codes made by the portal can NOT be redeemed.
 */
const SAMPLE_PEPPER = "test-pepper-0123456789abcdef0123456789abcdef";
const SAMPLE_CODE = " cx-7k3m q9td--4pwa-r8f2 "; // spaces, lower case, double hyphen: as a parent might type it
const EXPECTED_NORMALIZED = "CX7K3MQ9TD4PWAR8F2";
const EXPECTED_HASH = "50bdecfcb810267e18d4c2252d48555bbf24f872657a80f17ad2628c02daa89e";

process.env.ORG_CODE_PEPPER = SAMPLE_PEPPER;
process.env.CLIENT_ORIGINS = "http://localhost:5173";
process.env.GOOGLE_APPLICATION_CREDENTIALS = "/tmp/fake-service-account.json";

// Verbatim copy of the app backend (Censorxtaramsa/functions/src/services/organizationService.ts).
function appNormalizeActivationCode(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.replace(/[\s-]+/g, "").trim().toUpperCase();
  return normalized.length > 0 ? normalized : null;
}
function appHashActivationCode(code: string): string {
  const pepper = process.env.ORG_CODE_PEPPER;
  if (!pepper) {
    throw new Error("Code cannot be redeemed.");
  }
  return createHmac("sha256", pepper).update(code).digest("hex");
}

describe("activation code hash parity with the CensorX app backend", () => {
  it("portal and app normalize the same input to the same string", async () => {
    const { normalizeActivationCode } = await import("../codeCryptoService");
    expect(normalizeActivationCode(SAMPLE_CODE)).toBe(EXPECTED_NORMALIZED);
    expect(appNormalizeActivationCode(SAMPLE_CODE)).toBe(EXPECTED_NORMALIZED);
  });

  it("portal and app produce the same pinned hash for a fixed code and pepper", async () => {
    const { hashFromRawCode, hashActivationCodeWithPepper } = await import("../codeCryptoService");
    const portal = hashFromRawCode(SAMPLE_CODE).hash;
    const app = appHashActivationCode(appNormalizeActivationCode(SAMPLE_CODE)!);
    expect(portal).toBe(EXPECTED_HASH);
    expect(app).toBe(EXPECTED_HASH);
    expect(hashActivationCodeWithPepper(EXPECTED_NORMALIZED, SAMPLE_PEPPER)).toBe(EXPECTED_HASH);
  });

  it("agrees with the app on many generated codes typed in different ways", async () => {
    const { generateActivationCode, hashFromRawCode } = await import("../codeCryptoService");
    for (let i = 0; i < 200; i++) {
      const code = generateActivationCode();
      for (const typed of [code, code.toLowerCase(), ` ${code.replace(/-/g, " ")} `, code.replace(/-/g, "")]) {
        expect(hashFromRawCode(typed).hash).toBe(appHashActivationCode(appNormalizeActivationCode(typed)!));
      }
    }
  });

  // Strongest check: load the REAL app file when the app repo is on this machine.
  const appFile = "C:/Users/Shaikh Tabish/Desktop/Censorxtaramsa/functions/src/services/organizationService.ts";
  it.skipIf(!existsSync(appFile))("matches the real app source file (when present locally)", async () => {
    const app = (await import(/* @vite-ignore */ appFile)) as {
      normalizeActivationCode: (v: unknown) => string | null;
      hashActivationCode: (c: string) => string;
    };
    const { hashFromRawCode } = await import("../codeCryptoService");
    expect(app.normalizeActivationCode(SAMPLE_CODE)).toBe(EXPECTED_NORMALIZED);
    expect(app.hashActivationCode(EXPECTED_NORMALIZED)).toBe(EXPECTED_HASH);
    expect(hashFromRawCode(SAMPLE_CODE).hash).toBe(app.hashActivationCode(app.normalizeActivationCode(SAMPLE_CODE)!));
  });
});
