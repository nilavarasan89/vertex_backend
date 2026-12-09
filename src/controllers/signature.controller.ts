import { Request, Response, NextFunction } from "express";
import { SignatureService } from "../services/signature.service";

export class SignatureController {
  public static async getSignatures(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const signatures = await SignatureService.getSignatures(userId);
      res.status(200).json({ success: true, data: signatures });
    } catch (err) {
      next(err);
    }
  }

  public static async createSignature(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const signature = await SignatureService.createSignature(userId, req.body);
      res.status(201).json({ success: true, message: "Signature saved successfully", data: signature });
    } catch (err) {
      next(err);
    }
  }

  public static async getSignatureById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const signatureId = Array.isArray(req.params.signatureId) ? req.params.signatureId[0] : req.params.signatureId;
      const signature = await SignatureService.getSignatureById(userId, signatureId);
      res.status(200).json({ success: true, data: signature });
    } catch (err) {
      next(err);
    }
  }

  public static async updateSignature(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const signatureId = Array.isArray(req.params.signatureId) ? req.params.signatureId[0] : req.params.signatureId;
      const updated = await SignatureService.updateSignature(userId, signatureId, req.body);
      res.status(200).json({ success: true, message: "Signature updated successfully", data: updated });
    } catch (err) {
      next(err);
    }
  }

  public static async deleteSignature(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = req.user!.id;
      const signatureId = Array.isArray(req.params.signatureId) ? req.params.signatureId[0] : req.params.signatureId;
      const result = await SignatureService.deleteSignature(userId, signatureId);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }
}
