// cr: Abdul MD
// lib/tg/client.js — Resilient Telegram Bot API client (Node fetch, auto-fallback for keyboard fields, photo & edit support)
'use strict'

const https = require('https')
const http = require('http')
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))

function httpsJsonIPv4(urlStr, payloadObj, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    try {
      const u = new URL(urlStr)
      const mod = u.protocol === 'http:' ? http : https
      const body = Buffer.from(JSON.stringify(payloadObj || {}), 'utf8')
      const req = mod.request(
        {
          hostname: u.hostname,
          port: u.port || (u.protocol === 'http:' ? 80 : 443),
          path: u.pathname + u.search,
          method: 'POST',
          family: 4,
          timeout: timeoutMs,
          headers: {
            'content-type': 'application/json',
            'content-length': body.length
          }
        },
        (res) => {
          const chunks = []
          res.on('data', (c) => chunks.push(c))
          res.on('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
            } catch (e) {
              reject(new Error(`Invalid JSON (HTTP ${res.statusCode})`))
            }
          })
        }
      )
      req.on('timeout', () => { req.destroy(new Error('IPv4 HTTPS timeout')) })
      req.on('error', reject)
      req.write(body)
      req.end()
    } catch (e) {
      reject(e)
    }
  })
}

function stripUnsafeMarkup(markup) {
  if (!markup || typeof markup !== 'object') return markup
  const copy = JSON.parse(JSON.stringify(markup))
  if (Array.isArray(copy.keyboard)) {
    copy.keyboard = copy.keyboard.map((row) =>
      row.map((btn) => {
        const clean = { text: String(btn?.text ?? btn) }
        return clean
      })
    )
  }
  if (Array.isArray(copy.inline_keyboard)) {
    copy.inline_keyboard = copy.inline_keyboard
      .map((row) =>
        row
          .map((btn) => {
            if (!btn || typeof btn !== 'object') return null
            const clean = { text: String(btn.text || 'Button') }
            if (btn.callback_data) clean.callback_data = String(btn.callback_data).slice(0, 64)
            else if (btn.url) clean.url = String(btn.url)
            else return null // drop unsupported copy_text etc. on fallback retry
            return clean
          })
          .filter(Boolean)
      )
      .filter((r) => r.length > 0)
  }
  return copy
}

function createClient(token, base = process.env.TELEGRAM_API_URL || 'https://api.telegram.org') {
  const scrub = (s) => String(s || '').split(token).join('<token>')

  async function call(method, params = {}, { timeout = 30000, file } = {}) {
    let init
    if (file) {
      const form = new FormData()
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined) form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
      }
      form.append(file.field, new Blob([file.buffer], { type: file.type || 'application/octet-stream' }), file.name)
      init = { method: 'POST', body: form }
    } else {
      init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params) }
    }
    let data
    let lastErr = null
    const endpoint = `${base.replace(/\/+$/, '')}/bot${token}/${method}`
    for (let attempt = 0; attempt < 3 && !data; attempt++) {
      try {
        if (!file && attempt > 0) {
          data = await httpsJsonIPv4(endpoint, params, timeout)
        } else {
          const res = await fetch(endpoint, { ...init, signal: AbortSignal.timeout(timeout) })
          data = await res.json()
        }
      } catch (e) {
        lastErr = e
        if (!file && method === 'getUpdates') {
          try {
            data = await httpsJsonIPv4(endpoint, params, timeout)
            break
          } catch (e2) {
            lastErr = e2
            break
          }
        }
        if (file) break
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)))
      }
    }
    if (!data) {
      const cause = lastErr?.cause?.code || lastErr?.cause?.message || ''
      throw Object.assign(new Error(scrub(`${method}: ${lastErr?.message || 'no response'}${cause ? ' (' + cause + ')' : ''}`)), { code: 0 })
    }
    if (!data.ok) {
      throw Object.assign(new Error(scrub(`${method}: ${data.description}`)), {
        code: data.error_code,
        retryAfter: data.parameters?.retry_after
      })
    }
    return data.result
  }

  async function send(chatId, html, extra = {}) {
    const payload = {
      chat_id: chatId,
      text: String(html ?? '').slice(0, 4096),
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...extra
    }
    try {
      return await call('sendMessage', payload)
    } catch (err) {
      // Auto-retry cleanly if Telegram rejected keyboard fields or link_preview_options
      if (err.code === 400) {
        const retry = { ...payload }
        delete retry.link_preview_options
        retry.disable_web_page_preview = true
        if (retry.reply_markup) retry.reply_markup = stripUnsafeMarkup(retry.reply_markup)
        try {
          return await call('sendMessage', retry)
        } catch (err2) {
          // Final fallback without parse_mode in case of malformed HTML
          if (err2.code === 400 && retry.parse_mode) {
            delete retry.parse_mode
            return await call('sendMessage', retry)
          }
          throw err2
        }
      }
      throw err
    }
  }

  async function edit(chatId, messageId, html, extra = {}) {
    const payload = {
      chat_id: chatId,
      message_id: messageId,
      text: String(html ?? '').slice(0, 4096),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...extra
    }
    try {
      return await call('editMessageText', payload)
    } catch (err) {
      if (err.code === 400 && payload.reply_markup) {
        payload.reply_markup = stripUnsafeMarkup(payload.reply_markup)
        return await call('editMessageText', payload).catch(() => send(chatId, html, { reply_markup: payload.reply_markup }))
      }
      throw err
    }
  }

  async function sendPhoto(chatId, buffer, caption = '', extra = {}) {
    return call(
      'sendPhoto',
      { chat_id: chatId, caption: String(caption || '').slice(0, 1024), parse_mode: 'HTML', ...extra },
      { timeout: 60000, file: { field: 'photo', buffer, type: 'image/png', name: 'abdulmd-qr.png' } }
    )
  }

  async function download(fileId, maxBytes) {
    const info = await call('getFile', { file_id: fileId })
    try {
      const res = await fetch(`${base.replace(/\/+$/, '')}/file/bot${token}/${info.file_path}`, { signal: AbortSignal.timeout(120000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > maxBytes) throw new Error('file bohot badi hai')
      return buf
    } catch (e) {
      throw new Error(scrub(`File download nakaam: ${e.message}`))
    }
  }

  return { call, send, edit, sendPhoto, download }
}

module.exports = { createClient, esc }
