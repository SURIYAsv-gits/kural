import React, { lazy, Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import SOS from './pages/SOS.jsx'
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'))
import './styles.css'
import { startPendingTriageWatcher } from './triage.js'

startPendingTriageWatcher()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<SOS />} />
        <Route path="/dashboard" element={<Suspense fallback={<div className="page center">Loading…</div>}><Dashboard /></Suspense>} />
        <Route path="*" element={<SOS />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
)
