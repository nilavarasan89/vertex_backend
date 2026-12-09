import { Router } from "express";
import multer from "multer";
import os from "os";
import { SignatureRequestController } from "../controllers/signature-request.controller";
import { authenticateToken } from "../middlewares/auth.middleware";

export const signatureRequestRouter = Router();

const upload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

// Public recipient routes (authenticated via cryptographic token)
signatureRequestRouter.get("/sign/:token", SignatureRequestController.getSigningContext);
signatureRequestRouter.post("/sign/:token", SignatureRequestController.submitSignature);
signatureRequestRouter.post("/sign/:token/decline", SignatureRequestController.declineSignature);
signatureRequestRouter.get("/:id/download", SignatureRequestController.downloadDocument);

// Authenticated sender routes
signatureRequestRouter.use(authenticateToken);

signatureRequestRouter.post("/", upload.single("file"), SignatureRequestController.createRequest);
signatureRequestRouter.get("/", SignatureRequestController.listRequests);
signatureRequestRouter.get("/:id", SignatureRequestController.getRequestById);
signatureRequestRouter.post("/:id/cancel", SignatureRequestController.cancelRequest);
signatureRequestRouter.post("/:id/remind", SignatureRequestController.sendReminder);
