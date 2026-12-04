# Abdul MD v7.2.0 — Railway Production Dockerfile
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg python3 make g++ git curl ca-certificates fonts-noto-color-emoji libvips42 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json .npmrc ./
RUN npm install --include=optional --no-audit --no-fund --legacy-peer-deps
# sharp native binary (libvips) pakka karein; fail ho to bhi build na ruke (runtime mein jimp fallback hai)
RUN (npm install --no-save --no-audit --no-fund --legacy-peer-deps --include=optional --os=linux --cpu=x64 --libc=glibc sharp@0.33.5 @img/sharp-linux-x64@0.33.5 @img/sharp-libvips-linux-x64@1.0.4 \
      && node -e "require('sharp'); console.log('sharp OK')") || echo "WARN: sharp native install skipped, jimp fallback will be used"

COPY . .
RUN mkdir -p bin tmp media /app/data \
 && (curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o bin/yt-dlp && chmod +x bin/yt-dlp || echo "yt-dlp download skipped")
# Starting data alag rakhein; boot par Railway Volume (/app/data) mein copy/link hota hai (lib/datadir.js)
RUN mv database database.seed && cp -r database.seed database

ENV NODE_ENV=production NO_BANNER=1 TZ=Asia/Karachi DATA_DIR=/app/data
CMD ["node", "start.js"]
