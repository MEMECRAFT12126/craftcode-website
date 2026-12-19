import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { Pool } from "pg"

const SESSION_AGE = 30 * 24 * 60 * 60
const SESSION_COOKIE = "cc_account_session"
const STATE_COOKIE = "cc_account_state"
const MACHINE_LIMIT = 8
const PAIR_HOST = /(^|\.)opencode\.ai$/i
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS craftcode_account_users (
    discord_id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    avatar TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS craftcode_account_sessions (
    token_hash TEXT PRIMARY KEY,
    discord_id TEXT NOT NULL REFERENCES craftcode_account_users(discord_id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS craftcode_machines (
    id TEXT PRIMARY KEY,
    discord_id TEXT NOT NULL REFERENCES craftcode_account_users(discord_id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    token_ciphertext TEXT NOT NULL,
    token_iv TEXT NOT NULL,
    token_tag TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ,
    UNIQUE(discord_id, base_url)
  );
  CREATE INDEX IF NOT EXISTS craftcode_account_sessions_expiry ON craftcode_account_sessions(expires_at);
  CREATE INDEX IF NOT EXISTS craftcode_machines_owner ON craftcode_machines(discord_id, created_at);
`

export function createAccountService(env = process.env) {
  const baseURL = new URL(env.PUBLIC_BASE_URL ?? "http://localhost:3000")
  const redirectURI = env.DISCORD_ACCOUNT_REDIRECT_URI ?? env.DISCORD_REDIRECT_URI ?? new URL("/", baseURL).href
  const key = /^[0-9a-f]{64}$/i.test(env.MACHINE_TOKEN_ENCRYPTION_KEY ?? "")
    ? Buffer.from(env.MACHINE_TOKEN_ENCRYPTION_KEY, "hex")
    : undefined
  const configured = Boolean(
    env.DATABASE_URL &&
      key &&
      env.DISCORD_CLIENT_ID &&
      env.DISCORD_CLIENT_SECRET &&
      env.DISCORD_GUILD_ID &&
      env.DISCORD_VERIFIED_ROLE_ID &&
      redirectURI &&
      URL.canParse(redirectURI),
  )
  const pool = configured
    ? new Pool({ connectionString: env.DATABASE_URL, max: 5, connectionTimeoutMillis: 5_000 })
    : undefined
  const ready = pool
    ? pool.query(SCHEMA).then(
        () => true,
        (error) => {
          console.error("account database initialization failed", error?.code ?? "unknown")
          return false
        },
      )
    : Promise.resolve(false)
  const config = {
    baseURL,
    redirectURI,
    clientID: env.DISCORD_CLIENT_ID,
    clientSecret: env.DISCORD_CLIENT_SECRET,
    guildID: env.DISCORD_GUILD_ID,
    verifiedRoleID: env.DISCORD_VERIFIED_ROLE_ID,
    key,
    secure: baseURL.protocol === "https:",
  }

  return {
    async handle(input) {
      const route = `${input.method} ${input.url.pathname}`
      const accountState = readCookie(input.headers.cookie, STATE_COOKIE).split(".")[0]
      if (
        route !== "GET /account/login" &&
        route !== "GET /account/callback" &&
        route !== "GET /" &&
        route !== "GET /api/account" &&
        route !== "GET /api/account/status" &&
        route !== "POST /api/account/logout" &&
        route !== "POST /api/machines/link" &&
        !/^GET \/api\/machines\/[^/]+\/sessions\/[^/]+\/messages$/.test(route) &&
        !/^POST \/api\/machines\/[^/]+\/open$/.test(route) &&
        !/^DELETE \/api\/machines\/[^/]+$/.test(route)
      )
        return undefined
      if (
        route === "GET /" &&
        (!input.url.searchParams.has("code") ||
          !accountState ||
          !sameSecret(input.url.searchParams.get("state") ?? "", accountState))
      )
        return undefined
      if (route === "GET /api/account/status") return json(200, { enabled: configured && (await ready) })

      if (!configured) return json(503, { error: "account_not_configured" })
      if (!(await ready)) return json(503, { error: "account_database_unavailable" })

      try {
        if (route === "GET /account/login") return startLogin(config, input.url)
        if (route === "GET /account/callback") return await finishLogin(input, config, pool)
        if (route === "GET /" && input.url.searchParams.has("code") && input.headers.cookie?.includes(`${STATE_COOKIE}=`))
          return await finishLogin(input, config, pool)
        if (route === "GET /api/account") return await accountInfo(input.headers, pool, key)
        if (route === "POST /api/account/logout") return await logout(input, config, pool)
        if (route === "POST /api/machines/link") return await linkMachine(input, config, pool, key)

        const messages = /^GET \/api\/machines\/([^/]+)\/sessions\/([^/]+)\/messages$/.exec(route)
        if (messages) return await sessionMessages(input.headers, messages[1], messages[2], pool, key)

        const remove = /^DELETE \/api\/machines\/([^/]+)$/.exec(route)
        if (remove) return await removeMachine(input, remove[1], config, pool)

        const open = /^POST \/api\/machines\/([^/]+)\/open$/.exec(route)
        if (open) return await openMachine(input, open[1], config, pool, key)
      } catch (error) {
        console.error("account request failed", error?.code ?? error?.name ?? "unknown")
        return json(500, { error: "account_request_failed" })
      }
    },
  }
}

export function hasVerifiedRole(member, roleID) {
  return Array.isArray(member?.roles) && member.roles.includes(roleID)
}

export function parsePairingLink(value) {
  if (typeof value !== "string" || value.length > 2_048) return
  const url = URL.parse(value.trim())
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return
  if (!PAIR_HOST.test(url.hostname)) return
  const code = /^\/auth\/connect\/([A-Za-z0-9_-]+)$/.exec(url.pathname)?.[1]
  if (!code) return
  return { baseURL: url.origin, linkURL: url.href }
}

export function encryptSecret(value, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()])
  return { ciphertext: ciphertext.toString("base64url"), iv: iv.toString("base64url"), tag: cipher.getAuthTag().toString("base64url") }
}

export function decryptSecret(value, key) {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(value.iv, "base64url"))
  decipher.setAuthTag(Buffer.from(value.tag, "base64url"))
  return Buffer.concat([decipher.update(Buffer.from(value.ciphertext, "base64url")), decipher.final()]).toString("utf8")
}

function startLogin(config, url) {
  const state = randomBytes(32).toString("base64url")
  const verifier = randomBytes(32).toString("base64url")
  const next = url.searchParams.get("next") === "/chatsesion" ? "chatsesion" : "account"
  const challenge = createHash("sha256").update(verifier).digest("base64url")
  const authorize = new URL("https://discord.com/oauth2/authorize")
  authorize.search = new URLSearchParams({
    client_id: config.clientID,
    redirect_uri: config.redirectURI,
    response_type: "code",
    scope: "identify guilds.members.read",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  })
  return redirect(authorize.href, {
    "set-cookie": cookie(STATE_COOKIE, `${state}.${verifier}.${next}`, config, { maxAge: 600 }),
  })
}

async function finishLogin(input, config, pool) {
  const stateCookie = readCookie(input.headers.cookie, STATE_COOKIE)
  const state = input.url.searchParams.get("state") ?? ""
  const [expected, verifier, next] = stateCookie.split(".")
  const destination = next === "chatsesion" ? "/chatsesion" : "/account"
  const clearState = expiredCookie(STATE_COOKIE, config)
  if (!expected || !verifier || !sameSecret(state, expected))
    return redirect(`${destination}?error=login_expired`, { "set-cookie": clearState })

  const code = input.url.searchParams.get("code")
  if (!code) return redirect(`${destination}?error=login_cancelled`, { "set-cookie": clearState })

  const tokens = await discordToken(code, verifier, config)
  if (!tokens?.access_token) return redirect(`${destination}?error=login_failed`, { "set-cookie": clearState })
  const response = await fetch("https://discord.com/api/users/@me", {
    headers: { authorization: `Bearer ${tokens.access_token}` },
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) return redirect(`${destination}?error=login_failed`, { "set-cookie": clearState })
  const user = await response.json()
  if (typeof user.id !== "string" || typeof user.username !== "string")
    return redirect(`${destination}?error=login_failed`, { "set-cookie": clearState })

  const memberResponse = await fetch(`https://discord.com/api/users/@me/guilds/${config.guildID}/member`, {
    headers: { authorization: `Bearer ${tokens.access_token}` },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  if (!memberResponse)
    return redirect(`${destination}?error=discord_verification_unavailable`, { "set-cookie": clearState })
  if (!memberResponse.ok)
    return redirect(`${destination}?error=discord_verification_required`, { "set-cookie": clearState })
  const member = await memberResponse.json().catch(() => null)
  if (!member)
    return redirect(`${destination}?error=discord_verification_unavailable`, { "set-cookie": clearState })
  if (!hasVerifiedRole(member, config.verifiedRoleID))
    return redirect(`${destination}?error=discord_verification_required`, { "set-cookie": clearState })

  await pool.query(
    `INSERT INTO craftcode_account_users (discord_id, username, avatar)
     VALUES ($1, $2, $3)
     ON CONFLICT (discord_id) DO UPDATE SET username = EXCLUDED.username, avatar = EXCLUDED.avatar, updated_at = now()`,
    [user.id, user.username, typeof user.avatar === "string" ? user.avatar : null],
  )

  const session = randomBytes(32).toString("base64url")
  await pool.query("DELETE FROM craftcode_account_sessions WHERE expires_at <= now()")
  await pool.query(
    "INSERT INTO craftcode_account_sessions (token_hash, discord_id, expires_at) VALUES ($1, $2, now() + interval '30 days')",
    [hash(session), user.id],
  )

  return redirect(destination, {
    "set-cookie": [
      clearState,
      cookie(SESSION_COOKIE, session, config, { maxAge: SESSION_AGE }),
    ],
  })
}

async function discordToken(code, verifier, config) {
  const body = new URLSearchParams({
    client_id: config.clientID,
    client_secret: config.clientSecret,
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectURI,
    code_verifier: verifier,
  })
  const response = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) return
  return response.json()
}

async function accountInfo(headers, pool, key) {
  const user = await accountUser(headers, pool)
  if (!user) return json(200, { enabled: true, user: null, machines: [] })

  const rows = await pool.query(
    `SELECT id, name, base_url, token_ciphertext, token_iv, token_tag, created_at, last_seen_at
     FROM craftcode_machines WHERE discord_id = $1 ORDER BY created_at DESC`,
    [user.id],
  )
  const machines = await Promise.all(rows.rows.map(async (machine) => {
    try {
      const token = decryptSecret(
        { ciphertext: machine.token_ciphertext, iv: machine.token_iv, tag: machine.token_tag },
        key,
      )
      const response = await remoteFetch(machine.base_url, "/api/session?limit=30", token)
      if (!response.ok) return machineInfo(machine, false, [])
      const result = await response.json()
      const sessions = Array.isArray(result.data)
        ? result.data.filter((session) => typeof session?.id === "string").map((session) => ({
            id: session.id,
            title: typeof session.title === "string" ? session.title : "Sesión nueva",
            created: session.time?.created,
            updated: session.time?.updated,
          }))
        : []
      await pool.query("UPDATE craftcode_machines SET last_seen_at = now() WHERE id = $1", [machine.id])
      return machineInfo(machine, true, sessions)
    } catch {
      return machineInfo(machine, false, [])
    }
  }))

  return json(200, { enabled: true, user: { id: user.id, username: user.username, avatar: user.avatar }, machines })
}

function machineInfo(machine, online, sessions) {
  return {
    id: machine.id,
    name: machine.name,
    online,
    createdAt: machine.created_at,
    lastSeenAt: machine.last_seen_at,
    sessions,
  }
}

async function sessionMessages(headers, machineID, sessionID, pool, key) {
  const user = await accountUser(headers, pool)
  if (!user) return json(401, { error: "login_required" })
  const result = await pool.query(
    "SELECT base_url, token_ciphertext, token_iv, token_tag FROM craftcode_machines WHERE id = $1 AND discord_id = $2",
    [machineID, user.id],
  )
  const machine = result.rows[0]
  if (!machine) return json(404, { error: "machine_not_found" })
  const token = decryptSecret(
    { ciphertext: machine.token_ciphertext, iv: machine.token_iv, tag: machine.token_tag },
    key,
  )
  const response = await remoteFetch(
    machine.base_url,
    `/api/session/${encodeURIComponent(sessionID)}/message?limit=50&order=desc`,
    token,
  )
  if (!response.ok) return json(502, { error: "session_unavailable" })
  const resultBody = await response.json()
  const messages = Array.isArray(resultBody.data)
    ? resultBody.data.flatMap((message) => {
        const text =
          message.type === "user" || message.type === "synthetic"
            ? message.text
            : message.type === "assistant" && Array.isArray(message.content)
              ? message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n")
              : ""
        return typeof text === "string" && text ? [{ id: message.id, role: message.type, text, created: message.time?.created }] : []
      })
    : []
  return json(200, { messages })
}

async function linkMachine(input, config, pool, key) {
  if (!sameOrigin(input.headers, config)) return json(403, { error: "invalid_origin" })
  const user = await accountUser(input.headers, pool)
  if (!user) return json(401, { error: "login_required" })
  if (!input.body || typeof input.body.link !== "string") return json(400, { error: "pairing_link_required" })
  const pairing = parsePairingLink(input.body.link)
  if (!pairing) return json(400, { error: "invalid_pairing_link" })

  const connected = await fetch(pairing.linkURL, {
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  })
  if (!connected.ok) return json(400, { error: "pairing_link_expired_or_unreachable" })
  const paired = await connected.json()
  if (typeof paired.token !== "string" || paired.token.length > 4_096)
    return json(400, { error: "pairing_link_expired_or_unreachable" })

  const server = await remoteFetch(pairing.baseURL, "/api/info", paired.token)
  if (!server.ok) return json(400, { error: "paired_server_unreachable" })
  const info = await server.json()
  const name = typeof input.body.name === "string" ? input.body.name.trim().slice(0, 80) : ""
  const machineName = name || (typeof info.hostname === "string" ? info.hostname.slice(0, 80) : "Mi CraftCode")
  const encrypted = encryptSecret(paired.token, key)
  const id = randomBytes(16).toString("hex")

  const existing = await pool.query("SELECT id FROM craftcode_machines WHERE discord_id = $1 AND base_url = $2", [user.id, pairing.baseURL])
  if (existing.rowCount === 0) {
    const count = await pool.query("SELECT count(*)::int AS count FROM craftcode_machines WHERE discord_id = $1", [user.id])
    if (count.rows[0].count >= MACHINE_LIMIT) return json(409, { error: "machine_limit_reached" })
  }
  await pool.query(
    `INSERT INTO craftcode_machines (id, discord_id, name, base_url, token_ciphertext, token_iv, token_tag)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (discord_id, base_url) DO UPDATE SET
       name = EXCLUDED.name, token_ciphertext = EXCLUDED.token_ciphertext, token_iv = EXCLUDED.token_iv,
       token_tag = EXCLUDED.token_tag, last_seen_at = now()`,
    [id, user.id, machineName, pairing.baseURL, encrypted.ciphertext, encrypted.iv, encrypted.tag],
  )
  return json(201, { ok: true })
}

async function removeMachine(input, id, config, pool) {
  if (!sameOrigin(input.headers, config)) return json(403, { error: "invalid_origin" })
  const user = await accountUser(input.headers, pool)
  if (!user) return json(401, { error: "login_required" })
  const result = await pool.query("DELETE FROM craftcode_machines WHERE id = $1 AND discord_id = $2", [id, user.id])
  return result.rowCount ? json(200, { ok: true }) : json(404, { error: "machine_not_found" })
}

async function openMachine(input, id, config, pool, key) {
  if (!sameOrigin(input.headers, config)) return json(403, { error: "invalid_origin" })
  const user = await accountUser(input.headers, pool)
  if (!user) return json(401, { error: "login_required" })
  const result = await pool.query(
    "SELECT base_url, token_ciphertext, token_iv, token_tag FROM craftcode_machines WHERE id = $1 AND discord_id = $2",
    [id, user.id],
  )
  const machine = result.rows[0]
  if (!machine) return json(404, { error: "machine_not_found" })

  const token = decryptSecret(
    { ciphertext: machine.token_ciphertext, iv: machine.token_iv, tag: machine.token_tag },
    key,
  )
  const response = await remoteFetch(machine.base_url, "/api/pair", token, { method: "POST" })
  if (!response.ok) return json(502, { error: "machine_unavailable" })
  const pairing = await response.json()
  if (typeof pairing.code !== "string") return json(502, { error: "machine_unavailable" })
  return json(200, { url: new URL(`/auth/connect/${encodeURIComponent(pairing.code)}`, machine.base_url).href })
}

async function logout(input, config, pool) {
  if (!sameOrigin(input.headers, config)) return json(403, { error: "invalid_origin" })
  const session = readCookie(input.headers.cookie, SESSION_COOKIE)
  if (session) await pool.query("DELETE FROM craftcode_account_sessions WHERE token_hash = $1", [hash(session)])
  return json(200, { ok: true }, { "set-cookie": expiredCookie(SESSION_COOKIE, config) })
}

async function accountUser(headers, pool) {
  const session = readCookie(headers.cookie, SESSION_COOKIE)
  if (!session) return
  const result = await pool.query(
    `SELECT users.discord_id AS id, users.username, users.avatar
     FROM craftcode_account_sessions AS sessions
     JOIN craftcode_account_users AS users ON users.discord_id = sessions.discord_id
     WHERE sessions.token_hash = $1 AND sessions.expires_at > now()`,
    [hash(session)],
  )
  return result.rows[0]
}

async function remoteFetch(baseURL, pathname, token, options = {}) {
  return fetch(new URL(pathname, baseURL), {
    ...options,
    headers: {
      accept: "application/json",
      authorization: `Basic ${Buffer.from(`opencode:${token}`).toString("base64")}`,
      ...options.headers,
    },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  })
}

function sameOrigin(headers, config) {
  const origin = headers.origin
  return typeof origin === "string" && origin === config.baseURL.origin
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex")
}

function sameSecret(actual, expected) {
  const left = Buffer.from(actual)
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

function readCookie(header, name) {
  if (typeof header !== "string") return ""
  for (const part of header.split(";")) {
    const [key, ...value] = part.trim().split("=")
    if (key === name) return value.join("=")
  }
  return ""
}

function cookie(name, value, config, options = {}) {
  return [
    `${name}=${encodeURIComponent(value)}`,
    "HttpOnly",
    "SameSite=Lax",
    `Path=${options.path ?? "/"}`,
    ...(config.secure ? ["Secure"] : []),
    `Max-Age=${options.maxAge ?? SESSION_AGE}`,
  ].join("; ")
}

function expiredCookie(name, config, path = "/") {
  return cookie(name, "", config, { maxAge: 0, path })
}

function redirect(location, headers = {}) {
  return { status: 302, headers: { location, "cache-control": "no-store", ...headers }, body: "" }
}

function json(status, value, headers = {}) {
  return {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
    body: JSON.stringify(value),
  }
}
