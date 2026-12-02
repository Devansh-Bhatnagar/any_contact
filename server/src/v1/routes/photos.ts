import express, { Router, Request, Response } from "express";
import { z } from "zod";
import { ok, requireV1Auth } from "../response";
import {
  createPhotoUploadTicket,
  MAX_CONTACT_PHOTO_BYTES,
  saveUploadedPhotoBuffer,
} from "../services/storage";

const router = Router();

/**
 * POST /api/v1/photos/upload-url
 * Returns { uploadUrl, photoUrl } for direct upload (<= 300 KB, JPEG or WebP only).
 */
router.post("/upload-url", requireV1Auth, (req: Request, res: Response) => {
  const { contentType, sizeBytes } = z
    .object({
      contentType: z.enum(["image/jpeg", "image/webp"]).default("image/jpeg"),
      sizeBytes: z.number().int().positive().optional(),
    })
    .parse(req.body ?? {});

  const result = createPhotoUploadTicket(req.user!.userId, contentType, sizeBytes);
  return ok(res, result);
});

/**
 * PUT /api/v1/photos/upload/:filename?ticket=...
 * Accepts raw binary JPEG or WebP up to 300 KB.
 */
router.put(
  "/upload/:filename",
  express.raw({ type: ["image/jpeg", "image/webp"], limit: MAX_CONTACT_PHOTO_BYTES }),
  async (req: Request, res: Response) => {
    const filename = req.params.filename;
    const ticket = String(req.query.ticket ?? "");
    const contentType = String(req.headers["content-type"] ?? "image/jpeg").split(";")[0].trim();
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? "");
    const photoUrl = await saveUploadedPhotoBuffer(filename, ticket, contentType, buf);
    return ok(res, { photoUrl });
  }
);

export default router;
