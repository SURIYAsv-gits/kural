// Clean and limit SOS input (used by both API functions and the rules).
export const MAX_MESSAGE = 1000
const s = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '')

export function cleanInput(body) {
  const b = body && typeof body === 'object' ? body : {}
  const needs = Array.isArray(b.needs)
    ? b.needs.filter((x) => typeof x === 'string').slice(0, 10).map((x) => x.slice(0, 30))
    : []
  let peopleCount = parseInt(b.peopleCount, 10)
  if (!Number.isFinite(peopleCount) || peopleCount < 1) peopleCount = 1
  if (peopleCount > 999) peopleCount = 999
  const followUps = Array.isArray(b.followUps)
    ? b.followUps
        .filter((f) => f && typeof f === 'object' && typeof f.answer === 'string' && f.answer.trim())
        .slice(0, 6)
        .map((f) => ({ topic: s(f.topic, 20), q_en: s(f.q_en, 200), answer: s(f.answer, 300), rulesText: s(f.rulesText, 100) }))
    : []
  return { message: s(b.message, MAX_MESSAGE), needs, peopleCount, followUps, hasLocation: b.hasLocation === true }
}

/** No message, no quick buttons and no answers → we know nothing. */
export function isEmptySOS(input) {
  return !String(input.message || '').trim() && !(input.needs || []).length && !(input.followUps || []).length
}
