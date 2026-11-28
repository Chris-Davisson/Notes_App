import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './generated/tokens.css';
import './styles/base.css';
import { AppShell } from './app-shell/AppShell';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <AppShell />
  </StrictMode>,
);
