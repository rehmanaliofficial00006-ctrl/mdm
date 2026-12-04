// cr: Abdul MD
// plugins/premium/promocode.js — VIP Promo / Gift Code System (Shared with Telegram Bot)
'use strict'
const promocode = require('../../lib/promocode.js')

module.exports = {
  name: 'promocode',
  command: ['claimcode', 'giftcode', 'newcode', 'createcode', 'vipcodes', 'rmcode'],
  category: 'premium',
  emoji: '🎟️',
  plain: true,
  desc: 'VIP Gift/Promo Codes claim karein (.claimcode CODE) ya Owner naye codes banayein (.newcode days uses [CODE])',
  usage: '<CODE> | <days> [maxUses] [CUSTOM_CODE]',
  run: async ({ command, args, sender, isOwner, prefix, reply }) => {
    const p = prefix || '.'
    const cmd = String(command || '').toLowerCase()

    // USER: REDEEM / CLAIM CODE
    if (cmd === 'claimcode' || cmd === 'giftcode') {
      const code = (args[0] || '').trim()
      if (!code) {
        return reply(`🎟️ Apna VIP Gift Code likhein.\nMisaal: *${p}claimcode ABDUL-7F2A1B*`)
      }
      const res = promocode.redeem(code, sender)
      if (!res.ok) return reply(`❌ ${res.error}`)
      return reply([
        '╭───「 🎉 *VIP PROMO CODE CLAIMED!* 」───╮',
        `│ 🎟️ *Code*    : *${res.code}*`,
        `│ 📱 *Number*  : +${res.phone}`,
        `│ 💎 *Reward*  : *+${res.days} din Premium*`,
        `│ 📅 *Expires* : ${new Date(res.until).toISOString().slice(0, 10)}`,
        '╰───────────────────────────────────────╯',
        `Ab *${p}vipmenu* bhej kar tamam Premium features use karein! 🚀`
      ].join('\n'))
    }

    // OWNER ONLY BELOW
    if (!isOwner) return reply('🔒 Ye command sirf Owner ke liye hai.')

    if (cmd === 'newcode' || cmd === 'createcode') {
      const days = args[0]
      if (!days) {
        return reply([
          '➕ *CREATE VIP PROMO CODE*',
          `Format: *${p}newcode <days> [maxUses] [CUSTOM_CODE]*`,
          `Misaal: *${p}newcode 30 5 ABDULVIP*`,
          `Auto code: *${p}newcode 7 1*`
        ].join('\n'))
      }
      try {
        const entry = promocode.create({
          days: Number(days),
          maxUses: args[1] ? Number(args[1]) : 1,
          code: args[2] || '',
          createdBy: 'wa_owner'
        })
        return reply([
          '╭───「 ✅ *NEW VIP CODE CREATED* 」───╮',
          `│ 🎟️ *Code*     : *${entry.code}*`,
          `│ 💎 *Duration* : ${entry.days} din`,
          `│ 👥 *Max Uses* : ${entry.maxUses}`,
          '├────────────────────────────────────┤',
          `│ WA Claim : *${p}claimcode ${entry.code}*`,
          `│ TG Claim : */redeem ${entry.code} 923XXXXXXXXX*`,
          '╰────────────────────────────────────╯'
        ].join('\n'))
      } catch (e) {
        return reply(`❌ ${e.message}`)
      }
    }

    if (cmd === 'rmcode') {
      const code = (args[0] || '').trim()
      if (!code) return reply(`Usage: *${p}rmcode <CODE>*`)
      const ok = promocode.remove(code)
      return reply(ok ? `🗑️ Promo code *${promocode.normCode(code)}* delete kar diya gaya.` : '❌ Ye code nahi mila.')
    }

    // vipcodes list
    const list = promocode.list()
    if (!list.length) return reply(`ℹ️ Abhi koi promo code nahi bana.\nBanane ke liye: *${p}newcode 30 5*`)
    const rows = list.slice(0, 20).map((c, i) => `│ ${i + 1}. *${c.code}* — ${c.days}d (${(c.usedBy || []).length}/${c.maxUses} used)`)
    return reply([
      `╭───「 🎟️ *ACTIVE VIP CODES (${list.length})* 」───╮`,
      ...rows,
      '├─────────────────────────────────────────┤',
      `│ • *${p}newcode <days> [uses] [CODE]*`,
      `│ • *${p}rmcode <CODE>*`,
      '╰─────────────────────────────────────────╯'
    ].join('\n'))
  }
}
