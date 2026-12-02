"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ALLOWED_PHOTO_MIME_TYPES = exports.MAX_CONTACT_PHOTO_BYTES = void 0;
exports.createPhotoUploadTicket = createPhotoUploadTicket;
exports.saveUploadedPhotoBuffer = saveUploadedPhotoBuffer;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const crypto_1 = __importDefault(require("crypto"));
const env_1 = require("../../config/env");
const response_1 = require("../response");
exports.MAX_CONTACT_PHOTO_BYTES = 300 * 1024; // 300 KB max
exports.ALLOWED_PHOTO_MIME_TYPES = new Set(["image/jpeg", "image/webp"]);
const CONTACT_PHOTOS_DIR = path_1.default.join(env_1.env.uploadDir, "contact-photos");
if (!fs_1.default.existsSync(CONTACT_PHOTOS_DIR)) {
    fs_1.default.mkdirSync(CONTACT_PHOTOS_DIR, { recursive: true });
}
const pendingUploadTickets = new Map();
function createPhotoUploadTicket(ownerId, contentType, sizeBytes) {
    if (!exports.ALLOWED_PHOTO_MIME_TYPES.has(contentType)) {
        throw new response_1.V1Error(400, "VALIDATION_FAILED", "Only JPEG (image/jpeg) and WebP (image/webp) photos are allowed");
    }
    if (typeof sizeBytes === "number" && sizeBytes > exports.MAX_CONTACT_PHOTO_BYTES) {
        throw new response_1.V1Error(413, "PAYLOAD_TOO_LARGE", "Contact photo must be 300 KB or smaller");
    }
    const ext = contentType === "image/webp" ? ".webp" : ".jpg";
    const filename = `${ownerId.slice(0, 8)}-${crypto_1.default.randomUUID()}${ext}`;
    const ticket = crypto_1.default.randomBytes(16).toString("hex");
    pendingUploadTickets.set(ticket, {
        ownerId,
        filename,
        contentType,
        expiresAt: Date.now() + 10 * 60 * 1000,
    });
    const uploadUrl = `${env_1.env.baseUrl}/api/v1/photos/upload/${filename}?ticket=${ticket}`;
    const photoUrl = `${env_1.env.baseUrl}/uploads/contact-photos/${filename}`;
    return { uploadUrl, photoUrl, filename, maxBytes: exports.MAX_CONTACT_PHOTO_BYTES };
}
async function saveUploadedPhotoBuffer(filename, ticket, contentType, buffer) {
    const safeName = path_1.default.basename(filename);
    const entry = pendingUploadTickets.get(ticket);
    if (!entry || entry.filename !== safeName || entry.expiresAt < Date.now()) {
        throw new response_1.V1Error(403, "FORBIDDEN", "Invalid or expired upload ticket");
    }
    if (!exports.ALLOWED_PHOTO_MIME_TYPES.has(contentType)) {
        throw new response_1.V1Error(400, "VALIDATION_FAILED", "Only JPEG or WebP allowed");
    }
    if (buffer.length > exports.MAX_CONTACT_PHOTO_BYTES) {
        throw new response_1.V1Error(413, "PAYLOAD_TOO_LARGE", "Photo exceeds 300 KB limit");
    }
    pendingUploadTickets.delete(ticket);
    const destPath = path_1.default.join(CONTACT_PHOTOS_DIR, safeName);
    await fs_1.default.promises.writeFile(destPath, buffer);
    return `${env_1.env.baseUrl}/uploads/contact-photos/${safeName}`;
}
