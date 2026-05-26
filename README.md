# ⚙️ YouTube Multimedia Converter - Backend API

This repository houses the core REST API for the YouTube Multimedia Converter application. Built with **NestJS**, it acts as a high-performance orchestration layer that interfaces natively with `yt-dlp` to process, convert, and stream audio and video assets over a secured local tunnel.

---

## 🛠️ Tech Stack & Dependencies

- **Framework:** NestJS (TypeScript-first Node.js framework)
- **Core Downloader:** `yt-dlp` (Latest stable release via Python3)
- **Tunneling Proxy:** Cloudflare WARP client (`warp-cli`) forwarding through local port `40000`
- **Process Management:** PM2 (Production-ready runtime cluster)

---

## 🔧 Infrastructure & VPS Setup (Ubuntu)

To successfully bypass YouTube's IP rate-limiting and anti-bot constraints without proxy costs, the host server relies on an isolated environment architecture:

### 1. Update Core Downloader Signatures

Keep the extraction algorithms synchronized with YouTube's latest security patches:
sudo /usr/local/bin/yt-dlp -U

### 2. Configure Local Authentication Tokens

The extraction engine reads session parameters from a centralized, shared storage file. Set up permissions to allow NestJS to read it:
sudo chown ubuntu:ubuntu /etc/cookies.txt
sudo chmod 664 /etc/cookies.txt

---

## 🚀 Getting Started

### Installation

Run the package installation inside your project directory:
npm install

### Production Deployment

Compile the TypeScript code and start the backend service daemon using PM2 to keep it running 24/7:
npm run build
pm2 start dist/main.js --name "yt-converter-api"

---

## ⚙️ Maintenance & Troubleshooting

- **Cookie Rotations (Error: "Sign in to confirm you're not a bot"):**
  When Google invalidates the session tokens, open an incognito window, log into the dedicated secondary Google account, export a fresh Netscape cookies.txt file, and overwrite /etc/cookies.txt on the VPS.
- **Network Status Check:**
  If the API throws connection refusals, restart the Cloudflare system daemon:
  sudo systemctl restart warp-svc
- **Real-time Monitoring:**
  Stream live execution traces and stack errors directly from the terminal:
  pm2 logs yt-converter-api
