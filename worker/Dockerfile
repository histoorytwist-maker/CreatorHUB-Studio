FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    nodejs \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && pip install --no-cache-dir -U yt-dlp

WORKDIR /app
COPY server.mjs ./server.mjs

ENV PORT=8080
EXPOSE 8080

CMD ["node", "server.mjs"]
