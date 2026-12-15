// Phone-side triage flow.
// Online: ask /api/triage (Gemini → Groq → rules on the server).
// Offline / server unreachable: run keyword rules on the phone now, and
// remember the SOS so AI runs later when the internet returns.
import { triageByRules } from '../shared/triageRules.js'
import { fixedQuestions } from '../shared/followupFixed.js'
import { saveTriage } from './firebase.js'

const PENDING_KEY = 'kural_ai_pending'

function readPending() {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) || '[]')
  } catch {
    return []
  }
}
function writePending(list) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(list))
  } catch {
    /* ignore */
  }
}

/** Call the server. Throws if unreachable or it answers with an error. */
async function postAPI(path, body) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 15000) // server itself gives up on AI after ~10 s
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal
    })
    if (!res.ok) throw new Error('http_' + res.status)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

const body = ({ message, needs, peopleCount, followUps, hasLocation }) => ({
  message: message || '',
  needs: needs || [],
  peopleCount: peopleCount || 1,
  followUps: followUps || [],
  hasLocation: !!hasLocation
})

export async function fetchAITriage(input) {
  const data = await postAPI('/api/triage', body(input))
  if (!data || !data.priority) throw new Error('triage_bad_response')
  return data
}

/** Follow-up questions: server AI when possible, fixed questions otherwise. */
export async function getFollowUpQuestions(input) {
  if (navigator.onLine) {
    try {
      const data = await postAPI('/api/followup', body(input))
      if (data && Array.isArray(data.questions)) return data
    } catch {
      /* use fixed questions */
    }
  }
  return { questions: fixedQuestions(body(input)), source: 'fixed' }
}

/**
 * Run after an SOS is saved (and again after follow-up answers).
 * `sos` = { id, message, needs, people, followUps? }.
 * Returns the triage result that was applied first (rules or AI).
 */
export async function triageAfterSave(sos) {
  const input = { message: sos.message, needs: sos.needs, peopleCount: sos.people, followUps: sos.followUps || [] }

  if (navigator.onLine) {
    try {
      const ai = await fetchAITriage(input)
      saveTriage(sos.id, ai).catch(() => {})
      return ai
    } catch {
      /* fall through to rules on the phone */
    }
  }

  const rules = triageByRules(input)
  saveTriage(sos.id, rules).catch(() => {}) // queued by Firestore if offline
  writePending([...readPending().filter((p) => p.id !== sos.id), { id: sos.id, ...input }])
  return rules
}

let running = false
/** Re-try AI for SOS that only got phone rules. Call on load and when online. */
export async function processPendingTriage() {
  if (running || !navigator.onLine) return
  running = true
  try {
    for (const p of readPending()) {
      try {
        const ai = await fetchAITriage(p)
        await saveTriage(p.id, ai)
        writePending(readPending().filter((x) => x.id !== p.id))
      } catch {
        break // still no server; try again next time
      }
    }
  } finally {
    running = false
  }
}

export function startPendingTriageWatcher() {
  processPendingTriage()
  window.addEventListener('online', () => setTimeout(processPendingTriage, 2000))
}
