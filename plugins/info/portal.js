// cr: Abdul MD
// plugins/info/portal.js — Live 3D Pairing Website Link, Active Servers Summary & Owner Verify Link
'use strict'
const subbot = require('../../lib/subbot.js')
const pairverify = require('../../lib/pairverify.js')
const config = require('../../config.js')

module.exports = {
  name: 'portal',
  command: ['portal', 'pairsite', 'website', 'tgbot'],
  category: 'info',
  emoji: '🌐',
  plain: true,
  desc: 'Abdul MD 3D Pairing Website link, Live Server Slots aur Verification Link hasil karein',
  run: async ({ reply, sender, prefix }) => {
    const p = prefix || '.'
    const origin = pairverify.getPublicOrigin()
    const srvs = subbot.getServerList()
    const used = srvs.reduce((a, s) => a + s.used, 0)
    const cap = subbot.getTotalCapacity()
    const open = srvs.filter((s) => s.enabled && s.max > 0 && !s.full).length
    const phone = config.toDigits(sender)
    const vLink = pairverify.getVerifyLink(phone)

    return reply([
      `╭───「 🌐 *${String(config.botName || 'Abdul MD').toUpperCase()} — 3D PAIRING HUB* 」───╮`,
      `│ 🚀 *3D Pair Site* : ${origin || 'Set PUBLIC_URL / Railway Domain'}`,
      `│ 🖥️ *Live Servers* : ${srvs.length} nodes (${open} open)`,
      `│ 📊 *Active Slots* : ${used} / ${cap}`,
      `│ 🔐 *Verify Link*  : ${vLink}`,
      `│ 👑 *Owner*        : +${config.OWNER_NUMBER}`,
      '├──────────────────────────────────────────────┤',
      `│ • Direct Code Pair : *${p}pair 923XXXXXXXXX*`,
      `│ • Direct QR Pair   : *${p}pairqr*`,
      `│ • My Bot Status    : *${p}mybot*`,
      '╰──────────────────────────────────────────────╯'
    ].join('\n'))
  }
}
