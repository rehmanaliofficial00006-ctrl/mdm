// cr: Abdul MD
// Unified Bot Branding & Profile Manager (merged botdp/setppbot/botname/ownername/botbio/setbio/botdesc/botmusic/botbanner/botfooter/botpromo)
'use strict'
const fs = require('fs')
const path = require('path')
const { downloadContentFromMessage, getContentType } = require('@whiskeysockets/baileys')
const bc = require('../../lib/botcustom.js')
const menuflow = require('../../lib/menuflow.js')
const config = require('../../config.js')

async function downloadQuotedMedia(msg, expectedKind) {
  const m = msg?.message || {}
  const topType = getContentType(m)
  const qm = m[topType]?.contextInfo?.quotedMessage || m.extendedTextMessage?.contextInfo?.quotedMessage
  const target = qm || m
  const key = expectedKind === 'image' ? 'imageMessage' : 'audioMessage'
  const mediaObj = target[key] || target?.viewOnceMessage?.message?.[key] || target?.viewOnceMessageV2?.message?.[key]
  if (!mediaObj) return null
  const stream = await downloadContentFromMessage(mediaObj, expectedKind)
  const chunks = []
  for await (const c of stream) chunks.push(c)
  return Buffer.concat(chunks)
}

module.exports = {
  name: 'botcustom',
  command: [
    'botdp', 'setppbot', 'setpp',
    'botname', 'setnamabot', 'setnamebot',
    'ownername', 'renameowner', 'setownername',
    'botdesc', 'botbio', 'setbio', 'setstatus',
    'botmusic', 'botbanner', 'botfooter', 'botpromo', 'botbranding', 'brandinfo'
  ],
  category: 'owner',
  emoji: '⚙️',
  owner: true,
  plain: true,
  desc: 'Unified Bot Branding: DP, Name, Owner Name, Bio/Desc, Footer, Promo, Menu Music aur Menu Banner live change karein',
  usage: '<value / reply media>',
  run: async ({ sock, msg, command, text, args, prefix, reply }) => {
    const p = prefix || '.'
    const cmd = String(command || '').toLowerCase()

    if (cmd === 'botbranding' || cmd === 'brandinfo') {
      const d = bc.st.data || {}
      return reply([
        '╭───「 ⚙️ *ABDUL MD BRANDING SETTINGS* 」───╮',
        `│ 🤖 *Bot Name*   : ${d.botname || config.botName}`,
        `│ 👑 *Owner Name* : ${d.ownername || config.ownerName}`,
        `│ 💬 *Bio/Desc*   : ${d.bio || d.botdesc || '(default)'}`,
        `│ 🔖 *Footer*     : ${d.footer || global.footer || '(default)'}`,
        `│ 📢 *Promo*      : ${d.menuPromo || '(default)'}`,
        `│ 🎵 *Menu Audio* : ${global.menuWithAudio !== false ? '✅ ON' : '❌ OFF'}`,
        '├─────────────────────────────────────────┤',
        `│ • ${p}botdp (reply image)  • ${p}botbanner (reply image)`,
        `│ • ${p}botname <name>       • ${p}ownername <name>`,
        `│ • ${p}botbio <text>        • ${p}botfooter <text>`,
        `│ • ${p}botpromo <text>      • ${p}botmusic <url/on/off>`,
        '╰─────────────────────────────────────────╯'
      ].join('\n'))
    }

    if (['botdp', 'setppbot', 'setpp'].includes(cmd)) {
      const buf = await downloadQuotedMedia(msg, 'image')
      if (!buf || !buf.length) return reply(`⚠️ Kisi photo par reply kar ke *${p}botdp* likhein.`)
      const me = sock.user?.id?.split(':')[0] + '@s.whatsapp.net'
      await sock.updateProfilePicture(me, buf)
      try { fs.writeFileSync(path.join(__dirname, '../../media/thumbnail.jpg'), buf) } catch {}
      return reply('✅ *Bot Profile Picture (DP)* kamyabi se update ho gayi hai!')
    }

    if (cmd === 'botbanner') {
      const buf = await downloadQuotedMedia(msg, 'image')
      if (!buf || !buf.length) return reply(`⚠️ Kisi photo par reply kar ke *${p}botbanner* likhein.`)
      bc.saveBannerBuffer(buf)
      return reply('✅ *Menu Banner* kamyabi se update ho gaya hai!')
    }

    if (['botname', 'setnamabot', 'setnamebot'].includes(cmd)) {
      const name = (text || '').trim()
      if (!name) return reply(`⚠️ Naya bot name likhein.\nExample: *${p}botname Abdul MD Pro*`)
      try { await sock.updateProfileName(name) } catch {}
      bc.savePatch({ botname: name })
      return reply(`✅ *Bot Name* ab *${name}* set ho gaya hai!`)
    }

    if (['ownername', 'renameowner', 'setownername'].includes(cmd)) {
      const name = (text || '').trim()
      if (!name) return reply(`⚠️ Naya owner name likhein.\nExample: *${p}ownername Rehman Ali*`)
      bc.savePatch({ ownername: name })
      return reply(`✅ *Owner Name* ab *${name}* set ho gaya hai!`)
    }

    if (['botdesc', 'botbio', 'setbio', 'setstatus'].includes(cmd)) {
      const bio = (text || '').trim()
      if (!bio) return reply(`⚠️ Naya bot bio/description likhein.\nExample: *${p}botbio Abdul MD — Fast WhatsApp Bot*`)
      if (bio.length > 139) return reply('⚠️ WhatsApp bio max 139 characters ho sakta hai.')
      try { await sock.updateProfileStatus(bio) } catch {}
      bc.savePatch({ botdesc: bio, bio })
      return reply(`✅ *Bot Bio / Description* update ho gaya:\n_${bio}_`)
    }

    if (cmd === 'botfooter') {
      const val = (text || '').trim()
      if (!val) return reply(`⚠️ Naya footer likhein.\nExample: *${p}botfooter © Abdul MD*`)
      bc.savePatch({ footer: val })
      return reply(`✅ *Menu Footer* ab set ho gaya:\n_${val}_`)
    }

    if (cmd === 'botpromo') {
      const val = (text || '').trim()
      if (!val) return reply(`⚠️ Naya promo line likhein.\nExample: *${p}botpromo Join Abdul MD Channel*`)
      bc.savePatch({ menuPromo: val })
      return reply(`✅ *Menu Promo* ab set ho gaya:\n_${val}_`)
    }

    if (cmd === 'botmusic') {
      const sub = (args[0] || '').toLowerCase()
      if (sub === 'off') { bc.savePatch({ menuWithAudio: false }); return reply('✅ *Menu Music* ab *OFF* kar diya gaya hai.') }
      if (sub === 'on') { bc.savePatch({ menuWithAudio: true }); return reply('✅ *Menu Music* ab *ON* kar diya gaya hai.') }
      const maybeUrl = menuflow.normalizeAudioUrl(text || '')
      if (/^https?:\/\//i.test(maybeUrl)) {
        try {
          const dl = await menuflow.downloadAudioBuffer(maybeUrl, true)
          bc.savePatch({ menuWithAudio: true, menuAudio: maybeUrl })
          return reply(`✅ *Menu Music* set aur cache ho gaya! (${(dl.buffer.length / 1024).toFixed(0)} KB)\n🔗 ${maybeUrl}\n_Ab *.menu* bhej kar test karein!_`)
        } catch (err) {
          return reply(`❌ Audio URL download/verify fail: ${err.message}\nCheck karein ke link direct .mp3/.mp4 hai.`)
        }
      }
      const buf = await downloadQuotedMedia(msg, 'audio')
      if (!buf || !buf.length) {
        return reply([
          '╭───「 🎵 *BOT MENU MUSIC* 」───╮',
          `│ ▸ *Status:* ${global.menuWithAudio !== false ? '✅ ON' : '❌ OFF'}`,
          `│ ▸ *Current:* ${global.menuAudio || global.music || 'Not set'}`,
          `│ • Kisi audio/MP3 par reply kar ke *${p}botmusic* likhein`,
          `│ • Direct MP3 URL dein: *${p}botmusic https://files.catbox.moe/xxx.mp3*`,
          `│ • Band karne ke liye: *${p}botmusic off*`,
          '╰──────────────────────────────╯'
        ].join('\n'))
      }
      const outPath = config.resolveDataPath('media', 'menu.mp3')
      fs.mkdirSync(path.dirname(outPath), { recursive: true })
      fs.writeFileSync(outPath, buf)
      bc.savePatch({ menuWithAudio: true, menuAudio: outPath })
      return reply('✅ *Menu Music* update ho gaya hai! Ab *.menu* ke sath naya music bajega 🎵')
    }
  }
}
