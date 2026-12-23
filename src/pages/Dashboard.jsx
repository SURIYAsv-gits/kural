import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { watchAllSOSLive, assignTeam, markRescued, saveTriageAsOfficer, logout, deleteSOSMany, importSmsSOS, mergeSmsCopy } from '../officerFirebase.js'
import { parseSmsText } from '../../shared/sms.js'
import { useAuthUser } from '../useAuthUser.js'
import { isOfficerUser } from '../officers.js'
import { formatPhone } from '../phone.js'
import { fetchAITriage } from '../triage.js'
import { triageByRules } from '../../shared/triageRules.js'
import { NEEDS } from '../needs.js'
import { TEAMS } from '../teams.js'
import { useAddress, getAddress, requestAddress, subscribeAddresses, coordsText } from '../geocode.js'
import './dashboard.css'

const PRIORITY = {
  critical: { rank: 0, en: 'Critical', ta: 'மிக அவசரம்' },
  high: { rank: 1, en: 'High', ta: 'அவசரம்' },
  medium: { rank: 2, en: 'Medium', ta: 'நடுத்தரம்' },
  low: { rank: 3, en: 'Low', ta: 'குறைவு' },
  unknown: { rank: 4, en: 'Unknown', ta: 'தெரியவில்லை' }
}
const prio = (p) => {
  const k = String(p || '').toLowerCase()
  return PRIORITY[k] ? k : 'unknown'
}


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

/** A TEST record = message has the word "TEST" (capitals, whole word). */
export const isTestRecord = (s) => /\bTEST\b/.test(s.message || '')

/** /dashboard only for logged-in officers; others go to /login. */
export default function DashboardGate() {
  const user = useAuthUser()
  if (user === undefined) return <div className="page center">Loading… · ஏற்றுகிறது…</div>
  if (!isOfficerUser(user)) return <Navigate to="/login" replace />
  return <Dashboard user={user} />
}

function Dashboard({ user }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [list, setList] = useState([])
  // connecting | live | stale (server not reachable, last data) | error
  const [conn, setConn] = useState('connecting')
  const [error, setError] = useState(null)
  const [retryAt, setRetryAt] = useState(0)
  const [filter, setFilter] = useState('all')
  const [hideTest, setHideTest] = useState(true)
  const [selected, setSelected] = useState(null)
  const [now, setNow] = useState(Date.now())

  // Live data: started only for a confirmed officer (this component only renders then),
  // restarted automatically after errors, stopped on logout/unmount.
  useEffect(() => {
    return watchAllSOSLive((st) => {
      setConn(st.conn)
      if (st.rows) setList(st.rows)
      if (st.conn === 'error') {
        setError(st.error)
        setList([]) // never show old cards as if they were live
        setRetryAt(Date.now() + st.retryInMs)
      } else {
        setError(null)
      }
    })
  }, [user.uid])

  // countdown for the retry message
  const [, setTick] = useState(0)
  useEffect(() => {
    if (conn !== 'error') return
    const t = setInterval(() => setTick((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [conn])

  // refresh "time waiting" every 30 s
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(t)
  }, [])

  // SMS copies: if the same SOS also arrived over the internet, show ONE card and merge them.
  const internetIds = useMemo(() => new Set(list.filter((s) => s.via !== 'sms').map((s) => s.docId)), [list])
  const smsDuplicates = useMemo(() => list.filter((s) => s.via === 'sms' && internetIds.has(s.id)), [list, internetIds])
  const merging = useRef(new Set())
  useEffect(() => {
    if (conn !== 'live') return
    smsDuplicates.forEach((sms) => {
      if (merging.current.has(sms.docId)) return
      merging.current.add(sms.docId)
      const internet = list.find((x) => x.docId === sms.id)
      mergeSmsCopy(internet, sms).catch(() => merging.current.delete(sms.docId))
    })
  }, [smsDuplicates, conn, list])
  const deduped = useMemo(() => list.filter((s) => !(s.via === 'sms' && internetIds.has(s.id))), [list, internetIds])

  const visible = useMemo(
    () => (hideTest ? deduped.filter((s) => !isTestRecord(s)) : deduped),
    [deduped, hideTest]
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
      return (b.createdAtMs || 0) - (a.createdAtMs || 0) // newest first within the same priority
    })
  }, [visible, filter])

  // ---------- map ----------
  const mapEl = useRef(null)
  const mapRef = useRef(null)
  const layerRef = useRef(null)
  const markersRef = useRef({})
  const popupForRef = useRef(null) // docId whose pin popup the officer opened
  const rebuildingRef = useRef(false)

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
    rebuildingRef.current = true
    layer.clearLayers()
    rebuildingRef.current = false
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
      m.bindPopup(() => pinPopupHtml(s), { maxWidth: 260, autoPan: false })
      m.on('click', () => {
        popupForRef.current = s.docId
        requestAddress(s.location.lat, s.location.lng)
        setSelected(s.docId)
      })
      m.on('popupclose', () => {
        if (!rebuildingRef.current && popupForRef.current === s.docId) popupForRef.current = null
      })
      m.addTo(layer)
      markersRef.current[s.docId] = m
      if (popupForRef.current === s.docId) m.openPopup() // keep it open when the list re-renders
    })
  }, [sorted, selected])

  // an address arrived → refresh the open pin popup
  useEffect(
    () =>
      subscribeAddresses(() => {
        const m = popupForRef.current && markersRef.current[popupForRef.current]
        if (m && m.isPopupOpen()) m.getPopup().update()
      }),
    []
  )

  // scroll selected card into view
  useEffect(() => {
    if (!selected) return
    document.getElementById('card-' + selected)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [selected])

  function focusCard(s) {
    if (popupForRef.current !== s.docId) popupForRef.current = null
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
          <span className={'live ' + (conn === 'live' ? '' : conn === 'error' ? 'off' : 'wait')}>
            {conn === 'live' ? '● Live' : conn === 'error' ? 'Not connected' : conn === 'stale' ? 'Reconnecting…' : 'Connecting…'}
          </span>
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
          <button className="small-btn sms-btn" onClick={() => setImportOpen(true)}>
            📩 Import SMS
          </button>
          <button className="small-btn danger-btn" onClick={() => setConfirmDelete(true)}>
            🗑 Delete TEST records
          </button>
          <span className="officer">
            👮 {user.email}
            <button className="small-btn" onClick={() => logout()}>
              Logout
              <span className="ta-sm">வெளியேறு</span>
            </button>
          </span>
          <label className="toggle">
            <input type="checkbox" checked={hideTest} onChange={(e) => setHideTest(e.target.checked)} />
            Hide TEST records
          </label>
        </div>
      </header>
      {importOpen && (
        <ImportSmsDialog
          officerEmail={user.email}
          onClose={() => setImportOpen(false)}
          onShow={(docId) => {
            setImportOpen(false)
            setHideTest(false)
            setFilter('all')
            setTimeout(() => {
              const row = list.find((x) => x.docId === docId)
              if (row) focusCard(row)
              else setSelected(docId)
            }, 300)
          }}
        />
      )}
      {confirmDelete && <DeleteTestDialog list={list} live={conn === 'live'} onClose={() => setConfirmDelete(false)} />}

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
          {conn === 'error' && error && (
            <div className="notice err" role="alert">
              <b>Cannot load SOS data right now.</b> ({error.code || error.message})
              {error.code === 'permission-denied' ? (
                <p>
                  Firebase refused access for <b>{user.email}</b>. This usually happens for a moment while the login is
                  being restored. If it keeps happening: check this email is in the officer list in the Firestore rules
                  (and published), then log out and log in again.
                </p>
              ) : (
                <p>Check the internet connection.</p>
              )}
              <p>
                Trying again automatically in {Math.max(0, Math.ceil((retryAt - Date.now()) / 1000))} s… ·
                தானாக மீண்டும் முயற்சிக்கிறது
              </p>
            </div>
          )}
          {conn === 'stale' && (
            <div className="notice warn" role="status">
              <b>Not live:</b> connection lost. Showing the last data received – reconnecting… · நேரலை இல்லை
            </div>
          )}
          {conn === 'connecting' && <div className="notice">Loading live SOS… · ஏற்றுகிறது…</div>}
          {conn === 'live' && sorted.length === 0 && <div className="notice">No SOS here. · SOS எதுவும் இல்லை.</div>}

          {sorted.map((s) => (
            <SOSCard
              key={s.docId}
              dim={conn !== 'live'}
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

const DELETE_REASONS = {
  'permission-denied': 'not allowed by the Firestore rules (is this email in the officer list, and are the rules published?)',
  'not-found': 'already deleted',
  timeout: 'no answer from the server in 15 s (internet connection?)',
  unavailable: 'server not reachable (internet connection?)',
  unauthenticated: 'login expired – log out and log in again'
}

function DeleteTestDialog({ list, live, onClose }) {
  // Freeze the list when the dialog opens: exactly these records are deleted.
  const [targets] = useState(() => list.filter(isTestRecord))
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [result, setResult] = useState(null) // { deleted, failed }
  const stillListed = list.filter(isTestRecord).length // live count after deleting

  async function run() {
    setBusy(true)
    try {
      setResult(await deleteSOSMany(targets.map((t) => t.docId), (n) => setProgress(n)))
    } finally {
      setBusy(false)
    }
  }

  const groups = {}
  result?.failed.forEach((f) => (groups[f.code] = (groups[f.code] || 0) + 1))

  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-labelledby="del-title">
      <div className="modal">
        <h2 id="del-title">Delete TEST records?</h2>
        <p className="ta-sm">TEST பதிவுகளை நீக்கவா?</p>
        {result ? (
          <>
            <p className={result.failed.length ? 'warn-text' : 'ok'}>
              ✓ Deleted {result.deleted.length} of {targets.length}.
              {result.failed.length > 0 && ` ✗ Could not delete ${result.failed.length}.`}
            </p>
            {result.failed.length > 0 && (
              <ul className="del-list">
                {Object.entries(groups).map(([code, n]) => (
                  <li key={code}>
                    {n} × {code}: {DELETE_REASONS[code] || 'unexpected error'}
                  </li>
                ))}
              </ul>
            )}
            {live && result.failed.length === 0 && stillListed === 0 && <p className="ta-sm">No TEST records left.</p>}
            {live && stillListed > 0 && <p className="ta-sm">TEST records still on the live list: {stillListed}</p>}
            <button className="act assign" onClick={onClose}>Close</button>
          </>
        ) : !live ? (
          <>
            <p>The list is not live right now, so it may be out of date. Wait until it shows “● Live”, then try again.</p>
            <button className="act assign" onClick={onClose}>Close</button>
          </>
        ) : targets.length === 0 ? (
          <>
            <p>No SOS has the word "TEST" in its message.</p>
            <button className="act assign" onClick={onClose}>Close</button>
          </>
        ) : (
          <>
            <p>
              This permanently deletes <b>{targets.length}</b> SOS whose message contains the word <b>TEST</b>. This
              cannot be undone.
            </p>
            <ul className="del-list">
              {targets.slice(0, 6).map((t) => (
                <li key={t.docId}>“{(t.message || '').slice(0, 70)}”</li>
              ))}
              {targets.length > 6 && <li>…and {targets.length - 6} more</li>}
            </ul>
            <div className="actions">
              <button className="act cancel" onClick={onClose} disabled={busy}>Cancel</button>
              <button className="act team-btn" onClick={run} disabled={busy}>
                {busy ? `Deleting… ${progress}/${targets.length}` : `Yes, delete ${targets.length}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

const IMPORT_OUTCOME = {
  created: '✓ Imported as a new SOS card (via SMS).',
  'merged-existing': '✓ This SOS had already arrived over the internet. No duplicate was made: the card is now marked “via SMS”.',
  'already-imported': '✓ This SMS was already imported earlier. No duplicate was made.'
}

function ImportSmsDialog({ officerEmail, onClose, onShow }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null) // { outcome, docId, triage }
  const [err, setErr] = useState('')
  const parsed = useMemo(() => (text.trim() ? parseSmsText(text) : null), [text])
  const d = parsed?.data

  async function run() {
    setBusy(true)
    setErr('')
    try {
      const res = await importSmsSOS(d, text, officerEmail)
      let triage = null
      if (res.outcome === 'created') {
        // same AI triage as every SOS: Gemini → Groq → rules (rules here if the server cannot be reached)
        const input = { message: d.message, needs: d.needs, peopleCount: d.peopleCount }
        try {
          triage = await fetchAITriage(input)
        } catch {
          triage = triageByRules(input)
        }
        await saveTriageAsOfficer(res.docId, triage).catch(() => {})
      }
      setDone({ ...res, triage })
    } catch (e) {
      setErr(
        e.code === 'permission-denied'
          ? 'Not allowed by the Firestore rules. Publish the latest firestore.rules (they allow officers to import SMS).'
          : 'Could not import: ' + (e.code || e.message)
      )
    } finally {
      setBusy(false)
    }
  }

  const needLabel = (id) => NEEDS.find((n) => n.id === id)?.en || id
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-labelledby="imp-title">
      <div className="modal wide">
        <h2 id="imp-title">📩 Import SMS</h2>
        <p className="ta-sm">SMS ஐ இங்கே ஒட்டவும் · Paste the SOS text message received on the control room phone.</p>
        {done ? (
          <>
            <p className="ok">{IMPORT_OUTCOME[done.outcome]}</p>
            {done.triage && (
              <p>
                Priority: <b>{PRIORITY[prio(done.triage.priority)].en}</b> ({SOURCE[done.triage.source] || done.triage.source})
                {done.triage.summary_en && <> – {done.triage.summary_en}</>}
              </p>
            )}
            <div className="actions">
              <button className="act cancel" onClick={() => { setDone(null); setText('') }}>Import another</button>
              <button className="act assign" onClick={() => onShow(done.docId)}>Show card</button>
            </div>
          </>
        ) : (
          <>
            <textarea
              className="sms-input"
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="KURAL SOS mxv1k9qa-8oy1g | 13.08270,80.27070 | 3p | WC | 9876543210 | thanni varudhu"
              autoFocus
            />
            {parsed && (
              <div className="sms-preview">
                <div><span>SOS id</span><b>{d.sosId || '—'}</b></div>
                <div><span>Location</span><b>{d.location ? `${d.location.lat}, ${d.location.lng}` : '—'}</b></div>
                <div><span>People</span><b>{d.peopleCount}</b></div>
                <div><span>Needs</span><b>{d.needs.length ? d.needs.map(needLabel).join(', ') : '—'}</b></div>
                <div><span>Phone</span><b>{d.phone ? formatPhone(d.phone) : '—'}</b></div>
                <div><span>Message</span><b>{d.message || '—'}</b></div>
              </div>
            )}
            {parsed?.errors.map((e) => <p key={e} className="card-err">✗ {e}</p>)}
            {parsed?.warnings.map((w) => <p key={w} className="warn-text small">⚠ {w}</p>)}
            {err && <p className="card-err">{err}</p>}
            <div className="actions">
              <button className="act cancel" onClick={onClose} disabled={busy}>Cancel</button>
              <button className="act team-btn" onClick={run} disabled={busy || !parsed || parsed.errors.length > 0}>
                {busy ? 'Importing…' : 'Import'}
              </button>
            </div>
          </>
        )}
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

const esc = (t) =>
  String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

/** HTML for a map pin popup (Leaflet needs a string). The address comes from the cache. */
function pinPopupHtml(s) {
  const p = prio(s.priority)
  const a = getAddress(s.location.lat, s.location.lng)
  const addr =
    !a || a.status === 'loading'
      ? '<span class="pop-muted">Finding address…</span>'
      : a.status === 'ok'
      ? esc(a.text)
      : esc(coordsText(s.location.lat, s.location.lng))
  const n = s.peopleCount || 1
  return `<div class="pin-pop"><b>${esc(PRIORITY[p].en)}</b> · ${n} ${n === 1 ? 'person' : 'people'}<br>📍 ${addr}${
    s.message ? `<br><span class="pop-muted">“${esc(String(s.message).slice(0, 80))}”</span>` : ''
  }</div>`
}

/** Readable address under the card header (dashboard only; never saved). */
function AddressLine({ location }) {
  const a = useAddress(location)
  if (!a) return null
  return (
    <div className="addr" title={coordsText(location.lat, location.lng)}>
      📍{' '}
      {a.status === 'loading' ? (
        <span className="addr-wait">Finding address…</span>
      ) : a.status === 'ok' ? (
        a.text
      ) : (
        <span className="addr-wait">{coordsText(location.lat, location.lng)}</span>
      )}
    </div>
  )
}

function SOSCard({ s, now, selected, onSelect, dim }) {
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
    } catch (e) {
      result = triageByRules(input)
      setErr(
        e.message === 'http_429'
          ? 'Too many AI requests – wait a minute. Used keyword rules for now.'
          : 'AI server not reachable – used keyword rules.'
      )
    }
    try {
      await saveTriageAsOfficer(s.docId, result)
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
      className={`sos-card ${st === 'rescued' ? 'is-rescued' : ''} ${selected ? 'is-selected' : ''} ${dim ? 'is-stale' : ''}`}
      onClick={onSelect}
    >
      <div className="card-head">
        <span className={'badge badge-' + p}>
          {PRIORITY[p].en} <span className="ta-sm">{PRIORITY[p].ta}</span>
        </span>
        <span className={'status status-' + st}>{STATUS[st].en}</span>
        {s.via === 'sms' && <span className="via">📩 via SMS</span>}
        {s.via === 'internet+sms' && <span className="via">🌐 + 📩 SMS</span>}
        <span className="ago">{timeAgo(s.createdAtMs, now)}</span>
      </div>

      <div className="card-row">
        <span className="people">
          👥 {s.peopleCount || 1} <small>{(s.peopleCount || 1) === 1 ? 'person' : 'people'} · நபர்</small>
        </span>
        {!s.location && <span className="noloc">📍 No location</span>}
        {s.phone && (
          <a className="call" href={`tel:+91${s.phone}`} onClick={(e) => e.stopPropagation()}>
            📞 {formatPhone(s.phone)}
          </a>
        )}
      </div>

      {s.location && typeof s.location.lat === 'number' && <AddressLine location={s.location} />}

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
