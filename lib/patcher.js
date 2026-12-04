// cr: Abdul MD
// lib/patcher.js — Telegram se upload hone wali update ZIP: check, install, changelog, rollback.
// Updates <DATA_DIR>/updates mein rehti hain, is liye Railway restart/redeploy ke baad bhi lagi rehti hain.
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { spawnSync } = require('child_process')
const { unzip } = require('./miniunzip.js')

const ROOT = path.join(__dirname, '..')
const storeDir = () => ((process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH) ? path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH, 'updates') : path.join(ROOT, '.updates'))
const stateFile = () => path.join(storeDir(), 'state.json')

const TOP_DIRS = ['plugins', 'lib', 'assets', 'media', 'scripts']
const ROOT_FILES = ['bot.js', 'index.js', 'config.js', 'settings.js']
const PROTECTED = ['start.js', 'lib/penv.js', 'lib/datadir.js', 'lib/patcher.js', 'lib/miniunzip.js']
const NOTES = /^(update|changelog|changes)\.(txt|md)$/i

const load = () => {
  try { return { overlay: {}, history: [], trial: null, report: null, seen: {}, ...JSON.parse(fs.readFileSync(stateFile(), 'utf8')) } }
  catch { return { overlay: {}, history: [], trial: null, report: null, seen: {} } }
}
function persist(s) {
  fs.mkdirSync(storeDir(), { recursive: true })
  fs.writeFileSync(stateFile() + '.tmp', JSON.stringify(s, null, 2))
  fs.renameSync(stateFile() + '.tmp', stateFile())
}
const read = (f) => { try { return fs.readFileSync(f) } catch { return null } }
const hash = (b) => (b === null ? null : crypto.createHash('sha256').update(b).digest('hex'))
function write(f, data) {
  fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(f, data)
}
const verFile = (id, kind, rel) => path.join(storeDir(), 'history', id, kind, rel)

function rejectReason(rel) {
  const parts = rel.split('/')
  if (rel.includes('\\') || rel.includes('\0') || path.isAbsolute(rel) || parts.some((p) => !p || p === '..' || p.startsWith('.'))) return 'ghair mehfooz path'
  if (parts.includes('node_modules') || parts.some((p) => /^(database|session|sessions)(\.seed)?$/.test(p))) return 'data/session folder'
  if (PROTECTED.includes(rel)) return 'protected system file'
  if (/^package(-lock)?\.json$|^Dockerfile$/.test(rel)) return 'naye packages ke liye GitHub deploy zaroori'
  if (parts.length === 1 ? !ROOT_FILES.includes(rel) : !TOP_DIRS.includes(parts[0])) return 'allowed folder mein nahi'
  return ''
}

// Poori project zip ya "my-update/plugins/..." jaisa wrapper folder ho to hata dein
function stripWrapper(entries) {
  const usable = entries.filter((e) => !e.name.startsWith('__MACOSX/'))
  const first = usable[0]?.name.split('/')[0]
  if (first && !TOP_DIRS.includes(first) && usable.every((e) => e.name.startsWith(first + '/'))) {
    return usable.map((e) => ({ ...e, name: e.name.slice(first.length + 1) }))
  }
  return usable
}

function isEsm(rel, incoming) {
  if (rel.endsWith('.mjs')) return true
  if (rel.endsWith('.cjs')) return false
  let dir = path.posix.dirname(rel)
  for (;;) {
    const key = dir === '.' ? 'package.json' : `${dir}/package.json`
    const pkg = incoming.get(key) || read(path.join(ROOT, key))
    if (pkg) { try { return JSON.parse(pkg).type === 'module' } catch { return false } }
    if (dir === '.') return false
    dir = path.posix.dirname(dir)
  }
}

// Sirf syntax check (code chalta nahi)
function syntaxError(rel, data, incoming) {
  if (rel.endsWith('.json')) {
    try { JSON.parse(data.toString('utf8').replace(/^﻿/, '')); return '' } catch (e) { return e.message }
  }
  if (!/\.(js|cjs|mjs)$/.test(rel)) return ''
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-'))
  try {
    const f = path.join(tmp, isEsm(rel, incoming) ? 'check.mjs' : 'check.cjs')
    fs.writeFileSync(f, data)
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8', timeout: 20000 })
    if (r.status === 0) return ''
    return (String(r.stderr).match(/\w*Error: .*/) || ['syntax error'])[0]
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

function prepare(zipBuffer, caption = '') {
  const entries = stripWrapper(unzip(zipBuffer))
  const incoming = new Map(entries.map((e) => [e.name, e.data]))
  const plan = { files: [], added: [], changed: [], skipped: [], errors: [], notes: '' }
  for (const { name, data } of entries) {
    if (NOTES.test(name)) { plan.notes = data.toString('utf8').trim().slice(0, 1500); continue }
    const current = rejectReason(name) ? null : read(path.join(ROOT, name))
    const reason = rejectReason(name)
    if (reason) {
      const same = read(path.join(ROOT, name))
      if (!name.split('/').includes('..') && !path.isAbsolute(name) && same && same.equals(data)) continue
      plan.skipped.push({ name, reason })
      continue
    }
    if (current && current.equals(data)) continue
    const err = syntaxError(name, data, incoming)
    if (err) plan.errors.push({ name, error: err })
    plan.files.push({ name, data })
    ;(current ? plan.changed : plan.added).push(name)
  }
  if (!plan.notes) plan.notes = String(caption || '').trim().slice(0, 1500)
  return plan
}

const allCommands = () => {
  try { return [...new Set(global.__vanPlugins().flatMap((p) => [].concat(p.command || [])).map((c) => String(c).toLowerCase()))] } catch { return [] }
}

function apply(plan) {
  if (plan.errors.length) throw new Error('Syntax errors wali update install nahi hoti.')
  if (!plan.files.length) throw new Error('Is zip mein koi nayi ya badli hui file nahi.')
  const s = load()
  if (s.trial) throw new Error('Pichli update abhi test ho rahi hai, 2-3 minute baad try karein.')
  const id = `u${Date.now()}`
  const prevOverlay = JSON.parse(JSON.stringify(s.overlay))
  const files = []
  // Pehle poora backup, phir state save, phir files likhein (beech mein crash ho to bhi rollback mumkin)
  for (const { name, data } of plan.files) {
    const before = read(path.join(ROOT, name))
    if (before) write(verFile(id, 'before', name), before)
    write(verFile(id, 'after', name), data)
    const baseHash = s.overlay[name] ? s.overlay[name].baseHash : hash(before)
    s.overlay[name] = { baseHash, newHash: hash(data), from: id }
    files.push({ name, isNew: !before, newHash: hash(data) })
  }
  s.history.push({ id, at: Date.now(), notes: plan.notes, added: plan.added, changed: plan.changed, files, prevOverlay, newCommands: [], status: 'testing' })
  s.trial = { id, boots: 0, commandsBefore: allCommands() }
  persist(s)
  for (const { name, data } of plan.files) write(path.join(ROOT, name), data)
  return id
}

function revert(s, why) {
  const h = [...s.history].reverse().find((x) => x.status !== 'rolledback')
  if (!h) return null
  for (const f of h.files) {
    const target = path.join(ROOT, f.name)
    if (hash(read(target)) !== f.newHash) continue
    if (f.isNew) fs.rmSync(target, { force: true })
    else write(target, fs.readFileSync(verFile(h.id, 'before', f.name)))
  }
  s.overlay = h.prevOverlay || {}
  h.status = 'rolledback'
  s.trial = null
  s.report = { id: h.id, type: 'rolledback', why }
  return h
}

function rollback(why = 'owner ne rollback kiya') {
  const s = load()
  const h = revert(s, why)
  if (h) { persist(s); applyOverlay() }
  return h
}

// Boot par: volume wali updates dobara lagayein. Agar GitHub se file badal chuki ho to GitHub wali jeet-ti hai.
function applyOverlay() {
  const s = load()
  let n = 0
  let dropped = 0
  for (const [name, o] of Object.entries(s.overlay)) {
    const target = path.join(ROOT, name)
    const cur = hash(read(target))
    if (cur === o.newHash) continue
    const data = read(verFile(o.from, 'after', name))
    if (data && cur === o.baseHash) { write(target, data); n++ }
    else { delete s.overlay[name]; dropped++ }
  }
  if (dropped) persist(s)
  if (n || dropped) console.log(`[UPDATE] ${n} files dobara lagayi, ${dropped} purani (GitHub version naya hai)`)
}

function boot() {
  const s = load()
  if (s.trial) {
    s.trial.boots++
    if (s.trial.boots >= 3) {
      revert(s, 'bot baar baar crash ho raha tha')
      console.log('[UPDATE] ⚠️ Auto rollback: update ke baad bot start nahi ho raha tha')
    }
    persist(s)
  }
  applyOverlay()
}

// Update sahi chal gayi (bot start hua) ya nahi
function confirm() {
  const s = load()
  if (!s.trial) return null
  const h = s.history.find((x) => x.id === s.trial.id)
  const before = new Set(s.trial.commandsBefore)
  if (h) {
    h.status = 'active'
    h.newCommands = before.size ? allCommands().filter((c) => !before.has(c)).slice(0, 60) : []
    const failed = global.__abdulLoadResult?.failed || []
    h.failed = failed.filter((f) => h.files.some((x) => x.name === `plugins/${String(f.file).replace(/\\/g, '/')}`)).map((f) => `${f.file}: ${f.error}`.slice(0, 200))
    s.report = { id: h.id, type: 'installed' }
  }
  s.trial = null
  persist(s)
  return h
}

function watchHealth(ms = Number(process.env.UPDATE_HEALTH_MS) || 150000) {
  if (!load().trial) return
  setTimeout(() => {
    if (!load().trial) return
    if (!process.env.TELEGRAM_BOT_TOKEN || global.__abdulTgOk) return confirm()
    rollback('update ke baad Telegram bot start nahi hua')
    process.exit(1)
  }, ms)
}

function takeReport() {
  const s = load()
  if (!s.report) return null
  const r = { ...s.report, entry: s.history.find((x) => x.id === s.report.id) }
  s.report = null
  persist(s)
  return r.entry ? r : null
}

const history = (n = 5) => load().history.slice(-n).reverse()

function describe(h) {
  const date = new Date(h.at).toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi' })
  const lines = [`📦 Update ${date}`]
  lines.push(h.notes || '(Is update ke sath koi notes nahi likhe gaye)')
  if (h.newCommands?.length) lines.push(`🆕 Nayi commands: ${h.newCommands.map((c) => '.' + c).join(' ')}`)
  const names = (list) => list.slice(0, 8).map((f) => path.basename(f)).join(', ') + (list.length > 8 ? ` +${list.length - 8}` : '')
  if (h.added.length) lines.push(`➕ Nayi files (${h.added.length}): ${names(h.added)}`)
  if (h.changed.length) lines.push(`🛠 Badli/theek files (${h.changed.length}): ${names(h.changed)}`)
  return lines.join('\n')
}

// .update ke liye: is number ne jo updates abhi nahi dekhi
function changesFor(who) {
  const s = load()
  const active = s.history.filter((h) => h.status === 'active')
  if (!active.length) return 'ℹ️ Abhi Telegram se koi update install nahi hui.'
  const last = s.seen[who] || 0
  const fresh = active.filter((h) => h.at > last)
  s.seen[who] = active[active.length - 1].at
  persist(s)
  if (!fresh.length) return `✅ Aap pehle se latest par hain.\n\nAakhri update:\n${describe(active[active.length - 1])}`
  return `🆕 *Naye changes:*\n\n${fresh.slice(-3).map(describe).join('\n\n')}`.slice(0, 3500)
}

module.exports = { prepare, apply, rollback, boot, confirm, watchHealth, takeReport, history, describe, changesFor, rejectReason, ROOT }
