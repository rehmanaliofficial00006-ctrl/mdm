// cr: Abdul MD
// plugins/owner/maintenance.js — Global Bot Maintenance Mode (Synced with Telegram Bot)
'use strict'
const maint = require('../../lib/maint.js')

module.exports = {
  name: 'maintenance',
  command: ['maint', 'maintmode'],
  category: 'owner',
  emoji: '🛠️',
  owner: true,
  plain: true,
  desc: 'Global Maintenance Mode ON/OFF karein (Telegram Bot ke sath live synced)',
  usage: 'on [reason] | off | status',
  run: async ({ args, prefix, reply }) => {
    const p = prefix || '.'
    const sub = String(args[0] || '').toLowerCase()
    const reason = args.slice(1).join(' ').trim()

    if (['on', 'enable', '1'].includes(sub)) {
      const m = maint.set(true, reason || undefined)
      return reply(`🛠️ *MAINTENANCE MODE: ON*\n⚠️ Reason: _${m.reason}_\n\nOwner commands chalti rahein gi; public commands temporarily paused hain.`)
    }
    if (['off', 'disable', '0'].includes(sub)) {
      maint.set(false)
      return reply('✅ *MAINTENANCE MODE: OFF*\nTamam public commands dobara normal chal rahi hain! 🚀')
    }

    const m = maint.get()
    return reply([
      '╭───「 🛠️ *GLOBAL MAINTENANCE STATUS* 」───╮',
      `│ ▸ *Status* : ${m.enabled ? '🔴 ON (Paused)' : '🟢 OFF (Normal)'}`,
      `│ ▸ *Reason* : ${m.reason}`,
      '├────────────────────────────────────────┤',
      `│ • *${p}maint on <reason>*`,
      `│ • *${p}maint off*`,
      '╰────────────────────────────────────────╯'
    ].join('\n'))
  }
}
