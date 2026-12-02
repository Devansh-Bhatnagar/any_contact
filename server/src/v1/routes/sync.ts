import { Router, Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma";
import { ok, requireV1Auth, V1Error } from "../response";

const router = Router();

const phoneEntrySchema = z.object({
  number: z.string().trim().min(6).max(20),
  label: z.enum(["mobile", "work", "home", "other"]).default("mobile"),
  primary: z.boolean().default(false),
});

const emailEntrySchema = z.object({
  address: z.string().trim().email().max(120),
  label: z.string().trim().max(30).default("work"),
});

const linkEntrySchema = z.object({
  type: z.enum(["website", "instagram", "facebook", "linkedin", "youtube", "other"]).default("website"),
  url: z.string().trim().min(3).max(300),
});

const contactChangeSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().max(100).optional().nullable(),
    nameSource: z.enum(["typed", "voice", "photo", "ocr", "import"]).default("typed"),
    type: z.enum(["personal", "business"]).default("business"),
    phones: z.array(phoneEntrySchema).min(1).max(5),
    emails: z.array(emailEntrySchema).max(5).optional().default([]),
    company: z.string().trim().max(120).optional().nullable(),
    designation: z.string().trim().max(120).optional().nullable(),
    address: z
      .object({
        text: z.string().trim().max(300).optional(),
        lat: z.number().optional(),
        lng: z.number().optional(),
      })
      .optional()
      .nullable(),
    links: z.array(linkEntrySchema).max(10).optional().default([]),
    tags: z.array(z.string().trim().toLowerCase().max(40)).max(20).optional().default([]),
    photoUrl: z.string().trim().max(500).optional().nullable(),
    source: z
      .enum([
        "camera",
        "voice",
        "gallery",
        "share",
        "file",
        "qr",
        "link",
        "nfc",
        "location",
        "social",
        "manual",
        "phonebook",
      ])
      .default("manual"),
    ocrEngine: z.enum(["mlkit", "tesseract", "cloud", "none"]).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
    version: z.number().int().min(0).default(1),
    updatedAt: z.string().datetime().optional(),
    deleted: z.boolean().default(false),
  })
  .refine(
    (c) => Boolean(c.deleted || (c.name && c.name.trim().length > 0) || c.photoUrl),
    { message: "Contact requires a name or a photoUrl" }
  );

const syncRequestSchema = z.object({
  deviceId: z.string().trim().min(2).max(120),
  changes: z.array(contactChangeSchema).max(200),
});

/**
 * POST /api/v1/contacts/sync
 * All-or-nothing batch transaction up to 200 items.
 * Conflict resolution: newest updatedAt wins; returns serverContact in conflicts if server is newer.
 */
router.post("/sync", requireV1Auth, async (req: Request, res: Response) => {
  const ownerId = req.user!.userId;
  const { changes } = syncRequestSchema.parse(req.body);

  if (changes.length === 0) {
    return ok(res, { accepted: [], conflicts: [], serverTime: new Date().toISOString() });
  }

  const accepted: string[] = [];
  const conflicts: Array<{ id: string; serverContact: unknown }> = [];

  await prisma.$transaction(async (tx) => {
    for (const item of changes) {
      const existing = await tx.scannedContact.findUnique({
        where: { id: item.id },
      });

      if (existing && existing.ownerId !== ownerId) {
        throw new V1Error(403, "FORBIDDEN", `Contact ${item.id} belongs to another owner`);
      }

      const clientUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : new Date();

      if (existing) {
        // Version conflict check: if server version >= client version AND server updatedAt > client updatedAt
        const serverIsNewer =
          existing.version > item.version &&
          existing.updatedAt.getTime() > clientUpdatedAt.getTime();

        if (serverIsNewer) {
          conflicts.push({ id: item.id, serverContact: existing });
          continue;
        }

        await tx.scannedContact.update({
          where: { id: item.id },
          data: {
            name: item.name ?? null,
            nameSource: item.nameSource,
            type: item.type,
            phones: item.phones,
            emails: item.emails,
            company: item.company ?? null,
            designation: item.designation ?? null,
            address: item.address ?? undefined,
            links: item.links,
            tags: item.tags,
            photoUrl: item.photoUrl ?? null,
            source: item.source,
            ocrEngine: item.ocrEngine ?? null,
            notes: item.notes ?? null,
            deleted: item.deleted,
            version: existing.version + 1,
          },
        });
        accepted.push(item.id);
      } else {
        await tx.scannedContact.create({
          data: {
            id: item.id,
            ownerId,
            name: item.name ?? null,
            nameSource: item.nameSource,
            type: item.type,
            phones: item.phones,
            emails: item.emails,
            company: item.company ?? null,
            designation: item.designation ?? null,
            address: item.address ?? undefined,
            links: item.links,
            tags: item.tags,
            photoUrl: item.photoUrl ?? null,
            source: item.source,
            ocrEngine: item.ocrEngine ?? null,
            notes: item.notes ?? null,
            deleted: item.deleted,
            version: Math.max(1, item.version),
          },
        });
        accepted.push(item.id);
      }
    }
  });

  return ok(res, {
    accepted,
    conflicts,
    serverTime: new Date().toISOString(),
  });
});

/**
 * GET /api/v1/contacts/changes?since=<ISO>&cursor=<opaque>&limit=200
 */
router.get("/changes", requireV1Auth, async (req: Request, res: Response) => {
  const ownerId = req.user!.userId;
  const query = z
    .object({
      since: z.string().datetime().optional(),
      cursor: z.string().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(200),
    })
    .parse(req.query);

  const sinceDate = query.since ? new Date(query.since) : new Date(0);
  const serverTime = new Date().toISOString();

  const rows = await prisma.scannedContact.findMany({
    where: {
      ownerId,
      updatedAt: { gt: sinceDate },
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = rows.length > query.limit;
  const items = hasMore ? rows.slice(0, query.limit) : rows;
  const nextCursor = hasMore ? items[items.length - 1].id : null;

  return ok(res, {
    items,
    nextCursor,
    serverTime,
  });
});

export default router;
