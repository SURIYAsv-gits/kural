// Tamil speech-to-text with the browser Web Speech API (ta-IN).
// One sentence per mic tap (continuous = false). Each update gives the WHOLE
// session text so far; callers replace (never append) their box text with it.
//
// Speed + reliability:
// - words appear live (interimResults) and go into the box at once
// - stops by itself after ~2 s of silence (we don't wait for the browser's slow end)
// - Stop works at once: the button flips back immediately; if the browser does not end
//   the session quickly, it is aborted. The mic can never stay "on" after an error or offline.
import { useEffect, useRef, useState } from 'react'
import { sessionText } from './voiceMerge.js'

export const SpeechRecognition =
  typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)

export const SILENCE_MS = 2000 // stop after this much silence once words were heard
export const START_WAIT_MS = 7000 // nothing heard at all → stop
export const MAX_SESSION_MS = 20000 // hard cap for one tap
const STOP_GRACE_MS = 800 // after stop(), wait this long for the last words, then abort

export const OFFLINE_MSG = 'Voice needs internet. Please type your message.'

/**
 * onSessionText(text, isFinal) is called on every update with the clean text
 * of the current mic session (all results merged, repeats removed, max 200 chars).
 */
export function useTamilVoice(onSessionText) {
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')
  const recRef = useRef(null)
  const timers = useRef({})
  const cbRef = useRef(onSessionText)
  cbRef.current = onSessionText

  function clearTimer(name) {
    clearTimeout(timers.current[name])
    delete timers.current[name]
  }
  function clearTimers() {
    Object.keys(timers.current).forEach(clearTimer)
  }

  /** Fully detach and kill a session. Never throws. */
  function kill(rec) {
    if (!rec) return
    rec.onresult = rec.onerror = rec.onend = null
    try {
      rec.abort()
    } catch {
      /* already stopped */
    }
  }

  /** Stop and throw away any late results (use when moving on / sending). */
  function abort() {
    clearTimers()
    const rec = recRef.current
    recRef.current = null
    kill(rec)
    setListening(false)
  }

  /** Stop listening now, keep the text. Late final words (≤0.8 s) still reach the box. */
  function stop() {
    const rec = recRef.current
    clearTimers()
    setListening(false) // button flips back to "Speak" immediately
    if (!rec) return
    try {
      rec.stop()
    } catch {
      /* ignore */
    }
    timers.current.grace = setTimeout(() => {
      if (recRef.current === rec) recRef.current = null
      kill(rec)
    }, STOP_GRACE_MS)
  }

  // the browser went offline while listening → stop at once with a clear message
  useEffect(() => {
    const onOffline = () => {
      if (!recRef.current) return
      abort()
      setError(OFFLINE_MSG)
    }
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('offline', onOffline)
      clearTimers()
      kill(recRef.current)
      recRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Returns true if listening started. */
  function start() {
    if (!SpeechRecognition) return false
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setError(OFFLINE_MSG)
      return false
    }
    window.speechSynthesis?.cancel() // don't record our own spoken question
    abort() // never two sessions at once
    const rec = new SpeechRecognition()
    rec.lang = 'ta-IN'
    rec.interimResults = true // show words live in the box
    rec.continuous = false // one sentence per tap: more reliable on Android
    rec.maxAlternatives = 1
    rec.onresult = (e) => {
      const transcripts = []
      for (let i = 0; i < e.results.length; i++) transcripts.push(e.results[i][0]?.transcript || '')
      const last = e.results[e.results.length - 1]
      cbRef.current(sessionText(transcripts), !!last?.isFinal)
      if (recRef.current !== rec || timers.current.grace) return
      // words heard: restart the silence timer
      clearTimer('startWait')
      clearTimer('silence')
      timers.current.silence = setTimeout(() => recRef.current === rec && stop(), SILENCE_MS)
    }
    rec.onerror = (e) => {
      if (e.error === 'aborted') return
      if (recRef.current === rec) {
        clearTimers()
        recRef.current = null
        setListening(false)
      }
      kill(rec)
      setError(
        e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? 'Microphone permission denied. Please type your message.'
          : e.error === 'network'
          ? OFFLINE_MSG
          : e.error === 'no-speech'
          ? 'No speech heard. Tap the mic and try again, or type.'
          : 'Voice error: ' + e.error + '. Please type your message.'
      )
    }
    rec.onend = () => {
      if (recRef.current === rec) {
        clearTimers()
        recRef.current = null
        setListening(false)
      }
    }
    recRef.current = rec
    setError('')
    try {
      rec.start()
      setListening(true)
      timers.current.startWait = setTimeout(() => recRef.current === rec && stop(), START_WAIT_MS)
      timers.current.max = setTimeout(() => recRef.current === rec && stop(), MAX_SESSION_MS)
      return true
    } catch {
      recRef.current = null
      kill(rec)
      setListening(false)
      setError('Could not start the microphone. Please type your message.')
      return false
    }
  }

  function toggle() {
    if (listening) stop()
    else start()
  }

  return { supported: !!SpeechRecognition, listening, error, start, stop, abort, toggle }
}
