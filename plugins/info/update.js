// cr: Abdul MD
// .update — Paired user apna bot refresh/update karta hai; main owner poore server ke plugins reload karta hai.
'use strict'
const updater = require('../../lib/updater.js')
const patcher = require('../../lib/patcher.js')
const cooldown = new Map()

module.exports = {
  name: 'update',
  command: ['update', 'botupdate'],
  category: 'info',
  desc: 'Apna MD bot latest version par update/refresh karein',
  selfReact: true,
  run: async ({ sock, msg, sender, args, isOwner, prefix, reply }) => {
    const config = require('../../config.js')
    if (sock.__abdulIsMain) {
      if (!isOwner) return reply(config.mess.only.owner)
      if ((args[0] || '').toLowerCase() === 'restart') {
        await reply('♻️ Server restart ho raha hai... 30-60 second baad bot wapas aayega.')
        setTimeout(() => process.exit(1), 2000)
        return
      }
      await reply(`╭─「 🔄 *UPDATE* 」\n${await updater.serverUpdate()}\n\n${patcher.changesFor('main')}\n╰─ Poora restart: *${prefix}update restart*`)
      return
    }
    // Paired sub-bot: sirf us number ka malik (ya owner)
    const phone = config.toDigits(sock.user?.id || sock.__abdulSubPhone || '')
    const mine = msg.key.fromMe || config.toDigits(sender) === phone
    if (!mine && !isOwner) return reply('🔒 Sirf is bot ka malik .update chala sakta hai.')
    if (Date.now() - (cooldown.get(phone) || 0) < 2 * 60000) return reply('⏳ 2 minute baad dobara try karein.')
    cooldown.set(phone, Date.now())
    await reply(`🔄 *Aap ka bot update ho raha hai...*\n${updater.header()}\nSession safe rahega, dobara pair karne ki zaroorat nahi.`)
    setTimeout(() => {
      require('../../lib/subbot.js').restartSession(phone, { notify: `✅ *Bot update ho gaya!*\n${updater.header()}\n\n${patcher.changesFor(phone)}` })
        .catch((e) => console.log('[UPDATE]', e.message))
    }, 2000)
  }
}
