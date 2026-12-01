import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PowerSyncContext } from '@powersync/react';
import { App } from './App';
import { BreathingGuardOverlay } from '@/components/BreathingGuardOverlay';
import { getTerraPowerSyncDb } from '@/db/powerSyncManager';
import './index.css';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root mount element #root not found');
}

const isBreathingGuardWindow =
  new URLSearchParams(window.location.search).get('mode') === 'breathing-guard';

if (isBreathingGuardWindow) {
  document.documentElement.style.background = '#070B16';
  document.body.style.background = '#070B16';
}

createRoot(rootEl).render(
  <StrictMode>
    {isBreathingGuardWindow ? (
      <BreathingGuardOverlay standalone />
    ) : (
      <PowerSyncContext.Provider value={getTerraPowerSyncDb()}>
        <App />
      </PowerSyncContext.Provider>
    )}
  </StrictMode>,
);
