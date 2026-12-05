import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { GlobalErrorBoundary } from './components/layout/GlobalErrorBoundary';
import './index.css';
import { pageStorage, stashPendingImport } from './services/pendingImport';
import { startServiceWorker } from './services/swUpdate';

// Antes de montar nada: el plan del enlace queda a salvo de cualquier recarga del service worker.
stashPendingImport(window.location, pageStorage());

// Service worker desde el arranque: con un deploy nuevo toma el control (skipWaiting + clientsClaim) y la app se recarga
// UNA vez sola (freno de sesión contra bucles); al volver a primer plano en el celular busca versión nueva. Nunca toca
// IndexedDB: los datos de Dexie quedan intactos.
startServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GlobalErrorBoundary>
      <App />
    </GlobalErrorBoundary>
  </StrictMode>,
);
