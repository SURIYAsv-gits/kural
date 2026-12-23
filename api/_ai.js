// Shared AI chain for the serverless functions: Gemini (native REST) → Groq.
// Files starting with "_" are not turned into endpoints by Vercel.
// Keys come only from environment variables and are never logged or returned.

export const TIMEOUT_MS = 5000
const GEMINI_MODELS = () =>
  [process.env.GEMINI_MODEL, 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'].filter(Boolean)
const GROQ_MODEL = () => process.env.GROQ_MODEL || 'openai/gpt-oss-20b'

export class ProviderError extends Error {
  constructor(code, status) {
    super(code)
    this.code = code
    this.status = status
  }
}

/** Pull a JSON object out of model text (tolerates ```json fences). */
export function parseJSONText(raw) {
  if (raw && typeof raw === 'object') return raw
  const m = String(raw || '').match(/\{[\s\S]*\}/)
  if (!m) throw new Error('no_json')
  return JSON.parse(m[0])
}

async function postJSON(url, headers, body, signal, fetchImpl) {
  let res
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal
    })
  } catch (e) {
    throw new ProviderError(e.name === 'AbortError' || signal?.aborted ? 'timeout' : 'network')
  }
  if (!res.ok) throw new ProviderError('http_' + res.status, res.status)
  try {
    return await res.json()
  } catch {
    throw new ProviderError('bad_response')
  }
}

const SAFETY_SETTINGS = [
  'HARM_CATEGORY_DANGEROUS_CONTENT',
  'HARM_CATEGORY_HARASSMENT',
  'HARM_CATEGORY_HATE_SPEECH',
  'HARM_CATEGORY_SEXUALLY_EXPLICIT'
].map((category) => ({ category, threshold: 'BLOCK_ONLY_HIGH' }))

async function callGemini(task, { fetchImpl, signal }) {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new ProviderError('no_key')
  let lastErr
  for (const model of GEMINI_MODELS()) {
    try {
      const data = await postJSON(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        { 'x-goog-api-key': key },
        {
          systemInstruction: { parts: [{ text: task.system }] },
          contents: [{ role: 'user', parts: [{ text: task.user }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: task.geminiSchema,
            temperature: 0.1,
            maxOutputTokens: 2048
          },
          // Emergency text talks about blood, injuries, death, poison, fire …: the default
          // filters can block it and return nothing. Block only clearly harmful content.
          safetySettings: SAFETY_SETTINGS
        },
        signal,
        fetchImpl
      )
      if (data?.promptFeedback?.blockReason || data?.candidates?.[0]?.finishReason === 'SAFETY') throw new ProviderError('blocked')
      const parts = data?.candidates?.[0]?.content?.parts || []
      const text = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('')
      if (!text) throw new ProviderError('empty')
      return task.normalize(parseJSONText(text), 'gemini')
    } catch (e) {
      lastErr = e
      if (!(e instanceof ProviderError && e.status === 404)) throw e // only a missing model tries the next name
    }
  }
  throw lastErr
}

async function callGroq(task, { fetchImpl, signal }) {
  const key = process.env.GROQ_API_KEY
  if (!key) throw new ProviderError('no_key')
  const model = GROQ_MODEL()
  const body = {
    model,
    messages: [
      { role: 'system', content: task.system },
      { role: 'user', content: task.user }
    ],
    temperature: 0.1,
    max_completion_tokens: 2048, // reasoning tokens count too: 1024 could leave an empty reply,
    response_format: { type: 'json_object' }
  }
  if (model.startsWith('openai/gpt-oss')) body.reasoning_effort = 'low'
  const data = await postJSON(
    'https://api.groq.com/openai/v1/chat/completions',
    { Authorization: `Bearer ${key}` },
    body,
    signal,
    fetchImpl
  )
  const text = data?.choices?.[0]?.message?.content
  if (!text) throw new ProviderError('empty')
  return task.normalize(parseJSONText(text), 'groq')
}

async function withTimeout(fn, ms) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), ms)
  try {
    return await Promise.race([
      fn(ctrl.signal),
      new Promise((_, reject) => ctrl.signal.addEventListener('abort', () => reject(new ProviderError('timeout'))))
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Try Gemini then Groq. task = { name, system, user, geminiSchema, normalize(obj, source) }.
 * Returns { result, tried }; result is null if both failed.
 */
export async function runAIChain(task, { fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const tried = []
  for (const [name, fn] of [
    ['gemini', callGemini],
    ['groq', callGroq]
  ]) {
    try {
      const result = await withTimeout((signal) => fn(task, { fetchImpl, signal }), timeoutMs)
      return { result, tried }
    } catch (e) {
      const code = e instanceof ProviderError ? e.code : 'bad_output'
      tried.push(`${name}:${code}`)
      if (code !== 'no_key') console.warn(`[${task.name}] ${name} failed: ${code}`) // no keys, no victim text
    }
  }
  return { result: null, tried }
}

// ---------- tiny HTTP helpers (work on Vercel and in the Vite dev server) ----------
export async function readBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body)
      } catch {
        return null
      }
    }
    return req.body
  }
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > 20000) return null
    chunks.push(c)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {
    return null
  }
}

export function send(res, status, obj) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(obj))
}

// ---------- basic rate limit (per IP, per server instance) ----------
// Best effort: Vercel may run several instances, each with its own memory.
export const RATE_LIMIT = 10 // requests
export const RATE_WINDOW_MS = 60 * 1000 // per minute
const hits = new Map() // ip -> [timestamps]

export function clientIp(req) {
  const h = req.headers || {}
  const fwd = String(h['x-forwarded-for'] || '').split(',')[0].trim()
  return fwd || String(h['x-real-ip'] || '') || req.socket?.remoteAddress || 'unknown'
}

/** Returns 0 if allowed, otherwise seconds to wait. */
export function rateLimit(ip, now = Date.now()) {
  const recent = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS)
  if (recent.length >= RATE_LIMIT) {
    hits.set(ip, recent)
    return Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - recent[0])) / 1000))
  }
  recent.push(now)
  hits.set(ip, recent)
  if (hits.size > 5000) {
    // forget old entries so memory stays small
    for (const [k, v] of hits) if (!v.some((t) => now - t < RATE_WINDOW_MS)) hits.delete(k)
  }
  return 0
}

export function resetRateLimit() {
  hits.clear()
}

/** Wrap a JSON POST handler (method check, rate limit, JSON body). */
export function jsonPost(fn) {
  return async function handler(req, res) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      return send(res, 405, { error: 'Use POST' })
    }
    const wait = rateLimit(clientIp(req))
    if (wait) {
      res.setHeader('Retry-After', String(wait))
      return send(res, 429, {
        error: 'Too many requests. Please wait a minute and try again.',
        error_ta: 'அதிக கோரிக்கைகள். ஒரு நிமிடம் காத்திருந்து மீண்டும் முயலவும்.',
        retryAfter: wait
      })
    }
    const body = await readBody(req)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { error: 'Send a JSON object' })
    try {
      return send(res, 200, await fn(body))
    } catch {
      // never crash the function: the phone falls back to its own keyword rules on an error
      console.warn('[api] unexpected error') // no victim text, no keys
      return send(res, 500, { error: 'Server error. Please try again.' })
    }
  }
}
