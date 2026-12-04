// cr: Abdul MD
// lib/subbot.js — Dynamic Multi-Device Server Manager (Create / Edit / Delete, 0 to 50 Slots Per Server)
// Persistent server registry stored in DATA_DIR/database/servers.json, strict per-server auth folders,
// real connected slot tracking, auto-assignment, backoff reconnects, and stale-creds cleanup.
'use strict'

const fs = require('fs')
const path = require('path')
const pino = require('pino')
const QRCode = require('qrcode')
const config = require('../config.js')
const referral = require('./referral.js')
const forcejoin = require('./forcejoin.js')
const paircode = require('./paircode.js')
const pairverify = require('./pairverify.js')
const speedcache = require('./speedcache.js')
const jstore = require('./jstore.js')

const SESSIONS_ROOT = config.resolveDataPath('sessions')
const LEGACY_SUBBOTS_ROOT = path.join(SESSIONS_ROOT, 'subbots')
const silentLogger = pino({ level: 'silent' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const MIN_SLOTS = 0
const MAX_SLOTS = 50
const MAX_SLOTS_PER_SERVER = MAX_SLOTS

const DEFAULT_SERVERS = Array.from({ length: 10 }, (_, idx) => ({
  id: idx + 1,
  name: `Server ${idx + 1}`,
  region: 'Global',
  maxSlots: MAX_SLOTS,
  enabled: true,
  createdAt: Date.now()
}))

const serverStore = jstore.open('servers', {
  nextId: 11,
  list: DEFAULT_SERVERS
})

if (!Array.isArray(serverStore.data.list)) {
  serverStore.data.list = DEFAULT_SERVERS.slice()
  serverStore.data.nextId = 11
  serverStore.flush()
}
if (!Number.isInteger(serverStore.data.nextId) || serverStore.data.nextId < 1) {
  const maxExisting = serverStore.data.list.reduce((m, s) => Math.max(m, Number(s.id) || 0), 0)
  serverStore.data.nextId = maxExisting + 1
  serverStore.flush()
}

// Independent per-server runtime state containers
const servers = new Map()

function clampSlots(val) {
  const num = typeof val === 'string' && val.trim() === '' ? NaN : Number(val)
  if (!Number.isInteger(num) || num < MIN_SLOTS || num > MAX_SLOTS) {
    throw new Error(`Slots sirf ${MIN_SLOTS} se ${MAX_SLOTS} ke darmiyan integer hone chahiye.`)
  }
  return num
}

function hydrateServer(meta) {
  const id = parseInt(meta.id, 10)
  if (!Number.isInteger(id) || id < 1) return null
  const safeSlots = Math.min(MAX_SLOTS, Math.max(MIN_SLOTS, Number.isInteger(Number(meta.maxSlots)) ? Number(meta.maxSlots) : MAX_SLOTS))
  const existing = servers.get(id)
  if (existing) {
    existing.name = String(meta.name || `Server ${id}`).trim().slice(0, 32) || `Server ${id}`
    existing.region = String(meta.region || 'Global').trim().slice(0, 24) || 'Global'
    existing.maxSlots = safeSlots
    existing.enabled = meta.enabled !== false
    return existing
  }
  const srv = {
    id,
    name: String(meta.name || `Server ${id}`).trim().slice(0, 32) || `Server ${id}`,
    region: String(meta.region || 'Global').trim().slice(0, 24) || 'Global',
    maxSlots: safeSlots,
    enabled: meta.enabled !== false,
    authRoot: path.join(SESSIONS_ROOT, `server_${id}`),
    sessions: new Map(), // ownerId -> sessionEntry
    healthy: true,
    consecutiveFailures: 0,
    lastError: null,
    lastCheckAt: Date.now()
  }
  servers.set(id, srv)
  return srv
}

for (const meta of serverStore.data.list) hydrateServer(meta)

function getServer(serverId) {
  const id = parseInt(serverId, 10)
  if (!Number.isInteger(id) || id < 1) return null
  return servers.get(id) || null
}

function normServerId(raw) {
  const n = parseInt(raw, 10)
  if (Number.isInteger(n) && servers.has(n)) return n
  const first = serverStore.data.list[0]
  return first ? Number(first.id) : null
}

function countConnected(srv) {
  let n = 0
  for (const entry of srv.sessions.values()) {
    if (!entry.stopped && entry.status === 'connected') n++
  }
  return n
}

function countPending(srv) {
  let n = 0
  for (const entry of srv.sessions.values()) {
    if (!entry.stopped && entry.status !== 'connected') n++
  }
  return n
}

function getServerUsage(serverId) {
  const srv = getServer(serverId)
  if (!srv) return null
  const used = countConnected(srv)
  const pending = countPending(srv)
  const max = srv.maxSlots
  const locked = !srv.enabled || max === 0
  const full = locked || used >= max
  const health = !srv.enabled
    ? 'maintenance'
    : max === 0
      ? 'locked'
      : full
        ? 'full'
        : (srv.healthy ? 'online' : 'degraded')
  return {
    id: srv.id,
    name: srv.name,
    region: srv.region,
    used,
    pending,
    max,
    available: locked ? 0 : Math.max(0, max - used),
    enabled: srv.enabled,
    locked,
    full,
    healthy: srv.healthy,
    health,
    lastError: srv.lastError,
    lastCheckAt: srv.lastCheckAt
  }
}

function getServerList() {
  const list = []
  for (const meta of serverStore.data.list) {
    const usage = getServerUsage(meta.id)
    if (usage) list.push(usage)
  }
  return list
}

function getTotalCapacity() {
  return getServerList().reduce((acc, s) => acc + (s.enabled ? s.max : 0), 0)
}

function createServer({ name, maxSlots = 50, region = 'Global', enabled = true } = {}) {
  const cleanName = String(name || '').trim().slice(0, 32)
  if (!cleanName) throw new Error('Server name zaroori hai.')
  const slots = clampSlots(maxSlots)
  const cleanRegion = String(region || 'Global').trim().slice(0, 24) || 'Global'
  const id = Number(serverStore.data.nextId || 1)
  serverStore.data.nextId = id + 1
  const meta = {
    id,
    name: cleanName,
    region: cleanRegion,
    maxSlots: slots,
    enabled: enabled !== false,
    createdAt: Date.now()
  }
  serverStore.data.list.push(meta)
  serverStore.flush()
  hydrateServer(meta)
  console.log(`[SUBBOT] Created server #${id} "${cleanName}" (${slots} slots, ${cleanRegion})`)
  return getServerUsage(id)
}

function editServer(serverId, updates = {}) {
  const id = parseInt(serverId, 10)
  const meta = serverStore.data.list.find((s) => Number(s.id) === id)
  if (!meta) throw new Error(`Server #${serverId} nahi mila.`)

  if (updates.name !== undefined) {
    const cleanName = String(updates.name).trim().slice(0, 32)
    if (!cleanName) throw new Error('Server name khali nahi ho sakta.')
    meta.name = cleanName
  }
  if (updates.region !== undefined) {
    meta.region = String(updates.region).trim().slice(0, 24) || 'Global'
  }
  if (updates.maxSlots !== undefined) {
    meta.maxSlots = clampSlots(updates.maxSlots)
  }
  if (updates.enabled !== undefined) {
    meta.enabled = !!updates.enabled
  }
  serverStore.flush()
  hydrateServer(meta)
  console.log(`[SUBBOT] Edited server #${id}: name="${meta.name}", slots=${meta.maxSlots}, region="${meta.region}", enabled=${meta.enabled}`)
  return getServerUsage(id)
}

function resetServerHealth(serverId) {
  const srv = getServer(serverId)
  if (!srv) throw new Error(`Server #${serverId} nahi mila.`)
  srv.healthy = true
  srv.consecutiveFailures = 0
  srv.lastError = null
  srv.lastCheckAt = Date.now()
  return getServerUsage(srv.id)
}

async function deleteServer(serverId) {
  const id = parseInt(serverId, 10)
  const idx = serverStore.data.list.findIndex((s) => Number(s.id) === id)
  if (idx === -1) throw new Error(`Server #${serverId} nahi mila.`)

  const srv = servers.get(id)
  let disconnectedCount = 0
  if (srv) {
    for (const entry of [...srv.sessions.values()]) {
      disconnectedCount++
      try {
        await unpair(entry.phone)
      } catch {
        try { stopSession(entry.phone, '', true) } catch {}
      }
    }
    try { fs.rmSync(srv.authRoot, { recursive: true, force: true }) } catch {}
    servers.delete(id)
  }

  const [removed] = serverStore.data.list.splice(idx, 1)
  serverStore.flush()
  console.log(`[SUBBOT] Deleted server #${id} "${removed.name}" (disconnected=${disconnectedCount})`)
  return { ...removed, disconnectedCount }
}

function findNextAvailableServer(excludeId = null) {
  const list = getServerList()
  const healthyOpen = list.find((s) => s.id !== excludeId && s.enabled && s.max > 0 && !s.full && s.healthy)
  if (healthyOpen) return healthyOpen.id
  const anyOpen = list.find((s) => s.id !== excludeId && s.enabled && s.max > 0 && !s.full)
  return anyOpen ? anyOpen.id : null
}

// Maps temporary QR poll IDs (e.g. qr_176...) to their real connected ownerId once QR scan completes
const sessionAliases = new Map()

function findSessionByOwner(ownerId) {
  const raw = String(ownerId || '').trim()
  const id = referral.normId(raw)
  const mapped = sessionAliases.get(id) || sessionAliases.get(raw) || null
  const candidates = [...new Set([id, mapped, raw].filter(Boolean))]
  for (const cand of candidates) {
    for (const srv of servers.values()) {
      const entry = srv.sessions.get(cand)
      if (entry) return { srv, entry, id: cand }
    }
  }
  return null
}

function getStatus(ownerId) {
  const hit = findSessionByOwner(ownerId)
  if (!hit) return { status: 'idle' }
  const { entry, srv } = hit
  const linkedPhone = config.toDigits(entry.sock?.user?.id || (String(entry.phone || '').startsWith('qr_') ? '' : entry.phone))
  const linkedLid = config.toDigits(entry.sock?.user?.lid || '')
  return {
    status: entry.status,
    phone: linkedPhone || entry.phone,
    pollKey: entry.pollKey || linkedPhone || entry.phone,
    serverId: entry.serverId,
    serverName: srv?.name || `Server ${entry.serverId}`,
    pairingCode: entry.pairingCode || null,
    qrDataUrl: entry.qrDataUrl || null,
    connectedAt: entry.connectedAt || null,
    lastError: entry.lastError || null,
    verified: linkedPhone ? pairverify.isVerified(linkedPhone, linkedLid) : true,
    verifyUrl: linkedPhone ? pairverify.getVerifyLink(linkedPhone) : pairverify.getVerifyLink('')
  }
}

function pickSubBrowser(state, Browsers) {
  const web = Browsers.ubuntu ? Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '20.0.04']
  if (!state?.creds?.registered) return web
  try {
    const platform = String(state.creds.platform || '').toLowerCase()
    // WhatsApp Business (smba/smbi) par Web Chrome identity hi commands/messages reliably chalati hai
    if (platform.startsWith('smb')) return web
    if (typeof Browsers.android === 'function') return Browsers.android('13')
  } catch {}
  return web
}

function clearStaleSessionFilesForPhone(phone) {
  const clean = config.toDigits(phone)
  if (!clean) return
  for (const srv of servers.values()) {
    const dir = path.join(srv.authRoot, clean)
    if (fs.existsSync(dir)) {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
    }
  }
  const legacyDir = path.join(LEGACY_SUBBOTS_ROOT, clean)
  if (fs.existsSync(legacyDir)) {
    try { fs.rmSync(legacyDir, { recursive: true, force: true }) } catch {}
  }
}

function stopSession(ownerId, reason = '', deleteFiles = true) {
  const hit = findSessionByOwner(ownerId)
  if (!hit) return false
  const { srv, entry, id } = hit
  entry.stopped = true
  clearTimeout(entry.reconnectTimer)
  try { entry.sock?.ev?.removeAllListeners?.() } catch {}
  try { entry.sock?.end?.() } catch {}
  if (deleteFiles && entry.dir && fs.existsSync(entry.dir)) {
    try { fs.rmSync(entry.dir, { recursive: true, force: true }) } catch {}
  }
  srv.sessions.delete(id)
  referral.markDisconnected(id)
  console.log(`[SERVER:S${srv.id}] Stopped session for ${config.maskPhone(entry.phone)} (deleteFiles=${deleteFiles})`)
  return true
}

function markServerSuccess(srv) {
  srv.consecutiveFailures = 0
  srv.healthy = true
  srv.lastError = null
  srv.lastCheckAt = Date.now()
}

function markServerFailure(srv, errMsg) {
  srv.consecutiveFailures = (srv.consecutiveFailures || 0) + 1
  srv.lastError = String(errMsg || 'Unknown error')
  srv.lastCheckAt = Date.now()
  if (srv.consecutiveFailures >= 3) {
    srv.healthy = false
  }
}

async function openSubSocket(srv, ownerId, phone, sessDir, mode, isReconnect = false) {
  const {
    default: makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers
  } = require('@whiskeysockets/baileys')

  const sid = srv.id
  const masked = config.maskPhone(phone)
  fs.mkdirSync(sessDir, { recursive: true })
  try {
    fs.writeFileSync(path.join(sessDir, 'server.json'), JSON.stringify({ serverId: sid, phone, updatedAt: Date.now() }))
  } catch {}

  const { state, saveCreds } = await useMultiFileAuthState(sessDir)

  let version = global.__cachedSubWaVersion
  if (!version) {
    try {
      version = (await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))
      ])).version
      global.__cachedSubWaVersion = version
    } catch {}
  }

  const subSock = makeWASocket({
    ...(version ? { version } : {}),
    logger: silentLogger,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, silentLogger)
    },
    browser: pickSubBrowser(state, Browsers),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    connectTimeoutMs: 45000,
    keepAliveIntervalMs: 25000,
    defaultQueryTimeoutMs: 45000,
    retryRequestDelayMs: 150,
    msgRetryCounterCache: speedcache.msgRetryCounterCache,
    cachedGroupMetadata: async (jid) => speedcache.cachedGroupMetadata(jid),
    getMessage: async (key) => require('./viewonce.js').getStoredWAMessage(key)
  })

  subSock.ev.on('creds.update', saveCreds)

  let activeOwnerId = ownerId
  let activePhone = phone
  let activeSessDir = sessDir

  let entry = srv.sessions.get(activeOwnerId)
  if (!entry) {
    entry = {
      sock: subSock,
      phone: activePhone,
      pollKey: activePhone,
      dir: activeSessDir,
      serverId: sid,
      status: isReconnect ? 'logging_in' : 'initializing',
      qrDataUrl: null,
      pairingCode: null,
      connectedAt: null,
      retries: 0,
      stopped: false,
      lastError: null,
      reconnectTimer: null
    }
    srv.sessions.set(activeOwnerId, entry)
  } else {
    entry.sock = subSock
    entry.serverId = sid
    if (isReconnect) entry.status = 'logging_in'
  }

  let codeRequested = false
  let codeFallbackTimer = null
  let resolveInitial = null
  const initialPromise = new Promise((res) => { resolveInitial = res })
  const initialTimeout = setTimeout(() => {
    if (resolveInitial) {
      const msg = 'WhatsApp handshake timed out while requesting pairing.'
      entry.lastError = msg
      markServerFailure(srv, msg)
      console.log(`[SERVER:S${sid}] target=${masked} reason=TIMEOUT (${msg})`)
      resolveInitial({ ok: false, code: 'TIMEOUT', serverId: sid, serverName: srv.name, error: 'WhatsApp server timed out (45s). Dobara try karein.' })
      resolveInitial = null
    }
  }, 45000)

  const finishInitial = (payload) => {
    clearTimeout(initialTimeout)
    clearTimeout(codeFallbackTimer)
    if (resolveInitial) {
      resolveInitial(payload)
      resolveInitial = null
    }
  }

  const doRequestPairingCode = async () => {
    if (codeRequested || isReconnect || state.creds.registered || state.creds.me?.id || entry.stopped) return
    codeRequested = true
    clearTimeout(codeFallbackTimer)
    entry.status = 'requesting_code'
    try {
      const { code } = await paircode.requestCode(subSock, activePhone, (m) => console.log(`[SERVER:S${sid}] target=${masked} ${m}`))
      if (entry.stopped) return
      entry.pairingCode = code
      entry.status = 'waiting_code'
      entry.lastError = null
      markServerSuccess(srv)
      console.log(`[SERVER:S${sid}] target=${masked} Pairing code generated successfully`)

      finishInitial({
        ok: true,
        mode: 'code',
        target: 'sub',
        phone: activePhone,
        pollKey: entry.pollKey,
        serverId: sid,
        serverName: srv.name,
        pairingCode: code,
        connectDays: referral.cfg().connectDays
      })
    } catch (err) {
      codeRequested = false
      const reason = err?.message || String(err)
      entry.lastError = reason
      markServerFailure(srv, reason)
      console.log(`[SERVER:S${sid}] target=${masked} reason=PAIR_CODE_ERROR (${reason})`)
      finishInitial({
        ok: false,
        code: err?.code || 'WA_REJECTED',
        serverId: sid,
        serverName: srv.name,
        error: `Pairing code generate nahi ho saka: ${reason}`
      })
    }
  }

  // CRITICAL: Bind connection.update SYNCHRONOUSLY before awaiting attachFullBot
  subSock.ev.on('connection.update', async (upd) => {
    if (entry.stopped) return
    const { connection, lastDisconnect, qr } = upd

    if (qr && !state.creds.registered && !state.creds.me?.id) {
      try {
        entry.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 })
      } catch {}

      if (mode === 'qr') {
        entry.status = 'waiting_qr'
        markServerSuccess(srv)
        finishInitial({
          ok: true,
          mode: 'qr',
          target: 'sub',
          phone: activePhone,
          pollKey: entry.pollKey,
          serverId: sid,
          serverName: srv.name,
          qrDataUrl: entry.qrDataUrl,
          connectDays: referral.cfg().connectDays
        })
      } else if (mode === 'code' && !codeRequested && !isReconnect) {
        await doRequestPairingCode()
      }
    } else if (connection === 'connecting' && mode === 'code' && !state.creds.registered && !state.creds.me?.id && !codeRequested && !isReconnect) {
      clearTimeout(codeFallbackTimer)
      codeFallbackTimer = setTimeout(() => { doRequestPairingCode().catch(() => {}) }, 2200)
    }

    if (connection === 'open') {
      entry.status = 'connected'
      entry.qrDataUrl = null
      entry.pairingCode = null
      entry.retries = 0
      entry.lastError = null
      entry.connectedAt = Date.now()
      markServerSuccess(srv)

      const linkedPhone = config.toDigits(subSock.user?.id || (String(activePhone).startsWith('qr_') ? '' : activePhone))
      const linkedLid = config.toDigits(subSock.user?.lid || '')

      if (linkedPhone) {
        entry.phone = linkedPhone
        subSock.__abdulSubPhone = linkedPhone
        const realOwnerId = referral.normId(config.toJid(linkedPhone))
        if (realOwnerId && realOwnerId !== activeOwnerId) {
          sessionAliases.set(activeOwnerId, realOwnerId)
          sessionAliases.set(entry.pollKey, realOwnerId)
          srv.sessions.delete(activeOwnerId)
          const dup = findSessionByOwner(realOwnerId)
          if (dup && dup.entry !== entry) {
            stopSession(realOwnerId, '', false)
          }
          srv.sessions.set(realOwnerId, entry)
          activeOwnerId = realOwnerId
        }
        activePhone = linkedPhone
        try {
          fs.writeFileSync(path.join(activeSessDir, 'server.json'), JSON.stringify({ serverId: sid, phone: linkedPhone, updatedAt: Date.now() }))
        } catch {}
      }

      referral.markConnected(activeOwnerId)
      const isUserVerified = linkedPhone ? pairverify.isVerified(linkedPhone, linkedLid) : true
      const verifyUrl = pairverify.getVerifyLink(linkedPhone || activePhone)

      console.log(`[SERVER:S${sid}] target=${config.maskPhone(activePhone)} ✅ Connected (verified=${isUserVerified}, slots: ${countConnected(srv)}/${srv.maxSlots})`)
      finishInitial({
        ok: true,
        mode,
        target: 'sub',
        phone: activePhone,
        pollKey: entry.pollKey,
        serverId: sid,
        serverName: srv.name,
        alreadyLinked: true,
        verified: isUserVerified,
        verifyUrl,
        connectDays: referral.cfg().connectDays
      })

      if (linkedPhone && !isUserVerified) {
        pairverify.sendPairPromptOnce(subSock, linkedPhone, linkedLid, sid).catch(() => {})
      }

      // Telegram Owner notification for newly paired device (waits briefly so exact WhatsApp Name syncs)
      if (linkedPhone) {
        setTimeout(async () => {
          try {
            let waName = ''
            for (let i = 0; i < 6; i++) {
              waName = String(
                subSock.user?.name ||
                state.creds?.me?.name ||
                subSock.user?.verifiedName ||
                ''
              ).trim()
              if (waName) break
              await sleep(500)
            }
            let platform = String(state.creds?.platform || '')
            if (!waName && typeof subSock.getBusinessProfile === 'function') {
              try {
                const bp = await subSock.getBusinessProfile(`${linkedPhone}@s.whatsapp.net`)
                if (bp) {
                  if (!platform && (bp.wid || bp.category || bp.description)) platform = 'smba'
                  if (bp.description) waName = String(bp.description).slice(0, 48)
                }
              } catch {}
            }
            await require('./tg/index.js').notifyNewPair({
              phone: linkedPhone,
              name: waName || 'Not Set on WhatsApp',
              lid: subSock.user?.lid || state.creds?.me?.lid || '',
              platform,
              serverId: sid,
              serverName: srv.name,
              slotsUsed: countConnected(srv),
              slotsMax: srv.maxSlots,
              totalUsers: activeCount(),
              source: mode === 'qr' ? 'QR Pair' : 'Pair Code',
              verified: isUserVerified,
              isMain: false
            })
          } catch (e) {
            console.log(`[SERVER:S${sid}] TG pair notify warning:`, e?.message || e)
          }
        }, 2500)
      }

      forcejoin.applyToSocket(subSock, { delayMs: 5000, retryDelayMs: 12000 }).catch((e) => {
        console.log(`[SERVER:S${sid}] target=${config.maskPhone(activePhone)} ForceJoin warning: ${e?.message || e}`)
      })
    }

    if (connection === 'close') {
      clearTimeout(codeFallbackTimer)
      const statusCode = lastDisconnect?.error?.output?.statusCode || lastDisconnect?.error?.statusCode
      const reasonMsg = lastDisconnect?.error?.message || `status ${statusCode || 'unknown'}`
      const isLoggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401
      const isRestartReq = statusCode === DisconnectReason.restartRequired || statusCode === 515
      const hasPairedCreds = !!(state.creds.registered || state.creds.me?.id)
      const isRecoverable = isRestartReq || statusCode === 428 || statusCode === 408 || statusCode === DisconnectReason.connectionLost || statusCode === DisconnectReason.timedOut || statusCode === DisconnectReason.connectionClosed

      console.log(`[SERVER:S${sid}] target=${config.maskPhone(activePhone)} connection closed (code=${statusCode}, reason=${reasonMsg})`)

      if (isLoggedOut) {
        entry.status = 'logged_out'
        entry.lastError = 'Session logout ho gaya (401).'
        finishInitial({ ok: false, code: 'LOGGED_OUT', serverId: sid, error: 'Session logout ho gaya (401). Dobara pair karein.' })
        stopSession(activeOwnerId, '', true)
        return
      }

      if (isRestartReq || hasPairedCreds) {
        try { await saveCreds() } catch {}
      }

      if (resolveInitial && !hasPairedCreds) {
        entry.status = 'failed'
        entry.lastError = reasonMsg
        finishInitial({
          ok: false,
          code: statusCode === 408 ? 'TIMEOUT' : 'CONNECTION_CLOSED',
          serverId: sid,
          error: `WhatsApp connection closed during pairing (${reasonMsg}).`
        })
        stopSession(activeOwnerId, '', true)
        return
      }

      if (!entry.stopped && (hasPairedCreds || isRestartReq || isRecoverable)) {
        entry.retries = isRestartReq ? 0 : Math.min((entry.retries || 0) + 1, 20)
        entry.status = 'logging_in'
        entry.lastError = reasonMsg
        const delay = isRestartReq ? 1500 : Math.min(60000, 2000 * Math.pow(1.5, Math.min(entry.retries, 10)))
        console.log(`[SERVER:S${sid}] target=${config.maskPhone(activePhone)} silent auto-reconnect (attempt=${entry.retries}) in ${Math.round(delay)}ms`)
        try { subSock.ev.removeAllListeners() } catch {}
        try { subSock.end() } catch {}
        clearTimeout(entry.reconnectTimer)
        entry.reconnectTimer = setTimeout(() => {
          if (!entry.stopped && servers.has(sid)) {
            openSubSocket(srv, activeOwnerId, activePhone, activeSessDir, mode, true).catch((e) => {
              console.log(`[SERVER:S${sid}] target=${config.maskPhone(activePhone)} reconnect failed: ${e?.message || e}`)
            })
          }
        }, delay)
      } else {
        entry.status = 'failed'
        entry.lastError = reasonMsg
        markServerFailure(srv, reasonMsg)
        stopSession(activeOwnerId, '', false)
      }
    }
  })

  if (typeof global.__abdulAttachFullBot === 'function') {
    subSock.__abdulSubPhone = activePhone
    await global.__abdulAttachFullBot(subSock, { isMain: false, subPhone: activePhone })
  }

  return initialPromise
}

// Start fresh user pairing with phone sanitization, dynamic server slot check, auto-assignment, & retries
async function startConnect(ownerJid, rawPhone, _unusedMainSock, opts = {}) {
  const mode = opts.mode === 'qr' ? 'qr' : 'code'
  let phone = ''

  if (mode === 'code') {
    const v = config.validatePhone(rawPhone || ownerJid)
    if (!v.ok) {
      return { ok: false, code: v.code, error: v.error }
    }
    phone = v.digits
  } else {
    phone = config.toDigits(rawPhone || '') || ('qr_' + Date.now())
  }

  if (serverStore.data.list.length === 0) {
    return {
      ok: false,
      code: 'NO_SERVERS',
      error: 'Abhi koi pairing server mojood nahi hai. Owner Telegram se naya server banayein (/addserver).'
    }
  }

  const ownerId = referral.normId(config.toJid(phone) || ownerJid)

  // Remove any previous/stale session or block if already connected
  const existing = findSessionByOwner(ownerId)
  if (existing && ['connected', 'logging_in'].includes(existing.entry.status)) {
    return {
      ok: false,
      code: 'ALREADY_CONNECTED',
      serverId: existing.srv.id,
      serverName: existing.srv.name,
      error: `Ye number pehle se ${existing.srv.name} par connected hai. Pehle unpair karein (Telegram ❌ Unpair ya WhatsApp → Linked Devices → Logout).`
    }
  }
  if (opts.source !== 'telegram') { try { require('./tg/index.js').forgetPair(phone) } catch {} }
  if (existing) {
    stopSession(ownerId, '', true)
  }
  clearStaleSessionFilesForPhone(phone)

  const requestedServerId = opts.serverId ? normServerId(opts.serverId) : findNextAvailableServer(null)
  let assignedServerId = requestedServerId
  let reassigned = false

  const reqUsage = requestedServerId ? getServerUsage(requestedServerId) : null
  if (!reqUsage || reqUsage.full || !reqUsage.enabled || reqUsage.max === 0 || !reqUsage.healthy) {
    if (opts.strictServer && reqUsage) {
      const reason = !reqUsage.enabled
        ? `${reqUsage.name} maintenance mode mein hai.`
        : reqUsage.max === 0
          ? `${reqUsage.name} ke 0 slots hain (locked).`
          : `${reqUsage.name} full hai (${reqUsage.used}/${reqUsage.max}).`
      return { ok: false, code: 'SERVER_BUSY', serverId: reqUsage.id, error: reason }
    }
    const nextId = findNextAvailableServer(requestedServerId)
    if (!nextId) {
      const totalCap = getTotalCapacity()
      return {
        ok: false,
        code: 'SERVER_BUSY',
        error: `Tamam ${serverStore.data.list.length} servers (${totalCap} slots) is waqt full ya locked hain. Thori der baad dobara try karein.`
      }
    }
    assignedServerId = nextId
    reassigned = !!(opts.serverId && assignedServerId !== requestedServerId)
    console.log(`[PAIR] Server ${requestedServerId} auto-reassigned to Server ${assignedServerId} for ${config.maskPhone(phone)}`)
  }

  const MAX_PAIR_ATTEMPTS = 2
  let lastResult = null

  for (let attempt = 1; attempt <= MAX_PAIR_ATTEMPTS; attempt++) {
    const srv = getServer(assignedServerId)
    if (!srv) break
    const sessDir = path.join(srv.authRoot, phone)
    if (fs.existsSync(sessDir)) {
      try { fs.rmSync(sessDir, { recursive: true, force: true }) } catch {}
    }

    console.log(`[SERVER:S${srv.id}] target=${config.maskPhone(phone)} starting pairing (mode=${mode}, attempt=${attempt}/${MAX_PAIR_ATTEMPTS})`)
    let res
    try {
      res = await openSubSocket(srv, ownerId, phone, sessDir, mode, false)
    } catch (e) {
      console.log(`[SERVER:S${srv.id}] openSubSocket error: ${e?.message || e}`)
      res = { ok: false, code: 'INTERNAL_ERROR', serverId: srv.id, error: String(e?.message || 'Pairing failed').slice(0, 300) }
    }
    if (res && res.ok) {
      return {
        ...res,
        requestedServerId,
        assignedServerId: srv.id,
        serverId: srv.id,
        serverName: srv.name,
        reassigned
      }
    }

    lastResult = res
    stopSession(ownerId, '', true)
    clearStaleSessionFilesForPhone(phone)

    if (attempt < MAX_PAIR_ATTEMPTS) {
      const failoverId = findNextAvailableServer(assignedServerId)
      if (failoverId) {
        assignedServerId = failoverId
        reassigned = !!(opts.serverId && assignedServerId !== requestedServerId)
      }
      await sleep(1500 * attempt)
    }
  }

  return lastResult || {
    ok: false,
    code: 'TIMEOUT',
    serverId: assignedServerId,
    error: 'WhatsApp server se pairing code hasil nahi ho saka. Thori der baad dobara try karein.'
  }
}

function sessionOf(phone) {
  const clean = config.toDigits(phone)
  return clean ? findSessionByOwner(referral.normId(config.toJid(clean))) : null
}

function listSessions() {
  const out = []
  for (const srv of servers.values()) {
    for (const e of srv.sessions.values()) {
      if (!e.stopped) out.push({ serverId: srv.id, serverName: srv.name, phone: config.toDigits(e.phone), status: e.status, connectedAt: e.connectedAt || null })
    }
  }
  return out
}

async function restartSession(phone, { notify = '' } = {}) {
  const hit = sessionOf(phone)
  if (!hit || !['connected', 'logging_in'].includes(hit.entry.status)) return false
  const { srv, entry, id } = hit
  clearTimeout(entry.reconnectTimer)
  try { entry.sock?.ev?.removeAllListeners?.() } catch {}
  try { entry.sock?.end?.() } catch {}
  entry.status = 'logging_in'
  entry.retries = 0
  openSubSocket(srv, id, entry.phone, entry.dir, 'code', true).catch((e) => console.log(`[SERVER:S${srv.id}] restart failed: ${e?.message || e}`))
  if (notify) {
    let tries = 0
    const t = setInterval(() => {
      if (++tries > 30 || entry.stopped) return clearInterval(t)
      if (entry.status === 'connected' && entry.sock?.user?.id) {
        clearInterval(t)
        entry.sock.sendMessage(config.toJid(entry.sock.user.id), { text: notify }).catch(() => {})
      }
    }, 3000)
    t.unref?.()
  }
  return true
}

async function unpair(phone) {
  const clean = config.toDigits(phone)
  const hit = sessionOf(clean)
  if (!hit) {
    if (clean) clearStaleSessionFilesForPhone(clean)
    return false
  }
  const { entry, id } = hit
  entry.stopped = true
  clearTimeout(entry.reconnectTimer)
  if (entry.status === 'connected' && typeof entry.sock?.logout === 'function') {
    await Promise.race([entry.sock.logout().catch(() => {}), sleep(8000)])
  }
  stopSession(id, '', true)
  clearStaleSessionFilesForPhone(clean)
  try { require('./tg/index.js').forgetPair(clean) } catch {}
  return true
}

// Restore all persisted registered sessions across active dynamic servers
let _restoringAll = false
let _lastRestoreAt = 0
function restoreAll() {
  const now = Date.now()
  if (_restoringAll || (now - _lastRestoreAt) < 10000) return
  _restoringAll = true
  _lastRestoreAt = now
  try {
    fs.mkdirSync(SESSIONS_ROOT, { recursive: true })

    for (const srv of servers.values()) {
      if (!fs.existsSync(srv.authRoot)) continue
      const dirs = fs.readdirSync(srv.authRoot)
      for (const d of dirs) {
        const full = path.join(srv.authRoot, d)
        if (!fs.statSync(full).isDirectory()) continue
        const credsFile = path.join(full, 'creds.json')
        if (!fs.existsSync(credsFile)) {
          try { fs.rmSync(full, { recursive: true, force: true }) } catch {}
          continue
        }
        try {
          const creds = JSON.parse(fs.readFileSync(credsFile, 'utf8'))
          if (!creds.registered) {
            try { fs.rmSync(full, { recursive: true, force: true }) } catch {}
            continue
          }
          let serverMetaPhone = ''
          try { serverMetaPhone = JSON.parse(fs.readFileSync(path.join(full, 'server.json'), 'utf8')).phone || '' } catch {}
          const phone = config.toDigits(creds.me?.id || serverMetaPhone || (String(d).startsWith('qr_') ? '' : d))
          if (!phone) continue
          const ownerId = referral.normId(config.toJid(phone))
          if (findSessionByOwner(ownerId)) continue
          console.log(`[SERVER:S${srv.id}] Auto-restoring session: ${config.maskPhone(phone)}`)
          openSubSocket(srv, ownerId, phone, full, 'code', true).catch(() => {})
        } catch {}
      }
    }

    if (fs.existsSync(LEGACY_SUBBOTS_ROOT)) {
      for (const d of fs.readdirSync(LEGACY_SUBBOTS_ROOT)) {
        const full = path.join(LEGACY_SUBBOTS_ROOT, d)
        const credsFile = path.join(full, 'creds.json')
        if (!fs.existsSync(credsFile)) continue
        try {
          const creds = JSON.parse(fs.readFileSync(credsFile, 'utf8'))
          if (!creds.registered) continue
          const phone = config.toDigits(d)
          if (!phone) continue
          let sid = normServerId(1)
          try {
            const sm = JSON.parse(fs.readFileSync(path.join(full, 'server.json'), 'utf8'))
            sid = normServerId(sm.serverId)
          } catch {}
          const srv = getServer(sid)
          if (!srv) continue
          const dest = path.join(srv.authRoot, phone)
          fs.mkdirSync(srv.authRoot, { recursive: true })
          if (!fs.existsSync(dest)) fs.renameSync(full, dest)
          const ownerId = referral.normId(config.toJid(phone))
          if (!findSessionByOwner(ownerId)) {
            console.log(`[SERVER:S${srv.id}] Restoring migrated session: ${config.maskPhone(phone)}`)
            openSubSocket(srv, ownerId, phone, dest, 'code', true).catch(() => {})
          }
        } catch {}
      }
    }
  } catch (e) {
    console.log('[SUBBOT] restoreAll warning:', e?.message || e)
  } finally {
    _restoringAll = false
  }
}

setInterval(() => {
  const now = Date.now()
  for (const srv of servers.values()) {
    if (!srv.healthy && (now - srv.lastCheckAt) > 2 * 60 * 1000) {
      srv.healthy = true
      srv.consecutiveFailures = 0
      srv.lastCheckAt = now
    }
  }
}, 60 * 1000).unref()

function activeCount() {
  let n = 0
  for (const srv of servers.values()) n += countConnected(srv)
  return n
}

function sweepExpired() {
  referral.sweepValidations(global.sock)
}

module.exports = {
  get TOTAL_SERVERS() { return serverStore.data.list.length },
  MIN_SLOTS,
  MAX_SLOTS,
  MAX_SLOTS_PER_SERVER,
  SESSIONS_ROOT,
  getTotalCapacity,
  getServer,
  getServerList,
  getServerUsage,
  createServer,
  editServer,
  deleteServer,
  resetServerHealth,
  findNextAvailableServer,
  startConnect,
  stopSession,
  getStatus,
  activeCount,
  sweepExpired,
  restoreAll,
  listSessions,
  restartSession,
  unpair,
  servers
}
