import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import SOS from './pages/SOS.jsx'
import Dashboard from './pages/Dashboard.jsx'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<SOS />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="*" element={<SOS />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
)
