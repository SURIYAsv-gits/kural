import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { watchAllSOS, assignTeam, markRescued, saveTriage } from '../firebase.js'
import { fetchAITriage } from '../triage.js'
import { triageByRules } from '../../shared/triageRules.js'
import { NEEDS } from '../needs.js'
import { TEAMS } from '../teams.js'
import './dashboard.css'

const PRIORITY = {
  critical: { rank: 0, en: 'Critical', ta: 'மிக அவசரம்' },
  high: { rank: 1, en: 'High', ta: 'அவசரம்' },
  medium: { rank: 2, en: 'Medium', ta: 'நடுத்தரம்' },
  low: { rank: 3, en: 'Low', ta: 'குறைவு' },
  unknown: { rank: 4, en: 'Unknown', ta: 'தெரியவில்லை' }
}
const prio = (p) => (PRIORITY[p] ? p : 'unknown')


const STATUS = {
  new: { en: 'New', ta: 'புதியது' },
  assigned: { en: 'Assigned', ta: 'ஒதுக்கப்பட்டது' },
  rescued: { en: 'Rescued', ta: 'மீட்கப்பட்டது' }
}
const stat = (s) => (STATUS[s] ? s : 'new')

const SOURCE = { gemini: 'AI: Gemini', groq: 'AI: Groq', rules: 'Rules' }
const VULN = {
  child: '🧒 Child', infant: '👶 Infant', elderly: '🧓 Elderly', pregnant: '🤰 Pregnant',
  disabled: '♿ Disabled', injured: '🩹 Injured', sick: '🤒 Sick'
}

const TN_CENTER = [11.1271, 78.6569]

function timeAgo(ms, now) {
  const min = Math.max(0, Math.floor((now - ms) / 60000))
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} h ${min % 60} min ago`
  const d = Math.floor(h / 24)
  return `${d} day${d > 1 ? 's' : ''} ago`
}

function pinIcon(priority, selected) {
  return L.divIcon({
    className: '',
    html: `<div class="pin pin-${priority}${selected ? ' pin-selected' : ''}"></div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 26]
  })
}

export default function Dashboard() {
  const [list, setList] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [filter, setFilter] = useState('all')
  const [hideTest, setHideTest] = useState(true)
  const [selected, setSelected] = useState(null)
  const [now, setNow] = useState(Date.now())

  // live data
  useEffect(() => {
    const unsub = watchAllSOS(
      (rows) => {
        setList(rows)
        setLoading(false)
        setError(null)
      },
      (err) => {
        setLoading(false)
        setError(err)
      }
    )
    return unsub
  }, [])

  // refresh "time waiting" every 30 s
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])

  const visible = useMemo(
    () => (hideTest ? list.filter((s) => !(s.message || '').toUpperCase().includes('TEST')) : list),
    [list, hideTest]
  )

  const counts = useMemo(() => {
    const c = { new: 0, assigned: 0, rescued: 0 }
    visible.forEach((s) => c[stat(s.status)]++)
    return c
  }, [visible])

  const sorted = useMemo(() => {
    const rows = filter === 'all' ? visible : visible.filter((s) => stat(s.status) === filter)
    return [...rows].sort((a, b) => {
      const ra = stat(a.status) === 'rescued' ? 1 : 0
      const rb = stat(b.status) === 'rescued' ? 1 : 0
      if (ra !== rb) return ra - rb
      const pa = PRIORITY[prio(a.priority)].rank
      const pb = PRIORITY[prio(b.priority)].rank
      if (pa !== pb) return pa - pb
      return a.createdAtMs - b.createdAtMs // oldest waiting first
    })
  }, [visible, filter])

  // ---------- map ----------
  const mapEl = useRef(null)
  const mapRef = useRef(null)
  const layerRef = useRef(null)
  const markersRef = useRef({})

  useEffect(() => {
    const map = L.map(mapEl.current, { zoomControl: true }).setView(TN_CENTER, 7)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map)
    layerRef.current = L.layerGroup().addTo(map)
    mapRef.current = map
    // map container size changes with layout
    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(mapEl.current)
    return () => {
      ro.disconnect()
      map.remove()
    }
  }, [])

  useEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    layer.clearLayers()
    markersRef.current = {}
    sorted.forEach((s) => {
      if (!s.location || typeof s.location.lat !== 'number') return
      const isSel = s.docId === selected
      const p = stat(s.status) === 'rescued' ? 'rescued' : prio(s.priority)
      const m = L.marker([s.location.lat, s.location.lng], {
        icon: pinIcon(p, isSel),
        zIndexOffset: isSel ? 1000 : 0,
        title: `${PRIORITY[prio(s.priority)].en} · ${s.peopleCount || 1} people`
      })
      m.on('click', () => setSelected(s.docId))
      m.addTo(layer)
      markersRef.current[s.docId] = m
    })
  }, [sorted, selected])

  // scroll selected card into view
  useEffect(() => {
    if (!selected) return
    document.getElementById('card-' + selected)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [selected])

  function focusCard(s) {
    setSelected(s.docId)
    if (s.location && mapRef.current) {
      mapRef.current.setView([s.location.lat, s.location.lng], Math.max(mapRef.current.getZoom(), 13))
    }
  }

  return (
    <div className="dash">
      <header className="dash-top">
        <div className="dash-brand">
          <Link to="/" className="dash-logo">
            KURAL
          </Link>
          <div>
            <div className="dash-title">Control room</div>
            <div className="ta-sm">கட்டுப்பாட்டு அறை</div>
          </div>
          <span className={'live ' + (error ? 'off' : '')}>{error ? 'Offline' : '● Live'}</span>
        </div>

        <div className="stats">
          <Stat k="new" n={counts.new} />
          <Stat k="assigned" n={counts.assigned} />
          <Stat k="rescued" n={counts.rescued} />
        </div>

        <div className="controls">
          <div className="seg" role="tablist" aria-label="Filter">
            {['all', 'new', 'assigned', 'rescued'].map((f) => (
              <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)} role="tab" aria-selected={filter === f}>
                {f === 'all' ? 'All' : STATUS[f].en}
                <span className="ta-sm">{f === 'all' ? 'அனைத்தும்' : STATUS[f].ta}</span>
              </button>
            ))}
          </div>
          <label className="toggle">
            <input type="checkbox" checked={hideTest} onChange={(e) => setHideTest(e.target.checked)} />
            Hide TEST records
          </label>
        </div>
      </header>

      <div className="dash-body">
        <div className="map-wrap">
          <div ref={mapEl} className="map" />
          <div className="legend">
            <span><i className="dot critical" />Critical</span>
            <span><i className="dot high" />High</span>
            <span><i className="dot medium" />Medium</span>
            <span><i className="dot low" />Low</span>
            <span><i className="dot unknown" />Unknown</span>
            <span><i className="dot rescued" />Rescued</span>
          </div>
        </div>

        <section className="list" aria-live="polite">
          {error && (
            <div className="notice err">
              <b>Cannot read SOS data.</b> ({error.code || error.message})
              {error.code === 'permission-denied' && (
                <p>
                  Firestore rules block reading without login. In Firebase Console → Firestore → Rules, reading
                  currently needs a logged-in user. Login will be added later.
                </p>
              )}
            </div>
          )}
          {loading && !error && <div className="notice">Loading live SOS… · ஏற்றுகிறது…</div>}
          {!loading && !error && sorted.length === 0 && (
            <div className="notice">No SOS here. · SOS எதுவும் இல்லை.</div>
          )}

          {sorted.map((s) => (
            <SOSCard
              key={s.docId}
              s={s}
              now={now}
              selected={s.docId === selected}
              onSelect={() => focusCard(s)}
            />
          ))}
        </section>
      </div>
    </div>
  )
}

function Stat({ k, n }) {
  return (
    <div className={'stat stat-' + k}>
      <div className="stat-n">{n}</div>
      <div className="stat-l">
        {STATUS[k].en}
        <span className="ta-sm">{STATUS[k].ta}</span>
      </div>
    </div>
  )
}

function SOSCard({ s, now, selected, onSelect }) {
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [checking, setChecking] = useState(false)
  const p = prio(s.priority)

  async function recheck() {
    setChecking(true)
    setErr('')
    const input = { message: s.message, needs: s.needs, peopleCount: s.peopleCount, followUps: s.followUps || [] }
    let result
    try {
      result = await fetchAITriage(input)
    } catch {
      result = triageByRules(input)
      setErr('AI server not reachable – used keyword rules.')
    }
    try {
      await saveTriage(s.docId, result)
    } catch (e) {
      setErr(e.code === 'permission-denied' ? 'Not allowed by Firestore rules (login needed).' : e.message)
    } finally {
      setChecking(false)
    }
  }
  const st = stat(s.status)

  async function run(fn) {
    setBusy(true)
    setErr('')
    try {
      await fn()
      setChoosing(false)
    } catch (e) {
      setErr(e.code === 'permission-denied' ? 'Not allowed by Firestore rules (login needed).' : e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <article
      id={'card-' + s.docId}
      className={`sos-card ${st === 'rescued' ? 'is-rescued' : ''} ${selected ? 'is-selected' : ''}`}
      onClick={onSelect}
    >
      <div className="card-head">
        <span className={'badge badge-' + p}>
          {PRIORITY[p].en} <span className="ta-sm">{PRIORITY[p].ta}</span>
        </span>
        <span className={'status status-' + st}>{STATUS[st].en}</span>
        <span className="ago">{timeAgo(s.createdAtMs, now)}</span>
      </div>

      <div className="card-row">
        <span className="people">
          👥 {s.peopleCount || 1} <small>{(s.peopleCount || 1) === 1 ? 'person' : 'people'} · நபர்</small>
        </span>
        {!s.location && <span className="noloc">📍 No location</span>}
      </div>

      {s.needs?.length > 0 && (
        <div className="chips">
          {s.needs.map((id) => {
            const n = NEEDS.find((x) => x.id === id)
            return n ? (
              <span key={id} className="chip">
                {n.icon} {n.en} <span className="ta-sm">{n.ta}</span>
              </span>
            ) : (
              <span key={id} className="chip">{id}</span>
            )
          })}
        </div>
      )}

      {s.noDetails && (
        <div className="nodetails">📞 No details – call back <span className="ta-sm">விவரம் இல்லை – திரும்ப அழைக்கவும்</span></div>
      )}

      {(s.summary_en || s.summary_ta) && !s.noDetails && (
        <div className="ai">
          {s.summary_en && <p className="ai-en">{s.summary_en}</p>}
          {s.summary_ta && <p className="ai-ta">{s.summary_ta}</p>}
          {(s.danger && s.danger !== 'Not clear') || s.vulnerable?.length ? (
            <div className="ai-tags">
              {s.danger && s.danger !== 'Not clear' && <span className="danger">⚠️ {s.danger}</span>}
              {(s.vulnerable || []).map((v) => (
                <span key={v} className="vuln">{VULN[v] || v}</span>
              ))}
            </div>
          ) : null}
        </div>
      )}

      {s.message && <p className="msg">“{s.message}”</p>}

      {s.followUps?.length > 0 && (
        <ul className="fups">
          {s.followUps.map((f, i) => (
            <li key={i}>
              <span className="fq">{f.q_en}</span> <b>{f.answer}</b>
            </li>
          ))}
        </ul>
      )}

      <div className="ai-row" onClick={(e) => e.stopPropagation()}>
        {s.prioritySource ? (
          <span className={'src src-' + s.prioritySource}>{SOURCE[s.prioritySource] || s.prioritySource}</span>
        ) : (
          <span className="src">Not checked yet</span>
        )}
        {s.people && s.people !== s.peopleCount && <span className="src">AI count: {s.people}</span>}
        <button className="recheck" onClick={recheck} disabled={checking}>
          {checking ? 'Checking…' : '↻ Re-check with AI'}
        </button>
      </div>

      {st === 'assigned' && s.team && (
        <div className="team">
          {TEAMS.find((t) => t.id === s.team)?.icon || '🚩'} {s.team} on the way
        </div>
      )}

      {st !== 'rescued' && (
        <div className="actions" onClick={(e) => e.stopPropagation()}>
          {!choosing ? (
            <>
              <button className="act assign" disabled={busy} onClick={() => setChoosing(true)}>
                {st === 'assigned' ? 'Change team' : 'Assign team'}
                <span className="ta-sm">குழுவை ஒதுக்கு</span>
              </button>
              <button className="act rescued" disabled={busy} onClick={() => run(() => markRescued(s.docId))}>
                ✓ Rescued
                <span className="ta-sm">மீட்கப்பட்டது</span>
              </button>
            </>
          ) : (
            <div className="teams">
              {TEAMS.map((t) => (
                <button key={t.id} className="act team-btn" disabled={busy} onClick={() => run(() => assignTeam(s.docId, t.id))}>
                  {t.icon} {t.id}
                  <span className="ta-sm">{t.ta}</span>
                </button>
              ))}
              <button className="act cancel" onClick={() => setChoosing(false)}>
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
      {st === 'rescued' && <div className="done">✓ Rescued · மீட்கப்பட்டது</div>}
      {err && <div className="card-err">{err}</div>}
    </article>
  )
}
