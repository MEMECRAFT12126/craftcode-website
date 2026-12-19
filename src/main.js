const menuButton = document.querySelector(".menu-toggle")
const navigation = document.querySelector("#main-nav")

menuButton?.addEventListener("click", () => {
  const open = navigation?.classList.toggle("open")
  menuButton.setAttribute("aria-expanded", String(Boolean(open)))
  menuButton.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú")
})

navigation?.querySelectorAll("a").forEach((link) =>
  link.addEventListener("click", () => {
    navigation.classList.remove("open")
    menuButton?.setAttribute("aria-expanded", "false")
    menuButton?.setAttribute("aria-label", "Abrir menú")
  }),
)

document.querySelector("#year").textContent = String(new Date().getFullYear())

const installerButton = document.querySelector("#download-button")
const portableButton = document.querySelector("#portable-button")
const status = document.querySelector("#download-status")
const checksums = document.querySelector("#download-checksums")
const installerFallback = __CRAFTCODE_DOWNLOAD_URL__
const portableFallback = __CRAFTCODE_PORTABLE_URL__

function preventDisabled(button) {
  button?.addEventListener("click", (event) => {
    if (button.getAttribute("aria-disabled") === "true") event.preventDefault()
  })
}

function disableInstaller() {
  if (!installerButton || !status) return
  installerButton.setAttribute("aria-disabled", "true")
  installerButton.removeAttribute("download")
  installerButton.href = "#descargar"
  status.textContent = "La descarga no está disponible en este momento."
}

function hidePortable() {
  if (portableButton) portableButton.hidden = true
}

function showChecksum(label, hash) {
  if (!checksums || !hash) return
  const line = document.createElement("p")
  line.textContent = `${label} · SHA-256 ${hash}`
  checksums.append(line)
}

async function prepareDownload() {
  if (!installerButton || !status) return

  installerButton.href = installerFallback
  portableButton.href = portableFallback

  try {
    const response = await fetch("/downloads/available.json", { cache: "no-store" })
    if (!response.ok) {
      disableInstaller()
      hidePortable()
      return
    }

    const data = await response.json()
    if (!data.available) {
      disableInstaller()
    } else {
      installerButton.href = data.url || installerFallback
      installerButton.removeAttribute("aria-disabled")
    }

    if (data.portableAvailable && data.portableUrl) {
      portableButton.href = data.portableUrl
      portableButton.removeAttribute("aria-disabled")
      portableButton.hidden = false
    } else {
      hidePortable()
    }

    if (checksums) {
      checksums.replaceChildren()
      showChecksum("Instalador", data.installerSha256)
      showChecksum("Portable", data.portableSha256)
    }

    if (data.available && data.portableAvailable) status.textContent = "Descarga · Instalador y versión portable listos"
    else if (data.available) status.textContent = "Descarga · Instalador listo"
    else if (data.portableAvailable) status.textContent = "Descarga · Versión portable lista"
  } catch {
    disableInstaller()
    hidePortable()
  }
}

preventDisabled(installerButton)
preventDisabled(portableButton)

const accountPage = location.pathname === "/account" || location.pathname === "/account/"
const chatsesionPage = location.pathname === "/chatsesion" || location.pathname === "/chatsesion/"
const accountNav = document.querySelector("#account-nav")
const chatsesionNav = document.querySelector("#chatsesion-nav")
const accountCTA = document.querySelector("#account-cta")
const accountStatus = document.querySelector("#account-status")
const chatsesionStatus = document.querySelector("#chatsesion-status")
const currentStatus = chatsesionPage ? chatsesionStatus : accountStatus
const accountSignedOut = document.querySelector("#account-signed-out")
const accountSignedIn = document.querySelector("#account-signed-in")
const chatsesionSignedOut = document.querySelector("#chatsesion-signed-out")
const chatsesionSignedIn = document.querySelector("#chatsesion-signed-in")
const accountUserName = document.querySelector("#account-user-name")
const chatsesionUserName = document.querySelector("#chatsesion-user-name")
const machineList = document.querySelector("#machine-list")
const chatsesionMachineList = document.querySelector("#chatsesion-machine-list")
const machineForm = document.querySelector("#machine-form")
const machineFormStatus = document.querySelector("#machine-form-status")

function accountMessage(error) {
  return {
    account_not_configured: "El panel de cuentas aún no está configurado en el servidor.",
    login_expired: "El inicio de sesión venció. Inténtalo otra vez.",
    login_cancelled: "Cancelaste el inicio de sesión con Discord.",
    login_failed: "Discord no pudo completar el inicio de sesión. Inténtalo otra vez.",
    discord_verification_required: "Únete al Discord oficial de CraftCode y completa la verificación con el bot para acceder.",
    discord_verification_unavailable: "No se pudo comprobar tu rol de Discord. Inténtalo otra vez más tarde.",
    account_database_unavailable: "No se pudo conectar con la base de datos. Inténtalo más tarde.",
    login_required: "Tu sesión expiró. Inicia sesión otra vez.",
    pairing_link_required: "Pega el enlace de emparejamiento que muestra CraftCode.",
    invalid_pairing_link: "El enlace debe ser HTTPS y venir de `opencode pair --remote`.",
    pairing_link_expired_or_unreachable: "El enlace venció o la PC no está disponible. Genera uno nuevo con `opencode pair --remote`.",
    paired_server_unreachable: "No se pudo verificar el servidor de CraftCode después de emparejar.",
    machine_limit_reached: "Alcanzaste el máximo de PCs vinculadas a esta cuenta.",
    machine_unavailable: "La PC está desconectada o no se pudo abrir un enlace nuevo.",
    session_unavailable: "No se pudo cargar esta conversación; comprueba que la PC siga conectada.",
  }[error] || "No se pudo completar la solicitud. Inténtalo de nuevo."
}

function setAccountStatus(target, text, error = false) {
  if (!target) return
  target.textContent = text
  target.dataset.state = error ? "error" : ""
}

async function accountRequest(path, options) {
  const response = await fetch(path, { credentials: "same-origin", ...options })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || "request_failed")
  return data
}

async function showAccountNavigation() {
  const response = await fetch("/api/account/status", { cache: "no-store" }).catch(() => null)
  if (!response?.ok) return
  const data = await response.json().catch(() => ({}))
  if (!data.enabled) return
  if (accountNav) accountNav.hidden = false
  if (chatsesionNav) chatsesionNav.hidden = false
  if (accountCTA) accountCTA.hidden = false
}

function formatDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "Fecha no disponible" : date.toLocaleString()
}

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

async function openMachine(machine) {
  try {
    const result = await accountRequest(`/api/machines/${encodeURIComponent(machine.id)}/open`, { method: "POST" })
    location.assign(result.url)
  } catch (error) {
    setAccountStatus(currentStatus, accountMessage(error.message), true)
  }
}

async function unlinkMachine(machine) {
  if (!window.confirm(`¿Desvincular ${machine.name} de tu cuenta?`)) return
  try {
    await accountRequest(`/api/machines/${encodeURIComponent(machine.id)}`, { method: "DELETE" })
    await loadAccount()
  } catch (error) {
    setAccountStatus(currentStatus, accountMessage(error.message), true)
  }
}

async function loadConversation(machine, session, panel, button) {
  if (button.getAttribute("aria-busy") === "true") return
  button.setAttribute("aria-busy", "true")
  button.textContent = "Cargando…"
  try {
    const result = await accountRequest(
      `/api/machines/${encodeURIComponent(machine.id)}/sessions/${encodeURIComponent(session.id)}/messages`,
      { cache: "no-store" },
    )
    panel.replaceChildren()
    for (const message of result.messages.toReversed()) {
      panel.append(element("p", "session-message", message.text))
      panel.lastElementChild.dataset.role = message.role
    }
    if (!result.messages.length) panel.append(element("p", "account-empty", "Esta sesión todavía no tiene mensajes de texto."))
    panel.hidden = false
    button.textContent = "Cerrar conversación"
  } catch (error) {
    setAccountStatus(currentStatus, accountMessage(error.message), true)
  } finally {
    button.removeAttribute("aria-busy")
    button.textContent = panel.hidden ? "Abrir conversación" : "Cerrar conversación"
  }
}

function renderMachines(machines, target, showSessions) {
  target.replaceChildren()
  if (!machines.length) {
    target.append(
      element(
        "p",
        "account-empty",
        showSessions
          ? "Aún no hay sesiones. Vincula una PC desde Mi cuenta para empezar."
          : "Aún no hay PCs vinculadas. Ejecuta `opencode pair --remote` en una PC y pega su enlace arriba.",
      ),
    )
    return
  }

  for (const machine of machines) {
    const card = element("article", "machine-card")
    const header = element("header", "machine-card-header")
    const identity = element("div")
    identity.append(element("h4", "", machine.name))
    const state = element("p", "machine-state", machine.online ? "Conectada" : "Desconectada")
    state.dataset.online = String(machine.online)
    identity.append(state)
    const actions = element("div", "machine-card-actions")
    const open = element("button", "button button-primary", "Abrir CraftCode")
    open.type = "button"
    open.addEventListener("click", () => void openMachine(machine))
    actions.append(open)
    if (!showSessions) {
      const remove = element("button", "button button-quiet", "Desvincular")
      remove.type = "button"
      remove.addEventListener("click", () => void unlinkMachine(machine))
      actions.append(remove)
    }
    header.append(identity, actions)
    card.append(header)

    if (!showSessions) {
      target.append(card)
      continue
    }

    const section = element("section", "machine-sessions")
    section.append(element("h5", "", `Sesiones · ${machine.sessions.length}`))
    if (!machine.sessions.length) {
      section.append(element("p", "account-empty", machine.online ? "No hay sesiones en esta PC." : "Las sesiones aparecerán cuando la PC vuelva a conectarse."))
    } else {
      const list = element("div", "machine-session-list")
      for (const session of machine.sessions) {
        const row = element("article", "machine-session")
        const details = element("div")
        details.append(element("h6", "", session.title))
        details.append(element("p", "", `Actualizada · ${formatDate(session.updated || session.created)}`))
        const openConversation = element("button", "button button-quiet", "Abrir conversación")
        openConversation.type = "button"
        const conversation = element("div", "session-conversation")
        conversation.hidden = true
        openConversation.addEventListener("click", () => {
          if (!conversation.hidden) {
            conversation.hidden = true
            openConversation.textContent = "Abrir conversación"
            return
          }
          void loadConversation(machine, session, conversation, openConversation)
        })
        row.append(details, openConversation)
        list.append(row, conversation)
      }
      section.append(list)
    }
    card.append(section)
    target.append(card)
  }
}

async function loadAccount() {
  setAccountStatus(currentStatus, chatsesionPage ? "Cargando sesiones…" : "Cargando PCs vinculadas…")
  const signedOut = chatsesionPage ? chatsesionSignedOut : accountSignedOut
  const signedIn = chatsesionPage ? chatsesionSignedIn : accountSignedIn
  try {
    const availability = await accountRequest("/api/account/status", { cache: "no-store" })
    if (!availability.enabled) {
      signedOut.hidden = true
      signedIn.hidden = true
      setAccountStatus(currentStatus, "El panel de cuentas aún no está configurado.", true)
      return
    }
    const result = await accountRequest("/api/account", { cache: "no-store" })
    if (!result.user) {
      signedOut.hidden = false
      signedIn.hidden = true
      const failure = new URLSearchParams(location.search).get("error")
      setAccountStatus(currentStatus, failure ? accountMessage(failure) : "", Boolean(failure))
      if (failure) history.replaceState(null, "", location.pathname)
      return
    }
    signedOut.hidden = true
    signedIn.hidden = false
    const userName = chatsesionPage ? chatsesionUserName : accountUserName
    userName.textContent = result.user.username
    setAccountStatus(currentStatus, "")
    renderMachines(result.machines, chatsesionPage ? chatsesionMachineList : machineList, chatsesionPage)
  } catch (error) {
    setAccountStatus(currentStatus, accountMessage(error.message), true)
  }
}

machineForm?.addEventListener("submit", async (event) => {
  event.preventDefault()
  const button = machineForm.querySelector('button[type="submit"]')
  const link = machineForm.elements.link.value.trim()
  if (button.getAttribute("aria-busy") === "true") return
  button.setAttribute("aria-busy", "true")
  button.textContent = "Vinculando…"
  setAccountStatus(machineFormStatus, "Vinculando PC…")
  try {
    await accountRequest("/api/machines/link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ link }),
    })
    machineForm.reset()
    setAccountStatus(machineFormStatus, "PC vinculada. Ya puedes ver sus sesiones.")
    await loadAccount()
  } catch (error) {
    setAccountStatus(machineFormStatus, accountMessage(error.message), true)
  } finally {
    button.removeAttribute("aria-busy")
    button.textContent = "Vincular PC"
  }
})

document.querySelectorAll("#account-logout, #chatsesion-logout").forEach((button) =>
  button.addEventListener("click", async () => {
    try {
      await accountRequest("/api/account/logout", { method: "POST" })
      await loadAccount()
    } catch (error) {
      setAccountStatus(currentStatus, accountMessage(error.message), true)
    }
  }),
)

document.querySelectorAll("#account-refresh, #chatsesion-refresh").forEach((button) =>
  button.addEventListener("click", () => void loadAccount()),
)

if (accountPage || chatsesionPage) {
  const activeSection = chatsesionPage ? "chatsesion-page" : "account-page"
  document.querySelectorAll("#contenido > section").forEach((section) => {
    section.hidden = section.id !== activeSection
  })
  document.title = chatsesionPage ? "Chats/Sesiones · CraftCode" : "Mi cuenta · CraftCode"
  void loadAccount()
}

void showAccountNavigation()
void prepareDownload()