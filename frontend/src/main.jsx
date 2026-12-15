// Must stay the first import: logs out if the ERP was closed, before the saved login is loaded.
import { sessionReady } from './utils/sessionGuard';
// Reloads stale tabs after a deploy so an old cached version never crashes.
import './utils/updateGuard.jsx';
// Mouse wheel over a number box scrolls the page instead of changing the number.
import './utils/inputGuards.js';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';

import App from './App.jsx';
import { useAuthStore } from './store/authStore';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 5 * 60 * 1000, // 5 minutes
    },
  },
});

// Show the app once the session check is done. It is instant except when a new tab
// has to ask the other ERP tabs whether they are still open (up to half a second).
sessionReady.then((loggedOut) => {
  // The saved login was cleared after the store had loaded it: forget it here too.
  if (loggedOut) useAuthStore.setState({ user: null, token: null, isAuthenticated: false });
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Toaster position="top-right" containerClassName="no-print" />
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </React.StrictMode>
  );
});
