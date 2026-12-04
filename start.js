// cr: Abdul MD
// Entry point: pehle Telegram se aayi updates lagayein, phir bot chalayein
'use strict'
require('./lib/penv.js')
let patcher = null
try {
  patcher = require('./lib/patcher.js')
  patcher.boot()
} catch (e) {
  console.log('[UPDATE]', e.message)
}
// Update shuda files dobara fresh load hon
for (const k of Object.keys(require.cache)) {
  if (k.startsWith(__dirname) && k !== __filename && !k.includes('node_modules') && !k.endsWith('patcher.js')) delete require.cache[k]
}
patcher?.watchHealth()
require('./bot.js')
