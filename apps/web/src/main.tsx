import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { PrivacyPage } from './PrivacyPage.tsx';
import './fonts.ts';
import './styles.css';

export const isPrivacyPath = (pathname: string) => pathname.replace(/\/+$/, '') === '/privacy';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      {isPrivacyPath(window.location.pathname) ? <PrivacyPage /> : <App />}
    </StrictMode>,
  );
}
