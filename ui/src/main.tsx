// GPD Forge UI — entry point. GPL-3.0-or-later.
import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import { ToastProvider } from './Toast'
import './styles.css'
import './liquid.css'
import './pages/secondary.css'
import './navigation.css'

// Native Windows uses Mica under the webview. Browsers retain the opaque backdrop.
if ('__TAURI_INTERNALS__' in window) document.documentElement.dataset.native = 'true'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </React.StrictMode>,
)
