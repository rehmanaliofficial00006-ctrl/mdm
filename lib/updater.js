// cr: Abdul MD
// lib/updater.js — Version info, GitHub update check aur plugin reload (.update aur Telegram /update dono)
'use strict'
const pkg = require('../package.json')

function info() {
  const e = process.env
  const repo = String(e.UPDATE_REPO || (e.RAILWAY_GIT_REPO_OWNER && e.RAILWAY_GIT_REPO_NAME ? `${e.RAILWAY_GIT_REPO_OWNER}/${e.RAILWAY_GIT_REPO_NAME}` : '')).trim()
  return { version: pkg.version, commit: String(e.RAILWAY_GIT_COMMIT_SHA || ''), repo, branch: e.UPDATE_BRANCH || e.RAILWAY_GIT_BRANCH || 'main' }
}

async function checkRemote(fetchImpl = fetch) {
  const i = info()
  if (!/^[\w.-]+\/[\w.-]+$/.test(i.repo)) return 'GitHub check off hai (UPDATE_REPO=user/repo set karein).'
  try {
    const headers = { 'User-Agent': 'AbdulMD', Accept: 'application/vnd.github+json' }
    if (process.env.UPDATE_GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.UPDATE_GITHUB_TOKEN}`
    const res = await fetchImpl(`https://api.github.com/repos/${i.repo}/commits/${encodeURIComponent(i.branch)}`, { headers, signal: AbortSignal.timeout(8000) })
    if (!res.ok) return `GitHub check nakaam (HTTP ${res.status}).`
    const c = await res.json()
    const latest = String(c.sha || '')
    const title = String(c.commit?.message || '').split('\n')[0].slice(0, 80)
    if (!i.commit) return `GitHub latest: ${latest.slice(0, 7)} — ${title}`
    if (latest === i.commit) return `✅ Aap latest version par hain (${latest.slice(0, 7)}).`
    return `🆕 Naya update GitHub par hai: ${latest.slice(0, 7)} — ${title}\nRailway → Deployments se latest commit deploy karein.`
  } catch {
    return 'GitHub check nakaam (network).'
  }
}

function header() {
  const i = info()
  return `Version: ${i.version}${i.commit ? ` (${i.commit.slice(0, 7)})` : ''}`
}

async function serverUpdate() {
  const lines = [header()]
  if (typeof global.__abdulReload === 'function') {
    const r = global.__abdulReload()
    lines.push(`♻️ Plugins reload: ${r.loaded} loaded, ${r.failed.length} failed`)
  }
  lines.push(await checkRemote())
  return lines.join('\n')
}

module.exports = { info, header, checkRemote, serverUpdate }
