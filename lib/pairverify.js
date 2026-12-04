// cr: Abdul MD
// lib/pairverify.js — Enhanced Pre-Use Number Verification Gate + Smart Redirect + Owner Auto-Verify Engine
// Features:
// - Blocks unverified sub-bot commands & passive hooks until verified
// - Sends clickable Owner Redirect Link with pre-filled HMAC-tagged VERIFY message
// - Instant Owner WhatsApp Auto-Verify (with ✅ react, LID+Phone binding, anti-spoof, already-verified reply)
// - Offline Main-Bot Fallback (verifies if sub-bot sends valid VERIFY directly to Owner's JID while Main Bot is offline)
// - Instant Telegram & Sub-Bot Unlock Notifications + Smart Anti-Spam Cooldown
'use strict'

const crypto = require('crypto')
const config = require('../config.js')
const owners = require('./owners.js')
const st = require('./jstore.js').open('pairverify', {
  enabled: true,
  verified: {},
  pending: {},
  lids: {},
  publicOrigin: '',
  secret: ''
})

// Ensure persistent HMAC secret for anti-spoof verification tags
if (!st.data.secret) {
  st.data.secret = crypto.randomBytes(16).toString('hex')
  st.flush()
}

const PAIR_PROMPT_COOLDOWN_MS = 3 * 60 * 1000
const CMD_PROMPT_COOLDOWN_MS = 6 * 1000
const RECENT_REPLY_DEDUPE_MS = 15 * 1000

const lastPairPromptSent = new Map()
const lastCmdPromptSent = new Map()
const recentVerifyReplies = new Map()

function cleanDigits(raw) {
  return config.toDigits(raw)
}

function isEnabled() {
  return st.data.enabled !== false
}

function setEnabled(val) {
  st.data.enabled = !!val
  st.flush()
  return st.data.enabled
}

function getOwnerVerifyNumber() {
  return cleanDigits(process.env.OWNER_NUMBER || config.OWNER_NUMBER || global.OWNER_NUMBER || '923079908206') || '923079908206'
}

function getPublicOrigin() {
  const candidates = [
    process.env.PAIR_SITE_URL,
    process.env.PUBLIC_URL,
    process.env.RAILWAY_STATIC_URL
  ]
  for (const raw of candidates) {
    const u = String(raw || '').trim().replace(/\/+$/, '')
    if (/^https?:\/\//i.test(u)) return u
  }
  const rwDomain = String(process.env.RAILWAY_PUBLIC_DOMAIN || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  if (rwDomain) return `https://${rwDomain}`
  const saved = String(st.data.publicOrigin || '').trim().replace(/\/+$/, '')
  if (/^https?:\/\//i.test(saved)) return saved
  return ''
}

function rememberOriginFromReq(req) {
  try {
    const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim()
    if (!host || /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(host)) return
    const proto = String(req?.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim().toLowerCase()
    const origin = `${proto === 'http' ? 'http' : 'https'}://${host}`
    if (st.data.publicOrigin !== origin) {
      st.data.publicOrigin = origin
      st.save()
    }
  } catch {}
}

// Short 4-char deterministic HMAC tag for a phone number (allows secure @lid-only verification & blocks spoofing)
function makeVerifyTag(phone) {
  const p = cleanDigits(phone)
  if (!p) return ''
  return crypto
    .createHmac('sha256', String(st.data.secret || 'abdul-md-verify'))
    .update(p)
    .digest('hex')
    .slice(0, 4)
    .toUpperCase()
}

function isValidTag(phone, tag) {
  const expected = makeVerifyTag(phone)
  const got = String(tag || '').replace(/^#/, '').trim().toUpperCase()
  return !!(expected && got && expected === got)
}

function buildPrefillText(phone) {
  const p = cleanDigits(phone)
  if (p && p.length >= 10 && p.length <= 15) {
    const tag = makeVerifyTag(p)
    return `VERIFY ${p} #${tag}`
  }
  return 'VERIFY'
}

function getWaRedirectUrl(phone) {
  const ownerNum = getOwnerVerifyNumber()
  const prefill = buildPrefillText(phone)
  return `https://wa.me/${ownerNum}?text=${encodeURIComponent(prefill)}`
}

function getWaDeepLink(phone) {
  const ownerNum = getOwnerVerifyNumber()
  const prefill = buildPrefillText(phone)
  return `whatsapp://send?phone=${ownerNum}&text=${encodeURIComponent(prefill)}`
}

function getVerifyLink(phone) {
  const origin = getPublicOrigin()
  const ownerSlug = 's' + getOwnerVerifyNumber()
  const p = cleanDigits(phone)
  if (origin) {
    return (p && p.length >= 10 && p.length <= 15) ? `${origin}/${ownerSlug}/${p}` : `${origin}/${ownerSlug}`
  }
  return getWaRedirectUrl(p)
}

function isVerified(phoneOrJid, lidOrJid) {
  if (!isEnabled()) return true
  const p = cleanDigits(phoneOrJid)
  const l = cleanDigits(lidOrJid)

  // Owner is always verified
  if (p && (p === getOwnerVerifyNumber() || owners.isOwner(p))) return true
  if (l && owners.isOwner(l)) return true

  if (!st.data.verified) st.data.verified = {}
  if (!st.data.lids) st.data.lids = {}

  if (p && st.data.verified[p]) return true
  if (l && st.data.verified[l]) return true
  if (l && st.data.lids[l] && st.data.verified[st.data.lids[l]]) return true
  if (p && st.data.lids[p] && st.data.verified[st.data.lids[p]]) return true
  return false
}

function registerPending(phoneOrJid, meta = {}) {
  const p = cleanDigits(phoneOrJid)
  if (!p || isVerified(p, meta.lid)) return false
  if (!st.data.pending) st.data.pending = {}
  if (!st.data.lids) st.data.lids = {}
  const lid = cleanDigits(meta.lid)
  if (lid && lid !== p) st.data.lids[lid] = p
  const prev = st.data.pending[p] || {}
  st.data.pending[p] = {
    pairedAt: prev.pairedAt || Date.now(),
    updatedAt: Date.now(),
    serverId: meta.serverId || prev.serverId || 1,
    lid: lid || prev.lid || ''
  }
  st.save()
  return true
}

function notifyAllChannelsVerified(phone) {
  const p = cleanDigits(phone)
  if (!p) return
  // 1) Notify Telegram user (if paired via Telegram)
  try {
    const tgMod = require('./tg/index.js')
    if (typeof tgMod.notifyVerified === 'function') {
      tgMod.notifyVerified(p).catch(() => {})
    }
  } catch {}
}

function markVerified(phoneOrJid, meta = {}) {
  const p = cleanDigits(phoneOrJid)
  const lid = cleanDigits(meta.lid)
  if (!p && !lid) return null
  if (!st.data.verified) st.data.verified = {}
  if (!st.data.pending) st.data.pending = {}
  if (!st.data.lids) st.data.lids = {}

  const now = Date.now()
  const primary = p || st.data.lids[lid] || lid
  const wasAlready = !!st.data.verified[primary]
  const entry = {
    at: now,
    by: meta.by || 'wa_verify',
    lid: lid || (st.data.pending[primary]?.lid) || ''
  }
  st.data.verified[primary] = entry
  if (lid) {
    st.data.lids[lid] = primary
    st.data.verified[lid] = { at: now, by: entry.by, phone: primary }
  }
  if (entry.lid && entry.lid !== lid) {
    st.data.lids[entry.lid] = primary
    st.data.verified[entry.lid] = { at: now, by: entry.by, phone: primary }
  }
  delete st.data.pending[primary]
  if (lid) delete st.data.pending[lid]
  st.flush()
  console.log(`[PAIRVERIFY] ✅ Verified +${config.maskPhone(primary)} (by=${entry.by}, wasAlready=${wasAlready})`)
  if (!wasAlready) notifyAllChannelsVerified(primary)
  return primary
}

function unverify(phoneOrJid) {
  const p = cleanDigits(phoneOrJid)
  if (!p) return false
  if (!st.data.verified) st.data.verified = {}
  const rec = st.data.verified[p]
  delete st.data.verified[p]
  if (rec?.lid) delete st.data.verified[rec.lid]
  if (st.data.lids) {
    for (const [k, v] of Object.entries(st.data.lids)) {
      if (v === p) delete st.data.verified[k]
    }
  }
  st.flush()
  return !!rec
}

function canSendCmdPrompt(chatKey) {
  const now = Date.now()
  const prev = lastCmdPromptSent.get(chatKey) || 0
  if (now - prev < CMD_PROMPT_COOLDOWN_MS) return false
  lastCmdPromptSent.set(chatKey, now)
  if (lastCmdPromptSent.size > 1000) {
    for (const [k, t] of lastCmdPromptSent) if (now - t > 60000) lastCmdPromptSent.delete(k)
  }
  return true
}

function buildPromptMessage(phone) {
  const ownerNum = getOwnerVerifyNumber()
  const link = getVerifyLink(phone)
  const waDirect = getWaRedirectUrl(phone)
  const botName = config.botName || 'Abdul MD'
  const showDirect = link !== waDirect
  return [
    `🔐 *PEHLE NUMBER VERIFY KAREIN — ${botName.toUpperCase()}*`,
    '',
    '⚠️ Bot ki koi bhi command use karne se pehle apna WhatsApp number verify karna zaroori hai!',
    '',
    '╭───「 ✅ *VERIFICATION STEPS* 」───╮',
    '│ 1️⃣ Neeche diye gaye Owner redirect link par click karein:',
    `│ 👉 ${link}`,
    '│',
    `│ 2️⃣ Owner ki WhatsApp chat (+${ownerNum}) khule gi`,
    '│    aur *VERIFY* message pehle se likha hoga — bas *Send* kar dein.',
    '│ 3️⃣ Owner ka bot aap ko *auto-verify* kar ke reply dega,',
    `│    aur foran aap ka bot unlock ho jayega! 🚀`,
    '╰──────────────────────────────────╯',
    '',
    `🔗 *Owner Redirect Link:*\n${link}`,
    ...(showDirect ? ['', `💬 *Direct WhatsApp Link:*\n${waDirect}`] : []),
    '',
    `📱 *Owner Number:* +${ownerNum}`
  ].join('\n')
}

function buildVerifiedReply(phone, { already = false } = {}) {
  const botName = config.botName || 'Abdul MD'
  const displayNum = (phone && phone.length >= 10 && phone.length <= 15) ? `+${phone}` : 'Your WhatsApp'
  if (already) {
    return [
      '✅ *NUMBER PEHLE SE VERIFIED HAI!*',
      '',
      `📱 *Number:* ${displayNum}`,
      `🔓 *Status:* Verified & Active`,
      `🤖 *Bot:* ${botName}`,
      '',
      `Aap ka bot pehle se unlock hai — ab apni chat mein *${config.prefix || '.'}menu* bhej kar tamam commands use karein! 🚀`
    ].join('\n')
  }
  return [
    '✅ *YOUR NUMBER HAS BEEN VERIFIED!*',
    '',
    '╭───「 🎉 *AUTO-VERIFICATION COMPLETE* 」───╮',
    `│ 📱 *Number* : ${displayNum}`,
    '│ 🔓 *Status* : Verified & Unlocked',
    `│ 🤖 *Bot*    : ${botName}`,
    '╰──────────────────────────────────────────╯',
    '',
    'Mubarak ho! Owner bot ne aap ka WhatsApp number automatically verify kar diya hai.',
    `Ab aap apne paired bot par *${config.prefix || '.'}menu* bhej kar tamam commands use kar sakte hain! 🚀`
  ].join('\n')
}

async function sendPairPromptOnce(subSock, phone, lid, serverId) {
  try {
    if (!isEnabled()) return false
    const p = cleanDigits(phone || subSock?.user?.id)
    const l = cleanDigits(lid || subSock?.user?.lid)
    if (!p || isVerified(p, l)) return false

    registerPending(p, { serverId, lid: l })

    const now = Date.now()
    const prevSent = lastPairPromptSent.get(p) || 0
    if ((now - prevSent) < PAIR_PROMPT_COOLDOWN_MS) return false
    lastPairPromptSent.set(p, now)

    const targetJid = `${p}@s.whatsapp.net`
    const text = buildPromptMessage(p)
    const sendFn = (typeof subSock.__rawSend === 'function')
      ? subSock.__rawSend
      : (typeof subSock.sendMessage === 'function' ? subSock.sendMessage.bind(subSock) : null)
    if (!sendFn) return false

    setTimeout(async () => {
      try {
        if (isVerified(p, l)) return
        await sendFn(targetJid, { text })
        console.log(`[PAIRVERIFY] Sent initial verification prompt to +${config.maskPhone(p)} (Server ${serverId || 1})`)
      } catch (err) {
        console.log(`[PAIRVERIFY] Prompt send warning (+${config.maskPhone(p)}): ${err?.message || err}`)
      }
    }, 2500)
    return true
  } catch {
    return false
  }
}

function parseVerifyIntent(body) {
  const text = String(body || '').trim()
  if (!text || text.length > 260) return null
  // Avoid clashing with RPG ".verify Name.Age" registration format
  if (/^[./!#]\s*verify\s+[a-z]+\.\d+/i.test(text)) return null
  // Must contain verify / varify / verfy / verification keyword
  if (!/\b(?:verify|varify|verfy|verifiy|verification)\b/i.test(text)) return null

  const numHit = text.match(/(?:\+?\d[\d\s\-()]{8,18}\d)/)
  let explicitPhone = ''
  if (numHit) {
    const d = cleanDigits(numHit[0])
    if (d.length >= 10 && d.length <= 15) explicitPhone = d
  }
  const tagHit = text.match(/#([A-Fa-f0-9]{4})\b/)
  const tag = tagHit ? tagHit[1].toUpperCase() : ''
  return { matched: true, explicitPhone, tag }
}

function extractSenderIdentity(msg, from, sender) {
  const k = msg?.key || {}
  const jidCandidates = [k.senderPn, k.remoteJidAlt, k.participantPn, k.participantAlt, k.participant_pn, sender, from].filter(Boolean)
  let senderPhone = ''
  let senderLid = ''
  for (const j of jidCandidates) {
    const s = String(j)
    if (s.endsWith('@lid')) {
      if (!senderLid) senderLid = cleanDigits(s)
    } else {
      const d = cleanDigits(s)
      if (d.length >= 10 && d.length <= 15 && !senderPhone) senderPhone = d
    }
  }
  return { senderPhone, senderLid }
}

function dedupeReply(key) {
  const now = Date.now()
  const prev = recentVerifyReplies.get(key) || 0
  if (now - prev < RECENT_REPLY_DEDUPE_MS) return true
  recentVerifyReplies.set(key, now)
  if (recentVerifyReplies.size > 500) {
    for (const [k, t] of recentVerifyReplies) if (now - t > 60000) recentVerifyReplies.delete(k)
  }
  return false
}

// Primary Auto-Verify: Runs on Owner's Main Bot (OWNER_NUMBER) for incoming private chats
async function handleIncomingVerification(sock, msg, { from, sender, body }) {
  try {
    if (!body || !from || from.endsWith('@g.us') || msg?.key?.fromMe) return false
    const intent = parseVerifyIntent(body)
    if (!intent) return false

    const { senderPhone, senderLid } = extractSenderIdentity(msg, from, sender)

    // Anti-spoof: allow explicitPhone ONLY if (a) it matches senderPhone, (b) HMAC tag is valid, or (c) senderPhone is hidden (@lid-only) and number is pending
    let trustedExplicit = ''
    if (intent.explicitPhone) {
      const matchesSender = !!(senderPhone && senderPhone === intent.explicitPhone)
      const validHmac = isValidTag(intent.explicitPhone, intent.tag)
      const isPendingLidFallback = !senderPhone && !!(st.data.pending && st.data.pending[intent.explicitPhone])
      if (matchesSender || validHmac || isPendingLidFallback) {
        trustedExplicit = intent.explicitPhone
      }
    }

    const primaryPhone = trustedExplicit || senderPhone || (senderLid && st.data.lids?.[senderLid]) || ''
    const dedupeKey = primaryPhone || senderLid || from
    if (dedupeReply('in_' + dedupeKey)) return true

    const already = isEnabled() && (
      (primaryPhone && st.data.verified?.[primaryPhone]) ||
      (!primaryPhone && senderLid && st.data.verified?.[senderLid])
    )

    if (primaryPhone) {
      markVerified(primaryPhone, { lid: senderLid, by: intent.tag ? 'wa_verify_link' : 'wa_verify' })
    }
    if (senderPhone && senderPhone !== primaryPhone) {
      markVerified(senderPhone, { lid: senderLid, by: 'wa_verify' })
    }
    if (!primaryPhone && senderLid) {
      markVerified(senderLid, { lid: senderLid, by: 'wa_verify_lid' })
    }

    const sendFn = (typeof sock.__rawSend === 'function')
      ? sock.__rawSend
      : sock.sendMessage.bind(sock)

    // Quick ✅ reaction + instant confirmation reply from Owner's WhatsApp
    if (msg?.key) {
      sendFn(from, { react: { text: '✅', key: msg.key } }).catch(() => {})
    }
    const replyText = buildVerifiedReply(primaryPhone || senderPhone, { already: !!already })
    await sendFn(from, { text: replyText }, { quoted: msg })
    return true
  } catch (err) {
    console.log('[PAIRVERIFY] Incoming verification error:', err?.message || err)
    return false
  }
}

// Offline Main-Bot Safety Fallback:
// If Owner's Main Bot is temporarily disconnected/restarting when a paired user sends their VERIFY link message
// directly to Owner's WhatsApp number, their sub-bot detects the outgoing message to OWNER_NUMBER and auto-verifies them.
async function handleOutgoingToOwnerVerification(subSock, msg, { from, body }) {
  try {
    if (!isEnabled() || !body || !from || from.endsWith('@g.us') || !msg?.key?.fromMe) return false
    // Only use fallback when Owner's Main Bot is NOT currently connected (avoid duplicate replies when Main Bot is online!)
    if ((global.__mainPairState || {}).status === 'connected') return false

    const targetDigits = cleanDigits(from)
    const ownerNum = getOwnerVerifyNumber()
    const isSentToOwner = (targetDigits === ownerNum) || owners.isOwner(from)
    if (!isSentToOwner) return false

    const intent = parseVerifyIntent(body)
    if (!intent) return false

    const subPhone = cleanDigits(subSock?.user?.id || subSock?.__abdulSubPhone || '')
    const subLid = cleanDigits(subSock?.user?.lid || '')
    if (!subPhone || isVerified(subPhone, subLid)) return false

    // Verify only their OWN paired number (or valid HMAC tag)
    if (intent.explicitPhone && intent.explicitPhone !== subPhone && !isValidTag(intent.explicitPhone, intent.tag)) {
      return false
    }
    if (dedupeReply('out_' + subPhone)) return false

    markVerified(subPhone, { lid: subLid, by: 'wa_verify_fallback' })

    // Send confirmation to the user's own self-chat ("Message Yourself")
    const selfJid = `${subPhone}@s.whatsapp.net`
    const sendFn = (typeof subSock.__rawSend === 'function') ? subSock.__rawSend : subSock.sendMessage.bind(subSock)
    await sendFn(selfJid, { text: buildVerifiedReply(subPhone) }).catch(() => {})
    return true
  } catch (err) {
    console.log('[PAIRVERIFY] Fallback verification warning:', err?.message || err)
    return false
  }
}

function listStats() {
  const verifiedObj = st.data.verified || {}
  const pendingObj = st.data.pending || {}
  const verifiedPhones = Object.entries(verifiedObj)
    .filter(([k, v]) => !v?.phone && k.length >= 10)
    .map(([phone, v]) => ({ phone, at: v.at || 0, by: v.by || 'wa_verify' }))
    .sort((a, b) => b.at - a.at)
  const pendingPhones = Object.entries(pendingObj)
    .map(([phone, v]) => ({ phone, pairedAt: v.pairedAt || 0, serverId: v.serverId || 1 }))
    .sort((a, b) => b.pairedAt - a.pairedAt)
  return {
    enabled: isEnabled(),
    ownerNumber: getOwnerVerifyNumber(),
    verifyLink: getVerifyLink(''),
    verifiedCount: verifiedPhones.length,
    pendingCount: pendingPhones.length,
    verified: verifiedPhones,
    pending: pendingPhones
  }
}

module.exports = {
  isEnabled,
  setEnabled,
  getOwnerVerifyNumber,
  getPublicOrigin,
  rememberOriginFromReq,
  makeVerifyTag,
  isValidTag,
  buildPrefillText,
  getWaRedirectUrl,
  getWaDeepLink,
  getVerifyLink,
  isVerified,
  registerPending,
  markVerified,
  unverify,
  canSendCmdPrompt,
  buildPromptMessage,
  buildVerifiedReply,
  sendPairPromptOnce,
  handleIncomingVerification,
  handleOutgoingToOwnerVerification,
  listStats
}
