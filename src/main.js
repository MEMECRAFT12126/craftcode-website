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
  status.textContent = "La descarga no está disponible en este deploy privado."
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

    if (data.available && data.portableAvailable) status.textContent = "Descarga privada · Instalador y versión portable listos"
    else if (data.available) status.textContent = "Descarga privada · Instalador listo"
    else if (data.portableAvailable) status.textContent = "Descarga privada · Versión portable lista"
  } catch {
    disableInstaller()
    hidePortable()
  }
}

preventDisabled(installerButton)
preventDisabled(portableButton)
void prepareDownload()