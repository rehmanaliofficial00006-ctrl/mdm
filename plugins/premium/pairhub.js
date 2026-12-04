// cr: Abdul MD
// Unified WhatsApp Pairing & Sub-Bot Hub (merged connectwa + qrwa + disconnectwa + mybot)
'use strict'
const subbot = require('../../lib/subbot.js')
const pairverify = require('../../lib/pairverify.js')
const config = require('../../config.js')

module.exports = {
  name: 'pairhub',
  command: [
    'pair', 'connectwa', 'pairwa', 'botconnect',
    'qrwa', 'pairqr', 'connectqr',
    'unpair', 'disconnectwa', 'stopconnect',
    'mybot', 'pairstatus'
  ],
  category: 'premium',
  emoji: '🔗',
  plain: true,
  desc: 'Unified WhatsApp Pairing Hub: 8-digit Code pair, QR scan pair, Unpair aur live Bot/Verification status dekhein',
  usage: '<number> [serverId]',
  run: async ({ sock, from, msg, sender, command, args, prefix, reply }) => {
    const p = prefix || '.'
    const cmd = String(command || '').toLowerCase()

    // 1) MYBOT / PAIR STATUS
    if (cmd === 'mybot' || cmd === 'pairstatus') {
      const target = args[0] ? config.toJid(config.toDigits(args[0])) : sender
      const st = subbot.getStatus(target)
      const portal = pairverify.getPublicOrigin()
      if (!st || st.status === 'idle') {
        return reply([
          '╭───「 🤖 *ABDUL MD PAIR STATUS* 」───╮',
          '│ ▸ *Status:* ⚪ Not Paired',
          `│ • Code Pair : *${p}pair 923XXXXXXXXX*`,
          `│ • QR Pair   : *${p}pairqr*`,
          ...(portal ? [`│ • 3D Portal : ${portal}`] : []),
          '╰───────────────────────────────────╯'
        ].join('\n'))
      }
      return reply([
        '╭───「 🤖 *ABDUL MD PAIR STATUS* 」───╮',
        `│ 📱 *Number*   : +${st.phone}`,
        `│ 🖥️ *Server*   : ${st.serverName || 'Server ' + st.serverId}`,
        `│ ⚡ *Status*   : ${st.status === 'connected' ? '🟢 Connected' : '🟡 ' + st.status}`,
        `│ 🔐 *Verified* : ${st.verified ? '✅ Yes (Unlocked)' : '❌ Pending'}`,
        ...(!st.verified && st.verifyUrl ? [`│ 👉 *Verify*   : ${st.verifyUrl}`] : []),
        ...(portal ? [`│ 🌐 *3D Site*  : ${portal}`] : []),
        '╰───────────────────────────────────╯'
      ].join('\n'))
    }

    // 2) UNPAIR / DISCONNECT
    if (['unpair', 'disconnectwa', 'stopconnect'].includes(cmd)) {
      const digits = config.toDigits(args[0] || sender)
      const ok = await subbot.unpair(digits)
      if (!ok) return reply('ℹ️ Aap ka koi active WhatsApp Connect session nahi chal raha.')
      return reply(`✅ *+${digits}* ka Abdul MD session kamyabi se unpair & logout kar diya gaya hai.`)
    }

    // 3) QR CODE PAIRING
    if (['qrwa', 'pairqr', 'connectqr'].includes(cmd)) {
      await reply('⏳ *QR Code tayar ho raha hai...* Thora intezar karein.')
      const num = (args[0] && /^\d{10,15}$/.test(args[0].replace(/\D/g, ''))) ? args[0] : ''
      const serverId = parseInt(num ? args[1] : args[0], 10) || 0
      const res = await subbot.startConnect(sender, num, sock, { mode: 'qr', serverId })
      if (!res.ok) return reply('❌ ' + res.error)
      if (res.alreadyLinked) return reply(`✅ Aap ka WhatsApp pehle se ${res.serverName || 'Server ' + res.serverId} par connected hai!`)
      if (!res.qrDataUrl) return reply('❌ QR Code generate nahi ho saka, dobara koshish karein.')

      const imgBuf = Buffer.from(res.qrDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64')
      const rawSend = sock.__rawSend || sock.sendMessage.bind(sock)
      return rawSend(from, {
        image: imgBuf,
        caption: [
          '╭───「 📱 *ABDUL MD QR PAIR* 」───╮',
          `│ 🖥️ *Server:* ${res.serverName || 'Server ' + res.serverId}`,
          '│ 1. WhatsApp → *Linked Devices*',
          '│ 2. *Link a Device* → Scan QR (20s valid)',
          `│ ⏱️ *Rule:* ${res.connectDays} din connected rehne par referral VALID hoga.`,
          '╰────────────────────────────────╯'
        ].join('\n')
      }, { quoted: msg })
    }

    // 4) 8-DIGIT CODE PAIRING
    const num = (args[0] || '').trim()
    const serverId = parseInt(args[1], 10) || 0
    if (!num) {
      const portal = pairverify.getPublicOrigin()
      return reply([
        `📱 Apna WhatsApp number country code ke sath likhein (baghair +).`,
        `Misaal: *${p}pair 923XXXXXXXXX*`,
        `Ya QR ke liye: *${p}pairqr*`,
        ...(portal ? [`🌐 3D Pairing Site: ${portal}`] : [])
      ].join('\n'))
    }
    await reply('⏳ *Pairing code tayar ho raha hai...* Thora intezar karein.')
    const res = await subbot.startConnect(sender, num, sock, { mode: 'code', serverId })
    if (!res.ok) return reply('❌ ' + res.error)
    if (res.alreadyLinked) return reply(`✅ *+${res.phone}* pehle se ${res.serverName || 'Server ' + res.serverId} par connected hai!`)

    const codeFmt = res.pairingCode ? String(res.pairingCode).replace(/(.{4})(.{4})/, '$1-$2') : '-'
    return reply([
      '╭───「 🔐 *ABDUL MD PAIRING CODE* 」───╮',
      `│ 📱 *Number* : +${res.phone}`,
      `│ 🖥️ *Server* : ${res.serverName || 'Server ' + res.serverId}`,
      `│ 🔑 *Code*   : *${codeFmt}*`,
      `│ ⏱️ *Rule*   : *${res.connectDays} din* connected rahein`,
      '├─────────────────────────────────────┤',
      '│ 1. WhatsApp → *Linked Devices*',
      '│ 2. *Link a Device* → *Link with phone number*',
      `│ 3. Ye code daalein: *${codeFmt}*`,
      '╰─────────────────────────────────────╯'
    ].join('\n'))
  }
}
