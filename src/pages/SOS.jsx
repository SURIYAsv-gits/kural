import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { saveSOS } from '../firebase.js'

const NEEDS = [
  { id: 'water', ta: 'தண்ணீர் உயர்கிறது', en: 'Water rising', icon: '🌊' },
  { id: 'injury', ta: 'காயம்', en: 'Injury', icon: '🩹' },
  { id: 'elderly', ta: 'முதியவர்', en: 'Elderly', icon: '🧓' },
  { id: 'child', ta: 'குழந்தை', en: 'Child', icon: '🧒' },
  { id: 'food', ta: 'உணவு தேவை', en: 'Need food', icon: '🍚' }
]

const STORAGE_KEY = 'kural_sos_list'
const SpeechRecognition =
  typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)

function Label({ ta, en }) {
  return (
    <>
      <span className="ta">{ta}</span>
      <span className="en">{en}</span>
    </>
  )
}

export default function SOS() {
  const [location, setLocation] = useState(null)
  const [locStatus, setLocStatus] = useState('idle') // idle | loading | ok | error
  const [locError, setLocError] = useState(null) // { ta, en }

  const [text, setText] = useState('')
  const [interim, setInterim] = useState('')
  const [listening, setListening] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const recRef = useRef(null)

  const [needs, setNeeds] = useState([])
  const [people, setPeople] = useState(1)
  const [saved, setSaved] = useState(null)
  const [sendState, setSendState] = useState('idle') // sending | sent | error
  const [sendError, setSendError] = useState('')
  const unsubRef = useRef(null)
  const [online, setOnline] = useState(navigator.onLine)

  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
      recRef.current?.abort()
      unsubRef.current?.()
    }
  }, [])

  function locFail(ta, en) {
    setLocStatus('error')
    setLocError({ ta, en })
  }

  function getLocation() {
    if (!window.isSecureContext) {
      return locFail('பாதுகாப்பான இணைப்பு தேவை', 'GPS needs a secure (https) link. Open the https:// address.')
    }
    if (!('geolocation' in navigator)) {
      return locFail('இந்த கைபேசியில் GPS இல்லை', 'This device/browser does not support GPS.')
    }
    setLocStatus('loading')
    setLocError(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy)
        })
        setLocStatus('ok')
      },
      (err) => {
        if (err.code === 1) {
          locFail(
            'இட அனுமதி மறுக்கப்பட்டது',
            'Location permission was denied. Tap the lock icon near the address bar → Location → Allow, then press SOS again.'
          )
        } else if (err.code === 2) {
          locFail(
            'இடம் கிடைக்கவில்லை',
            'Location unavailable. Turn ON your phone\'s Location/GPS in settings, then press SOS again.'
          )
        } else if (err.code === 3) {
          locFail(
            'நேரம் முடிந்தது – மீண்டும் முயலவும்',
            'GPS took too long. Move outside or near a window and press SOS again.'
          )
        } else {
          locFail('இடம் கிடைக்கவில்லை', 'Could not get location: ' + err.message)
        }
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 }
    )
  }

  function toggleVoice() {
    if (listening) {
      recRef.current?.stop()
      return
    }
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
      if (finalText) setText((prev) => (prev + ' ' + finalText).trim())
      setInterim(interimText)
    }
    rec.onerror = (e) => {
      setVoiceError(
        e.error === 'not-allowed'
          ? 'Microphone permission denied. Please type below.'
          : e.error === 'network'
          ? 'Voice needs internet. Please type below.'
          : 'Voice error: ' + e.error + '. Please type below.'
      )
    }
    rec.onend = () => {
      setListening(false)
      setInterim('')
    }
    recRef.current = rec
    setVoiceError('')
    rec.start()
    setListening(true)
  }

  function toggleNeed(id) {
    setNeeds((prev) => (prev.includes(id) ? prev.filter((n) => n !== id) : [...prev, id]))
  }

  function updateLocal(id, patch) {
    try {
      const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
      const i = list.findIndex((x) => x.id === id)
      if (i >= 0) {
        list[i] = { ...list[i], ...patch }
        localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
      }
    } catch {
      /* ignore */
    }
  }

  function sendSOS() {
    const sos = {
      id: 'SOS-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      createdAt: new Date().toISOString(),
      location,
      message: text.trim(),
      needs,
      people,
      status: 'queued'
    }

    // 1. Backup copy on the phone
    try {
      const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
      list.push(sos)
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
    } catch {
      /* storage full / blocked – Firebase still has its own offline queue */
    }

    // 2. Firebase (queued offline automatically, sent when network returns)
    setSendState('sending')
    setSendError('')
    unsubRef.current?.()
    unsubRef.current = saveSOS(sos, {
      onSent: () => {
        setSendState('sent')
        updateLocal(sos.id, { status: 'sent' })
      },
      onError: (err) => {
        setSendState('error')
        setSendError(err.code || err.message)
        updateLocal(sos.id, { status: 'error' })
      }
    })

    setSaved(sos)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function reset() {
    unsubRef.current?.()
    setSendState('idle')
    setSaved(null)
    setText('')
    setNeeds([])
    setPeople(1)
  }

  if (saved) {
    return (
      <main className="page">
        {sendState === 'sent' && (
          <div className="saved-banner sent" role="status">
            <div className="tick">✓</div>
            <Label ta="கட்டுப்பாட்டு அறைக்கு அனுப்பப்பட்டது ✓" en="Sent to control room ✓" />
          </div>
        )}
        {sendState === 'sending' && (
          <div className="saved-banner queued" role="status">
            <div className="tick">{online ? '⏳' : '📶'}</div>
            {online ? (
              <Label ta="அனுப்பப்படுகிறது…" en="Sending to control room…" />
            ) : (
              <Label
                ta="சேமிக்கப்பட்டது – இணையம் வந்ததும் அனுப்பப்படும்"
                en="Saved – will send when network returns"
              />
            )}
            <span className="en small">Keep this app open if you can. இந்த செயலியை திறந்தே வைக்கவும்.</span>
          </div>
        )}
        {sendState === 'error' && (
          <div className="saved-banner failed" role="alert">
            <div className="tick">!</div>
            <Label ta="அனுப்ப முடியவில்லை – கைபேசியில் சேமிக்கப்பட்டது" en="Could not send – saved on this phone" />
            <span className="en small">Error: {sendError}. Please call 112.</span>
          </div>
        )}
        <section className="card summary">
          <h2>
            <Label ta="சுருக்கம்" en="Summary" />
          </h2>
          <Row ta="எண்" en="ID" value={saved.id} />
          <Row ta="நேரம்" en="Time" value={new Date(saved.createdAt).toLocaleString('en-IN')} />
          <Row
            ta="இடம்"
            en="Location"
            value={
              saved.location
                ? `${saved.location.lat.toFixed(5)}, ${saved.location.lng.toFixed(5)} (±${saved.location.accuracy} m)`
                : 'Not available'
            }
          />
          <Row ta="நபர்கள்" en="People" value={saved.people} />
          <Row
            ta="தேவைகள்"
            en="Needs"
            value={
              saved.needs.length
                ? saved.needs.map((id) => NEEDS.find((n) => n.id === id)).map((n) => `${n.icon} ${n.ta}`).join(', ')
                : '—'
            }
          />
          <Row ta="செய்தி" en="Message" value={saved.message || '—'} />
        </section>
        <button className="btn ghost" onClick={reset}>
          <Label ta="புதிய SOS" en="New SOS" />
        </button>
      </main>
    )
  }

  return (
    <main className="page">
      <header className="top">
        <div>
          <div className="brand">குரல் KURAL</div>
          <div className="en">Disaster SOS · Tamil Nadu</div>
        </div>
        <span className={'net ' + (online ? 'on' : 'off')}>{online ? 'Online' : 'Offline'}</span>
      </header>

      {/* 1. Big SOS button */}
      <section className="sos-wrap">
        <button
          className={'sos-btn ' + (locStatus === 'loading' ? 'pulse' : '')}
          onClick={getLocation}
          aria-label="SOS – get my location"
        >
          <span className="sos-text">SOS</span>
          <span className="sos-sub">அழுத்தவும் · Press</span>
        </button>
        <div className="loc" aria-live="polite">
          {locStatus === 'idle' && <Label ta="இடத்தை பெற SOS அழுத்தவும்" en="Press SOS to get your location" />}
          {locStatus === 'loading' && <Label ta="இடம் கண்டறியப்படுகிறது…" en="Finding your location…" />}
          {locStatus === 'ok' && (
            <>
              <span className="ta">📍 உங்கள் இடம் கிடைத்தது</span>
              <span className="coords">
                {location.lat.toFixed(5)}, {location.lng.toFixed(5)}
              </span>
              <span className="en">Accuracy ±{location.accuracy} m</span>
            </>
          )}
          {locStatus === 'error' && (
            <>
              <span className="ta err">⚠️ {locError?.ta}</span>
              <span className="en err">{locError?.en}</span>
              <button className="retry" onClick={getLocation}>
                மீண்டும் முயல் · Try again
              </button>
            </>
          )}
        </div>
      </section>

      {/* 2. Voice / text */}
      <section className="card">
        <h2>
          <Label ta="உங்கள் நிலையை சொல்லுங்கள்" en="Tell us what happened" />
        </h2>
        {SpeechRecognition && (
          <button className={'btn mic ' + (listening ? 'listening' : '')} onClick={toggleVoice}>
            <span className="mic-icon">{listening ? '⏹' : '🎤'}</span>
            {listening ? (
              <Label ta="நிறுத்து" en="Stop listening" />
            ) : (
              <Label ta="தமிழில் பேசுங்கள்" en="Speak in Tamil" />
            )}
          </button>
        )}
        {listening && interim && <p className="interim">{interim}</p>}
        {voiceError && <p className="en err">{voiceError}</p>}
        {!SpeechRecognition && (
          <p className="en">Voice input is not supported in this browser. Please type.</p>
        )}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="இங்கே எழுதுங்கள் / Type here"
          rows={3}
        />
      </section>

      {/* 3. Quick needs */}
      <section className="card">
        <h2>
          <Label ta="விரைவு தேர்வு" en="Quick select (tap all that apply)" />
        </h2>
        <div className="needs">
          {NEEDS.map((n) => (
            <button
              key={n.id}
              className={'need ' + (needs.includes(n.id) ? 'on' : '')}
              onClick={() => toggleNeed(n.id)}
              aria-pressed={needs.includes(n.id)}
            >
              <span className="need-icon">{n.icon}</span>
              <Label ta={n.ta} en={n.en} />
            </button>
          ))}
        </div>
      </section>

      {/* 4. People count */}
      <section className="card">
        <h2>
          <Label ta="எத்தனை பேர்?" en="How many people?" />
        </h2>
        <div className="counter">
          <button className="round" onClick={() => setPeople((p) => Math.max(1, p - 1))} aria-label="Decrease">
            −
          </button>
          <span className="count">{people}</span>
          <button className="round" onClick={() => setPeople((p) => Math.min(999, p + 1))} aria-label="Increase">
            +
          </button>
        </div>
      </section>

      {/* 5. Send */}
      <button className="btn send" onClick={sendSOS}>
        <Label ta="SOS அனுப்பு" en="Send SOS" />
      </button>
      {locStatus !== 'ok' && (
        <p className="en hint">Tip: press the red SOS button first to add your location.</p>
      )}

      <footer className="foot">
        <Link to="/dashboard">Control room →</Link>
      </footer>
    </main>
  )
}

function Row({ ta, en, value }) {
  return (
    <div className="row">
      <div className="row-label">
        <Label ta={ta} en={en} />
      </div>
      <div className="row-value">{value}</div>
    </div>
  )
}
