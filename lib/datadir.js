// cr: Abdul MD
// lib/datadir.js — Railway Volume persistence: database folders ko DATA_DIR / RAILWAY_VOLUME_MOUNT_PATH par link karta hai,
// taake redeploy ke baad data (users, servers, premium, telegram, verify, APIs) delete na ho.
'use strict'
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const LINKS = [
  'database',
  'lib/database',
  'lib/ext/database',
  'lib/ext/src/database',
  'lib/haimiya/lib/database',
  'lib/haimiya/library/database'
]

const lstat = (p) => { try { return fs.lstatSync(p) } catch { return null } }
const copyMissing = (from, to) => {
  try { fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: false }) } catch {}
}

function linkOne(rel, dataDir, root) {
  const src = path.join(root, rel)
  const seed = src + '.seed'
  const target = rel === 'database' ? path.join(dataDir, 'database') : path.join(dataDir, 'extra', rel)
  const st = lstat(src)
  if (!st && !lstat(seed)) return
  fs.mkdirSync(target, { recursive: true })
  if (st?.isSymbolicLink()) {
    if (path.resolve(path.dirname(src), fs.readlinkSync(src)) === target) return
    fs.unlinkSync(src)
  } else if (st) {
    copyMissing(src, target) // pehle copy, phir hatana — data kabhi zaya nahi hota
    try {
      if (lstat(seed)) fs.rmSync(src, { recursive: true, force: true })
      else fs.renameSync(src, seed)
    } catch {
      fs.rmSync(src, { recursive: true, force: true })
    }
  }
  if (lstat(seed)?.isDirectory()) copyMissing(seed, target)
  fs.mkdirSync(path.dirname(src), { recursive: true })
  fs.symlinkSync(target, src, process.platform === 'win32' ? 'junction' : 'dir')
}

function setup(env = process.env, root = ROOT) {
  const raw = String(env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || '').trim()
  if (!raw) return null
  const dataDir = path.resolve(raw)
  if (dataDir === path.resolve(root)) return null
  try {
    fs.mkdirSync(dataDir, { recursive: true })
    fs.mkdirSync(path.join(dataDir, 'database'), { recursive: true })
    fs.mkdirSync(path.join(dataDir, 'sessions'), { recursive: true })
    fs.mkdirSync(path.join(dataDir, 'media'), { recursive: true })
  } catch (e) {
    console.log(`[DATADIR] mkdir warning (${dataDir}): ${e.message}`)
    return null
  }
  env.DATA_DIR = dataDir
  for (const rel of LINKS) {
    try { linkOne(rel, dataDir, root) } catch (e) { console.log(`[DATADIR] ${rel}: ${e.message}`) }
  }
  console.log(`[DATADIR] Persistent Volume ready: ${dataDir}`)
  return dataDir
}

module.exports = { setup, LINKS }
