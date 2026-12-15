// Tamil speech-to-text with the browser Web Speech API (ta-IN).
import { useEffect, useRef, useState } from 'react'

export const SpeechRecognition =
  typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)

/** onFinal(text) is called with each finished phrase. */
export function useTamilVoice(onFinal) {
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')
  const recRef = useRef(null)
  const cbRef = useRef(onFinal)
  cbRef.current = onFinal

  useEffect(() => () => recRef.current?.abort(), [])

  function stop() {
    recRef.current?.stop()
  }

  function toggle() {
    if (!SpeechRecognition) return
    if (listening) return stop()
    window.speechSynthesis?.cancel() // don't record our own spoken question
    const rec = new SpeechRecognition()
    rec.lang = 'ta-IN'
    rec.interimResults = true
    rec.continuous = true
    rec.onresult = (e) => {
      let finalText = ''
      let interimText = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript
        if (e.results[i].isFinal) finalText += t + ' '
        else interimText += t
      }
      if (finalText.trim()) cbRef.current(finalText.trim())
      setInterim(interimText)
    }
    rec.onerror = (e) => {
      setError(
        e.error === 'not-allowed'
          ? 'Microphone permission denied. Please type below.'
          : e.error === 'network'
          ? 'Voice needs internet. Please type below.'
          : e.error === 'no-speech'
          ? 'No speech heard. Try again or type below.'
          : 'Voice error: ' + e.error + '. Please type below.'
      )
    }
    rec.onend = () => {
      setListening(false)
      setInterim('')
    }
    recRef.current = rec
    setError('')
    try {
      rec.start()
      setListening(true)
    } catch {
      setError('Could not start the microphone. Please type below.')
    }
  }

  return { supported: !!SpeechRecognition, listening, interim, error, toggle, stop }
}
