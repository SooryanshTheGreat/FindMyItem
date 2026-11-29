import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import './index.css'

/**
 * App chooses its own shell: in demo mode it renders the in-memory demo app
 * (no Supabase session, and therefore no <AuthProvider> to hang on a failed
 * getSession); otherwise it mounts <AuthProvider> around the routed live app.
 */
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }} basename={import.meta.env.BASE_URL}>
      <App />
    </BrowserRouter>
  </React.StrictMode>
)