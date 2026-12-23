import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { saveSOS, ensureVictimUser, sosExistsOnServer } from '../firebase.js'
import { cleanPhone, isValidPhone } from '../phone.js'
import { NEEDS } from '../needs.js'
import { triageAfterSave } from '../triage.js'
import { addLocal, updateLocal, setLastId, clearLastId, getLastSOS } from '../localSOS.js'
import { useTamilVoice } from '../useTamilVoice.js'
import { combineText } from '../voiceMerge.js'
import { Label } from '../components/Label.jsx'
import AfterSend from '../components/AfterSend.jsx'

export default function SOS() {
  const [location, setLocation] = useState(null)
  const [locStatus, setLocStatus] = useState('idle') // idle | loading | ok | error
  const [locError, setLocError] = useState(null) // { ta, en }

  const [text, setText] = useState('')
  // Voice: remember the box text when the mic is tapped, then REPLACE with base + session text.
  const baseTextRef = useRef('')
  const voice = useTamilVoice((sessionText) => setText(combineText(baseTextRef.current, sessionText)))
  function toggleMic() {
    if (voice.listening) return voice.stop()
    baseTextRef.current = text
    voice.start()
  }

  const [needs, setNeeds] = useState([])
  const [people, setPeople] = useState(1)
  // reopening the app shows the last SOS and its live status
  const [saved, setSaved] = useState(() => getLastSOS())
  const [sendState, setSendState] = useState(() => {
    const last = getLastSOS()
    if (!last) return 'idle'
    return { sent: 'sent', error: 'error', needs_auth: 'waiting' }[last.status] || 'sending'
  }) // waiting (not signed in yet) | sending | sent | error
  const [phone, setPhone] = useState('')
  const retryRef = useRef(null)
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

  function toggleNeed(id) {
    setNeeds((prev) => (prev.includes(id) ? prev.filter((n) => n !== id) : [...prev, id]))
  }

  function sendSOS() {
    const p = cleanPhone(phone)
    const sos = {
      id: 'SOS-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      createdAt: new Date().toISOString(),
      location,
      message: text.trim().slice(0, 1000),
      needs,
      people,
      phone: isValidPhone(p) ? p : '',
      status: 'queued'
    }

    // 1. Backup copy on the phone (+ remember it as the last SOS)
    voice.abort()
    addLocal(sos)
    setLastId(sos.id)
    setSaved(sos)
    window.scrollTo({ top: 0, behavior: 'smooth' })

    // 2. Sign in (silently) and send
    submit(sos)
  }

  /** Sign in anonymously, then save to Firebase. Retries when the network returns. */
  async function submit(sos) {
    setSendError('')
    setSendState('sending')
    const user = await ensureVictimUser()
    if (!user && !navigator.onLine) {
      // offline on first use: no sign-in yet → keep on phone and retry when online
      setSendState('waiting')
      updateLocal(sos.id, { status: 'needs_auth' })
      window.removeEventListener('online', retryRef.current)
      retryRef.current = () => {
        window.removeEventListener('online', retryRef.current)
        setTimeout(() => submit(sos), 1500)
      }
      window.addEventListener('online', retryRef.current)
      return
    }
    // Online but sign-in failed (e.g. Anonymous sign-in not turned on): still try.
    // If the security rules refuse it, the victim sees "Could not send – call 112".
    const ownerUid = user ? user.uid : null
    const full = { ...sos, ownerUid }
    updateLocal(sos.id, { ownerUid, status: 'queued' })
    setSaved((cur) => (cur && cur.id === sos.id ? { ...cur, ownerUid } : cur))

    // Firebase (queued offline automatically, sent when network returns)
    unsubRef.current?.()
    unsubRef.current = saveSOS(full, {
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

    // 3. Priority: AI when online, keyword rules on the phone when offline
    triageAfterSave(full).catch(() => {})
  }

  // Reopened app with an SOS that could not be sent yet (no sign-in): try again.
  useEffect(() => {
    if (saved && saved.status === 'needs_auth') submit(saved)
    // Reopened with a "queued" SOS: if the app was closed a moment after sending offline, the
    // upload may have been lost. Once online, ask the server; if it doesn't have it, send again.
    let stopped = false
    const checkQueued = async () => {
      if (stopped) return
      if (!navigator.onLine) return window.addEventListener('online', onOnlineCheck, { once: true })
      await ensureVictimUser()
      if (!stopped && (await sosExistsOnServer(saved.id)) === false && !stopped) submit(saved)
    }
    const onOnlineCheck = () => setTimeout(checkQueued, 3000) // let Firebase's own queue go first
    if (saved && saved.status === 'queued') setTimeout(checkQueued, 3000)
    return () => {
      stopped = true
      window.removeEventListener('online', onOnlineCheck)
      window.removeEventListener('online', retryRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Victim phones sign in silently in the background.
  useEffect(() => {
    ensureVictimUser()
  }, [])

  const onConfirmed = useCallback(() => {
    setSendState('sent')
    if (saved) updateLocal(saved.id, { status: 'sent' })
  }, [saved])

  function reset() {
    unsubRef.current?.()
    clearLastId()
    setSendState('idle')
    setSaved(null)
    setText('')
    setNeeds([])
    setPeople(1)
    window.removeEventListener('online', retryRef.current)
  }

  if (saved) {
    return (
      <AfterSend
        saved={saved}
        sendState={sendState}
        sendError={sendError}
        online={online}
        onConfirmed={onConfirmed}
        onNew={reset}
      />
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
        {voice.supported && (
          <button className={'btn mic ' + (voice.listening ? 'listening' : '')} onClick={toggleMic}>
            <span className="mic-icon">{voice.listening ? '⏹' : '🎤'}</span>
            {voice.listening ? (
              <Label ta="நிறுத்து" en="Stop listening" />
            ) : (
              <Label ta="தமிழில் பேசுங்கள்" en="Speak in Tamil" />
            )}
          </button>
        )}
        {voice.listening && <p className="interim">🎙️ கேட்கிறது… · Listening… (words appear in the box below)</p>}
        {voice.error && <p className="en err">{voice.error}</p>}
        {!voice.supported && (
          <p className="en">Voice input is not supported in this browser. Please type.</p>
        )}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          className={voice.listening ? 'is-listening' : ''}
          placeholder="இங்கே எழுதுங்கள் / Type here"
          maxLength={1000}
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

      {/* 5. Phone number (optional) */}
      <section className="card">
        <h2>
          <Label ta="உங்கள் போன் நம்பர் (விருப்பம்)" en="Your phone number (optional)" />
        </h2>
        <div className="phone-row">
          <span className="phone-cc">+91</span>
          <input
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            placeholder="98765 43210"
            maxLength={16}
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/[^\d+ ]/g, ''))}
            aria-label="Phone number"
            className={phone && !isValidPhone(phone) ? 'bad' : ''}
          />
        </div>
        {phone && !isValidPhone(phone) ? (
          <p className="en err">10 digits, starting with 6, 7, 8 or 9. Wrong number will not be sent. · 10 இலக்க எண்</p>
        ) : (
          <p className="en">Only the control room can see it, to call you back. கட்டுப்பாட்டு அறை மட்டும் பார்க்கும்.</p>
        )}
      </section>

      {/* 6. Send */}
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
