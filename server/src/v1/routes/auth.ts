import { Router, Request, Response } from "express";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { signAccessToken, signRefreshToken, verifyRefreshToken } from "../../lib/jwt";
import { ok, requireV1Auth, V1Error } from "../response";

const router = Router();

const e164PhoneSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, "Phone must be in E.164 format (e.g. +919876543210)");

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function hashOtp(phone: string, otp: string): string {
  return crypto.createHash("sha256").update(`${phone}:${otp}`).digest("hex");
}

function generateOtp(): string {
  if (process.env.OTP_TEST_MODE === "true") {
    return "123456";
  }
  return String(crypto.randomInt(100000, 999999));
}

async function issueDeviceTokens(
  userId: string,
  role: "CUSTOMER" | "BUSINESS_OWNER" | "ADMIN",
  deviceId: string
) {
  const accessToken = signAccessToken({ userId, role });
  const refreshToken = signRefreshToken({ userId, role });
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

  await prisma.deviceRefreshToken.create({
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
router.post("/otp/send", async (req: Request, res: Response) => {
  const { phone } = z.object({ phone: e164PhoneSchema }).parse(req.body);
  const now = new Date();
  const fifteenMinsMs = 15 * 60 * 1000;

  const existing = await prisma.otpChallenge.findUnique({ where: { phone } });

  if (existing?.lockedUntil && existing.lockedUntil > now) {
    const retryAfter = Math.ceil((existing.lockedUntil.getTime() - now.getTime()) / 1000);
    throw new V1Error(
      429,
      "RATE_LIMITED",
      "Too many wrong attempts. Try again after lock expires.",
      retryAfter
    );
  }

  let nextSendCount = 1;
  let nextWindowStart = now;

  if (existing && now.getTime() - existing.windowStart.getTime() < fifteenMinsMs) {
    if (existing.sendCount >= 3) {
      const retryAfter = Math.ceil(
        (existing.windowStart.getTime() + fifteenMinsMs - now.getTime()) / 1000
      );
      throw new V1Error(
        429,
        "RATE_LIMITED",
        "Maximum 3 OTPs per 15 minutes exceeded. Please wait before retrying.",
        retryAfter
      );
    }
    nextSendCount = existing.sendCount + 1;
    nextWindowStart = existing.windowStart;
  }

  const otp = generateOtp();
  const expiresAt = new Date(now.getTime() + 5 * 60 * 1000); // 300s

  await prisma.otpChallenge.upsert({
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

  return ok(res, { expiresIn: 300 });
});

/**
 * POST /api/v1/auth/otp/verify
 * Rule: 5 wrong tries -> 30-minute lock.
 */
router.post("/otp/verify", async (req: Request, res: Response) => {
  const { phone, otp, deviceId } = z
    .object({
      phone: e164PhoneSchema,
      otp: z.string().trim().regex(/^\d{6}$/, "OTP must be 6 digits"),
      deviceId: z.string().trim().min(2).max(120),
    })
    .parse(req.body);

  const now = new Date();
  const challenge = await prisma.otpChallenge.findUnique({ where: { phone } });
  if (!challenge) {
    throw new V1Error(400, "VALIDATION_FAILED", "Please request an OTP first");
  }

  if (challenge.lockedUntil && challenge.lockedUntil > now) {
    const retryAfter = Math.ceil((challenge.lockedUntil.getTime() - now.getTime()) / 1000);
    throw new V1Error(
      429,
      "RATE_LIMITED",
      "Account temporarily locked due to too many wrong OTP tries.",
      retryAfter
    );
  }

  if (challenge.expiresAt < now) {
    throw new V1Error(400, "VALIDATION_FAILED", "OTP has expired. Request a new one.");
  }

  const expectedHash = hashOtp(phone, otp);
  if (challenge.codeHash !== expectedHash) {
    const nextFailed = challenge.failedAttempts + 1;
    const lockedUntil = nextFailed >= 5 ? new Date(now.getTime() + 30 * 60 * 1000) : null;
    await prisma.otpChallenge.update({
      where: { phone },
      data: { failedAttempts: nextFailed, lockedUntil },
    });
    if (lockedUntil) {
      throw new V1Error(
        429,
        "RATE_LIMITED",
        "5 wrong OTP tries. Locked for 30 minutes.",
        30 * 60
      );
    }
    throw new V1Error(400, "VALIDATION_FAILED", "Invalid OTP code");
  }

  await prisma.otpChallenge.delete({ where: { phone } }).catch(() => undefined);

  // Find or create user by phone
  let user = await prisma.user.findFirst({ where: { phone } });
  if (!user) {
    const syntheticEmail = `${phone.replace(/\D/g, "")}@phone.scancontacts.local`;
    const randomHash = await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 8);
    user = await prisma.user.create({
      data: {
        email: syntheticEmail,
        passwordHash: randomHash,
        name: phone,
        phone,
        role: "CUSTOMER",
        language: "te",
      },
    });
  } else if (user.deletedAt) {
    // Reactivate if user logs back in before 30-day purge
    user = await prisma.user.update({
      where: { id: user.id },
      data: { deletedAt: null },
    });
  }

  const tokens = await issueDeviceTokens(user.id, user.role, deviceId);
  return ok(res, {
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
router.post("/refresh", async (req: Request, res: Response) => {
  const { refreshToken, deviceId } = z
    .object({
      refreshToken: z.string().min(10),
      deviceId: z.string().trim().min(2).max(120),
    })
    .parse(req.body);

  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch (err: any) {
    if (err?.name === "TokenExpiredError") {
      throw new V1Error(401, "TOKEN_EXPIRED", "Refresh token expired");
    }
    throw new V1Error(401, "TOKEN_INVALID", "Invalid refresh token");
  }

  const tokenHash = hashToken(refreshToken);
  const stored = await prisma.deviceRefreshToken.findUnique({ where: { tokenHash } });
  if (!stored || stored.deviceId !== deviceId) {
    throw new V1Error(401, "TOKEN_INVALID", "Refresh token unrecognized");
  }

  if (stored.revoked) {
    // Token reuse attack detected -> revoke ALL sessions for this user+device
    await prisma.deviceRefreshToken.updateMany({
      where: { userId: stored.userId, deviceId },
      data: { revoked: true },
    });
    throw new V1Error(
      401,
      "TOKEN_INVALID",
      "Refresh token reuse detected. All sessions on this device have been revoked."
    );
  }

  if (stored.expiresAt < new Date()) {
    throw new V1Error(401, "TOKEN_EXPIRED", "Refresh token expired");
  }

  // Revoke old token and issue rotated pair
  await prisma.deviceRefreshToken.update({
    where: { id: stored.id },
    data: { revoked: true },
  });

  const user = await prisma.user.findUnique({ where: { id: payload.userId } });
  if (!user || user.suspended || user.deletedAt) {
    throw new V1Error(403, "FORBIDDEN", "Account unavailable");
  }

  const tokens = await issueDeviceTokens(user.id, user.role, deviceId);
  return ok(res, tokens);
});

/**
 * POST /api/v1/auth/logout
 */
router.post("/logout", async (req: Request, res: Response) => {
  const { refreshToken } = z
    .object({ refreshToken: z.string().optional() })
    .parse(req.body ?? {});

  if (refreshToken) {
    await prisma.deviceRefreshToken.updateMany({
      where: { tokenHash: hashToken(refreshToken) },
      data: { revoked: true },
    });
  }

  return ok(res, {});
});

/**
 * DELETE /api/v1/account
 * Soft-deletes user & contacts immediately; purged within 30 days.
 */
router.delete("/account", requireV1Auth, async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const now = new Date();
  const scheduledDeletion = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { deletedAt: now, refreshToken: null },
    }),
    prisma.scannedContact.updateMany({
      where: { ownerId: userId },
      data: { deleted: true },
    }),
    prisma.deviceRefreshToken.updateMany({
      where: { userId },
      data: { revoked: true },
    }),
  ]);

  return ok(res, { scheduledDeletion: scheduledDeletion.toISOString() });
});

export default router;
