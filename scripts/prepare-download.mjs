import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const dir = path.dirname(fileURLToPath(import.meta.url))
const downloads = path.resolve(dir, "../public/downloads")
const installer = path.join(downloads, "CraftCode-win-x64.exe")
const portable = path.join(downloads, "CraftCode-win-x64-portable.zip")
const installerSource = process.env.CRAFTCODE_DOWNLOAD_URL
const portableSource = process.env.CRAFTCODE_PORTABLE_URL

await mkdir(downloads, { recursive: true })

async function download(source, file, label) {
  console.log(`Downloading ${label} from ${source}`)
  const response = await fetch(source, { redirect: "follow" })
  if (!response.ok) throw new Error(`${label} download failed: ${response.status} ${response.statusText}`)

  const bytes = await response.arrayBuffer()
  if (bytes.byteLength < 50_000_000) throw new Error(`${label} download is unexpectedly small; check ${label.replace(" ", "_").toUpperCase()}_URL`)

  await writeFile(file, Buffer.from(bytes))
}

if (installerSource) await download(installerSource, installer, "the CraftCode installer")
if (portableSource) await download(portableSource, portable, "the CraftCode portable build")

async function sha256(file) {
  const hash = createHash("sha256")

  for await (const chunk of createReadStream(file, { highWaterMark: 1024 * 1024 })) hash.update(chunk)

  return hash.digest("hex")
}

const hasInstaller = existsSync(installer)
const hasPortable = existsSync(portable)
const RELEASE_BASE = "https://github.com/MEMECRAFT12126/CraftCode/releases/download/craftcode-auto"
// A public URL is required so the download buttons resolve; env vars override, the GitHub
// release is the default because the installers are published there.
const publicInstallerUrl =
  process.env.CRAFTCODE_PUBLIC_DOWNLOAD_URL || `${RELEASE_BASE}/craftcode-desktop-win-x64.exe`
const publicPortableUrl =
  process.env.CRAFTCODE_PUBLIC_PORTABLE_URL || `${RELEASE_BASE}/craftcode-desktop-win-x64-portable.zip`

// The artifacts live in the GitHub release, so a Render build normally has nothing local to
// hash. Allow the release's published hash to be supplied instead of downloading 600 MB on
// every deploy just to compute it.
const installerSha = process.env.CRAFTCODE_DOWNLOAD_SHA256
const portableSha = process.env.CRAFTCODE_PORTABLE_SHA256

const manifest = {
  available: hasInstaller || !!publicInstallerUrl,
  url: publicInstallerUrl ?? (hasInstaller ? "/downloads/CraftCode-win-x64.exe" : undefined),
  portableAvailable: hasPortable || !!publicPortableUrl,
  portableUrl: publicPortableUrl ?? (hasPortable ? "/downloads/CraftCode-win-x64-portable.zip" : undefined),
  installerSha256: hasInstaller ? await sha256(installer) : installerSha || undefined,
  portableSha256: hasPortable ? await sha256(portable) : portableSha || undefined,
}

await writeFile(path.join(downloads, "available.json"), `${JSON.stringify(manifest, null, 2)}\n`)

if (manifest.installerSha256) console.log(`CraftCode installer is ready with SHA-256 ${manifest.installerSha256}`)
if (manifest.portableSha256) console.log(`CraftCode portable build is ready with SHA-256 ${manifest.portableSha256}`)
if (!manifest.available && !manifest.portableAvailable)
  console.log("No local download found; set CRAFTCODE_DOWNLOAD_URL or CRAFTCODE_PORTABLE_URL before deploying")