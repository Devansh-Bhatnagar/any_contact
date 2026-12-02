"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROVIDER_MONTHLY_LIMITS = void 0;
exports.currentMonthKey = currentMonthKey;
exports.reserveCloudOcrSlot = reserveCloudOcrSlot;
exports.consumeReservationToken = consumeReservationToken;
exports.getMonthlyQuotaStatus = getMonthlyQuotaStatus;
const crypto_1 = __importDefault(require("crypto"));
const prisma_1 = require("../../lib/prisma");
exports.PROVIDER_MONTHLY_LIMITS = {
    google: 1000,
    azure: 5000,
};
const reservationTokens = new Map();
function currentMonthKey(now = new Date()) {
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
}
/**
 * Atomically reserves 1 free-tier cloud OCR scan for the given provider and current month.
 * Ensures concurrent requests can NEVER exceed the hard monthly free limit
 * (Google = 1,000/month, Azure = 5,000/month). Resets automatically on the 1st of each month.
 */
async function reserveCloudOcrSlot(provider, now = new Date()) {
    const month = currentMonthKey(now);
    const limit = exports.PROVIDER_MONTHLY_LIMITS[provider];
    // Ensure row exists for (provider, month)
    await prisma_1.prisma.ocrQuota.upsert({
        where: { provider_month: { provider, month } },
        create: { provider, month, used: 0, limit, blocked: false },
        update: {},
    });
    // Atomic guarded increment: only increments if used < limit AND !blocked
    const updatedCount = await prisma_1.prisma.$executeRaw `
    UPDATE "OcrQuota"
    SET "used" = "used" + 1,
        "blocked" = CASE WHEN ("used" + 1) >= "limit" THEN true ELSE "blocked" END,
        "updatedAt" = NOW()
    WHERE "provider" = ${provider}
      AND "month" = ${month}
      AND "blocked" = false
      AND "used" < "limit"
  `;
    if (updatedCount === 0) {
        return { allowed: false, remaining: 0 };
    }
    const row = await prisma_1.prisma.ocrQuota.findUnique({
        where: { provider_month: { provider, month } },
    });
    const token = crypto_1.default.randomBytes(24).toString("hex");
    const expiresAt = Date.now() + 2 * 60 * 1000; // 2 minutes TTL
    reservationTokens.set(token, { provider, month, expiresAt, used: false });
    // Prune stale tokens opportunistically
    for (const [k, v] of reservationTokens.entries()) {
        if (v.expiresAt < Date.now() || v.used) {
            reservationTokens.delete(k);
        }
    }
    return {
        allowed: true,
        token,
        remaining: Math.max(0, (row?.limit ?? limit) - (row?.used ?? limit)),
    };
}
function consumeReservationToken(token, provider) {
    const entry = reservationTokens.get(token);
    if (!entry)
        return false;
    if (entry.used || entry.provider !== provider || entry.expiresAt < Date.now()) {
        reservationTokens.delete(token);
        return false;
    }
    entry.used = true;
    reservationTokens.delete(token);
    return true;
}
async function getMonthlyQuotaStatus(now = new Date()) {
    const month = currentMonthKey(now);
    const rows = await prisma_1.prisma.ocrQuota.findMany({ where: { month } });
    const byProvider = {
        google: { used: 0, limit: exports.PROVIDER_MONTHLY_LIMITS.google, blocked: false },
        azure: { used: 0, limit: exports.PROVIDER_MONTHLY_LIMITS.azure, blocked: false },
    };
    for (const r of rows) {
        if (r.provider === "google" || r.provider === "azure") {
            byProvider[r.provider] = { used: r.used, limit: r.limit, blocked: r.blocked };
        }
    }
    return { month, providers: byProvider };
}
