# Vertex Docs Mobile – Backend API

Production-ready backend API service for **Vertex Docs Mobile**, built with Node.js, Express.js, TypeScript, Prisma ORM, and PostgreSQL 18. Designed for high-security personal and enterprise document storage, Microsoft Word compatible mobile drafting, full PDF manipulation tooling, and multi-tier subscription access.

---

## 1. System Architecture

- **Runtime**: Node.js 20+ with Express 5
- **Language**: TypeScript
- **Database**: PostgreSQL 18 via Prisma ORM
- **Authentication**: JWT access tokens (15m expiration) with rotating refresh tokens (7d expiration, SHA-256 hashed)
- **Password Security**: bcrypt (12 rounds)
- **Cloud Storage**: Amazon S3 (ap-south-1 Mumbai) with private bucket enforcement and presigned download URLs
- **Local Fallback Storage**: App-private isolated storage (`./uploads`)
- **PDF Engine**: pdf-lib for server-side PDF manipulation
- **API Security**: Helmet HTTP security headers, CORS origin restriction, rate-limiting, Zod payload validation

---

## 2. API Endpoints

### Health & System Status
- `GET /api/health` — Probes PostgreSQL connection, uptime, and cloud storage status.
- `GET /` — Service identity and root documentation.

### Authentication & Authorization
- `POST /api/auth/register` — Register a new account.
- `POST /api/auth/login` — Authenticate and receive JWT access and refresh tokens.
- `POST /api/auth/refresh` — Rotate refresh token and obtain fresh access token.
- `POST /api/auth/logout` — Revoke active refresh token.
- `GET /api/auth/me` — Retrieve authenticated user profile and subscription metadata.
- `POST /api/auth/forgot-password` — Dispatch single-use password reset verification code.
- `POST /api/auth/reset-password` — Verify code and update password.

### Cloud Documents (PRO Subscription Required)
- `POST /api/documents/upload` — Upload a document with quota verification and integrity checksum.
- `POST /api/documents/merge` — Upload multiple PDFs and merge into a single document.
- `GET /api/documents` — List user cloud documents.
- `GET /api/documents/:id` — Retrieve document metadata.
- `GET /api/documents/:id/download` — Stream document binary.
- `GET /api/documents/:id/presigned-url` — Generate temporary 15-minute S3 presigned download URL.
- `DELETE /api/documents/:id` — Delete cloud document and decrement quota atomically.

### Storage & Quota
- `GET /api/storage/status` — Inspect cloud storage provider driver (S3 vs local) and S3 readiness.
- `GET /api/storage/usage` — Live cloud quota usage and subscription details (PRO members).

### Subscription
- `GET /api/subscription/plans` — Discover available plans (FREE, PRO_MONTHLY, PRO_YEARLY).
- `POST /api/subscription/checkout` — Initiate subscription order.
- `POST /api/subscription/verify` — Verify payment and upgrade user account.
- `POST /api/subscription/cancel` — Cancel subscription (retains access until expiry).
- `GET /api/subscription/history` — Payment and transaction ledger.

---

## 3. Local Development Setup

1. **Install Dependencies**:
   ```bash
   npm install
   ```

2. **Configure Environment**:
   Copy `.env.example` to `.env` and fill in your PostgreSQL credentials:
   ```bash
   cp .env.example .env
   ```

3. **Run Prisma Migrations**:
   ```bash
   npm run prisma:generate
   npm run prisma:migrate
   ```

4. **Start Development Server**:
   ```bash
   npm run dev
   ```

5. **Run Test Suite**:
   ```bash
   npm test
   ```

---

## 4. Production Deployment

See [DEPLOYMENT.md](./DEPLOYMENT.md) for step-by-step instructions for deploying to **Render**, **Railway**, and configuring **Amazon S3 in ap-south-1 (Mumbai)**.
