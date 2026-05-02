# BloodFlow API – Dokploy Deployment Guide

## Overview

This guide covers deploying the BloodFlow backend API to **Dokploy** using **Nixpacks** with GitHub integration.

- **Production domain:** `https://bapi.faysal.cloud`
- **GitHub repo:** `https://github.com/NextFaysal/bloodflow-api.git`
- **Build system:** Nixpacks (auto-detected Node.js)

---

## Architecture

```
GitHub Push → Dokploy Webhook → Nixpacks Build → Container Start → bapi.faysal.cloud
```

### Nixpacks Build Pipeline

Defined in [`nixpacks.toml`](nixpacks.toml):

1. **Install phase:** `npm ci`
2. **Build phase:** `npx prisma generate && npm run build`
3. **Start phase:** `npx prisma migrate deploy && node dist/main.js`

> `prisma migrate deploy` runs pending migrations automatically on every deploy before the app starts.

---

## Prerequisites

1. **Dokploy** installed and running on your VPS
2. **PostgreSQL** database accessible from Dokploy (managed or Docker-based)
3. **Redis** instance accessible from Dokploy
4. **DNS record:** `bapi.faysal.cloud` → your VPS IP (A record or CNAME)

---

## Step-by-Step Deployment

### 1. Push Code to GitHub

The backend source lives in the `backend/` directory of the monorepo. For Dokploy, we use a **dedicated repository** containing only the backend:

```bash
# Repository: https://github.com/NextFaysal/bloodflow-api.git
```

Dokploy will clone this repo and build it with Nixpacks.

### 2. Create Application in Dokploy

1. Go to your Dokploy dashboard
2. Click **"Create Application"**
3. Select **"From GitHub"**
4. Connect your GitHub account and select the `NextFaysal/bloodflow-api` repository
5. Choose the **main** branch
6. Set **Build Type** to **Nixpacks**
7. Set **Root Directory** to `./` (root, since the repo IS the backend)

### 3. Configure Environment Variables

In Dokploy → Application → **Environment** tab, add all variables from [`.env.example`](.env.example).

**Critical production values:**

| Variable             | Value                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `NODE_ENV`           | `production`                                                                                   |
| `PORT`               | `4001`                                                                                         |
| `DATABASE_URL`       | `postgresql://user:pass@host:5432/bloodflow?schema=public&uselibpqcompat=true&sslmode=require` |
| `REDIS_URL`          | `redis://host:6379`                                                                            |
| `CORS_ORIGIN`        | `https://bapi.faysal.cloud,https://your-frontend-domain.com`                                   |
| `FRONTEND_URL`       | `https://your-frontend-domain.com`                                                             |
| `JWT_ACCESS_SECRET`  | _(generate a strong random string)_                                                            |
| `JWT_REFRESH_SECRET` | _(generate a strong random string)_                                                            |
| `BKASH_CALLBACK_URL` | `https://bapi.faysal.cloud/api/v1/donations/financial/callback`                                |

> ⚠️ **Never commit real `.env` values to Git.** Always set them in Dokploy's environment tab.

### 4. Configure Domain

1. In Dokploy → Application → **Domains** tab
2. Click **"Add Domain"**
3. Enter: `bapi.faysal.cloud`
4. Enable **HTTPS** (Let's Encrypt)
5. Set **Port** to `4001`

### 5. Deploy

1. Click **"Deploy"** in Dokploy
2. Watch the build logs for:
   - `npm ci` completing
   - `prisma generate` succeeding
   - `npm run build` (TypeScript compilation) succeeding
   - Container starting with `prisma migrate deploy` running migrations
   - `Nest application successfully started` in logs

### 6. Verify Deployment

```bash
# Health check
curl https://bapi.faysal.cloud/api/v1/health

# Swagger docs
open https://bapi.faysal.cloud/api/docs
```

---

## Auto-Deploy on Push

Dokploy can auto-deploy when you push to GitHub:

1. In Dokploy → Application → **General** tab
2. Enable **"Auto Deploy"**
3. Every push to the `main` branch will trigger a new build and deploy

---

## Database Migrations

Migrations run **automatically** on every deploy via the start command in [`nixpacks.toml`](nixpacks.toml):

```toml
[start]
cmd = "npx prisma migrate deploy && node dist/main.js"
```

If you need to run migrations manually:

```bash
# SSH into the container or use Dokploy's terminal
npx prisma migrate deploy
```

### Seed Admin User

After the first deploy, create the admin user:

```bash
npm run seed:admin
```

Set `BOOTSTRAP_ADMIN_SECRET` in your environment before running this.

---

## Troubleshooting

### Build Fails

- Check build logs in Dokploy dashboard
- Ensure `package.json` has correct scripts (`build`, `start`)
- Verify Node.js version compatibility (`engines.node >= 20`)

### App Crashes on Start

- Check runtime logs in Dokploy
- Verify `DATABASE_URL` is correct and database is reachable
- Verify `REDIS_URL` is correct and Redis is reachable
- Ensure `PORT` matches the port Dokploy is proxying to (`4001`)

### CORS Errors

- Ensure `CORS_ORIGIN` includes all frontend domains (comma-separated)
- Example: `CORS_ORIGIN="https://app.faysal.cloud,https://bloodflow.app"`

### 502 Bad Gateway

- App may still be starting (migrations can take time on first run)
- Check if the container is running: `docker ps` on the VPS
- Check container logs: `docker logs <container-id>`

---

## API Endpoints

| Endpoint                                | Description           |
| --------------------------------------- | --------------------- |
| `https://bapi.faysal.cloud/api/v1/...`  | All API routes        |
| `https://bapi.faysal.cloud/api/docs`    | Swagger documentation |
| `https://bapi.faysal.cloud/uploads/...` | Uploaded files        |

---

## Security Checklist

- [x] `.env` is in `.gitignore` — never committed
- [x] `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are strong random strings
- [x] `BOOTSTRAP_ADMIN_SECRET` is changed from default
- [x] HTTPS enabled via Let's Encrypt in Dokploy
- [x] Rate limiting enabled via `@nestjs/throttler`
- [x] Input validation via `class-validator` + `ValidationPipe`
