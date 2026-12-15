// Firestore rules tests against the local emulators (Auth + Firestore).
// Run: npm run test:rules   (needs Java and firebase-tools: npm i -g firebase-tools)
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { initializeApp, deleteApp } from 'firebase/app'
import { getAuth, connectAuthEmulator, signInAnonymously, createUserWithEmailAndPassword, signOut } from 'firebase/auth'
import {
  getFirestore, connectFirestoreEmulator, doc, setDoc, getDoc, updateDoc, deleteDoc, getDocs,
  collection, serverTimestamp, arrayUnion, terminate, Timestamp
} from 'firebase/firestore'

const PROJECT = 'demo-kural'
const OFFICER = 'suriyavkl235@gmail.com'
let n = 0

async function client(kind, email) {
  const app = initializeApp({ projectId: PROJECT, apiKey: 'fake-api-key' }, 'c' + n++)
  const auth = getAuth(app)
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  const db = getFirestore(app)
  connectFirestoreEmulator(db, '127.0.0.1', 8080)
  if (kind === 'anon') await signInAnonymously(auth)
  if (kind === 'password') await createUserWithEmailAndPassword(auth, email, 'secret123')
  return { app, auth, db, uid: auth.currentUser?.uid }
}

const ok = (p) => assert.doesNotReject(p)
const denied = async (p) => {
  await assert.rejects(p, (e) => e.code === 'permission-denied' || /PERMISSION_DENIED/.test(e.message))
}

function newSOS(uid, extra = {}) {
  return {
    id: 'X', createdAt: serverTimestamp(), location: { lat: 13, lng: 80 }, peopleCount: 2, needs: ['water'],
    message: 'TEST rules', status: 'new', priority: 'unknown', ownerUid: uid, ...extra
  }
}

let victim, other, officer, stranger, nobody
before(async () => {
  victim = await client('anon')
  other = await client('anon')
  officer = await client('password', OFFICER)
  stranger = await client('password', 'someone@example.com')
  nobody = await client('none')
})

test('victim can create own SOS (with and without phone)', async () => {
  await ok(setDoc(doc(victim.db, 'sos', 'A'), { ...newSOS(victim.uid), id: 'A' }))
  await ok(setDoc(doc(victim.db, 'sos', 'P'), { ...newSOS(victim.uid, { phone: '9876543210' }), id: 'P' }))
})

test('create is refused: wrong owner, not signed in, bad shape', async () => {
  await denied(setDoc(doc(victim.db, 'sos', 'B'), { ...newSOS(other.uid), id: 'B' }))
  await denied(setDoc(doc(nobody.db, 'sos', 'C'), { ...newSOS('x'), id: 'C' }))
  await denied(setDoc(doc(victim.db, 'sos', 'D'), { ...newSOS(victim.uid, { status: 'rescued' }), id: 'D' }))
  await denied(setDoc(doc(victim.db, 'sos', 'E'), { ...newSOS(victim.uid, { team: 'Boat team' }), id: 'E' }))
  await denied(setDoc(doc(victim.db, 'sos', 'F'), { ...newSOS(victim.uid, { phone: '12345' }), id: 'F' }))
  await denied(setDoc(doc(victim.db, 'sos', 'G'), { ...newSOS(victim.uid, { message: 'x'.repeat(1001) }), id: 'G' }))
})

test('victim reads only own SOS; others cannot', async () => {
  await ok(getDoc(doc(victim.db, 'sos', 'A')))
  await denied(getDoc(doc(other.db, 'sos', 'A')))
  await denied(getDoc(doc(stranger.db, 'sos', 'A')))
  await denied(getDoc(doc(nobody.db, 'sos', 'A')))
  await ok(getDoc(doc(other.db, 'sos', 'does-not-exist-yet'))) // listening before own SOS arrives
})

test('only officers can list all SOS', async () => {
  await ok(getDocs(collection(officer.db, 'sos')))
  await denied(getDocs(collection(victim.db, 'sos')))
  await denied(getDocs(collection(stranger.db, 'sos')))
  await denied(getDocs(collection(nobody.db, 'sos')))
})

test('victim updates only followUps, AI fields and phone on own SOS', async () => {
  const ref = doc(victim.db, 'sos', 'A')
  await ok(updateDoc(ref, { followUps: arrayUnion({ topic: 'water', answer: 'Knee' }) }))
  await ok(updateDoc(ref, {
    priority: 'high', people: 3, vulnerable: ['child'], danger: 'Flood', summary_en: 'x', summary_ta: 'y',
    prioritySource: 'rules', noDetails: false, triagedAt: serverTimestamp()
  }))
  await ok(updateDoc(ref, { phone: '9123456789' }))
  await denied(updateDoc(ref, { status: 'rescued' }))
  await denied(updateDoc(ref, { team: 'Boat team' }))
  await denied(updateDoc(ref, { ownerUid: other.uid }))
  await denied(updateDoc(ref, { message: 'changed' }))
  await denied(updateDoc(ref, { priority: 'super' }))
  await denied(updateDoc(ref, { phone: 'abc' }))
  await denied(updateDoc(doc(other.db, 'sos', 'A'), { followUps: [] }))
})

test('officer assigns, rescues, re-checks; stranger and victim cannot delete', async () => {
  const ref = doc(officer.db, 'sos', 'A')
  await ok(updateDoc(ref, { status: 'assigned', team: 'Boat team', assignedAt: serverTimestamp() }))
  await ok(updateDoc(ref, { status: 'rescued', rescuedAt: serverTimestamp() }))
  await ok(updateDoc(ref, { priority: 'critical', prioritySource: 'gemini' }))
  await denied(updateDoc(ref, { ownerUid: 'someone-else' }))
  await denied(updateDoc(doc(stranger.db, 'sos', 'A'), { status: 'assigned' }))
  await denied(deleteDoc(doc(victim.db, 'sos', 'A')))
  await denied(deleteDoc(doc(stranger.db, 'sos', 'A')))
})

test('officer can manage an old SOS without ownerUid; victims cannot read it', async () => {
  // create an old-style record directly (admin bypass of the emulator)
  const res = await fetch(
    `http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/sos?documentId=OLD`,
    {
      method: 'POST',
      headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { id: { stringValue: 'OLD' }, status: { stringValue: 'new' }, message: { stringValue: 'TEST old' } } })
    }
  )
  assert.equal(res.status, 200)
  await denied(getDoc(doc(victim.db, 'sos', 'OLD')))
  await denied(updateDoc(doc(victim.db, 'sos', 'OLD'), { followUps: [] }))
  await ok(updateDoc(doc(officer.db, 'sos', 'OLD'), { status: 'assigned', team: 'Ambulance' }))
  await ok(deleteDoc(doc(officer.db, 'sos', 'OLD')))
  await ok(getDoc(doc(officer.db, 'sos', 'P')))
  await ok(deleteDoc(doc(officer.db, 'sos', 'P')))
})

test('SMS import: only officers, only as SMS-<id>, strict shape; victims cannot read it', async () => {
  const sms = (extra = {}) => ({
    id: 'SOS-1797315091406-abcde', createdAt: Timestamp.fromMillis(1797315091406), location: { lat: 13, lng: 80 },
    peopleCount: 3, needs: ['water'], message: 'TEST via sms', status: 'new', priority: 'unknown', ownerUid: '',
    via: 'sms', phone: '9876543210', importedAt: serverTimestamp(), importedBy: OFFICER, smsRaw: 'KURAL SOS …', ...extra
  })
  await ok(setDoc(doc(officer.db, 'sos', 'SMS-SOS-1797315091406-abcde'), sms()))
  await denied(setDoc(doc(officer.db, 'sos', 'SOS-1797315091406-zzzzz'), sms({ id: 'SOS-1797315091406-zzzzz' })))
  await denied(setDoc(doc(officer.db, 'sos', 'SMS-SOS-1-x'), sms({ id: 'SOS-1-x', status: 'rescued' })))
  await denied(setDoc(doc(officer.db, 'sos', 'SMS-SOS-1-y'), sms({ id: 'SOS-1-y', ownerUid: officer.uid })))
  await denied(setDoc(doc(officer.db, 'sos', 'SMS-SOS-1-z'), sms({ id: 'SOS-1-z', extra: 1 })))
  await denied(setDoc(doc(victim.db, 'sos', 'SMS-SOS-1-v'), sms({ id: 'SOS-1-v' })))
  await denied(setDoc(doc(stranger.db, 'sos', 'SMS-SOS-1-s'), sms({ id: 'SOS-1-s' })))
  await denied(getDoc(doc(victim.db, 'sos', 'SMS-SOS-1797315091406-abcde')))
  // officer merges: marks the internet SOS as "also via SMS", copies status, deletes the SMS copy
  await ok(setDoc(doc(victim.db, 'sos', 'M1'), { ...newSOS(victim.uid), id: 'M1' }))
  await ok(updateDoc(doc(officer.db, 'sos', 'M1'), { via: 'internet+sms', status: 'assigned', team: 'Boat team' }))
  await ok(getDoc(doc(victim.db, 'sos', 'M1')))
  await ok(deleteDoc(doc(officer.db, 'sos', 'SMS-SOS-1797315091406-abcde')))
  await ok(deleteDoc(doc(officer.db, 'sos', 'M1')))
})

test('other collections are closed', async () => {
  await denied(setDoc(doc(officer.db, 'secrets', 'x'), { a: 1 }))
  await denied(getDoc(doc(victim.db, 'users', 'x')))
})

test('cleanup', async () => {
  await ok(deleteDoc(doc(officer.db, 'sos', 'A')))
  for (const c of [victim, other, officer, stranger, nobody]) {
    await signOut(c.auth).catch(() => {})
    await terminate(c.db)
    await deleteApp(c.app)
  }
})
