"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const zod_1 = require("zod");
const prisma_1 = require("../../lib/prisma");
const response_1 = require("../response");
const router = (0, express_1.Router)();
const phoneEntrySchema = zod_1.z.object({
    number: zod_1.z.string().trim().min(6).max(20),
    label: zod_1.z.enum(["mobile", "work", "home", "other"]).default("mobile"),
    primary: zod_1.z.boolean().default(false),
});
const emailEntrySchema = zod_1.z.object({
    address: zod_1.z.string().trim().email().max(120),
    label: zod_1.z.string().trim().max(30).default("work"),
});
const linkEntrySchema = zod_1.z.object({
    type: zod_1.z.enum(["website", "instagram", "facebook", "linkedin", "youtube", "other"]).default("website"),
    url: zod_1.z.string().trim().min(3).max(300),
});
const contactChangeSchema = zod_1.z
    .object({
    id: zod_1.z.string().uuid(),
    name: zod_1.z.string().trim().max(100).optional().nullable(),
    nameSource: zod_1.z.enum(["typed", "voice", "photo", "ocr", "import"]).default("typed"),
    type: zod_1.z.enum(["personal", "business"]).default("business"),
    phones: zod_1.z.array(phoneEntrySchema).min(1).max(5),
    emails: zod_1.z.array(emailEntrySchema).max(5).optional().default([]),
    company: zod_1.z.string().trim().max(120).optional().nullable(),
    designation: zod_1.z.string().trim().max(120).optional().nullable(),
    address: zod_1.z
        .object({
        text: zod_1.z.string().trim().max(300).optional(),
        lat: zod_1.z.number().optional(),
        lng: zod_1.z.number().optional(),
    })
        .optional()
        .nullable(),
    links: zod_1.z.array(linkEntrySchema).max(10).optional().default([]),
    tags: zod_1.z.array(zod_1.z.string().trim().toLowerCase().max(40)).max(20).optional().default([]),
    photoUrl: zod_1.z.string().trim().max(500).optional().nullable(),
    source: zod_1.z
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
    ocrEngine: zod_1.z.enum(["mlkit", "tesseract", "cloud", "none"]).optional().nullable(),
    notes: zod_1.z.string().trim().max(500).optional().nullable(),
    version: zod_1.z.number().int().min(0).default(1),
    updatedAt: zod_1.z.string().datetime().optional(),
    deleted: zod_1.z.boolean().default(false),
})
    .refine((c) => Boolean(c.deleted || (c.name && c.name.trim().length > 0) || c.photoUrl), { message: "Contact requires a name or a photoUrl" });
const syncRequestSchema = zod_1.z.object({
    deviceId: zod_1.z.string().trim().min(2).max(120),
    changes: zod_1.z.array(contactChangeSchema).max(200),
});
/**
 * POST /api/v1/contacts/sync
 * All-or-nothing batch transaction up to 200 items.
 * Conflict resolution: newest updatedAt wins; returns serverContact in conflicts if server is newer.
 */
router.post("/sync", response_1.requireV1Auth, async (req, res) => {
    const ownerId = req.user.userId;
    const { changes } = syncRequestSchema.parse(req.body);
    if (changes.length === 0) {
        return (0, response_1.ok)(res, { accepted: [], conflicts: [], serverTime: new Date().toISOString() });
    }
    const accepted = [];
    const conflicts = [];
    await prisma_1.prisma.$transaction(async (tx) => {
        for (const item of changes) {
            const existing = await tx.scannedContact.findUnique({
                where: { id: item.id },
            });
            if (existing && existing.ownerId !== ownerId) {
                throw new response_1.V1Error(403, "FORBIDDEN", `Contact ${item.id} belongs to another owner`);
            }
            const clientUpdatedAt = item.updatedAt ? new Date(item.updatedAt) : new Date();
            if (existing) {
                // Version conflict check: if server version >= client version AND server updatedAt > client updatedAt
                const serverIsNewer = existing.version > item.version &&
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
            }
            else {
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
    return (0, response_1.ok)(res, {
        accepted,
        conflicts,
        serverTime: new Date().toISOString(),
    });
});
/**
 * GET /api/v1/contacts/changes?since=<ISO>&cursor=<opaque>&limit=200
 */
router.get("/changes", response_1.requireV1Auth, async (req, res) => {
    const ownerId = req.user.userId;
    const query = zod_1.z
        .object({
        since: zod_1.z.string().datetime().optional(),
        cursor: zod_1.z.string().optional(),
        limit: zod_1.z.coerce.number().int().min(1).max(200).default(200),
    })
        .parse(req.query);
    const sinceDate = query.since ? new Date(query.since) : new Date(0);
    const serverTime = new Date().toISOString();
    const rows = await prisma_1.prisma.scannedContact.findMany({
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
    return (0, response_1.ok)(res, {
        items,
        nextCursor,
        serverTime,
    });
});
exports.default = router;
