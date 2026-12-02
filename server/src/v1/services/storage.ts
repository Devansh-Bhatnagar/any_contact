import fs from "fs";
import path from "path";
import crypto from "crypto";
import { env } from "../../config/env";
import { V1Error } from "../response";

export const MAX_CONTACT_PHOTO_BYTES = 300 * 1024; // 300 KB max
export const ALLOWED_PHOTO_MIME_TYPES = new Set(["image/jpeg", "image/webp"]);

const CONTACT_PHOTOS_DIR = path.join(env.uploadDir, "contact-photos");
if (!fs.existsSync(CONTACT_PHOTOS_DIR)) {
  fs.mkdirSync(CONTACT_PHOTOS_DIR, { recursive: true });
}

interface UploadTicket {
  ownerId: string;
  filename: string;
  contentType: string;
  expiresAt: number;
}

const pendingUploadTickets = new Map<string, UploadTicket>();

export function createPhotoUploadTicket(
  ownerId: string,
  contentType: string,
  sizeBytes?: number
) {
  if (!ALLOWED_PHOTO_MIME_TYPES.has(contentType)) {
    throw new V1Error(
      400,
      "VALIDATION_FAILED",
      "Only JPEG (image/jpeg) and WebP (image/webp) photos are allowed"
    );
  }
  if (typeof sizeBytes === "number" && sizeBytes > MAX_CONTACT_PHOTO_BYTES) {
    throw new V1Error(
      413,
      "PAYLOAD_TOO_LARGE",
      "Contact photo must be 300 KB or smaller"
    );
  }

  const ext = contentType === "image/webp" ? ".webp" : ".jpg";
  const filename = `${ownerId.slice(0, 8)}-${crypto.randomUUID()}${ext}`;
  const ticket = crypto.randomBytes(16).toString("hex");
  pendingUploadTickets.set(ticket, {
    ownerId,
    filename,
    contentType,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });

  const uploadUrl = `${env.baseUrl}/api/v1/photos/upload/${filename}?ticket=${ticket}`;
  const photoUrl = `${env.baseUrl}/uploads/contact-photos/${filename}`;
  return { uploadUrl, photoUrl, filename, maxBytes: MAX_CONTACT_PHOTO_BYTES };
}

export async function saveUploadedPhotoBuffer(
  filename: string,
  ticket: string,
  contentType: string,
  buffer: Buffer
): Promise<string> {
  const safeName = path.basename(filename);
  const entry = pendingUploadTickets.get(ticket);
  if (!entry || entry.filename !== safeName || entry.expiresAt < Date.now()) {
    throw new V1Error(403, "FORBIDDEN", "Invalid or expired upload ticket");
  }
  if (!ALLOWED_PHOTO_MIME_TYPES.has(contentType)) {
    throw new V1Error(400, "VALIDATION_FAILED", "Only JPEG or WebP allowed");
  }
  if (buffer.length > MAX_CONTACT_PHOTO_BYTES) {
    throw new V1Error(413, "PAYLOAD_TOO_LARGE", "Photo exceeds 300 KB limit");
  }

  pendingUploadTickets.delete(ticket);
  const destPath = path.join(CONTACT_PHOTOS_DIR, safeName);
  await fs.promises.writeFile(destPath, buffer);
  return `${env.baseUrl}/uploads/contact-photos/${safeName}`;
}
