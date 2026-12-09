import express, { Application, Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import multer from "multer";
import { healthRouter } from "./routes/health.routes";
import { authRouter } from "./routes/auth.routes";
import { documentRouter } from "./routes/document.routes";
import { pdfRouter } from "./routes/pdf.routes";
import { storageRouter } from "./routes/storage.routes";
import { subscriptionRouter } from "./routes/subscription.routes";
import { aiRouter } from "./routes/ai.routes";
import { paymentRouter } from "./modules/payments/payment.routes";
import { profileRouter } from "./routes/profile.routes";
import { teamRouter } from "./routes/team.routes";
import { signatureRouter } from "./routes/signature.routes";
import { signatureRequestRouter } from "./routes/signature-request.routes";
import { workflowRouter } from "./routes/workflow.routes";
import { assistantRouter } from "./modules/assistant/assistant.routes";
import { ocrRouter } from "./routes/ocr.routes";
import { ollamaRouter } from "./routes/ollama.routes";
import { adminRouter } from "./routes/admin.routes";
import { notificationsRouter } from "./routes/notifications.routes";
import { env } from "./config/environment";
import { AppError } from "./errors/app-error";
import { UsageLimitError } from "./errors/usage-limit-error";
import { ZodError } from "zod";
import { globalApiLimiter, conversionRateLimiter } from "./middlewares/rate-limiter";
import { requestTimeout } from "./middlewares/timeout.middleware";
import { adminEventsBus } from "./services/admin-events.service";

export const app: Application = express();

// Security & Reverse Proxy configuration
// Trust 1 reverse proxy hop (Render / Cloudflare edge) so Express correctly resolves client IP from X-Forwarded-For
app.set("trust proxy", 1);

// Security middlewares
app.use(helmet());
app.use(requestTimeout(60000));
app.use(globalApiLimiter);

const corsOrigin =
  env.CORS_ORIGIN === "*"
    ? "*"
    : env.CORS_ORIGIN.split(",").map((o) => o.trim());

app.use(
  cors({
    origin: corsOrigin,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

// Structured request logging (suppressing health checks to avoid log pollution)
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on("finish", () => {
    const duration = Date.now() - start;
    if (req.path !== "/api/health" && process.env.NODE_ENV !== "test") {
      console.log(
        `[${new Date().toISOString()}] ${req.method} ${req.originalUrl || req.path} -> ${res.statusCode} (${duration}ms)`
      );
    }
    if (
      ["POST", "PUT", "PATCH", "DELETE"].includes(req.method) &&
      res.statusCode >= 200 &&
      res.statusCode < 400
    ) {
      const p = req.originalUrl || req.path || "";
      if (p.startsWith("/api/documents") || p.startsWith("/api/pdf")) {
        adminEventsBus.emitDomainEvent("DOCUMENT_CHANGED");
      } else if (p.startsWith("/api/ai") || p.startsWith("/api/assistant")) {
        adminEventsBus.emitDomainEvent("AI_USAGE_CHANGED");
      } else if (p.startsWith("/api/payments")) {
        adminEventsBus.emitDomainEvent("PAYMENT_CHANGED");
      } else if (p.startsWith("/api/subscription")) {
        adminEventsBus.emitDomainEvent("SUBSCRIPTION_CHANGED");
      } else if (
        p.startsWith("/api/support") ||
        p.startsWith("/api/notifications/support-tickets")
      ) {
        adminEventsBus.emitDomainEvent("SUPPORT_TICKET_CHANGED");
      }
    }
  });
  next();
});

// Body parsing
app.use(
  express.json({
    limit: "10mb",
    verify: (req: any, _res: any, buf: Buffer) => {
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Root welcome route
app.get("/", (_req: Request, res: Response) => {
  res.json({
    message: "Vertex Docs Mobile Backend API",
    version: "1.0.0",
    docs: "/api/health",
  });
});

// API Routes
app.use("/api/health", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/documents", documentRouter);
app.use("/api/pdf", conversionRateLimiter, pdfRouter);
app.use("/api/storage", storageRouter);
app.use("/api/subscription", subscriptionRouter);
app.use("/api/payments", paymentRouter);
app.use("/api/ai", aiRouter);
app.use("/api/profile", profileRouter);
app.use("/api/teams", teamRouter);
app.use("/api/signatures", signatureRouter);
app.use("/api/signature-requests", signatureRequestRouter);
app.use("/api/workflows", workflowRouter);
app.use("/api/assistant", assistantRouter);
app.use("/api/ocr", ocrRouter);
app.use("/api/ollama", ollamaRouter);
app.use("/api/admin", adminRouter);
app.use("/api/notifications", notificationsRouter);

// 404 handler
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    error: "NotFound",
    message: "The requested route does not exist",
  });
});

// Centralized error handler
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof UsageLimitError) {
    res.status(429).json({
      error: err.errorType,
      code: err.code,
      message: err.message,
      limitType: err.limitType,
      used: err.used,
      limit: err.limit,
      resetAt: err.resetAt,
      upgradeAvailable: err.upgradeAvailable,
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.errorType,
      code: (err as any).code || err.errorType,
      message: err.message,
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: "BadRequest",
      message:
        err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ") ||
        "Validation failed",
      errors: err.issues.map((i) => ({
        field: i.path.join("."),
        message: i.message,
      })),
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({
        error: "PayloadTooLarge",
        message: "File size exceeds the allowed limit",
      });
      return;
    }
    if (err.code === "LIMIT_FILE_COUNT") {
      res.status(400).json({
        error: "BadRequest",
        message: "Maximum 20 files allowed per merge request",
      });
      return;
    }
    res.status(400).json({
      error: "BadRequest",
      message: err.message || "File upload error",
    });
    return;
  }

  console.error("Unhandled Error:", err);
  res.status(500).json({
    error: "InternalServerError",
    message: process.env.NODE_ENV === "development" ? err.message : "An unexpected error occurred",
  });
});
