// Tamil speech-to-text with the browser Web Speech API (ta-IN).
// One sentence per mic tap (continuous = false). Each update gives the WHOLE
// session text so far; callers replace (never append) their box text with it.
import { useEffect, useRef, useState } from 'react'
import { sessionText } from './voiceMerge.js'

export const SpeechRecognition =
  typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)

/**
 * onSessionText(text, isFinal) is called on every update with the clean text
 * of the current mic session (all results merged, repeats removed, max 200 chars).
 */
export function useTamilVoice(onSessionText) {
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')
  const recRef = useRef(null)
  const cbRef = useRef(onSessionText)
  cbRef.current = onSessionText

  useEffect(() => () => recRef.current?.abort(), [])

  function stop() {
    recRef.current?.stop() // keeps the last result
  }

  /** Stop and throw away any late results (use when moving on / sending). */
  function abort() {
    const rec = recRef.current
    if (!rec) return
    rec.onresult = null
    rec.abort()
    recRef.current = null
    setListening(false)
  }

  /** Returns true if listening started. */
  function start() {
    if (!SpeechRecognition) return false
    window.speechSynthesis?.cancel() // don't record our own spoken question
    recRef.current?.abort()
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
    }
    rec.onerror = (e) => {
      if (e.error === 'aborted') return
      setError(
        e.error === 'not-allowed'
          ? 'Microphone permission denied. Please type below.'
          : e.error === 'network'
          ? 'Voice needs internet. Please type below.'
          : e.error === 'no-speech'
          ? 'No speech heard. Tap the mic and try again, or type.'
          : 'Voice error: ' + e.error + '. Please type below.'
      )
    }
    rec.onend = () => {
      if (recRef.current === rec) setListening(false)
    }
    recRef.current = rec
    setError('')
    try {
      rec.start()
      setListening(true)
      return true
    } catch {
      setError('Could not start the microphone. Please type below.')
      return false
    }
  }

  function toggle() {
    if (listening) stop()
    else start()
  }

  return { supported: !!SpeechRecognition, listening, error, start, stop, abort, toggle }
}
