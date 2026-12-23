import { useEffect, useRef, useState } from 'react'
import { watchSOS, saveFollowUps } from '../firebase.js'
import { getFollowUpQuestions, triageAfterSave } from '../triage.js'
import { updateLocal } from '../localSOS.js'
import { useTamilVoice } from '../useTamilVoice.js'
import { combineText } from '../voiceMerge.js'
import { speakTamil, stopSpeaking, getTamilVoice } from '../speak.js'
import { NEEDS } from '../needs.js'
import { findTeam } from '../teams.js'
import { Label, Row } from './Label.jsx'
import { formatPhone } from '../phone.js'
import { buildSmsText, smsLink, normalizeSmsNumber } from '../../shared/sms.js'

/** Everything the victim sees after pressing "Send SOS". */
export default function AfterSend({ saved, sendState, sendError, online, onConfirmed, onNew }) {
  const [live, setLive] = useState(null)

  const canWatch = sendState === 'sending' || sendState === 'sent'
  useEffect(() => (canWatch ? watchSOS(saved.id, setLive) : undefined), [saved.id, canWatch])

  const confirmed = sendState === 'sent' || !!live?.confirmed
  useEffect(() => {
    if (live?.confirmed && sendState !== 'sent' && sendState !== 'error') onConfirmed()
  }, [live?.confirmed, sendState, onConfirmed])

  return (
    <main className="page">
      <StatusCard
        sendState={sendState}
        sendError={sendError}
        confirmed={confirmed}
        online={online}
        status={live?.data?.status}
        team={live?.data?.team}
        liveError={!!live?.error}
      />

      <SmsFallback sos={saved} confirmed={confirmed} sendState={sendState} online={online} />

      {canWatch && <FollowUp sos={saved} />}

      <section className="card summary">
        <h2>
          <Label ta="சுருக்கம்" en="Summary" />
        </h2>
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
        <Row ta="போன்" en="Phone" value={saved.phone ? formatPhone(saved.phone) : '—'} />
        <Row
          ta="தேவைகள்"
          en="Needs"
          value={
            saved.needs.length
              ? saved.needs
                  .map((id) => NEEDS.find((n) => n.id === id))
                  .filter(Boolean)
                  .map((n) => `${n.icon} ${n.ta}`)
                  .join(', ')
              : '—'
          }
        />
        <Row ta="செய்தி" en="Message" value={saved.message || '—'} />
        <Row ta="எண்" en="ID" value={<small>{saved.id}</small>} />
      </section>

      <button className="btn ghost" onClick={onNew}>
        <Label ta="புதிய SOS" en="New SOS" />
      </button>
    </main>
  )
}

function StatusCard({ sendState, sendError, confirmed, online, status, team, liveError }) {
  if (sendState === 'error') {
    return (
      <div className="saved-banner failed" role="alert">
        <div className="tick">!</div>
        <Label ta="அனுப்ப முடியவில்லை – கைபேசியில் சேமிக்கப்பட்டது" en="Could not send – saved on this phone" />
        <span className="en small">{sendError ? `Error: ${sendError}. ` : ""}Please call 112.</span>
      </div>
    )
  }
  if (!confirmed) {
    return (
      <div className="saved-banner queued" role="status">
        <div className="tick">{online ? '⏳' : '📶'}</div>
        {online && sendState === 'waiting' ? (
          <Label ta="இணைக்கிறது…" en="Connecting…" />
        ) : online ? (
          <Label ta="அனுப்பப்படுகிறது…" en="Sending to control room…" />
        ) : (
          <Label ta="சேமிக்கப்பட்டது – இணையம் வந்ததும் அனுப்பப்படும்" en="Saved – will send when network returns" />
        )}
        <span className="en small">Keep this app open if you can. இந்த செயலியை திறந்தே வைக்கவும்.</span>
      </div>
    )
  }
  if (status === 'rescued') {
    return (
      <div className="saved-banner status-card st-rescued" role="status">
        <div className="tick">✅</div>
        <Label ta="மீட்கப்பட்டது" en="Rescued" />
      </div>
    )
  }
  if (status === 'assigned') {
    const t = findTeam(team)
    return (
      <div className="saved-banner status-card st-assigned" role="status">
        <div className="tick big">{t?.icon || '🚩'}</div>
        <Label ta={`${t?.ta || team || 'மீட்பு குழு'} வருகிறது`} en={`${team || 'Rescue team'} is on the way`} />
        <span className="en small">Stay where you are. Keep the phone on. நீங்கள் இருக்கும் இடத்திலேயே இருங்கள்.</span>
        <LiveDot />
      </div>
    )
  }
  return (
    <div className="saved-banner status-card st-new" role="status">
      <div className="tick">✓</div>
      <Label ta="கட்டுப்பாட்டு அறைக்கு கிடைத்தது" en="Received by control room" />
      <span className="en small">A team will be assigned soon. விரைவில் குழு அனுப்பப்படும்.</span>
      {liveError ? <span className="en small">Live status not available on this device right now.</span> : <LiveDot />}
    </div>
  )
}

const SMS_NUMBER = import.meta.env.VITE_KURAL_SMS_NUMBER || ''
const SLOW_MS = 8000

/**
 * Level 2 (phone signal, no internet): offer to send the SOS as a normal SMS.
 * Shown when offline, when sending failed, or when the SOS has not reached Firebase after 8 s.
 * The SOS stays saved on the phone and still uploads by itself when the internet returns.
 */
function SmsFallback({ sos, confirmed, sendState, online }) {
  const [slow, setSlow] = useState(false)
  const [opened, setOpened] = useState(!!sos.smsOpenedAt)
  useEffect(() => {
    if (confirmed) return
    const t = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(t)
  }, [confirmed])

  if (confirmed) return null
  if (!(!online || slow || sendState === 'error' || sendState === 'waiting')) return null

  const text = buildSmsText(sos)
  const number = normalizeSmsNumber(SMS_NUMBER)
  return (
    <section className="card sms-card" aria-live="polite">
      <h2>
        <Label ta="இணையம் இல்லையா? SMS அனுப்புங்கள்" en="No internet? Send your SOS by SMS" />
      </h2>
      <a
        className="btn sms"
        href={smsLink(number, text)}
        onClick={() => {
          updateLocal(sos.id, { smsOpenedAt: new Date().toISOString() })
          setOpened(true)
        }}
      >
        <span className="ta">📩 SMS மூலம் அனுப்பு</span>
        <span className="en">Send by SMS</span>
      </a>
      {opened && (
        <p className="en ok-text">
          SMS app opened – press <b>Send</b> there. · SMS செயலியில் “அனுப்பு” அழுத்தவும்.
        </p>
      )}
      {number ? (
        <p className="en">To control room: {number}</p>
      ) : (
        <p className="en err">Control room SMS number is not set yet – type it in your SMS app.</p>
      )}
      <p className="sms-text">{text}</p>
      <p className="en">
        Your SOS is also saved on this phone and will be sent by itself when the internet returns. · இணையம் வந்ததும் தானாக
        அனுப்பப்படும்.
      </p>
    </section>
  )
}

function LiveDot() {
  return <span className="live-dot">● நேரலை · Live</span>
}

function FollowUp({ sos }) {
  const [phase, setPhase] = useState(sos.followUpDone ? 'done-before' : 'loading') // loading | asking | thanks | none
  const [questions, setQuestions] = useState([])
  const [index, setIndex] = useState(0)
  const [typed, setTyped] = useState('')
  const [hasVoice, setHasVoice] = useState(false)
  const answersRef = useRef([])
  const baseTextRef = useRef('')
  const voice = useTamilVoice((sessionText) => setTyped(combineText(baseTextRef.current, sessionText)))
  function toggleMic() {
    if (voice.listening) return voice.stop()
    baseTextRef.current = typed
    voice.start()
  }

  useEffect(() => {
    if (sos.followUpDone) return
    let alive = true
    getTamilVoice().then((v) => alive && setHasVoice(!!v))
    getFollowUpQuestions({
      message: sos.message,
      needs: sos.needs,
      peopleCount: sos.people,
      hasLocation: !!sos.location
    }).then((r) => {
      if (!alive) return
      if (r.questions.length) {
        setQuestions(r.questions)
        setPhase('asking')
      } else {
        setPhase('none')
      }
    })
    return () => {
      alive = false
      stopSpeaking()
    }
  }, [sos])

  const q = questions[index]
  useEffect(() => {
    if (phase === 'asking' && q) speakTamil(q.ta)
  }, [phase, q])

  function finish() {
    stopSpeaking()
    voice.abort()
    updateLocal(sos.id, { followUpDone: true })
    const answers = answersRef.current
    if (answers.length) {
      // re-run priority with the new answers (AI when online, rules offline)
      triageAfterSave({ ...sos, followUps: answers }).catch(() => {})
      setPhase('thanks')
    } else {
      setPhase('none')
    }
  }

  function next() {
    setTyped('')
    voice.abort()
    if (index + 1 < questions.length) setIndex(index + 1)
    else finish()
  }

  function answer(text, rulesText = '') {
    const a = { topic: q.topic, q_ta: q.ta, q_en: q.en, answer: text.trim(), rulesText, at: new Date().toISOString() }
    answersRef.current = [...answersRef.current, a]
    saveFollowUps(sos.id, [a]).catch(() => {}) // queued by Firestore if offline
    next()
  }

  if (phase === 'loading') {
    return <div className="card fu-loading">…</div>
  }
  if (phase === 'thanks') {
    return (
      <div className="card fu-thanks" role="status">
        <Label ta="நன்றி! உங்கள் பதில் அனுப்பப்பட்டது" en="Thank you! Your answers were sent" />
      </div>
    )
  }
  if (phase !== 'asking' || !q) return null

  return (
    <section className="card fu" aria-live="polite">
      <div className="fu-step">
        கேள்வி {index + 1}/{questions.length} · Question {index + 1} of {questions.length}
      </div>
      <h2 className="fu-q">
        <span className="ta">{q.ta}</span>
        <span className="en">{q.en}</span>
      </h2>
      {hasVoice && (
        <button className="fu-listen" onClick={() => speakTamil(q.ta)}>
          🔊 மீண்டும் கேள் · Listen again
        </button>
      )}

      {q.options?.length > 0 && (
        <div className="fu-options">
          {q.options.map((o) => (
            <button key={o.en} className="fu-opt" onClick={() => answer(`${o.ta} / ${o.en}`, o.rulesText)}>
              <span className="ta">{o.ta}</span>
              <span className="en">{o.en}</span>
            </button>
          ))}
        </div>
      )}

      {voice.supported && (
        <button className={'btn mic ' + (voice.listening ? 'listening' : '')} onClick={toggleMic}>
          <span className="mic-icon">{voice.listening ? '⏹' : '🎤'}</span>
          {voice.listening ? <Label ta="நிறுத்து" en="Stop listening" /> : <Label ta="பதிலை சொல்லுங்கள்" en="Say your answer" />}
        </button>
      )}
      {voice.listening && <p className="interim">🎙️ கேட்கிறது… · Listening…</p>}
      {voice.error && <p className="en err">{voice.error}</p>}
      <div className="fu-type">
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          className={voice.listening ? 'is-listening' : ''}
          placeholder="பதில் / Answer"
          onKeyDown={(e) => e.key === 'Enter' && typed.trim() && answer(typed)}
        />
        <button className="fu-send" disabled={!typed.trim()} onClick={() => answer(typed)}>
          அனுப்பு
          <small>Send</small>
        </button>
      </div>
      <button className="fu-skip" onClick={next}>
        தவிர் · Skip
      </button>
    </section>
  )
}
