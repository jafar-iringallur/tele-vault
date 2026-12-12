import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './app/App';
import './index.css';
import { initTheme } from './lib/theme';

initTheme();

// The phone's background job opens this page without a screen: no UI, just run the backup.
if ((window as unknown as { TVBackground?: unknown }).TVBackground) {
  void import('./lib/headlessBackup').then((m) => m.runHeadlessBackup());
} else {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
}
