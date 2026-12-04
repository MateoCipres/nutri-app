import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { GlobalErrorBoundary } from './components/layout/GlobalErrorBoundary';
import './index.css';
import { pageStorage, stashPendingImport } from './services/pendingImport';

// Antes de montar nada: el plan del enlace queda a salvo de cualquier recarga del service worker.
stashPendingImport(window.location, pageStorage());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GlobalErrorBoundary>
      <App />
    </GlobalErrorBoundary>
  </StrictMode>,
);
