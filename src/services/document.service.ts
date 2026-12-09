import fs from "fs";
import path from "path";
import crypto from "crypto";
import { prisma } from "../lib/prisma";
import { env } from "../config/environment";
import { AppError } from "../errors/app-error";
import { PdfService } from "./pdf.service";
import { S3Service } from "./s3.service";

export interface SerializedDocument {
  id: string;
  userId: string;
  title: string;
  fileName: string;
  originalName: string;
  mimeType: string;
  fileSizeBytes: number;
  storageKey: string;
  fileExtension: string | null;
  checksumSha256: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

function formatBytes(bytes: number | bigint): string {
  const num = Number(bytes);
  if (num <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(num) / Math.log(1024));
  return `${(num / Math.pow(1024, i)).toFixed(2)} ${units[i]}`;
}

export class DocumentService {
  /**
   * Helper to format Prisma BigInt and Dates into JSON-safe types.
   * Strips internal absolute disk paths to preserve storage privacy.
   */
  public static formatDocument(doc: any): SerializedDocument {
    return {
      id: doc.id,
      userId: doc.userId,
      title: doc.title,
      fileName: doc.fileName,
      originalName: doc.originalName,
      mimeType: doc.mimeType,
      fileSizeBytes: Number(doc.fileSizeBytes),
      storageKey: doc.storageKey || doc.id,
      fileExtension: doc.fileExtension || null,
      checksumSha256: doc.checksumSha256 || null,
      description: doc.description || null,
      createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
      updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : doc.updatedAt,
    };
  }

  /**
   * Cleans up temporary uploaded files.
   */
  private static async cleanupTempFiles(files: (Express.Multer.File | undefined)[]): Promise<void> {
    for (const file of files) {
      if (file && file.path) {
        try {
          if (fs.existsSync(file.path)) {
            await fs.promises.unlink(file.path);
          }
        } catch (cleanupErr) {
          console.warn(`[DocumentService] Failed to clean up temp file ${file.path}:`, cleanupErr);
        }
      }
    }
  }

  /**
   * Uploads and stores a single document with atomic quota reservation and rollback protection.
   */
  public static async uploadDocument(
    userId: string,
    file: Express.Multer.File,
    customTitle?: string,
    description?: string
  ): Promise<SerializedDocument> {
    if (!file) {
      throw new AppError(400, "BadRequest", "No file provided for upload.");
    }

    let targetPath: string | null = null;

    try {
      // 1. Verify user exists and check quota
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          storageQuotaBytes: true,
          storageUsedBytes: true,
          isActive: true,
        },
      });

      if (!user || !user.isActive) {
        throw new AppError(401, "Unauthorized", "User not found or account is deactivated.");
      }

      const fileSizeBytes = BigInt(file.size);
      const remainingQuota = user.storageQuotaBytes - user.storageUsedBytes;

      if (user.storageUsedBytes + fileSizeBytes > user.storageQuotaBytes) {
        throw new AppError(
          400,
          "QuotaExceeded",
          `Storage quota exceeded. Free plan quota is 100 MiB (${formatBytes(user.storageQuotaBytes)}). Remaining: ${formatBytes(remainingQuota)}. Required: ${formatBytes(fileSizeBytes)}.`
        );
      }

      // 2. Read file buffer & compute SHA-256 integrity checksum
      const fileBuffer = await fs.promises.readFile(file.path);
      const checksumSha256 = crypto.createHash("sha256").update(fileBuffer).digest("hex");

      // 3. Prepare private storage keys and paths
      const storageKey = crypto.randomUUID();
      const rawExt = path.extname(file.originalname).toLowerCase();
      const cleanExt = rawExt.replace(/^\./, "");
      const storedFileName = `${storageKey}${rawExt}`;

      const resolvedTitle =
        customTitle && customTitle.trim().length > 0
          ? customTitle.trim()
          : path.basename(file.originalname, rawExt);

      let storagePath: string;
      let s3Key: string | null = null;

      if (S3Service.shouldUseS3()) {
        if (!S3Service.isConfigured()) {
          throw new AppError(
            503,
            "StoragePendingConfiguration",
            "Amazon S3 cloud storage integration remains pending. AWS S3 bucket and IAM credentials are not configured in environment variables. Cloud upload cannot proceed without AWS credentials."
          );
        }

        s3Key = S3Service.buildObjectKey(userId, storageKey, cleanExt);
        const s3Upload = await S3Service.uploadObject({
          key: s3Key,
          buffer: fileBuffer,
          contentType: file.mimetype || "application/octet-stream",
          originalFileName: file.originalname,
          metadata: {
            "checksum-sha256": checksumSha256,
          },
        });
        storagePath = s3Upload.location;
      } else {
        const userStorageDir = path.resolve(env.STORAGE_LOCAL_PATH, "documents", userId);
        if (!fs.existsSync(userStorageDir)) {
          await fs.promises.mkdir(userStorageDir, { recursive: true });
        }

        targetPath = path.join(userStorageDir, storedFileName);
        await fs.promises.writeFile(targetPath, fileBuffer);
        storagePath = targetPath;
      }

      // 4. Atomic database transaction: create document record and increment user quota
      try {
        const [newDoc] = await prisma.$transaction([
          prisma.document.create({
            data: {
              id: storageKey,
              userId,
              title: resolvedTitle,
              fileName: storedFileName,
              originalName: file.originalname,
              mimeType: file.mimetype || "application/octet-stream",
              fileSizeBytes,
              storagePath,
              storageKey,
              fileExtension: cleanExt || null,
              checksumSha256,
              description: description?.trim() || null,
            },
          }),
          prisma.user.update({
            where: { id: userId },
            data: {
              storageUsedBytes: {
                increment: fileSizeBytes,
              },
            },
          }),
        ]);

        return this.formatDocument(newDoc);
      } catch (dbErr) {
        // Rollback: delete storage object on database failure
        if (s3Key && S3Service.shouldUseS3()) {
          await S3Service.deleteObject(s3Key).catch(() => {});
        } else if (targetPath && fs.existsSync(targetPath)) {
          await fs.promises.unlink(targetPath).catch(() => {});
        }
        throw dbErr;
      }
    } finally {
      // Guaranteed temporary upload cleanup
      await this.cleanupTempFiles([file]);
    }
  }

  /**
   * Merges multiple uploaded PDF files, checking quota and persisting to private storage.
   */
  public static async mergeDocuments(
    userId: string,
    files: Express.Multer.File[],
    customTitle?: string
  ): Promise<{ document: SerializedDocument; totalPages: number }> {
    if (!files || files.length < 2) {
      await this.cleanupTempFiles(files || []);
      throw new AppError(400, "BadRequest", "At least 2 PDF files must be provided to merge.");
    }

    let targetPath: string | null = null;

    try {
      // 1. Read buffers from disk
      const pdfBuffers: { buffer: Buffer; originalName: string }[] = [];
      for (const file of files) {
        if (!fs.existsSync(file.path)) {
          throw new AppError(400, "BadRequest", `Uploaded file "${file.originalname}" could not be read.`);
        }
        const buf = await fs.promises.readFile(file.path);
        pdfBuffers.push({
          buffer: buf,
          originalName: file.originalname,
        });
      }

      // 2. Execute PDF merge via pdf-lib
      const { mergedBytes, totalPages } = await PdfService.mergePdfBuffers(pdfBuffers);
      const mergedSizeBytes = BigInt(mergedBytes.byteLength);

      // 3. Verify user and check cloud quota
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          storageQuotaBytes: true,
          storageUsedBytes: true,
          isActive: true,
        },
      });

      if (!user || !user.isActive) {
        throw new AppError(401, "Unauthorized", "User not found or account is deactivated.");
      }

      if (user.storageUsedBytes + mergedSizeBytes > user.storageQuotaBytes) {
        const remaining = user.storageQuotaBytes - user.storageUsedBytes;
        throw new AppError(
          400,
          "QuotaExceeded",
          `Storage quota exceeded. Free plan quota is 100 MiB (${formatBytes(user.storageQuotaBytes)}). Remaining: ${formatBytes(remaining)}. Merged output requires ${formatBytes(mergedSizeBytes)}.`
        );
      }

      // 4. Compute integrity hash and storage paths
      const checksumSha256 = crypto.createHash("sha256").update(Buffer.from(mergedBytes)).digest("hex");
      const storageKey = crypto.randomUUID();
      const fileName = `${storageKey}.pdf`;

      const resolvedTitle =
        customTitle && customTitle.trim().length > 0
          ? customTitle.trim()
          : `Merged Document - ${new Date().toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
            })}`;

      const originalName = resolvedTitle.toLowerCase().endsWith(".pdf")
        ? resolvedTitle
        : `${resolvedTitle}.pdf`;

      let storagePath: string;
      let s3Key: string | null = null;
      const mergedBuffer = Buffer.from(mergedBytes);

      if (S3Service.shouldUseS3()) {
        if (!S3Service.isConfigured()) {
          throw new AppError(
            503,
            "StoragePendingConfiguration",
            "Amazon S3 cloud storage integration remains pending. AWS S3 bucket and IAM credentials are not configured in environment variables."
          );
        }

        s3Key = S3Service.buildObjectKey(userId, storageKey, "pdf");
        const s3Upload = await S3Service.uploadObject({
          key: s3Key,
          buffer: mergedBuffer,
          contentType: "application/pdf",
          originalFileName: fileName,
          metadata: {
            "checksum-sha256": checksumSha256,
            "total-pages": totalPages.toString(),
          },
        });
        storagePath = s3Upload.location;
      } else {
        const userStorageDir = path.resolve(env.STORAGE_LOCAL_PATH, "documents", userId);
        if (!fs.existsSync(userStorageDir)) {
          await fs.promises.mkdir(userStorageDir, { recursive: true });
        }

        targetPath = path.join(userStorageDir, fileName);
        await fs.promises.writeFile(targetPath, mergedBuffer);
        storagePath = targetPath;
      }

      // 6. Atomic database transaction
      try {
        const [newDoc] = await prisma.$transaction([
          prisma.document.create({
            data: {
              id: storageKey,
              userId,
              title: resolvedTitle,
              fileName,
              originalName,
              mimeType: "application/pdf",
              fileSizeBytes: mergedSizeBytes,
              storagePath,
              storageKey,
              fileExtension: "pdf",
              checksumSha256,
              description: `Merged from ${files.length} files (${totalPages} total pages)`,
            },
          }),
          prisma.user.update({
            where: { id: userId },
            data: {
              storageUsedBytes: {
                increment: mergedSizeBytes,
              },
            },
          }),
        ]);

        return {
          document: this.formatDocument(newDoc),
          totalPages,
        };
      } catch (dbErr) {
        if (s3Key && S3Service.shouldUseS3()) {
          await S3Service.deleteObject(s3Key).catch(() => {});
        } else if (targetPath && fs.existsSync(targetPath)) {
          await fs.promises.unlink(targetPath).catch(() => {});
        }
        throw dbErr;
      }
    } finally {
      await this.cleanupTempFiles(files);
    }
  }

  /**
   * Lists all cloud documents belonging to a user.
   */
  public static async getUserDocuments(userId: string): Promise<SerializedDocument[]> {
    const docs = await prisma.document.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });

    return docs.map((doc) => this.formatDocument(doc));
  }

  /**
   * Retrieves single document metadata by ID, ensuring user ownership.
   */
  public static async getDocumentById(id: string, userId: string): Promise<SerializedDocument> {
    const doc = await prisma.document.findFirst({
      where: {
        id,
        userId,
      },
    });

    if (!doc) {
      throw new AppError(404, "NotFound", "Document not found or access denied");
    }

    return this.formatDocument(doc);
  }

  /**
   * Retrieves document metadata and storage path/stream descriptor for download, verifying ownership.
   */
  public static async getDocumentForDownload(
    id: string,
    userId: string
  ): Promise<{
    document: SerializedDocument;
    isS3: boolean;
    s3Key?: string;
    absoluteFilePath?: string;
  }> {
    const doc = await prisma.document.findFirst({
      where: {
        id,
        userId,
      },
    });

    if (!doc) {
      throw new AppError(404, "NotFound", "Document not found or access denied");
    }

    if (doc.storagePath.startsWith("s3://")) {
      const parts = doc.storagePath.replace(/^s3:\/\//, "").split("/");
      parts.shift(); // remove bucket
      const s3Key = parts.join("/");

      return {
        document: this.formatDocument(doc),
        isS3: true,
        s3Key,
      };
    }

    const absoluteFilePath = path.resolve(doc.storagePath);
    if (!fs.existsSync(absoluteFilePath)) {
      throw new AppError(404, "NotFound", "Document binary file does not exist on storage.");
    }

    return {
      document: this.formatDocument(doc),
      isS3: false,
      absoluteFilePath,
    };
  }

  /**
   * Generates a secure, temporary presigned download URL for S3 or an authenticated endpoint for local storage.
   */
  public static async generatePresignedDownloadUrl(
    id: string,
    userId: string
  ): Promise<{ downloadUrl: string; expiresInSeconds: number; document: SerializedDocument }> {
    const doc = await prisma.document.findFirst({
      where: { id, userId },
    });

    if (!doc) {
      throw new AppError(404, "NotFound", "Document not found or access denied");
    }

    if (!doc.storagePath.startsWith("s3://")) {
      return {
        downloadUrl: `/api/documents/${doc.id}/download`,
        expiresInSeconds: 3600,
        document: this.formatDocument(doc),
      };
    }

    const parts = doc.storagePath.replace(/^s3:\/\//, "").split("/");
    parts.shift();
    const s3Key = parts.join("/");

    const url = await S3Service.generatePresignedDownloadUrl(s3Key, doc.originalName);

    return {
      downloadUrl: url,
      expiresInSeconds: 900,
      document: this.formatDocument(doc),
    };
  }

  /**
   * Deletes a document record, adjusts user quota atomically, and unlinks file from S3 or local disk.
   */
  public static async deleteDocument(id: string, userId: string): Promise<void> {
    const doc = await prisma.document.findFirst({
      where: {
        id,
        userId,
      },
    });

    if (!doc) {
      throw new AppError(404, "NotFound", "Document not found or access denied");
    }

    // Atomic database transaction: delete record and decrement quota
    await prisma.$transaction([
      prisma.document.delete({
        where: { id: doc.id },
      }),
      prisma.user.update({
        where: { id: userId },
        data: {
          storageUsedBytes: {
            decrement: doc.fileSizeBytes,
          },
        },
      }),
    ]);

    // Delete file from S3 or disk
    try {
      if (doc.storagePath.startsWith("s3://")) {
        const parts = doc.storagePath.replace(/^s3:\/\//, "").split("/");
        parts.shift();
        const s3Key = parts.join("/");
        if (S3Service.isConfigured()) {
          await S3Service.deleteObject(s3Key);
        }
      } else if (fs.existsSync(doc.storagePath)) {
        await fs.promises.unlink(doc.storagePath);
      }
    } catch (storageErr) {
      console.warn(`[DocumentService] Failed to delete file at ${doc.storagePath}:`, storageErr);
    }
  }

  /**
   * Retrieves a document's binary buffer, verifying user ownership.
   */
  public static async getDocumentBuffer(
    documentId: string,
    userId: string
  ): Promise<{ buffer: Buffer; fileName: string; title: string; originalName: string }> {
    const doc = await prisma.document.findFirst({
      where: {
        id: documentId,
        userId,
      },
    });

    if (!doc) {
      throw new AppError(404, "NotFound", `Document ${documentId} not found or access denied.`);
    }

    let buffer: Buffer;
    if (doc.storagePath.startsWith("s3://")) {
      const parts = doc.storagePath.replace(/^s3:\/\//, "").split("/");
      parts.shift();
      const s3Key = parts.join("/");
      buffer = await S3Service.getObjectBuffer(s3Key);
    } else {
      const absPath = path.resolve(doc.storagePath);
      if (!fs.existsSync(absPath)) {
        throw new AppError(404, "NotFound", `Document file is missing from storage.`);
      }
      buffer = await fs.promises.readFile(absPath);
    }

    return {
      buffer,
      fileName: doc.fileName,
      title: doc.title,
      originalName: doc.originalName,
    };
  }

  /**
   * Saves a generated/processed buffer as a new Cloud Vault document.
   * Enforces user storage quota, computes SHA-256 checksum, and persists atomically.
   */
  public static async saveBufferAsDocument(
    userId: string,
    buffer: Uint8Array | Buffer,
    options: {
      title?: string;
      originalName?: string;
      mimeType?: string;
      description?: string;
    } = {}
  ): Promise<SerializedDocument> {
    const nodeBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    const fileSizeBytes = BigInt(nodeBuffer.byteLength);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        storageQuotaBytes: true,
        storageUsedBytes: true,
        isActive: true,
      },
    });

    if (!user || !user.isActive) {
      throw new AppError(401, "Unauthorized", "User not found or account is deactivated.");
    }

    if (user.storageUsedBytes + fileSizeBytes > user.storageQuotaBytes) {
      const remaining = user.storageQuotaBytes - user.storageUsedBytes;
      throw new AppError(
        400,
        "QuotaExceeded",
        `Storage quota exceeded. Free plan quota is 100 MiB (${formatBytes(user.storageQuotaBytes)}). Remaining: ${formatBytes(remaining)}. Output requires ${formatBytes(fileSizeBytes)}.`
      );
    }

    const checksumSha256 = crypto.createHash("sha256").update(nodeBuffer).digest("hex");
    const storageKey = crypto.randomUUID();
    const rawExt = options.originalName ? path.extname(options.originalName).toLowerCase() : ".pdf";
    const cleanExt = rawExt.replace(/^\./, "") || "pdf";
    const fileName = `${storageKey}.${cleanExt}`;

    const resolvedTitle =
      options.title && options.title.trim().length > 0
        ? options.title.trim()
        : options.originalName
        ? path.basename(options.originalName, rawExt)
        : `Generated Document - ${Date.now() % 10000}`;

    let storagePath: string;
    let s3Key: string | null = null;
    let targetPath: string | null = null;

    if (S3Service.shouldUseS3()) {
      if (!S3Service.isConfigured()) {
        throw new AppError(
          503,
          "StoragePendingConfiguration",
          "Amazon S3 cloud storage is not configured."
        );
      }
      s3Key = S3Service.buildObjectKey(userId, storageKey, cleanExt);
      const s3Upload = await S3Service.uploadObject({
        key: s3Key,
        buffer: nodeBuffer,
        contentType: options.mimeType || "application/pdf",
        originalFileName: options.originalName || `${resolvedTitle}.${cleanExt}`,
        metadata: {
          "checksum-sha256": checksumSha256,
        },
      });
      storagePath = s3Upload.location;
    } else {
      const userStorageDir = path.resolve(env.STORAGE_LOCAL_PATH, "documents", userId);
      if (!fs.existsSync(userStorageDir)) {
        await fs.promises.mkdir(userStorageDir, { recursive: true });
      }
      targetPath = path.join(userStorageDir, fileName);
      await fs.promises.writeFile(targetPath, nodeBuffer);
      storagePath = targetPath;
    }

    try {
      const [newDoc] = await prisma.$transaction([
        prisma.document.create({
          data: {
            id: storageKey,
            userId,
            title: resolvedTitle,
            fileName,
            originalName: options.originalName || `${resolvedTitle}.${cleanExt}`,
            mimeType: options.mimeType || "application/pdf",
            fileSizeBytes,
            storagePath,
            storageKey,
            fileExtension: cleanExt,
            checksumSha256,
            description: options.description || "Processed PDF Document",
          },
        }),
        prisma.user.update({
          where: { id: userId },
          data: {
            storageUsedBytes: {
              increment: fileSizeBytes,
            },
          },
        }),
      ]);

      return this.formatDocument(newDoc);
    } catch (dbErr) {
      if (s3Key && S3Service.shouldUseS3()) {
        await S3Service.deleteObject(s3Key).catch(() => {});
      } else if (targetPath && fs.existsSync(targetPath)) {
        await fs.promises.unlink(targetPath).catch(() => {});
      }
      throw dbErr;
    }
  }
}
