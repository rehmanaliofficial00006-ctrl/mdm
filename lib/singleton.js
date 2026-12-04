// cr: Abdul MD
// lib/singleton.js — Container-aware single-instance lock (prevents Bad MAC without crashing across Railway Volume redeploys)
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')

function isBotProcess(pid) {
  try {
    const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    return /node|bun|bot\.js|start\.js/i.test(cmd)
  } catch {
    return false
  }
}

function alive(pid) {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return isBotProcess(pid)
  } catch (e) {
    return e.code === 'EPERM'
  }
}

function readLock(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim()
    if (!raw) return null
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw)
      return { pid: Number(parsed.pid) || 0, host: String(parsed.host || '') }
    }
    return { pid: Number(raw) || 0, host: '' }
  } catch {
    return null
  }
}

// { ok: true } if lock acquired; { ok: false, pid } if another live instance exists on the SAME host/container
function acquire(file) {
  const myHost = os.hostname()
  const existing = readLock(file)
  // On Railway/Docker Volume redeploys, container hostname changes -> stale lock from old deploy is auto-replaced!
  if (existing && existing.pid && existing.pid !== process.pid) {
    const sameHost = !existing.host || existing.host === myHost
    const isCloud = !!(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_DEPLOYMENT_ID)
    if (sameHost && !(isCloud && !existing.host) && alive(existing.pid)) {
      return { ok: false, pid: existing.pid }
    }
  }

  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, host: myHost, at: Date.now() }))
  } catch {}

  const release = () => {
    try {
      const cur = readLock(file)
      if (cur && cur.pid === process.pid && (!cur.host || cur.host === myHost)) {
        fs.unlinkSync(file)
      }
    } catch {}
  }
  process.once('exit', release)
  return { ok: true, release }
}

module.exports = { acquire, alive }
