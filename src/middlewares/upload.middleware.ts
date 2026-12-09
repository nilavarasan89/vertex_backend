import multer from "multer";
import path from "path";
import fs from "fs";
import { Request } from "express";
import { env } from "../config/environment";
import { AppError } from "../errors/app-error";

// Ensure temporary uploads directory exists
const tempDir = path.resolve(env.STORAGE_LOCAL_PATH, "temp");
if (!fs.existsSync(tempDir)) {
  fs.mkdirSync(tempDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, tempDir);
  },
  filename: (_req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const sanitizedOriginal = path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, "_");
    cb(null, `upload-${uniqueSuffix}-${sanitizedOriginal}`);
  },
});

// PDF-only filter for merge operations
const pdfFileFilter = (
  _req: Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback
) => {
  const ext = path.extname(file.originalname).toLowerCase();
  const mime = file.mimetype.toLowerCase();

  if (ext !== ".pdf") {
    return cb(
      new AppError(400, "BadRequest", `Invalid file extension "${ext}". Only PDF files (.pdf) are permitted for merging.`)
    );
  }

  if (mime !== "application/pdf" && mime !== "application/x-pdf" && mime !== "application/octet-stream") {
    return cb(
      new AppError(400, "BadRequest", `Invalid MIME type "${mime}". Expected "application/pdf".`)
    );
  }

  cb(null, true);
};

// General document filter for single/multi uploads (PDF, Office, HTML, Images)
const allowedExtensions = new Set([
  ".pdf",
  ".docx",
  ".doc",
  ".pptx",
  ".ppt",
  ".xlsx",
  ".xls",
  ".html",
  ".htm",
  ".txt",
  ".rtf",
  ".png",
  ".jpg",
  ".jpeg",
]);

const documentFileFilter = (
  _req: Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback
) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (!allowedExtensions.has(ext)) {
    return cb(
      new AppError(
        400,
        "BadRequest",
        `Invalid file type "${ext}". Supported formats: PDF, Word (DOCX/DOC), PowerPoint (PPTX/PPT), Excel (XLSX/XLS), HTML (HTML/HTM), Images (PNG/JPG).`
      )
    );
  }

  cb(null, true);
};

export const pdfUpload = multer({
  storage,
  fileFilter: pdfFileFilter,
  limits: {
    fileSize: env.MAX_FILE_SIZE_BYTES, // 25 MB per file
    files: 20, // Max 20 files per merge operation
  },
});

export const documentUpload = multer({
  storage,
  fileFilter: documentFileFilter,
  limits: {
    fileSize: env.MAX_FILE_SIZE_BYTES, // 25 MB per file
    files: 10,
  },
});

const avatarAllowedExtensions = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const avatarFileFilter = (
  _req: Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback
) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (!avatarAllowedExtensions.has(ext)) {
    return cb(
      new AppError(
        400,
        "BadRequest",
        `Invalid avatar format "${ext}". Supported image formats: PNG, JPG, JPEG, WEBP.`
      )
    );
  }
  cb(null, true);
};

export const avatarUpload = multer({
  storage,
  fileFilter: avatarFileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
    files: 1,
  },
});
