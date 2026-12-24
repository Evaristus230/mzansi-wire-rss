# Mzansi Wire — South Africa News Reader

A clean, zero-dependency, installable **Progressive Web App (PWA)** RSS reader aggregating 11 reputable South African news outlets with dual **South Africa (SAST)** and **Canada** live clocks and automatic **10-minute** refreshes.

## Deploy & Install on Your Phone (Free)

### Option 1: Render (Recommended — Free Tier)
1. Click **New + → Blueprint** (or **Web Service**) on [Render](https://render.com) and connect this GitHub repo.
2. Render automatically reads `render.yaml` (`node server.js`, health check `/api/health`).
3. Click **Apply / Deploy** and copy your live `https://...onrender.com` URL.

### Option 2: Railway
1. Create a new project from this GitHub repo on [Railway](https://railway.app).
2. Railway automatically runs `node server.js` from `Procfile` / `package.json`.

### Add to Your Phone's Home Screen
* **iPhone (Safari):** Open your live `https://` URL → tap **Share** → **Add to Home Screen** → **Add**.
* **Android (Chrome):** Open your live `https://` URL → tap the **⋮ menu** → **Install app**.

## Run Locally
```bash
npm start
```
Open `http://localhost:3456`.
