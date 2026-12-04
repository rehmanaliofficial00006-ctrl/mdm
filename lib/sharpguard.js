// cr: Abdul MD
// lib/sharpguard.js — "sharp" ka native libvips (libvips-cpp.so.42) na milne par bot crash na ho.
// Agar sharp load ho jaye to wohi use hota hai; warna jimp par mabni halka fallback mil jata hai
// (resize / jpeg / png / metadata / toBuffer / raw) taake QR + Pair Code + thumbnails kaam karte rahein.
'use strict'

const Module = require('module')

let fallback = null
let warned = false
let installed = false

const SHARP_ERR = /sharp|libvips|ERR_DLOPEN_FAILED|linux-x64|linuxmusl|cannot open shared object|Could not load/i

function buildFallback() {
  const Jimp = require('jimp')

  const toJimp = async (input, opts) => {
    if (opts && opts.create) {
      const { width, height, background } = opts.create
      let color = 0x00000000
      if (background && typeof background === 'object') {
        const { r = 0, g = 0, b = 0, alpha = 1 } = background
        color = Jimp.rgbaToInt(r, g, b, Math.round((alpha <= 1 ? alpha : alpha / 255) * 255))
      }
      return new Jimp(width, height, color)
    }
    if (input && input.data && input.info) {
      // raw pixel input
      const { width, height, channels = 4 } = input.info
      const img = new Jimp(width, height)
      const src = input.data
      for (let i = 0, p = 0; i < width * height; i++) {
        img.bitmap.data[i * 4] = src[p++]
        img.bitmap.data[i * 4 + 1] = src[p++]
        img.bitmap.data[i * 4 + 2] = src[p++]
        img.bitmap.data[i * 4 + 3] = channels === 4 ? src[p++] : 255
      }
      return img
    }
    return Jimp.read(input)
  }

  class SharpLite {
    constructor(input, opts) {
      this._input = input
      this._opts = opts || {}
      this._ops = []
      this._format = null
      this._quality = 80
      this._raw = false
      this._alpha = true
    }
    clone() {
      const c = new SharpLite(this._input, this._opts)
      c._ops = this._ops.slice()
      c._format = this._format
      c._quality = this._quality
      c._raw = this._raw
      c._alpha = this._alpha
      return c
    }
    resize(w, h, o) {
      if (w && typeof w === 'object') { o = w; h = w.height; w = w.width }
      this._ops.push(['resize', w || null, h || null, o || {}])
      return this
    }
    rotate(deg) { this._ops.push(['rotate', typeof deg === 'number' ? deg : 0]); return this }
    flip() { this._ops.push(['flip']); return this }
    flop() { this._ops.push(['flop']); return this }
    grayscale() { this._ops.push(['gray']); return this }
    greyscale() { return this.grayscale() }
    blur(s) { this._ops.push(['blur', Math.max(1, Math.round(s || 3))]); return this }
    extract({ left = 0, top = 0, width, height } = {}) { this._ops.push(['crop', left, top, width, height]); return this }
    removeAlpha() { this._alpha = false; return this }
    ensureAlpha() { this._alpha = true; return this }
    raw() { this._raw = true; return this }
    jpeg(o) { this._format = 'jpeg'; if (o && o.quality) this._quality = o.quality; return this }
    png() { this._format = 'png'; return this }
    webp(o) { this._format = 'png'; if (o && o.quality) this._quality = o.quality; return this } // jimp webp nahi banata
    toFormat(f, o) { return /jpe?g/i.test(f) ? this.jpeg(o) : this.png() }
    composite() { return this } // fallback mein overlay skip (base image wapas milti hai)
    withMetadata() { return this }
    rotateAuto() { return this }

    async _render() {
      const img = await toJimp(this._input, this._opts)
      for (const op of this._ops) {
        if (op[0] === 'resize') {
          const [, w, h, o] = op
          const W = w || Jimp.AUTO
          const H = h || Jimp.AUTO
          if (w && h && o.fit === 'contain') img.contain(w, h)
          else if (w && h && (o.fit === 'inside' || o.fit === 'outside')) img.scaleToFit(w, h)
          else if (w && h && o.fit === 'fill') img.resize(w, h)
          else if (w && h) img.cover(w, h)
          else img.resize(W, H)
        } else if (op[0] === 'rotate') img.rotate(op[1])
        else if (op[0] === 'flip') img.flip(false, true)
        else if (op[0] === 'flop') img.flip(true, false)
        else if (op[0] === 'gray') img.greyscale()
        else if (op[0] === 'blur') img.blur(op[1])
        else if (op[0] === 'crop') img.crop(op[1], op[2], op[3] || img.bitmap.width - op[1], op[4] || img.bitmap.height - op[2])
      }
      return img
    }

    async toBuffer(options) {
      const img = await this._render()
      let data
      let channels = 4
      if (this._raw) {
        const rgba = img.bitmap.data
        if (this._alpha) data = Buffer.from(rgba)
        else {
          channels = 3
          data = Buffer.alloc(img.bitmap.width * img.bitmap.height * 3)
          for (let i = 0, j = 0; i < rgba.length; i += 4) { data[j++] = rgba[i]; data[j++] = rgba[i + 1]; data[j++] = rgba[i + 2] }
        }
      } else if (this._format === 'jpeg') {
        img.quality(this._quality)
        data = await img.getBufferAsync(Jimp.MIME_JPEG)
      } else {
        data = await img.getBufferAsync(Jimp.MIME_PNG)
      }
      if (options && options.resolveWithObject) {
        return { data, info: { width: img.bitmap.width, height: img.bitmap.height, channels, format: this._raw ? 'raw' : (this._format || 'png'), size: data.length } }
      }
      return data
    }

    async toFile(file) {
      const fs = require('fs')
      const data = await this.toBuffer()
      await fs.promises.writeFile(file, data)
      return { format: this._format || 'png', size: data.length }
    }

    async metadata() {
      const img = await toJimp(this._input, this._opts)
      return { width: img.bitmap.width, height: img.bitmap.height, format: String(img.getExtension() || 'png'), channels: 4, hasAlpha: true }
    }

    async stats() { return { isOpaque: true, dominant: { r: 0, g: 0, b: 0 }, channels: [] } }
  }

  const sharp = function sharp(input, opts) { return new SharpLite(input, opts) }
  sharp.isFallback = true
  sharp.versions = { vips: 'jimp-fallback' }
  sharp.format = {}
  sharp.cache = () => sharp
  sharp.concurrency = () => 1
  sharp.simd = () => false
  sharp.default = sharp
  return sharp
}

const ESM_CJS_ERR = /ERR_REQUIRE_ESM|ERR_PACKAGE_PATH_NOT_EXPORTED|No "exports" main defined|Must use import to load ES Module|cannot be required/i

function magicDetectBuffer(buf) {
  if (!buf || buf.length < 4) return null
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf)
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' }
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: 'png', mime: 'image/png' }
  if (b.slice(0, 4).toString('ascii') === 'GIF8') return { ext: 'gif', mime: 'image/gif' }
  if (b.length >= 12 && b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP') return { ext: 'webp', mime: 'image/webp' }
  if (b.length >= 12 && b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WAVE') return { ext: 'wav', mime: 'audio/wav' }
  if (b.slice(0, 4).toString('ascii') === '%PDF') return { ext: 'pdf', mime: 'application/pdf' }
  if (b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07)) return { ext: 'zip', mime: 'application/zip' }
  if (b[0] === 0x1f && b[1] === 0x8b) return { ext: 'gz', mime: 'application/gzip' }
  if (b.slice(0, 4).toString('ascii') === 'OggS') return { ext: 'ogg', mime: 'audio/ogg' }
  if (b.slice(0, 3).toString('ascii') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { ext: 'mp3', mime: 'audio/mpeg' }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { ext: 'webm', mime: 'video/webm' }
  if (b.length >= 12 && b.slice(4, 8).toString('ascii') === 'ftyp') {
    const brand = b.slice(8, 12).toString('ascii')
    if (brand.startsWith('M4A') || brand.startsWith('M4B')) return { ext: 'm4a', mime: 'audio/mp4' }
    return { ext: 'mp4', mime: 'video/mp4' }
  }
  return null
}

let fileTypeShim = null
function buildFileTypeShim() {
  if (fileTypeShim) return fileTypeShim
  let esmPromise = null
  const loadEsm = () => (esmPromise ||= import('file-type').catch(() => null))
  async function fileTypeFromBuffer(input) {
    try {
      const ft = await loadEsm()
      const fn = ft && (ft.fileTypeFromBuffer || ft.fromBuffer || ft.default?.fileTypeFromBuffer)
      if (typeof fn === 'function') {
        const res = await fn(input)
        if (res) return res
      }
    } catch {}
    return magicDetectBuffer(input)
  }
  async function fileTypeFromFile(filePath) {
    try {
      const ft = await loadEsm()
      const fn = ft && (ft.fileTypeFromFile || ft.fromFile)
      if (typeof fn === 'function') return await fn(filePath)
    } catch {}
    try {
      const fs = require('fs')
      const fd = fs.openSync(filePath, 'r')
      const buf = Buffer.alloc(4100)
      const n = fs.readSync(fd, buf, 0, 4100, 0)
      fs.closeSync(fd)
      return magicDetectBuffer(buf.slice(0, n))
    } catch {
      return null
    }
  }
  fileTypeShim = {
    fileTypeFromBuffer,
    fromBuffer: fileTypeFromBuffer,
    fileTypeFromFile,
    fromFile: fileTypeFromFile,
    fileTypeFromStream: async () => null
  }
  fileTypeShim.default = fileTypeShim
  return fileTypeShim
}

let chalkShim = null
function buildChalkShim() {
  if (chalkShim) return chalkShim
  const ANSI = {
    reset: [0, 0], bold: [1, 22], dim: [2, 22], italic: [3, 23], underline: [4, 24], inverse: [7, 27],
    black: [30, 39], red: [31, 39], green: [32, 39], yellow: [33, 39], blue: [34, 39], magenta: [35, 39], cyan: [36, 39], white: [37, 39],
    gray: [90, 39], grey: [90, 39], blackBright: [90, 39], redBright: [91, 39], greenBright: [92, 39], yellowBright: [93, 39],
    blueBright: [94, 39], magentaBright: [95, 39], cyanBright: [96, 39], whiteBright: [97, 39],
    bgBlack: [40, 49], bgRed: [41, 49], bgGreen: [42, 49], bgYellow: [43, 49], bgBlue: [44, 49], bgMagenta: [45, 49], bgCyan: [46, 49], bgWhite: [47, 49]
  }
  const make = (codes = []) => {
    const fn = (...args) => {
      const txt = args.map((a) => (a === undefined || a === null ? '' : String(a))).join(' ')
      if (!codes.length) return txt
      const open = codes.map((c) => `\x1b[${c[0]}m`).join('')
      const close = codes.slice().reverse().map((c) => `\x1b[${c[1]}m`).join('')
      return open + txt + close
    }
    return new Proxy(fn, {
      get(target, prop) {
        if (prop === 'default') return chalkShim || proxy
        if (prop === 'level') return 3
        if (prop === 'hex' || prop === 'bgHex' || prop === 'rgb' || prop === 'bgRgb' || prop === 'keyword' || prop === 'ansi256') {
          return () => make(codes)
        }
        if (typeof prop === 'string' && ANSI[prop]) return make([...codes, ANSI[prop]])
        if (prop in target) return target[prop]
        return make(codes)
      }
    })
  }
  const proxy = make([])
  chalkShim = proxy
  return chalkShim
}

let translateShim = null
function buildTranslateShim() {
  if (translateShim) return translateShim
  let esmPromise = null
  const fn = async function translateCompat(text, opts) {
    esmPromise ||= import('translate').catch(() => null)
    const mod = await esmPromise
    const real = mod && (mod.default || mod)
    if (typeof real === 'function') return real(text, opts)
    return String(text || '')
  }
  fn.default = fn
  translateShim = fn
  return translateShim
}

let gradientShim = null
function buildGradientShim() {
  if (gradientShim) return gradientShim
  const makeGrad = () => {
    const fn = (str) => String(str ?? '')
    fn.multiline = (str) => String(str ?? '')
    return fn
  }
  const grad = function gradientCompat() { return makeGrad() }
  for (const preset of ['atlas', 'cristal', 'teen', 'mind', 'morning', 'vice', 'passion', 'fruit', 'instagram', 'retro', 'summer', 'rainbow', 'pastel']) {
    grad[preset] = makeGrad()
  }
  grad.default = grad
  gradientShim = grad
  return gradientShim
}

let kyzzCanvasShim = null
function buildKyzzCanvasShim() {
  if (kyzzCanvasShim) return kyzzCanvasShim
  const escSvg = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  async function renderSvgToBuffer(svg, format = 'png') {
    const sharp = require('sharp')
    const inst = sharp(Buffer.from(String(svg), 'utf8'))
    return /jpe?g/i.test(String(format)) ? inst.jpeg({ quality: 90 }).toBuffer() : inst.png().toBuffer()
  }
  class KyzzCanvasLite {
    constructor(width = 900, height = 540) {
      this.width = Number(width) || 900
      this.height = Number(height) || 540
      this.layers = []
    }
    bg(color = '#ffffff') {
      this.layers.push(`<rect x="0" y="0" width="${this.width}" height="${this.height}" fill="${escSvg(color)}"/>`)
      return this
    }
    rect(x, y, w, h, opts = {}) {
      const fill = opts.fill || 'none'
      const stroke = opts.stroke || 'none'
      const sw = opts.strokeWidth || 0
      const rx = opts.radius || opts.rx || 0
      this.layers.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${escSvg(fill)}" stroke="${escSvg(stroke)}" stroke-width="${sw}"/>`)
      return this
    }
    box(x, y, w, h, opts = {}) { return this.rect(x, y, w, h, opts) }
    svg(svgStr, opts = {}) {
      const x = opts.x || 0
      const y = opts.y || 0
      const w = opts.width || ''
      const h = opts.height || ''
      const inner = String(svgStr || '').replace(/<\?xml[^>]*\?>/gi, '')
      this.layers.push(`<g transform="translate(${x},${y})">${w && h ? `<svg width="${w}" height="${h}">${inner}</svg>` : inner}</g>`)
      return this
    }
    image(buf, opts = {}) {
      if (!buf || !Buffer.isBuffer(buf)) return this
      const x = opts.x || 0
      const y = opts.y || 0
      const w = opts.width || 100
      const h = opts.height || 100
      const mime = (buf[0] === 0xff && buf[1] === 0xd8) ? 'image/jpeg' : 'image/png'
      const b64 = buf.toString('base64')
      const r = opts.radius || 0
      if (r > 0) {
        const cid = 'clip_' + this.layers.length
        this.layers.push(`<defs><clipPath id="${cid}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/></clipPath></defs><image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})" href="data:${mime};base64,${b64}"/>`)
      } else {
        this.layers.push(`<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" href="data:${mime};base64,${b64}"/>`)
      }
      return this
    }
    text(str, opts = {}) {
      const x = opts.x ?? 0
      const y = (opts.y ?? 0) + (Number(opts.size || opts.fontSize || 20) * 0.85)
      const size = Number(opts.size || opts.fontSize || 20)
      const fill = opts.color || opts.fill || '#000000'
      const weight = opts.weight || opts.fontWeight || 'bold'
      const align = opts.align === 'center' ? 'middle' : opts.align === 'right' ? 'end' : 'start'
      this.layers.push(`<text x="${x}" y="${y}" font-family="DejaVu Sans, sans-serif" font-size="${size}" font-weight="${escSvg(weight)}" fill="${escSvg(fill)}" text-anchor="${align}">${escSvg(str)}</text>`)
      return this
    }
    async render(format = 'png') {
      const fullSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${this.height}" viewBox="0 0 ${this.width} ${this.height}">${this.layers.join('')}</svg>`
      return renderSvgToBuffer(fullSvg, format)
    }
  }
  kyzzCanvasShim = {
    Canvas: KyzzCanvasLite,
    fonts: { google: async () => {}, load: async () => {} },
    renderSvgToBuffer
  }
  kyzzCanvasShim.default = kyzzCanvasShim
  return kyzzCanvasShim
}

function install() {
  if (installed) return
  installed = true
  const origLoad = Module._load
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'gradient-string') {
      try {
        const mod = origLoad.apply(this, arguments)
        if (typeof mod === 'function') return mod
        if (mod && typeof mod.default === 'function') return mod.default
        return buildGradientShim()
      } catch (e) {
        if (ESM_CJS_ERR.test(String((e && e.message) || e)) || /Cannot find module/i.test(String(e && e.message))) return buildGradientShim()
        throw e
      }
    }
    if (request === 'canvas') {
      try {
        return origLoad.apply(this, arguments)
      } catch (e) {
        try { return origLoad.call(this, '@napi-rs/canvas', parent, isMain) } catch { throw e }
      }
    }
    if (request === 'kyzz-canvas') {
      try {
        return origLoad.apply(this, arguments)
      } catch {
        return buildKyzzCanvasShim()
      }
    }
    if (request === 'file-type') {
      try {
        const mod = origLoad.apply(this, arguments)
        if (mod && (typeof mod.fileTypeFromBuffer === 'function' || typeof mod.fromBuffer === 'function')) {
          if (!mod.fileTypeFromBuffer) mod.fileTypeFromBuffer = mod.fromBuffer
          if (!mod.fromBuffer) mod.fromBuffer = mod.fileTypeFromBuffer
          return mod
        }
        return buildFileTypeShim()
      } catch (e) {
        if (ESM_CJS_ERR.test(String((e && e.message) || e))) return buildFileTypeShim()
        throw e
      }
    }
    if (request === 'node-fetch') {
      try {
        const mod = origLoad.apply(this, arguments)
        if (typeof mod === 'function') return mod
        return require('./fetchcompat.js')
      } catch (e) {
        if (ESM_CJS_ERR.test(String((e && e.message) || e))) return require('./fetchcompat.js')
        throw e
      }
    }
    if (request === 'chalk') {
      try {
        const mod = origLoad.apply(this, arguments)
        if (mod && typeof mod.red === 'function') return mod
        if (mod && mod.default && typeof mod.default.red === 'function') return mod.default
        return buildChalkShim()
      } catch (e) {
        if (ESM_CJS_ERR.test(String((e && e.message) || e))) return buildChalkShim()
        throw e
      }
    }
    if (request === 'translate') {
      try {
        const mod = origLoad.apply(this, arguments)
        if (typeof mod === 'function') return mod
        if (mod && typeof mod.default === 'function') return mod.default
        return buildTranslateShim()
      } catch (e) {
        if (ESM_CJS_ERR.test(String((e && e.message) || e))) return buildTranslateShim()
        throw e
      }
    }
    if (request !== 'sharp') return origLoad.apply(this, arguments)
    try {
      return origLoad.apply(this, arguments)
    } catch (e) {
      if (!SHARP_ERR.test(String((e && e.message) || e))) throw e
      if (!fallback) fallback = buildFallback()
      if (!warned) {
        warned = true
        console.log('[SHARP] Native sharp/libvips load nahi hua — jimp fallback active hai (QR + Pair Code chalte rahenge). Fix: Dockerfile mein libvips42 install karein.')
      }
      return fallback
    }
  }
}

module.exports = { install, buildFallback }
