import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { ok, V1Error } from "../response";
import {
  consumeReservationToken,
  getMonthlyQuotaStatus,
  reserveCloudOcrSlot,
} from "../services/quotaGuard";

const router = Router();

/**
 * POST /api/v1/ocr/cloud/reserve
 * Atomically reserves 1 free-tier slot. Hard-stops with 429 OCR_QUOTA_EXHAUSTED once reached.
 */
router.post("/cloud/reserve", async (req: Request, res: Response) => {
  const { provider } = z
    .object({ provider: z.enum(["google", "azure"]).default("google") })
    .parse(req.body ?? {});

  const reservation = await reserveCloudOcrSlot(provider);
  if (!reservation.allowed) {
    throw new V1Error(
      429,
      "OCR_QUOTA_EXHAUSTED",
      `Free monthly ${provider} OCR quota exhausted. Please type or speak the details.`
    );
  }

  return ok(res, {
    allowed: true,
    token: reservation.token,
    remaining: reservation.remaining,
    provider,
  });
});

/**
 * GET /api/v1/ocr/cloud/status
 */
router.get("/cloud/status", async (_req: Request, res: Response) => {
  const status = await getMonthlyQuotaStatus();
  return ok(res, status);
});

/**
 * POST /api/v1/ocr/cloud/extract
 * Last-resort cloud OCR proxy gated by a valid reservation token.
 * Only calls external free-tier API if server key is configured; never incurs paid fallback.
 */
router.post("/cloud/extract", async (req: Request, res: Response) => {
  const { provider, token, imageBase64 } = z
    .object({
      provider: z.enum(["google", "azure"]),
      token: z.string().min(16),
      imageBase64: z.string().min(20).max(4_000_000),
    })
    .parse(req.body);

  const valid = consumeReservationToken(token, provider);
  if (!valid) {
    throw new V1Error(403, "FORBIDDEN", "Invalid or expired OCR reservation token");
  }

  if (provider === "google") {
    const apiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY;
    if (!apiKey) {
      return ok(res, { text: "", configured: false, engine: "cloud" });
    }
    const resp = await fetch(
      `https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requests: [
            {
              image: { content: imageBase64 },
              features: [{ type: "TEXT_DETECTION" }],
              imageContext: { languageHints: ["en", "te", "hi"] },
            },
          ],
        }),
      }
    );
    const json: any = await resp.json();
    const text = json?.responses?.[0]?.fullTextAnnotation?.text || "";
    return ok(res, { text, configured: true, engine: "cloud" });
  }

  const azureEndpoint = process.env.AZURE_VISION_ENDPOINT;
  const azureKey = process.env.AZURE_VISION_KEY;
  if (!azureEndpoint || !azureKey) {
    return ok(res, { text: "", configured: false, engine: "cloud" });
  }
  const binary = Buffer.from(imageBase64, "base64");
  const resp = await fetch(
    `${azureEndpoint.replace(/\/+$/, "")}/computervision/imageanalysis:analyze?api-version=2024-02-01&features=read`,
    {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": azureKey,
        "Content-Type": "application/octet-stream",
      },
      body: binary,
    }
  );
  const json: any = await resp.json();
  const blocks = json?.readResult?.blocks || [];
  const text = blocks
    .flatMap((b: any) => (b.lines || []).map((l: any) => l.text))
    .join("\n");
  return ok(res, { text, configured: true, engine: "cloud" });
});

/**
 * POST /api/v1/ocr/telemetry
 * Logs which OCR engine handled each scan (no image data ever stored).
 */
router.post("/telemetry", async (req: Request, res: Response) => {
  const { engine, success, durationMs, scripts } = z
    .object({
      engine: z.enum(["mlkit", "tesseract", "cloud", "none"]),
      success: z.boolean().default(true),
      durationMs: z.number().int().min(0).max(120000).optional(),
      scripts: z.string().max(100).optional(),
    })
    .parse(req.body ?? {});

  await prisma.ocrScanLog.create({
    data: {
      ownerId: req.user?.userId ?? null,
      engine,
      success,
      durationMs: durationMs ?? null,
      scripts: scripts ?? null,
    },
  });

  return ok(res, { logged: true });
});

export default router;
