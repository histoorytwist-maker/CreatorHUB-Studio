function renderLegalLayout(title: string, updatedDate: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title} · CreatorHub Studio</title>
    <style>
      :root { color-scheme: dark; }
      body {
        margin: 0;
        padding: 40px 20px 64px;
        background: #09090b;
        color: #e4e4e7;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        line-height: 1.65;
      }
      main {
        max-width: 760px;
        margin: 0 auto;
        background: #111115;
        border: 1px solid #27272a;
        border-radius: 14px;
        padding: 36px 32px;
      }
      .brand {
        display: inline-block;
        font-weight: 700;
        color: #f97316;
        text-decoration: none;
        font-size: 14px;
        margin-bottom: 16px;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 28px;
        color: #fafafa;
        letter-spacing: -0.02em;
      }
      .meta {
        font-size: 13px;
        color: #a1a1aa;
        margin: 0 0 28px;
        padding-bottom: 18px;
        border-bottom: 1px solid #27272a;
      }
      h2 {
        margin: 26px 0 8px;
        font-size: 18px;
        color: #fafafa;
      }
      p, li {
        font-size: 15px;
        color: #d4d4d8;
      }
      ul {
        padding-left: 20px;
      }
      footer {
        margin-top: 32px;
        padding-top: 18px;
        border-top: 1px solid #27272a;
        font-size: 13px;
        color: #71717a;
        display: flex;
        gap: 16px;
        flex-wrap: wrap;
      }
      footer a { color: #f97316; text-decoration: none; }
      footer a:hover { text-decoration: underline; }
    </style>
  </head>
  <body>
    <main>
      <a class="brand" href="/">← Volver a CreatorHub Studio</a>
      <h1>${title}</h1>
      <p class="meta">Última actualización: ${updatedDate} · CreatorHub Studio</p>
      ${bodyHtml}
      <footer>
        <a href="/terms">Términos de Servicio</a>
        <a href="/privacy">Política de Privacidad</a>
        <a href="/">Ir a la aplicación</a>
      </footer>
    </main>
  </body>
</html>`;
}

export function renderTermsHtml(): string {
  return renderLegalLayout(
    'Términos de Servicio',
    '12 de diciembre de 2026',
    `
    <h2>1. Aceptación de los términos</h2>
    <p>Al acceder y utilizar <strong>CreatorHub Studio</strong>, aceptas estos Términos de Servicio. CreatorHub Studio es una aplicación web diseñada para ayudar a creadores de contenido a organizar Workspaces privados, redactar y revisar guiones originales, y publicar vídeos en sus propias cuentas conectadas de YouTube, TikTok e Instagram.</p>

    <h2>2. Cuentas de usuario y Workspaces privados</h2>
    <p>El acceso a la aplicación requiere autenticación personal. Cada usuario es responsable de la seguridad de su cuenta y de todo el contenido generado, editado o publicado dentro de sus Workspaces privados.</p>

    <h2>3. Integraciones con plataformas de terceros</h2>
    <p>CreatorHub Studio permite conectar de forma voluntaria cuentas de terceros mediante sus protocolos OAuth oficiales (YouTube Data API, TikTok Login Kit / Content Posting API y Meta / Instagram Graph API). Al conectar una cuenta, autorizas a la aplicación únicamente a realizar las acciones que inicies de manera explícita, como leer el perfil de tu canal/cuenta y subir o programar los vídeos que selecciones.</p>
    <ul>
      <li>Puedes desconectar cualquiera de tus redes en cualquier momento desde la sección <strong>Cuentas Conectadas</strong> de tu Workspace.</li>
      <li>El uso de YouTube, TikTok e Instagram a través de CreatorHub Studio también está sujeto a los términos y directrices comunitarias de cada plataforma.</li>
    </ul>

    <h2>4. Propiedad del contenido y revisión humana</h2>
    <p>Conservas el 100% de los derechos sobre tus guiones y vídeos. Ningún guion generado con asistencia de IA se publica automáticamente sin tu revisión y aprobación explícita en la Zona de Revisión.</p>

    <h2>5. Uso permitido</h2>
    <p>Te comprometes a no utilizar CreatorHub Studio para subir contenido que infrinja derechos de autor, políticas de privacidad o las normas de YouTube, TikTok o Instagram.</p>

    <h2>6. Disponibilidad y cambios</h2>
    <p>Podemos actualizar estos términos para reflejar mejoras en el servicio o cambios en las APIs de terceros. El uso continuado de la aplicación implica la aceptación de la versión vigente.</p>
    `,
  );
}

export function renderPrivacyHtml(): string {
  return renderLegalLayout(
    'Política de Privacidad',
    '12 de diciembre de 2026',
    `
    <h2>1. Datos que recopilamos</h2>
    <p>En <strong>CreatorHub Studio</strong> recopilamos únicamente la información estrictamente necesaria para operar tu estudio privado:</p>
    <ul>
      <li><strong>Datos de acceso:</strong> correo electrónico, nombre visible y foto de perfil proporcionados al iniciar sesión.</li>
      <li><strong>Datos de Workspaces:</strong> nombres de tus Workspaces, guiones generados/editados y registro de publicaciones que tú creas.</li>
      <li><strong>Cuentas conectadas (OAuth):</strong> cuando vinculas voluntariamente YouTube, TikTok o Instagram, guardamos el identificador de la cuenta, nombre visible, avatar y los tokens de acceso OAuth necesarios para publicar vídeos bajo tu orden directa.</li>
    </ul>

    <h2>2. Cómo utilizamos los datos de YouTube, TikTok e Instagram</h2>
    <ul>
      <li><strong>TikTok (user.info.basic, video.upload, video.publish):</strong> mostramos tu nombre y avatar en el Workspace activo y subimos únicamente los archivos de vídeo que eliges enviar desde la pestaña Publicar.</li>
      <li><strong>YouTube (youtube.readonly, youtube.upload):</strong> mostramos tu canal conectado y subimos o programamos los vídeos que confirmas manualmente.</li>
      <li><strong>Instagram (instagram_basic, instagram_content_publish):</strong> mostramos tu cuenta profesional vinculada y publicamos los Reels que selecciones.</li>
    </ul>

    <h2>3. Almacenamiento y seguridad</h2>
    <p>Todos los datos pertenecen de forma aislada a tu cuenta privada. Los tokens OAuth se almacenan únicamente en el servidor en base de datos protegida y nunca se exponen al navegador ni se venden o comparten con terceros.</p>

    <h2>4. Archivos de vídeo</h2>
    <p>Los archivos <code>.mp4</code> o <code>.mov</code> que subes en el Publicador se procesan temporalmente únicamente para transferirlos a las plataformas que hayas marcado y se eliminan automáticamente del servidor tras finalizar el envío.</p>

    <h2>5. Revocación y eliminación de datos</h2>
    <p>Puedes revocar la conexión de YouTube, TikTok o Instagram en cualquier momento pulsando <strong>Desconectar</strong> dentro de <strong>Cuentas Conectadas</strong>, lo que elimina de inmediato los tokens y datos de esa cuenta de nuestra base de datos. También puedes revocar el acceso directamente desde la configuración de seguridad de Google, TikTok o Meta.</p>
    `,
  );
}
