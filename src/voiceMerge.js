// Pure helpers to turn Web Speech API results into clean text.
// Android Chrome sends CUMULATIVE results ("இப்ப", "இப்ப வந்து", "இப்ப வந்து நான்"),
// desktop Chrome sends separate PIECES ("thanni", "varudhu"). Both must give one clean sentence.

export const VOICE_MAX = 200

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim()

/** Merge the transcripts of ALL results of one mic session (index 0 … length-1). */
export function mergeResults(transcripts) {
  let pieces = []
  for (const raw of transcripts) {
    const t = norm(raw)
    if (!t) continue
    const joined = pieces.join(' ')
    const last = pieces[pieces.length - 1]
    if (joined && t.startsWith(joined)) pieces = [t] // cumulative: newer result contains everything so far
    else if (last && t.startsWith(last)) pieces[pieces.length - 1] = t // newer version of the last piece
    else if (last && (last.startsWith(t) || joined.endsWith(t))) continue // older/shorter copy: ignore
    else pieces.push(t) // a separate piece
  }
  return pieces.join(' ')
}

/** Safety net: remove a phrase (1+ words) repeated back-to-back, e.g. "a b a b c" → "a b c". */
export function removeRepeats(text) {
  let words = norm(text).split(' ').filter(Boolean)
  let changed = true
  while (changed) {
    changed = false
    for (let len = Math.floor(words.length / 2); len >= 1 && !changed; len--) {
      for (let i = 0; i + 2 * len <= words.length; i++) {
        const a = words.slice(i, i + len).join(' ')
        const b = words.slice(i + len, i + 2 * len).join(' ')
        if (a === b) {
          words = [...words.slice(0, i + len), ...words.slice(i + 2 * len)]
          changed = true
          break
        }
      }
    }
  }
  return words.join(' ')
}

/** Cap at max characters, cutting at a word boundary when possible. */
export function capText(text, max = VOICE_MAX) {
  const t = norm(text)
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const sp = cut.lastIndexOf(' ')
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).trim()
}

/** All results of one session → the clean session text. */
export function sessionText(transcripts) {
  return capText(removeRepeats(mergeResults(transcripts)))
}

/** Box text = what was typed before the mic was tapped + this session's voice text (REPLACE, never append). */
export function combineText(baseText, voiceText) {
  const base = String(baseText || '').trim()
  const v = norm(voiceText)
  return base && v ? `${base} ${v}` : base || v
}
