// cr: Abdul MD
// plugins/info/mydossier.js — Unified User Account, Pairing, Verification, Premium, Referral & Activity Dossier
'use strict'
const config = require('../../config.js')
const subbot = require('../../lib/subbot.js')
const pairverify = require('../../lib/pairverify.js')
const premx = require('../../lib/premx.js')
const referral = require('../../lib/referral.js')
const cmdstats = require('../../lib/cmdstats.js')
const quicknotes = require('../../lib/quicknotes.js')

module.exports = {
  name: 'mydossier',
  command: ['mydossier', 'accountinfo', 'myaccount'],
  category: 'info',
  emoji: '🪪',
  plain: true,
  desc: 'Apna complete Abdul MD profile card dekhein (Paired Server, Verification, Premium, Referrals, Commands & Notes)',
  run: async ({ sender, args, isOwner, reply }) => {
    const targetDigits = (isOwner && args[0]) ? config.toDigits(args[0]) : config.toDigits(sender)
    const targetJid = config.toJid(targetDigits) || sender
    const pairSt = subbot.getStatus(targetJid)
    const verified = pairverify.isVerified(targetDigits, '')
    const premLeft = premx.left(targetDigits)
    const refInfo = referral.getInfo(targetJid)
    const stats = cmdstats.userStat(targetJid)
    const notesCount = quicknotes.listNotes(targetDigits).length

    return reply([
      '╭───「 🪪 *ABDUL MD ACCOUNT DOSSIER* 」───╮',
      `│ 📱 *Number*   : +${targetDigits || 'Unknown'}`,
      `│ 👑 *Role*     : ${isOwner && !args[0] ? 'Owner' : premLeft ? '💎 Premium VIP' : '👤 Member'}`,
      `│ 🔐 *Verified* : ${verified ? '✅ Verified' : '⏳ Pending'}`,
      `│ 💎 *Premium*  : ${premLeft ? premx.fmt(premLeft) : 'Free Plan'}`,
      '├────────────────────────────────────────┤',
      `│ 🤖 *Sub-Bot*  : ${pairSt.status === 'connected' ? `🟢 Online (${pairSt.serverName || 'S' + pairSt.serverId})` : `⚪ ${pairSt.status || 'Not Paired'}`}`,
      `│ 🎁 *Ref Code* : ${refInfo.code || '-'}`,
      `│ 👥 *Refs*     : ${refInfo.valid || 0} valid / ${refInfo.pending || 0} pending`,
      `│ ⚡ *Cmds Used*: ${stats.n || 0}`,
      `│ 📝 *My Notes* : ${notesCount} saved`,
      '╰────────────────────────────────────────╯'
    ].join('\n'))
  }
}
