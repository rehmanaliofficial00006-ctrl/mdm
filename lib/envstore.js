// cr: Abdul MD
// lib/envstore.js — Telegram se .env variables add/edit. File: <DATA_DIR>/database/env.json (GitHub par upload na karein)
// Ye values Railway Variables aur .env file se upar chalti hain. Delete karne par purani value wapas aati hai.
'use strict'
const fs = require('fs')
const path = require('path')

const fileOf = () => path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, '..'), 'database', 'env.json')
// System variables, aur wo jin se aap Telegram bot se bahar lock ho sakte hain
const BLOCKED = /^(RAILWAY_.*|DATA_DIR|PORT|SERVER_PORT|PATH|HOME|SHELL|NODE_OPTIONS|NODE_PATH|LD_.*|DYLD_.*|NPM_.*|TELEGRAM_BOT_TOKEN|TELEGRAM_OWNER_ID|TELEGRAM_API_URL)$/
const original = new Map()

function load() {
  try { return JSON.parse(fs.readFileSync(fileOf(), 'utf8')).vars || {} } catch (e) {
    if (e.code !== 'ENOENT') console.log('[ENVSTORE] env.json read nahi hui:', e.message)
    return {}
  }
}
function persist(vars) {
  const f = fileOf()
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f + '.tmp', JSON.stringify({ vars }, null, 2), { mode: 0o600 })
  fs.renameSync(f + '.tmp', f)
}
function applyOne(name, value) {
  if (!original.has(name)) original.set(name, process.env[name])
  const v = value === undefined ? original.get(name) : value
  if (v === undefined) delete process.env[name]
  else process.env[name] = v
}
function applyAll() {
  for (const [n, v] of Object.entries(load())) if (!checkName(n).error) applyOne(n, String(v))
}

function checkName(raw) {
  const name = String(raw || '').trim().toUpperCase()
  if (!/^[A-Z][A-Z0-9_]{1,49}$/.test(name)) return { error: 'naam ghalat hai (A-Z, 0-9, _)' }
  if (BLOCKED.test(name)) return { error: 'protected (sirf Railway → Variables se)' }
  return { name }
}

// .env text -> { vars: [[NAME, value]], skipped: [{ name, reason }] }
function parse(text) {
  const found = new Map()
  const skipped = []
  for (const raw of String(text || '').replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, '')
    if (!line || line.startsWith('#')) continue
    const i = line.indexOf('=')
    if (i < 1) { skipped.push({ name: 'ek line', reason: 'NAAM=value format nahi' }); continue }
    const c = checkName(line.slice(0, i))
    let v = line.slice(i + 1).trim()
    if (v.length > 1 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) v = v.slice(1, -1)
    const shown = line.slice(0, i).trim().slice(0, 50)
    if (c.error) skipped.push({ name: shown, reason: c.error })
    else if (!v) skipped.push({ name: c.name, reason: 'value khali' })
    else if (v.includes('\0') || v.length > 200000) skipped.push({ name: c.name, reason: 'value ghalat' })
    else found.set(c.name, v)
  }
  return { vars: [...found], skipped }
}

function setMany(pairs) {
  const vars = load()
  const done = []
  for (const [n, v] of pairs) {
    const c = checkName(n)
    if (c.error || !String(v)) continue
    vars[c.name] = String(v)
    done.push(c.name)
  }
  persist(vars)
  for (const n of done) applyOne(n, vars[n])
  return done
}

function remove(name) {
  const vars = load()
  if (!(name in vars)) return false
  delete vars[name]
  persist(vars)
  applyOne(name, undefined)
  return true
}

const SECRET = /KEY|TOKEN|PASS|SECRET|COOKIE|PROXY|CODE|URL/
const list = () => Object.entries(load()).sort(([a], [b]) => a.localeCompare(b)).map(([name, v]) => ({ name, shown: SECRET.test(name) || v.length > 30 ? (v.length > 10 ? `${v.slice(0, 3)}…${v.slice(-2)}` : '••••') : v }))

module.exports = { applyAll, checkName, parse, setMany, remove, list }
