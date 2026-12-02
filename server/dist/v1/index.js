"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const auth_1 = __importDefault(require("./routes/auth"));
const sync_1 = __importDefault(require("./routes/sync"));
const photos_1 = __importDefault(require("./routes/photos"));
const ocrQuota_1 = __importDefault(require("./routes/ocrQuota"));
const response_1 = require("./response");
const router = (0, express_1.Router)();
router.use("/auth", auth_1.default);
router.use("/contacts", sync_1.default);
router.use("/photos", photos_1.default);
router.use("/ocr", ocrQuota_1.default);
router.use((_req, res) => {
    (0, response_1.fail)(res, 404, "NOT_FOUND", "API v1 endpoint not found");
});
router.use(response_1.v1ErrorHandler);
exports.default = router;
