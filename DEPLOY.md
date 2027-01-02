# ReportFlow — \$0 Production Deployment Guide

Target stack:
- **Frontend (`apps/web`):** Vercel (Free Hobby tier)
- **Database:** Neon PostgreSQL (Free tier — already migrated)
- **Backend (`api` + `worker` + `redis` + `caddy`):** Oracle Cloud Always Free (Ubuntu ARM VM + Docker Compose)

## 1. Deploy Backend to Oracle Cloud VM

SSH into your Ubuntu VM from Windows PowerShell:

```powershell
ssh -i path\to\your-key.key ubuntu@<YOUR_VM_IP>
```

Install Docker & clone the repo:

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
# Log out and back in, then:
git clone https://github.com/nareshchandu17/report-flow.git
cd report-flow
```

Create `.env` on the VM (never commit it):

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST-pooler.neon.tech/neondb?sslmode=require"
DIRECT_URL="postgresql://USER:PASSWORD@HOST.neon.tech/neondb?sslmode=require"
JWT_SECRET="<at-least-32-random-characters>"
CORS_ORIGIN="https://<your-vercel-app>.vercel.app"
API_DOMAIN="api.<your-domain-or-sslip.io>"
COOKIE_SAME_SITE="none"
COOKIE_SECURE="true"
TRUST_PROXY="1"
```

Open ports `80` and `443` in Oracle Cloud VCN Security List (and Ubuntu `ufw`/`iptables` if enabled), then start:

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

Verify health:

```bash
curl https://<API_DOMAIN>/health
```

## 2. Deploy Frontend (`apps/web`) to Vercel

1. Import `nareshchandu17/report-flow` on Vercel.
2. Set **Root Directory** to `apps/web`.
3. Add Environment Variable:
   - `NEXT_PUBLIC_API_URL=https://<API_DOMAIN>/api`
4. Deploy.
5. Update `CORS_ORIGIN` and `APP_URL` in the VM `.env` to match your exact Vercel URL and run `docker compose -f docker-compose.prod.yml up -d api`.

## 3. Free Alerting & Monitoring (\$0)

1. **UptimeRobot (free):** Add an HTTP(s) monitor checking `https://<API_DOMAIN>/health` every 5 minutes with email alerts on down/degraded (`503`).
2. **Optional Cloudflare R2 (10 GB free, \$0 egress):** Set `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` in the VM `.env` when scaling beyond a single VM (uses the built-in zero-dependency SigV4 adapter in `packages/shared/src/storage/r2.ts`).
