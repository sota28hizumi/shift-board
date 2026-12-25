import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/dads-tokens.css';
import './styles/app.css';
import App from './App';
import { ServerApp } from './remote/ServerApp';
import { hasServer } from './remote/api';
import { registerServiceWorker } from './platform/sw';

registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {hasServer() ? <ServerApp /> : <App />}
  </React.StrictMode>,
);
