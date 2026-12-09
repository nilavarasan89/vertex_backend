# Vertex Docs Mobile Backend – Production Deployment Guide

This guide details the exact steps to deploy the **Vertex Docs Backend** (Node.js, Express, TypeScript, Prisma ORM, PostgreSQL 18) to cloud hosting environments (such as Render or Railway) and configure **Amazon S3 in the ap-south-1 (Mumbai) region** for enterprise cloud document storage.

---

## 1. Cloud Hosting Platform Setup (Render / Railway)

### Option A: Deploy on Render

1. **Create a Web Service**:
   - Connect your GitHub repository: `https://github.com/Aswin9342373834/Vertex-Docs-Mobile-App-Development`.
   - Set **Root Directory**: `backend` (or point to `vertex-docs-backend`).
   - Set **Environment**: `Node`.
   - Set **Region**: `Singapore` or nearest to `ap-south-1 (Mumbai)`.
   - Set **Branch**: `main`.

2. **Build and Start Commands**:
   - **Build Command**: `npm install && npx prisma generate && npm run build`
   - **Start Command**: `npx prisma migrate deploy && npm start`

3. **Database Setup (Render PostgreSQL or External)**:
   - Create a PostgreSQL database on Render or use a managed PostgreSQL 18 instance (Neon / Supabase / AWS RDS).
   - Copy the PostgreSQL connection URL.
   - Run production migrations during release/build or via CLI:
     ```bash
     npm run prisma:deploy
     # equivalent to: npx prisma migrate deploy
     ```

---

### Option B: Deploy on Railway

1. **Deploy Repository**:
   - Create a New Project -> **Deploy from GitHub Repo**.
   - Select repo `Vertex-Docs-Mobile-App-Development`.
   - Set root directory to `backend`.
2. **Add PostgreSQL Service**:
   - In the Railway project dashboard, click `+ New` -> **Database** -> **PostgreSQL**.
   - Railway injects `DATABASE_URL` automatically into the web service environment.
3. **Configure Build & Start**:
   - **Build Command**: `npm install && npx prisma generate && npm run build`
   - **Start Command**: `npm run prisma:deploy && npm run start`

---

## 2. Environment Variables Checklist

Configure the following environment variables in your hosting provider's dashboard:

| Variable | Description | Example / Recommended Value |
|---|---|---|
| `NODE_ENV` | Application environment | `production` |
| `PORT` | HTTP server port | `5000` (or assigned by platform `$PORT`) |
| `CORS_ORIGIN` | Allowed web origins | `*` (or `https://vertexdocs.com`) |
| `DATABASE_URL` | PostgreSQL 18 connection string | `postgresql://user:pass@host:5432/db?schema=public&sslmode=require` |
| `JWT_ACCESS_SECRET` | 32+ byte cryptographically random key | Generate with `openssl rand -hex 32` |
| `JWT_REFRESH_SECRET`| 32+ byte cryptographically random key | Generate with `openssl rand -hex 32` |
| `JWT_ACCESS_EXPIRATION` | Access token lifespan | `15m` |
| `JWT_REFRESH_EXPIRATION`| Refresh token lifespan | `7d` |
| `STORAGE_DRIVER` | Active storage provider | `"s3"` (or `"local"`) |
| `STORAGE_LOCAL_PATH` | Fallback on-disk uploads path | `./uploads` |
| `MAX_FILE_SIZE_BYTES` | Maximum upload size | `26214400` (25 MB) |
| `AWS_REGION` | Amazon S3 target region | `ap-south-1` (Mumbai) |
| `AWS_S3_BUCKET` | Dedicated private S3 bucket | `vertex-docs-production-vault-ap-south-1` |
| `AWS_ACCESS_KEY_ID` | IAM User access key | `AKIA...` |
| `AWS_SECRET_ACCESS_KEY`| IAM User secret access key | `...` |
| `SMTP_HOST` | Transactional email server (optional) | `smtp.sendgrid.net` / `smtp.resend.com` |
| `SMTP_PORT` | SMTP port | `587` |
| `SMTP_USER` | SMTP username | `apikey` |
| `SMTP_PASS` | SMTP secret | `...` |
| `EMAIL_FROM` | Sender display and email | `Vertex Docs <no-reply@vertexdocs.com>` |

---

## 3. Amazon S3 ap-south-1 (Mumbai) Setup

### Step 1: Create Private S3 Bucket
1. Open the [AWS Management Console](https://console.aws.amazon.com/s3/).
2. Select **ap-south-1 (Asia Pacific - Mumbai)**.
3. Click **Create bucket**:
   - Bucket name: `vertex-docs-production-vault-ap-south-1`
   - Object Ownership: **ACLs disabled (recommended)**
   - Block Public Access settings: **Check "Block all public access"** (MUST remain private)
   - Bucket Versioning: **Enable**
   - Default encryption: **Server-side encryption with Amazon S3 managed keys (SSE-S3, AES-256)**

### Step 2: S3 Bucket CORS Configuration
Under bucket **Permissions** -> **Cross-origin resource sharing (CORS)**, add:
```json
[
  {
    "AllowedHeaders": ["*"],
    "AllowedMethods": ["GET", "PUT", "POST", "HEAD"],
    "AllowedOrigins": ["*"],
    "ExposeHeaders": ["ETag", "Content-Disposition", "Content-Length"],
    "MaxAgeSeconds": 3600
  }
]
```

### Step 3: Create Dedicated IAM Policy and Service User
1. Go to **AWS IAM** -> **Policies** -> **Create Policy** (JSON):
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "VertexDocsPrivateStorageAccess",
      "Effect": "Allow",
      "Action": [
        "s3:PutObject",
        "s3:GetObject",
        "s3:DeleteObject",
        "s3:HeadObject"
      ],
      "Resource": "arn:aws:s3:::vertex-docs-production-vault-ap-south-1/documents/*"
    },
    {
      "Sid": "VertexDocsBucketVerification",
      "Effect": "Allow",
      "Action": [
        "s3:ListBucket"
      ],
      "Resource": "arn:aws:s3:::vertex-docs-production-vault-ap-south-1"
    }
  ]
}
```
2. Create an **IAM User** (e.g. `vertex-docs-app-service`), attach the policy above, and generate an **Access Key**.
3. Place `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` into your backend hosting environment variables.
4. Set `STORAGE_DRIVER="s3"`.

> [!NOTE]
> If `AWS_S3_BUCKET` or IAM credentials are not configured, the backend reports `S3 integration remains pending` and does not fabricate cloud storage.

---

## 4. Database Migrations Execution

To apply existing database migrations to the production PostgreSQL database:

```bash
# In your deployment CI/CD pipeline or shell:
npx prisma migrate deploy
```

> [!CAUTION]
> Never run `prisma migrate reset` in production as it drops existing tables and data! Always use `prisma migrate deploy`.

---

## 5. Post-Deployment Verification

Verify the deployed backend:

1. **Health Check**:
   ```bash
   curl -i https://<your-backend-domain>/api/health
   ```
   Expected response (HTTP 200):
   ```json
   {
     "status": "healthy",
     "service": "vertex-docs-backend",
     "timestamp": "2026-11-03T...",
     "uptimeSeconds": 120,
     "database": "connected",
     "cloudStorage": {
       "driver": "s3",
       "configured": true,
       "region": "ap-south-1",
       "bucket": "ver***",
       "status": "ready"
     }
   }
   ```

2. **Storage Driver Check**:
   ```bash
   curl -i https://<your-backend-domain>/api/storage/status -H "Authorization: Bearer <TOKEN>"
   ```

3. **Mobile Client Connection**:
   Build the Flutter production release APK targeting your deployed URL:
   ```bash
   flutter build apk --release --dart-define=API_BASE_URL=https://<your-backend-domain>/api
   ```
