// cr: Abdul MD
// plugins/channel/reactch.js — Abdul MD All-In-One Channel React + Poll Vote Bridge
// Merged ALL 7 rch-* APIs (Furina Kaze/Anzz+Supabase, Furina2 Whyux-Xec, Haimiya Kureza/Cloud/FAA/Xrina, Rimuru FAA, ReactionWA VIP)
// + Native Multi-Session WhatsApp Swarm + 2,000+ SMM Boost Panel + `.rch vote` (votech/votepoll) + `.rch status`
'use strict'

const chreact = require('../../lib/channelreact.js')
const votepoll = require('./votepoll.js')

module.exports = {
  name: 'reactch',
  command: [
    'rch',
    'reactch',
    'reactchannel',
    'rchboost',
    'furirch',
    'furirch2',
    'haimirch',
    'haimirch2',
    'haimirch3',
    'haimirch4',
    'rimurch'
  ],
  category: 'channel',
  override: true,
  emoji: '🔥',
  plain: true,
  desc: 'All-in-One WhatsApp Channel React (Native Swarm + Furina/Anzz + Whyux + FAA + Cloud + Kureza + Xrina + ReactionWA + 2K+ Boost + Poll Vote)',
  usage: '<channel_post_url> [count>=2000] [emojis] | status | vote <url> <option>',
  run: async (ctx) => {
    const { sock, msg, text, args, prefix, command, react, reply } = ctx
    const p = prefix || '.'
    const cmd = command || 'rch'
    const raw = String(text || '').trim()

    // 1) Status diagnostic mode (.rch status)
    if (raw.toLowerCase() === 'status') {
      react?.('⏳')
      const st = await chreact.checkReactEngines(sock)
      react?.('✅')
      return reply([
        '╭───「 📡 *ABDUL MD — CHANNEL REACT ENGINES* 」───╮',
        `│ 🤖 *Native Swarm* : ${st.sessions} connected session(s)`,
        `│ 🚀 *2K+ SMM Boost*: ${st.boost}`,
        '├──────────────────────────────────────────────┤',
        `│ 1. *ReactionWA*   : ${st.reactionwa}`,
        `│ 2. *Furina/Anzz*  : ${st.furinaAnzz}`,
        `│ 3. *Whyux-Xec*    : ${st.whyux}`,
        `│ 4. *FAA API*      : ${st.faa}`,
        `│ 5. *Cloud API*    : ${st.cloud}`,
        `│ 6. *Kureza Tools* : ${st.kureza}`,
        `│ 7. *Xrina API*    : ${st.xrina}`,
        '╰──────────────────────────────────────────────╯',
        `ℹ️ Poll Vote ke liye: *${p}${cmd} vote <link> <option>* ya *${p}votech <link> <option>*`
      ].join('\n'))
    }

    // 2) Channel Poll Vote bridge (.rch vote <link> <option>) -> uses all votech/votepoll engines!
    if (/^vote\b/i.test(raw)) {
      const voteText = raw.replace(/^vote\s*/i, '').trim()
      return votepoll.run({
        ...ctx,
        text: voteText,
        args: voteText ? voteText.split(/\s+/) : [],
        command: `${cmd} vote`
      })
    }

    const quoted = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage
    const qtext = quoted?.conversation || quoted?.extendedTextMessage?.text || quoted?.imageMessage?.caption || quoted?.videoMessage?.caption || ''
    const input = String(raw || qtext || '').trim()

    if (!input || !chreact.parsePostUrl(input)) {
      return reply([
        '╭───「 🔥 *ABDUL MD — ALL-ENGINE CHANNEL REACT* 」───╮',
        `│ • *Auto Diverse Emojis (All 8 Engines):*`,
        `│   ${p}${cmd} https://whatsapp.com/channel/0029Vb.../158`,
        `│ • *Custom Emojis:*`,
        `│   ${p}${cmd} https://whatsapp.com/channel/0029Vb.../158 🔥❤️😍👑🚀`,
        `│ • *2,000+ Boost Order:*`,
        `│   ${p}${cmd} https://whatsapp.com/channel/0029Vb.../158 2000 🔥❤️😍`,
        `│ • *Channel Poll Vote (votech engines):*`,
        `│   ${p}${cmd} vote https://whatsapp.com/channel/0029Vb.../158 1`,
        `│ • *Check All Engines Status:*`,
        `│   ${p}${cmd} status`,
        '├──────────────────────────────────────────────────┤',
        '│ ⚡ Includes: Native Swarm + ReactionWA + Furina/Anzz',
        '│   + Whyux-Xec + FAA + Cloud + Kureza + Xrina + SMM',
        '╰──────────────────────────────────────────────────╯'
      ].join('\n'))
    }

    react?.('⏳')
    await reply('⏳ *All 8 Channel React Engines chal rahe hain...* (Native Swarm + Furina/Anzz + Whyux + FAA + Cloud + Kureza + Xrina + ReactionWA)')

    try {
      const res = await chreact.runChannelReact(sock, input)
      if (!res.ok) {
        react?.('❌')
        const errs = [
          res.native?.error ? `Native: ${res.native.error}` : '',
          res.boost?.configured && res.boost?.error ? `Boost API: ${res.boost.error}` : '',
          res.external?.errors?.length ? `APIs: ${res.external.errors.slice(0, 4).join(' | ')}` : ''
        ].filter(Boolean)
        return reply(`❌ *CHANNEL REACT FAIL*\n\n🔗 ${res.parsed?.url || input}\n⚠️ ${errs.join('\n⚠️ ') || res.error || 'Unknown error'}\n\n_Engines check karne ke liye *${p}${cmd} status* bhejein._`)
      }

      const n = res.native || {}
      const b = res.boost || {}
      const ex = res.external || {}

      const uniqueEmojis = [...new Set([...(n.emojisUsed || []), ...(b.emojis || []), ...res.emojiPool.slice(0, 8)])]
      const lines = [
        '╭───「 ✅ *CHANNEL REACT COMPLETE* 」───╮',
        ...(n.channelName ? [`│ 📢 *Channel*  : ${n.channelName}`] : []),
        `│ 🔗 *Post*     : ${res.parsed.url}`,
        `│ 🎭 *Emojis*   : ${uniqueEmojis.slice(0, 14).join(' ')}`,
        '├──────────────────────────────────────┤',
        `│ 🤖 *Bot Swarm* : *${n.reacted || 0}/${n.totalSessions || 0}* accounts reacted`,
        `│ 🌐 *APIs Hit*  : ${ex.ok ? `*${ex.providers.length}/${ex.totalTried || 7}* — ${ex.providers.join(', ')}` : '0/7 (APIs busy/offline)'}`,
        b.ok
          ? `│ 🚀 *2K+ Boost* : ✅ *${Number(b.quantity).toLocaleString()}* queued (Order: ${b.orders.join(', ')})`
          : b.configured
            ? `│ 🚀 *2K+ Boost* : ⚠️ ${b.error}`
            : `│ 🚀 *2K+ Boost* : Target *${res.targetCount.toLocaleString()}+* (SMM ENV optional)`,
        '╰──────────────────────────────────────╯'
      ]

      react?.('✅')
      return reply(lines.join('\n'))
    } catch (err) {
      react?.('❌')
      return reply(`❌ *CHANNEL REACT ERROR:* ${err.message || err}`)
    }
  }
}
