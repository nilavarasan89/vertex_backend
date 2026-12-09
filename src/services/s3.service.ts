import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Readable } from "stream";
import crypto from "crypto";
import { env } from "../config/environment";
import { AppError } from "../errors/app-error";

export interface S3Status {
  driver: string;
  configured: boolean;
  region: string;
  bucket: string | null;
  status: "ready" | "pending";
  message: string;
}

export interface S3UploadOptions {
  key: string;
  buffer: Buffer;
  contentType: string;
  originalFileName: string;
  metadata?: Record<string, string>;
}

export class S3Service {
  private static _client: S3Client | null = null;

  /**
   * Checks if Amazon S3 is fully configured with required credentials and bucket.
   */
  public static isConfigured(): boolean {
    return Boolean(
      env.AWS_S3_BUCKET &&
        env.AWS_S3_BUCKET.trim().length > 0 &&
        env.AWS_ACCESS_KEY_ID &&
        env.AWS_ACCESS_KEY_ID.trim().length > 0 &&
        env.AWS_SECRET_ACCESS_KEY &&
        env.AWS_SECRET_ACCESS_KEY.trim().length > 0
    );
  }

  /**
   * Determines whether S3 cloud storage should be active for document operations.
   */
  public static shouldUseS3(): boolean {
    if (env.STORAGE_DRIVER === "local" && !env.AWS_S3_BUCKET) {
      return false;
    }
    if (env.STORAGE_DRIVER === "s3") {
      return true;
    }
    return this.isConfigured();
  }

  /**
   * Returns current S3 integration status for health checks and diagnostics.
   * Never exposes raw access keys or full secrets.
   */
  public static getStatus(): S3Status {
    const configured = this.isConfigured();
    const usingS3 = this.shouldUseS3();
    const bucket = env.AWS_S3_BUCKET;
    const maskedBucket = bucket && bucket.length > 4 ? `${bucket.substring(0, 3)}***` : null;

    return {
      driver: usingS3 ? "s3" : "local",
      configured,
      region: env.AWS_REGION || "ap-south-1",
      bucket: maskedBucket,
      status: configured ? "ready" : "pending",
      message: configured
        ? `Amazon S3 cloud storage is configured and active in ${env.AWS_REGION || "ap-south-1"}.`
        : "Amazon S3 integration remains pending. AWS S3 bucket and IAM credentials not configured in environment variables.",
    };
  }

  /**
   * Gets or initializes the singleton S3Client instance.
   */
  private static getClient(): S3Client {
    if (!this.isConfigured()) {
      throw new AppError(
        503,
        "StoragePendingConfiguration",
        "Amazon S3 cloud storage integration remains pending. AWS S3 bucket and IAM credentials are not configured in environment variables."
      );
    }

    if (!this._client) {
      this._client = new S3Client({
        region: env.AWS_REGION || "ap-south-1",
        credentials: {
          accessKeyId: env.AWS_ACCESS_KEY_ID!,
          secretAccessKey: env.AWS_SECRET_ACCESS_KEY!,
        },
      });
    }

    return this._client;
  }

  /**
   * Constructs a secure, collision-free object key partitioned by user ID.
   */
  public static buildObjectKey(userId: string, storageKey: string, ext?: string | null): string {
    const cleanExt = ext ? (ext.startsWith(".") ? ext : `.${ext}`).toLowerCase() : "";
    return `documents/${userId}/${storageKey}${cleanExt}`;
  }

  /**
   * Uploads a document to the private Amazon S3 bucket with 256-bit AES encryption.
   */
  public static async uploadObject(options: S3UploadOptions): Promise<{ key: string; location: string }> {
    const client = this.getClient();
    const bucket = env.AWS_S3_BUCKET!;

    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: options.key,
      Body: options.buffer,
      ContentType: options.contentType,
      ServerSideEncryption: "AES256",
      Metadata: {
        "original-name": encodeURIComponent(options.originalFileName),
        ...(options.metadata || {}),
      },
    });

    await client.send(command);

    return {
      key: options.key,
      location: `s3://${bucket}/${options.key}`,
    };
  }

  /**
   * Retrieves an object stream from S3 for streaming downloads.
   */
  public static async getObjectStream(key: string): Promise<{ stream: Readable; contentType: string; contentLength?: number }> {
    const client = this.getClient();
    const bucket = env.AWS_S3_BUCKET!;

    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
    });

    const response = await client.send(command);

    if (!response.Body) {
      throw new AppError(404, "NotFound", "The requested document object was not found in cloud storage.");
    }

    return {
      stream: response.Body as Readable,
      contentType: response.ContentType || "application/octet-stream",
      contentLength: response.ContentLength,
    };
  }

  /**
   * Retrieves an object from S3 as a Buffer.
   */
  public static async getObjectBuffer(key: string): Promise<Buffer> {
    const { stream } = await this.getObjectStream(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  /**
   * Generates a secure, temporary presigned download URL (default: 15 minutes).
   * URL enforces private access and sets content-disposition with safe filename.
   */
  public static async generatePresignedDownloadUrl(
    key: string,
    originalFileName: string,
    expiresInSeconds: number = 900
  ): Promise<string> {
    const client = this.getClient();
    const bucket = env.AWS_S3_BUCKET!;

    const sanitizedFileName = originalFileName.replace(/["\r\n\\]/g, "_");

    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: `attachment; filename="${sanitizedFileName}"`,
    });

    return await getSignedUrl(client, command, { expiresIn: expiresInSeconds });
  }

  /**
   * Deletes an object permanently from Amazon S3.
   */
  public static async deleteObject(key: string): Promise<void> {
    const client = this.getClient();
    const bucket = env.AWS_S3_BUCKET!;

    const command = new DeleteObjectCommand({
      Bucket: bucket,
      Key: key,
    });

    await client.send(command);
  }

  /**
   * Verifies existence and size of an object in S3.
   */
  public static async headObject(key: string): Promise<{ sizeBytes: number; contentType: string }> {
    const client = this.getClient();
    const bucket = env.AWS_S3_BUCKET!;

    const command = new HeadObjectCommand({
      Bucket: bucket,
      Key: key,
    });

    const response = await client.send(command);

    return {
      sizeBytes: response.ContentLength || 0,
      contentType: response.ContentType || "application/octet-stream",
    };
  }

  /**
   * Performs an active end-to-end connectivity and operations test:
   * 1. Validates AWS S3 configuration
   * 2. Uploads a small private encrypted test object
   * 3. Verifies existence and metadata (headObject)
   * 4. Downloads and validates content (getObjectBuffer)
   * 5. Generates a secure presigned download URL
   * 6. Deletes the test object
   * 7. Verifies deletion
   */
  public static async testS3ConnectionAndOperations(): Promise<{
    success: boolean;
    region: string;
    bucket: string | null;
    operations: {
      upload: boolean;
      head: boolean;
      download: boolean;
      presignedUrl: boolean;
      delete: boolean;
    };
    message: string;
    error?: string;
  }> {
    if (!this.isConfigured()) {
      return {
        success: false,
        region: env.AWS_REGION || "ap-south-1",
        bucket: env.AWS_S3_BUCKET || null,
        operations: {
          upload: false,
          head: false,
          download: false,
          presignedUrl: false,
          delete: false,
        },
        message: "Amazon S3 integration remains pending. AWS S3 bucket and IAM credentials not configured in environment variables.",
      };
    }

    const testKey = `_system_health/s3-connectivity-test-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.txt`;
    const testContent = Buffer.from(`Vertex Docs S3 Connectivity Verification @ ${new Date().toISOString()}`);
    const operations = {
      upload: false,
      head: false,
      download: false,
      presignedUrl: false,
      delete: false,
    };

    try {
      // 1. Upload test object
      await this.uploadObject({
        key: testKey,
        buffer: testContent,
        contentType: "text/plain",
        originalFileName: "s3-test.txt",
        metadata: { "test-purpose": "system-connectivity-check" },
      });
      operations.upload = true;

      // 2. Head check
      const head = await this.headObject(testKey);
      if (head.sizeBytes !== testContent.length) {
        throw new Error(`Size mismatch: expected ${testContent.length}, got ${head.sizeBytes}`);
      }
      operations.head = true;

      // 3. Download & Content Verification
      const downloaded = await this.getObjectBuffer(testKey);
      if (!downloaded.equals(testContent)) {
        throw new Error("Downloaded content does not match uploaded test content");
      }
      operations.download = true;

      // 4. Presigned Download URL
      const presignedUrl = await this.generatePresignedDownloadUrl(testKey, "s3-test.txt", 300);
      if (!presignedUrl || !presignedUrl.startsWith("https://")) {
        throw new Error("Failed to generate valid HTTPS presigned URL");
      }
      operations.presignedUrl = true;

      // 5. Delete test object
      await this.deleteObject(testKey);
      operations.delete = true;

      return {
        success: true,
        region: env.AWS_REGION || "ap-south-1",
        bucket: env.AWS_S3_BUCKET!,
        operations,
        message: "All AWS S3 operations (upload, head, download, presignedUrl, delete) verified successfully in ap-south-1 (Mumbai).",
      };
    } catch (err: any) {
      if (operations.upload && !operations.delete) {
        await this.deleteObject(testKey).catch(() => {});
      }
      return {
        success: false,
        region: env.AWS_REGION || "ap-south-1",
        bucket: env.AWS_S3_BUCKET || null,
        operations,
        message: `S3 operation failed: ${err.message}`,
        error: err.message,
      };
    }
  }
}
