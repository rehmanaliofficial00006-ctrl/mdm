// cr: Abdul MD
// lib/apicommands.js — Telegram se add ki hui har custom API WhatsApp par apni command ban jati hai (.naam text)
// Restart ki zaroorat nahi: har message par apis.json se resolve hoti hai.
'use strict'
const apistore = require('./apistore.js')

async function execute(name, query, { sock, msg, from, isOwner, reply }) {
  try {
    const r = await apistore.call(name, query, { allowPrivate: isOwner })
    if (r.kind === 'text') return reply(r.text)
    const content = r.kind === 'image' ? { image: r.buffer }
      : r.kind === 'video' ? { video: r.buffer }
      : r.kind === 'audio' ? { audio: r.buffer, mimetype: r.type }
      : { document: r.buffer, mimetype: r.type || 'application/octet-stream', fileName: `${name}.bin` }
    return await sock.sendMessage(from, content, { quoted: msg })
  } catch (e) {
    return reply('❌ ' + e.message)
  }
}

function resolve(command) {
  const name = apistore.normEndpointName(command)
  const e = name && apistore.getEndpoint(name)
  if (!e) return null
  return {
    name,
    command: [name],
    category: 'info',
    desc: `Custom API: ${name}`,
    run: async (ctx) => {
      let query = ctx.text
      if (!query) { try { query = require('./utils.js').getQuotedText(ctx.msg) } catch {} }
      if (!query && e.url.includes('{q}')) return ctx.reply(`Istemal: *${ctx.prefix}${name} <text>*`)
      return execute(name, query, ctx)
    }
  }
}

module.exports = { resolve, execute }
