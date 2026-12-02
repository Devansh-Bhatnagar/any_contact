import { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { Prisma } from "@prisma/client";
import { HttpError } from "../utils/HttpError";
import { verifyAccessToken } from "../lib/jwt";

export type V1ErrorCode =
  | "VALIDATION_FAILED"
  | "TOKEN_EXPIRED"
  | "TOKEN_INVALID"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VERSION_CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "RATE_LIMITED"
  | "OCR_QUOTA_EXHAUSTED"
  | "SERVER_ERROR";

export class V1Error extends Error {
  status: number;
  code: V1ErrorCode;
  retryAfterSeconds?: number;

  constructor(
    status: number,
    code: V1ErrorCode,
    message: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function ok<T>(res: Response, data: T, status = 200) {
  return res.status(status).json({ ok: true, data });
}

export function fail(
  res: Response,
  status: number,
  code: V1ErrorCode,
  message: string,
  retryAfterSeconds?: number
) {
  if (retryAfterSeconds !== undefined) {
    res.setHeader("Retry-After", String(retryAfterSeconds));
  }
  return res.status(status).json({
    ok: false,
    error: { code, message },
  });
}

export function requireV1Auth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    throw new V1Error(401, "TOKEN_INVALID", "Missing or invalid Authorization header");
  }

  const token = header.slice("Bearer ".length).trim();
  try {
    req.user = verifyAccessToken(token);
    next();
  } catch (err: any) {
    if (err?.name === "TokenExpiredError") {
      throw new V1Error(401, "TOKEN_EXPIRED", "Access token has expired");
    }
    throw new V1Error(401, "TOKEN_INVALID", "Invalid access token");
  }
}

export function v1ErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  if (err instanceof V1Error) {
    return fail(res, err.status, err.code, err.message, err.retryAfterSeconds);
  }

  if (err instanceof ZodError) {
    const details = err.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ");
    return fail(res, 400, "VALIDATION_FAILED", details || "Validation failed");
  }

  if (err instanceof HttpError) {
    const mappedCode: V1ErrorCode =
      err.status === 401
        ? "TOKEN_INVALID"
        : err.status === 403
        ? "FORBIDDEN"
        : err.status === 404
        ? "NOT_FOUND"
        : err.status === 409
        ? "VERSION_CONFLICT"
        : err.status === 413
        ? "PAYLOAD_TOO_LARGE"
        : err.status === 429
        ? "RATE_LIMITED"
        : "VALIDATION_FAILED";
    return fail(res, err.status, mappedCode, err.message);
  }

  if ((err as any)?.type === "entity.too.large" || (err as any)?.code === "LIMIT_FILE_SIZE") {
    return fail(res, 413, "PAYLOAD_TOO_LARGE", "Payload exceeds allowed size limit");
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2025") {
      return fail(res, 404, "NOT_FOUND", "Requested resource not found");
    }
    if (err.code === "P2002") {
      return fail(res, 409, "VERSION_CONFLICT", "Resource conflict");
    }
  }

  console.error("[API v1] Unhandled error:", err);
  return fail(res, 500, "SERVER_ERROR", "Internal server error");
}
