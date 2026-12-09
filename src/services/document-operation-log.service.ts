import { prisma } from "../lib/prisma";

export type DocumentOperationType =
  | "PDF_MERGE"
  | "PDF_SPLIT"
  | "PDF_COMPRESS"
  | "HWP_TO_PDF"
  | "WORD_TO_PDF"
  | "PDF_TO_WORD"
  | "PDF_TRANSLATE"
  | "PDF_SCAN"
  | "PDF_EDIT"
  | "PDF_OCR"
  | "SIGNATURE_REQUEST"
  | "OTHER";

export class DocumentOperationLogService {
  /**
   * Records an anonymized document operation telemetry event (no filenames or content).
   */
  public static async record(input: {
    userId?: string | null;
    operationType: DocumentOperationType;
    status: "SUCCESS" | "FAILED";
    durationMs?: number | null;
    errorCode?: string | null;
  }): Promise<void> {
    try {
      await prisma.documentOperationLog.create({
        data: {
          userId: input.userId || null,
          operationType: input.operationType,
          status: input.status,
          durationMs: input.durationMs ?? null,
          errorCode: input.errorCode ? input.errorCode.slice(0, 120) : null,
        },
      });
    } catch (err: any) {
      console.error("[DocumentOperationLogService] Failed to log operation:", err?.message || err);
    }
  }
}
