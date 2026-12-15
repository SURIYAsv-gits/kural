// Speak Tamil text aloud with speechSynthesis, only if a Tamil voice exists.
let voicesReady = null

function loadVoices() {
  if (!('speechSynthesis' in window)) return Promise.resolve([])
  if (voicesReady) return voicesReady
  voicesReady = new Promise((resolve) => {
    const now = window.speechSynthesis.getVoices()
    if (now.length) return resolve(now)
    const done = () => resolve(window.speechSynthesis.getVoices())
    window.speechSynthesis.addEventListener('voiceschanged', done, { once: true })
    setTimeout(done, 1500) // some browsers never fire the event
  })
  return voicesReady
}

export async function getTamilVoice() {
  const voices = await loadVoices()
  return voices.find((v) => v.lang === 'ta-IN') || voices.find((v) => v.lang?.toLowerCase().startsWith('ta')) || null
}

/** Returns true if it started speaking. */
export async function speakTamil(text) {
  if (!text || !('speechSynthesis' in window)) return false
  const voice = await getTamilVoice()
  if (!voice) return false
  window.speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.voice = voice
  u.lang = voice.lang
  u.rate = 0.9
  window.speechSynthesis.speak(u)
  return true
}

export function stopSpeaking() {
  window.speechSynthesis?.cancel()
}
