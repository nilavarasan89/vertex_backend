# Multi-Stage Production Dockerfile for Vertex Docs Mobile Backend

# Stage 1: Build stage
FROM node:20-alpine AS builder

WORKDIR /app

# Install build dependencies
RUN apk add --no-cache python3 make g++

COPY package*.json ./
COPY prisma ./prisma/

RUN npm ci

COPY tsconfig.json ./
COPY src ./src

RUN npx prisma generate
RUN npm run build

# Stage 2: Production runtime stage
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=5000

# Install runtime dependencies including poppler and tesseract libraries if OCR is needed
RUN apk add --no-cache poppler-utils tesseract-ocr curl

COPY package*.json ./
COPY prisma ./prisma/

# Install production dependencies only
RUN npm ci --only=production
RUN npx prisma generate

# Copy compiled artifacts from builder stage
COPY --from=builder /app/dist ./dist

# Create private non-root user and private storage directories
RUN addgroup -S vertexgroup && adduser -S vertexuser -G vertexgroup
RUN mkdir -p /app/uploads/job_spool && chown -R vertexuser:vertexgroup /app/uploads

USER vertexuser

EXPOSE 5000

# Liveness probe
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -f http://localhost:5000/api/health/live || exit 1

CMD ["node", "dist/server.js"]
