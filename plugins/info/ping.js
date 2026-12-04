// cr: Abdul MD
// Unified Ping, Runtime, Bot Status & Live Server Monitor (merged ping + runtime + runtime-x + info-runtime + waping)
'use strict'
const os = require('os')
const subbot = require('../../lib/subbot.js')
const pairverify = require('../../lib/pairverify.js')
const updater = require('../../lib/updater.js')
const { formatUptime } = require('../../lib/utils.js')

const mb = (n) => `${(n / 1024 / 1024).toFixed(0)} MB`
const grade = (ms) => (ms < 300 ? '🟢 Ultra Fast' : ms < 800 ? '🟡 Normal' : ms < 2000 ? '🟠 Moderate' : '🔴 Slow')
const pktTime = (d) => d.toLocaleString('en-PK', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })

module.exports = {
  name: 'ping',
  command: ['ping', 'runtime', 'uptime', 'rt', 'alive', 'infobot', 'statusbot', 'sysinfo'],
  category: 'info',
  emoji: '⚡',
  plain: true,
  desc: 'Unified Bot Speed, Uptime, RAM, Live Multi-Server Slots & System Status dekhein',
  run: async ({ reply, config, msg, settings, plugins }) => {
    const sent = Number(msg?.messageTimestamp?.low ?? msg?.messageTimestamp ?? 0) * 1000
    const t0 = process.hrtime.bigint()
    const latency = sent && Date.now() - sent > -5000 ? Math.max(0, Date.now() - sent) : null
    const procMs = Number(process.hrtime.bigint() - t0) / 1e6

    const up = process.uptime()
    const started = new Date(Date.now() - up * 1000)
    const mem = process.memoryUsage()
    const srvs = subbot.getServerList()
    const usedSlots = srvs.reduce((a, s) => a + s.used, 0)
    const capSlots = subbot.getTotalCapacity()
    const openSrvs = srvs.filter((s) => s.enabled && s.max > 0 && !s.full).length
    const portal = pairverify.getPublicOrigin()

    return reply([
      `╭───「 ⚡ *${String(config.botName || 'Abdul MD').toUpperCase()} — SYSTEM STATUS* 」───╮`,
      `│ 🏓 *Speed*     : ${latency !== null ? `${latency} ms (${grade(latency)})` : `${procMs.toFixed(1)} ms (🟢 Ultra Fast)`}`,
      `│ ⏱️ *Uptime*    : ${formatUptime(up)}`,
      `│ 📅 *Started*   : ${pktTime(started)} (PKT)`,
      `│ 🤖 *Main Bot*  : ${(global.__mainPairState || {}).status === 'connected' ? '🟢 Online' : '🟡 ' + ((global.__mainPairState || {}).status || 'starting')}`,
      `│ 📨 *Telegram*  : ${global.__abdulTgOk ? '🟢 Active' : '⚪ Standby'}`,
      '├──────────────────────────────────────────────┤',
      `│ 🖥️ *Servers*   : ${srvs.length} total (${openSrvs} open)`,
      `│ 📊 *Slots*     : ${usedSlots} / ${capSlots} connected`,
      `│ 🧩 *Commands*  : ${Array.isArray(plugins) ? plugins.length : 0} plugins | Mode: ${settings?.mode || 'public'}`,
      `│ 💾 *Memory*    : ${mb(mem.rss)} RSS (Heap ${mb(mem.heapUsed)} / ${mb(os.totalmem())})`,
      `│ ⚙️ *Runtime*   : Node ${process.version} | ${updater.header()}`,
      ...(portal ? [`│ 🌐 *3D Site*   : ${portal}`] : []),
      '╰──────────────────────────────────────────────╯'
    ].join('\n'))
  }
}
