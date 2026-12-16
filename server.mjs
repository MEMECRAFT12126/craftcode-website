// CraftCode website: serves the built landing page and answers the Discord verification callback.
//
// Discord sends users back to `/` with `?code=...&state=...`. This process exchanges the
// code for a token, reads the account id and grants the "Verificado" role, so a single
// "authorize" click is the whole verification. Everything runs without extra dependencies
// so Render can start it with `node server.mjs`.

import { createServer } from "node:http"
import { readFile, stat } from "node:fs/promises"
import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"

const here = fileURLToPath(new URL(".", import.meta.url))
const dist = path.join(here, "dist")

// Non-secret values carry a default so the service works even when Render did not
// apply render.yaml (a service created by hand, not from the blueprint). They are all
// public identifiers: they travel in the authorize URL and in the guild's role list.
const CLIENT_ID = process.env.DISCORD_CLIENT_ID ?? "1582052031005204603"
const GUILD_ID = process.env.DISCORD_GUILD_ID ?? "1582045372056997930"
const VERIFIED_ROLE_ID = process.env.DISCORD_VERIFIED_ROLE_ID ?? "1582603481397723216"
const REDIRECT_URI =
  process.env.DISCORD_REDIRECT_URI ?? "https://craftcode-website.onrender.com/"
// These two are secrets and never defaulted: without them verification stays off
// instead of running with a half-configured account.
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET
const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN
const STATE_COOKIE = "cc_verify_state"
const STATE_MAX_AGE = 600

const configured = Boolean(CLIENT_ID && CLIENT_SECRET && BOT_TOKEN && GUILD_ID && VERIFIED_ROLE_ID)

const MIME = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".ico", "image/x-icon"],
  [".webmanifest", "application/manifest+json"],
  [".zip", "application/zip"],
  [".exe", "application/octet-stream"],
  [".woff2", "font/woff2"],
  [".ttf", "font/ttf"],
])

function readCookie(header, name) {
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=")
    if (key === name) return decodeURIComponent(rest.join("="))
  }
  return ""
}

function stateCookie(value) {
  const secure = REDIRECT_URI.startsWith("https://")
  return `${STATE_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/${
    secure ? "; Secure" : ""
  }; Max-Age=${STATE_MAX_AGE}`
}

function html(title, body, status = 200) {
  const page = `<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} - CraftCode</title>
<style>
 :root{color-scheme:dark}
 body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d10;color:#e6e8eb;
      font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px}
 .card{max-width:32rem;text-align:center;border:1px solid #1f2429;border-radius:16px;padding:40px 32px;background:#11151a}
 .mark{font-size:44px;line-height:1}
 h1{margin:16px 0 8px;font-size:22px}
 p{margin:0;color:#9aa4ae}
 a{color:#2ecc71;text-decoration:none;font-weight:600}
</style>
<body><div class="card"><div class="mark">${body.mark}</div><h1>${title}</h1><p>${body.text}</p></div>`
  return { status, page }
}

async function sendDiscordExchange(code) {
  const body = new URLSearchParams({
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
  })
  const response = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  })
  if (!response.ok) {
    const detail = await response.text()
    return { ok: false, detail: `token exchange failed (${response.status})` , raw: detail }
  }
  const token = await response.json()

  const me = await fetch("https://discord.com/api/users/@me", {
    headers: { Authorization: `Bearer ${token.access_token}` },
  })
  if (!me.ok) return { ok: false, detail: `could not read the account (${me.status})` }
  const user = await me.json()

  const grant = await fetch(
    `https://discord.com/api/guilds/${GUILD_ID}/members/${user.id}/roles/${VERIFIED_ROLE_ID}`,
    { method: "PUT", headers: { Authorization: `Bot ${BOT_TOKEN}` } },
  )
  if (grant.status === 204) {
    await joinNetwork(token.access_token, user.id)
    return { ok: true, user }
  }
  if (grant.status === 404) return { ok: false, user, detail: "not a member of this server yet" }
  return { ok: false, user, detail: `could not assign the role (${grant.status})` }
}

// Adds the verified user to the other servers of the network. The bot must already be in
// each guild with Manage Server; a guild that refuses the join is skipped instead of
// failing a verification that already succeeded.
const NETWORK_GUILDS = (process.env.DISCORD_NETWORK_GUILDS ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean)

async function joinNetwork(accessToken, userId) {
  for (const guildId of NETWORK_GUILDS) {
    try {
      await fetch(`https://discord.com/api/guilds/${guildId}/members/${userId}`, {
        method: "PUT",
        headers: { Authorization: `Bot ${BOT_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ access_token: accessToken }),
      })
    } catch {
      continue
    }
  }
}

function handleVerify(url, headers) {
  if (!configured) {
    return {
      ...html("Verificación no configurada", {
        mark: "⚠️",
        text: 'Faltan las variables de entorno de Discord en Render. Añade <a href="#">DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_BOT_TOKEN, DISCORD_GUILD_ID y DISCORD_VERIFIED_ROLE_ID</a>.',
      }, 503),
      headers: { "content-type": "text/html; charset=utf-8" },
    }
  }

  const code = url.searchParams.get("code")
  const state = url.searchParams.get("state")
  const expected = readCookie(headers.cookie ?? "", STATE_COOKIE)

  if (!code || !state || !expected) {
    return {
      ...html("Enlace incompleto", { mark: "🔗", text: "Vuelve a pulsar el botón de verificación en el servidor de Discord." }, 400),
      headers: { "content-type": "text/html; charset=utf-8", "set-cookie": `${STATE_COOKIE}=; HttpOnly; Max-Age=0` },
    }
  }

  const matches =
    state.length === expected.length &&
    timingSafeEqual(Buffer.from(state), Buffer.from(expected))
  if (!matches) {
    return {
      ...html("Verificación caducada", { mark: "⏳", text: "El enlace expiró o se abrió en otra pestaña. Vulve a pulsar el botón." }, 400),
      headers: { "content-type": "text/html; charset=utf-8", "set-cookie": `${STATE_COOKIE}=; HttpOnly; Max-Age=0` },
    }
  }

  return {
    pending: true,
    headers: { "content-type": "text/html; charset=utf-8", "set-cookie": `${STATE_COOKIE}=; HttpOnly; Max-Age=0` },
  }
}

function handleStart(headers) {
  const state = randomBytes(16).toString("hex")
  const authorize = new URL("https://discord.com/oauth2/authorize")
  authorize.search = new URLSearchParams({
    client_id: CLIENT_ID ?? "",
    response_type: "code",
    // identify grants the role; guilds.join lets the bot add the user to the other
    // servers of the network once DISCORD_NETWORK_GUILDS lists their ids.
    scope: "identify guilds.join guilds",
    state,
    redirect_uri: REDIRECT_URI,
    prompt: "none",
  })
  return {
    status: 302,
    headers: { location: authorize.toString(), "set-cookie": stateCookie(state) },
  }
}

async function serveStatic(pathname) {
  const safe = path.normalize(pathname).replace(/^(\.\.[/\\])+/, "")
  const target = path.join(dist, safe)
  if (!target.startsWith(dist)) return null
  try {
    const info = await stat(target)
    if (info.isDirectory()) return null
    const body = await readFile(target)
    return {
      status: 200,
      headers: {
        "content-type": MIME.get(path.extname(target).toLowerCase()) ?? "application/octet-stream",
        "content-length": String(body.length),
      },
      body,
    }
  } catch {
    return null
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost")

  if (url.pathname === "/verify/start") {
    const started = handleStart(request.headers)
    response.writeHead(started.status, started.headers)
    response.end()
    return
  }

  if (url.pathname === "/" && url.searchParams.has("code")) {
    const result = handleVerify(url, request.headers)
    if (!result.pending) {
      response.writeHead(result.status, result.headers)
      response.end(result.page)
      return
    }
    const outcome = await sendDiscordExchange(url.searchParams.get("code"))
    const settled = outcome.ok
      ? html("Verificado", {
          mark: "✅",
          text: `Listo${outcome.user?.username ? `, <b>${outcome.user.username}</b>` : ""}. Ya puedes volver a Discord: los canales de CraftCode están desbloqueados. Usa <b>/key</b> para recibir tu clave.`,
        })
      : html("No se pudo verificar", {
          mark: "❌",
          text: `${outcome.detail}. Entra al servidor de Discord y vuelve a pulsar el botón de verificación.`,
        }, 502)
    response.writeHead(settled.status, { ...result.headers, ...settled.headers })
    response.end(settled.page)
    return
  }

  const file = await serveStatic(url.pathname === "/" ? "/index.html" : url.pathname)
  if (file) {
    response.writeHead(file.status, file.headers)
    response.end(file.body)
    return
  }
  response.writeHead(404, { "content-type": "text/html; charset=utf-8" })
  response.end(page_404())
})

function page_404() {
  return html("No encontrado", { mark: "🔍", text: 'Esa pagina no existe. Vuelve al <a href="/">inicio</a>.' }, 404).page
}

const port = Number(process.env.PORT ?? 3000)
server.listen(port, () => {
  console.log(`craftcode-website listening on ${port}`)
  if (!configured) console.log("Discord verification is off: missing environment variables")
})