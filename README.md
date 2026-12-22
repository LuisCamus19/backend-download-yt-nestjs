# ⚙️ Media Converter (YouTube & X) - Backend API

This repository houses the core REST API for the YouTube & X (Twitter) Multimedia Converter application. Built with **NestJS**, it orchestrates `yt-dlp` and `ffmpeg` to process, convert, and stream audio (MP3) and video (MP4) assets safely.

- **YouTube:** uses isolated per-request copies of `/etc/cookies.txt` and `deno`.
- **X (Twitter):** downloads public videos/GIFs directly without cookies or `deno`.

---

## 🛠️ Tech Stack & Dependencies

- **Framework:** NestJS (TypeScript-first Node.js framework)
- **Core Downloader:** `yt-dlp` (Latest stable release via Python3) + `ffmpeg` + `deno`
- **Tunneling Proxy (VPS):** Cloudflare WARP client (`warp-cli`) forwarding through local port `40000`
- **Process Management:** PM2 (Production runtime executing compiled `dist/main.js`)

---

## 🔧 Infrastructure & VPS Setup (Ubuntu)

### 1. Update Core Downloader Signatures

Keep the extraction algorithms synchronized with YouTube's latest changes:

```bash
sudo /usr/local/bin/yt-dlp -U
```

### 2. Configure Local Authentication Tokens

The service copies `/etc/cookies.txt` to an isolated per-request temporary file before invoking `yt-dlp`, preventing concurrent writes from corrupting the master cookie file. Keep strict owner-only permissions:

```bash
sudo chown ubuntu:ubuntu /etc/cookies.txt
sudo chmod 600 /etc/cookies.txt
```

### 3. Environment Variables

See `.env.example` for all supported variables. In production, configure at least `CORS_ORIGINS` (your deployed frontend domain):

```bash
CORS_ORIGINS="https://your-frontend.vercel.app"
```

---

## 🚀 Getting Started

### Installation

```bash
npm ci
```

### Production Deployment (PM2)

Always compile and run the compiled `dist/main.js` bundle in production (avoid `nest start` / `start:dev` in PM2):

```bash
npm run build
CORS_ORIGINS="https://your-frontend.vercel.app" pm2 start dist/main.js --name "yt-backend"
```

*(If already running in PM2, update environment variables with `pm2 restart yt-backend --update-env`.)*

### Local Development (without WARP or cookies)

```bash
YTDLP_PATH="$(which yt-dlp)" \
DENO_PATH="$(which deno)" \
FFMPEG_PATH="$(which ffmpeg)" \
CORS_ORIGINS="http://localhost:4200" \
PROXY_URL="" \
COOKIES_PATH="" \
npm run start:dev
```

---

## ⚙️ Maintenance & Troubleshooting

- **Cookie Rotations (Error: "Sign in to confirm you're not a bot"):**
  Open an incognito window, log into the dedicated secondary Google account, navigate to `https://www.youtube.com/robots.txt`, export a fresh Netscape `cookies.txt`, **close the incognito window immediately**, overwrite `/etc/cookies.txt` on the VPS, and restore permissions (`sudo chown ubuntu:ubuntu /etc/cookies.txt && sudo chmod 600 /etc/cookies.txt`).
- **Network Status Check:**
  If the API throws connection refusals through WARP, restart the Cloudflare daemon:
  ```bash
  sudo systemctl restart warp-svc
  ```
- **Real-time Monitoring:**
  ```bash
  pm2 logs yt-backend
  ```
