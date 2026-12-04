// cr: Abdul MD
// lib/promocode.js — Shared VIP / Premium Promo Code System (Synced between Telegram & WhatsApp)
'use strict'
const crypto = require('crypto')
const config = require('../config.js')
const premx = require('./premx.js')
const st = require('./jstore.js').open('promocodes', { codes: {} })

if (!st.data.codes || typeof st.data.codes !== 'object') {
  st.data.codes = {}
  st.flush()
}

function normCode(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '')
}

function genCode() {
  return 'ABDUL-' + crypto.randomBytes(3).toString('hex').toUpperCase()
}

function create({ days = 7, maxUses = 1, code = '', createdBy = 'owner' } = {}) {
  const d = parseFloat(days)
  if (!Number.isFinite(d) || d <= 0 || d > 3650) {
    throw new Error('Days 1 se 3650 ke darmiyan honi chahiye.')
  }
  const max = parseInt(maxUses, 10)
  if (!Number.isInteger(max) || max < 1 || max > 1000) {
    throw new Error('Max uses 1 se 1000 ke darmiyan hona chahiye.')
  }
  let c = normCode(code) || genCode()
  if (c.length < 4 || c.length > 24) {
    throw new Error('Code length 4 se 24 characters (A-Z, 0-9, -, _) honi chahiye.')
  }
  if (st.data.codes[c]) {
    throw new Error(`Code "${c}" pehle se mojood hai.`)
  }
  const entry = {
    code: c,
    days: d,
    maxUses: max,
    usedBy: [],
    createdBy: String(createdBy || 'owner'),
    createdAt: Date.now()
  }
  st.data.codes[c] = entry
  st.flush()
  return entry
}

function list() {
  return Object.values(st.data.codes || {}).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
}

function remove(rawCode) {
  const c = normCode(rawCode)
  if (!c || !st.data.codes[c]) return false
  delete st.data.codes[c]
  st.flush()
  return true
}

function redeem(rawCode, phoneOrJid) {
  const c = normCode(rawCode)
  if (!c) return { ok: false, error: 'Promo code likhein.' }
  const entry = st.data.codes[c]
  if (!entry) return { ok: false, error: `Code "${c}" invalid ya expire ho chuka hai.` }

  const digits = config.toDigits(phoneOrJid)
  if (!digits || digits.length < 10 || digits.length > 15) {
    return { ok: false, error: 'Valid WhatsApp number zaroori hai (e.g., 923XXXXXXXXX).' }
  }
  if (!Array.isArray(entry.usedBy)) entry.usedBy = []
  if (entry.usedBy.includes(digits)) {
    return { ok: false, error: `Aap (+${digits}) ye code pehle hi claim kar chuke hain.` }
  }
  if (entry.usedBy.length >= entry.maxUses) {
    return { ok: false, error: `Code "${c}" ki usage limit (${entry.maxUses}/${entry.maxUses}) poori ho chuki hai.` }
  }

  const until = premx.give(digits, entry.days)
  entry.usedBy.push(digits)
  st.flush()

  return {
    ok: true,
    code: c,
    phone: digits,
    days: entry.days,
    until,
    remainingUses: Math.max(0, entry.maxUses - entry.usedBy.length)
  }
}

module.exports = { normCode, create, list, remove, redeem }
