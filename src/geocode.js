// Readable addresses for the dashboard, from free OpenStreetMap Nominatim reverse geocoding.
// - at most 1 request per second (one queue for the whole page)
// - results cached in memory and in this browser (localStorage); never saved to Firestore
// - on failure the caller shows the coordinates
import { useEffect, useSyncExternalStore } from 'react'

const URL_BASE = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=en&zoom=16'
export const GAP_MS = 1200 // a little over 1 s between requests (Nominatim policy: max 1/s)
const TIMEOUT_MS = 8000
const STORE_KEY = 'kural_addr_cache_v1'
const STORE_MAX = 300

const cache = new Map() // key → { status: 'loading' | 'ok' | 'error', text }
const listeners = new Set()
const queue = []
let running = false
let lastAt = 0
let fetchImpl = (...a) => fetch(...a)
let sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** for tests only */
export function _setTestHooks({ fetch: f, sleep: s, reset } = {}) {
  if (f) fetchImpl = f
  if (s) sleep = s
  if (reset) {
    cache.clear()
    queue.length = 0
    running = false
    lastAt = 0
  }
}

export const keyOf = (lat, lng) => `${Number(lat).toFixed(4)},${Number(lng).toFixed(4)}`
export const coordsText = (lat, lng) => `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`

/** Nominatim jsonv2 → "Gandhi Nagar, Erode, Tamil Nadu" */
export function formatAddress(j) {
  const a = (j && j.address) || {}
  const local =
    a.neighbourhood || a.suburb || a.quarter || a.residential || a.hamlet || a.village || a.road || ''
  const town =
    [a.city, a.town, a.village, a.municipality, a.city_district, a.county, a.state_district].find((t) => t && t !== local) || ''
  const parts = []
  for (const p of [local, town, a.state]) {
    const t = String(p || '').trim()
    if (t && !parts.includes(t)) parts.push(t)
  }
  if (parts.length >= 2) return parts.join(', ')
  const dn = String((j && j.display_name) || '').split(',').map((s) => s.trim()).filter(Boolean)
  const short = dn.filter((s) => !/^\d{6}$/.test(s) && s !== 'India').slice(0, 3)
  return short.length ? short.join(', ') : parts.join(', ')
}

// ---- browser cache ----
function loadStore() {
  try {
    const obj = JSON.parse(localStorage.getItem(STORE_KEY) || '{}')
    for (const [k, text] of Object.entries(obj)) if (typeof text === 'string') cache.set(k, { status: 'ok', text })
  } catch {
    /* no storage */
  }
}
function saveStore() {
  try {
    const ok = [...cache].filter(([, v]) => v.status === 'ok').slice(-STORE_MAX)
    localStorage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(ok.map(([k, v]) => [k, v.text]))))
  } catch {
    /* full or blocked: memory cache still works */
  }
}
if (typeof localStorage !== 'undefined') loadStore()

function set(key, entry) {
  cache.set(key, entry)
  listeners.forEach((fn) => fn(key))
}

async function lookup(lat, lng) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('offline')
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const t = setTimeout(() => ctrl?.abort(), TIMEOUT_MS)
  try {
    const res = await fetchImpl(`${URL_BASE}&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}`, {
      signal: ctrl?.signal,
      headers: { Accept: 'application/json' }
    })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const j = await res.json()
    if (j.error) throw new Error(j.error)
    const text = formatAddress(j)
    if (!text) throw new Error('empty')
    return text
  } finally {
    clearTimeout(t)
  }
}

async function run() {
  if (running) return
  running = true
  try {
    while (queue.length) {
      const { key, lat, lng } = queue.shift()
      const wait = lastAt + GAP_MS - Date.now()
      if (wait > 0) await sleep(wait)
      lastAt = Date.now()
      try {
        set(key, { status: 'ok', text: await lookup(lat, lng) })
        saveStore()
      } catch {
        set(key, { status: 'error', text: coordsText(lat, lng) }) // memory only: a reload tries again
      }
    }
  } finally {
    running = false
  }
}

/** Ask for an address (no-op if cached or already queued). */
export function requestAddress(lat, lng) {
  if (typeof lat !== 'number' || typeof lng !== 'number' || !isFinite(lat) || !isFinite(lng)) return
  const key = keyOf(lat, lng)
  if (cache.has(key)) return
  cache.set(key, { status: 'loading', text: '' })
  queue.push({ key, lat, lng })
  run()
}

/** Current entry for a location, or null. */
export function getAddress(lat, lng) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return null
  return cache.get(keyOf(lat, lng)) || null
}

export function subscribeAddresses(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** React hook: { status, text } for a location ({lat, lng}) or null when there is no location. */
export function useAddress(location) {
  const lat = location && typeof location.lat === 'number' ? location.lat : null
  const lng = location && typeof location.lng === 'number' ? location.lng : null
  useEffect(() => {
    if (lat !== null && lng !== null) requestAddress(lat, lng)
  }, [lat, lng])
  const entry = useSyncExternalStore(subscribeAddresses, () => (lat === null ? null : getAddress(lat, lng)))
  if (lat === null || lng === null) return null
  return entry || { status: 'loading', text: '' }
}
