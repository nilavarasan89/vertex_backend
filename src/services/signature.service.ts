import { prisma } from "../lib/prisma";
import { AppError } from "../errors/app-error";
import { CreateSignatureInput, UpdateSignatureInput } from "../schemas/signature.schema";

export class SignatureService {
  /**
   * Retrieves all saved signatures for the authenticated user.
   */
  public static async getSignatures(userId: string) {
    return prisma.signature.findMany({
      where: { userId },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    });
  }

  /**
   * Creates a new saved signature.
   */
  public static async createSignature(userId: string, input: CreateSignatureInput) {
    return prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.signature.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }

      const signature = await tx.signature.create({
        data: {
          userId,
          title: input.title,
          signatureType: input.signatureType,
          imageData: input.imageData,
          isDefault: input.isDefault,
        },
      });

      return signature;
    });
  }

  /**
   * Retrieves a single signature by ID.
   */
  public static async getSignatureById(userId: string, signatureId: string) {
    const signature = await prisma.signature.findFirst({
      where: { id: signatureId, userId },
    });

    if (!signature) {
      throw new AppError(404, "NotFound", "Signature not found");
    }

    return signature;
  }

  /**
   * Updates signature title or default status.
   */
  public static async updateSignature(
    userId: string,
    signatureId: string,
    input: UpdateSignatureInput
  ) {
    const existing = await prisma.signature.findFirst({
      where: { id: signatureId, userId },
    });

    if (!existing) {
      throw new AppError(404, "NotFound", "Signature not found");
    }

    return prisma.$transaction(async (tx) => {
      if (input.isDefault) {
        await tx.signature.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }

      const updated = await tx.signature.update({
        where: { id: signatureId },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        },
      });

      return updated;
    });
  }

  /**
   * Deletes a saved signature.
   */
  public static async deleteSignature(userId: string, signatureId: string) {
    const existing = await prisma.signature.findFirst({
      where: { id: signatureId, userId },
    });

    if (!existing) {
      throw new AppError(404, "NotFound", "Signature not found");
    }

    await prisma.signature.delete({
      where: { id: signatureId },
    });

    return { message: "Signature deleted successfully" };
  }
}
