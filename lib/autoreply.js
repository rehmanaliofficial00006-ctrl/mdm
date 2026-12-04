// cr: Abdul MD
// lib/autoreply.js — Custom Keyword Auto-Reply Engine (supports {name}, {bot}, {time}, anti-spam cooldown)
'use strict'
const st = require('./jstore.js').open('autoreply', {
  enabled: true,
  rules: {} // keyword_lower -> { reply, exact, addedAt }
})

if (!st.data.rules || typeof st.data.rules !== 'object') {
  st.data.rules = {}
  st.flush()
}

const cool = new Map()
const COOL_MS = 10000

function isEnabled() {
  return st.data.enabled !== false
}

function setEnabled(val) {
  st.data.enabled = !!val
  st.flush()
  return st.data.enabled
}

function add(keyword, replyText, { exact = false } = {}) {
  const k = String(keyword || '').trim().toLowerCase()
  const r = String(replyText || '').trim()
  if (!k || k.length < 2 || k.length > 60) throw new Error('Keyword 2 se 60 characters ka hona chahiye.')
  if (!r || r.length > 1000) throw new Error('Reply text 1 se 1000 characters ka hona chahiye.')
  if (Object.keys(st.data.rules).length >= 100 && !st.data.rules[k]) {
    throw new Error('Max 100 auto-reply rules allowed hain.')
  }
  st.data.rules[k] = { reply: r, exact: !!exact, addedAt: Date.now() }
  st.flush()
  return { keyword: k, ...st.data.rules[k] }
}

function remove(keyword) {
  const k = String(keyword || '').trim().toLowerCase()
  if (!k || !st.data.rules[k]) return false
  delete st.data.rules[k]
  st.flush()
  return true
}

function list() {
  return Object.entries(st.data.rules || {}).map(([keyword, v]) => ({
    keyword,
    reply: v.reply,
    exact: !!v.exact,
    addedAt: v.addedAt || 0
  }))
}

function match(body, { from, pushName = 'Dost', botName = 'Abdul MD' } = {}) {
  if (!isEnabled()) return null
  const text = String(body || '').trim().toLowerCase()
  if (!text || text.length > 300) return null
  // Never trigger on prefixed commands
  if (/^[./!#$]/.test(text)) return null

  const entries = Object.entries(st.data.rules || {})
  if (!entries.length) return null

  for (const [kw, cfg] of entries) {
    const hit = cfg.exact ? text === kw : (text === kw || text.includes(kw))
    if (!hit) continue
    const ck = `${from}:${kw}`
    const now = Date.now()
    if (now - (cool.get(ck) || 0) < COOL_MS) return null
    cool.set(ck, now)
    if (cool.size > 500) {
      for (const [k, t] of cool) if (now - t > 60000) cool.delete(k)
    }
    const pkt = new Date().toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hour12: true })
    return String(cfg.reply || '')
      .replace(/\{name\}/gi, pushName || 'Dost')
      .replace(/\{bot\}/gi, botName || 'Abdul MD')
      .replace(/\{time\}/gi, pkt)
  }
  return null
}

module.exports = { isEnabled, setEnabled, add, remove, list, match }
