FROM node:22-alpine AS builder

WORKDIR /app

# Copy manifests first for better layer caching
COPY package.json package-lock.json* ./
RUN npm install --frozen-lockfile 2>/dev/null || npm install

COPY . .
RUN npm run build

# ── Runtime: Nginx with TLS ───────────────────────────────────────────────────
FROM nginx:stable-alpine

# Generate self-signed TLS certificate (replace with CA cert in production)
RUN apk add --no-cache openssl \
    && mkdir -p /etc/nginx/ssl \
    && openssl req -x509 -nodes -days 3650 -newkey rsa:4096 \
         -keyout /etc/nginx/ssl/selfsigned.key \
         -out    /etc/nginx/ssl/selfsigned.crt \
         -subj   "/C=US/ST=State/L=City/O=SDI/CN=vm-manager" \
    && chmod 600 /etc/nginx/ssl/selfsigned.key

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80 443
