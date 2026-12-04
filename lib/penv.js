// cr: Abdul MD
// lib/penv.js — Pterodactyl / VPS ke liye: .env file padhta hai aur panel ka SERVER_PORT as PORT use karta hai.
// Panel ke Startup tab mein jo variable set hon wo hamesha .env se upar rehte hain.
'use strict'
const fs = require('fs')
const path = require('path')

// sharp/libvips na mile to bhi crash na ho (jimp fallback) — sab se pehle install hona zaroori hai
try { require('./sharpguard.js').install() } catch (e) { console.log('[SHARPGUARD]', e.message) }

try {
  const file = path.join(__dirname, '..', '.env')
  if (fs.existsSync(file)) {
    for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const i = line.indexOf('=')
      if (i < 1) continue
      const k = line.slice(0, i).trim()
      let v = line.slice(i + 1).trim()
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
      if (v !== '' && process.env[k] === undefined) process.env[k] = v
    }
  }
} catch {}
if (!process.env.PORT && process.env.SERVER_PORT) process.env.PORT = process.env.SERVER_PORT

// Railway Volume link + Telegram/owner se add ki hui API keys (settings.js se pehle load hona zaroori)
try { require('./datadir.js').setup() } catch (e) { console.log('[DATADIR]', e.message) }
try { require('./envstore.js').applyAll() } catch (e) { console.log('[ENVSTORE]', e.message) }
try { require('./apistore.js').applyAll() } catch (e) { console.log('[APISTORE]', e.message) }
