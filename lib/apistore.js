// cr: Abdul MD
// lib/apistore.js — Naye APIs add karein (naam + key) aur custom API endpoints, bina code change kiye.
// File: <DATA_DIR>/database/apis.json (isay kabhi GitHub par upload na karein)
'use strict'
const fs = require('fs')
const path = require('path')

const fileOf = () => path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, '..'), 'database', 'apis.json')

const KNOWN = [
  'GEMINI_API_KEY', 'GROQ_API_KEY', 'AQUA_API_KEY', 'LOADER_API_KEY', 'TOPMEDIA_API_KEY', 'LOLHUMAN_API_KEY',
  'NEOXR_API_KEY', 'THERESAV_API_KEY', 'VXAPI_KEY', 'IZZXD_KEY', 'REMOVEBG_KEY', 'VERCEL_TOKEN',
  'SHOPPANEL_API_KEY', 'VAMX_API_KEY', 'RCH_BOOST_URL', 'RCH_BOOST_KEY', 'RCH_BOOST_SERVICE', 'YTDLP_PROXY', 'YT_COOKIES_B64'
]
const GLOBALS = {
  GEMINI_API_KEY: 'geminikey', GROQ_API_KEY: 'groqkey', AQUA_API_KEY: 'aquakey', LOADER_API_KEY: 'loaderkey',
  TOPMEDIA_API_KEY: 'topmediakey', LOLHUMAN_API_KEY: 'lolkey', NEOXR_API_KEY: 'neoxrkey',
  THERESAV_API_KEY: 'theresavkey', IZZXD_KEY: 'izzxdkey'
}
// System / security variables yahan se kabhi change nahi hote
const BLOCKED = /^(TELEGRAM_|OWNER_|RAILWAY_|NODE_|NPM_|LD_|DYLD_|PAIRING_|DATA_|UPDATE_)/
const original = new Map()

function load() {
  try {
    const d = JSON.parse(fs.readFileSync(fileOf(), 'utf8'))
    return { keys: d.keys || {}, endpoints: d.endpoints || {} }
  } catch (e) {
    if (e.code !== 'ENOENT') console.log('[APISTORE] apis.json read nahi hui:', e.message)
    return { keys: {}, endpoints: {} }
  }
}
function persist(d) {
  const f = fileOf()
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f + '.tmp', JSON.stringify(d, null, 2), { mode: 0o600 })
  fs.renameSync(f + '.tmp', f)
}

function normKeyName(raw) {
  let n = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  if (!/^[A-Z][A-Z0-9_]{1,40}$/.test(n)) return { error: 'Naam 2-40 characters (A-Z, 0-9, _) ka ho aur letter se shuru ho.' }
  if (!KNOWN.includes(n) && !/_(KEY|APIKEY|TOKEN|URL|API|SERVICE)$/.test(n)) n += '_API_KEY'
  if (BLOCKED.test(n)) return { error: `${n} system variable hai. Isay sirf Railway → Variables se set karein.` }
  return { name: n }
}

function applyOne(name, value) {
  if (!original.has(name)) original.set(name, process.env[name])
  const v = value === undefined ? original.get(name) : value
  if (v === undefined) delete process.env[name]
  else process.env[name] = v
  if (GLOBALS[name] && global[GLOBALS[name]] !== undefined) global[GLOBALS[name]] = v || ''
  if (name === 'VXAPI_KEY' && global.apikey) global.apikey.vxapi = v || ''
}

function applyAll() {
  for (const [n, e] of Object.entries(load().keys)) {
    if (!normKeyName(n).error) applyOne(n, e.value)
  }
}

function setKey(rawName, value) {
  const k = normKeyName(rawName)
  if (k.error) return { ok: false, error: k.error }
  const v = String(value || '').trim()
  if (!v || v.length > 200000 || /[\r\n\0]/.test(v)) return { ok: false, error: 'Key khali ya ghalat hai (ek hi line mein bhejein).' }
  const d = load()
  d.keys[k.name] = { value: v, addedAt: Date.now() }
  persist(d)
  applyOne(k.name, v)
  return { ok: true, name: k.name }
}

const normEndpointName = (raw) => {
  const n = String(raw || '').trim().toLowerCase()
  return /^[a-z0-9_-]{2,24}$/.test(n) ? n : ''
}

function checkUrlTemplate(raw) {
  const url = String(raw || '').trim()
  const m = url.match(/^https?:\/\/([^/?#]+)/i)
  if (!m) return 'URL http:// ya https:// se shuru hona chahiye.'
  if (/[{}]/.test(m[1])) return '{q} ya {key} domain mein nahi ho sakta.'
  try { new URL(url.replace(/\{(q|key)\}/g, 'x')) } catch { return 'URL ghalat hai.' }
  return ''
}

// Naam kisi pehle se maujood WhatsApp command se takraye na
function commandTaken(name) {
  try { return global.__vanPlugins().some((p) => [].concat(p.command || []).some((c) => String(c).toLowerCase() === name)) } catch { return false }
}
const getEndpoint = (name) => load().endpoints[normEndpointName(name)] || null
const getKey = (name) => load().keys[name]?.value || ''

// JSON jawab mein se asal cheez nikalein ({"result": "..."} -> ...)
const PICK = ['result', 'answer', 'response', 'reply', 'message', 'text', 'joke', 'quote', 'output', 'data', 'url', 'link', 'image']
function pickValue(j, depth = 0) {
  if (typeof j === 'string') return j.trim()
  if (!j || typeof j !== 'object' || depth > 3) return ''
  if (Array.isArray(j)) return pickValue(j[0], depth + 1)
  for (const k of PICK) {
    if (j[k] === undefined) continue
    const v = pickValue(j[k], depth + 1)
    if (v) return v
  }
  return ''
}
const MEDIA_URL = /^https?:\/\/\S+\.(jpe?g|png|webp|mp4|mp3|m4a|ogg)(\?\S*)?$/i

function setEndpoint(rawName, url, key = '') {
  const name = normEndpointName(rawName)
  if (!name) return { ok: false, error: 'API naam 2-24 characters (a-z, 0-9, - _) ka ho.' }
  const bad = checkUrlTemplate(url)
  if (bad) return { ok: false, error: bad }
  if (commandTaken(name)) return { ok: false, error: `.${name} pehle se bot ki command hai. Koi aur naam rakhein.` }
  const d = load()
  d.endpoints[name] = { url: String(url).trim(), key: String(key || '').trim(), public: !!d.endpoints[name]?.public, addedAt: Date.now() }
  persist(d)
  return { ok: true, name }
}

function setPublic(name, val) {
  const d = load()
  const e = d.endpoints[normEndpointName(name)]
  if (!e) return false
  e.public = !!val
  persist(d)
  return true
}

function remove(rawName) {
  const d = load()
  const ep = normEndpointName(rawName)
  if (ep && d.endpoints[ep]) {
    delete d.endpoints[ep]
    persist(d)
    return { ok: true, name: ep, type: 'endpoint' }
  }
  const k = normKeyName(rawName)
  if (k.name && d.keys[k.name]) {
    delete d.keys[k.name]
    persist(d)
    applyOne(k.name, undefined)
    return { ok: true, name: k.name, type: 'key' }
  }
  return { ok: false, error: 'Ye API list mein nahi hai.' }
}

const mask = (v) => (String(v).length > 10 ? `${String(v).slice(0, 4)}…${String(v).slice(-3)}` : '••••')

function list() {
  const d = load()
  return {
    keys: Object.entries(d.keys).map(([name, e]) => ({ name, masked: mask(e.value) })),
    endpoints: Object.entries(d.endpoints).map(([name, e]) => {
      let host = ''
      try { host = new URL(e.url.replace(/\{(q|key)\}/g, 'x')).host } catch {}
      return { name, host, public: !!e.public, hasKey: !!e.key }
    })
  }
}

// SSRF-safe download; key doosre domain par redirect mein nahi jati
async function download(start, key, keyOrigin, fetchImpl) {
  const { assertPublicUrl } = require('./safeurl.js')
  const MAX = 15 * 1024 * 1024
  let url = start
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicUrl(url)
    const headers = { 'User-Agent': 'AbdulMD/6.5' }
    if (key && new URL(url).origin === keyOrigin) {
      headers.Authorization = `Bearer ${key}`
      headers['x-api-key'] = key
    }
    let res
    try {
      res = await fetchImpl(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(30000) })
    } catch {
      throw new Error('API se connection nahi ho saka (timeout ya network).')
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location'), url).href
      continue
    }
    if (!res.ok) throw new Error(`API ne HTTP ${res.status} diya.`)
    const chunks = []
    let size = 0
    for await (const c of res.body || []) {
      size += c.length
      if (size > MAX) throw new Error('API response bohot bada hai (15MB+).')
      chunks.push(c)
    }
    const buffer = Buffer.concat(chunks)
    const type = String(res.headers.get('content-type') || '').toLowerCase()
    const kind = /^image\/(jpe?g|png|webp)/.test(type) ? 'image' : /^video\//.test(type) ? 'video' : /^audio\//.test(type) ? 'audio' : /json|^text\/|xml/.test(type) || !type ? 'text' : 'file'
    return { kind, type, buffer, text: '' }
  }
  throw new Error('Bohot zyada redirects.')
}

// Custom endpoint call
async function call(name, query, { allowPrivate = false, fetchImpl = fetch } = {}) {
  const e = getEndpoint(name)
  if (!e) throw new Error('Ye API maujood nahi hai.')
  if (!allowPrivate && !e.public) throw new Error('Ye API sirf owner/admin ke liye hai.')
  const url = e.url.replace(/\{q\}/g, encodeURIComponent(String(query || '').slice(0, 1000))).replace(/\{key\}/g, encodeURIComponent(e.key))
  const headerKey = e.url.includes('{key}') ? '' : e.key
  let r = await download(url, headerKey, new URL(url).origin, fetchImpl)
  if (r.kind !== 'text') return r
  let text = r.buffer.toString('utf8')
  try {
    const json = JSON.parse(text)
    const value = pickValue(json)
    if (MEDIA_URL.test(value) && !(e.key && value.includes(e.key))) {
      const media = await download(value, '', '', fetchImpl)
      if (media.kind !== 'text') return media
    }
    text = value || JSON.stringify(json, null, 2)
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
  }
  if (e.key) text = text.split(e.key).join('***')
  return { ...r, text: text.slice(0, 3500) || '(khali response)' }
}

module.exports = { getEndpoint, getKey, commandTaken, pickValue, KNOWN, normKeyName, setKey, setEndpoint, setPublic, remove, list, call, applyAll, checkUrlTemplate, normEndpointName }
