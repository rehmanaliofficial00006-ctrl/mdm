// cr: Abdul MD
// plugins/tools/smartutils.js — Live Currency Converter (.pkr/.pkrrate/.currate/.fxconvert) + Password (.genpass) + Hash (.hashgen)
'use strict'
const crypto = require('crypto')
const axios = require('axios')

module.exports = {
  name: 'smartutils',
  command: ['pkrrate', 'currate', 'fxconvert', 'pkr', 'genpass', 'hashgen'],
  category: 'tools',
  emoji: '💱',
  plain: true,
  desc: 'Live Currency Converter (USD/PKR/SAR/AED/GBP/EUR), Strong Password Generator (.genpass) aur Crypto Hasher (.hashgen)',
  usage: '<amount> <FROM> <TO> | [length] | <md5|sha256|sha512> <text>',
  run: async ({ command, args, prefix, reply }) => {
    const p = prefix || '.'
    const cmd = String(command || '').toLowerCase()

    // 1) SECURE PASSWORD GENERATOR
    if (cmd === 'genpass') {
      const len = Math.max(8, Math.min(64, parseInt(args[0], 10) || 16))
      const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-+='
      const bytes = crypto.randomBytes(len)
      let pass = ''
      for (let i = 0; i < len; i++) pass += charset[bytes[i] % charset.length]
      return reply([
        '╭───「 🔐 *STRONG PASSWORD GENERATOR* 」───╮',
        `│ 📏 *Length*   : ${len} chars`,
        `│ 🔑 *Password* : \`${pass}\``,
        '╰────────────────────────────────────────╯'
      ].join('\n'))
    }

    // 2) CRYPTO HASH GENERATOR
    if (cmd === 'hashgen') {
      const algoRaw = String(args[0] || '').toLowerCase()
      const allowed = ['md5', 'sha1', 'sha256', 'sha512']
      const algo = allowed.includes(algoRaw) ? algoRaw : 'sha256'
      const data = allowed.includes(algoRaw) ? args.slice(1).join(' ').trim() : args.join(' ').trim()
      if (!data) {
        return reply(`🔐 Format: *${p}hashgen <md5|sha256|sha512> <text>*\nMisaal: *${p}hashgen sha256 AbdulMD*`)
      }
      const digest = crypto.createHash(algo).update(data).digest('hex')
      return reply(`🔐 *${algo.toUpperCase()} HASH*\n\n\`${digest}\``)
    }

    // 3) LIVE CURRENCY CONVERTER (open.er-api.com — free, no key needed)
    let amount = 1
    let fromCur = 'USD'
    let toCur = 'PKR'
    if (args.length === 1 && /^\d+(\.\d+)?$/.test(args[0])) {
      amount = parseFloat(args[0])
    } else if (args.length === 1 && /^[A-Za-z]{3}$/.test(args[0])) {
      fromCur = args[0].toUpperCase()
      toCur = 'PKR'
    } else if (args.length === 2) {
      if (/^\d+(\.\d+)?$/.test(args[0])) {
        amount = parseFloat(args[0])
        fromCur = args[1].toUpperCase()
        toCur = fromCur === 'PKR' ? 'USD' : 'PKR'
      } else {
        fromCur = args[0].toUpperCase()
        toCur = args[1].toUpperCase()
      }
    } else if (args.length >= 3) {
      amount = parseFloat(args[0]) || 1
      fromCur = args[1].toUpperCase()
      toCur = args[2].toUpperCase()
    }

    if (!/^[A-Z]{3}$/.test(fromCur) || !/^[A-Z]{3}$/.test(toCur)) {
      return reply(`💱 Format: *${p}pkr 100 USD* ya *${p}currate 500 SAR PKR*\nPopular: USD, PKR, SAR, AED, GBP, EUR, CAD, INR`)
    }

    try {
      const { data } = await axios.get(`https://open.er-api.com/v6/latest/${fromCur}`, { timeout: 12000 })
      const rate = data?.rates?.[toCur]
      if (!rate) return reply(`❌ Currency code "${toCur}" nahi mila.`)
      const converted = amount * rate
      const quickList = ['USD', 'SAR', 'AED', 'GBP', 'EUR'].filter((c) => c !== fromCur && data.rates?.[c])
      const extraLines = fromCur === 'PKR'
        ? []
        : quickList.slice(0, 4).map((c) => `│ • 1 ${fromCur} = ${data.rates[c].toFixed(3)} ${c}`)

      return reply([
        '╭───「 💱 *LIVE EXCHANGE RATE* 」───╮',
        `│ 💰 *Input*  : ${amount.toLocaleString()} ${fromCur}`,
        `│ ✅ *Result* : *${converted.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${toCur}*`,
        `│ 📈 *Rate*   : 1 ${fromCur} = ${rate.toFixed(4)} ${toCur}`,
        ...(extraLines.length ? ['├──────────────────────────────────┤', ...extraLines] : []),
        '╰──────────────────────────────────╯'
      ].join('\n'))
    } catch (e) {
      return reply(`❌ Exchange rate fetch fail: ${e.message}`)
    }
  }
}
