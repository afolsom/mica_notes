import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import 'katex/dist/katex.min.css';
import App from './App.tsx';
import './index.css';

// Register offline PWA service worker when running over HTTP/HTTPS (skip inside file:// Electron runtime)
if (typeof window !== 'undefined' && !window.micaDesktop?.isDesktop && window.location.protocol !== 'file:') {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(<App />);
