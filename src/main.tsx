import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { openReview } from './portable'
import './index.css'
import './review.css'

const root = document.getElementById('root')

if (!root) {
  throw new Error('Rallyscope mount element is missing')
}

const review = openReview()
createRoot(root).render(
  review ? (
    <App initial={review} />
  ) : (
    <StrictMode>
      <App />
    </StrictMode>
  ),
)

if (
  !review &&
  location.protocol !== 'file:' &&
  import.meta.env.PROD &&
  window.isSecureContext &&
  'serviceWorker' in navigator
) {
  const base = import.meta.env.BASE_URL
  void navigator.serviceWorker
    .register(`${base}sw.js`, { scope: base, updateViaCache: 'none' })
    .catch(() => {})
}
