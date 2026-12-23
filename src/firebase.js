// Firebase setup for KURAL.
// The web config is public by design; security comes from Firestore rules (see firestore.rules).
import { initializeApp } from 'firebase/app'
import {
  getAuth,
  signInAnonymously,
  connectAuthEmulator
} from 'firebase/auth'
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  setDoc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  arrayUnion,
  getDocFromServer,
  connectFirestoreEmulator
} from 'firebase/firestore'

export const firebaseConfig = {
  apiKey: 'AIzaSyCFrJH9bZimb0cxd_Er_rNxurLEkojrfg8',
  authDomain: 'kural-b0cc6.firebaseapp.com',
  projectId: 'kural-b0cc6',
  storageBucket: 'kural-b0cc6.firebasestorage.app',
  messagingSenderId: '986964427989',
  appId: '1:986964427989:web:36807be1e24459e8c4ce5c'
}

export const app = initializeApp(firebaseConfig)

// Offline persistence: writes made with no internet are stored in IndexedDB
// on the phone and sent automatically when the network returns.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
})

// ---------- Victim auth (anonymous) ----------
// Officers use a SEPARATE Firebase instance: see officerFirebase.js
export const auth = getAuth(app)

// For local testing only: `VITE_USE_EMULATORS=1 npm run dev` with the Firebase emulators running.
if (import.meta.env?.VITE_USE_EMULATORS === '1') {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(db, '127.0.0.1', 8080)
}

const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))])

/**
 * Victim phones: signed in silently with Anonymous Auth (no screen).
 * Re-uses the saved user (works offline after the first visit).
 * Returns the user, or null if it is not possible right now (e.g. offline on first use).
 */
let signingIn = null
export function ensureVictimUser(timeoutMs = 8000) {
  // one sign-in at a time: two parallel calls must not create two anonymous users
  if (!signingIn) signingIn = ensureVictimUserOnce(timeoutMs).finally(() => (signingIn = null))
  return signingIn
}

async function ensureVictimUserOnce(timeoutMs) {
  try {
    await withTimeout(auth.authStateReady(), timeoutMs)
  } catch {
    /* continue */
  }
  if (auth.currentUser) return auth.currentUser
  if (!navigator.onLine) return null
  try {
    const cred = await withTimeout(signInAnonymously(auth), timeoutMs)
    return cred.user
  } catch {
    return null
  }
}

/**
 * Save an SOS to the "sos" collection.
 * Returns immediately (the write is queued locally). `onSent` is called once
 * the Firebase server has confirmed it, which may be much later if offline.
 * `onError` is called if the server rejects it (e.g. security rules).
 * Returns an unsubscribe function.
 */
export function saveSOS(sos, { onSent, onError } = {}) {
  const ref = doc(db, 'sos', sos.id)

  const data = {
    id: sos.id,
    createdAt: serverTimestamp(),
    location: sos.location ? { lat: sos.location.lat, lng: sos.location.lng } : null,
    peopleCount: sos.people,
    needs: sos.needs,
    message: sos.message,
    status: 'new',
    priority: 'unknown',
    ownerUid: sos.ownerUid
  }
  if (sos.phone) data.phone = sos.phone

  let done = false
  const finish = () => {
    if (done) return
    done = true
    unsub()
    onSent?.()
  }

  // Watch the document: when it no longer has pending writes and comes from
  // the server, Firebase has it.
  const unsub = onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.exists() && !snap.metadata.hasPendingWrites && !snap.metadata.fromCache) finish()
    },
    () => {}
  )

  setDoc(ref, data)
    .then(finish)
    .catch(async (err) => {
      if (done) return
      // Saved twice (e.g. the app was reopened while the first copy was uploading): the second
      // write is refused, but the SOS is already on the server → treat it as received.
      if (err && err.code === 'permission-denied') {
        try {
          if ((await getDocFromServer(ref)).exists()) return finish()
        } catch {
          /* not readable → real error */
        }
      }
      if (done) return
      done = true
      unsub()
      onError?.(err)
    })

  return () => {
    done = true
    unsub()
  }
}

/** true / false if the server has this SOS (null if it cannot be checked now). */
export async function sosExistsOnServer(id) {
  try {
    return (await withTimeout(getDocFromServer(doc(db, 'sos', id)), 8000)).exists()
  } catch {
    return null
  }
}

/** Save a triage result (from AI or rules) onto the SOS document. */
export function saveTriage(docId, t, database = db) {
  return updateDoc(doc(database, 'sos', docId), {
    priority: t.priority,
    people: t.people,
    vulnerable: t.vulnerable || [],
    danger: t.danger || '',
    summary_en: t.summary_en || '',
    summary_ta: t.summary_ta || '',
    prioritySource: t.source,
    noDetails: t.noDetails === true,
    triagedAt: serverTimestamp()
  })
}

/**
 * Victim's phone: watch its own SOS document live. Returns unsubscribe.
 * If the listener is refused (e.g. sign-in not ready yet) it retries every 10 s.
 */
export function watchSOS(docId, onChange) {
  let unsub = () => {}
  let timer = null
  let stopped = false
  const start = () => {
    unsub = onSnapshot(
      doc(db, 'sos', docId),
      { includeMetadataChanges: true },
      (snap) =>
        onChange({
          exists: snap.exists(),
          data: snap.exists() ? snap.data({ serverTimestamps: 'estimate' }) : null,
          confirmed: snap.exists() && !snap.metadata.fromCache && !snap.metadata.hasPendingWrites
        }),
      () => {
        onChange({ exists: false, data: null, confirmed: false, error: true })
        if (!stopped) timer = setTimeout(start, 10000)
      }
    )
  }
  start()
  return () => {
    stopped = true
    clearTimeout(timer)
    unsub()
  }
}

/** Add the victim's follow-up answers to the SOS document. */
export function saveFollowUps(docId, answers) {
  return updateDoc(doc(db, 'sos', docId), { followUps: arrayUnion(...answers) })
}
