# CraftCode Website

Landing estática en español para presentar CraftCode y ofrecer el instalador de Windows x64.

## Desarrollo local

```powershell
cd services/craftcode-website
npm ci --workspaces=false
npm run dev
```

La app queda disponible en `http://localhost:5173`.

## Build de producción

```powershell
cd services/craftcode-website
npm ci --no-audit --no-fund --workspaces=false
npm run build
```

El resultado se escribe en `dist/`. `scripts/prepare-download.mjs` genera `public/downloads/available.json` y copia el instalador local o descarga `CRAFTCODE_DOWNLOAD_URL` cuando está configurada.

## Instalador local desde este build

Los artefactos actuales están en:

```text
packages\desktop\dist\craftcode-account\win-unpacked\CraftCode.exe
packages\desktop\dist\craftcode-account-installer\craftcode-desktop-win-x64.exe
```

Para regenerarlos sin cerrar una instancia abierta de CraftCode:

```powershell
bunx --cwd packages/desktop electron-builder --win --x64 --publish never --config packages/desktop/electron-builder.config.ts --dir "-c.directories.output=dist/craftcode-account"

bunx --cwd packages/desktop electron-builder --win --x64 --publish never --config packages/desktop/electron-builder.config.ts --prepackaged packages/desktop/dist/craftcode-account/win-unpacked "-c.directories.output=dist/craftcode-account-installer"
```

Después copia el instalador a la descarga de la web:

```powershell
Copy-Item packages\desktop\dist\craftcode-account-installer\craftcode-desktop-win-x64.exe services\craftcode-website\public\downloads\CraftCode-win-x64.exe -Force
npm run build
```

El `.exe` de `public/downloads/` y `dist/` está ignorado por Git. No metas el instalador en una rama normal.

## Build privado actual

Build actual de la app:

```text
CraftCode version 0.0.0-craftcode-202612091927
```

Instalador:

```text
services\craftcode-website\public\downloads\CraftCode-win-x64.exe
```

Portable:

```text
services\craftcode-website\public\downloads\CraftCode-win-x64-portable.zip
```

Hashes verificados:

```text
Instalador SHA-256 102F36B350A6D892E5AD8DEEBF2BD10A3CF4882AB2F6A62B70278482C5968FD2
Portable SHA-256 1055A8F6CCAA663EA5B529FE4EAFF892BA97C0AF735905558D51FBBA5E342098
```

Los dos archivos están ignorados por Git y se copian en `dist\downloads\` durante `npm run build`.

## Despliegue privado

1. Ejecuta `npm run build`.
2. Sube el contenido de `services\craftcode-website\dist` a tu hosting privado.
3. Conserva también las carpetas `downloads`, `assets`, `robots.txt` y los archivos `index.html`, `favicon`, manifiesto y `brand.svg`.
4. No publiques el enlace hasta que la build esté validada.

La web está marcada como `noindex` en `robots.txt` y en el meta `robots`. Eso evita indexación, pero no hace privado el enlace: para privacidad real usa hosting con autenticación o servicio solo local.

## Despliegue en Render

1. Crea un **Static Site** en Render desde este repositorio. Render detectará `render.yaml` en la raíz del proyecto.
2. Usa esta configuración:
   - Build command: `cd services/craftcode-website && npm ci --no-audit --no-fund --workspaces=false && npm run build`
   - Publish directory: `services/craftcode-website/dist`
3. Publica los assets en un host accesible y configura:

```text
CRAFTCODE_DOWNLOAD_URL=https://<host>/CraftCode-win-x64.exe
CRAFTCODE_PORTABLE_URL=https://<host>/CraftCode-win-x64-portable.zip
```

El script descarga esos assets durante el build. Si no hay URL ni binario local, la web muestra un aviso en lugar de un enlace roto.

> El instalador ocupa unos 263 MB y el portable unos 336 MB. GitHub no admite archivos normales de más de 100 MB por archivo; usa GitHub Releases, un bucket externo o Git LFS. No metas los binarios directamente en una rama normal del repositorio.

## Cuenta CraftCode y PCs vinculadas

El panel `/account` administra las PCs vinculadas; `/chatsesion` reúne sus sesiones y conversaciones para consultarlas desde el móvil. Ambos requieren PostgreSQL y el inicio de sesión de Discord; solo se admite a miembros del servidor oficial que tengan el rol Verificado asignado por el bot. En Render configura:

```text
DATABASE_URL=<URL de tu PostgreSQL existente>
MACHINE_TOKEN_ENCRYPTION_KEY=<64 caracteres hexadecimales aleatorios>
DISCORD_CLIENT_ID=<ID de la aplicación OAuth de Discord>
DISCORD_CLIENT_SECRET=<secreto de la aplicación OAuth de Discord>
DISCORD_GUILD_ID=<ID del servidor oficial de CraftCode>
DISCORD_VERIFIED_ROLE_ID=<ID del rol Verificado asignado por el bot>
DISCORD_REDIRECT_URI=https://craftcode-website.onrender.com/
```

En Discord Developer Portal, autoriza exactamente esa URL de callback y permite el scope OAuth `guilds.members.read`, necesario para comprobar el rol. El ID del servidor y el ID del rol deben corresponder al bot de verificación de CraftCode.

Genera la clave localmente, sin publicarla ni enviarla por chat:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Conserva una copia segura de `MACHINE_TOKEN_ENCRYPTION_KEY`: perderla impide descifrar los vínculos guardados y habrá que emparejar de nuevo cada PC. No la rotes mientras haya vínculos activos. El callback de Discord sigue usando `DISCORD_REDIRECT_URI` (la URL raíz ya configurada para la verificación); debe seguir autorizado en Discord Developer Portal. La base de datos crea las tablas de cuenta al iniciar el servicio.

Para probarlo, inicia sesión en `/account`, ejecuta `opencode pair --remote` en una PC y pega el enlace HTTPS de un solo uso. La web consume ese enlace y guarda el token de acceso cifrado; al desvincular una PC, la web borra su copia. La PC debe permanecer encendida y el gateway conectado para que aparezcan sus sesiones.

## Personalización

- Edita `index.html` para cambiar textos y secciones.
- Edita `src/style.css` para ajustar colores y diseño.
- Cambia `public/brand.svg` para sustituir el icono.
- La landing se puede servir estáticamente, pero el inicio de sesión y el panel `/account` requieren el backend Node, Discord OAuth y PostgreSQL.