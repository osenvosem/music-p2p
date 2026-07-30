import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { useCacheStore } from './stores/cacheStore';
import './index.css';

useCacheStore.getState().init();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
