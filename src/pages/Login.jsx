import { useState } from 'react'
import { Navigate, useNavigate, Link } from 'react-router-dom'
import { officerLogin, logout } from '../officerFirebase.js'
import { isOfficerUser } from '../officers.js'
import { useAuthUser } from '../useAuthUser.js'
import { Label } from '../components/Label.jsx'

const ERRORS = {
  'auth/invalid-credential': 'Wrong email or password. · தவறான மின்னஞ்சல் அல்லது கடவுச்சொல்.',
  'auth/wrong-password': 'Wrong email or password. · தவறான மின்னஞ்சல் அல்லது கடவுச்சொல்.',
  'auth/user-not-found': 'Wrong email or password. · தவறான மின்னஞ்சல் அல்லது கடவுச்சொல்.',
  'auth/invalid-email': 'Please enter a valid email. · சரியான மின்னஞ்சல் தேவை.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes. · சில நிமிடங்கள் காத்திருக்கவும்.',
  'auth/network-request-failed': 'No internet. · இணையம் இல்லை.',
  'auth/operation-not-allowed': 'Email/Password sign-in is not turned on in Firebase.'
}

export default function Login() {
  const user = useAuthUser()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (user && isOfficerUser(user)) return <Navigate to="/dashboard" replace />

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const cred = await officerLogin(email, password)
      if (!isOfficerUser(cred.user)) {
        await logout()
        setError('This account is not a control room officer. · இது அதிகாரி கணக்கு அல்ல.')
        return
      }
      navigate('/dashboard', { replace: true })
    } catch (err) {
      setError(ERRORS[err.code] || 'Login failed: ' + (err.code || err.message))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="page center login">
      <div className="login-box">
        <div className="brand">குரல் KURAL</div>
        <h1 className="login-title">
          <Label ta="அதிகாரி உள்நுழைவு" en="Officer login" />
        </h1>
        <form onSubmit={submit} className="card login-card">
          <label className="field">
            <Label ta="மின்னஞ்சல்" en="Email" />
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="field">
            <Label ta="கடவுச்சொல்" en="Password" />
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {error && <p className="en err login-err" role="alert">{error}</p>}
          <button className="btn send" type="submit" disabled={busy}>
            {busy ? <Label ta="காத்திருக்கவும்…" en="Please wait…" /> : <Label ta="உள்நுழை" en="Log in" />}
          </button>
        </form>
        <Link className="login-back" to="/">
          ← SOS திரை · SOS screen
        </Link>
      </div>
    </main>
  )
}
