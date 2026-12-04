// cr: Abdul MD
// lib/quicknotes.js — Personal Persistent Quick Notes per WhatsApp User
'use strict'
const config = require('../config.js')
const st = require('./jstore.js').open('quicknotes', { users: {} })

if (!st.data.users || typeof st.data.users !== 'object') {
  st.data.users = {}
  st.flush()
}

const MAX_NOTES = 30
const uid = (j) => config.toDigits(j) || String(j || '').split('@')[0]
const normKey = (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, '_').slice(0, 32)

function saveNote(sender, title, content) {
  const u = uid(sender)
  const k = normKey(title)
  const body = String(content || '').trim()
  if (!k) throw new Error('Note title zaroori hai.')
  if (!body || body.length > 2000) throw new Error('Note text 1 se 2000 characters ka hona chahiye.')
  if (!st.data.users[u]) st.data.users[u] = {}
  if (!st.data.users[u][k] && Object.keys(st.data.users[u]).length >= MAX_NOTES) {
    throw new Error(`Max ${MAX_NOTES} notes per user allowed hain. Purana note delete karein.`)
  }
  st.data.users[u][k] = { title: String(title).trim().slice(0, 32), content: body, updatedAt: Date.now() }
  st.flush()
  return st.data.users[u][k]
}

function getNote(sender, title) {
  const u = uid(sender)
  const k = normKey(title)
  return st.data.users[u]?.[k] || null
}

function listNotes(sender) {
  const u = uid(sender)
  return Object.entries(st.data.users[u] || {})
    .map(([key, v]) => ({ key, ...v }))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
}

function deleteNote(sender, title) {
  const u = uid(sender)
  const k = normKey(title)
  if (!st.data.users[u]?.[k]) return false
  delete st.data.users[u][k]
  st.flush()
  return true
}

module.exports = { saveNote, getNote, listNotes, deleteNote }
