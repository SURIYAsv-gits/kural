// KURAL SMS format (Level 2: phone signal but no internet). Used by the victim phone (build)
// and the control room dashboard (parse). Plain ASCII except the free-text message.
//
//   KURAL SOS <shortId> | <lat>,<lng> | <people>p | <needs> | <phone> | <message>
//   KURAL SOS mxv1k9qa-8oy1g | 13.08270,80.27070 | 3p | WC | 9876543210 | thanni varudhu
//
// shortId = the SOS id "SOS-<ms>-<rand>" with <ms> written in base 36 (shorter). "-" = empty field.
// needs: W water rising, I injury, E elderly, C child, F need food.

export const SMS_MAX = 160
export const NEED_CODES = { water: 'W', injury: 'I', elderly: 'E', child: 'C', food: 'F' }
const CODE_TO_NEED = Object.fromEntries(Object.entries(NEED_CODES).map(([k, v]) => [v, k]))

/** "SOS-1797315091406-8oy1g" → "mxv1k9qa-8oy1g" */
export function shortId(id) {
  const m = /^SOS-(\d{10,})-([a-z0-9]+)$/i.exec(String(id || ''))
  return m ? `${Number(m[1]).toString(36)}-${m[2].toLowerCase()}` : String(id || '')
}

/** "mxv1k9qa-8oy1g" (or a full id) → { id: "SOS-1797315091406-8oy1g", ms } or null */
export function expandId(s) {
  const t = String(s || '').trim()
  let m = /^SOS-(\d{10,})-([a-z0-9]{1,12})$/i.exec(t)
  if (m) return { id: `SOS-${m[1]}-${m[2].toLowerCase()}`, ms: Number(m[1]) }
  m = /^([0-9a-z]{6,10})-([0-9a-z]{1,12})$/i.exec(t)
  if (!m) return null
  const ms = parseInt(m[1].toLowerCase(), 36)
  if (!(ms > Date.UTC(2024, 0, 1) && ms < Date.UTC(2100, 0, 1))) return null
  return { id: `SOS-${ms}-${m[2].toLowerCase()}`, ms }
}

const clean = (s) => String(s || '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim()

/** Build the SMS text from a local SOS { id, location, people, needs, phone, message }. */
export function buildSmsText(sos, max = SMS_MAX) {
  const loc = sos.location && typeof sos.location.lat === 'number'
    ? `${sos.location.lat.toFixed(5)},${sos.location.lng.toFixed(5)}`
    : '-'
  const needs = (sos.needs || []).map((n) => NEED_CODES[n]).filter(Boolean).join('') || '-'
  const head = `KURAL SOS ${shortId(sos.id)} | ${loc} | ${sos.people || 1}p | ${needs} | ${sos.phone || '-'}`
  const msg = clean(sos.message)
  if (!msg) return head
  const room = max - head.length - 3 // " | "
  if (room < 8) return head
  // never cut an emoji (surrogate pair) in half
  const text = msg.length > room ? msg.slice(0, room - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…' : msg
  return `${head} | ${text}`
}

/** sms: link that opens the SMS app with the text ready (Android and iPhone). */
export function smsLink(number, text, ua = typeof navigator !== 'undefined' ? navigator.userAgent : '') {
  const to = normalizeSmsNumber(number)
  const sep = /iPhone|iPad|iPod|Macintosh/.test(ua) ? '&' : '?'
  // a broken (lone surrogate) character would make encodeURIComponent throw → replace it
  const safe = String(text || '').replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD')
  return `sms:${to}${sep}body=${encodeURIComponent(safe)}`
}

/** "98765 43210" → "+919876543210"; keeps other formats (e.g. "+44…"); "" if empty. */
export function normalizeSmsNumber(n) {
  const raw = String(n || '').trim()
  if (!raw) return ''
  const d = raw.replace(/\D/g, '')
  if (d.length === 10) return '+91' + d
  if (d.length === 12 && d.startsWith('91')) return '+' + d
  return raw.startsWith('+') ? '+' + d : d
}

/**
 * Parse a pasted SMS. Keeps everything that can be read.
 * Returns { data: { sosId, createdAtMs, location, peopleCount, needs, phone, message }, errors: [], warnings: [] }
 * errors = cannot import; warnings = imported, but something is missing/unclear.
 */
export function parseSmsText(input) {
  const errors = []
  const warnings = []
  const data = { sosId: null, createdAtMs: null, location: null, peopleCount: 1, needs: [], phone: '', message: '' }
  const raw = String(input || '').replace(/\r/g, '').trim()
  if (!raw) return { data, errors: ['The SMS text is empty.'], warnings }

  const start = raw.search(/KURAL\s*SOS/i)
  let body = raw
  if (start < 0) warnings.push('No "KURAL SOS" at the start – reading it anyway.')
  else {
    // our SMS is always one line: ignore anything the phone added after it ("Sent 10:42" …)
    const fromStart = raw.slice(start)
    const nl = fromStart.indexOf('\n')
    body = (nl < 0 ? fromStart : fromStart.slice(0, nl)).replace(/^KURAL\s*SOS/i, '')
    if (nl >= 0 && fromStart.slice(nl).trim()) warnings.push('Extra lines after the SMS were ignored.')
  }

  const parts = body.split('|').map((p) => p.replace(/\s+/g, ' ').trim())
  // first part: the id (may be empty)
  const idPart = start >= 0 ? parts.shift() : ''
  if (idPart) {
    const ex = expandId(idPart.split(' ')[0])
    if (ex) {
      data.sosId = ex.id
      data.createdAtMs = ex.ms
    } else warnings.push(`SOS id "${idPart.slice(0, 20)}" not readable – duplicates cannot be checked.`)
  } else warnings.push('No SOS id – duplicates cannot be checked.')

  const seen = { loc: false, people: false, needs: false, phone: false }
  const rest = []
  parts.forEach((p) => {
    if (p === '-' || p === '') {
      // an empty field: keep position order for the classic layout
      if (!seen.loc) seen.loc = 'empty'
      else if (!seen.people) seen.people = 'empty'
      else if (!seen.needs) seen.needs = 'empty'
      else if (!seen.phone) seen.phone = 'empty'
      return
    }
    let m
    if (!seen.loc && (m = /^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(p))) {
      const lat = Number(m[1]), lng = Number(m[2])
      seen.loc = true
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        data.location = { lat, lng }
        if (!(lat > 5 && lat < 38 && lng > 67 && lng < 99)) warnings.push('Location is outside India – please check it.')
      } else warnings.push(`Location "${p}" is not valid.`)
      return
    }
    if (!seen.people && (m = /^(\d{1,3})\s*(p|people|per|பேர்)?$/i.exec(p))) {
      const n = Number(m[1])
      seen.people = true
      if (n >= 1 && n <= 999) data.peopleCount = n
      else warnings.push(`People count "${p}" is not valid – using 1.`)
      return
    }
    if (!seen.needs && /^[WIECF]{1,5}$/i.test(p)) {
      seen.needs = true
      data.needs = [...new Set(p.toUpperCase().split(''))].map((c) => CODE_TO_NEED[c])
      return
    }
    const digits = p.replace(/[\s-]/g, '')
    if (!seen.phone && /^(\+?91|0)?[6-9]\d{9}$/.test(digits)) {
      seen.phone = true
      data.phone = digits.slice(-10)
      return
    }
    rest.push(p)
  })
  data.message = rest.join(' | ').slice(0, 1000)

  if (!data.location) warnings.push('No location in the SMS – call back to ask where they are.')
  const hasWords = /[\p{L}\p{N}]/u.test(data.message)
  if (!hasWords) data.message = ''
  if (!data.location && !hasWords && !data.needs.length && !data.sosId)
    errors.push('Nothing useful could be read from this text. Is it a KURAL SMS?')
  return { data, errors, warnings }
}
