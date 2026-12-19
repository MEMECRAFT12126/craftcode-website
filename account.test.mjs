import assert from "node:assert/strict"
import { test } from "node:test"
import { createAccountService, decryptSecret, encryptSecret, hasVerifiedRole, parsePairingLink } from "./account.mjs"

test("only Discord members with CraftCode's verification role can use the account", () => {
  assert.equal(hasVerifiedRole({ roles: ["verified", "member"] }, "verified"), true)
  assert.equal(hasVerifiedRole({ roles: ["member"] }, "verified"), false)
  assert.equal(hasVerifiedRole({}, "verified"), false)
})

test("pairing links accept only HTTPS OpenCode tunnel links", () => {
  assert.deepEqual(parsePairingLink("https://pc.opencode.ai/auth/connect/one_time-code_123"), {
    baseURL: "https://pc.opencode.ai",
    linkURL: "https://pc.opencode.ai/auth/connect/one_time-code_123",
  })
  assert.equal(parsePairingLink("http://pc.opencode.ai/auth/connect/code"), undefined)
  assert.equal(parsePairingLink("https://pc.opencode.ai.evil.test/auth/connect/code"), undefined)
  assert.equal(parsePairingLink("https://user@pc.opencode.ai/auth/connect/code"), undefined)
  assert.equal(parsePairingLink("https://pc.opencode.ai/auth/connect/code?next=https://evil.test"), undefined)
  assert.equal(parsePairingLink("https://pc.opencode.ai/api/session"), undefined)
})

test("machine credentials are encrypted and authenticated", () => {
  const key = Buffer.alloc(32, 7)
  const encrypted = encryptSecret("short-lived session token", key)

  assert.notEqual(encrypted.ciphertext, "short-lived session token")
  assert.equal(decryptSecret(encrypted, key), "short-lived session token")
  assert.throws(() => decryptSecret(encrypted, Buffer.alloc(32, 8)))
})

test("account routes stay disabled until persistent secrets are configured", async () => {
  const account = createAccountService({ PUBLIC_BASE_URL: "https://craftcode-website.onrender.com" })
  const result = await account.handle({
    method: "GET",
    url: new URL("https://craftcode-website.onrender.com/api/account/status"),
    headers: {},
  })

  assert.equal(result.status, 200)
  assert.deepEqual(JSON.parse(result.body), { enabled: false })
})
