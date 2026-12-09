import { Router } from "express";
import { SignatureController } from "../controllers/signature.controller";
import { authenticateToken } from "../middlewares/auth.middleware";
import { validateBody } from "../middlewares/validate.middleware";
import {
  createSignatureSchema,
  updateSignatureSchema,
} from "../schemas/signature.schema";

export const signatureRouter = Router();

signatureRouter.use(authenticateToken);

signatureRouter.get("/", SignatureController.getSignatures);
signatureRouter.post("/", validateBody(createSignatureSchema), SignatureController.createSignature);
signatureRouter.get("/:signatureId", SignatureController.getSignatureById);
signatureRouter.patch("/:signatureId", validateBody(updateSignatureSchema), SignatureController.updateSignature);
signatureRouter.delete("/:signatureId", SignatureController.deleteSignature);
