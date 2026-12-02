import { Router } from "express";
import authRoutes from "./routes/auth";
import syncRoutes from "./routes/sync";
import photosRoutes from "./routes/photos";
import ocrQuotaRoutes from "./routes/ocrQuota";
import { v1ErrorHandler, fail } from "./response";

const router = Router();

router.use("/auth", authRoutes);
router.use("/contacts", syncRoutes);
router.use("/photos", photosRoutes);
router.use("/ocr", ocrQuotaRoutes);

router.use((_req, res) => {
  fail(res, 404, "NOT_FOUND", "API v1 endpoint not found");
});

router.use(v1ErrorHandler);

export default router;
