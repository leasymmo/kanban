/// <reference types="vite/client" />
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './contexts/ToastContext';
import { ConfirmProvider } from './components/ui';
import { CrystalDockProvider } from './components/dock/CrystalDockContext';
import './index.css';

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    const hadController = !!navigator.serviceWorker.controller;
    let refreshing = false;

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || refreshing) return;
      refreshing = true;
      try {
        const key = 'cdh_sw_reload_at';
        const last = Number(sessionStorage.getItem(key) || '0');
        if (last && Date.now() - last < 10000) return;
        sessionStorage.setItem(key, String(Date.now()));
      } catch {
        // Ignorer si sessionStorage est indisponible
      }
      window.location.reload();
    });

    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        void reg.update();
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            void reg.update();
          }
        });
      })
      .catch(() => {
        // L'enregistrement PWA est optionnel si bloqué par le navigateur
      });
  });
}

// Recharger automatiquement une seule fois si un chunk lazy Vite a changé après un déploiement
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', () => {
    const reloadOnce = () => {
      try {
        const key = 'cdh_preload_reload_at';
        const last = Number(sessionStorage.getItem(key) || '0');
        if (!last || Date.now() - last > 15000) {
          sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
        }
      } catch {
        window.location.reload();
      }
    };

    if ('caches' in window) {
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .finally(reloadOnce);
    } else {
      reloadOnce();
    }
  });
}

// Empêcher le zoom par pincement sur iOS Safari / PWA standalone
if (typeof document !== 'undefined') {
  const preventPinchZoom = (e: Event) => e.preventDefault();
  document.addEventListener('gesturestart', preventPinchZoom, { passive: false });
  document.addEventListener('gesturechange', preventPinchZoom, { passive: false });
  document.addEventListener(
    'touchmove',
    (e: TouchEvent) => {
      if (e.touches.length > 1) {
        e.preventDefault();
      }
    },
    { passive: false }
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <ConfirmProvider>
        <ToastProvider>
          <CrystalDockProvider>
            <App />
          </CrystalDockProvider>
        </ToastProvider>
      </ConfirmProvider>
    </ThemeProvider>
  </React.StrictMode>
);
