"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const prisma_1 = require("../../lib/prisma");
const response_1 = require("../response");
const quotaGuard_1 = require("../services/quotaGuard");
const router = (0, express_1.Router)();
/**
 * POST /api/v1/ocr/cloud/reserve
 * Atomically reserves 1 free-tier slot. Hard-stops with 429 OCR_QUOTA_EXHAUSTED once reached.
 */
router.post("/cloud/reserve", async (req, res) => {
    const { provider } = zod_1.z
        .object({ provider: zod_1.z.enum(["google", "azure"]).default("google") })
        .parse(req.body ?? {});
    const reservation = await (0, quotaGuard_1.reserveCloudOcrSlot)(provider);
    if (!reservation.allowed) {
        throw new response_1.V1Error(429, "OCR_QUOTA_EXHAUSTED", `Free monthly ${provider} OCR quota exhausted. Please type or speak the details.`);
    }
    return (0, response_1.ok)(res, {
        allowed: true,
        token: reservation.token,
        remaining: reservation.remaining,
        provider,
    });
});
/**
 * GET /api/v1/ocr/cloud/status
 */
router.get("/cloud/status", async (_req, res) => {
    const status = await (0, quotaGuard_1.getMonthlyQuotaStatus)();
    return (0, response_1.ok)(res, status);
});
/**
 * POST /api/v1/ocr/cloud/extract
 * Last-resort cloud OCR proxy gated by a valid reservation token.
 * Only calls external free-tier API if server key is configured; never incurs paid fallback.
 */
router.post("/cloud/extract", async (req, res) => {
    const { provider, token, imageBase64 } = zod_1.z
        .object({
        provider: zod_1.z.enum(["google", "azure"]),
        token: zod_1.z.string().min(16),
        imageBase64: zod_1.z.string().min(20).max(4000000),
    })
        .parse(req.body);
    const valid = (0, quotaGuard_1.consumeReservationToken)(token, provider);
    if (!valid) {
        throw new response_1.V1Error(403, "FORBIDDEN", "Invalid or expired OCR reservation token");
    }
    if (provider === "google") {
        const apiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY;
        if (!apiKey) {
            return (0, response_1.ok)(res, { text: "", configured: false, engine: "cloud" });
        }
        const resp = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(apiKey)}`, {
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
        });
        const json = await resp.json();
        const text = json?.responses?.[0]?.fullTextAnnotation?.text || "";
        return (0, response_1.ok)(res, { text, configured: true, engine: "cloud" });
    }
    const azureEndpoint = process.env.AZURE_VISION_ENDPOINT;
    const azureKey = process.env.AZURE_VISION_KEY;
    if (!azureEndpoint || !azureKey) {
        return (0, response_1.ok)(res, { text: "", configured: false, engine: "cloud" });
    }
    const binary = Buffer.from(imageBase64, "base64");
    const resp = await fetch(`${azureEndpoint.replace(/\/+$/, "")}/computervision/imageanalysis:analyze?api-version=2024-02-01&features=read`, {
        method: "POST",
        headers: {
            "Ocp-Apim-Subscription-Key": azureKey,
            "Content-Type": "application/octet-stream",
        },
        body: binary,
    });
    const json = await resp.json();
    const blocks = json?.readResult?.blocks || [];
    const text = blocks
        .flatMap((b) => (b.lines || []).map((l) => l.text))
        .join("\n");
    return (0, response_1.ok)(res, { text, configured: true, engine: "cloud" });
});
/**
 * POST /api/v1/ocr/telemetry
 * Logs which OCR engine handled each scan (no image data ever stored).
 */
router.post("/telemetry", async (req, res) => {
    const { engine, success, durationMs, scripts } = zod_1.z
        .object({
        engine: zod_1.z.enum(["mlkit", "tesseract", "cloud", "none"]),
        success: zod_1.z.boolean().default(true),
        durationMs: zod_1.z.number().int().min(0).max(120000).optional(),
        scripts: zod_1.z.string().max(100).optional(),
    })
        .parse(req.body ?? {});
    await prisma_1.prisma.ocrScanLog.create({
        data: {
            ownerId: req.user?.userId ?? null,
            engine,
            success,
            durationMs: durationMs ?? null,
            scripts: scripts ?? null,
        },
    });
    return (0, response_1.ok)(res, { logged: true });
});
exports.default = router;
