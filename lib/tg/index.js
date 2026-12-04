// cr: Abdul MD
// lib/tg/index.js — Abdul MD Telegram Control Bot v6:
// Fixed Pairing (Code + QR + Server Picker), Dynamic Server CRUD (0-50 Slots),
// ForceJoin Manager, Branding Editor, Verify Manager, System Monitor, Admin Panel, APIs, .env & ZIP Updates
'use strict'
const os = require('os')
const crypto = require('crypto')
const config = require('../../config.js')
const { createStore } = require('../store.js')
const subbot = require('../subbot.js')
const apistore = require('../apistore.js')
const updater = require('../updater.js')
const patcher = require('../patcher.js')
const envstore = require('../envstore.js')
const pairverify = require('../pairverify.js')
const forcejoin = require('../forcejoin.js')
const botcustom = require('../botcustom.js')
const promocode = require('../promocode.js')
const maint = require('../maint.js')
const chreact = require('../channelreact.js')
const premx = require('../premx.js')
const referral = require('../referral.js')
const cmdstats = require('../cmdstats.js')
const { createClient, esc } = require('./client.js')

const store = createStore('telegram', {
  owners: [],
  admins: [],
  users: {},
  pairs: {},
  notifiedPairs: {},
  tickets: [],
  auditLog: [],
  settings: {
    publicPair: true,
    maxPerUser: 2,
    alerts: { newPair: true, disconnect: true, newTgUser: false, supportTicket: true }
  }
})
const db = store.data
if (!db.settings) db.settings = { publicPair: true, maxPerUser: 2 }
if (typeof db.settings.publicPair !== 'boolean') db.settings.publicPair = true
if (!db.settings.maxPerUser) db.settings.maxPerUser = 2
if (!db.settings.alerts || typeof db.settings.alerts !== 'object') {
  db.settings.alerts = { newPair: true, disconnect: true, newTgUser: false, supportTicket: true }
}
if (!db.notifiedPairs || typeof db.notifiedPairs !== 'object') db.notifiedPairs = {}
if (!Array.isArray(db.tickets)) db.tickets = []
if (!Array.isArray(db.auditLog)) db.auditLog = []
const save = () => store.flush()

function logAudit(actorId, action, target = '') {
  try {
    const actor = db.users[String(actorId)]?.name || String(actorId)
    const time = new Date().toLocaleString('en-PK', {
      timeZone: 'Asia/Karachi',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    })
    db.auditLog.unshift({ at: Date.now(), time, actorId: String(actorId), actor: actor.slice(0, 28), action: String(action).slice(0, 48), target: String(target || '').slice(0, 64) })
    if (db.auditLog.length > 120) db.auditLog.length = 120
    store.save()
  } catch {}
}

let tg = null
let offset = 0
let running = false
let claimCode = ''
const pending = new Map() // userId -> { step, data, at }
const busy = new Set() // userId currently pairing
const reserved = new Set() // phone numbers currently pairing
const cool = new Map()
const lastState = new Map()
const PENDING_MS = 5 * 60000
const PER_PAGE = 8

// ---------- Roles ----------
const getBotToken = () =>
  String(process.env.TELEGRAM_BOT_TOKEN || process.env.TG_BOT_TOKEN || process.env.BOT_TOKEN || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
const envOwners = () =>
  String(
    process.env.TELEGRAM_OWNER_ID ||
    process.env.TELEGRAM_ADMIN_ID ||
    process.env.TG_OWNER_ID ||
    process.env.TG_LOG_CHAT_ID ||
    ''
  )
    .split(/[,\s]+/)
    .map((x) => x.trim().replace(/^['"]|['"]$/g, ''))
    .filter((x) => /^-?\d+$/.test(x))
const ownerIds = () => [...new Set([...envOwners(), ...db.owners])]
const isOwner = (id) => ownerIds().includes(String(id))
const isAdmin = (id) => isOwner(id) || db.admins.includes(String(id))
const isBanned = (id) => !isAdmin(id) && !!db.users[id]?.banned

function touch(from) {
  const id = String(from.id)
  const isNew = !db.users[id]
  const u = db.users[id] || (db.users[id] = { joinedAt: Date.now(), banned: false })
  u.name = [from.first_name, from.last_name].filter(Boolean).join(' ').slice(0, 60)
  u.username = from.username || ''
  u.lastSeen = Date.now()
  if (isNew) {
    save()
    if (tg && running && db.settings?.alerts?.newTgUser && !isAdmin(id)) {
      const msg = `👋 <b>NEW TELEGRAM USER</b>\n👤 ${esc(u.name || 'User')}${u.username ? ' @' + esc(u.username) : ''}\n🆔 <code>${id}</code>\n👥 Total TG Users: <b>${Object.keys(db.users).length}</b>`
      for (const a of [...new Set([...ownerIds(), ...db.admins])]) {
        tg.send(a, msg).catch(() => {})
      }
    }
  } else {
    store.save()
  }
  return u
}
const label = (id) => {
  const u = db.users[id]
  return u ? `${esc(u.name || 'User')}${u.username ? ' @' + esc(u.username) : ''} <code>${id}</code>` : `<code>${id}</code>`
}

function getPairSiteUrl() {
  const envUrl = String(process.env.PAIR_SITE_URL || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '')
  if (/^https?:\/\//i.test(envUrl)) return envUrl
  const origin = pairverify.getPublicOrigin()
  if (origin) return origin
  return ''
}

// ---------- Pairs ----------
const statusOf = (phone) => subbot.listSessions().find((s) => s.phone === phone) || null
const icon = (s) => (!s ? '⚪ offline' : s.status === 'connected' ? '🟢 connected' : s.status === 'logging_in' ? '🟡 reconnecting' : '🟠 ' + s.status)

function prunePairs() {
  if (process.uptime() < 90) return
  let changed = false
  for (const [phone, p] of Object.entries(db.pairs)) {
    if (!statusOf(phone) && !reserved.has(phone) && Date.now() - p.at > PENDING_MS) {
      delete db.pairs[phone]
      changed = true
    }
  }
  if (changed) save()
}
const pairsOf = (id) => Object.keys(db.pairs).filter((p) => db.pairs[p].tgId === String(id))
function forgetPair(phone) {
  const p = config.toDigits(phone)
  let changed = false
  if (db.pairs[p]) { delete db.pairs[p]; lastState.delete(p); changed = true }
  if (db.notifiedPairs && db.notifiedPairs[p]) { delete db.notifiedPairs[p]; changed = true }
  if (changed) save()
}

// ---------- Standard Telegram Keyboards (100% Bot API compatible) ----------
const B = {
  menu: '🏠 Main Menu',
  pair: '📲 Pair Code',
  pairqr: '📱 Pair QR',
  unpair: '❌ Unpair',
  list: '📋 Pair List',
  servers: '🖥 Servers',
  status: '📊 Status',
  rch: '🔥 Channel React',
  redeem: '🎟️ Redeem Code',
  update: '🔄 Update',
  restart: '♻️ Restart Bot',
  apis: '🧩 APIs',
  support: '🆘 Support',
  help: 'ℹ️ Help',
  admin: '👑 Admin Panel'
}

function mainKeyboard(id) {
  const rows = [
    ['menu', 'pair', 'pairqr'],
    ['servers', 'list', 'unpair'],
    ['rch', 'redeem', 'status'],
    ['update', 'restart', 'apis'],
    isAdmin(id) ? ['support', 'help', 'admin'] : ['support', 'help']
  ]
  return {
    keyboard: rows.map((r) => r.map((k) => ({ text: B[k] }))),
    resize_keyboard: true,
    is_persistent: true
  }
}

const kb = (...rows) => ({ inline_keyboard: rows.filter((r) => Array.isArray(r) && r.length) })
const btn = (text, data) => ({ text, callback_data: String(data).slice(0, 64) })
const urlBtn = (text, url) => ({ text, url })
const cancelKb = () => kb([btn('✖️ Cancel', 'cancel')])

// ---------- Slot Bar & Server Manager Helpers ----------
function slotBar(used, max, enabled) {
  if (!enabled) return '🛠 MAINT'
  if (max === 0) return '🔒 LOCKED (0/0)'
  const pct = Math.min(8, Math.round((used / max) * 8))
  const bar = '🟩'.repeat(pct) + '⬜'.repeat(8 - pct)
  const tag = used >= max ? '🔴 FULL' : '🟢 OPEN'
  return `${bar} ${used}/${max} ${tag}`
}

function serversScreen(viewerId) {
  const list = subbot.getServerList()
  const totalUsed = list.reduce((a, s) => a + s.used, 0)
  const totalCap = subbot.getTotalCapacity()
  const lines = [
    `🖥 <b>ABDUL MD SERVERS (${list.length})</b>`,
    `📊 Total Connected: <b>${totalUsed}/${totalCap}</b>  |  Range: <b>0–50 slots/server</b>`,
    ''
  ]
  if (!list.length) {
    lines.push('⚠️ Koi server mojood nahi hai. Owner <b>➕ New Server</b> se naya bana sakte hain.')
  } else {
    for (const s of list) {
      lines.push(
        `<b>#${s.id} ${esc(s.name)}</b> (${esc(s.region || 'Global')})\n` +
        `   ${slotBar(s.used, s.max, s.enabled)}${s.pending ? ` (+${s.pending} pending)` : ''}`
      )
    }
  }

  const rows = []
  if (isOwner(viewerId)) {
    // Owner gets quick management button for every server + Create New Server
    for (let i = 0; i < list.length; i += 2) {
      rows.push(list.slice(i, i + 2).map((s) => btn(`⚙️ #${s.id} ${s.name.slice(0, 14)} (${s.used}/${s.max})`, `srvm:${s.id}`)))
    }
    rows.push([btn('➕ New Server', 'ask:srvnew'), btn('🔄 Refresh', 'servers')])
  } else {
    rows.push([btn('📲 Pair Now', 'ask:pair'), btn('🔄 Refresh', 'servers')])
  }
  const siteUrl = getPairSiteUrl()
  if (siteUrl) rows.push([urlBtn('🌐 Open 3D Pair Site', siteUrl)])
  rows.push([btn('🏠 Main Menu', 'm:home')])
  return { text: lines.join('\n').slice(0, 4000), reply_markup: kb(...rows) }
}

function serverManageCard(serverId) {
  const s = subbot.getServerUsage(serverId)
  if (!s) return { text: `❌ Server #${serverId} nahi mila.`, reply_markup: kb([btn('⬅️ Back to Servers', 'servers')]) }
  const text = [
    `⚙️ <b>SERVER CONTROL — #${s.id}</b>`,
    '',
    `🏷 Name: <b>${esc(s.name)}</b>`,
    `🌍 Region: <b>${esc(s.region || 'Global')}</b>`,
    `📊 Slots: <b>${s.used} / ${s.max}</b> (Min 0, Max 50)`,
    `⚡ Status: <b>${s.enabled ? (s.max === 0 ? '🔒 LOCKED (0 slots)' : s.healthy ? '🟢 ACTIVE' : '🟡 DEGRADED') : '🛠 MAINTENANCE'}</b>`,
    s.lastError ? `⚠️ Last Error: <code>${esc(s.lastError.slice(0, 120))}</code>` : ''
  ].filter(Boolean).join('\n')

  const rows = [
    [btn('✏️ Rename', `srvren:${s.id}`), btn('🌍 Region', `srvreg:${s.id}`)],
    [btn('🔢 Edit Slots (0–50)', `srvslm:${s.id}`)],
    [btn(s.enabled ? '🛠 Set Maintenance' : '🟢 Set Active', `srvtog:${s.id}`), btn('🔄 Reset Health', `srvrst:${s.id}`)],
    [btn('🗑 Delete Server', `srvdel:${s.id}`)],
    [btn('⬅️ All Servers', 'servers')]
  ]
  return { text, reply_markup: kb(...rows) }
}

function serverSlotPicker(serverId) {
  const s = subbot.getServerUsage(serverId)
  if (!s) return { text: '❌ Server nahi mila.', reply_markup: kb([btn('⬅️ Servers', 'servers')]) }
  return {
    text: `🔢 <b>EDIT SLOTS — #${s.id} ${esc(s.name)}</b>\nCurrent: <b>${s.used}/${s.max}</b>\n\nPreset chunein ya manual number likhein (<b>0</b> = Lock, max <b>50</b>):`,
    reply_markup: kb(
      [btn('🔒 0 (Lock)', `srvsl:${s.id}:0`), btn('5', `srvsl:${s.id}:5`), btn('10', `srvsl:${s.id}:10`)],
      [btn('20', `srvsl:${s.id}:20`), btn('35', `srvsl:${s.id}:35`), btn('50 (Max)', `srvsl:${s.id}:50`)],
      [btn('✍️ Custom (0–50)', `srvslc:${s.id}`)],
      [btn('⬅️ Back', `srvm:${s.id}`)]
    )
  }
}

// ---------- All-Buttons Interactive Menu Hub (100% Commands Accessible via Inline Buttons) ----------
function menuScreen(id, section = 'home') {
  const admin = isAdmin(id)
  const owner = isOwner(id)
  const siteUrl = getPairSiteUrl()
  const srvList = subbot.getServerList()
  const online = subbot.listSessions().filter((s) => s.status === 'connected').length
  const totalCap = subbot.getTotalCapacity()
  const myPairs = pairsOf(id).length

  if (section === 'pair') {
    const rows = [
      [btn('📲 Pair with Code', 'ask:pair'), btn('📱 Pair with QR', 'pairqr')],
      [btn(`📋 My Pair List (${myPairs})`, 'pl:0'), btn('❌ Unpair Bot', 'unpairmenu')],
      [btn('♻️ Restart My Bot', 'myrestart'), btn('🔄 Update My Bot', 'update')],
      [btn(`🖥 Live Servers (${srvList.length})`, 'servers')],
      [btn('⬅️ Main Menu', 'm:home')]
    ]
    return {
      text: [
        '🤖 <b>PAIRING & MY BOTS MENU</b>',
        `📲 Aap ke paired bots: <b>${myPairs}</b>   |   🖥 Slots: <b>${online}/${totalCap}</b>`,
        '',
        'Koi bhi action neeche button se chunein:'
      ].join('\n'),
      reply_markup: kb(...rows)
    }
  }

  if (section === 'channel') {
    const rows = [
      [btn('🔥 Send Channel React', 'ask:rch'), btn('📡 React Engines Status', 'rchstatus')]
    ]
    if (admin) {
      rows.push([btn('🗳️ Channel Poll Vote', 'ask:votech'), btn('📡 Vote Engines Status', 'votestatus')])
    }
    rows.push([btn('⬅️ Main Menu', 'm:home')])
    return {
      text: [
        '🔥 <b>CHANNEL REACT & POLL TOOLS</b>',
        'All 8 Channel React Engines (Native Swarm + Furina/Anzz + Whyux + FAA + Cloud + Kureza + Xrina + ReactionWA + 2K+ Boost).',
        '',
        'Neeche button dabayein:'
      ].join('\n'),
      reply_markup: kb(...rows)
    }
  }

  if (section === 'vip') {
    const rows = [
      [btn('🎟️ Redeem VIP Code', 'ask:redeem'), btn('🧩 API List & Run', 'apis')]
    ]
    if (owner) {
      rows.push(
        [btn('🎟️ Manage VIP Codes', 'pcmenu'), btn('➕ Create VIP Code', 'ask:newcode')],
        [btn('➕ Add API', 'addapi'), btn('🗑 Delete API', 'pick:delapi')]
      )
    }
    rows.push([btn('⬅️ Main Menu', 'm:home')])
    return {
      text: [
        '🎟️ <b>VIP PROMO CODES & CUSTOM APIs</b>',
        'VIP gift codes redeem karein ya bot ki APIs run/manage karein:'
      ].join('\n'),
      reply_markup: kb(...rows)
    }
  }

  if (section === 'tools') {
    const rows = [
      [btn('📊 Bot Status', 'status'), btn('🏓 Ping', 'ping')],
      [btn('🆔 My Telegram ID', 'myid'), btn('🖥 Live Servers', 'servers')]
    ]
    if (admin) {
      rows.push([btn('📊 System Monitor', 'sysinfo'), btn('📈 Live Analytics', 'analytics')])
    }
    if (siteUrl) rows.push([urlBtn('🌐 Open 3D Pair Website', siteUrl)])
    rows.push([btn('⬅️ Main Menu', 'm:home')])
    return {
      text: [
        '📊 <b>STATUS, MONITOR & TOOLS</b>',
        `🤖 Main Bot: <b>${esc(global.__mainPairState?.status || 'starting')}</b>   |   🖥 Slots: <b>${online}/${totalCap}</b>`,
        '',
        'Neeche tool select karein:'
      ].join('\n'),
      reply_markup: kb(...rows)
    }
  }

  if (section === 'help') {
    const rows = [
      [btn('ℹ️ Full Command Guide', 'help'), btn('🆘 Contact Support', 'ask:support')],
      [btn('🆔 My Telegram ID', 'myid'), btn('🏓 Ping', 'ping')]
    ]
    if (siteUrl) rows.push([urlBtn('🌐 Open 3D Pair Site', siteUrl)])
    rows.push([btn('⬅️ Main Menu', 'm:home')])
    return {
      text: [
        '🆘 <b>HELP & SUPPORT CENTER</b>',
        'Bot ke tamam commands buttons se chalte hain. Kisi bhi madad ke liye neeche button dabayein:'
      ].join('\n'),
      reply_markup: kb(...rows)
    }
  }

  if (section === 'admin') {
    if (!admin) return menuScreen(id, 'home')
    return adminPanel(id)
  }

  if (section === 'owner') {
    if (!owner) return menuScreen(id, admin ? 'admin' : 'home')
    return ownerPanel(id)
  }

  // Default: HOME MENU HUB
  const rows = [
    [btn('📲 Pair Code', 'ask:pair'), btn('📱 Pair QR', 'pairqr')],
    [btn('🤖 My Bots & Pair', 'm:pair'), btn(`🖥 Servers (${srvList.length})`, 'servers')],
    [btn('🔥 Channel Tools', 'm:channel'), btn('🎟️ VIP & APIs', 'm:vip')],
    [btn('📊 Status & Tools', 'm:tools'), btn('🆘 Help & Support', 'm:help')]
  ]
  if (admin && owner) {
    rows.push([btn('👑 Admin Panel', 'm:admin'), btn('⚙️ Owner Controls', 'm:owner')])
  } else if (admin) {
    rows.push([btn('👑 Admin Panel', 'm:admin')])
  }
  if (siteUrl) rows.push([urlBtn('🌐 Open Abdul MD 3D Pair Site', siteUrl)])

  return {
    text: [
      `🚀 <b>${esc(config.botName)} — ALL-BUTTONS CONTROL HUB</b>`,
      '',
      `🤖 Main Bot: <b>${esc(global.__mainPairState?.status || 'starting')}</b>   |   🖥 Slots: <b>${online}/${totalCap}</b>`,
      `📲 Your Pairs: <b>${myPairs}</b>   |   🛠 Maint: <b>${maint.isEnabled() ? 'ON 🔴' : 'OFF 🟢'}</b>`,
      '',
      '<i>Sab commands neeche buttons mein mojood hain — koi command yaad rakhne ki zaroorat nahi!</i>'
    ].join('\n'),
    reply_markup: kb(...rows)
  }
}

function ownerPanel(id) {
  const maintOn = maint.isEnabled()
  const srvList = subbot.getServerList()
  const siteUrl = getPairSiteUrl()
  const text = [
    '⚙️ <b>ABDUL MD — OWNER CONTROLS</b>',
    `🖥 Servers: <b>${srvList.length}</b>   |   🌍 Public Pair: <b>${db.settings.publicPair ? 'ON' : 'OFF'}</b>`,
    `🔢 Limit/User: <b>${db.settings.maxPerUser}</b>   |   🛠 Maintenance: <b>${maintOn ? 'ON 🔴' : 'OFF 🟢'}</b>`,
    '',
    'Tamam owner controls neeche buttons mein hain:'
  ].join('\n')
  const rows = [
    [btn('➕ Add Server (0-50)', 'ask:srvnew'), btn('🖥 Edit/Del Servers', 'servers')],
    [btn('🎟️ VIP Promo Codes', 'pcmenu'), btn('📢 WA Sub-Bot BC', 'ask:wabc')],
    [btn(`🛠 Maintenance: ${maintOn ? 'ON 🔴' : 'OFF 🟢'}`, 'mainttog'), btn('📢 ForceJoin', 'fjmenu')],
    [btn('🎨 Bot Branding', 'brandmenu'), btn('📱 Pair Main Bot', 'ask:pairmain')],
    [btn(`🌍 Public Pair: ${db.settings.publicPair ? 'ON' : 'OFF'}`, 'public'), btn('🔢 Set User Limit', 'pick:limit')],
    [btn('➕ Add API', 'addapi'), btn('🗑 Delete API', 'pick:delapi')],
    [btn('➕ Add Admin', 'pick:addadmin'), btn('➖ Remove Admin', 'pick:deladmin')],
    [btn('⚙️ .env Settings', 'env'), btn('💾 Download Backup', 'backup')],
    [btn('📦 Upload ZIP Update', 'upinfo'), btn('📜 Update History', 'uphist')],
    [btn('⏪ Rollback Update', 'rbask'), btn('♻️ Restart Server', 'confirm:reboot')],
    [btn('👑 Admin Panel', 'm:admin'), btn('🏠 Main Menu', 'm:home')]
  ]
  if (siteUrl) rows.push([urlBtn('🌐 Open 3D Pair Site', siteUrl)])
  return { text, reply_markup: kb(...rows) }
}

async function openMenu(chat, id, section = 'home', messageId = null) {
  const screen = menuScreen(id, section)
  if (messageId) {
    try {
      return await tg.edit(chat, messageId, screen.text, { reply_markup: screen.reply_markup })
    } catch {}
  }
  return tg.send(chat, screen.text, { reply_markup: screen.reply_markup })
}

// ---------- Admin Panel ----------
function adminPanel(id) {
  prunePairs()
  const sessions = subbot.listSessions()
  const online = sessions.filter((s) => s.status === 'connected').length
  const apis = apistore.list()
  const srvList = subbot.getServerList()
  const totalCap = subbot.getTotalCapacity()
  const vStats = pairverify.listStats()
  const text = [
    '👑 <b>ABDUL MD — ADMIN PANEL</b>',
    `👥 Users: <b>${Object.keys(db.users).length}</b>   🛡 Admins: <b>${db.admins.length}</b>`,
    `🖥 Servers: <b>${srvList.length}</b>   📊 Slots: <b>${online}/${totalCap}</b>`,
    `📲 TG Pairs: <b>${Object.keys(db.pairs).length}</b>   ✅ Verified: <b>${vStats.verifiedCount}</b> (⏳ ${vStats.pendingCount})`,
    `🧩 API keys: <b>${apis.keys.length}</b>   🌐 Custom APIs: <b>${apis.endpoints.length}</b>`,
    `🌍 Public Pair: <b>${db.settings.publicPair ? 'ON' : 'OFF'}</b>   🔢 Limit/user: <b>${db.settings.maxPerUser}</b>`
  ].join('\n')

  const openTickets = db.tickets.filter((t) => t.status === 'open').length
  const waMode = global.__abdulWaMode ? global.__abdulWaMode.get().toUpperCase() : 'PUBLIC'
  const rows = [
    [btn('🚀 Admin Pro Tools', 'admpro'), btn(`🎫 Tickets (${openTickets})`, 'tickets:0')],
    [btn('🖥 Manage Servers (0-50)', 'servers'), btn('📊 System Monitor', 'sysinfo')],
    [btn('📈 Live Analytics', 'analytics'), btn('🔎 Search / Lookup', 'ask:find')],
    [btn('📜 Live Logs', 'logs:all'), btn('🕵️ Audit Log', 'audit:0')],
    [btn('🔨 WA Ban Manager', 'wabanm'), btn('💎 Premium Manager', 'premm')],
    [btn('⚡ Fleet Control', 'fleet'), btn(`🌐 WA Mode: ${waMode}`, 'wamodtog')],
    [btn('🔔 Alert Settings', 'alerts'), btn('📤 Export CSV', 'expmenu')],
    [btn('🔥 Channel React', 'ask:rch'), btn('🗳️ Poll Vote', 'ask:votech')],
    [btn('✉️ Send WA Msg', 'ask:sendwa'), btn('📣 TG Broadcast', 'ask:broadcast')],
    [btn('📋 All Pairs', 'pl:0'), btn('👢 Kick / Unpair', 'ask:kick')],
    [btn('✅ Verify Manager', 'vmenu'), btn('💎 Give Premium', 'pick:premium')],
    [btn('👥 Users List', 'users:0'), btn('🛡 Admin List', 'admins')],
    [btn('🚫 Ban TG User', 'pick:ban'), btn('✅ Unban TG User', 'pick:unban')],
    [btn('🧩 API List', 'apis'), btn('🔄 Server Update', 'update')]
  ]
  if (isOwner(id)) {
    rows.push([btn('⚙️ Owner Controls ➡️', 'm:owner'), btn('🏠 Main Menu', 'm:home')])
  } else {
    rows.push([btn('🏠 Main Menu', 'm:home')])
  }
  const siteUrl = getPairSiteUrl()
  if (siteUrl) rows.push([urlBtn('🌐 Open 3D Pair Website', siteUrl)])
  return { text, reply_markup: kb(...rows) }
}

const PROMPTS = {
  pair: '📲 WhatsApp number country code ke sath bhejein.\nMisaal: <code>923001234567</code> (ya <code>03001234567</code>)',
  unpair: '❌ Jis number ko unpair karna hai wo bhejein.',
  kick: '👢 Force-kick/unpair karne ke liye WhatsApp number bhejein (e.g., <code>923001234567</code>):',
  broadcast: '📣 Broadcast message likhein (tamam Telegram users ko jayega).',
  premium: '💎 Bhejein: <code>number din</code>\nMisaal: <code>923001234567 30</code>',
  ban: '🚫 User ki Telegram ID bhejein.',
  unban: '✅ User ki Telegram ID bhejein.',
  addadmin: '➕ Naye admin ki Telegram ID bhejein.',
  deladmin: '➖ Hatane wale admin ki ID bhejein.',
  limit: '🔢 Har user kitne numbers pair kar sakta hai? (1-50)',
  delapi: '🗑 Jis API ko delete karna hai us ka naam bhejein.',
  pairmain: '📱 Main bot ka number bhejein.\n⚠️ Main bot ka purana session delete ho jayega.',
  support: '🆘 Apna masla likhein, admins tak pahunch jayega.',
  envname: '⚙️ Variable ka naam bhejein. Misaal: <code>OWNER_NUMBER</code>',
  envvalue: '🔐 Ab value bhejein. (Aap ka message foran delete kar diya jayega)',
  envpaste: '📋 .env ka text paste karein, har line <code>NAAM=value</code>. (Message foran delete hoga)',
  claim: '🔑 Railway Deploy Logs mein jo claim code hai wo bhejein.',
  reply: '💬 Apna jawab likhein.',
  keyname: '🔑 API ka <b>naam</b> bhejein.\nMisaal: <code>GEMINI_API_KEY</code> ya <code>weather</code>',
  keyvalue: '🔐 Ab <b>key</b> bhejein. (Aap ka message foran delete kar diya jayega)',
  epname: '🌐 Custom API ka chhota naam bhejein. Misaal: <code>joke</code>',
  epurl: '🔗 API URL bhejein. User ka text <code>{q}</code> aur key <code>{key}</code> ki jagah lagti hai.',
  epkey: '🔐 Is API ki key bhejein, ya key nahi hai to <code>-</code>',
  srvnew: '➕ <b>Naya Server Banayein</b>\nFormat: <code>ServerName|Slots|Region</code>\nMisaal: <code>Abdul VIP|50|Singapore</code>\n<i>Slots sirf 0 se 50 ke darmiyan hon ge (0 = locked). Sirf naam bhi bhej sakte hain (default 50 slots).</i>',
  srvren: '✏️ Server ka naya naam bhejein (max 32 chars):',
  srvreg: '🌍 Server ka naya region likhein (e.g., <code>Singapore</code>, <code>Pakistan</code>, <code>Global</code>):',
  srvslc: '🔢 Naye slots likhein (<b>0</b> se <b>50</b> tak integer):',
  verifynum: '✅ Verify karne ke liye WhatsApp number bhejein (e.g., <code>923001234567</code>):',
  unverifynum: '🚫 Unverify karne ke liye WhatsApp number bhejein:',
  fjaddch: '📢 WhatsApp Channel link ya <code>@newsletter</code> JID bhejein:',
  fjaddgc: '👥 WhatsApp Group invite link (<code>https://chat.whatsapp.com/...</code>) bhejein:',
  brandval: '🎨 Nayi value likhein:',
  rch: '🔥 <b>Channel React (All 8 Engines)</b>\nChannel post link (aur optional emojis / count) bhejein:\nMisaal: <code>https://whatsapp.com/channel/0029Vb.../158 🔥❤️😍</code>',
  votech: '🗳️ <b>Channel Poll Vote</b>\nFormat: <code>https://whatsapp.com/channel/0029Vb.../158 1</code>',
  redeem: '🎟️ <b>Redeem VIP Promo Code</b>\nFormat: <code>CODE 923XXXXXXXXX</code>\nMisaal: <code>ABDUL-7F2A1B 923001234567</code>\n<i>(Agar aap ka number paired hai to sirf CODE bhi bhej sakte hain)</i>',
  newcode: '➕ <b>Create VIP Promo Code</b>\nFormat: <code>days [maxUses] [CUSTOM_CODE]</code>\nMisaal: <code>30 5 ABDULVIP</code> ya <code>7 1</code>',
  lookup: '🔍 Kis WhatsApp number ka complete dossier dekhna hai?\nMisaal: <code>923001234567</code>',
  sendwa: '✉️ <b>Remote WhatsApp Message</b>\nFormat: <code>923XXXXXXXXX Message text</code>\nMisaal: <code>923001234567 Assalam-o-Alaikum!</code>',
  wabc: '📢 <b>WhatsApp Sub-Bot Broadcast</b>\nMessage likhein — tamam connected WhatsApp paired bots ko jayega:',
  waban: '🔨 <b>Ban WhatsApp Number</b>\nFormat: <code>923XXXXXXXXX [reason]</code>\nMisaal: <code>923001234567 Spamming bot</code>',
  waunban: '✅ <b>Unban WhatsApp Number</b>\nUnban karne ke liye number bhejein (e.g. <code>923001234567</code>):',
  rmprem: '➖ <b>Remove WhatsApp Premium</b>\nJis number ka premium khatam karna hai wo bhejein (e.g. <code>923001234567</code>):',
  find: '🔎 <b>Smart Search (TG Users + WA Numbers)</b>\nNaam, @username, Telegram ID, ya WhatsApp number likh kar bhejein:'
}
const OWNER_STEPS = new Set([
  'envname', 'envvalue', 'envpaste', 'addadmin', 'deladmin', 'limit', 'delapi', 'pairmain',
  'keyname', 'keyvalue', 'epname', 'epurl', 'epkey',
  'srvnew', 'srvren', 'srvreg', 'srvslc', 'fjaddch', 'fjaddgc', 'brandval',
  'newcode', 'wabc'
])
const ADMIN_STEPS = new Set(['broadcast', 'premium', 'ban', 'unban', 'verifynum', 'unverifynum', 'lookup', 'sendwa', 'kick', 'waban', 'waunban', 'rmprem', 'find'])
const allowedStep = (id, step) => (OWNER_STEPS.has(step) ? isOwner(id) : ADMIN_STEPS.has(step) ? isAdmin(id) : true)

function ask(chat, id, step, data = {}) {
  if (!allowedStep(id, step)) return tg.send(chat, '🔒 Aap ko iski ijazat nahi.')
  pending.set(String(id), { step, data, at: Date.now() })
  const markup = step === 'pairmain'
    ? kb([btn(`📱 Owner number +${config.OWNER_NUMBER}`, `mainnum:${config.OWNER_NUMBER}`)], [btn('✖️ Cancel', 'cancel')])
    : cancelKb()
  return tg.send(chat, PROMPTS[step] || '✏️ Value likh kar bhejein:', { reply_markup: markup })
}

// ---------- Pairing (Fixed Code + QR + Server Picker) ----------
function pairBlock(id, phone) {
  const admin = isAdmin(id)
  if (!admin && !db.settings.publicPair) return '🔒 Public pairing abhi band hai. 🆘 Support se admin ko message karein.'
  if (phone && phone === config.OWNER_NUMBER && !isOwner(id)) return '🔒 Owner number sirf owner pair kar sakta hai.'
  if (phone) {
    const rec = db.pairs[phone]
    const live = statusOf(phone)
    if (!admin && ((rec && rec.tgId !== String(id)) || (live && !rec))) return '⚠️ Ye number pehle se kisi aur ke zariye pair ho raha hai ya ho chuka hai.'
    if (live && ['connected', 'logging_in'].includes(live.status)) return '✅ Ye number pehle se connected hai. Dobara pair karne ke liye pehle ❌ Unpair dabayein.'
    if (!admin && !rec && pairsOf(id).length >= db.settings.maxPerUser) return `⚠️ Aap ki limit ${db.settings.maxPerUser} number hai. Pehle ❌ Unpair dabayein.`
  } else if (!admin && pairsOf(id).length >= db.settings.maxPerUser) {
    return `⚠️ Aap ki limit ${db.settings.maxPerUser} number hai. Pehle ❌ Unpair dabayein.`
  }
  return ''
}

function showServerPickerForPair(chat, id, phone, mode = 'code') {
  const openServers = subbot.getServerList().filter((s) => s.enabled && s.max > 0 && !s.full)
  if (!openServers.length) {
    return tg.send(chat, '❌ Abhi koi bhi open server slot available nahi hai. Thori der baad try karein ya admin se rabta karein.')
  }
  const rows = [[btn('⚡ Auto Best Server (Fastest)', `pgo:${mode}:0:${phone || 'qr'}`)]]
  for (let i = 0; i < openServers.length && i < 16; i += 2) {
    rows.push(
      openServers.slice(i, i + 2).map((s) =>
        btn(`🖥 ${s.name.slice(0, 16)} (${s.used}/${s.max})`, `pgo:${mode}:${s.id}:${phone || 'qr'}`)
      )
    )
  }
  rows.push([btn('✖️ Cancel', 'cancel')])
  const title = mode === 'qr'
    ? '📱 <b>QR PAIRING — Server Chunein</b>'
    : `📲 <b>PAIRING — +${esc(phone)}</b>\nNeeche server chunein:`
  return tg.send(chat, title, { reply_markup: kb(...rows) })
}

async function doPair(chat, id, raw, { gateOk = false, serverId = 0, skipPicker = false } = {}) {
  id = String(id)
  const v = config.validatePhone(raw)
  if (!v.ok) return tg.send(chat, '❌ ' + esc(v.error))
  const phone = v.digits
  prunePairs()
  const block = pairBlock(id, phone)
  if (block) return tg.send(chat, block)

  const fj = forcejoin.getData()
  if (!gateOk && !isAdmin(id) && fj.enabled && fj.channels.length) {
    const links = fj.channels.slice(0, 10).filter((c) => /^https:\/\//.test(c.url)).map((c, i) => [urlBtn(`📢 Channel ${i + 1}`, c.url)])
    return tg.send(chat, 'Pehle official WhatsApp Channel follow karein, phir neeche button dabayein.\n<i>Pair hone ke baad aap ka bot official channels/groups join karega.</i>', {
      reply_markup: kb(...links, [btn('✅ Follow kar liya', `gate:${phone}`)])
    })
  }

  // Show server picker when user didn't pick one yet and multiple open servers exist
  if (!skipPicker && !serverId) {
    const open = subbot.getServerList().filter((s) => s.enabled && s.max > 0 && !s.full)
    if (open.length > 1) return showServerPickerForPair(chat, id, phone, 'code')
  }

  if (busy.has(id) || reserved.has(phone)) return tg.send(chat, '⏳ Pairing pehle se chal rahi hai, intezar karein.')
  if (!isAdmin(id) && Date.now() - (cool.get(id) || 0) < 35000) return tg.send(chat, '⏳ 35 second baad dobara try karein.')

  busy.add(id)
  reserved.add(phone)
  cool.set(id, Date.now())
  const prev = db.pairs[phone]
  db.pairs[phone] = { tgId: prev?.tgId || id, chat: prev?.chat || chat, at: Date.now() }
  save()

  try {
    await tg.send(chat, `⏳ <code>+${phone}</code> ke liye pairing code ban raha hai...${serverId ? ` (Server #${serverId})` : ''}`)
    const opts = { mode: 'code', source: 'telegram' }
    if (serverId > 0) opts.serverId = serverId
    const res = await subbot.startConnect(config.toJid(phone), phone, null, opts)
    if (!res || !res.ok) {
      forgetPair(phone)
      return await tg.send(chat, '❌ ' + esc(res?.error || 'Pairing code nahi ban saka. Dobara try karein.'))
    }
    db.pairs[phone] = { tgId: id, chat, at: Date.now() }
    save()
    if (res.alreadyLinked) {
      return await tg.send(chat, `✅ <code>+${phone}</code> pehle se connected hai (${esc(res.serverName || 'Server ' + res.serverId)}).`)
    }
    const code = String(res.pairingCode || '').replace(/[^A-Za-z0-9]/g, '')
    const pretty = code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code
    const srvLabel = res.serverName || `Server ${res.serverId}`

    await tg.send(chat, [
      '🔐 <b>ABDUL MD PAIRING CODE</b>',
      `📱 <code>+${phone}</code>   🖥 <b>${esc(srvLabel)}</b>`,
      '',
      `🔑 Code: <code>${esc(pretty)}</code>`,
      '<i>(Code par tap karein copy karne ke liye)</i>',
      '',
      '1. WhatsApp → <b>Linked Devices</b>',
      '2. <b>Link a Device</b> → <b>Link with phone number</b>',
      `3. Ye code enter karein: <code>${esc(code)}</code>`
    ].join('\n'), {
      reply_markup: kb(
        [{ text: '📋 Copy Code', copy_text: { text: code } }],
        [btn('📊 Check Status', `st:${phone}`), btn('✖️ Cancel Pairing', `un!:${phone}`)]
      )
    })
    watchPair(chat, phone)
  } catch (e) {
    forgetPair(phone)
    console.log('[TELEGRAM] pair error:', e?.message || e)
    await tg.send(chat, `❌ Pairing error: ${esc(e?.message || 'Thori der baad dobara try karein.')}`).catch(() => {})
  } finally {
    busy.delete(id)
    reserved.delete(phone)
  }
}

async function doPairQr(chat, id, serverId = 0) {
  id = String(id)
  prunePairs()
  const block = pairBlock(id, '')
  if (block) return tg.send(chat, block)
  if (busy.has(id)) return tg.send(chat, '⏳ Aap ki ek pairing request chal rahi hai, intezar karein.')
  if (!isAdmin(id) && Date.now() - (cool.get(id) || 0) < 35000) return tg.send(chat, '⏳ 35 second baad dobara try karein.')

  busy.add(id)
  cool.set(id, Date.now())
  try {
    await tg.send(chat, `⏳ QR Code generate ho raha hai...${serverId ? ` (Server #${serverId})` : ''}`)
    const opts = { mode: 'qr', source: 'telegram' }
    if (serverId > 0) opts.serverId = serverId
    const qrKey = `qr_${Date.now()}`
    const res = await subbot.startConnect(`${qrKey}@s.whatsapp.net`, qrKey, null, opts)
    if (!res || !res.ok || !res.qrDataUrl) {
      return await tg.send(chat, '❌ ' + esc(res?.error || 'QR generate nahi ho saka. Dobara try karein.'))
    }
    const imgBuf = Buffer.from(res.qrDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64')
    const srvLabel = res.serverName || `Server ${res.serverId}`
    await tg.sendPhoto(chat, imgBuf, [
      `📱 <b>ABDUL MD QR PAIR — ${esc(srvLabel)}</b>`,
      '',
      '1. WhatsApp → <b>Linked Devices</b>',
      '2. <b>Link a Device</b> → Ye QR scan karein (25s valid)'
    ].join('\n'))
    watchQrPair(chat, id, res.pollKey || qrKey)
  } catch (e) {
    console.log('[TELEGRAM] qr pair error:', e?.message || e)
    await tg.send(chat, `❌ QR Pair error: ${esc(e?.message || 'Dobara try karein.')}`).catch(() => {})
  } finally {
    busy.delete(id)
  }
}

function watchQrPair(chat, id, pollKey) {
  let n = 0
  const t = setInterval(async () => {
    const full = subbot.getStatus(pollKey)
    if (full?.status === 'connected') {
      clearInterval(t)
      const phone = config.toDigits(full.phone || '')
      if (phone) {
        db.pairs[phone] = { tgId: id, chat, at: Date.now() }
        lastState.set(phone, 'connected')
        save()
      }
      const rows = full.verified === false && full.verifyUrl ? [[urlBtn('✅ Verify Number', full.verifyUrl)]] : []
      await tg.send(chat, `🎉 <b>QR Connected!</b> ${phone ? `<code>+${phone}</code>` : ''}\n🖥 ${esc(full.serverName || 'Server ' + full.serverId)}\n${rows.length ? 'Commands chalane se pehle number verify karein.' : 'WhatsApp par <code>.menu</code> likhein!'}`, rows.length ? { reply_markup: kb(...rows) } : {}).catch(() => {})
    } else if (!full || full.status === 'idle' || full.status === 'failed' || ++n >= 30) {
      clearInterval(t)
    }
  }, 4000)
  t.unref?.()
}

function watchPair(chat, phone, every = Number(process.env.TG_WATCH_MS) || 5000) {
  let n = 0
  const t = setInterval(async () => {
    const s = statusOf(phone)
    if (s?.status === 'connected') {
      clearInterval(t)
      lastState.set(phone, 'connected')
      const full = subbot.getStatus(config.toJid(phone))
      const rows = full.verified === false && full.verifyUrl ? [[urlBtn('✅ Verify Number', full.verifyUrl)]] : []
      await tg.send(chat, `🎉 <b>Connected!</b> <code>+${phone}</code> (${esc(full.serverName || 'Server ' + s.serverId)})\n${rows.length ? 'Commands chalane se pehle number verify karein.' : 'WhatsApp par <code>.menu</code> likhein. Update ke liye <code>.update</code>'}`, rows.length ? { reply_markup: kb(...rows) } : {}).catch(() => {})
    } else if (!s || ++n >= 36) {
      clearInterval(t)
      if (db.pairs[phone]) await tg.send(chat, `⌛ <code>+${phone}</code> connect nahi hua.`, { reply_markup: kb([btn('📲 Dobara Pair', 'ask:pair')]) }).catch(() => {})
    }
  }, every)
  t.unref?.()
}

const canManage = (id, phone) => isAdmin(id) || db.pairs[phone]?.tgId === String(id)

function confirmUnpair(chat, id, raw) {
  const phone = config.toDigits(raw)
  if (!phone || !canManage(id, phone)) return tg.send(chat, '⚠️ Ye number aap ki pair list mein nahi hai.')
  return tg.send(chat, `Kya <code>+${phone}</code> ko unpair karna hai?`, { reply_markup: kb([btn('✅ Haan, unpair', `un!:${phone}`), btn('✖️ Nahi', 'cancel')]) })
}

async function doUnpair(chat, id, phone) {
  if (!canManage(id, phone)) return tg.send(chat, '⚠️ Ye number aap ki pair list mein nahi hai.')
  const had = await subbot.unpair(phone)
  const rec = db.pairs[phone]
  forgetPair(phone)
  return tg.send(chat, had || rec ? `✅ <code>+${phone}</code> unpair ho gaya aur session delete kar diya.` : '⚠️ Is number ka koi session nahi mila.')
}

function unpairMenu(chat, id) {
  prunePairs()
  const mine = pairsOf(id)
  if (!mine.length) return isAdmin(id) ? ask(chat, id, 'unpair') : tg.send(chat, 'Aap ka koi number paired nahi hai.')
  const rows = mine.slice(0, 20).map((p) => [btn(`❌ +${p}`, `un:${p}`)])
  if (isAdmin(id)) rows.push([btn('✍️ Number likhein', 'ask:unpair')])
  return tg.send(chat, 'Kis number ko unpair karna hai?', { reply_markup: kb(...rows) })
}

function pairList(chat, id, page = 0) {
  prunePairs()
  const admin = isAdmin(id)
  const phones = admin ? [...new Set([...subbot.listSessions().map((s) => s.phone).filter(Boolean), ...Object.keys(db.pairs)])] : pairsOf(id)
  if (!phones.length) return tg.send(chat, '📋 Pair list khali hai.', { reply_markup: kb([btn('📲 Pair Now', 'ask:pair')]) })
  const pages = Math.ceil(phones.length / PER_PAGE)
  page = Math.min(Math.max(0, page), pages - 1)
  const slice = phones.slice(page * PER_PAGE, (page + 1) * PER_PAGE)
  const online = phones.filter((p) => statusOf(p)?.status === 'connected').length
  const text = [`📋 <b>PAIR LIST</b> — Total ${phones.length} | 🟢 ${online}`, ''].concat(slice.map((p, i) => {
    const s = statusOf(p)
    const rec = db.pairs[p]
    return `${page * PER_PAGE + i + 1}. <code>+${p}</code> ${icon(s)}${s ? ` · ${esc(s.serverName || 'S' + s.serverId)}` : ''}${admin ? `\n    👤 ${rec ? label(rec.tgId) : 'website / WhatsApp'}` : ''}`
  })).join('\n')
  const rows = slice.map((p) => [btn(`📊 …${p.slice(-4)}`, `st:${p}`), btn('♻️', `rs:${p}`), btn('❌', `un:${p}`)])
  const nav = []
  if (page > 0) nav.push(btn('⬅️', `pl:${page - 1}`))
  if (page < pages - 1) nav.push(btn('➡️', `pl:${page + 1}`))
  return tg.send(chat, text, { reply_markup: kb(...rows, nav) })
}

async function restartOne(chat, id, phone) {
  if (!canManage(id, phone)) return tg.send(chat, '⚠️ Ye number aap ka nahi hai.')
  const key = 'rs' + phone
  if (Date.now() - (cool.get(key) || 0) < 45000) return tg.send(chat, '⏳ 45 second baad dobara try karein.')
  cool.set(key, Date.now())
  const ok = await subbot.restartSession(phone, { notify: `✅ *Bot restart/update ho gaya!*\n${updater.header()}` })
  return tg.send(chat, ok ? `♻️ <code>+${phone}</code> latest version ke sath restart ho raha hai.` : '⚠️ Ye bot abhi connected nahi hai.')
}

function restartMine(chat, id) {
  const mine = pairsOf(id)
  if (!mine.length) return tg.send(chat, 'Aap ka koi number paired nahi hai.')
  return tg.send(chat, 'Kis bot ko restart karna hai?', { reply_markup: kb(...mine.slice(0, 20).map((p) => [btn(`♻️ +${p}`, `rs:${p}`)])) })
}

async function doUpdate(chat, id) {
  if (isAdmin(id)) {
    await tg.send(chat, '🔄 Update check ho raha hai...')
    const report = await updater.serverUpdate()
    return tg.send(chat, `<b>SERVER UPDATE</b>\n${esc(report)}`, { reply_markup: kb([btn('♻️ Meray bots restart', 'myrestart')], isOwner(id) ? [btn('♻️ Restart Server', 'confirm:reboot')] : []) })
  }
  const mine = pairsOf(id)
  if (!mine.length) return tg.send(chat, `${esc(updater.header())}\nUpdate karne ke liye pehle number pair karein.`, { reply_markup: kb([btn('📲 Pair Now', 'ask:pair')]) })
  for (const p of mine) await restartOne(chat, id, p)
}

// ---------- New Feature Screens: System Monitor, Verify Manager, ForceJoin, Branding ----------
function sysInfoText() {
  const servers = subbot.getServerList()
  const used = servers.reduce((a, s) => a + s.used, 0)
  const cap = subbot.getTotalCapacity()
  const up = Math.floor(process.uptime())
  const memRss = Math.round(process.memoryUsage().rss / 1048576)
  const memHeap = Math.round(process.memoryUsage().heapUsed / 1048576)
  const totalRam = Math.round(os.totalmem() / 1048576)
  const load = os.loadavg().map((n) => n.toFixed(2)).join(', ')
  const vs = pairverify.listStats()
  const fj = forcejoin.getData()
  return [
    '📊 <b>ABDUL MD SYSTEM MONITOR</b>',
    '',
    `🤖 Main Bot: <b>${esc(global.__mainPairState?.status || 'starting')}</b>`,
    `🖥 Servers: <b>${servers.length}</b> (${servers.filter((s) => s.enabled && s.max > 0 && !s.full).length} open)`,
    `📈 Connected Slots: <b>${used} / ${cap}</b>`,
    `✅ Verified: <b>${vs.verifiedCount}</b> | ⏳ Pending: <b>${vs.pendingCount}</b>`,
    `📢 ForceJoin: <b>${fj.enabled ? 'ON' : 'OFF'}</b> (${fj.channels.length} ch, ${fj.groups.length} gc)`,
    `💾 RAM: <b>${memRss} MB</b> (Heap ${memHeap} MB / Host ${totalRam} MB)`,
    `⚙️ CPU Load: <b>${load}</b> | Node: <b>${process.version}</b>`,
    `⏱ Uptime: <b>${Math.floor(up / 3600)}h ${Math.floor((up % 3600) / 60)}m ${up % 60}s</b>`,
    esc(updater.header())
  ].join('\n')
}

function verifyMenu() {
  const s = pairverify.listStats()
  const lines = [
    '✅ <b>PAIR VERIFICATION MANAGER</b>',
    `Gate: <b>${s.enabled ? '🟢 ON' : '🔴 OFF'}</b> | Owner: <code>+${s.ownerNumber}</code>`,
    `Verified: <b>${s.verifiedCount}</b> | Pending: <b>${s.pendingCount}</b>`,
    ''
  ]
  if (s.pending.length) {
    lines.push('<b>⏳ Pending Numbers:</b>')
    for (const p of s.pending.slice(0, 8)) lines.push(`• <code>+${p.phone}</code> (S${p.serverId})`)
  }
  const rows = [
    [btn(s.enabled ? '🔴 Turn Verify OFF' : '🟢 Turn Verify ON', 'vtog')],
    [btn('✅ Verify Number', 'ask:verifynum'), btn('🚫 Unverify Number', 'ask:unverifynum')]
  ]
  for (const p of s.pending.slice(0, 4)) {
    rows.push([btn(`✅ Approve +${p.phone}`, `vok:${p.phone}`)])
  }
  rows.push([btn('👑 Admin Panel', 'm:admin'), btn('🏠 Main Menu', 'm:home')])
  return { text: lines.join('\n'), reply_markup: kb(...rows) }
}

function forceJoinMenu() {
  const fj = forcejoin.getData()
  const lines = [
    '📢 <b>FORCE-JOIN MANAGER</b>',
    `Status: <b>${fj.enabled ? '🟢 ENABLED' : '🔴 DISABLED'}</b>`,
    '',
    `<b>Channels (${fj.channels.length}/50):</b>`,
    ...(fj.channels.length ? fj.channels.slice(0, 12).map((c, i) => `${i + 1}. <code>${esc(c.url)}</code>`) : ['(koi channel nahi)']),
    '',
    `<b>Groups (${fj.groups.length}/50):</b>`,
    ...(fj.groups.length ? fj.groups.slice(0, 12).map((g, i) => `${i + 1}. <code>${esc(g.url)}</code>`) : ['(koi group nahi)'])
  ]
  const rows = [
    [btn(fj.enabled ? '🔴 Disable ForceJoin' : '🟢 Enable ForceJoin', 'fjtog')],
    [btn('➕ Add Channel', 'ask:fjaddch'), btn('➕ Add Group', 'ask:fjaddgc')]
  ]
  if (fj.channels.length) rows.push([btn('🗑 Del Last Channel', `fjdelch:${fj.channels.length}`)])
  if (fj.groups.length) rows.push([btn('🗑 Del Last Group', `fjdelgc:${fj.groups.length}`)])
  rows.push([btn('⚙️ Owner Controls', 'm:owner'), btn('🏠 Main Menu', 'm:home')])
  return { text: lines.join('\n').slice(0, 4000), reply_markup: kb(...rows) }
}

function brandingMenu() {
  const d = botcustom.st.data || {}
  const text = [
    '🎨 <b>ABDUL MD BRANDING</b>',
    `🤖 Bot Name: <b>${esc(d.botname || config.botName)}</b>`,
    `👑 Owner Name: <b>${esc(d.ownername || config.ownerName)}</b>`,
    `💬 Bio: <b>${esc(d.bio || '(default)')}</b>`,
    `🔖 Footer: <b>${esc(d.footer || global.footer || '(default)')}</b>`,
    `📢 Promo: <b>${esc(d.menuPromo || '(default)')}</b>`
  ].join('\n')
  return {
    text,
    reply_markup: kb(
      [btn('🤖 Bot Name', 'br:botname'), btn('👑 Owner Name', 'br:ownername')],
      [btn('💬 Bio', 'br:bio'), btn('🔖 Footer', 'br:footer')],
      [btn('📢 Promo Line', 'br:menuPromo')],
      [btn('⚙️ Owner Controls', 'm:owner'), btn('🏠 Main Menu', 'm:home')]
    )
  }
}

// ---------- v7.0 New Telegram Features: Channel React, Poll Vote, Promo Codes, Lookup, Analytics, SendWA, WA Broadcast ----------
function pickLiveWaSocket() {
  if (global.sock?.user) return global.sock
  for (const srv of subbot.servers.values()) {
    for (const e of srv.sessions.values()) {
      if (e && !e.stopped && e.status === 'connected' && e.sock?.user) return e.sock
    }
  }
  return null
}

async function runTgChannelReact(chat, id, input) {
  if (!isAdmin(id) && Date.now() - (cool.get('tgrch' + id) || 0) < 30000) {
    return tg.send(chat, '⏳ 30 second baad dobara Channel React try karein.')
  }
  if (!chreact.parsePostUrl(input)) {
    return tg.send(chat, '❌ Sahi WhatsApp Channel <b>post</b> link dein (akhir mein /123 post ID zaroori hai).\nMisaal: <code>/rch https://whatsapp.com/channel/0029Vb.../158 🔥❤️😍</code>')
  }
  cool.set('tgrch' + id, Date.now())
  await tg.send(chat, '⏳ <b>All 8 Channel React Engines chal rahe hain...</b>\n<i>(Native Swarm + ReactionWA + Furina/Anzz + Whyux + FAA + Cloud + Kureza + Xrina)</i>')
  try {
    const res = await chreact.runChannelReact(pickLiveWaSocket(), input)
    if (!res.ok) {
      const errs = [
        res.native?.error ? `Native: ${res.native.error}` : '',
        res.external?.errors?.length ? `APIs: ${res.external.errors.slice(0, 3).join(' | ')}` : ''
      ].filter(Boolean)
      return tg.send(chat, `❌ <b>Channel React Fail</b>\n${esc(errs.join('\n') || res.error || 'Unknown error')}`, {
        reply_markup: kb([btn('📡 Check Engines', 'rchstatus')])
      })
    }
    const n = res.native || {}
    const ex = res.external || {}
    const b = res.boost || {}
    const emojis = [...new Set([...(n.emojisUsed || []), ...res.emojiPool.slice(0, 8)])].slice(0, 12).join(' ')
    return tg.send(chat, [
      '✅ <b>CHANNEL REACT COMPLETE!</b>',
      n.channelName ? `📢 Channel: <b>${esc(n.channelName)}</b>` : '',
      `🔗 Post: <code>${esc(res.parsed.url)}</code>`,
      `🎭 Emojis: ${emojis}`,
      `🤖 WA Swarm: <b>${n.reacted || 0}/${n.totalSessions || 0}</b> accounts`,
      `🌐 APIs Hit: <b>${ex.ok ? `${ex.providers.length}/${ex.totalTried || 7}` : '0/7'}</b>${ex.ok ? ' — ' + esc(ex.providers.join(', ')) : ''}`,
      b.ok ? `🚀 Boost: <b>${b.quantity}</b> queued (${esc(b.orders.join(', '))})` : ''
    ].filter(Boolean).join('\n'), { reply_markup: kb([btn('🔥 React Again', 'ask:rch'), btn('📡 Engines', 'rchstatus')]) })
  } catch (e) {
    return tg.send(chat, `❌ Channel React error: ${esc(e.message)}`)
  }
}

async function runTgVoteCh(chat, id, input) {
  if (!isAdmin(id)) return tg.send(chat, '🔒 Sirf admin poll vote chala sakta hai.')
  const raw = String(input || '').trim()
  if (!raw) return ask(chat, id, 'votech')
  await tg.send(chat, '⏳ <b>Channel Poll Vote bheja ja raha hai...</b>')
  try {
    const votepoll = require('../../plugins/channel/votepoll.js')
    let out = ''
    await votepoll.run({
      sock: pickLiveWaSocket(),
      msg: {},
      prefix: '/',
      command: 'votech',
      text: raw,
      args: raw.split(/\s+/),
      react: async () => {},
      reply: async (t) => { out = String(t || '') }
    })
    return tg.send(chat, `<pre>${esc(out.slice(0, 3800) || 'Done')}</pre>`)
  } catch (e) {
    return tg.send(chat, `❌ Vote error: ${esc(e.message)}`)
  }
}

async function showRchStatus(chat) {
  const st = await chreact.checkReactEngines(pickLiveWaSocket())
  return tg.send(chat, [
    '📡 <b>ABDUL MD — CHANNEL REACT ENGINES</b>',
    '',
    `🤖 Native WA Swarm: <b>${st.sessions}</b> connected`,
    `🚀 2K+ SMM Boost: <b>${esc(st.boost)}</b>`,
    `1. ReactionWA: <b>${esc(st.reactionwa)}</b>`,
    `2. Furina/Anzz: <b>${esc(st.furinaAnzz)}</b>`,
    `3. Whyux-Xec: <b>${esc(st.whyux)}</b>`,
    `4. FAA API: <b>${esc(st.faa)}</b>`,
    `5. Cloud API: <b>${esc(st.cloud)}</b>`,
    `6. Kureza: <b>${esc(st.kureza)}</b>`,
    `7. Xrina: <b>${esc(st.xrina)}</b>`
  ].join('\n'), { reply_markup: kb([btn('🔥 Send Channel React', 'ask:rch')]) })
}

function promoCodeMenu() {
  const list = promocode.list()
  const lines = [
    `🎟️ <b>VIP PROMO / GIFT CODES (${list.length})</b>`,
    'WA par <code>.claimcode CODE</code> aur TG par <code>/redeem CODE</code> dono chalta hai.',
    ''
  ]
  if (!list.length) {
    lines.push('<i>Abhi koi promo code nahi bana.</i>')
  } else {
    for (const c of list.slice(0, 15)) {
      lines.push(`• <code>${esc(c.code)}</code> — <b>${c.days}d</b> (${(c.usedBy || []).length}/${c.maxUses} used)`)
    }
  }
  const rows = [
    [btn('➕ Create New Code', 'ask:newcode')],
    [btn('⚡ Quick 7d (1 use)', 'pcq:7:1'), btn('⚡ Quick 30d (5 uses)', 'pcq:30:5')]
  ]
  for (const c of list.slice(0, 6)) {
    rows.push([btn(`🗑 Delete ${c.code}`, `pcdel:${c.code}`)])
  }
  rows.push([btn('⚙️ Owner Controls', 'm:owner'), btn('🏠 Main Menu', 'm:home')])
  return { text: lines.join('\n').slice(0, 4000), reply_markup: kb(...rows) }
}

function handleRedeemCode(chat, id, raw) {
  const parts = String(raw || '').trim().split(/\s+/)
  const code = parts[0] || ''
  let phone = parts[1] || ''
  if (!phone) {
    const mine = pairsOf(id)
    if (mine.length) phone = mine[0]
  }
  if (!code || !phone) {
    return tg.send(chat, '🎟️ Format: <code>/redeem CODE 923XXXXXXXXX</code>\nMisaal: <code>/redeem ABDUL-7F2A1B 923001234567</code>')
  }
  const res = promocode.redeem(code, phone)
  if (!res.ok) return tg.send(chat, `❌ ${esc(res.error)}`)
  return tg.send(chat, [
    '🎉 <b>VIP PROMO CODE REDEEMED!</b>',
    `🎟️ Code: <code>${esc(res.code)}</code>`,
    `📱 WhatsApp: <code>+${res.phone}</code>`,
    `💎 Reward: <b>+${res.days} din Premium</b>`,
    `📅 Expires: <b>${new Date(res.until).toISOString().slice(0, 10)}</b>`
  ].join('\n'))
}

function handleCreateCode(chat, raw) {
  const parts = String(raw || '').trim().split(/\s+/)
  try {
    const entry = promocode.create({
      days: Number(parts[0]),
      maxUses: parts[1] ? Number(parts[1]) : 1,
      code: parts[2] || '',
      createdBy: 'tg_owner'
    })
    const m = promoCodeMenu()
    return tg.send(chat, `✅ <b>Code Created:</b> <code>${esc(entry.code)}</code> (${entry.days}d, ${entry.maxUses} uses)\n\n${m.text}`, {
      reply_markup: m.reply_markup
    })
  } catch (e) {
    return tg.send(chat, `❌ ${esc(e.message)}`)
  }
}

function analyticsText() {
  premx.sweep()
  const topCmds = cmdstats.topCmds(10)
  const topRefs = referral.leaderboard(5)
  const activePrem = Object.entries(premx.st.data.exp || {}).filter(([, t]) => t > Date.now()).length
  const totalCmds = cmdstats.total()
  const lines = [
    '📈 <b>ABDUL MD — LIVE ANALYTICS</b>',
    '',
    `⚡ Total WA Commands Served: <b>${totalCmds.toLocaleString()}</b>`,
    `💎 Active Premium Plans: <b>${activePrem}</b>`,
    `🎟️ Active VIP Promo Codes: <b>${promocode.list().length}</b>`,
    `🛠 Global Maintenance: <b>${maint.isEnabled() ? '🔴 ON' : '🟢 OFF'}</b>`,
    '',
    '<b>🏆 Top 10 WhatsApp Commands:</b>',
    ...(topCmds.length ? topCmds.map(([c, n], i) => `${i + 1}. <code>.${esc(c)}</code> — <b>${n}</b>`) : ['<i>(abhi data jama ho raha hai)</i>']),
    '',
    '<b>🤝 Top 5 Referrers:</b>',
    ...(topRefs.length ? topRefs.map((u, i) => `${i + 1}. <code>+${esc(config.maskPhone(u.id))}</code> — <b>${u.valid}</b> valid`) : ['<i>(koi referral nahi)</i>'])
  ]
  return lines.join('\n')
}

function lookupCard(chat, viewerId, rawPhone) {
  const digits = config.toDigits(rawPhone)
  if (!digits || digits.length < 10) return tg.send(chat, '❌ Sahi WhatsApp number dein (e.g., <code>923001234567</code>).')
  const jid = config.toJid(digits)
  const sess = statusOf(digits)
  const verified = pairverify.isVerified(digits, '')
  const premLeft = premx.left(digits)
  const refInfo = referral.getInfo(jid)
  const st = cmdstats.userStat(jid)
  const pairRec = db.pairs[digits]

  const text = [
    `🔍 <b>USER DOSSIER — +${digits}</b>`,
    '',
    `🤖 Session: <b>${icon(sess)}</b>${sess ? ` (${esc(sess.serverName || 'S' + sess.serverId)})` : ''}`,
    `🔐 Verified: <b>${verified ? '✅ Yes' : '⏳ Pending'}</b>`,
    `💎 Premium: <b>${premLeft ? premx.fmt(premLeft) : 'Free'}</b>`,
    `🎁 Ref Code: <code>${esc(refInfo.code || '-')}</code> (${refInfo.valid || 0} valid / ${refInfo.pending || 0} pending)`,
    `⚡ Commands Used: <b>${st.n || 0}</b>`,
    `👤 Paired By: ${pairRec ? label(pairRec.tgId) : 'Website / WhatsApp'}`
  ].join('\n')

  const rows = [
    [btn(verified ? '🚫 Unverify' : '✅ Verify Now', verified ? `lunv:${digits}` : `vok:${digits}`), btn('💎 +30d Prem', `prem!:${digits}:30`)],
    [btn('♻️ Restart Bot', `rs:${digits}`), btn('❌ Kick / Unpair', `un!:${digits}`)]
  ]
  return tg.send(chat, text, { reply_markup: kb(...rows) })
}

async function sendRemoteWa(chat, rawText) {
  const m = String(rawText || '').trim().match(/^(\+?\d[\d\s-]{8,17})\s+([\s\S]+)$/)
  if (!m) return tg.send(chat, '✉️ Format: <code>/sendwa 923XXXXXXXXX Message text</code>')
  const digits = config.toDigits(m[1])
  const body = m[2].trim()
  const sock = pickLiveWaSocket()
  if (!sock) return tg.send(chat, '❌ Koi bhi WhatsApp bot connected nahi hai.')
  try {
    await sock.sendMessage(config.toJid(digits), { text: body })
    return tg.send(chat, `✅ WhatsApp message sent to <code>+${digits}</code>!`)
  } catch (e) {
    return tg.send(chat, `❌ Send fail: ${esc(e.message)}`)
  }
}

async function broadcastWhatsAppSubBots(chat, text) {
  const body = String(text || '').trim()
  if (!body) return tg.send(chat, '❌ Broadcast message khali hai.')
  let sent = 0
  let total = 0
  for (const srv of subbot.servers.values()) {
    for (const entry of srv.sessions.values()) {
      if (!entry || entry.stopped || entry.status !== 'connected' || !entry.sock?.user) continue
      total++
      const phone = config.toDigits(entry.sock.user.id || entry.phone)
      if (!phone) continue
      try {
        const fn = entry.sock.__rawSend || entry.sock.sendMessage.bind(entry.sock)
        await fn(config.toJid(phone), {
          text: `📢 *${String(config.botName || 'Abdul MD').toUpperCase()} — ANNOUNCEMENT*\n\n${body}`
        })
        sent++
      } catch {}
      await new Promise((r) => setTimeout(r, 350))
    }
  }
  return tg.send(chat, `📢 <b>WhatsApp Sub-Bot Broadcast Complete:</b> ${sent}/${total} connected bots ko message gaya.`)
}

// ---------- Info screens ----------
function statusText(id) {
  const servers = subbot.getServerList()
  const used = servers.reduce((a, s) => a + s.used, 0)
  const cap = subbot.getTotalCapacity()
  const up = Math.floor(process.uptime())
  const lines = [
    '📊 <b>ABDUL MD STATUS</b>',
    `🤖 Main bot: <b>${esc(global.__mainPairState?.status || 'starting')}</b>`,
    `⏱ Uptime: ${Math.floor(up / 3600)}h ${Math.floor((up % 3600) / 60)}m`,
    `🖥 Servers: <b>${servers.length}</b> | Slots: <b>${used}/${cap}</b>`,
    `📲 Aap ke numbers: <b>${pairsOf(id).length}</b>`,
    esc(updater.header())
  ]
  if (isAdmin(id)) lines.push(`💾 RAM: ${Math.round(process.memoryUsage().rss / 1048576)} MB`)
  return lines.join('\n')
}

function helpText(id) {
  const lines = [
    'ℹ️ <b>ABDUL MD TELEGRAM PANEL — MADAD</b>',
    `${B.pair} — 8-digit code se WhatsApp pair karein (server picker ke sath)`,
    `${B.pairqr} — Direct QR image scan se pair karein`,
    `${B.unpair} — apna number disconnect & delete karein`,
    `${B.list} — paired numbers aur status`,
    `${B.servers} — live servers aur slots (0–50)`,
    `${B.status} — bot aur server status`,
    `${B.update} / ${B.restart} — apna bot refresh karein`,
    `${B.apis} — APIs | ${B.support} — admin ko message`
  ]
  if (isAdmin(id)) {
    lines.push('', '<b>Admin Commands:</b>', '/admin, /sysinfo, /verify, /unverify, /kick, /broadcast, /premium, /ban')
  }
  if (isOwner(id)) {
    lines.push(
      '',
      '<b>Owner Server Commands (Min 0 – Max 50 Slots):</b>',
      '<code>/addserver Name|Slots|Region</code>',
      '<code>/editserver ID|name|NewName</code>',
      '<code>/editserver ID|slots|30</code> (0–50)',
      '<code>/editserver ID|region|Singapore</code>',
      '<code>/editserver ID|status|on</code> (ya <code>off</code>)',
      '<code>/delserver ID</code>',
      '/forcejoin, /branding, /backup, /upload, /rollback'
    )
  }
  return lines.join('\n')
}

function helpKb() {
  const rows = [
    [btn('📲 Pair Code', 'ask:pair'), btn('📱 Pair QR', 'pairqr')],
    [btn('🖥 Servers', 'servers'), btn('🆔 Meri ID', 'myid')],
    [btn('🏓 Ping', 'ping'), btn('🆘 Support', 'ask:support')]
  ]
  const siteUrl = getPairSiteUrl()
  if (siteUrl) rows.push([urlBtn('🌐 3D Pair Site', siteUrl)])
  rows.push([btn('🏠 Main Menu', 'm:home')])
  return kb(...rows)
}

// ---------- Button pickers ----------
function pick(chat, id, what) {
  const step = what === 'premium' || what === 'ban' || what === 'unban' ? (isAdmin(id) ? what : '') : isOwner(id) ? what : ''
  if (!step) return tg.send(chat, '🔒 Aap ko iski ijazat nahi.')
  const manual = (s) => [btn('✍️ Khud likhein', `ask:${s}`)]
  const users = (filter, mark) => Object.keys(db.users).filter(filter).sort((a, b) => (db.users[b].lastSeen || 0) - (db.users[a].lastSeen || 0)).slice(0, 20).map((u) => [btn(`${mark} ${(db.users[u].name || u).slice(0, 30)}`, `usr:${u}`)])
  const show = (title, rows, extra = []) => tg.send(chat, rows.length ? title : `${title}\n(List khali hai)`, { reply_markup: kb(...rows, extra, [btn('✖️ Cancel', 'cancel')]) })
  switch (step) {
    case 'ban': return show('🚫 Kis user ko ban karna hai?', users((u) => !isAdmin(u) && !db.users[u].banned, '🚫'), manual('ban'))
    case 'unban': return show('✅ Kis user ko unban karna hai?', users((u) => db.users[u].banned, '✅'), manual('unban'))
    case 'addadmin': return show('➕ Kis ko admin banana hai?', users((u) => !isAdmin(u), '➕'), manual('addadmin'))
    case 'deladmin': return show('➖ Kis admin ko hatana hai?', db.admins.slice(0, 20).map((u) => [btn(`➖ ${(db.users[u]?.name || u).slice(0, 30)}`, `usr:${u}`)]))
    case 'limit': return show(`🔢 Har user kitne numbers pair kare? (abhi: ${db.settings.maxPerUser})`, [[1, 2, 3].map((n) => btn(String(n), `lim:${n}`)), [5, 10, 20].map((n) => btn(String(n), `lim:${n}`))], manual('limit'))
    case 'premium': {
      const phones = [...new Set([...Object.keys(db.pairs), ...subbot.listSessions().map((s) => s.phone)])].filter(Boolean).slice(0, 20)
      return show('💎 Kis number ko premium dena hai?', phones.map((p) => [btn(`💎 +${p}`, `prem:${p}`)]), manual('premium'))
    }
    case 'delapi': {
      const l = apistore.list()
      return show('🗑 Kaunsi API delete karni hai?', [...l.keys.map((k) => k.name), ...l.endpoints.map((e) => e.name)].slice(0, 30).map((n) => [btn(`🗑 ${n}`, `del:${n}`)]))
    }
    default: return undefined
  }
}

// ---------- APIs ----------
function apiList(chat, id) {
  const l = apistore.list()
  const eps = l.endpoints.filter((e) => isAdmin(id) || e.public)
  const lines = ['🧩 <b>APIs</b>']
  if (isAdmin(id)) lines.push('', '🔑 <b>Keys</b>', ...(l.keys.length ? l.keys.map((k) => `• <code>${k.name}</code>${isOwner(id) ? ' ' + esc(k.masked) : ''}`) : ['(koi nahi)']))
  lines.push('', '🌐 <b>Custom APIs</b>', ...(eps.length ? eps.map((e) => `• <code>${e.name}</code>${isAdmin(id) ? ` — ${esc(e.host)} ${e.public ? '🌍' : '🔒'}` : ''}`) : ['(koi nahi)']))
  const rows = []
  for (const e of eps.slice(0, 12)) {
    const row = [btn(`▶️ ${e.name}`, `run:${e.name}`)]
    if (isOwner(id)) row.push(btn(e.public ? '🌍 Public' : '🔒 Private', `pub:${e.name}`))
    rows.push(row)
  }
  if (isOwner(id)) rows.push([btn('➕ Add API', 'addapi'), btn('🗑 Delete', 'pick:delapi')])
  return tg.send(chat, lines.join('\n'), { reply_markup: kb(...rows) })
}

function addApiMenu(chat, id) {
  if (!isOwner(id)) return tg.send(chat, '🔒 Sirf owner API add kar sakta hai.')
  const quick = ['GEMINI_API_KEY', 'GROQ_API_KEY', 'NEOXR_API_KEY', 'LOLHUMAN_API_KEY', 'REMOVEBG_KEY', 'VXAPI_KEY']
  const rows = []
  for (let i = 0; i < quick.length; i += 2) rows.push(quick.slice(i, i + 2).map((n) => btn(n, `key:${n}`)))
  rows.push([btn('🌐 Nayi API → WhatsApp command', 'ask:epname')], [btn('🔑 Sirf Key save karein', 'ask:keyname')])
  return tg.send(chat, '➕ <b>Add API</b>\nKaunsi API add karni hai?', { reply_markup: kb(...rows) })
}

const HINTS = {
  GEMINI_API_KEY: '.aiagent, AI tasveer', GROQ_API_KEY: '.transkrip, .aiagent', AQUA_API_KEY: '.ai-models, .kimi-vision',
  LOADER_API_KEY: '.ytmp3, .ytmp4', NEOXR_API_KEY: '.attp2, .emojimix', LOLHUMAN_API_KEY: '.superhero, .stikerwa', VERCEL_TOKEN: '.deploy'
}
const slugOf = (key) => apistore.normEndpointName(key.toLowerCase().replace(/(_api)?_(key|apikey|token|url|api|service)$/, '').slice(0, 24))
function endpointAdded(chat, r) {
  if (!r.ok) return tg.send(chat, '❌ ' + esc(r.error), { reply_markup: kb([btn('🔁 Dobara', 'ask:epname')]) })
  return tg.send(chat, `✅ WhatsApp command ban gayi: <code>.${r.name} text</code>\nRestart ki zaroorat nahi. Isay kaun chala sakta hai?`, {
    reply_markup: kb([btn('🌍 Sab paired users', `setpub:${r.name}:1`), btn('🔒 Sirf owner', `setpub:${r.name}:0`)], [btn(`▶️ Test ${r.name}`, `run:${r.name}`)])
  })
}
const savedKeyMsg = (r) => {
  if (!r.ok) return '❌ ' + esc(r.error)
  if (apistore.KNOWN.includes(r.name)) return `✅ <code>${r.name}</code> save ho gayi.${HINTS[r.name] ? `\nWhatsApp commands: ${HINTS[r.name]}` : ''}\nPoora asar ke liye Restart dabayein.`
  return `✅ <code>${r.name}</code> save ho gayi.\n⚠️ Bot ki koi purani command ye key istemal nahi karti. WhatsApp command banane ke liye neeche button dabayein aur API ka URL dein.`
}
const savedKeyKb = (r) => {
  if (!r.ok) return {}
  if (apistore.KNOWN.includes(r.name)) return { reply_markup: kb([btn('♻️ Restart Server', 'confirm:reboot')]) }
  return { reply_markup: kb([btn('🔗 WhatsApp command banayein', `mkcmd:${r.name}`)]) }
}

async function runApi(chat, id, name, query) {
  const key = 'api' + id
  if (!isAdmin(id) && Date.now() - (cool.get(key) || 0) < 10000) return tg.send(chat, '⏳ 10 second intezar karein.')
  cool.set(key, Date.now())
  try {
    const r = await apistore.call(name, query, { allowPrivate: isAdmin(id) })
    if (r.kind === 'text') return await tg.send(chat, `<pre>${esc(r.text.slice(0, 3000))}</pre>`)
    const [method, field] = r.kind === 'image' ? ['sendPhoto', 'photo'] : r.kind === 'video' ? ['sendVideo', 'video'] : r.kind === 'audio' ? ['sendAudio', 'audio'] : ['sendDocument', 'document']
    return await tg.call(method, { chat_id: chat }, { timeout: 120000, file: { field, buffer: r.buffer, type: r.type, name: `${name}.${(r.type.split('/')[1] || 'bin').replace(/\W.*/, '')}` } })
  } catch (e) {
    return tg.send(chat, '❌ ' + esc(e.message))
  }
}

// ---------- Users & Admin Actions ----------
function userList(chat, page = 0) {
  const ids = Object.keys(db.users).sort((a, b) => (db.users[b].lastSeen || 0) - (db.users[a].lastSeen || 0))
  const pages = Math.max(1, Math.ceil(ids.length / PER_PAGE))
  page = Math.min(Math.max(0, page), pages - 1)
  const slice = ids.slice(page * PER_PAGE, (page + 1) * PER_PAGE)
  const text = [`👥 <b>USERS</b> (${ids.length}) — page ${page + 1}/${pages}`, ''].concat(slice.map((i) => `${isOwner(i) ? '👑' : isAdmin(i) ? '🛡' : db.users[i].banned ? '🚫' : '👤'} ${label(i)} · 📲 ${pairsOf(i).length}`)).join('\n')
  const rows = slice.map((i) => [btn(`⚙️ ${(db.users[i].name || i).slice(0, 25)}`, `usr:${i}`)])
  const nav = []
  if (page > 0) nav.push(btn('⬅️', `users:${page - 1}`))
  if (page < pages - 1) nav.push(btn('➡️', `users:${page + 1}`))
  return tg.send(chat, text, { reply_markup: kb(...rows, nav) })
}

function userCard(chat, viewer, uid) {
  const u = db.users[uid]
  if (!u) return tg.send(chat, 'User nahi mila.')
  const nums = pairsOf(uid)
  const rows = []
  if (!isAdmin(uid)) rows.push([u.banned ? btn('✅ Unban', `unban:${uid}`) : btn('🚫 Ban', `ban:${uid}`)])
  if (isOwner(viewer) && !isOwner(uid)) rows.push([db.admins.includes(uid) ? btn('➖ Admin hatayein', `deladm:${uid}`) : btn('➕ Admin banayein', `addadm:${uid}`)])
  return tg.send(chat, `${label(uid)}\nJoined: ${new Date(u.joinedAt).toISOString().slice(0, 10)}\nNumbers: ${nums.map((p) => `<code>+${p}</code>`).join(', ') || '-'}`, { reply_markup: kb(...rows) })
}

function adminList(chat, viewer) {
  const lines = ['🛡 <b>ADMIN LIST</b>', '', ...ownerIds().map((i) => `👑 ${label(i)}`), ...db.admins.map((i) => `🛡 ${label(i)}`)]
  return tg.send(chat, lines.join('\n'), isOwner(viewer) ? { reply_markup: kb([btn('➕ Add', 'pick:addadmin'), btn('➖ Remove', 'pick:deladmin')]) } : {})
}

async function setBan(chat, actor, target, val) {
  if (!isAdmin(actor)) return
  target = String(target).trim()
  if (!/^\d+$/.test(target)) return tg.send(chat, '❌ Sahi Telegram ID dein.')
  if (isAdmin(target)) return tg.send(chat, '⚠️ Admin/owner ban nahi ho sakta.')
  const u = db.users[target] || (db.users[target] = { joinedAt: Date.now(), name: '' })
  u.banned = val
  save()
  let removed = 0
  if (val) for (const p of pairsOf(target)) { await subbot.unpair(p); forgetPair(p); removed++ }
  return tg.send(chat, val ? `🚫 <code>${target}</code> ban ho gaya (${removed} number unpair).` : `✅ <code>${target}</code> unban ho gaya.`)
}

function setAdmin(chat, actor, target, val) {
  if (!isOwner(actor)) return tg.send(chat, '🔒 Sirf owner.')
  target = String(target).trim()
  if (!/^\d+$/.test(target)) return tg.send(chat, '❌ Sahi Telegram ID dein.')
  db.admins = db.admins.filter((a) => a !== target)
  if (val && !isOwner(target)) { db.admins.push(target); if (db.users[target]) db.users[target].banned = false }
  save()
  tg.send(target, val ? '🛡 Aap ko admin bana diya gaya hai. Neeche 👑 Admin Panel button hai.' : 'Aap ka admin access hata diya gaya hai.', { reply_markup: mainKeyboard(target) }).catch(() => {})
  return tg.send(chat, val ? `✅ <code>${target}</code> admin ban gaya.` : `✅ <code>${target}</code> admin list se hata diya.`)
}

function givePremium(chat, input) {
  const [num, days] = String(input).trim().split(/\s+/)
  const v = config.validatePhone(num)
  const d = parseInt(days, 10)
  if (!v.ok || !(d > 0 && d <= 3650)) return tg.send(chat, '❌ Format: <code>923001234567 30</code>')
  const until = require('../premx.js').give(v.digits, d)
  return tg.send(chat, `💎 +${v.digits} ko premium mil gaya, ${new Date(until).toISOString().slice(0, 10)} tak.`)
}

async function broadcast(chat, text) {
  const ids = Object.keys(db.users).filter((i) => !db.users[i].banned)
  let ok = 0
  for (const i of ids) {
    try { await tg.send(i, `📣 <b>Announcement</b>\n\n${esc(text)}`); ok++ } catch (e) {
      if (e.retryAfter) await new Promise((r) => setTimeout(r, e.retryAfter * 1000))
    }
    await new Promise((r) => setTimeout(r, 50))
  }
  return tg.send(chat, `📣 Broadcast: ${ok}/${ids.length} users ko gaya.`)
}

async function support(chat, id, text) {
  if (Date.now() - (cool.get('sup' + id) || 0) < 30000) return tg.send(chat, '⏳ Thora intezar karein.')
  cool.set('sup' + id, Date.now())
  const tid = 'TK' + String(Date.now()).slice(-6)
  const ticket = {
    id: tid,
    userId: String(id),
    userName: db.users[String(id)]?.name || 'User',
    text: String(text || '').slice(0, 1500),
    status: 'open',
    createdAt: Date.now()
  }
  db.tickets.unshift(ticket)
  if (db.tickets.length > 80) db.tickets.length = 80
  save()
  const to = [...new Set([...ownerIds(), ...db.admins])]
  if (db.settings?.alerts?.supportTicket !== false) {
    for (const a of to) {
      await tg.send(
        a,
        `🎫 <b>Support Ticket #${tid}</b> — ${label(String(id))}\n\n${esc(ticket.text)}`,
        { reply_markup: kb([btn('💬 Reply', `rep:${id}`), btn('✅ Resolve', `tkres:${tid}`)], [btn('🎫 All Tickets', 'tickets:0')]) }
      ).catch(() => {})
    }
  }
  return tg.send(chat, to.length ? `✅ Support ticket <code>#${tid}</code> admins ko bhej diya gaya hai.` : '⚠️ Abhi koi admin set nahi hai.')
}


// ---------- Admin Pro Suite (10 Advanced Telegram Admin Features) ----------
function adminProHub(id) {
  const openTk = db.tickets.filter((t) => t.status === 'open').length
  const sessions = subbot.listSessions()
  const online = sessions.filter((s) => s.status === 'connected').length
  const waMode = global.__abdulWaMode ? global.__abdulWaMode.get().toUpperCase() : 'PUBLIC'
  let banCount = 0
  try { banCount = require('../guard.js').banList().length } catch {}
  let premCount = 0
  try { premCount = Object.keys(require('../premx.js').list ? require('../premx.js').list() : {}).length } catch {}
  const text = [
    '🚀 <b>ABDUL MD — TELEGRAM ADMIN PRO SUITE</b>',
    '━━━━━━━━━━━━━━━━━━━━',
    `🌐 WA Bot Mode: <b>${waMode}</b>   |   ⚡ Online Bots: <b>${online}/${sessions.length}</b>`,
    `🎫 Open Tickets: <b>${openTk}</b>   |   🔨 WA Banned: <b>${banCount}</b>`,
    `📜 Log Buffer: <b>${global.__abdulLogs ? global.__abdulLogs.list().length : 0}</b>   |   🕵️ Audit Events: <b>${db.auditLog.length}</b>`,
    '',
    'Neeche se koi bhi Pro Admin tool select karein:'
  ].join('\n')
  return {
    text,
    reply_markup: kb(
      [btn('📜 Live Logs', 'logs:all'), btn('🚨 Error Logs Only', 'logs:err')],
      [btn('🕵️ Admin Audit Log', 'audit:0'), btn(`🎫 Support Tickets (${openTk})`, 'tickets:0')],
      [btn('🔨 WA Ban Manager', 'wabanm'), btn('💎 Premium Manager', 'premm')],
      [btn('⚡ Fleet Control', 'fleet'), btn(`🌐 WA Mode: ${waMode}`, 'wamodtog')],
      [btn('🔔 Alert Settings', 'alerts'), btn('📤 Export CSV Reports', 'expmenu')],
      [btn('🔎 Smart Search (User/Num)', 'ask:find')],
      [btn('👑 Back to Admin Panel', 'm:admin'), btn('🏠 Main Menu', 'm:home')]
    )
  }
}

function liveLogsCard(onlyErr = false) {
  const list = global.__abdulLogs ? global.__abdulLogs.list(onlyErr) : []
  const tail = list.slice(-22)
  const body = tail.length
    ? tail.map((x) => `<code>[${x.t}] ${x.level === 'ERR' ? '❌' : x.level === 'WARN' ? '⚠️' : '•'} ${esc(x.line.slice(0, 140))}</code>`).join('\n')
    : '<i>Koi log mojood nahi hai.</i>'
  const text = [
    onlyErr ? '🚨 <b>LIVE ERROR LOGS (Recent)</b>' : '📜 <b>LIVE SYSTEM LOGS (Last 22)</b>',
    `Total buffered: <b>${list.length}</b>`,
    '',
    body
  ].join('\n').slice(0, 3950)
  return {
    text,
    reply_markup: kb(
      [btn('🔄 Refresh', onlyErr ? 'logs:err' : 'logs:all'), btn(onlyErr ? '📜 All Logs' : '🚨 Errors Only', onlyErr ? 'logs:all' : 'logs:err')],
      [btn('📤 Export .TXT', 'logsexp'), btn('🧹 Clear Logs', 'logsclr')],
      [btn('🚀 Admin Pro', 'admpro'), btn('👑 Admin Panel', 'm:admin')]
    )
  }
}

async function exportLogsFile(chat) {
  const list = global.__abdulLogs ? global.__abdulLogs.list(false) : []
  const content = list.map((x) => `[${x.t}] [${x.level}] ${x.line}`).join('\n') || 'No logs captured yet.'
  return tg.call(
    'sendDocument',
    { chat_id: chat, caption: `📜 Live Logs Export (${list.length} lines)` },
    { file: { field: 'document', buffer: Buffer.from(content, 'utf8'), type: 'text/plain', name: `abdulmd-logs-${new Date().toISOString().slice(0, 10)}.txt` } }
  )
}

function auditLogCard(page = 0) {
  const per = 12
  const total = db.auditLog.length
  const pages = Math.max(1, Math.ceil(total / per))
  const p = Math.max(0, Math.min(page, pages - 1))
  const slice = db.auditLog.slice(p * per, (p + 1) * per)
  const lines = [
    `🕵️ <b>ADMIN AUDIT LOG (${total}) — Page ${p + 1}/${pages}</b>`,
    ''
  ]
  if (!slice.length) lines.push('<i>Abhi koi admin action record nahi hua.</i>')
  else {
    for (const a of slice) {
      lines.push(`• <b>${esc(a.action)}</b>${a.target ? ` → <code>${esc(a.target)}</code>` : ''}\n   <i>${esc(a.actor)} (${a.actorId}) • ${esc(a.time)}</i>`)
    }
  }
  const nav = []
  if (p > 0) nav.push(btn('◀️ Prev', `audit:${p - 1}`))
  if (p + 1 < pages) nav.push(btn('Next ▶️', `audit:${p + 1}`))
  return {
    text: lines.join('\n').slice(0, 3950),
    reply_markup: kb(nav, [btn('🔄 Refresh', `audit:${p}`), btn('🚀 Admin Pro', 'admpro')])
  }
}

function waBanMenu() {
  const guard = require('../guard.js')
  const list = guard.banList()
  const lines = [
    `🔨 <b>WHATSAPP BAN MANAGER (${list.length} Banned)</b>`,
    ''
  ]
  if (!list.length) lines.push('🟢 Koi bhi WhatsApp number banned nahi hai.')
  else {
    for (const b of list.slice(0, 15)) {
      lines.push(`• <code>+${esc(b.id)}</code> — ${esc(b.reason || '-')}`)
    }
    if (list.length > 15) lines.push(`<i>...aur ${list.length - 15} mazeed</i>`)
  }
  const rows = [
    [btn('🔨 Ban WA Number', 'ask:waban'), btn('✅ Unban WA Number', 'ask:waunban')]
  ]
  for (const b of list.slice(0, 6)) {
    rows.push([btn(`✅ Unban +${b.id}`, `waunb:${b.id}`)])
  }
  rows.push([btn('🔄 Refresh', 'wabanm'), btn('🚀 Admin Pro', 'admpro')])
  return { text: lines.join('\n').slice(0, 3950), reply_markup: kb(...rows) }
}

function handleWaBan(chat, actorId, raw) {
  const [numPart, ...reasonParts] = String(raw || '').trim().split(/\s+/)
  const d = config.toDigits(numPart)
  if (!d || d.length < 7) return tg.send(chat, '❌ Sahi WhatsApp number likhein (e.g. <code>923001234567 spam</code>).')
  if (d === config.OWNER_NUMBER) return tg.send(chat, '🔒 Owner number ban nahi ho sakta.')
  const reason = reasonParts.join(' ').trim() || 'Banned via Telegram Admin'
  require('../guard.js').ban(config.toJid(d), reason)
  logAudit(actorId, 'WA_BAN', `+${d} (${reason})`)
  const m = waBanMenu()
  return tg.send(chat, `🔨 <code>+${d}</code> WhatsApp bot se ban ho gaya!\nReason: ${esc(reason)}\n\n${m.text}`, { reply_markup: m.reply_markup })
}

function handleWaUnban(chat, actorId, raw) {
  const d = config.toDigits(raw)
  if (!d) return tg.send(chat, '❌ Valid number likhein.')
  const ok = require('../guard.js').unban(config.toJid(d))
  if (ok) logAudit(actorId, 'WA_UNBAN', `+${d}`)
  const m = waBanMenu()
  return tg.send(chat, (ok ? `✅ <code>+${d}</code> unban ho gaya!\n\n` : `⚠️ <code>+${d}</code> ban list mein nahi tha.\n\n`) + m.text, { reply_markup: m.reply_markup })
}

function premManagerCard() {
  const now = Date.now()
  let entries = []
  try {
    const raw = require('../jstore.js').open('premx', { exp: {} }).data?.exp || {}
    entries = Object.entries(raw)
      .filter(([, exp]) => Number(exp) > now)
      .sort((a, b) => a[1] - b[1])
  } catch {}
  const lines = [
    `💎 <b>WHATSAPP PREMIUM MANAGER (${entries.length} Active)</b>`,
    ''
  ]
  if (!entries.length) lines.push('<i>Abhi koi timed premium user active nahi hai.</i>')
  else {
    for (const [num, exp] of entries.slice(0, 15)) {
      const days = Math.max(1, Math.ceil((exp - now) / 86400000))
      const until = new Date(exp).toLocaleDateString('en-PK', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric' })
      lines.push(`• <code>+${esc(num)}</code> — <b>${days}d left</b> (until ${until})`)
    }
    if (entries.length > 15) lines.push(`<i>...aur ${entries.length - 15} mazeed</i>`)
  }
  const rows = [
    [btn('➕ Give Premium', 'ask:premium'), btn('➖ Remove Premium', 'ask:rmprem')],
    [btn('🧹 Sweep Expired', 'premswp'), btn('🔄 Refresh', 'premm')],
    [btn('🚀 Admin Pro', 'admpro'), btn('👑 Admin Panel', 'm:admin')]
  ]
  return { text: lines.join('\n').slice(0, 3950), reply_markup: kb(...rows) }
}

function handleRemovePremium(chat, actorId, raw) {
  const d = config.toDigits(raw)
  if (!d) return tg.send(chat, '❌ Valid number likhein.')
  const had = premx.clear(config.toJid(d))
  if (had) logAudit(actorId, 'REMOVE_PREMIUM', `+${d}`)
  const m = premManagerCard()
  return tg.send(chat, (had ? `🗑 <code>+${d}</code> ka premium remove ho gaya.\n\n` : `⚠️ <code>+${d}</code> par koi active premium nahi tha.\n\n`) + m.text, { reply_markup: m.reply_markup })
}

function fleetControlCard() {
  const sessions = subbot.listSessions()
  const conn = sessions.filter((s) => s.status === 'connected').length
  const reconn = sessions.filter((s) => s.status === 'logging_in').length
  const other = sessions.length - conn - reconn
  let bizCount = 0
  let msgCount = 0
  for (const v of Object.values(db.notifiedPairs || {})) {
    if (String(v?.appType || '').toLowerCase().includes('business')) bizCount++
    else msgCount++
  }
  const text = [
    '⚡ <b>CONNECTED BOTS FLEET CONTROL</b>',
    '━━━━━━━━━━━━━━━━━━━━',
    `🟢 Connected: <b>${conn}</b>   |   🟡 Reconnecting: <b>${reconn}</b>   |   🟠 Other: <b>${other}</b>`,
    `💼 WA Business Paired: <b>${bizCount}</b>   |   💬 WA Messenger: <b>${msgCount}</b>`,
    `🤖 Main Bot: <b>${esc(global.__mainPairState?.status || 'unknown')}</b>`,
    '',
    'Mass fleet actions (safe & instant):'
  ].join('\n')
  return {
    text,
    reply_markup: kb(
      [btn('♻️ Restart All Sub-Bots', 'flrsall'), btn('🧹 Prune Stale Pairs', 'flclean')],
      [btn('🔄 Restore Saved Sessions', 'flrest'), btn('🔄 Refresh', 'fleet')],
      [btn('🖥 Servers', 'servers'), btn('🚀 Admin Pro', 'admpro')]
    )
  }
}

async function restartAllFleet(chat, actorId) {
  const sessions = subbot.listSessions().filter((s) => ['connected', 'logging_in'].includes(s.status))
  if (!sessions.length) return tg.send(chat, 'ℹ️ Koi active sub-bot connected nahi hai.')
  let ok = 0
  for (const s of sessions) {
    try {
      if (await subbot.restartSession(s.phone)) ok++
    } catch {}
  }
  logAudit(actorId, 'RESTART_ALL_SUBBOTS', `${ok}/${sessions.length}`)
  return tg.send(chat, `♻️ <b>${ok}/${sessions.length}</b> sub-bots restart trigger ho gaye hain!`, { reply_markup: kb([btn('⚡ Fleet Control', 'fleet')]) })
}

function ticketsCard(page = 0) {
  const per = 6
  const total = db.tickets.length
  const openCnt = db.tickets.filter((t) => t.status === 'open').length
  const pages = Math.max(1, Math.ceil(total / per))
  const p = Math.max(0, Math.min(page, pages - 1))
  const slice = db.tickets.slice(p * per, (p + 1) * per)
  const lines = [
    `🎫 <b>SUPPORT TICKET INBOX (${openCnt} Open / ${total} Total)</b>`,
    ''
  ]
  const rows = []
  if (!slice.length) {
    lines.push('🟢 Koi support ticket mojood nahi hai.')
  } else {
    for (const tk of slice) {
      const icon2 = tk.status === 'open' ? '🟡 OPEN' : '✅ DONE'
      lines.push(`<b>#${tk.id}</b> [${icon2}] — ${esc(tk.userName)} (<code>${tk.userId}</code>)\n   ${esc(tk.text.slice(0, 120))}`)
      if (tk.status === 'open') {
        rows.push([btn(`💬 Reply #${tk.id}`, `rep:${tk.userId}`), btn(`✅ Resolve #${tk.id}`, `tkres:${tk.id}`)])
      }
    }
  }
  const nav = []
  if (p > 0) nav.push(btn('◀️ Prev', `tickets:${p - 1}`))
  if (p + 1 < pages) nav.push(btn('Next ▶️', `tickets:${p + 1}`))
  if (nav.length) rows.push(nav)
  rows.push([btn('🔄 Refresh', `tickets:${p}`), btn('🚀 Admin Pro', 'admpro')])
  return { text: lines.join('\n').slice(0, 3950), reply_markup: kb(...rows) }
}

function alertsMenu() {
  const a = db.settings.alerts
  const on = (v) => (v ? '🟢 ON' : '🔴 OFF')
  const text = [
    '🔔 <b>TELEGRAM ADMIN ALERT SETTINGS</b>',
    'Apni marzi se har notification ON ya OFF karein:',
    '',
    `• New Device Paired Alert: <b>${on(a.newPair !== false)}</b>`,
    `• Sub-Bot Disconnect Alert: <b>${on(a.disconnect !== false)}</b>`,
    `• New Telegram User Joined: <b>${on(!!a.newTgUser)}</b>`,
    `• Support Ticket Alert: <b>${on(a.supportTicket !== false)}</b>`
  ].join('\n')
  return {
    text,
    reply_markup: kb(
      [btn(`🔔 New Pair: ${on(a.newPair !== false)}`, 'altog:newPair')],
      [btn(`⚠️ Disconnect: ${on(a.disconnect !== false)}`, 'altog:disconnect')],
      [btn(`👋 New TG User: ${on(!!a.newTgUser)}`, 'altog:newTgUser')],
      [btn(`🎫 Support Tickets: ${on(a.supportTicket !== false)}`, 'altog:supportTicket')],
      [btn('🚀 Admin Pro', 'admpro'), btn('👑 Admin Panel', 'm:admin')]
    )
  }
}

function exportMenu() {
  return {
    text: '📤 <b>EXPORT DATA AS CSV REPORTS</b>\nDownloadable Excel/Sheets-ready CSV file select karein:',
    reply_markup: kb(
      [btn('📲 Export Paired Bots CSV', 'exp:pairs'), btn('👥 Export TG Users CSV', 'exp:users')],
      [btn('🕵️ Export Audit Log CSV', 'exp:audit'), btn('📜 Export Live Logs TXT', 'logsexp')],
      [btn('🚀 Admin Pro', 'admpro'), btn('👑 Admin Panel', 'm:admin')]
    )
  }
}

async function sendCsvExport(chat, actorId, kind) {
  const csvEsc = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"'
  let rows = []
  let name = 'export.csv'
  if (kind === 'pairs') {
    rows.push(['Phone', 'WhatsAppName', 'AppType', 'Server', 'Status', 'Verified', 'PairedAt', 'TelegramUserId'])
    const liveMap = new Map(subbot.listSessions().map((s) => [s.phone, s]))
    const allNums = new Set([...liveMap.keys(), ...Object.keys(db.pairs || {}), ...Object.keys(db.notifiedPairs || {})])
    for (const phone of allNums) {
      const live = liveMap.get(phone)
      const np = db.notifiedPairs?.[phone] || {}
      const pr = db.pairs?.[phone] || {}
      rows.push([
        '+' + phone,
        np.name || '',
        np.appType || '',
        live?.serverName || (np.serverId ? `Server ${np.serverId}` : ''),
        live?.status || 'offline',
        pairverify.isVerified(phone) ? 'Yes' : 'No',
        np.pairedAt || (live?.connectedAt ? new Date(live.connectedAt).toISOString() : ''),
        pr.tgId || ''
      ])
    }
    name = `abdulmd-pairs-${new Date().toISOString().slice(0, 10)}.csv`
  } else if (kind === 'users') {
    rows.push(['TelegramId', 'Name', 'Username', 'Role', 'Banned', 'JoinedAt', 'PairedCount'])
    for (const [uid, u] of Object.entries(db.users || {})) {
      const role = isOwner(uid) ? 'Owner' : isAdmin(uid) ? 'Admin' : 'User'
      rows.push([
        uid,
        u.name || '',
        u.username ? '@' + u.username : '',
        role,
        u.banned ? 'Yes' : 'No',
        u.joinedAt ? new Date(u.joinedAt).toISOString() : '',
        pairsOf(uid).length
      ])
    }
    name = `abdulmd-users-${new Date().toISOString().slice(0, 10)}.csv`
  } else if (kind === 'audit') {
    rows.push(['TimePKT', 'ActorId', 'ActorName', 'Action', 'Target'])
    for (const a of db.auditLog || []) {
      rows.push([a.time, a.actorId, a.actor, a.action, a.target])
    }
    name = `abdulmd-audit-${new Date().toISOString().slice(0, 10)}.csv`
  }
  const csv = rows.map((r) => r.map(csvEsc).join(',')).join('\n')
  logAudit(actorId, 'EXPORT_CSV', kind)
  return tg.call(
    'sendDocument',
    { chat_id: chat, caption: `📤 Export ready: <b>${esc(name)}</b> (${Math.max(0, rows.length - 1)} rows)` },
    { file: { field: 'document', buffer: Buffer.from(csv, 'utf8'), type: 'text/csv', name } }
  )
}

function smartSearch(chat, viewerId, query) {
  const q = String(query || '').trim().toLowerCase()
  const qDigits = config.toDigits(query)
  if (!q) return tg.send(chat, '❌ Search keyword ya number likhein.')

  const waHits = []
  const liveMap = new Map(subbot.listSessions().map((s) => [s.phone, s]))
  const allPhones = new Set([...liveMap.keys(), ...Object.keys(db.pairs || {}), ...Object.keys(db.notifiedPairs || {})])
  for (const phone of allPhones) {
    const np = db.notifiedPairs?.[phone] || {}
    if ((qDigits && phone.includes(qDigits)) || String(np.name || '').toLowerCase().includes(q)) {
      waHits.push({ phone, name: np.name || 'Unknown', status: liveMap.get(phone)?.status || 'offline' })
    }
  }

  const tgHits = []
  for (const [uid, u] of Object.entries(db.users || {})) {
    if (uid.includes(q) || String(u.name || '').toLowerCase().includes(q) || String(u.username || '').toLowerCase().includes(q)) {
      tgHits.push({ uid, ...u })
    }
  }

  const lines = [`🔎 <b>SEARCH RESULTS FOR:</b> <code>${esc(query)}</code>`, '']
  const rows = []
  if (waHits.length) {
    lines.push(`📱 <b>WhatsApp Numbers (${waHits.length}):</b>`)
    for (const h of waHits.slice(0, 6)) {
      lines.push(`• <code>+${h.phone}</code> — ${esc(h.name)} (${h.status})`)
      rows.push([btn(`🔍 Dossier +${h.phone}`, `lkp:${h.phone}`), btn(`👢 Kick`, `un:${h.phone}`)])
    }
  }
  if (tgHits.length) {
    lines.push('', `👤 <b>Telegram Users (${tgHits.length}):</b>`)
    for (const u of tgHits.slice(0, 6)) {
      lines.push(`• ${esc(u.name || 'User')}${u.username ? ' @' + esc(u.username) : ''} (<code>${u.uid}</code>)`)
      rows.push([btn(`👤 Open ${u.name || u.uid}`, `usr:${u.uid}`)])
    }
  }
  if (!waHits.length && !tgHits.length) {
    lines.push('<i>Koi matching user ya WhatsApp number nahi mila.</i>')
  }
  rows.push([btn('🔎 Search Again', 'ask:find'), btn('🚀 Admin Pro', 'admpro')])
  return tg.send(chat, lines.join('\n').slice(0, 3950), { reply_markup: kb(...rows) })
}

async function sendBackup(chat) {
  const bundle = JSON.parse(require('../backup.js').buildBackupBuffer().toString('utf8'))
  bundle.files['telegram.json'] = db
  const buffer = Buffer.from(JSON.stringify(bundle, null, 2))
  return tg.call('sendDocument', { chat_id: chat, caption: '💾 Database backup (servers, users, settings shamil)' }, { file: { field: 'document', buffer, type: 'application/json', name: `abdulmd-backup-${new Date().toISOString().slice(0, 10)}.json` } })
}

async function reboot(chat) {
  await tg.send(chat, '♻️ Server restart ho raha hai... 30-60 second.')
  await tg.call('getUpdates', { offset, timeout: 0, limit: 1 }).catch(() => {})
  setTimeout(() => process.exit(1), 1000)
}

async function pairMain(chat, raw) {
  const v = config.validatePhone(raw)
  if (!v.ok) return tg.send(chat, '❌ ' + esc(v.error))
  if (typeof global.__pairMainViaWeb !== 'function') return tg.send(chat, '❌ Main bot abhi ready nahi.')
  const state = global.__mainPairState?.status
  return tg.send(chat, `Main bot status: <b>${esc(state || '-')}</b>\n⚠️ Purana main session delete hoga. <code>+${v.digits}</code> pair karein?`, { reply_markup: kb([btn('✅ Haan', `main!:${v.digits}`), btn('✖️ Nahi', 'cancel')]) })
}

async function doPairMain(chat, phone) {
  await tg.send(chat, '⏳ Main bot ka code ban raha hai...')
  const r = await global.__pairMainViaWeb(phone, 'code')
  if (!r.ok) return tg.send(chat, '❌ ' + esc(r.error))
  return tg.send(chat, r.pairingCode ? `🔐 Main bot code:\n<code>${esc(r.pairingCode)}</code>` : '✅ Main bot connected hai.')
}

// ---------- Server CRUD Helpers ----------
function handleAddServerText(chat, rawText) {
  try {
    const parts = String(rawText || '').split('|').map((v) => v.trim())
    const name = parts[0]
    const slots = parts[1] !== undefined && parts[1] !== '' ? Number(parts[1]) : 50
    const region = parts[2] || 'Global'
    const created = subbot.createServer({ name, maxSlots: slots, region })
    const card = serverManageCard(created.id)
    return tg.send(chat, `✅ <b>Naya Server Ban Gaya!</b>\n\n${card.text}`, { reply_markup: card.reply_markup })
  } catch (e) {
    return tg.send(chat, `❌ ${esc(e.message)}`, { reply_markup: kb([btn('🔁 Dobara Try', 'ask:srvnew'), btn('🖥 Servers', 'servers')]) })
  }
}

function handleEditServerText(chat, rawText) {
  try {
    const [idStr, fieldRaw, ...valRest] = String(rawText || '').split('|').map((v) => v.trim())
    const field = (fieldRaw || '').toLowerCase()
    const val = valRest.join('|').trim()
    if (!idStr || !field || val === '') {
      return tg.send(chat, '✏️ Format:\n<code>/editserver ID|name|NewName</code>\n<code>/editserver ID|slots|25</code> (0–50)\n<code>/editserver ID|region|Singapore</code>\n<code>/editserver ID|status|on</code> (ya <code>off</code>)')
    }
    const updates = {}
    if (field === 'name') updates.name = val
    else if (field === 'region') updates.region = val
    else if (field === 'slots' || field === 'max' || field === 'maxslots') updates.maxSlots = Number(val)
    else if (field === 'status' || field === 'enabled') updates.enabled = /^(on|active|true|1|open)$/i.test(val)
    else throw new Error('Invalid field. Use: name, slots, region, ya status.')

    const updated = subbot.editServer(idStr, updates)
    const card = serverManageCard(updated.id)
    return tg.send(chat, `✅ <b>Server Updated!</b>\n\n${card.text}`, { reply_markup: card.reply_markup })
  } catch (e) {
    return tg.send(chat, `❌ ${esc(e.message)}`)
  }
}

// ---------- ZIP updates (sirf owner) ----------
const MAX_ZIP = 20 * 1024 * 1024
const UPLOAD_HELP = [
  '📦 <b>Update upload</b>',
  'Sirf nayi/badli hui files ki <b>.zip</b> yahan bhejein (20MB tak), folder structure ke sath:',
  '<pre>update.txt\nplugins/tools/meri-command.js\nlib/koi-fix.js</pre>',
  '<code>update.txt</code> mein likhein kya naya hai / kya theek hua.'
].join('\n')

async function onDocument(msg) {
  const chat = msg.chat.id
  const id = String(msg.from.id)
  const doc = msg.document
  if (!isOwner(id)) return tg.send(chat, '🔒 Update sirf owner upload kar sakta hai.')
  if (/env(\.txt)?$/i.test(doc.file_name || '')) return onEnvFile(msg)
  if (msg.forward_origin || msg.forward_date) return tg.send(chat, '⚠️ Forward ki hui zip qabool nahi. Khud file attach kar ke bhejein.')
  if (!/\.zip$/i.test(doc.file_name || '')) return tg.send(chat, 'Sirf .zip file bhejein.')
  if (doc.file_size > MAX_ZIP) return tg.send(chat, '❌ Telegram bot 20MB se badi file download nahi kar sakta.')
  await tg.send(chat, '🔍 Zip check ho rahi hai...')
  let plan
  try {
    plan = patcher.prepare(await tg.download(doc.file_id, MAX_ZIP), msg.caption)
  } catch (e) {
    return tg.send(chat, '❌ ' + esc(e.message))
  }
  const list = (title, items) => (items.length ? `\n<b>${title} (${items.length})</b>\n${items.slice(0, 12).map((x) => '• ' + esc(x)).join('\n')}${items.length > 12 ? '\n…' : ''}` : '')
  const report = [
    '📦 <b>UPDATE PREVIEW</b>',
    plan.notes ? esc(plan.notes.slice(0, 600)) : '<i>update.txt ya caption nahi mila</i>',
    list('➕ Nayi', plan.added),
    list('🛠 Badli', plan.changed),
    list('⏭ Skip', plan.skipped.map((s) => `${s.name} — ${s.reason}`)),
    list('❌ Errors', plan.errors.map((s) => `${s.name} — ${s.error}`))
  ].filter(Boolean).join('\n').slice(0, 3900)
  if (plan.errors.length) return tg.send(chat, report + '\n\n❌ Errors theek kar ke dobara bhejein. Kuch install nahi hua.')
  if (!plan.files.length) return tg.send(chat, report + '\n\nKoi nayi tabdeeli nahi mili.')
  const token = crypto.randomBytes(4).toString('hex')
  pending.set(id, { step: 'zipconfirm', data: { plan, token }, at: Date.now() })
  return tg.send(chat, report, { reply_markup: kb([btn('✅ Install + Restart', `zip!:${token}`), btn('✖️ Cancel', 'cancel')]) })
}

async function installZip(chat, id, token) {
  const p = pending.get(id)
  if (p?.step !== 'zipconfirm' || p.data.token !== token || Date.now() - p.at > PENDING_MS) return tg.send(chat, '⚠️ Ye preview purana ho gaya. Zip dobara bhejein.')
  pending.delete(id)
  try { patcher.apply(p.data.plan) } catch (e) { return tg.send(chat, '❌ ' + esc(e.message)) }
  await tg.send(chat, '✅ Files lag gayin. Restart ke baad result bataunga. Bot start na hua to khud rollback ho jayega.')
  return reboot(chat)
}

async function doRollback(chat) {
  const h = patcher.rollback()
  if (!h) return tg.send(chat, 'Rollback ke liye koi update nahi.')
  return reboot(chat)
}

function updateHistory(chat) {
  const list = patcher.history(5)
  if (!list.length) return tg.send(chat, 'Abhi koi zip update install nahi hui.')
  return tg.send(chat, list.map((h) => `${esc(patcher.describe(h))}\nStatus: ${h.status}`).join('\n\n').slice(0, 4000))
}

async function sendReport() {
  const r = patcher.takeReport()
  if (!r) return
  const failed = r.entry.failed?.length ? `\n\n⚠️ Ye plugins load nahi hue:\n${r.entry.failed.slice(0, 5).join('\n')}\n/rollback se wapas ja sakte hain.` : ''
  const text = r.type === 'installed' ? `✅ <b>Update install ho gayi</b>\n\n${esc(patcher.describe(r.entry) + failed)}` : `⏪ <b>Update rollback ho gayi</b>\nWajah: ${esc(r.why)}`
  for (const o of ownerIds()) await tg.send(o, text.slice(0, 4000), r.type === 'installed' ? { reply_markup: kb([btn('📜 History', 'uphist'), btn('⏪ Rollback', 'rbask')]) } : {}).catch(() => {})
  if (r.type !== 'installed') return
  const users = [...new Set(Object.values(db.pairs).map((p) => p.tgId))].filter((u) => !isOwner(u))
  for (const u of users) await tg.send(u, `🆕 <b>Naya update aaya hai!</b>\nWhatsApp par <code>.update</code> likhein.\n\n${esc(patcher.describe(r.entry))}`.slice(0, 4000)).catch(() => {})
}

// ---------- .env settings (sirf owner) ----------
function envMenu(chat) {
  const vars = envstore.list()
  const lines = ['⚙️ <b>.env SETTINGS</b>', 'Telegram se set ki hui values Railway Variables se upar chalti hain.', '']
  lines.push(...(vars.length ? vars.slice(0, 40).map((v) => `• <code>${v.name}</code> = ${esc(v.shown)}`) : ['(abhi koi variable set nahi)']))
  lines.push('', '📤 Poori <code>.env</code> file bhi attach kar ke bhej sakte hain.')
  return tg.send(chat, lines.join('\n').slice(0, 4000), { reply_markup: kb(
    [btn('➕ Add / Edit', 'ask:envname'), btn('📋 .env Paste', 'ask:envpaste')],
    [btn('🗑 Delete', 'envdel'), btn('♻️ Restart Server', 'confirm:reboot')]
  ) })
}

function envPreview(chat, id, text) {
  const r = envstore.parse(text)
  const skipped = r.skipped.length ? `\n\n⏭ <b>Skip (${r.skipped.length})</b>\n${r.skipped.slice(0, 15).map((s) => `• ${esc(s.name)} — ${esc(s.reason)}`).join('\n')}` : ''
  if (!r.vars.length) return tg.send(chat, '❌ Save karne layak koi variable nahi mila.' + skipped, { reply_markup: kb([btn('⚙️ .env Settings', 'env')]) })
  const token = crypto.randomBytes(4).toString('hex')
  pending.set(id, { step: 'envconfirm', data: { vars: r.vars, token }, at: Date.now() })
  return tg.send(chat, `⚙️ <b>${r.vars.length} variables mile</b>\n${r.vars.slice(0, 40).map(([n]) => `• <code>${n}</code>`).join('\n')}${skipped}`.slice(0, 4000), { reply_markup: kb([btn('✅ Save', `envsave!:${token}`), btn('✖️ Cancel', 'cancel')]) })
}

function envSaved(chat, names) {
  if (!names.length) return tg.send(chat, '❌ Kuch save nahi hua.')
  return tg.send(chat, `✅ ${names.length} variable save: ${names.slice(0, 20).map((n) => `<code>${n}</code>`).join(', ')}\nLagu karne ke liye Restart dabayein.`, { reply_markup: kb([btn('♻️ Restart Server', 'confirm:reboot'), btn('⚙️ .env Settings', 'env')]) })
}

async function onEnvFile(msg) {
  const chat = msg.chat.id
  const id = String(msg.from.id)
  let text = null
  let error = ''
  try {
    if (msg.document.file_size > 200 * 1024) error = '❌ .env file bohot badi hai.'
    else text = (await tg.download(msg.document.file_id, 200 * 1024)).toString('utf8')
  } catch (e) {
    error = '❌ ' + esc(e.message)
  }
  await tg.call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => {})
  return error ? tg.send(chat, error) : envPreview(chat, id, text)
}

// ---------- Input flows ----------
async function handleInput(msg, p, text) {
  const chat = msg.chat.id
  const id = String(msg.from.id)
  const secret = ['keyvalue', 'epkey', 'envvalue', 'envpaste'].includes(p.step)
  if (secret) await tg.call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => {})
  pending.delete(id)
  if (!allowedStep(id, p.step)) return tg.send(chat, '🔒 Aap ko iski ijazat nahi.')
  switch (p.step) {
    case 'pair': return doPair(chat, id, text)
    case 'claim': return doClaim(chat, id, text)
    case 'srvnew': return handleAddServerText(chat, text)
    case 'srvren': {
      try {
        const u = subbot.editServer(p.data.serverId, { name: text })
        const card = serverManageCard(u.id)
        return tg.send(chat, `✅ Name updated!\n\n${card.text}`, { reply_markup: card.reply_markup })
      } catch (e) { return tg.send(chat, `❌ ${esc(e.message)}`) }
    }
    case 'srvreg': {
      try {
        const u = subbot.editServer(p.data.serverId, { region: text })
        const card = serverManageCard(u.id)
        return tg.send(chat, `✅ Region updated!\n\n${card.text}`, { reply_markup: card.reply_markup })
      } catch (e) { return tg.send(chat, `❌ ${esc(e.message)}`) }
    }
    case 'srvslc': {
      try {
        const u = subbot.editServer(p.data.serverId, { maxSlots: Number(text.trim()) })
        const card = serverManageCard(u.id)
        return tg.send(chat, `✅ Slots updated (${u.max})!\n\n${card.text}`, { reply_markup: card.reply_markup })
      } catch (e) {
        return tg.send(chat, `❌ ${esc(e.message)}`, { reply_markup: kb([btn('🔁 Try Again', `srvslc:${p.data.serverId}`), btn('⬅️ Back', `srvm:${p.data.serverId}`)]) })
      }
    }
    case 'verifynum': {
      const v = config.validatePhone(text)
      if (!v.ok) return tg.send(chat, `❌ ${esc(v.error)}`)
      pairverify.markVerified(v.digits, { by: 'tg_admin' })
      return tg.send(chat, `✅ <code>+${v.digits}</code> verified & unlocked!`)
    }
    case 'unverifynum': {
      const d = config.toDigits(text)
      if (!d) return tg.send(chat, '❌ Invalid number.')
      const ok = pairverify.unverify(d)
      return tg.send(chat, ok ? `🚫 <code>+${d}</code> unverified.` : `⚠️ <code>+${d}</code> verified list mein nahi tha.`)
    }
    case 'fjaddch': {
      const r = forcejoin.addChannel(text)
      const m = forceJoinMenu()
      return tg.send(chat, (r.ok ? '✅ Channel add ho gaya!\n\n' : `❌ ${esc(r.error)}\n\n`) + m.text, { reply_markup: m.reply_markup })
    }
    case 'fjaddgc': {
      const r = forcejoin.addGroup(text)
      const m = forceJoinMenu()
      return tg.send(chat, (r.ok ? '✅ Group add ho gaya!\n\n' : `❌ ${esc(r.error)}\n\n`) + m.text, { reply_markup: m.reply_markup })
    }
    case 'brandval': {
      const field = p.data.field
      if (!field) return tg.send(chat, '❌ Field missing.')
      botcustom.savePatch({ [field]: text.trim() })
      const m = brandingMenu()
      return tg.send(chat, `✅ <b>${esc(field)}</b> updated!\n\n${m.text}`, { reply_markup: m.reply_markup })
    }
    case 'rch': return runTgChannelReact(chat, id, text)
    case 'votech': return runTgVoteCh(chat, id, text)
    case 'redeem': return handleRedeemCode(chat, id, text)
    case 'newcode': return handleCreateCode(chat, text)
    case 'lookup': return lookupCard(chat, id, text)
    case 'sendwa': return sendRemoteWa(chat, text)
    case 'wabc': return broadcastWhatsAppSubBots(chat, text)
    case 'envname': {
      const c = envstore.checkName(text)
      if (c.error) return tg.send(chat, `❌ ${esc(c.error)}`, { reply_markup: kb([btn('🔁 Dobara', 'ask:envname')]) })
      return ask(chat, id, 'envvalue', { name: c.name })
    }
    case 'envvalue': {
      if (/[\r\n]/.test(text)) return tg.send(chat, '❌ Value ek line mein honi chahiye.', { reply_markup: kb([btn('🔁 Dobara', 'ask:envname')]) })
      return envSaved(chat, envstore.setMany([[p.data.name, text]]))
    }
    case 'envpaste': return envPreview(chat, id, text)
    case 'reply': {
      if (!isAdmin(id) || !db.users[p.data.to]) return tg.send(chat, '⚠️ Jawab nahi bheja ja saka.')
      await tg.send(p.data.to, `💬 <b>Admin ka jawab:</b>\n${esc(text)}`)
      return tg.send(chat, '✅ Jawab bhej diya.')
    }
    case 'unpair': return confirmUnpair(chat, id, text)
    case 'kick': {
      const num = config.toDigits(text)
      logAudit(id, 'KICK_WA', `+${num}`)
      return doUnpair(chat, id, num)
    }
    case 'ban': logAudit(id, 'BAN_TG', text); return setBan(chat, id, text, true)
    case 'unban': logAudit(id, 'UNBAN_TG', text); return setBan(chat, id, text, false)
    case 'waban': return handleWaBan(chat, id, text)
    case 'waunban': return handleWaUnban(chat, id, text)
    case 'rmprem': return handleRemovePremium(chat, id, text)
    case 'find': return smartSearch(chat, id, text)
    case 'addadmin': return setAdmin(chat, id, text, true)
    case 'deladmin': return setAdmin(chat, id, text, false)
    case 'premium': return givePremium(chat, text)
    case 'support': return support(chat, id, text)
    case 'pairmain': return pairMain(chat, text)
    case 'broadcast':
      pending.set(id, { step: 'bcconfirm', data: { text }, at: Date.now() })
      return tg.send(chat, `Preview:\n\n${esc(text.slice(0, 3500))}`, { reply_markup: kb([btn('✅ Bhejein', 'bc!'), btn('✖️ Cancel', 'cancel')]) })
    case 'limit': {
      const n = parseInt(text, 10)
      if (!(n >= 1 && n <= 50)) return tg.send(chat, '❌ 1 se 50 tak.')
      db.settings.maxPerUser = n
      save()
      return tg.send(chat, `✅ Limit: ${n} number per user.`)
    }
    case 'delapi': {
      const r = apistore.remove(text)
      return tg.send(chat, r.ok ? `🗑 <code>${r.name}</code> delete ho gayi.` : '❌ ' + esc(r.error))
    }
    case 'keyname': {
      const k = apistore.normKeyName(text)
      if (k.error) return tg.send(chat, '❌ ' + esc(k.error))
      return ask(chat, id, 'keyvalue', { name: k.name })
    }
    case 'keyvalue': {
      const r = apistore.setKey(p.data.name, text)
      return tg.send(chat, savedKeyMsg(r), savedKeyKb(r))
    }
    case 'epname': {
      const n = apistore.normEndpointName(text)
      if (!n) return tg.send(chat, '❌ Naam a-z, 0-9, - _ (2-24).', { reply_markup: kb([btn('🔁 Dobara', 'ask:epname')]) })
      if (apistore.commandTaken(n)) return tg.send(chat, `❌ .${n} pehle se bot ki command hai.`, { reply_markup: kb([btn('🔁 Doosra naam', 'ask:epname')]) })
      return ask(chat, id, 'epurl', { name: n })
    }
    case 'epurl': {
      const bad = apistore.checkUrlTemplate(text)
      if (bad) { pending.set(id, { ...p, at: Date.now() }); return tg.send(chat, '❌ ' + esc(bad) + '\nURL dobara bhejein.', { reply_markup: cancelKb() }) }
      if (p.data.fromKey) return endpointAdded(chat, apistore.setEndpoint(p.data.name, text, apistore.getKey(p.data.fromKey)))
      return ask(chat, id, 'epkey', { ...p.data, url: text })
    }
    case 'epkey': return endpointAdded(chat, apistore.setEndpoint(p.data.name, p.data.url, text === '-' ? '' : text))
    case 'run': return runApi(chat, id, p.data.name, text)
    default: return undefined
  }
}

function doClaim(chat, id, input) {
  const k = 'claim' + id
  const tries = cool.get(k) || 0
  if (!claimCode || ownerIds().length || tries >= 5) return tg.send(chat, '⚠️ Claim available nahi.')
  cool.set(k, tries + 1)
  if (String(input).trim().toUpperCase() !== claimCode) return tg.send(chat, '❌ Code ghalat hai.')
  claimCode = ''
  db.owners.push(id)
  save()
  return tg.send(chat, '👑 Aap ab owner hain!', { reply_markup: mainKeyboard(id) })
}

// ---------- Messages ----------
async function onMessage(msg) {
  if (!msg.from || msg.from.is_bot) return
  const chat = msg.chat.id
  const text = String(msg.text || '').trim()
  if (msg.document && msg.chat.type === 'private') {
    touch(msg.from)
    return isBanned(String(msg.from.id)) ? undefined : onDocument(msg)
  }
  if (!text) return
  if (msg.chat.type !== 'private') {
    if (/^\/(start|pair|menu)\b/i.test(text)) await tg.send(chat, '🔒 Security ke liye bot ko private chat mein istemal karein.')
    return
  }
  const id = String(msg.from.id)
  touch(msg.from)

  const m = text.match(/^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i)
  const cmd = m ? m[1].toLowerCase() : ''
  const arg = (m?.[2] || '').trim()

  if (cmd === 'id') return tg.send(chat, `Aap ki Telegram ID: <code>${id}</code>`)
  if (cmd === 'claim') return doClaim(chat, id, arg)
  if (isBanned(id)) return tg.send(chat, '🚫 Aap ban hain.')

  const LEGACY_BTNS = {
    '📲 Pair': 'pair',
    '📱 Pair': 'pair',
    'Pair': 'pair',
    '❌ Unpair': 'unpair',
    'Unpair': 'unpair',
    '📋 List': 'list',
    '📊 Status': 'status'
  }
  const menuKey = Object.keys(B).find((k) => B[k] === text) || LEGACY_BTNS[text] || ''
  const p = pending.get(id)
  if (!cmd && !menuKey) {
    if (p && Date.now() - p.at < PENDING_MS) return handleInput(msg, p, text)
    if (/^\+?\d[\d\s-]{9,17}$/.test(text)) return doPair(chat, id, text)
    return tg.send(chat, 'Neeche menu se button chunein.', { reply_markup: mainKeyboard(id) })
  }
  pending.delete(id)

  const needAdmin = () => (isAdmin(id) ? false : (tg.send(chat, '🔒 Sirf admin.'), true))
  const needOwner = () => (isOwner(id) ? false : (tg.send(chat, '🔒 Sirf owner.'), true))

  switch (menuKey || cmd) {
    case 'start': case 'menu': {
      if (claimCode && !ownerIds().length) await tg.send(chat, '👑 Abhi koi owner set nahi hai.', { reply_markup: kb([btn('🔑 Owner Claim', 'claim')]) })
      await tg.send(chat, `⌨️ <b>${esc(config.botName)}</b> Quick Keyboard Ready!`, { reply_markup: mainKeyboard(id) })
      return openMenu(chat, id, 'home')
    }
    case 'help': return tg.send(chat, helpText(id), { reply_markup: helpKb() })
    case 'ping': return tg.send(chat, `🏓 Pong! ${Math.max(0, Date.now() - msg.date * 1000)} ms`)
    case 'pair': {
      if (!arg) return ask(chat, id, 'pair')
      const [num, srvStr] = arg.split(/\s+/)
      const sid = parseInt(srvStr, 10) || 0
      return doPair(chat, id, num, { serverId: sid, skipPicker: sid > 0 })
    }
    case 'pairqr': {
      const open = subbot.getServerList().filter((s) => s.enabled && s.max > 0 && !s.full)
      if (open.length > 1) return showServerPickerForPair(chat, id, '', 'qr')
      return doPairQr(chat, id, open[0]?.id || 0)
    }
    case 'unpair': return arg ? confirmUnpair(chat, id, arg) : unpairMenu(chat, id)
    case 'kick': {
      if (needAdmin()) return
      if (!arg) return tg.send(chat, 'Usage: <code>/kick 923XXXXXXXXX</code>')
      return doUnpair(chat, id, config.toDigits(arg))
    }
    case 'list': case 'pairlist': return pairList(chat, id)
    case 'status': return tg.send(chat, statusText(id))
    case 'sysinfo': return needAdmin() || tg.send(chat, sysInfoText(), { reply_markup: kb([btn('🔄 Refresh', 'sysinfo'), btn('🖥 Servers', 'servers')]) })
    case 'analytics': return needAdmin() || tg.send(chat, analyticsText(), { reply_markup: kb([btn('🔄 Refresh', 'analytics'), btn('📊 System Monitor', 'sysinfo')]) })
    case 'rch': return arg ? runTgChannelReact(chat, id, arg) : ask(chat, id, 'rch')
    case 'rchstatus': return showRchStatus(chat)
    case 'votech': return runTgVoteCh(chat, id, arg)
    case 'redeem': return arg ? handleRedeemCode(chat, id, arg) : ask(chat, id, 'redeem')
    case 'newcode': return needOwner() || (arg ? handleCreateCode(chat, arg) : ask(chat, id, 'newcode'))
    case 'codes': case 'promocodes': {
      if (needOwner()) return
      const pm = promoCodeMenu()
      return tg.send(chat, pm.text, { reply_markup: pm.reply_markup })
    }
    case 'delcode': {
      if (needOwner()) return
      if (!arg) return tg.send(chat, 'Usage: <code>/delcode CODE</code>')
      return tg.send(chat, promocode.remove(arg) ? `🗑 Code <code>${esc(promocode.normCode(arg))}</code> deleted.` : '❌ Code nahi mila.')
    }
    case 'lookup': return needAdmin() || (arg ? lookupCard(chat, id, arg) : ask(chat, id, 'lookup'))
    case 'find': case 'search': return needAdmin() || (arg ? smartSearch(chat, id, arg) : ask(chat, id, 'find'))
    case 'logs': {
      if (needAdmin()) return
      const lc = liveLogsCard(/^err/i.test(arg))
      return tg.send(chat, lc.text, { reply_markup: lc.reply_markup })
    }
    case 'auditlog': case 'audit': {
      if (needAdmin()) return
      const ac = auditLogCard(0)
      return tg.send(chat, ac.text, { reply_markup: ac.reply_markup })
    }
    case 'waban': return needAdmin() || (arg ? handleWaBan(chat, id, arg) : ask(chat, id, 'waban'))
    case 'waunban': return needAdmin() || (arg ? handleWaUnban(chat, id, arg) : ask(chat, id, 'waunban'))
    case 'wabanlist': {
      if (needAdmin()) return
      const m2 = waBanMenu()
      return tg.send(chat, m2.text, { reply_markup: m2.reply_markup })
    }
    case 'premlist': {
      if (needAdmin()) return
      const m2 = premManagerCard()
      return tg.send(chat, m2.text, { reply_markup: m2.reply_markup })
    }
    case 'rmprem': return needAdmin() || (arg ? handleRemovePremium(chat, id, arg) : ask(chat, id, 'rmprem'))
    case 'fleet': {
      if (needAdmin()) return
      const fc = fleetControlCard()
      return tg.send(chat, fc.text, { reply_markup: fc.reply_markup })
    }
    case 'restartall': return needAdmin() || restartAllFleet(chat, id)
    case 'tickets': {
      if (needAdmin()) return
      const tc = ticketsCard(0)
      return tg.send(chat, tc.text, { reply_markup: tc.reply_markup })
    }
    case 'alerts': {
      if (needAdmin()) return
      const am = alertsMenu()
      return tg.send(chat, am.text, { reply_markup: am.reply_markup })
    }
    case 'export': {
      if (needAdmin()) return
      if (['pairs', 'users', 'audit'].includes(arg.toLowerCase())) return sendCsvExport(chat, id, arg.toLowerCase())
      const em = exportMenu()
      return tg.send(chat, em.text, { reply_markup: em.reply_markup })
    }
    case 'wamode': {
      if (needAdmin()) return
      if (!global.__abdulWaMode) return tg.send(chat, '⚠️ WhatsApp mode control ready nahi hai.')
      if (/^(public|self)$/i.test(arg)) {
        const next = global.__abdulWaMode.set(arg.toLowerCase())
        logAudit(id, 'WA_MODE', next.toUpperCase())
        return tg.send(chat, `🌐 WhatsApp Bot Mode set to: <b>${next.toUpperCase()}</b>`)
      }
      const cur = global.__abdulWaMode.get()
      return tg.send(chat, `🌐 Current WhatsApp Mode: <b>${cur.toUpperCase()}</b>`, {
        reply_markup: kb([btn(cur === 'public' ? '🔒 Switch to SELF' : '🌍 Switch to PUBLIC', 'wamodtog')])
      })
    }
    case 'sendwa': return needAdmin() || (arg ? sendRemoteWa(chat, arg) : ask(chat, id, 'sendwa'))
    case 'wabc': return needOwner() || (arg ? broadcastWhatsAppSubBots(chat, arg) : ask(chat, id, 'wabc'))
    case 'maint': {
      if (needOwner()) return
      if (/^on\b/i.test(arg)) {
        const m2 = maint.set(true, arg.replace(/^on\s*/i, '').trim() || undefined)
        return tg.send(chat, `🛠 <b>Maintenance ON 🔴</b>
Reason: ${esc(m2.reason)}`)
      }
      if (/^off\b/i.test(arg)) {
        maint.set(false)
        return tg.send(chat, '✅ <b>Maintenance OFF 🟢</b> — Public bot active!')
      }
      const m2 = maint.get()
      return tg.send(chat, `🛠 Maintenance: <b>${m2.enabled ? 'ON 🔴' : 'OFF 🟢'}</b>
Reason: ${esc(m2.reason)}`, {
        reply_markup: kb([btn(m2.enabled ? '🟢 Turn OFF' : '🔴 Turn ON', 'mainttog')])
      })
    }
    case 'servers': {
      const s = serversScreen(id)
      return tg.send(chat, s.text, { reply_markup: s.reply_markup })
    }
    case 'addserver': {
      if (needOwner()) return
      return arg ? handleAddServerText(chat, arg) : ask(chat, id, 'srvnew')
    }
    case 'editserver': {
      if (needOwner()) return
      return handleEditServerText(chat, arg)
    }
    case 'delserver': {
      if (needOwner()) return
      const sid = parseInt(arg, 10)
      if (!sid) return tg.send(chat, 'Usage: <code>/delserver ServerID</code>\nID dekhne ke liye /servers bhejein.')
      const srv = subbot.getServerUsage(sid)
      if (!srv) return tg.send(chat, `❌ Server #${sid} nahi mila.`)
      return tg.send(chat, `⚠️ Kya aap <b>#${srv.id} ${esc(srv.name)}</b> delete karna chahte hain?\nActive connected sessions: <b>${srv.used}</b> (sab disconnect ho jayein ge)`, {
        reply_markup: kb([btn('🗑 Yes, Delete Server', `srvdel!:${srv.id}`), btn('✖️ Cancel', 'cancel')])
      })
    }
    case 'verify': {
      if (needAdmin()) return
      if (!arg) { const m2 = verifyMenu(); return tg.send(chat, m2.text, { reply_markup: m2.reply_markup }) }
      const v = config.validatePhone(arg)
      if (!v.ok) return tg.send(chat, '❌ ' + esc(v.error))
      pairverify.markVerified(v.digits, { by: 'tg_admin' })
      return tg.send(chat, `✅ <code>+${v.digits}</code> verified!`)
    }
    case 'unverify': {
      if (needAdmin()) return
      if (!arg) return ask(chat, id, 'unverifynum')
      const d = config.toDigits(arg)
      return tg.send(chat, pairverify.unverify(d) ? `🚫 <code>+${d}</code> unverified.` : '⚠️ Number verified list mein nahi tha.')
    }
    case 'forcejoin': {
      if (needOwner()) return
      const fm = forceJoinMenu()
      return tg.send(chat, fm.text, { reply_markup: fm.reply_markup })
    }
    case 'branding': {
      if (needOwner()) return
      const bm = brandingMenu()
      return tg.send(chat, bm.text, { reply_markup: bm.reply_markup })
    }
    case 'update': return doUpdate(chat, id)
    case 'restart': case 'restartbot': return restartMine(chat, id)
    case 'apis': return apiList(chat, id)
    case 'api': {
      const [name, ...rest] = arg.split(/\s+/)
      return name ? runApi(chat, id, name, rest.join(' ')) : apiList(chat, id)
    }
    case 'support': return arg ? support(chat, id, arg) : ask(chat, id, 'support')
    case 'admin': {
      if (needAdmin()) return
      const a = adminPanel(id)
      return tg.send(chat, a.text, { reply_markup: a.reply_markup })
    }
    case 'users': return needAdmin() || userList(chat)
    case 'admins': return needAdmin() || adminList(chat, id)
    case 'ban': case 'unban':
      if (needAdmin()) return
      return arg ? setBan(chat, id, arg, cmd === 'ban') : ask(chat, id, cmd)
    case 'broadcast':
      if (needAdmin()) return
      return arg ? handleInput(msg, { step: 'broadcast', data: {} }, arg) : ask(chat, id, 'broadcast')
    case 'premium':
      if (needAdmin()) return
      return arg ? givePremium(chat, arg) : ask(chat, id, 'premium')
    case 'reply': {
      if (needAdmin()) return
      const r = arg.match(/^(\d+)\s+([\s\S]+)$/)
      if (!r || !db.users[r[1]]) return tg.send(chat, 'Support message ke neeche 💬 Jawab dein button istemal karein.')
      await tg.send(r[1], `💬 <b>Admin ka jawab:</b>\n${esc(r[2])}`)
      return tg.send(chat, '✅ Jawab bhej diya.')
    }
    case 'addadmin': case 'deladmin':
      if (needOwner()) return
      return arg ? setAdmin(chat, id, arg, cmd === 'addadmin') : ask(chat, id, cmd)
    case 'addapi': {
      if (arg) await tg.call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => {})
      if (needOwner()) return
      const a = arg.match(/^(\S+)\s+(\S+)$/)
      if (!a) return addApiMenu(chat, id)
      const r = apistore.setKey(a[1], a[2])
      return tg.send(chat, savedKeyMsg(r), savedKeyKb(r))
    }
    case 'addurl': {
      if (arg) await tg.call('deleteMessage', { chat_id: chat, message_id: msg.message_id }).catch(() => {})
      if (needOwner()) return
      const [name, url, key] = arg.split(/\s+/)
      if (!url) return ask(chat, id, 'epname')
      const r = apistore.setEndpoint(name, url, key)
      return endpointAdded(chat, r)
    }
    case 'delapi':
      if (needOwner()) return
      return arg ? handleInput(msg, { step: 'delapi', data: {} }, arg) : ask(chat, id, 'delapi')
    case 'apipublic': {
      if (needOwner()) return
      const [name, v] = arg.split(/\s+/)
      return tg.send(chat, /^(on|off)$/i.test(v || '') && apistore.setPublic(name, v.toLowerCase() === 'on') ? '✅ Save ho gaya.' : '🧩 APIs mein Public/Private button istemal karein.')
    }
    case 'public':
      if (needOwner()) return
      if (!/^(on|off)$/i.test(arg)) return tg.send(chat, `Public pairing: <b>${db.settings.publicPair ? 'ON' : 'OFF'}</b>`, { reply_markup: kb([btn('🌍 Badlein', 'public')]) })
      db.settings.publicPair = arg.toLowerCase() === 'on'
      save()
      return tg.send(chat, `✅ Public pairing ${arg.toUpperCase()}`)
    case 'limit':
      if (needOwner()) return
      return arg ? handleInput(msg, { step: 'limit', data: {} }, arg) : ask(chat, id, 'limit')
    case 'pairmain':
      if (needOwner()) return
      return arg ? pairMain(chat, arg) : ask(chat, id, 'pairmain')
    case 'backup': return needOwner() || sendBackup(chat)
    case 'upload': return needOwner() || tg.send(chat, UPLOAD_HELP)
    case 'updates': return needOwner() || updateHistory(chat)
    case 'rollback': return needOwner() || tg.send(chat, 'Aakhri zip update wapas karni hai?', { reply_markup: kb([btn('✅ Haan', 'rb!'), btn('✖️ Nahi', 'cancel')]) })
    case 'reboot': return needOwner() || tg.send(chat, 'Server restart karein?', { reply_markup: kb([btn('✅ Haan', 'reboot!'), btn('✖️ Nahi', 'cancel')]) })
    default: return tg.send(chat, 'Neeche menu se button chunein.', { reply_markup: mainKeyboard(id) })
  }
}

// ---------- Inline Callback Buttons ----------
async function onCallback(q) {
  const id = String(q.from.id)
  const chat = q.message?.chat?.id
  await tg.call('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {})
  if (!chat || q.message.chat.type !== 'private') return
  touch(q.from)
  if (isBanned(id)) return tg.send(chat, '🚫 Aap ban hain.')
  const [act, ...rest] = String(q.data || '').split(':')
  const val = rest.join(':')
  const admin = isAdmin(id)
  const owner = isOwner(id)
  const deny = () => tg.send(chat, '🔒 Aap ko iski ijazat nahi.')

  const msgId = q.message?.message_id || null
  switch (act) {
    case 'm': return openMenu(chat, id, val || 'home', msgId)
    case 'unpairmenu': return unpairMenu(chat, id)
    case 'status': return tg.send(chat, statusText(id), { reply_markup: kb([btn('🔄 Refresh', 'status'), btn('🏠 Main Menu', 'm:home')]) })
    case 'help': return tg.send(chat, helpText(id), { reply_markup: helpKb() })
    case 'votestatus': return runTgVoteCh(chat, id, 'status')
    case 'cancel': pending.delete(id); return tg.send(chat, '❎ Cancel ho gaya.', { reply_markup: kb([btn('🏠 Main Menu', 'm:home')]) })
    case 'ask': return ask(chat, id, val)
    case 'gate': return doPair(chat, id, val, { gateOk: true })
    case 'pairqr': {
      const open = subbot.getServerList().filter((s) => s.enabled && s.max > 0 && !s.full)
      if (open.length > 1) return showServerPickerForPair(chat, id, '', 'qr')
      return doPairQr(chat, id, open[0]?.id || 0)
    }
    case 'pgo': {
      const [mode, sidStr, phone] = rest
      const sid = parseInt(sidStr, 10) || 0
      if (mode === 'qr') return doPairQr(chat, id, sid)
      return doPair(chat, id, phone, { gateOk: true, serverId: sid, skipPicker: true })
    }
    case 'claim': return ask(chat, id, 'claim')
    case 'myid': return tg.send(chat, `Aap ki Telegram ID: <code>${id}</code>`)
    case 'ping': return tg.send(chat, '🏓 Pong! Bot online hai.')
    case 'pick': return pick(chat, id, val)
    case 'sysinfo': return admin ? tg.send(chat, sysInfoText(), { reply_markup: kb([btn('🔄 Refresh', 'sysinfo'), btn('🖥 Servers', 'servers')]) }) : deny()
    case 'admpro': {
      if (!admin) return deny()
      const hub = adminProHub(id)
      return tg.send(chat, hub.text, { reply_markup: hub.reply_markup })
    }
    case 'logs': {
      if (!admin) return deny()
      const lc = liveLogsCard(val === 'err')
      return tg.send(chat, lc.text, { reply_markup: lc.reply_markup })
    }
    case 'logsexp': return admin ? exportLogsFile(chat) : deny()
    case 'logsclr': {
      if (!admin) return deny()
      try { global.__abdulLogs?.clear() } catch {}
      logAudit(id, 'CLEAR_LOGS')
      const lc = liveLogsCard(false)
      return tg.send(chat, '🧹 Logs cleared!\n\n' + lc.text, { reply_markup: lc.reply_markup })
    }
    case 'audit': {
      if (!admin) return deny()
      const ac = auditLogCard(Number(val) || 0)
      return tg.send(chat, ac.text, { reply_markup: ac.reply_markup })
    }
    case 'wabanm': {
      if (!admin) return deny()
      const m2 = waBanMenu()
      return tg.send(chat, m2.text, { reply_markup: m2.reply_markup })
    }
    case 'waunb': return admin ? handleWaUnban(chat, id, val) : deny()
    case 'premm': {
      if (!admin) return deny()
      const pm = premManagerCard()
      return tg.send(chat, pm.text, { reply_markup: pm.reply_markup })
    }
    case 'premswp': {
      if (!admin) return deny()
      try { premx.sweep() } catch {}
      logAudit(id, 'SWEEP_PREMIUM')
      const pm = premManagerCard()
      return tg.send(chat, '🧹 Expired premium swept!\n\n' + pm.text, { reply_markup: pm.reply_markup })
    }
    case 'fleet': {
      if (!admin) return deny()
      const fc = fleetControlCard()
      return tg.send(chat, fc.text, { reply_markup: fc.reply_markup })
    }
    case 'flrsall': return admin ? restartAllFleet(chat, id) : deny()
    case 'flclean': {
      if (!admin) return deny()
      let cleaned = 0
      for (const phone of Object.keys(db.pairs || {})) {
        if (!statusOf(phone) && !reserved.has(phone)) { delete db.pairs[phone]; cleaned++ }
      }
      if (cleaned) save()
      logAudit(id, 'PRUNE_STALE_PAIRS', String(cleaned))
      const fc = fleetControlCard()
      return tg.send(chat, `🧹 <b>${cleaned}</b> stale/offline pairs cleaned!\n\n${fc.text}`, { reply_markup: fc.reply_markup })
    }
    case 'flrest': {
      if (!admin) return deny()
      try { subbot.restoreAll() } catch {}
      logAudit(id, 'RESTORE_SESSIONS')
      return tg.send(chat, '🔄 Saved sessions restore trigger ho gaya hai!', { reply_markup: kb([btn('⚡ Fleet Control', 'fleet')]) })
    }
    case 'tickets': {
      if (!admin) return deny()
      const tc = ticketsCard(Number(val) || 0)
      return tg.send(chat, tc.text, { reply_markup: tc.reply_markup })
    }
    case 'tkres': {
      if (!admin) return deny()
      const tk = db.tickets.find((t) => t.id === val)
      if (tk) { tk.status = 'resolved'; tk.resolvedBy = id; save(); logAudit(id, 'RESOLVE_TICKET', val) }
      const tc = ticketsCard(0)
      return tg.send(chat, `✅ Ticket <code>#${esc(val)}</code> marked resolved!\n\n${tc.text}`, { reply_markup: tc.reply_markup })
    }
    case 'alerts': {
      if (!admin) return deny()
      const am = alertsMenu()
      return tg.send(chat, am.text, { reply_markup: am.reply_markup })
    }
    case 'altog': {
      if (!admin) return deny()
      if (['newPair', 'disconnect', 'newTgUser', 'supportTicket'].includes(val)) {
        const cur = val === 'newTgUser' ? !!db.settings.alerts[val] : db.settings.alerts[val] !== false
        db.settings.alerts[val] = !cur
        save()
        logAudit(id, 'TOGGLE_ALERT', `${val}=${!cur ? 'ON' : 'OFF'}`)
      }
      const am = alertsMenu()
      return tg.send(chat, am.text, { reply_markup: am.reply_markup })
    }
    case 'expmenu': {
      if (!admin) return deny()
      const em = exportMenu()
      return tg.send(chat, em.text, { reply_markup: em.reply_markup })
    }
    case 'exp': return admin ? sendCsvExport(chat, id, val) : deny()
    case 'wamodtog': {
      if (!admin) return deny()
      if (!global.__abdulWaMode) return tg.send(chat, '⚠️ WA Mode control available nahi.')
      const next = global.__abdulWaMode.get() === 'public' ? 'self' : 'public'
      global.__abdulWaMode.set(next)
      logAudit(id, 'WA_MODE', next.toUpperCase())
      const hub = adminProHub(id)
      return tg.send(chat, `🌐 WhatsApp Bot Mode switched to <b>${next.toUpperCase()}</b>!\n\n${hub.text}`, { reply_markup: hub.reply_markup })
    }
    case 'lkp': return admin ? lookupCard(chat, id, val) : deny()

    // ----- Server CRUD Callbacks -----
    case 'servers': {
      const s = serversScreen(id)
      return tg.send(chat, s.text, { reply_markup: s.reply_markup })
    }
    case 'srvm': {
      if (!owner) return deny()
      const c = serverManageCard(Number(val))
      return tg.send(chat, c.text, { reply_markup: c.reply_markup })
    }
    case 'srvren': return owner ? ask(chat, id, 'srvren', { serverId: Number(val) }) : deny()
    case 'srvreg': return owner ? ask(chat, id, 'srvreg', { serverId: Number(val) }) : deny()
    case 'srvslm': {
      if (!owner) return deny()
      const p2 = serverSlotPicker(Number(val))
      return tg.send(chat, p2.text, { reply_markup: p2.reply_markup })
    }
    case 'srvslc': return owner ? ask(chat, id, 'srvslc', { serverId: Number(val) }) : deny()
    case 'srvsl': {
      if (!owner) return deny()
      const [sid, sl] = rest
      try {
        const u = subbot.editServer(Number(sid), { maxSlots: Number(sl) })
        const c = serverManageCard(u.id)
        return tg.send(chat, `✅ Slots set to <b>${u.max}</b>!\n\n${c.text}`, { reply_markup: c.reply_markup })
      } catch (e) { return tg.send(chat, `❌ ${esc(e.message)}`) }
    }
    case 'srvtog': {
      if (!owner) return deny()
      const cur = subbot.getServerUsage(Number(val))
      if (!cur) return tg.send(chat, '❌ Server nahi mila.')
      const u = subbot.editServer(cur.id, { enabled: !cur.enabled })
      const c = serverManageCard(u.id)
      return tg.send(chat, `✅ Server status: <b>${u.enabled ? 'ACTIVE' : 'MAINTENANCE'}</b>\n\n${c.text}`, { reply_markup: c.reply_markup })
    }
    case 'srvrst': {
      if (!owner) return deny()
      try {
        const u = subbot.resetServerHealth(Number(val))
        const c = serverManageCard(u.id)
        return tg.send(chat, `✅ Health reset!\n\n${c.text}`, { reply_markup: c.reply_markup })
      } catch (e) { return tg.send(chat, `❌ ${esc(e.message)}`) }
    }
    case 'srvdel': {
      if (!owner) return deny()
      const srv = subbot.getServerUsage(Number(val))
      if (!srv) return tg.send(chat, '❌ Server nahi mila.')
      return tg.send(chat, `⚠️ Confirm Delete <b>#${srv.id} ${esc(srv.name)}</b>?\nActive sessions: <b>${srv.used}</b> (sab logout ho jayein ge)`, {
        reply_markup: kb([btn('🗑 Yes, Delete Permanently', `srvdel!:${srv.id}`), btn('✖️ Cancel', `srvm:${srv.id}`)])
      })
    }
    case 'srvdel!': {
      if (!owner) return deny()
      try {
        const rem = await subbot.deleteServer(Number(val))
        const s = serversScreen(id)
        return tg.send(chat, `🗑 Server <b>#${rem.id} ${esc(rem.name)}</b> delete ho gaya (${rem.disconnectedCount} sessions disconnected).\n\n${s.text}`, { reply_markup: s.reply_markup })
      } catch (e) { return tg.send(chat, `❌ ${esc(e.message)}`) }
    }

    // ----- Verify, ForceJoin, Branding Callbacks -----
    case 'vmenu': {
      if (!admin) return deny()
      const m2 = verifyMenu()
      return tg.send(chat, m2.text, { reply_markup: m2.reply_markup })
    }
    case 'vtog': {
      if (!owner) return deny()
      pairverify.setEnabled(!pairverify.isEnabled())
      const m2 = verifyMenu()
      return tg.send(chat, m2.text, { reply_markup: m2.reply_markup })
    }
    case 'vok': {
      if (!admin) return deny()
      pairverify.markVerified(val, { by: 'tg_admin' })
      const m2 = verifyMenu()
      return tg.send(chat, `✅ <code>+${esc(val)}</code> verified!\n\n${m2.text}`, { reply_markup: m2.reply_markup })
    }
    case 'fjmenu': {
      if (!owner) return deny()
      const fm = forceJoinMenu()
      return tg.send(chat, fm.text, { reply_markup: fm.reply_markup })
    }
    case 'fjtog': {
      if (!owner) return deny()
      forcejoin.setEnabled(!forcejoin.getData().enabled)
      const fm = forceJoinMenu()
      return tg.send(chat, fm.text, { reply_markup: fm.reply_markup })
    }
    case 'fjdelch': {
      if (!owner) return deny()
      forcejoin.delChannel(Number(val))
      const fm = forceJoinMenu()
      return tg.send(chat, fm.text, { reply_markup: fm.reply_markup })
    }
    case 'fjdelgc': {
      if (!owner) return deny()
      forcejoin.delGroup(Number(val))
      const fm = forceJoinMenu()
      return tg.send(chat, fm.text, { reply_markup: fm.reply_markup })
    }
    case 'brandmenu': {
      if (!owner) return deny()
      const bm = brandingMenu()
      return tg.send(chat, bm.text, { reply_markup: bm.reply_markup })
    }
    case 'br': return owner ? ask(chat, id, 'brandval', { field: val }) : deny()
    case 'analytics': return admin ? tg.send(chat, analyticsText(), { reply_markup: kb([btn('🔄 Refresh', 'analytics'), btn('📊 System Monitor', 'sysinfo')]) }) : deny()
    case 'rchstatus': return showRchStatus(chat)
    case 'pcmenu': {
      if (!owner) return deny()
      const pm = promoCodeMenu()
      return tg.send(chat, pm.text, { reply_markup: pm.reply_markup })
    }
    case 'pcq': {
      if (!owner) return deny()
      const [d, u] = rest
      return handleCreateCode(chat, `${d} ${u}`)
    }
    case 'pcdel': {
      if (!owner) return deny()
      promocode.remove(val)
      const pm = promoCodeMenu()
      return tg.send(chat, `🗑 Code <code>${esc(val)}</code> deleted.

${pm.text}`, { reply_markup: pm.reply_markup })
    }
    case 'lunv': {
      if (!admin) return deny()
      pairverify.unverify(val)
      return lookupCard(chat, id, val)
    }
    case 'mainttog': {
      if (!owner) return deny()
      const m2 = maint.toggle()
      const a = adminPanel(id)
      return tg.send(chat, `🛠 <b>Global Maintenance: ${m2.enabled ? 'ON 🔴' : 'OFF 🟢'}</b>

${a.text}`, { reply_markup: a.reply_markup })
    }

    // ----- Existing Admin & User Callbacks -----
    case 'lim': return owner ? handleInput({ chat: { id: chat }, from: q.from }, { step: 'limit', data: {} }, val) : deny()
    case 'del': return owner ? tg.send(chat, `<code>${esc(val)}</code> delete karein?`, { reply_markup: kb([btn('🗑 Haan, delete', `del!:${val}`), btn('Nahi', 'cancel')]) }) : deny()
    case 'del!': return owner ? handleInput({ chat: { id: chat }, from: q.from }, { step: 'delapi', data: {} }, val) : deny()
    case 'prem': return admin ? tg.send(chat, `💎 <code>+${esc(val)}</code> — kitne din?`, { reply_markup: kb([7, 30].map((d) => btn(`${d} din`, `prem!:${val}:${d}`)), [90, 365].map((d) => btn(`${d} din`, `prem!:${val}:${d}`))) }) : deny()
    case 'prem!': return admin ? givePremium(chat, val.replace(':', ' ')) : deny()
    case 'rep': {
      if (!admin) return deny()
      pending.set(id, { step: 'reply', data: { to: val }, at: Date.now() })
      return tg.send(chat, PROMPTS.reply, { reply_markup: cancelKb() })
    }
    case 'setpub': {
      if (!owner) return deny()
      const [name, v] = val.split(':')
      if (!apistore.setPublic(name, v === '1')) return tg.send(chat, '❌ API nahi mili.')
      return tg.send(chat, v === '1' ? `🌍 <code>.${esc(name)}</code> ab sab paired users chala sakte hain.` : `🔒 <code>.${esc(name)}</code> sirf owner ke liye.`)
    }
    case 'mkcmd': {
      if (!owner || !apistore.getKey(val)) return deny()
      let name = slugOf(val) || 'myapi1'
      if (apistore.commandTaken(name) || apistore.getEndpoint(name)) name = `${name.slice(0, 20)}api`
      return ask(chat, id, 'epurl', { name, fromKey: val })
    }
    case 'env': return owner ? envMenu(chat) : deny()
    case 'envdel': {
      if (!owner) return deny()
      if (val) return tg.send(chat, `<code>${esc(val)}</code> delete karein?`, { reply_markup: kb([btn('🗑 Haan, delete', `envdel!:${val}`), btn('Nahi', 'env')]) })
      const rows = envstore.list().slice(0, 40).map((v) => [btn(`🗑 ${v.name}`, `envdel:${v.name}`)])
      return tg.send(chat, rows.length ? '🗑 Kaunsa variable delete karna hai?' : 'List khali hai.', { reply_markup: kb(...rows, [btn('⬅️ Wapas', 'env')]) })
    }
    case 'envdel!': return owner ? tg.send(chat, envstore.remove(val) ? `🗑 <code>${esc(val)}</code> delete ho gaya. Restart karein.` : '❌ Nahi mila.', { reply_markup: kb([btn('♻️ Restart Server', 'confirm:reboot'), btn('⚙️ .env Settings', 'env')]) }) : deny()
    case 'envsave!': {
      const p = pending.get(id)
      if (!owner || p?.step !== 'envconfirm' || p.data.token !== val) return deny()
      pending.delete(id)
      return envSaved(chat, envstore.setMany(p.data.vars))
    }
    case 'mainnum': return owner ? pairMain(chat, val) : deny()
    case 'un': return confirmUnpair(chat, id, val)
    case 'un!': return doUnpair(chat, id, val)
    case 'rs': return restartOne(chat, id, val)
    case 'st': return canManage(id, val) ? tg.send(chat, `<code>+${esc(val)}</code> ${icon(statusOf(val))}`) : deny()
    case 'pl': return pairList(chat, id, Number(val) || 0)
    case 'myrestart': return restartMine(chat, id)
    case 'update': return doUpdate(chat, id)
    case 'apis': return apiList(chat, id)
    case 'run':
      pending.set(id, { step: 'run', data: { name: val }, at: Date.now() })
      return tg.send(chat, `▶️ <code>${esc(val)}</code> ke liye text bhejein.`, { reply_markup: cancelKb() })
    case 'users': return admin ? userList(chat, Number(val) || 0) : deny()
    case 'usr': return admin ? userCard(chat, id, val) : deny()
    case 'admins': return admin ? adminList(chat, id) : deny()
    case 'ban': case 'unban': return admin ? setBan(chat, id, val, act === 'ban') : deny()
    case 'bc!': {
      const p = pending.get(id)
      if (!admin || p?.step !== 'bcconfirm') return deny()
      pending.delete(id)
      return broadcast(chat, p.data.text)
    }
    case 'addadm': case 'deladm': return setAdmin(chat, id, val, act === 'addadm')
    case 'addapi': return addApiMenu(chat, id)
    case 'key': return apistore.KNOWN.includes(val) ? ask(chat, id, 'keyvalue', { name: val }) : deny()
    case 'pub': {
      if (!owner) return deny()
      const e = apistore.list().endpoints.find((x) => x.name === val)
      if (e) apistore.setPublic(val, !e.public)
      return apiList(chat, id)
    }
    case 'public': {
      if (!owner) return deny()
      db.settings.publicPair = !db.settings.publicPair
      save()
      const a = adminPanel(id)
      return tg.send(chat, a.text, { reply_markup: a.reply_markup })
    }
    case 'backup': return owner ? sendBackup(chat) : deny()
    case 'upinfo': return owner ? tg.send(chat, UPLOAD_HELP) : deny()
    case 'uphist': return owner ? updateHistory(chat) : deny()
    case 'rbask': return owner ? tg.send(chat, 'Aakhri zip update wapas karni hai?', { reply_markup: kb([btn('✅ Haan', 'rb!'), btn('✖️ Nahi', 'cancel')]) }) : deny()
    case 'rb!': return owner ? doRollback(chat) : deny()
    case 'zip!': return owner ? installZip(chat, id, val) : deny()
    case 'confirm': return owner ? tg.send(chat, 'Server restart karein?', { reply_markup: kb([btn('✅ Haan', 'reboot!'), btn('✖️ Nahi', 'cancel')]) }) : deny()
    case 'reboot!': return owner ? reboot(chat) : deny()
    case 'main!': return owner ? doPairMain(chat, val) : deny()
    default: return undefined
  }
}

async function handleUpdateObj(u) {
  if (u.message) return onMessage(u.message)
  if (u.callback_query) return onCallback(u.callback_query)
}

async function monitor() {
  for (const [phone, p] of Object.entries(db.pairs)) {
    const s = statusOf(phone)
    const was = lastState.get(phone)
    if (s?.status === 'connected') lastState.set(phone, 'connected')
    else if (!s && was === 'connected') {
      forgetPair(phone)
      const text = `⚠️ <code>+${phone}</code> logout/disconnect ho gaya. 📲 Pair Code button se dobara jorein.`
      const targets = db.settings?.alerts?.disconnect === false ? [String(p.chat)] : [...new Set([String(p.chat), ...ownerIds()])]
      for (const to of targets) await tg.send(to, text).catch(() => {})
    }
  }
  for (const [k, v] of pending) if (Date.now() - v.at > PENDING_MS) pending.delete(k)
}

let pollGen = 0
let lastPollOk = Date.now()

async function poll() {
  const gen = ++pollGen
  lastPollOk = Date.now()
  // Always clear stale webhook & stuck pending updates before polling to prevent 409 / silent stall
  try {
    await tg.call('deleteWebhook', { drop_pending_updates: true })
  } catch (e) {
    console.log('[TELEGRAM] deleteWebhook notice:', e.message)
  }

  while (running && gen === pollGen) {
    try {
      const updates = await tg.call('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, { timeout: 35000 })
      lastPollOk = Date.now()
      for (const u of updates) {
        offset = u.update_id + 1
        Promise.resolve(handleUpdateObj(u)).catch((e) => console.log('[TELEGRAM] handler:', e.stack || e.message))
      }
    } catch (e) {
      if (e.code === 401 || e.code === 404) {
        console.log('[TELEGRAM] ❌ TELEGRAM_BOT_TOKEN ghalat hai. Bot band.')
        running = false
        break
      }
      lastPollOk = Date.now()
      if (e.code === 409) {
        console.log('[TELEGRAM] ⚠️ 409 Conflict: Same token kahin aur (purana deploy/Termux) chal raha hai — retrying in 4s...')
        await tg.call('deleteWebhook', { drop_pending_updates: false }).catch(() => {})
      } else {
        console.log('[TELEGRAM] poll error:', e.message)
      }
      await new Promise((r) => setTimeout(r, e.retryAfter ? e.retryAfter * 1000 : 4000))
    }
  }
}

function start() {
  const token = getBotToken()
  if (!token) { console.log('[TELEGRAM] Off (TELEGRAM_BOT_TOKEN set nahi hai).'); return false }
  if (running) return true
  running = true
  tg = createClient(token)
  if (!ownerIds().length) {
    claimCode = crypto.randomBytes(4).toString('hex').toUpperCase()
    console.log(`[TELEGRAM] Owner banne ke liye bot ko private mein Start dabayein, phir 🔑 Owner Claim button aur ye code bhejein: ${claimCode}`)
  }
  tg.call('setMyCommands', {
    commands: [
      { command: 'start', description: 'All-Buttons Menu Hub kholein' },
      { command: 'menu', description: 'Interactive Button Menu' },
      { command: 'pair', description: 'WhatsApp pair code banayein' },
      { command: 'pairqr', description: 'QR image se pair karein' },
      { command: 'servers', description: 'Live servers & slots (0-50)' },
      { command: 'rch', description: 'All-Engine Channel React' },
      { command: 'redeem', description: 'VIP Promo Code claim karein' },
      { command: 'status', description: 'Bot status dekhein' },
      { command: 'admin', description: 'Admin control panel' }
    ]
  }).catch((e) => console.log('[TELEGRAM]', e.message))

  const t = setInterval(() => monitor().catch(() => {}), 30000)
  t.unref?.()

  const ready = () => tg.call('getMe').then(async (me) => {
    global.__abdulTgOk = true
    console.log(`[TELEGRAM] ✅ Connected: @${me?.username || 'bot'} — Telegram mein /start bhej kar test karein.`)
    setTimeout(() => { patcher.confirm(); sendReport().catch((e) => console.log('[TELEGRAM]', e.message)) }, Number(process.env.UPDATE_CONFIRM_MS) || 45000).unref?.()
  }).catch(() => { if (running) setTimeout(ready, 10000).unref?.() })
  ready()

  poll().catch((e) => console.log('[TELEGRAM] poll crash:', e.stack || e.message))
  // Watchdog: agar polling 90s se atki hui ho to loop dobara chalayein
  const wd = setInterval(() => {
    if (running && Date.now() - lastPollOk > 90000) {
      console.log('[TELEGRAM] Polling atak gayi thi — dobara start ho rahi hai.')
      poll().catch((e) => console.log('[TELEGRAM] poll crash:', e.stack || e.message))
    }
  }, 30000)
  wd.unref?.()
  process.once('SIGINT', () => { running = false })
  process.once('SIGTERM', () => { running = false })
  console.log('[TELEGRAM] ✅ Abdul MD Telegram Control Bot v7 chal raha hai.')
  return true
}

const stop = () => { running = false }

// Called by lib/pairverify.js the instant Owner's WhatsApp auto-verifies a paired user
async function notifyVerified(phone) {
  try {
    if (!tg || !running) return false
    const p = config.toDigits(phone)
    const rec = db.pairs[p]
    if (!rec?.chat) return false
    await tg.send(rec.chat, [
      `🎉 <b>NUMBER VERIFIED &amp; BOT UNLOCKED!</b>`,
      `📱 <code>+${p}</code>`,
      '',
      'Owner ne aap ka WhatsApp number auto-verify kar diya hai.',
      'Ab aap WhatsApp par <code>.menu</code> likh kar tamam commands use kar sakte hain! 🚀'
    ].join('\n'))
    return true
  } catch {
    return false
  }
}

// Called when ANY new user pairs a device (Main Bot or Sub-Bot) — sends exact WhatsApp Name + full details to Telegram Owner(s)
async function notifyNewPair({
  phone,
  name,
  lid = '',
  platform = '',
  serverId = '',
  serverName = '',
  slotsUsed = 0,
  slotsMax = 0,
  totalUsers = 0,
  source = 'Pair Portal / Telegram',
  verified = false,
  isMain = false,
  forceNotify = false
} = {}) {
  try {
    const p = config.toDigits(phone)
    if (!p) return false
    if (!forceNotify && db.settings?.alerts?.newPair === false) return false
    if (!forceNotify && db.notifiedPairs && db.notifiedPairs[p]) return false

    const recipients = [...new Set([...ownerIds(), ...db.admins])]
    if (!recipients.length) {
      console.log('[TELEGRAM] notifyNewPair skipped: TELEGRAM_OWNER_ID set nahi hai.')
      return false
    }

    let client = tg
    if (!client) {
      const token = getBotToken()
      if (!token) return false
      client = createClient(token)
    }

    const isBiz = String(platform || '').toLowerCase().startsWith('smb')
    const appType = isBiz ? 'WhatsApp Business' : 'WhatsApp Messenger'
    const pairedAt = new Date().toLocaleString('en-PK', {
      timeZone: 'Asia/Karachi',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    })
    const waName = String(name || '').trim() || 'Not Set on WhatsApp'
    const pairMeta = db.pairs[p]
    const tgLinked = pairMeta?.tgId ? label(pairMeta.tgId) : 'Web / Direct Pair'
    const srvText = isMain
      ? 'Main Bot'
      : `${serverName || `Server ${serverId}`} (${slotsUsed}/${slotsMax})`

    const text = [
      `🔔 <b>NEW DEVICE PAIRED — ${esc(config.botName)}</b>`,
      `━━━━━━━━━━━━━━━━━━━━`,
      `👤 <b>WhatsApp Name:</b> ${esc(waName)}`,
      `📱 <b>Number:</b> <code>+${esc(p)}</code>`,
      `🆔 <b>JID:</b> <code>${esc(p)}@s.whatsapp.net</code>`,
      lid ? `🔐 <b>LID:</b> <code>${esc(lid)}</code>` : null,
      `💼 <b>WhatsApp Type:</b> ${esc(appType)}`,
      `🕒 <b>Paired At (PKT):</b> ${esc(pairedAt)}`,
      `🖥 <b>Server / Slot:</b> ${esc(srvText)}`,
      `🌐 <b>Pair Method:</b> ${esc(source)}`,
      `📨 <b>Telegram User:</b> ${tgLinked}`,
      `✅ <b>Verified:</b> ${verified ? 'Yes' : 'Pending'}`,
      `👥 <b>Total Active Users:</b> ${esc(totalUsers)}`,
      `━━━━━━━━━━━━━━━━━━━━`
    ].filter(Boolean).join('\n')

    const pairActionKb = kb(
      [btn('🔍 Dossier', `lkp:${p}`), !verified ? btn('✅ Verify Now', `vok:${p}`) : btn('💎 Give Prem', `prem:${p}`)],
      [btn('👢 Kick / Unpair', `un:${p}`), btn('🔨 WA Ban', 'ask:waban')]
    )
    let sentAny = false
    for (const chatId of recipients) {
      try {
        await client.send(chatId, text, { reply_markup: pairActionKb })
        sentAny = true
      } catch (e) {
        console.log('[TELEGRAM] notifyNewPair send failed:', e.message)
      }
    }
    if (sentAny) {
      if (!db.notifiedPairs) db.notifiedPairs = {}
      db.notifiedPairs[p] = { name: waName, pairedAt, appType, serverId, source }
      save()
    }
    return sentAny
  } catch (e) {
    console.log('[TELEGRAM] notifyNewPair error:', e.message)
    return false
  }
}

module.exports = { start, stop, forgetPair, notifyVerified, notifyNewPair, _store: store, _monitor: monitor }
