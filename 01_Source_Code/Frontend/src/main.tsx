import { createRoot } from 'react-dom/client'
import { initLocale } from './lib/locale'
import { App } from './App'
import './style.css'

void initLocale().then(() => createRoot(document.getElementById('root')!).render(<App />))
