import './instrument.js';
import React from 'react';
import ReactDOM from 'react-dom/client';
import * as Sentry from '@sentry/react';
import '@noteloo/ui/styles.css';
import './index.css';
import { setDefaultSalamanderBasePath } from '@noteloo/audio-engine';
import { App } from './App.js';
import { NotelooAuthProvider } from './lib/authProvider.js';
import { PlatformThemeProvider, initPlatformThemeFromStorage } from './lib/themeProvider.js';

initPlatformThemeFromStorage();
if (import.meta.env.VITE_SALAMANDER_BASE_URL) {
  setDefaultSalamanderBasePath(import.meta.env.VITE_SALAMANDER_BASE_URL);
}

ReactDOM.createRoot(document.getElementById('root')!, {
  onUncaughtError: Sentry.reactErrorHandler((error, errorInfo) => {
    console.warn('Uncaught error', error, errorInfo.componentStack);
  }),
  onCaughtError: Sentry.reactErrorHandler(),
  onRecoverableError: Sentry.reactErrorHandler(),
}).render(
  <React.StrictMode>
    <PlatformThemeProvider>
      <NotelooAuthProvider>
        <App />
      </NotelooAuthProvider>
    </PlatformThemeProvider>
  </React.StrictMode>,
);
