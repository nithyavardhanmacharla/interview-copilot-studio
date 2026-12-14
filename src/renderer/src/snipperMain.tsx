import React from 'react'
import ReactDOM from 'react-dom/client'
import { SnipperOverlay } from './components/SnipperOverlay'
import './styles/globals.css'

ReactDOM.createRoot(document.getElementById('snipper-root')!).render(
  <React.StrictMode>
    <SnipperOverlay />
  </React.StrictMode>
)
