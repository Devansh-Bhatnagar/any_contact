"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = __importStar(require("express"));
const zod_1 = require("zod");
const response_1 = require("../response");
const storage_1 = require("../services/storage");
const router = (0, express_1.Router)();
/**
 * POST /api/v1/photos/upload-url
 * Returns { uploadUrl, photoUrl } for direct upload (<= 300 KB, JPEG or WebP only).
 */
router.post("/upload-url", response_1.requireV1Auth, (req, res) => {
    const { contentType, sizeBytes } = zod_1.z
        .object({
        contentType: zod_1.z.enum(["image/jpeg", "image/webp"]).default("image/jpeg"),
        sizeBytes: zod_1.z.number().int().positive().optional(),
    })
        .parse(req.body ?? {});
    const result = (0, storage_1.createPhotoUploadTicket)(req.user.userId, contentType, sizeBytes);
    return (0, response_1.ok)(res, result);
});
/**
 * PUT /api/v1/photos/upload/:filename?ticket=...
 * Accepts raw binary JPEG or WebP up to 300 KB.
 */
router.put("/upload/:filename", express_1.default.raw({ type: ["image/jpeg", "image/webp"], limit: storage_1.MAX_CONTACT_PHOTO_BYTES }), async (req, res) => {
    const filename = req.params.filename;
    const ticket = String(req.query.ticket ?? "");
    const contentType = String(req.headers["content-type"] ?? "image/jpeg").split(";")[0].trim();
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? "");
    const photoUrl = await (0, storage_1.saveUploadedPhotoBuffer)(filename, ticket, contentType, buf);
    return (0, response_1.ok)(res, { photoUrl });
});
exports.default = router;
