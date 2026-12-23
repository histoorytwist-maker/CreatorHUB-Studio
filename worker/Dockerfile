FROM python:3.12-slim

COPY --from=denoland/deno:bin /deno /usr/local/bin/deno

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    nodejs \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && pip install --no-cache-dir -U "yt-dlp[default]"

WORKDIR /app
COPY server.mjs ./server.mjs

ENV PORT=8080
ENV XDG_CACHE_HOME=/tmp/.cache
ENV DENO_DIR=/tmp/deno
RUN deno --version && yt-dlp --version
EXPOSE 8080

CMD ["node", "server.mjs"]
