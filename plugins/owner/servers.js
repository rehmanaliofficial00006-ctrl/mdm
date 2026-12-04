// cr: Abdul MD
// plugins/owner/servers.js — WhatsApp Owner Server Manager (Create / Edit / Delete, Min 0 - Max 50 Slots)
// 100% synced live with Telegram Bot (/servers, /addserver, /editserver, /delserver) and 3D Pairing Site!
'use strict'
const subbot = require('../../lib/subbot.js')
const config = require('../../config.js')

function bar(used, max, enabled) {
  if (!enabled) return '🛠 MAINT'
  if (max === 0) return '🔒 LOCKED (0/0)'
  const fill = Math.min(8, Math.round((used / max) * 8))
  return `${'🟩'.repeat(fill)}${'⬜'.repeat(8 - fill)} ${used}/${max} ${used >= max ? '🔴 FULL' : '🟢 OPEN'}`
}

module.exports = {
  name: 'servers',
  command: ['servers', 'listservers', 'addserver', 'editserver', 'delserver', 'kickbot', 'restartsub'],
  category: 'owner',
  emoji: '🖥️',
  owner: true,
  plain: true,
  desc: 'WhatsApp se Pairing Servers Create, Edit (0-50 slots), Delete aur Sub-Bots manage karein (Telegram & 3D Site synced)',
  usage: '<Name|Slots|Region> | <ID|name/slots/region/status|value> | <ID>',
  run: async ({ command, text, args, prefix, reply }) => {
    const p = prefix || '.'
    const cmd = String(command || '').toLowerCase()
    const raw = String(text || '').trim()

    // LIST ALL SERVERS
    if (cmd === 'servers' || cmd === 'listservers') {
      const list = subbot.getServerList()
      const used = list.reduce((a, s) => a + s.used, 0)
      const cap = subbot.getTotalCapacity()
      const lines = list.length
        ? list.map((s) => `│ *#${s.id} ${s.name}* (${s.region || 'Global'})\n│   ${bar(s.used, s.max, s.enabled)}`)
        : ['│ _Koi server mojood nahi hai_']
      return reply([
        `╭───「 🖥️ *ABDUL MD SERVERS (${list.length})* 」───╮`,
        `│ 📊 *Total Connected:* ${used} / ${cap} (0–50/server)`,
        '├─────────────────────────────────────────┤',
        ...lines,
        '├─────────────────────────────────────────┤',
        `│ • *${p}addserver Name|50|Singapore*`,
        `│ • *${p}editserver ID|slots|25* (0–50)`,
        `│ • *${p}editserver ID|name|NewName*`,
        `│ • *${p}editserver ID|status|on* / *off*`,
        `│ • *${p}delserver ID*`,
        `│ • *${p}kickbot 923XXXXXXXXX* | *${p}restartsub 923XXXXXXXXX*`,
        '╰─────────────────────────────────────────╯'
      ].join('\n'))
    }

    // CREATE NEW SERVER (0-50 SLOTS)
    if (cmd === 'addserver') {
      if (!raw) {
        return reply(`➕ Format:\n*${p}addserver ServerName|Slots|Region*\nMisaal: *${p}addserver Abdul VIP|50|Singapore*\n_Slots sirf 0 se 50 ke darmiyan hon ge._`)
      }
      try {
        const [name, slotsStr, region = 'Global'] = raw.split('|').map((v) => v.trim())
        const maxSlots = slotsStr !== undefined && slotsStr !== '' ? Number(slotsStr) : 50
        const s = subbot.createServer({ name, maxSlots, region })
        return reply(`✅ *Naya Server Ban Gaya!*\n🆔 ID: *#${s.id}*\n🏷️ Name: *${s.name}*\n🌍 Region: *${s.region}*\n📊 Slots: *0/${s.max}*\n_Telegram Bot aur 3D Pair Site par live sync ho gaya!_`)
      } catch (e) {
        return reply(`❌ ${e.message}`)
      }
    }

    // EDIT SERVER
    if (cmd === 'editserver') {
      const [idStr, fieldRaw, ...valParts] = raw.split('|').map((v) => v.trim())
      const field = (fieldRaw || '').toLowerCase()
      const val = valParts.join('|').trim()
      if (!idStr || !field || val === '') {
        return reply([
          '✏️ *EDIT SERVER FORMAT:*',
          `• *${p}editserver ID|name|NewName*`,
          `• *${p}editserver ID|slots|30* _(0 = Lock, max 50)_`,
          `• *${p}editserver ID|region|Pakistan*`,
          `• *${p}editserver ID|status|on* ya *off*`
        ].join('\n'))
      }
      try {
        const updates = {}
        if (field === 'name') updates.name = val
        else if (field === 'region') updates.region = val
        else if (['slots', 'max', 'maxslots'].includes(field)) updates.maxSlots = Number(val)
        else if (['status', 'enabled'].includes(field)) updates.enabled = /^(on|active|true|1|open)$/i.test(val)
        else return reply('❌ Invalid field. Use: name, slots, region, ya status.')

        const u = subbot.editServer(idStr, updates)
        return reply(`✅ *Server #${u.id} Updated!*\n🏷️ ${u.name} (${u.region})\n📊 ${bar(u.used, u.max, u.enabled)}`)
      } catch (e) {
        return reply(`❌ ${e.message}`)
      }
    }

    // DELETE SERVER
    if (cmd === 'delserver') {
      const sid = parseInt(args[0], 10)
      if (!sid) return reply(`🗑️ Usage: *${p}delserver ServerID*\nIDs dekhne ke liye *${p}servers* likhein.`)
      try {
        const rem = await subbot.deleteServer(sid)
        return reply(`🗑️ Server *#${rem.id} ${rem.name}* permanently delete ho gaya (${rem.disconnectedCount} active sessions disconnect kiye gaye).`)
      } catch (e) {
        return reply(`❌ ${e.message}`)
      }
    }

    // KICK / FORCE-UNPAIR SUB-BOT
    if (cmd === 'kickbot') {
      const digits = config.toDigits(args[0] || '')
      if (!digits || digits.length < 10) return reply(`Usage: *${p}kickbot 923XXXXXXXXX*`)
      const ok = await subbot.unpair(digits)
      try { require('../../lib/tg/index.js').forgetPair(digits) } catch {}
      return reply(ok ? `👢 *+${digits}* force-disconnect aur unpair kar diya gaya (slot free ho gaya).` : `⚠️ *+${digits}* ka koi active session nahi mila.`)
    }

    // RESTART SUB-BOT
    if (cmd === 'restartsub') {
      const digits = config.toDigits(args[0] || '')
      if (!digits || digits.length < 10) return reply(`Usage: *${p}restartsub 923XXXXXXXXX*`)
      const ok = await subbot.restartSession(digits, { notify: '♻️ *Owner ne aap ka Abdul MD session refresh kar diya hai!*' })
      return reply(ok ? `♻️ *+${digits}* ka session restart ho raha hai.` : `⚠️ *+${digits}* abhi connected nahi hai.`)
    }
  }
}
