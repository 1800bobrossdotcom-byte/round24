import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/tokens.css';
import './styles/app.css';
import './styles/wizard.css';
import App from './App.jsx';
import { initTheme } from './lib/theme.js';
import { applyBrand } from './brand/index.js';
import { registerServiceWorker } from './lib/push.js';

applyBrand();   // white-label colours, type, title and icons, before the first paint
initTheme();
// Web Push lands in public/sw.js; registration is idempotent and harmless without VAPID keys
window.addEventListener('load', () => { registerServiceWorker(); });

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode><App /></React.StrictMode>
);
