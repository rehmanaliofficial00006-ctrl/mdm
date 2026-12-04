// cr: Abdul MD
// lib/channelreact.js — All-In-One Unified WhatsApp Channel React Engine
// Combines ALL engines & APIs into one parallel multi-engine system:
//   1) Native Multi-Session WhatsApp Swarm (Main Bot + ALL connected dynamic Sub-Bots, diverse emoji per account)
//   2) 2,000+ Diverse-Emoji SMM Boost Panel / RCHV2 API (RCH_BOOST_URL, RCH_BOOST_KEY, RCH_BOOST_SERVICE, RCHV2_URL/KEY)
//   3) ALL 7 Merged External React APIs (from rch-furina, rch-furina2, rch-haimiya 1-4, rch-rimuru + reactionwa):
//      - Furina Kaze/Anzz + Supabase 3-step handshake (anzzmodsofficial.edgeone.dev + supabase)
//      - Furina2 Whyux-Xec API (react.whyux-xec.my.id with 4-key rotation)
//      - ReactionWA VIP API (apiv2.reactionwa.online with Firebase auto-sync rotating keys)
//      - Rimuru / Haimiya2 FAA API (api-faa.my.id/faa/react-channel)
//      - Haimiya4 / Haimiya Cloud API (api-cloud.my.id/tools/rchv2)
//      - Haimiya Kureza Tools API (kurezatools.my.id/api/v1/rch)
//      - Haimiya3 Xrina API (apiii-xrina.vercel.app/tools/rch)
//   4) Automatic Free SOCKS5 Proxy Retry Pool for rate-limited (403/429) APIs
'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const axios = require('axios')
const config = require('../config.js')
const channels = require('./channels.js')
const { decrypt } = require('./secret.js')

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36'
const MIN_BOOST_COUNT = 2000
const MAX_BOOST_COUNT = 50000

const DEFAULT_EMOJI_POOL = [
  '🔥', '❤️', '👍', '😍', '🤩', '⚡', '💯', '👑',
  '🚀', '🎉', '✨', '💎', '😎', '🥳', '🙌', '💥',
  '🌟', '❤️‍🔥', '👏', '💪', '🫶', '🤍', '🥰', '😁',
  '👌', '🎊', '🏆', '💫', '🌸', '🦋', '🎯', '✅'
]

const LINK_RE = /(?:https?:\/\/)?(?:www\.|m\.)?whatsapp\.com\/channel\/([A-Za-z0-9_-]+)\/(\d+)/i
const EMOJI_RE = /\p{Extended_Pictographic}(?:\uFE0F|\uFE0E|\u200D\p{Extended_Pictographic})*/gu

// External Endpoints (Merged from all 7 rch-* engines)
const FURINA_FRONTEND = 'https://kaze-reaction-wa.netlify.app'
const FURINA_SUPABASE_RPC = 'https://efxbkdfimlyfbuugyykf.supabase.co/rest/v1/rpc/register_username'
const FURINA_HANDSHAKE_API = 'https://anzzmodsofficial.edgeone.dev/api/v1/handshake'
const FURINA_REACT_API = 'https://anzzmodsofficial.edgeone.dev/api/v1/react'
const WHYUX_API = 'https://react.whyux-xec.my.id/api/rch'
const KUREZA_API = 'https://kurezatools.my.id/api/v1/rch'
const XRINA_API = 'https://apiii-xrina.vercel.app/tools/rch'
const CLOUD_API = 'https://api-cloud.my.id/tools/rchv2'

const RCH_API_ENDPOINT = 'https://apiv2.reactionwa.online/api/v2/react'
const RCH_FIREBASE_API_KEY = 'AIzaSyDNbAlgLycK0oRO8I9ja3mPnIccZkOz0M0'
const RCH_RTDB_URL = 'https://autoreactberry-default-rtdb.asia-southeast1.firebasedatabase.app/api_keys.json'
const STATE_DIR = typeof config.resolveDataPath === 'function'
  ? config.resolveDataPath('database')
  : path.join(__dirname, '..', 'database')
const STATE_FILE = path.join(STATE_DIR, 'rch_vip_state.json')

const RCH_DEFAULT_KEYS = [
  { name: 'VIP-G3FA579P', apiKey: 'BERRY-RCH-s488dmV/Im9CYK9RksIKzHB+PKpqxaGBeDje9boybZoMiEoWLc1EmGG2TA9yTgBOCa9RT56a35exUMwqJG06QTO39LJvF7IWZCVq3FKzME50TUNgJH4=', domain: 'https://berrymodapk.com' },
  { name: 'VIP-VIP-D68J', apiKey: 'BERRY-RCH-UF0CX6Lc+ncL7W/kQldo2v+uKbXtjyqhRg6z/u/GJaoL41jILpCerrfSFQBGLSZnNqHvFrIJ5bnOnDTd2K102CgMulKWZfxGbeo/Fmf9Pi4w2mySyBf5dLAnaw==', domain: 'https://reactv2.zfile.web.id' },
  { name: 'VIP-D68JICP0', apiKey: 'BERRY-RCH-Eu3fhllDTNViiwl8dFcVKfMnJUzSt/UFLTftJ/sZJgPy/nCC3Y7JO+83gJLLhicfp+SEEhfruPHhIE3vJrr0oU5mhEfpa2GcBcC4A/GV9VaInumRoLsmSLjBskNQyVE=', domain: 'https://api.rech.v2.zfile.web.id' },
  { name: 'VIP-H9PQGDBA', apiKey: '5XJr5CoEvcwn6Akmx4TvQPV+ybnaa7VAn8OUYdociEXLS2l06kPypNMFhz5eMExSxrq+/mHz8sOu/5k44dEB016L/QJ3QZpPuYbDiSdpxlVTOR6a14P295M8lQrmMrj0YLJmmne1sQ+1YGhCKSg=', domain: 'https://anzzmodsofficial.edgeone.dev/reaction/wa' },
  { name: 'VIP-SYNOZG8C', apiKey: 'EmCRdHArrxyMxWgwZVbukIcXOFGgz05PleSnm/5E6lP/MNb9rI4R/fqR5ALvCRhe3Q0NmDMw7lBXprFV3w8jen1M', domain: 'https://reactionwa.online' }
]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Optional Proxy Pool (for rate-limited public APIs)
let proxyPool = []
let proxyIndex = 0
let lastProxyFetch = 0
let proxyLib = null

function loadProxyLib() {
  if (proxyLib !== null) return proxyLib
  try {
    const { HttpsProxyAgent } = require('https-proxy-agent')
    const { SocksProxyAgent } = require('socks-proxy-agent')
    proxyLib = { HttpsProxyAgent, SocksProxyAgent }
  } catch {
    proxyLib = false
  }
  return proxyLib
}

async function nextProxyAgent() {
  const lib = loadProxyLib()
  if (!lib) return null
  const now = Date.now()
  if (!proxyPool.length || now - lastProxyFetch > 300000) {
    try {
      const res = await axios.get(
        'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=text&protocol=socks5&timeout=4000',
        { timeout: 6000 }
      )
      if (typeof res.data === 'string') {
        const list = res.data.split('\n').map((s) => s.trim()).filter((s) => s.startsWith('socks5://'))
        if (list.length) {
          proxyPool = list.slice(0, 30)
          lastProxyFetch = now
        }
      }
    } catch {}
  }
  if (!proxyPool.length) return null
  const url = proxyPool[proxyIndex++ % proxyPool.length]
  return new lib.SocksProxyAgent(url)
}

function parsePostUrl(input) {
  const m = String(input || '').match(LINK_RE)
  if (!m) return null
  return {
    code: m[1],
    serverId: m[2],
    url: `https://whatsapp.com/channel/${m[1]}/${m[2]}`
  }
}

function extractEmojis(rawText) {
  const found = String(rawText || '').match(EMOJI_RE) || []
  return [...new Set(found.map((e) => e.trim()).filter(Boolean))]
}

function buildEmojiPool(userEmojis = []) {
  const base = [...userEmojis]
  const rest = DEFAULT_EMOJI_POOL.filter((e) => !base.includes(e))
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[rest[i], rest[j]] = [rest[j], rest[i]]
  }
  return [...base, ...rest]
}

function parseTargetCount(rawRest) {
  const s = String(rawRest || '')
  const m = s.match(/\b(\d+(?:\.\d+)?)\s*(k)?\b/i)
  if (!m) return MIN_BOOST_COUNT
  let n = parseFloat(m[1])
  if (m[2]) n *= 1000
  n = Math.round(n)
  if (!Number.isFinite(n) || n < MIN_BOOST_COUNT) return MIN_BOOST_COUNT
  return Math.min(MAX_BOOST_COUNT, n)
}

function isApiBad(data) {
  if (data == null || data === '' || (typeof data === 'string' && /^\s*</.test(data))) return 'Invalid HTML/empty response'
  const st = String(data.status).toLowerCase()
  const failed =
    data.status === false ||
    data.success === false ||
    data.ok === false ||
    ['error', 'failed', 'fail'].includes(st) ||
    (typeof data.status === 'number' && data.status >= 400) ||
    !!data.error
  if (!failed) return null
  const why = data?.details?.message || data?.message || data?.msg || data?.error || 'API rejected request'
  return String(typeof why === 'string' ? why : JSON.stringify(why)).slice(0, 120)
}

// ==============================================================================
// ENGINE 1: Native Multi-Session WhatsApp Swarm (Main Bot + ALL Dynamic Sub-Bots)
// ==============================================================================
function collectConnectedSockets(primarySock) {
  const byNum = new Map()
  const addSock = (s, label) => {
    if (!s || !s.user || typeof s.newsletterReactMessage !== 'function') return
    const id = config.toDigits(s.user.id || s.user.lid || '') || label
    if (!id || byNum.has(id)) return
    byNum.set(id, { sock: s, id, label })
  }

  addSock(primarySock, 'active')
  addSock(global.sock, 'main')

  try {
    const subbot = require('./subbot.js')
    if (subbot && subbot.servers && typeof subbot.servers.values === 'function') {
      for (const srv of subbot.servers.values()) {
        for (const entry of srv.sessions.values()) {
          if (entry && !entry.stopped && entry.status === 'connected' && entry.sock?.user) {
            addSock(entry.sock, `S${srv.id}:${entry.phone || 'sub'}`)
          }
        }
      }
    }
  } catch {}

  return [...byNum.values()]
}

async function reactNativeSwarm(primarySock, parsed, emojiPool) {
  const sockets = collectConnectedSockets(primarySock)
  if (!sockets.length) {
    return { ok: false, reacted: 0, totalSessions: 0, emojisUsed: [], channelName: '', error: 'Koi connected WhatsApp session newsletterReactMessage support ke sath nahi mila.' }
  }

  let channelJid = ''
  let channelName = ''
  for (const item of sockets) {
    if (typeof item.sock.newsletterMetadata !== 'function') continue
    try {
      const md = await item.sock.newsletterMetadata('invite', parsed.code)
      if (md && md.id) {
        const norm = channels.normalize(md)
        channelJid = norm.id
        channelName = norm.name || ''
        break
      }
    } catch {}
  }

  if (!channelJid) {
    return { ok: false, reacted: 0, totalSessions: sockets.length, emojisUsed: [], channelName: '', error: 'Channel metadata load nahi ho saka — link check karein.' }
  }

  let reacted = 0
  let failed = 0
  const emojisUsed = []
  let lastError = ''

  for (let i = 0; i < sockets.length; i++) {
    const { sock } = sockets[i]
    const emoji = emojiPool[i % emojiPool.length]
    try {
      await sock.newsletterReactMessage(channelJid, String(parsed.serverId), emoji)
      reacted++
      emojisUsed.push(emoji)
    } catch (err) {
      let recovered = false
      if (typeof sock.newsletterFollow === 'function') {
        try {
          await sock.newsletterFollow(channelJid)
          await sleep(400)
          await sock.newsletterReactMessage(channelJid, String(parsed.serverId), emoji)
          reacted++
          emojisUsed.push(emoji)
          recovered = true
        } catch (err2) {
          lastError = err2?.message || String(err2)
        }
      }
      if (!recovered) {
        failed++
        if (!lastError) lastError = err?.message || String(err)
      }
    }
    if (i < sockets.length - 1) {
      await sleep(300 + Math.floor(Math.random() * 350))
    }
  }

  return {
    ok: reacted > 0,
    reacted,
    failed,
    totalSessions: sockets.length,
    emojisUsed,
    channelJid,
    channelName,
    error: reacted > 0 ? '' : (lastError || 'Native channel react failed')
  }
}

// ==============================================================================
// ENGINE 2: Configurable 2,000+ Boost API / SMM Panel + RCHV2 Integration
// ==============================================================================
function getBoostConfig() {
  return {
    smmUrl: String(process.env.RCH_BOOST_URL || process.env.SMM_API_URL || global.APIs?.rchBoost || '').trim(),
    smmKey: decrypt(String(process.env.RCH_BOOST_KEY || process.env.SMM_API_KEY || global.apiKeys?.rchBoost || '').trim()),
    smmServices: String(process.env.RCH_BOOST_SERVICE || process.env.SMM_RCH_SERVICE || global.apiKeys?.rchBoostService || '')
      .split(',').map((s) => s.trim()).filter(Boolean),
    rchv2Url: String(process.env.RCHV2_URL || global.APIs?.rchv2 || '').trim(),
    rchv2Key: decrypt(String(process.env.RCHV2_API_KEY || global.apiKeys?.rchv2 || '').trim())
  }
}

async function reactBoostApi(parsed, emojiPool, targetCount = MIN_BOOST_COUNT) {
  const cfg = getBoostConfig()
  const count = Math.max(MIN_BOOST_COUNT, Math.min(MAX_BOOST_COUNT, Number(targetCount) || MIN_BOOST_COUNT))

  if (cfg.smmUrl && cfg.smmKey && cfg.smmServices.length) {
    const services = cfg.smmServices
    const perSvc = Math.ceil(count / services.length)
    const orderIds = []
    let totalOrdered = 0
    const errs = []

    for (let i = 0; i < services.length; i++) {
      const svcId = services[i]
      const qty = (i === services.length - 1) ? Math.max(100, count - totalOrdered) : perSvc
      try {
        const body = new URLSearchParams({
          key: cfg.smmKey,
          action: 'add',
          service: svcId,
          link: parsed.url,
          quantity: String(qty)
        }).toString()
        const { data } = await axios.post(cfg.smmUrl, body, {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
          timeout: 25000
        })
        if (data && (data.order || data.order_id || data.status === true || data.success === true)) {
          orderIds.push(String(data.order || data.order_id || 'OK'))
          totalOrdered += qty
        } else {
          errs.push(`S${svcId}: ${data?.error || data?.message || 'rejected'}`)
        }
      } catch (e) {
        errs.push(`S${svcId}: ${e?.response?.data?.error || e.message}`)
      }
    }

    if (orderIds.length) {
      return {
        configured: true,
        ok: true,
        provider: 'SMM Boost Panel',
        quantity: totalOrdered,
        orders: orderIds,
        emojis: emojiPool.slice(0, Math.max(services.length, 6))
      }
    }
    return { configured: true, ok: false, provider: 'SMM Boost Panel', error: errs.join('; ') || 'SMM order failed' }
  }

  if (cfg.rchv2Url && cfg.rchv2Key) {
    const emojisStr = emojiPool.slice(0, 8).join(',')
    const headers = { 'x-api-key': cfg.rchv2Key, 'Content-Type': 'application/json', 'User-Agent': UA }
    try {
      let data
      try {
        ({ data } = await axios.post(cfg.rchv2Url, { url: parsed.url, emoji: emojisStr, reaction: emojisStr, quantity: count }, { headers, timeout: 35000 }))
      } catch (e) {
        const st = e.response?.status
        if (st !== 404 && st !== 405) throw e
        ({ data } = await axios.get(cfg.rchv2Url, { params: { url: parsed.url, emoji: emojisStr, quantity: count }, headers, timeout: 35000 }))
      }
      const ok = data && (data.status === true || data.success === true || data.status === 'success' || data.code === 200)
      if (ok) {
        return { configured: true, ok: true, provider: 'RCHV2 API', quantity: count, orders: [String(data?.order || data?.id || 'QUEUED')], emojis: emojiPool.slice(0, 8) }
      }
      return { configured: true, ok: false, provider: 'RCHV2 API', error: data?.message || data?.error || 'rejected' }
    } catch (e) {
      return { configured: true, ok: false, provider: 'RCHV2 API', error: e?.response?.data?.message || e.message }
    }
  }

  return { configured: false, ok: false, provider: '', error: '' }
}

// ==============================================================================
// ENGINE 3: ALL 7 MERGED EXTERNAL REACT APIs (Run concurrently for max reactions!)
// ==============================================================================
function loadVipState() {
  let state = { keyIndex: 0, keys: RCH_DEFAULT_KEYS, lastSync: 0 }
  try {
    if (fs.existsSync(STATE_FILE)) {
      const data = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
      if (typeof data.keyIndex === 'number') state.keyIndex = data.keyIndex
      if (Array.isArray(data.keys) && data.keys.length) state.keys = data.keys
      if (typeof data.lastSync === 'number') state.lastSync = data.lastSync
    }
  } catch {}
  return state
}

function saveVipState(state) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true })
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
  } catch {}
}

async function syncVipKeys() {
  try {
    const authRes = await axios.post(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${RCH_FIREBASE_API_KEY}`, { returnSecureToken: true }, { headers: { Referer: 'https://reactionwa.online/', 'User-Agent': UA }, timeout: 8000 })
    const idToken = authRes.data?.idToken
    if (!idToken) return
    const dbRes = await axios.get(`${RCH_RTDB_URL}?auth=${idToken}`, { timeout: 8000 })
    if (!dbRes.data || typeof dbRes.data !== 'object') return
    const freshKeys = []
    for (const [name, val] of Object.entries(dbRes.data)) {
      if (val && val.active !== false && val.apiKey) {
        freshKeys.push({ name, apiKey: val.apiKey, domain: val.domain === '*' ? 'https://reactionwa.online' : (val.domain || 'https://reactionwa.online') })
      }
    }
    if (freshKeys.length) {
      const st = loadVipState()
      st.keys = freshKeys
      st.lastSync = Date.now()
      saveVipState(st)
    }
  } catch {}
}

// 3A) ReactionWA.online VIP Queue
async function tryReactionWa(parsed, diverse5) {
  const commaEmojis = diverse5.join(', ')
  const st = loadVipState()
  const keys = st.keys?.length ? st.keys : RCH_DEFAULT_KEYS
  let lastErr = 'busy'
  for (let i = 0; i < Math.min(keys.length, 3); i++) {
    const keyObj = keys[(st.keyIndex + i) % keys.length]
    const origin = keyObj.domain === '*' ? 'https://reactionwa.online' : keyObj.domain
    try {
      const { data } = await axios.post(RCH_API_ENDPOINT, { url: parsed.url, reaction: commaEmojis }, {
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          Referer: origin.endsWith('/') ? origin : `${origin}/`,
          'x-api-key': keyObj.apiKey,
          'User-Agent': UA
        },
        timeout: 15000
      })
      if (data && (data.success === true || data.status === 'success')) {
        st.keyIndex = (st.keyIndex + i + 1) % keys.length
        saveVipState(st)
        return `ReactionWA (${diverse5.join('')})`
      }
      lastErr = data?.error || data?.message || 'rejected'
    } catch (e) {
      lastErr = e?.response?.data?.error || e.message
    }
  }
  throw new Error(lastErr)
}

// 3B) Furina Kaze / Anzz + Supabase 3-Step Handshake Flow (from rch-furina.js)
async function tryFurinaAnzz(parsed, diverse5) {
  const anzz = String(process.env.RCH_ANZZ_KEY || global.rchKeys?.furinaAnzz || '').trim()
  const supa = String(process.env.RCH_SUPABASE_KEY || global.rchKeys?.furinaSupabase || '').trim()
  if (!anzz || !supa) throw new Error('keys not configured')

  const username = `usr_${crypto.randomBytes(6).toString('hex')}`
  const clientId = `zr_${crypto.randomBytes(10).toString('hex')}`
  const base = {
    'User-Agent': MOBILE_UA,
    Origin: FURINA_FRONTEND,
    Referer: `${FURINA_FRONTEND}/`,
    'Accept-Language': 'en-US,en;q=0.9'
  }

  let lastErr = null
  for (let attempt = 1; attempt <= 2; attempt++) {
    const agent = attempt > 1 ? await nextProxyAgent() : null
    const opt = { timeout: 22000, ...(agent ? { httpAgent: agent, httpsAgent: agent, proxy: false } : {}) }
    try {
      const s1 = await axios.post(
        FURINA_SUPABASE_RPC,
        { p_client_id: clientId, p_username: username },
        {
          ...opt,
          headers: {
            ...base,
            Apikey: supa,
            Authorization: `Bearer ${supa}`,
            'Content-Type': 'application/json',
            'X-Client-Info': 'supabase-js/2.112.4; runtime=web'
          }
        }
      )
      if (!s1.data?.success) throw new Error('Supabase register failed')

      const s2 = await axios.post(
        FURINA_HANDSHAKE_API,
        { client_id: clientId },
        { ...opt, headers: { ...base, 'X-Api-Key': anzz, 'Content-Type': 'application/json' } }
      )
      if (!s2.data?.ok || !s2.data?.token) throw new Error('Handshake token missing')

      const s3 = await axios.post(
        FURINA_REACT_API,
        { url: parsed.url, reactions: diverse5 },
        { ...opt, headers: { ...base, 'X-Api-Key': anzz, 'X-Handshake-Token': s2.data.token, 'Content-Type': 'application/json' } }
      )
      if (!s3.data?.ok || !s3.data?.data?.success) throw new Error(s3.data?.message || 'Anzz rejected reaction')
      return `Furina/Anzz (${diverse5.join('')})`
    } catch (e) {
      lastErr = e
      const st = e?.response?.status || 0
      if (![403, 429, 502, 503].includes(st)) break
    }
  }
  throw new Error(lastErr?.response?.data?.message || lastErr?.message || 'failed')
}

// 3C) Furina2 Whyux-Xec API with 4-Key Rotation (from rch-furina2.js)
async function tryFurinaWhyux(parsed, diverse5) {
  const envKeys = process.env.RCH_WHYUX_KEYS ? process.env.RCH_WHYUX_KEYS.split(',').map((s) => s.trim()).filter(Boolean) : []
  const pool = [...(envKeys.length ? envKeys : (global.rchKeys?.furinaWhyux || []))].sort(() => Math.random() - 0.5)
  if (!pool.length) pool.push('')

  const emoji = diverse5.join(',')
  let lastErr = 'no keys'
  for (const key of pool) {
    try {
      const res = await axios.get(WHYUX_API, {
        params: { link: parsed.url, emoji },
        headers: { 'x-api-key': key, 'User-Agent': UA },
        timeout: 20000,
        validateStatus: () => true
      })
      const d = res.data || {}
      if (d.success === true || d.status === true || d.status === 'success') {
        return `Whyux-Xec (${diverse5.join('')})`
      }
      lastErr = d.details?.message || d.error || d.message || `HTTP ${res.status}`
    } catch (e) {
      lastErr = e.message
    }
  }
  throw new Error(lastErr)
}

// 3D) Rimuru & Haimiya2 FAA API (from rch-rimuru.js + lib/haimiya/plugins/tools/rch2.js)
async function tryFaaApi(parsed, diverse5) {
  const base = String(global.APIs?.faa || 'https://api-faa.my.id').replace(/\/+$/, '')
  const joined = diverse5.join('')
  const paramSets = [
    { url: parsed.url, react: joined },
    { url: parsed.url, link: parsed.url, react: joined, emoji: joined, reaction: joined, apikey: 'faa-ganteng-sekali' }
  ]
  let lastErr = 'unavailable'
  for (const params of paramSets) {
    try {
      const { data } = await axios.get(`${base}/faa/react-channel`, {
        params,
        headers: { 'User-Agent': UA },
        timeout: 18000
      })
      if (!isApiBad(data) && (data?.status === true || data?.success === true || data?.status === 'success' || data?.code === 200)) {
        return `FAA (${joined})`
      }
      lastErr = isApiBad(data) || 'rejected'
    } catch (e) {
      lastErr = e?.response?.data?.message || `HTTP ${e?.response?.status || ''}` || e.message
    }
  }
  throw new Error(lastErr)
}

// 3E) Haimiya4 / Haimiya Cloud API (from rch-haimiya4.js + rch.js)
async function tryCloudApi(parsed, diverse5) {
  if (global.rchCloud === false) throw new Error('disabled')
  const emoji = diverse5[0] || '🔥'
  let lastErr = null
  for (let attempt = 1; attempt <= 2; attempt++) {
    const agent = attempt > 1 ? await nextProxyAgent() : null
    try {
      const { data } = await axios.get(CLOUD_API, {
        params: { link: parsed.url, emoji },
        headers: { 'User-Agent': UA },
        timeout: 16000,
        ...(agent ? { httpAgent: agent, httpsAgent: agent, proxy: false } : {})
      })
      if (data && (data.status === true || data.status === 200 || data.success === true)) {
        return `Cloud (${emoji})`
      }
      lastErr = new Error(data?.message || data?.msg || 'rejected')
    } catch (e) {
      lastErr = e
      if (![403, 429, 502, 503].includes(e?.response?.status || 0)) break
    }
  }
  throw new Error(lastErr?.response?.data?.message || lastErr?.message || 'failed')
}

// 3F) Haimiya Kureza Tools API (from rch-haimiya.js)
async function tryKurezaApi(parsed, diverse5) {
  const apiKey = String(process.env.KUREZA_KEY || global.kurezaKey || global.rchKeys?.kureza || '').trim()
  if (!apiKey) throw new Error('KUREZA_KEY not set')
  const emoji = diverse5[0] || '👍'
  const { data } = await axios.get(KUREZA_API, {
    params: { apikey: apiKey, url: parsed.url, reaction: emoji },
    headers: { 'User-Agent': UA },
    timeout: 20000
  })
  const bad = isApiBad(data)
  if (bad) throw new Error(bad)
  return `Kureza (${emoji})`
}

// 3G) Haimiya3 Xrina API (from rch-haimiya3.js)
async function tryXrinaApi(parsed, diverse5) {
  const apikey = String(process.env.XRINA_API_KEY || global.xrinakey || global.apiKeys?.xrina || global.rchKeys?.xrina || '').trim()
  if (!apikey) throw new Error('XRINA_API_KEY not set')
  const reaction = diverse5[0] || '👍'
  const { data } = await axios.get(XRINA_API, {
    params: { url: parsed.url, reaction, apikey },
    headers: { 'User-Agent': UA },
    timeout: 20000
  })
  if (!data || !data.status) throw new Error(data?.message || 'rejected')
  return `Xrina (${reaction})`
}

// Run ALL 7 merged external APIs concurrently with different slices of the emoji pool!
async function reactExternalFreeApis(parsed, emojiPool) {
  syncVipKeys().catch(() => {})
  const sliceFor = (offset, len = 5) => {
    const out = []
    for (let i = 0; i < len; i++) out.push(emojiPool[(offset + i) % emojiPool.length])
    return out
  }

  const jobs = [
    ['ReactionWA', () => tryReactionWa(parsed, sliceFor(0, 5))],
    ['Furina/Anzz', () => tryFurinaAnzz(parsed, sliceFor(1, 5))],
    ['Whyux-Xec', () => tryFurinaWhyux(parsed, sliceFor(2, 5))],
    ['FAA', () => tryFaaApi(parsed, sliceFor(3, 4))],
    ['Cloud', () => tryCloudApi(parsed, sliceFor(4, 2))],
    ['Kureza', () => tryKurezaApi(parsed, sliceFor(5, 2))],
    ['Xrina', () => tryXrinaApi(parsed, sliceFor(6, 2))]
  ]

  const settled = await Promise.allSettled(jobs.map(([, fn]) => fn()))
  const succeeded = []
  const errors = []

  settled.forEach((res, idx) => {
    const name = jobs[idx][0]
    if (res.status === 'fulfilled' && res.value) {
      succeeded.push(res.value)
    } else {
      const msg = res.status === 'rejected' ? (res.reason?.message || String(res.reason)) : 'failed'
      // Don't spam optional unconfigured keys into errors unless all fail
      errors.push(`${name}: ${msg}`)
    }
  })

  return { ok: succeeded.length > 0, providers: succeeded, errors, totalTried: jobs.length }
}

// Diagnostic check for `.rch status`
async function checkReactEngines(primarySock) {
  const sockets = collectConnectedSockets(primarySock)
  const boostCfg = getBoostConfig()
  const whyuxKeys = (process.env.RCH_WHYUX_KEYS ? process.env.RCH_WHYUX_KEYS.split(',').filter(Boolean) : (global.rchKeys?.furinaWhyux || [])).length
  const hasAnzz = !!(process.env.RCH_ANZZ_KEY || global.rchKeys?.furinaAnzz) && !!(process.env.RCH_SUPABASE_KEY || global.rchKeys?.furinaSupabase)
  const hasKureza = !!(process.env.KUREZA_KEY || global.kurezaKey || global.rchKeys?.kureza)
  const hasXrina = !!(process.env.XRINA_API_KEY || global.xrinakey || global.apiKeys?.xrina || global.rchKeys?.xrina)
  const hasBoost = !!((boostCfg.smmUrl && boostCfg.smmKey && boostCfg.smmServices.length) || (boostCfg.rchv2Url && boostCfg.rchv2Key))

  const ping = (url) =>
    axios.get(url, { headers: { 'User-Agent': UA }, timeout: 6000, validateStatus: () => true })
      .then((r) => (r.status < 500 ? `Online ✅ (${r.status})` : `Busy ⚠️ (${r.status})`))
      .catch(() => 'Offline ❌')

  const [anzzSt, whyuxSt, faaSt, cloudSt] = await Promise.all([
    ping('https://anzzmodsofficial.edgeone.dev/'),
    ping('https://react.whyux-xec.my.id/'),
    ping(String(global.APIs?.faa || 'https://api-faa.my.id')),
    ping('https://api-cloud.my.id/')
  ])

  return {
    sessions: sockets.length,
    boost: hasBoost ? 'Configured ✅' : 'Not Set (SMM ENV)',
    reactionwa: `${(loadVipState().keys || RCH_DEFAULT_KEYS).length} VIP keys ✅`,
    furinaAnzz: hasAnzz ? anzzSt : 'Key Missing ⚠️',
    whyux: whyuxKeys ? `${whyuxKeys} keys • ${whyuxSt}` : 'Key Missing ⚠️',
    faa: faaSt,
    cloud: cloudSt,
    kureza: hasKureza ? 'Key Ready ✅' : 'Optional (KUREZA_KEY)',
    xrina: hasXrina ? 'Key Ready ✅' : 'Optional (XRINA_API_KEY)'
  }
}

// Main Orchestrator: runs Native Multi-Session Swarm + Boost API + ALL 7 External APIs in parallel
async function runChannelReact(primarySock, rawInput) {
  const parsed = parsePostUrl(rawInput)
  if (!parsed) {
    return {
      ok: false,
      error: 'Sahi WhatsApp Channel *post* link dein (akhir mein message ID zaroori hai).\nMisaal: https://whatsapp.com/channel/0029Vb7JOvhEwEjnQgO8Ui3d/158'
    }
  }

  const rest = String(rawInput || '').replace(LINK_RE, '').trim()
  const userEmojis = extractEmojis(rest)
  const emojiPool = buildEmojiPool(userEmojis)
  const targetCount = parseTargetCount(rest)

  const [nativeRes, boostRes, extRes] = await Promise.all([
    reactNativeSwarm(primarySock, parsed, emojiPool).catch((e) => ({ ok: false, reacted: 0, totalSessions: 0, emojisUsed: [], channelName: '', error: e.message })),
    reactBoostApi(parsed, emojiPool, targetCount).catch((e) => ({ configured: true, ok: false, provider: 'Boost API', error: e.message })),
    reactExternalFreeApis(parsed, emojiPool).catch((e) => ({ ok: false, providers: [], errors: [e.message], totalTried: 7 }))
  ])

  const anySuccess = !!(nativeRes.ok || boostRes.ok || extRes.ok)
  return {
    ok: anySuccess,
    parsed,
    targetCount,
    emojiPool,
    native: nativeRes,
    boost: boostRes,
    external: extRes
  }
}

module.exports = {
  MIN_BOOST_COUNT,
  DEFAULT_EMOJI_POOL,
  parsePostUrl,
  extractEmojis,
  buildEmojiPool,
  parseTargetCount,
  collectConnectedSockets,
  reactNativeSwarm,
  reactBoostApi,
  reactExternalFreeApis,
  checkReactEngines,
  runChannelReact
}
