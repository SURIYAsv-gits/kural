// Firebase setup for KURAL.
// The web config is public by design; security comes from Firestore rules (see firestore.rules).
import { initializeApp } from 'firebase/app'
import {
  getAuth,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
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
  collection,
  query,
  orderBy,
  updateDoc,
  arrayUnion,
  writeBatch,
  connectFirestoreEmulator
} from 'firebase/firestore'

const firebaseConfig = {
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

// ---------- Auth ----------
export const auth = getAuth(app)

// For local testing only: `VITE_USE_EMULATORS=1 npm run dev` with the Firebase emulators running.
if (import.meta.env?.VITE_USE_EMULATORS === '1') {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(db, '127.0.0.1', 8080)
}

export { onAuthStateChanged }

const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))])

/**
 * Victim phones: signed in silently with Anonymous Auth (no screen).
 * Re-uses the saved user (works offline after the first visit).
 * Returns the user, or null if it is not possible right now (e.g. offline on first use).
 */
export async function ensureVictimUser(timeoutMs = 8000) {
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

export function officerLogin(email, password) {
  return signInWithEmailAndPassword(auth, email.trim(), password)
}

export function logout() {
  return signOut(auth)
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
    .catch((err) => {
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

// ---------- Control room (dashboard) ----------

/** Live list of all SOS, newest first. Returns an unsubscribe function. */
export function watchAllSOS(onData, onError) {
  const q = query(collection(db, 'sos'), orderBy('createdAt', 'desc'))
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => {
          // 'estimate' gives a time for SOS whose server timestamp is still pending
          const data = d.data({ serverTimestamps: 'estimate' })
          return {
            ...data,
            docId: d.id,
            createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now()
          }
        })
      )
    },
    onError
  )
}

export function assignTeam(docId, team) {
  return updateDoc(doc(db, 'sos', docId), { status: 'assigned', team, assignedAt: serverTimestamp() })
}

export function markRescued(docId) {
  return updateDoc(doc(db, 'sos', docId), { status: 'rescued', rescuedAt: serverTimestamp() })
}

/** Save a triage result (from AI or rules) onto the SOS document. */
export function saveTriage(docId, t) {
  return updateDoc(doc(db, 'sos', docId), {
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

/** Officers: delete many SOS documents (batches of 400). */
export async function deleteSOSMany(docIds) {
  for (let i = 0; i < docIds.length; i += 400) {
    const batch = writeBatch(db)
    docIds.slice(i, i + 400).forEach((id) => batch.delete(doc(db, 'sos', id)))
    await batch.commit()
  }
}
