// Keeps every open ERP tab on the latest deployed version.
//
// Why: after a deploy, the browser (or the host's cache) could keep showing the old
// index.html, which points at JS files that no longer exist on the server. That old
// page then crashes (blank screen / "Failed to fetch dynamically imported module").
//
// What this does:
//  1. Removes any old service worker and its caches (left over from earlier builds).
//  2. If a JS/CSS file of the app fails to load, reloads the page once to get the new version.
//  3. Every few minutes (and when the tab comes back into view) checks whether a new
//     version was deployed. If so it shows a "New version" message with an Update button,
//     and switches automatically on the next page change, so typed form data isn't lost.
import toast from 'react-hot-toast';

const RELOAD_KEY = 'glx-update-reload-at';
const CHECK_EVERY_MS = 5 * 60 * 1000;

// Reload, but never more than once in 20 seconds (stops reload loops if the server is broken).
function reloadOnce() {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 20000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch { /* storage blocked: still reload */ }
  window.location.reload();
  return true;
}

// 1. Clear any old service worker + Cache Storage.
async function clearOldServiceWorkers() {
  let found = false;
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const r of regs) { found = true; await r.unregister(); }
    }
    if (window.caches) {
      const keys = await caches.keys();
      for (const k of keys) { found = true; await caches.delete(k); }
    }
  } catch { /* ignore */ }
  // A service worker was controlling this page, so it may be an old copy: load fresh once.
  if (found && navigator.serviceWorker?.controller) reloadOnce();
}

// 2. A file of the app failed to load -> the page is an old version. Reload to get the new one.
const CHUNK_ERROR = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|Loading chunk .* failed|ChunkLoadError/i;

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  reloadOnce();
});
window.addEventListener('unhandledrejection', (event) => {
  const msg = String(event?.reason?.message || event?.reason || '');
  if (CHUNK_ERROR.test(msg)) reloadOnce();
});
window.addEventListener('error', (event) => {
  const msg = String(event?.message || '');
  const el = event?.target;
  const badAsset = el && (el.tagName === 'SCRIPT' || el.tagName === 'LINK') &&
    /\/assets\//.test(el.src || el.href || '');
  if (badAsset || CHUNK_ERROR.test(msg)) reloadOnce();
}, true);

// 3. New-version check (only in the built app, not in `npm run dev`).
function entryScriptOf(html) {
  const m = html.match(/<script[^>]*type="module"[^>]*src="([^"]*\/assets\/[^"]+\.js)"/i);
  return m ? m[1] : null;
}

const currentEntry = (() => {
  const el = document.querySelector('script[type="module"][src*="/assets/"]');
  return el ? new URL(el.getAttribute('src'), location.origin).pathname : null;
})();

let updateReady = false;
let toastShown = false;

async function checkForUpdate() {
  if (updateReady || !currentEntry || !navigator.onLine) return;
  try {
    const res = await fetch(`/index.html?v=${Date.now()}`, { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return;
    const latest = entryScriptOf(await res.text());
    if (!latest) return;
    if (new URL(latest, location.origin).pathname !== currentEntry) {
      updateReady = true;
      // Just opened (an old copy came from the browser cache): nothing typed yet, so switch now.
      if (performance.now() < 15000 && reloadOnce()) return;
      showUpdateToast();
    }
  } catch { /* offline or server restarting: try again later */ }
}

function showUpdateToast() {
  if (toastShown) return;
  toastShown = true;
  toast(
    (t) => (
      <span style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span>A new version of GLX ERP is available.</span>
        <button
          type="button"
          onClick={() => { toast.dismiss(t.id); window.location.reload(); }}
          style={{ background: '#2563eb', color: '#fff', border: 0, borderRadius: 6, padding: '6px 12px', fontWeight: 600, cursor: 'pointer' }}
        >
          Update
        </button>
      </span>
    ),
    { id: 'glx-app-update', duration: Infinity, className: 'no-print' }
  );
}

// When a new version is ready, switch on the next page change (nothing typed is lost then).
function reloadIfUpdateReady() {
  if (updateReady) window.location.reload();
}

// Not in `npm run dev` (import.meta.hot only exists there). Don't use import.meta.env.DEV:
// the server builds with NODE_ENV=development, which made DEV true in the live build.
if (!import.meta.hot) {
  clearOldServiceWorkers();

  const origPush = history.pushState;
  history.pushState = function (...args) {
    if (updateReady) {
      // Load the page the user asked for, fresh from the server.
      const url = args[2];
      if (url != null) { window.location.assign(new URL(String(url), location.href).href); return; }
      reloadIfUpdateReady();
      return;
    }
    return origPush.apply(this, args);
  };
  window.addEventListener('popstate', reloadIfUpdateReady);

  setInterval(checkForUpdate, CHECK_EVERY_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdate();
  });
  window.addEventListener('focus', checkForUpdate);
  // Page restored from the browser's back/forward cache: it may be an old copy.
  window.addEventListener('pageshow', (e) => { if (e.persisted) checkForUpdate(); });
  // Check right away on open, so an old cached copy is replaced before anyone starts typing.
  checkForUpdate();
}
