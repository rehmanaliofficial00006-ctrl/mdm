// cr: Abdul MD
// Unified Railway-Safe System Operations (merged restart + restart-haimiya + backup + autobackup + reloadplugins)
'use strict'
const backup = require('../../lib/backup.js')
const updater = require('../../lib/updater.js')

module.exports = {
  name: 'sysops',
  command: ['restart', 'reboot', 'rst', 'restartbot', 'backup', 'backupdb', 'dbbackup', 'autobackup', 'reloadplugins'],
  category: 'owner',
  emoji: '🛠️',
  owner: true,
  plain: true,
  desc: 'Railway-safe Restart, Instant Database Backup, Auto-Backup aur Live Plugin Reload (Owner Only)',
  run: async ({ sock, from, msg, command, args, reply }) => {
    const cmd = String(command || '').toLowerCase()

    if (cmd === 'reloadplugins') {
      const report = await updater.serverUpdate()
      return reply(`♻️ *LIVE PLUGIN RELOAD*\n\n${report}`)
    }

    if (['restart', 'reboot', 'rst', 'restartbot'].includes(cmd)) {
      await reply('♻️ *Abdul MD Restarting...*\nRailway container 15–30 seconds mein automatically fresh boot hoga (all sessions & servers safe rahein ge).')
      // Clean exit so Railway/Docker/PM2 restarts cleanly without orphan spawn processes
      setTimeout(() => process.exit(1), 1500)
      return
    }

    if (cmd === 'autobackup') {
      const hrs = Math.max(1, Math.min(72, parseInt(args[0], 10) || 6))
      backup.startAutoBackup(hrs)
      return reply(`✅ *Auto-Backup* active kar diya gaya hai (har *${hrs} ghante* baad).`)
    }

    // backup / backupdb / dbbackup
    try {
      const buf = backup.buildBackupBuffer()
      const fileName = `abdulmd-backup-${new Date().toISOString().slice(0, 10)}.json`
      await sock.sendMessage(from, {
        document: buf,
        mimetype: 'application/json',
        fileName,
        caption: `💾 *ABDUL MD DATABASE BACKUP*\n📅 ${new Date().toLocaleString('en-PK', { timeZone: 'Asia/Karachi' })}\n📦 Size: ${(buf.length / 1024).toFixed(1)} KB`
      }, { quoted: msg })
    } catch (e) {
      return reply(`❌ Backup fail: ${e.message}`)
    }
  }
}
