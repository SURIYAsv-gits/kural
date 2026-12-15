// Control room (officer) Firebase connection — kept SEPARATE from the victim one.
//
// Why: the victim side uses Anonymous Auth + a persistent, multi-tab offline cache.
// Sharing one Firebase instance meant that logging in/out as officer switched the user
// under every open tab, listeners could run with the wrong (anonymous / old) credentials
// and fail with permission-denied, and old cards came back from the disk cache.
// This instance has its own login (stored separately) and a memory-only cache, so officer
// data (incl. phone numbers) is never kept on disk and logging out never touches victims.
import { initializeApp } from 'firebase/app'
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  connectAuthEmulator
} from 'firebase/auth'
import {
  initializeFirestore,
  memoryLocalCache,
  connectFirestoreEmulator,
  collection,
  query,
  orderBy,
  onSnapshot,
  doc,
  updateDoc,
  deleteDoc,
  getDocFromServer,
  serverTimestamp
} from 'firebase/firestore'
import { firebaseConfig, saveTriage as saveTriageWith } from './firebase.js'
import { isOfficerUser } from './officers.js'

const officerApp = initializeApp(firebaseConfig, 'kural-officer')
export const officerAuth = getAuth(officerApp)
export const officerDb = initializeFirestore(officerApp, { localCache: memoryLocalCache() })

if (import.meta.env?.VITE_USE_EMULATORS === '1') {
  connectAuthEmulator(officerAuth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(officerDb, '127.0.0.1', 8080)
}

export function onOfficerAuthChanged(cb) {
  return onAuthStateChanged(officerAuth, cb)
}

export function officerLogin(email, password) {
  return signInWithEmailAndPassword(officerAuth, email.trim(), password)
}

export function logout() {
  return signOut(officerAuth)
}

/**
 * Live list of all SOS (newest first) for a confirmed officer.
 * - starts only when Firebase Auth has confirmed an officer session
 * - on an error (e.g. permission-denied while the session is still being restored) it waits for
 *   auth, refreshes the token and retries automatically (2 s, 4 s, 8 s … max 30 s)
 * - reports the connection state so the UI never shows old cards as "live"
 *
 * onState({ conn: 'connecting'|'live'|'stale'|'error'|'signed-out', rows?, error?, retryInMs? })
 * Returns a stop function.
 */
export function watchAllSOSLive(onState) {
  const q = query(collection(officerDb, 'sos'), orderBy('createdAt', 'desc'))
  let unsub = null
  let timer = null
  let stopped = false
  let attempt = 0
  let hadLive = false

  async function start() {
    if (stopped) return
    await officerAuth.authStateReady()
    const user = officerAuth.currentUser
    if (stopped) return
    if (!isOfficerUser(user)) return onState({ conn: 'signed-out' })
    onState({ conn: hadLive ? 'stale' : 'connecting' })
    unsub = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        const rows = snap.docs.map((d) => {
          const data = d.data({ serverTimestamps: 'estimate' })
          return {
            ...data,
            docId: d.id,
            createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now()
          }
        })
        if (!snap.metadata.fromCache) {
          hadLive = true
          attempt = 0
        }
        // fromCache = not confirmed by the server (offline / reconnecting)
        onState({ conn: snap.metadata.fromCache ? (hadLive ? 'stale' : 'connecting') : 'live', rows })
      },
      async (error) => {
        unsub = null // a Firestore listener stops for good after an error: we must restart it
        if (stopped) return
        const retryInMs = Math.min(30000, 2000 * 2 ** attempt++)
        onState({ conn: 'error', error, retryInMs })
        if (error.code === 'permission-denied') {
          // the session may still be restoring, or the token may be old: wait and refresh it
          try {
            await officerAuth.authStateReady()
            await officerAuth.currentUser?.getIdToken(true)
          } catch {
            /* retry anyway */
          }
        }
        timer = setTimeout(start, retryInMs)
      }
    )
  }

  start()
  return () => {
    stopped = true
    clearTimeout(timer)
    unsub?.()
  }
}

export function assignTeam(docId, team) {
  return updateDoc(doc(officerDb, 'sos', docId), { status: 'assigned', team, assignedAt: serverTimestamp() })
}

export function markRescued(docId) {
  return updateDoc(doc(officerDb, 'sos', docId), { status: 'rescued', rescuedAt: serverTimestamp() })
}

export function saveTriageAsOfficer(docId, t) {
  return saveTriageWith(docId, t, officerDb)
}

const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'timeout' })), ms))])

/**
 * Delete many SOS and report exactly what happened.
 * - one at a time: in the browser SDK, deletes sent together share one connection; if one is refused
 *   the connection restarts and the others can be reported as failed even though they were deleted
 * - every reported failure is double-checked on the server: if the record is gone, it counts as deleted
 * Returns { deleted: [ids], failed: [{ id, code }] }.
 */
export async function deleteSOSMany(docIds, onProgress) {
  const deleted = []
  const failed = []
  for (const id of docIds) {
    try {
      await withTimeout(deleteDoc(doc(officerDb, 'sos', id)), 15000)
      deleted.push(id)
    } catch (e) {
      let gone = false
      try {
        gone = !(await withTimeout(getDocFromServer(doc(officerDb, 'sos', id)), 10000)).exists()
      } catch {
        /* cannot check: keep it as failed */
      }
      if (gone) deleted.push(id)
      else failed.push({ id, code: e?.code || e?.message || 'error' })
    }
    onProgress?.(deleted.length + failed.length, docIds.length)
  }
  return { deleted, failed }
}
