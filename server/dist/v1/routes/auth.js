"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const crypto_1 = __importDefault(require("crypto"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const zod_1 = require("zod");
const prisma_1 = require("../../lib/prisma");
const jwt_1 = require("../../lib/jwt");
const response_1 = require("../response");
const router = (0, express_1.Router)();
const e164PhoneSchema = zod_1.z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{7,14}$/, "Phone must be in E.164 format (e.g. +919876543210)");
function hashToken(token) {
    return crypto_1.default.createHash("sha256").update(token).digest("hex");
}
function hashOtp(phone, otp) {
    return crypto_1.default.createHash("sha256").update(`${phone}:${otp}`).digest("hex");
}
function generateOtp() {
    if (process.env.OTP_TEST_MODE === "true") {
        return "123456";
    }
    return String(crypto_1.default.randomInt(100000, 999999));
}
async function issueDeviceTokens(userId, role, deviceId) {
    const accessToken = (0, jwt_1.signAccessToken)({ userId, role });
    const refreshToken = (0, jwt_1.signRefreshToken)({ userId, role });
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days
    await prisma_1.prisma.deviceRefreshToken.create({
        data: {
            userId,
            tokenHash: hashToken(refreshToken),
            deviceId,
            expiresAt,
            revoked: false,
        },
    });
    return { accessToken, refreshToken };
}
/**
 * POST /api/v1/auth/otp/send
 * Rule: max 3 sends per phone every 15 minutes.
 */
router.post("/otp/send", async (req, res) => {
    const { phone } = zod_1.z.object({ phone: e164PhoneSchema }).parse(req.body);
    const now = new Date();
    const fifteenMinsMs = 15 * 60 * 1000;
    const existing = await prisma_1.prisma.otpChallenge.findUnique({ where: { phone } });
    if (existing?.lockedUntil && existing.lockedUntil > now) {
        const retryAfter = Math.ceil((existing.lockedUntil.getTime() - now.getTime()) / 1000);
        throw new response_1.V1Error(429, "RATE_LIMITED", "Too many wrong attempts. Try again after lock expires.", retryAfter);
    }
    let nextSendCount = 1;
    let nextWindowStart = now;
    if (existing && now.getTime() - existing.windowStart.getTime() < fifteenMinsMs) {
        if (existing.sendCount >= 3) {
            const retryAfter = Math.ceil((existing.windowStart.getTime() + fifteenMinsMs - now.getTime()) / 1000);
            throw new response_1.V1Error(429, "RATE_LIMITED", "Maximum 3 OTPs per 15 minutes exceeded. Please wait before retrying.", retryAfter);
        }
        nextSendCount = existing.sendCount + 1;
        nextWindowStart = existing.windowStart;
    }
    const otp = generateOtp();
    const expiresAt = new Date(now.getTime() + 5 * 60 * 1000); // 300s
    await prisma_1.prisma.otpChallenge.upsert({
        where: { phone },
        create: {
            phone,
            codeHash: hashOtp(phone, otp),
            sendCount: nextSendCount,
            windowStart: nextWindowStart,
            failedAttempts: 0,
            lockedUntil: null,
            expiresAt,
        },
        update: {
            codeHash: hashOtp(phone, otp),
            sendCount: nextSendCount,
            windowStart: nextWindowStart,
            failedAttempts: 0,
            lockedUntil: null,
            expiresAt,
        },
    });
    if (process.env.NODE_ENV !== "production" || process.env.OTP_TEST_MODE === "true") {
        console.log(`[OTP] ${phone} -> ${otp}`);
    }
    return (0, response_1.ok)(res, { expiresIn: 300 });
});
/**
 * POST /api/v1/auth/otp/verify
 * Rule: 5 wrong tries -> 30-minute lock.
 */
router.post("/otp/verify", async (req, res) => {
    const { phone, otp, deviceId } = zod_1.z
        .object({
        phone: e164PhoneSchema,
        otp: zod_1.z.string().trim().regex(/^\d{6}$/, "OTP must be 6 digits"),
        deviceId: zod_1.z.string().trim().min(2).max(120),
    })
        .parse(req.body);
    const now = new Date();
    const challenge = await prisma_1.prisma.otpChallenge.findUnique({ where: { phone } });
    if (!challenge) {
        throw new response_1.V1Error(400, "VALIDATION_FAILED", "Please request an OTP first");
    }
    if (challenge.lockedUntil && challenge.lockedUntil > now) {
        const retryAfter = Math.ceil((challenge.lockedUntil.getTime() - now.getTime()) / 1000);
        throw new response_1.V1Error(429, "RATE_LIMITED", "Account temporarily locked due to too many wrong OTP tries.", retryAfter);
    }
    if (challenge.expiresAt < now) {
        throw new response_1.V1Error(400, "VALIDATION_FAILED", "OTP has expired. Request a new one.");
    }
    const expectedHash = hashOtp(phone, otp);
    if (challenge.codeHash !== expectedHash) {
        const nextFailed = challenge.failedAttempts + 1;
        const lockedUntil = nextFailed >= 5 ? new Date(now.getTime() + 30 * 60 * 1000) : null;
        await prisma_1.prisma.otpChallenge.update({
            where: { phone },
            data: { failedAttempts: nextFailed, lockedUntil },
        });
        if (lockedUntil) {
            throw new response_1.V1Error(429, "RATE_LIMITED", "5 wrong OTP tries. Locked for 30 minutes.", 30 * 60);
        }
        throw new response_1.V1Error(400, "VALIDATION_FAILED", "Invalid OTP code");
    }
    await prisma_1.prisma.otpChallenge.delete({ where: { phone } }).catch(() => undefined);
    // Find or create user by phone
    let user = await prisma_1.prisma.user.findFirst({ where: { phone } });
    if (!user) {
        const syntheticEmail = `${phone.replace(/\D/g, "")}@phone.scancontacts.local`;
        const randomHash = await bcryptjs_1.default.hash(crypto_1.default.randomBytes(24).toString("hex"), 8);
        user = await prisma_1.prisma.user.create({
            data: {
                email: syntheticEmail,
                passwordHash: randomHash,
                name: phone,
                phone,
                role: "CUSTOMER",
                language: "te",
            },
        });
    }
    else if (user.deletedAt) {
        // Reactivate if user logs back in before 30-day purge
        user = await prisma_1.prisma.user.update({
            where: { id: user.id },
            data: { deletedAt: null },
        });
    }
    const tokens = await issueDeviceTokens(user.id, user.role, deviceId);
    return (0, response_1.ok)(res, {
        ...tokens,
        user: {
            id: user.id,
            phone: user.phone,
            name: user.name,
            language: user.language,
            role: user.role,
        },
    });
});
/**
 * POST /api/v1/auth/refresh
 * Rotates refresh token each time.
 * Security rule: Reusing a previously revoked refresh token cancels ALL sessions on that device.
 */
router.post("/refresh", async (req, res) => {
    const { refreshToken, deviceId } = zod_1.z
        .object({
        refreshToken: zod_1.z.string().min(10),
        deviceId: zod_1.z.string().trim().min(2).max(120),
    })
        .parse(req.body);
    let payload;
    try {
        payload = (0, jwt_1.verifyRefreshToken)(refreshToken);
    }
    catch (err) {
        if (err?.name === "TokenExpiredError") {
            throw new response_1.V1Error(401, "TOKEN_EXPIRED", "Refresh token expired");
        }
        throw new response_1.V1Error(401, "TOKEN_INVALID", "Invalid refresh token");
    }
    const tokenHash = hashToken(refreshToken);
    const stored = await prisma_1.prisma.deviceRefreshToken.findUnique({ where: { tokenHash } });
    if (!stored || stored.deviceId !== deviceId) {
        throw new response_1.V1Error(401, "TOKEN_INVALID", "Refresh token unrecognized");
    }
    if (stored.revoked) {
        // Token reuse attack detected -> revoke ALL sessions for this user+device
        await prisma_1.prisma.deviceRefreshToken.updateMany({
            where: { userId: stored.userId, deviceId },
            data: { revoked: true },
        });
        throw new response_1.V1Error(401, "TOKEN_INVALID", "Refresh token reuse detected. All sessions on this device have been revoked.");
    }
    if (stored.expiresAt < new Date()) {
        throw new response_1.V1Error(401, "TOKEN_EXPIRED", "Refresh token expired");
    }
    // Revoke old token and issue rotated pair
    await prisma_1.prisma.deviceRefreshToken.update({
        where: { id: stored.id },
        data: { revoked: true },
    });
    const user = await prisma_1.prisma.user.findUnique({ where: { id: payload.userId } });
    if (!user || user.suspended || user.deletedAt) {
        throw new response_1.V1Error(403, "FORBIDDEN", "Account unavailable");
    }
    const tokens = await issueDeviceTokens(user.id, user.role, deviceId);
    return (0, response_1.ok)(res, tokens);
});
/**
 * POST /api/v1/auth/logout
 */
router.post("/logout", async (req, res) => {
    const { refreshToken } = zod_1.z
        .object({ refreshToken: zod_1.z.string().optional() })
        .parse(req.body ?? {});
    if (refreshToken) {
        await prisma_1.prisma.deviceRefreshToken.updateMany({
            where: { tokenHash: hashToken(refreshToken) },
            data: { revoked: true },
        });
    }
    return (0, response_1.ok)(res, {});
});
/**
 * DELETE /api/v1/account
 * Soft-deletes user & contacts immediately; purged within 30 days.
 */
router.delete("/account", response_1.requireV1Auth, async (req, res) => {
    const userId = req.user.userId;
    const now = new Date();
    const scheduledDeletion = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    await prisma_1.prisma.$transaction([
        prisma_1.prisma.user.update({
            where: { id: userId },
            data: { deletedAt: now, refreshToken: null },
        }),
        prisma_1.prisma.scannedContact.updateMany({
            where: { ownerId: userId },
            data: { deleted: true },
        }),
        prisma_1.prisma.deviceRefreshToken.updateMany({
            where: { userId },
            data: { revoked: true },
        }),
    ]);
    return (0, response_1.ok)(res, { scheduledDeletion: scheduledDeletion.toISOString() });
});
exports.default = router;
