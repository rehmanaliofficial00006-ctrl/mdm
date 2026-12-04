// cr: Abdul MD
// plugins/owner/autoreply.js — Custom Keyword Auto-Reply Manager (.aradd / .ardel / .arlist / .artoggle)
'use strict'
const ar = require('../../lib/autoreply.js')

module.exports = {
  name: 'customautoreply',
  command: ['aradd', 'ardel', 'arlist', 'artoggle'],
  category: 'owner',
  emoji: '⚡',
  owner: true,
  plain: true,
  desc: 'Custom Keyword Auto-Replies add, edit, delete aur ON/OFF karein ({name}, {bot}, {time} variables supported)',
  usage: '<keyword> | <reply>',
  run: async ({ command, text, args, prefix, reply }) => {
    const p = prefix || '.'
    const cmd = String(command || '').toLowerCase()

    if (cmd === 'artoggle') {
      const sub = (args[0] || '').toLowerCase()
      const next = sub === 'on' ? true : sub === 'off' ? false : !ar.isEnabled()
      ar.setEnabled(next)
      return reply(`⚡ *Custom Auto-Reply* ab *${next ? '🟢 ON' : '🔴 OFF'}* hai.`)
    }

    if (cmd === 'aradd') {
      const parts = String(text || '').split('|')
      if (parts.length < 2) {
        return reply([
          '⚡ *ADD AUTO-REPLY FORMAT:*',
          `*${p}aradd <keyword> | <reply>*`,
          '',
          'Misaal:',
          `*${p}aradd salam | Walaikum Assalam {name}! {bot} mein khush amdeed ({time})*`,
          '_Variables: {name}, {bot}, {time}_'
        ].join('\n'))
      }
      try {
        const kw = parts[0].trim()
        const body = parts.slice(1).join('|').trim()
        const saved = ar.add(kw, body)
        return reply(`✅ *Auto-Reply Saved!*\n🔑 Keyword: *${saved.keyword}*\n💬 Reply: _${saved.reply}_`)
      } catch (e) {
        return reply(`❌ ${e.message}`)
      }
    }

    if (cmd === 'ardel') {
      const kw = String(text || '').trim()
      if (!kw) return reply(`Usage: *${p}ardel <keyword>*`)
      const ok = ar.remove(kw)
      return reply(ok ? `🗑️ Auto-reply *"${kw}"* delete kar diya gaya.` : `❌ Keyword *"${kw}"* nahi mila.`)
    }

    const list = ar.list()
    if (!list.length) {
      return reply(`ℹ️ Abhi koi auto-reply rule nahi hai.\nAdd karein: *${p}aradd salam | Walaikum Assalam {name}!*`)
    }
    const rows = list.slice(0, 25).map((r, i) => `│ ${i + 1}. *${r.keyword}* → ${r.reply.slice(0, 48)}${r.reply.length > 48 ? '…' : ''}`)
    return reply([
      `╭───「 ⚡ *AUTO-REPLY RULES (${list.length})* 」───╮`,
      `│ Status: ${ar.isEnabled() ? '🟢 ON' : '🔴 OFF'}`,
      '├────────────────────────────────────────┤',
      ...rows,
      '├────────────────────────────────────────┤',
      `│ • *${p}aradd keyword | reply*`,
      `│ • *${p}ardel keyword* | *${p}artoggle on/off*`,
      '╰────────────────────────────────────────╯'
    ].join('\n'))
  }
}
