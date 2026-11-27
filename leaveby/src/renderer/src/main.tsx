import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { Overlay } from './views/Overlay'
import { SoftCard } from './views/SoftCard'
import { Floaters } from './views/Floaters'

const route = window.location.hash.replace(/^#\/?/, '')
if (route === 'soft' || route === 'hard' || route === 'floaters') document.documentElement.style.background = 'transparent'

createRoot(document.getElementById('root')!).render(<StrictMode>{route === 'soft' ? <SoftCard /> : route === 'hard' ? <Overlay /> : route === 'floaters' ? <Floaters /> : <App />}</StrictMode>)
