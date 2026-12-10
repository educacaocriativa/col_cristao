FROM node:22-alpine AS builder

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ── Runtime ───────────────────────────────────────────────────
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

# Certificados do RDS (usados só na AWS, via NODE_EXTRA_CA_CERTS)
ADD https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem ./rds-ca.pem

EXPOSE 3001
CMD ["node", "dist/index.js"]
