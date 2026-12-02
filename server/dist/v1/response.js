"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.V1Error = void 0;
exports.ok = ok;
exports.fail = fail;
exports.requireV1Auth = requireV1Auth;
exports.v1ErrorHandler = v1ErrorHandler;
const zod_1 = require("zod");
const client_1 = require("@prisma/client");
const HttpError_1 = require("../utils/HttpError");
const jwt_1 = require("../lib/jwt");
class V1Error extends Error {
    constructor(status, code, message, retryAfterSeconds) {
        super(message);
        this.status = status;
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}
exports.V1Error = V1Error;
function ok(res, data, status = 200) {
    return res.status(status).json({ ok: true, data });
}
function fail(res, status, code, message, retryAfterSeconds) {
    if (retryAfterSeconds !== undefined) {
        res.setHeader("Retry-After", String(retryAfterSeconds));
    }
    return res.status(status).json({
        ok: false,
        error: { code, message },
    });
}
function requireV1Auth(req, _res, next) {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
        throw new V1Error(401, "TOKEN_INVALID", "Missing or invalid Authorization header");
    }
    const token = header.slice("Bearer ".length).trim();
    try {
        req.user = (0, jwt_1.verifyAccessToken)(token);
        next();
    }
    catch (err) {
        if (err?.name === "TokenExpiredError") {
            throw new V1Error(401, "TOKEN_EXPIRED", "Access token has expired");
        }
        throw new V1Error(401, "TOKEN_INVALID", "Invalid access token");
    }
}
function v1ErrorHandler(err, _req, res, _next) {
    if (err instanceof V1Error) {
        return fail(res, err.status, err.code, err.message, err.retryAfterSeconds);
    }
    if (err instanceof zod_1.ZodError) {
        const details = err.errors.map((e) => `${e.path.join(".")}: ${e.message}`).join("; ");
        return fail(res, 400, "VALIDATION_FAILED", details || "Validation failed");
    }
    if (err instanceof HttpError_1.HttpError) {
        const mappedCode = err.status === 401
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
    if (err?.type === "entity.too.large" || err?.code === "LIMIT_FILE_SIZE") {
        return fail(res, 413, "PAYLOAD_TOO_LARGE", "Payload exceeds allowed size limit");
    }
    if (err instanceof client_1.Prisma.PrismaClientKnownRequestError) {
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
