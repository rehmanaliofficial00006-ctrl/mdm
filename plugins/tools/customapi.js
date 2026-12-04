// cr: Abdul MD
// .api <naam> <sawal> — Telegram se add ki hui custom APIs WhatsApp par chalayein
'use strict'
const apistore = require('../../lib/apistore.js')

module.exports = {
  name: 'customapi',
  command: ['api', 'myapi', 'apilist'],
  category: 'tools',
  desc: 'Owner ki add ki hui custom APIs chalayein',
  usage: '<naam> <text>',
  run: async ({ sock, msg, from, args, command, isOwner, prefix, reply }) => {
    const name = command === 'apilist' ? '' : args[0]
    if (!name) {
      const eps = apistore.list().endpoints.filter((e) => isOwner || e.public)
      if (!eps.length) return reply('Abhi koi API add nahi hui.')
      return reply(`🧩 *Meri APIs*\n${eps.map((e) => `• ${prefix}${e.name} <text>`).join('\n')}`)
    }
    return require('../../lib/apicommands.js').execute(name, args.slice(1).join(' '), { sock, msg, from, isOwner, reply })
  }
}
