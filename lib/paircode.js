// cr: Abdul MD
// lib/paircode.js — Fast & Reliable 8-char Pairing Code Requester (Custom Code + Safe Official Fallback)
'use strict'

const DEFAULT_CODE = 'ABDULMD1'

function customCode() {
  const raw = String(process.env.PAIRING_CODE || global.pairingCode || DEFAULT_CODE).trim().toUpperCase()
  if (raw === 'RANDOM' || raw === 'OFF' || raw === 'NONE' || raw === '') return null
  return /^[A-Z0-9]{8}$/.test(raw) ? raw : null
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function isWsOpen(sock) {
  const ws = sock?.ws
  if (!ws) return false
  if (ws.isOpen === true) return true
  const rs = ws.readyState ?? ws.socket?.readyState ?? ws._ws?.readyState
  return rs === 1
}

async function waitForSocketOpen(sock, timeoutMs = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (isWsOpen(sock)) {
      await sleep(900)
      return true
    }
    await sleep(200)
  }
  return false
}

async function callPair(sock, cleanPhone, custom) {
  const fn = () => (custom ? sock.requestPairingCode(cleanPhone, custom) : sock.requestPairingCode(cleanPhone))
  return Promise.race([
    fn(),
    new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('Pairing code request timed out'), { code: 'TIMEOUT' })), 22000))
  ])
}

async function requestCode(sock, phone, log = () => {}) {
  const cleanPhone = String(phone || '').replace(/\D/g, '')
  if (cleanPhone.length < 10 || cleanPhone.length > 15) {
    throw Object.assign(new Error('Invalid phone number for pairing'), { code: 'INVALID_NUMBER' })
  }
  if (typeof sock?.requestPairingCode !== 'function') {
    throw Object.assign(new Error('Baileys socket does not support requestPairingCode'), { code: 'UNSUPPORTED' })
  }

  await waitForSocketOpen(sock, 14000)

  const custom = customCode()
  let lastErr = null

  // 1) Try custom 8-char code first ONLY if configured (e.g. ABDULMD1)
  if (custom) {
    try {
      const code = await callPair(sock, cleanPhone, custom)
      if (code) return { code: String(code).replace(/[^A-Za-z0-9]/g, ''), custom: true }
    } catch (err) {
      lastErr = err
      const msg = err?.message || String(err)
      log(`custom code (${custom}) failed (${msg}), falling back to official random code`)
      if (/connection closed|stream errored|logged out|401|428/i.test(msg)) {
        throw Object.assign(new Error(msg), { code: 'CONNECTION_CLOSED' })
      }
      await sleep(800)
    }
  }

  // 2) Official random WhatsApp pairing code (up to 2 attempts)
  for (let i = 1; i <= 2; i++) {
    try {
      const code = await callPair(sock, cleanPhone, null)
      if (code) return { code: String(code).replace(/[^A-Za-z0-9]/g, ''), custom: false }
    } catch (err) {
      lastErr = err
      const msg = err?.message || String(err)
      log(`random code attempt ${i} failed: ${msg}`)
      if (/connection closed|stream errored|logged out|401|428/i.test(msg)) {
        throw Object.assign(new Error(msg), { code: 'CONNECTION_CLOSED' })
      }
      if (i < 2) await sleep(1200 * i)
    }
  }

  throw lastErr || Object.assign(new Error('Pairing code request failed'), { code: 'WA_REJECTED' })
}

module.exports = { requestCode, customCode, DEFAULT_CODE, waitForSocketOpen, isWsOpen }
