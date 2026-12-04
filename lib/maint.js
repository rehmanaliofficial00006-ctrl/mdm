// cr: Abdul MD
// lib/maint.js — Global Bot Maintenance Mode (Synced between Telegram & WhatsApp)
'use strict'
const st = require('./jstore.js').open('maintenance', {
  enabled: false,
  reason: 'System upgrade & maintenance chal rahi hai. Thori der baad dobara try karein.',
  updatedAt: 0
})

const lastNotice = new Map()
const NOTICE_COOLDOWN_MS = 15000

function get() {
  return {
    enabled: !!st.data.enabled,
    reason: String(st.data.reason || 'System maintenance chal rahi hai. Thori der baad try karein.'),
    updatedAt: st.data.updatedAt || 0
  }
}

function isEnabled() {
  return !!st.data.enabled
}

function set(enabled, reason) {
  st.data.enabled = !!enabled
  if (typeof reason === 'string' && reason.trim()) {
    st.data.reason = reason.trim().slice(0, 240)
  }
  st.data.updatedAt = Date.now()
  st.flush()
  return get()
}

function toggle() {
  return set(!isEnabled())
}

function canNotify(key) {
  const now = Date.now()
  const prev = lastNotice.get(key) || 0
  if (now - prev < NOTICE_COOLDOWN_MS) return false
  lastNotice.set(key, now)
  if (lastNotice.size > 500) {
    for (const [k, t] of lastNotice) if (now - t > 60000) lastNotice.delete(k)
  }
  return true
}

function buildMessage(botName = 'Abdul MD') {
  const m = get()
  return [
    `🛠️ *${String(botName).toUpperCase()} — MAINTENANCE MODE*`,
    '',
    `⚠️ ${m.reason}`,
    '',
    '_Owner commands active hain; public commands jald restore ho jayein gi._'
  ].join('\n')
}

module.exports = { get, isEnabled, set, toggle, canNotify, buildMessage }
