// cr: Abdul MD
// plugins/tools/quicknotes.js — Personal Cloud Quick Notes (.savenote / .getnote / .mynotes / .rmnote)
'use strict'
const qn = require('../../lib/quicknotes.js')

module.exports = {
  name: 'quicknotes',
  command: ['savenote', 'getnote', 'mynotes', 'rmnote'],
  category: 'tools',
  emoji: '📝',
  plain: true,
  desc: 'Apne personal cloud quick notes save, read, list aur delete karein (redeploy par safe)',
  usage: '<title> | <text>',
  run: async ({ command, text, msg, sender, prefix, reply }) => {
    const p = prefix || '.'
    const cmd = String(command || '').toLowerCase()

    if (cmd === 'savenote') {
      const quoted = msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage
      const qtxt = quoted?.conversation || quoted?.extendedTextMessage?.text || ''
      const parts = String(text || '').split('|')
      const title = (parts[0] || '').trim()
      const body = parts.length > 1 ? parts.slice(1).join('|').trim() : qtxt.trim()
      if (!title || !body) {
        return reply(`📝 Format: *${p}savenote <title> | <text>*\nYa kisi message par reply kar ke likhein: *${p}savenote <title>*`)
      }
      try {
        const saved = qn.saveNote(sender, title, body)
        return reply(`✅ Note *"${saved.title}"* save ho gaya!\nPadhne ke liye: *${p}getnote ${saved.title}*`)
      } catch (e) {
        return reply(`❌ ${e.message}`)
      }
    }

    if (cmd === 'getnote') {
      const title = String(text || '').trim()
      if (!title) return reply(`Usage: *${p}getnote <title>*\nList dekhne ke liye: *${p}mynotes*`)
      const n = qn.getNote(sender, title)
      if (!n) return reply(`❌ Note *"${title}"* nahi mila. *${p}mynotes* check karein.`)
      return reply(`📝 *${n.title}*\n\n${n.content}`)
    }

    if (cmd === 'rmnote') {
      const title = String(text || '').trim()
      if (!title) return reply(`Usage: *${p}rmnote <title>*`)
      const ok = qn.deleteNote(sender, title)
      return reply(ok ? `🗑️ Note *"${title}"* delete kar diya gaya.` : `❌ Note *"${title}"* nahi mila.`)
    }

    const list = qn.listNotes(sender)
    if (!list.length) return reply(`📝 Aap ka koi saved note nahi hai.\nSave karein: *${p}savenote wifi | MyPass123*`)
    const rows = list.map((n, i) => `│ ${i + 1}. *${n.title}* — ${n.content.slice(0, 38)}${n.content.length > 38 ? '…' : ''}`)
    return reply([
      `╭───「 📝 *MY QUICK NOTES (${list.length}/30)* 」───╮`,
      ...rows,
      '├────────────────────────────────────────┤',
      `│ • *${p}getnote <title>* | *${p}rmnote <title>*`,
      '╰────────────────────────────────────────╯'
    ].join('\n'))
  }
}
