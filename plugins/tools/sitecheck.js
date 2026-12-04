// cr: Abdul MD
// plugins/tools/sitecheck.js — Live Website / API / Railway Deployment Health Checker (.sitecheck / .webping)
'use strict'
const axios = require('axios')

module.exports = {
  name: 'sitecheck',
  command: ['sitecheck', 'checksite', 'webping'],
  category: 'tools',
  emoji: '🌐',
  plain: true,
  desc: 'Kisi bhi Website, Railway app ya API ka live HTTP status, speed (ms) aur server headers check karein',
  usage: '<url>',
  run: async ({ text, prefix, reply }) => {
    const p = prefix || '.'
    let url = String(text || '').trim().split(/\s+/)[0]
    if (!url) return reply(`🌐 Format: *${p}sitecheck https://google.com*`)
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url

    // Block private/internal SSRF targets
    try {
      const u = new URL(url)
      if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|169\.254\.)/i.test(u.hostname)) {
        return reply('🔒 Local/private network addresses check nahi kiye ja sakte.')
      }
    } catch {
      return reply('❌ Invalid URL format.')
    }

    const t0 = Date.now()
    try {
      const res = await axios.get(url, {
        timeout: 12000,
        maxRedirects: 5,
        validateStatus: () => true,
        headers: { 'User-Agent': 'AbdulMD-Monitor/7.0' }
      })
      const ms = Date.now() - t0
      const ok = res.status >= 200 && res.status < 400
      const server = res.headers?.server || 'Hidden'
      const ctype = String(res.headers?.['content-type'] || 'unknown').split(';')[0]
      return reply([
        '╭───「 🌐 *WEBSITE HEALTH CHECK* 」───╮',
        `│ 🔗 *URL*     : ${url}`,
        `│ 📡 *Status*  : ${ok ? '🟢 ONLINE' : '🟡 RESPONSE'} (HTTP ${res.status})`,
        `│ ⚡ *Latency* : *${ms} ms*`,
        `│ 🖥 *Server*  : ${server}`,
        `│ 📄 *Type*    : ${ctype}`,
        '╰────────────────────────────────────╯'
      ].join('\n'))
    } catch (e) {
      return reply([
        '╭───「 🔴 *WEBSITE OFFLINE / ERROR* 」───╮',
        `│ 🔗 *URL*    : ${url}`,
        `│ ⏱ *Time*   : ${Date.now() - t0} ms`,
        `│ ⚠️ *Reason* : ${e.code || e.message}`,
        '╰───────────────────────────────────────╯'
      ].join('\n'))
    }
  }
}
