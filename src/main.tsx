import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { GlobalErrorBoundary } from './components/layout/GlobalErrorBoundary';
import './index.css';
import { pageStorage, stashPendingImport } from './services/pendingImport';
import { startServiceWorker } from './services/swUpdate';
import { startAutoBackup } from './services/autoBackup';

// Antes de montar nada: el plan del enlace queda a salvo de cualquier recarga del service worker.
stashPendingImport(window.location, pageStorage());

// Service worker desde el arranque: con un deploy nuevo toma el control (skipWaiting + clientsClaim) y la app se recarga
// UNA vez sola (freno de sesión contra bucles); al volver a primer plano en el celular busca versión nueva. Nunca toca
// IndexedDB: los datos de Dexie quedan intactos.
// Build que está corriendo (lo lee scripts/check-update.mjs para comprobar que la app se actualizó sola).
document.documentElement.dataset.build = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';
startServiceWorker();

// Datos a salvo sin hacer nada: almacenamiento persistente, recuperación si la base quedó vacía y respaldo cada 5 días.
startAutoBackup();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GlobalErrorBoundary>
      <App />
    </GlobalErrorBoundary>
  </StrictMode>,
);
