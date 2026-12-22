# Worker propio de descarga (`yt-dlp` + `ffmpeg`) sin límites

Este micro-servidor permite que tu app web descargue clips exactos de **YouTube, Twitch y Kick** sin límites por API ni costes por clip. Solo descarga el tramo pedido (`startSec`–`endSec`) y se lo entrega directo al FFmpeg de CreatorHub Studio.

## 1. Desplegarlo (VPS / Railway / Render / Coolify / tu PC)

### Opción rápida con Docker
```bash
cd worker
docker build -t creatorhub-ytdlp .
docker run -d --restart unless-stopped -p 8080:8080 \
  -e CLIP_DOWNLOADER_API_KEY="PON_UN_TOKEN_LARGO_AQUI" \
  creatorhub-ytdlp
```

### Si lo despliegas en Railway / Render / Fly.io
- Apunta el despliegue a la carpeta `worker/` (usa `worker/Dockerfile`).
- Añade la variable de entorno `CLIP_DOWNLOADER_API_KEY` con una clave privada larga.
- (Opcional) Si YouTube pide sesión en IPs de centro de datos, monta tu archivo `cookies.txt` y define `YTDLP_COOKIES_PATH=/ruta/cookies.txt`.

## 2. Conectarlo con CreatorHub Studio

En AI Studio → **Secrets**, añade exactamente estas 2 variables:
- `CLIP_DOWNLOADER_API_URL` = `https://TU-SERVIDOR/clip` (terminando en `/clip`)
- `CLIP_DOWNLOADER_API_KEY` = la misma clave privada que pusiste en el worker

Después pulsa **Publicar**. A partir de ese momento, **«Generar clips ahora»** descargará cada tramo automáticamente con tu worker y lo pasará directo a FFmpeg con subtítulos y reproductor nativo de Chrome (⋮ → Descargar).

## 3. Comprobar que está vivo
Abre `https://TU-SERVIDOR/health` → debe responder `{"ok":true}`.
