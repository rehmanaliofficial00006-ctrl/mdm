// cr: Abdul MD
// plugins/group/groupcontrol.js — Unified Group Security & Settings Dashboard (.gstatus / .groupsettings)
'use strict'
const antidelete = require('../../lib/antidelete.js')
const antilink = require('../../lib/antilink.js')
const antispam = require('../../lib/antispam.js')

module.exports = {
  name: 'groupcontrol',
  command: ['gstatus', 'groupsettings', 'gsecurity'],
  category: 'group',
  group: true,
  emoji: '🛡️',
  plain: true,
  desc: 'Group ki tamam security settings (AntiDelete, AntiLink, AntiSpam) ek hi dashboard card mein dekhein',
  run: async ({ from, groupMetadata, prefix, reply }) => {
    const p = prefix || '.'
    let adMode = 'off'
    try { adMode = antidelete.getMode ? antidelete.getMode(from) : 'off' } catch {}
    let alOn = false
    try { alOn = typeof antilink.isEnabled === 'function' ? !!antilink.isEnabled(from) : false } catch {}
    let asOn = false
    try { asOn = typeof antispam.enabled === 'function' ? !!antispam.enabled(from) : false } catch {}

    const gName = groupMetadata?.subject || 'This Group'
    const members = groupMetadata?.participants?.length || 0

    return reply([
      `╭───「 🛡️ *GROUP SECURITY DASHBOARD* 」───╮`,
      `│ 👥 *Group*      : ${gName}`,
      `│ 👤 *Members*    : ${members}`,
      '├───────────────────────────────────────┤',
      `│ 🗑️ *AntiDelete* : ${adMode === 'chat' ? '🟢 ON (Chat)' : adMode === 'inbox' ? '📩 INBOX' : '🔴 OFF'}`,
      `│ 🔗 *AntiLink*   : ${alOn ? '🟢 ON' : '🔴 OFF'}`,
      `│ 🚫 *AntiSpam*   : ${asOn ? '🟢 ON' : '🔴 OFF'}`,
      '├───────────────────────────────────────┤',
      `│ • *${p}antidelete on / inbox / off*`,
      `│ • *${p}antilink on / off*`,
      `│ • *${p}antispam on / off*`,
      '╰───────────────────────────────────────╯'
    ].join('\n'))
  }
}
