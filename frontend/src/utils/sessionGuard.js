// Auto logout when the ERP is closed.
//
// The login (token + user) is kept in localStorage, which survives closing the
// browser. This guard runs once, before the app loads, and logs the user out
// if the ERP was fully closed since the last visit.
//
// How it knows:
// - sessionStorage keeps a flag only while this browser tab is open. It
//   survives a page refresh (F5), but is gone after the tab/browser is closed.
// - Every open ERP tab writes a "still open" time to localStorage every few
//   seconds. So when a new tab opens without the flag, we can tell whether
//   another ERP tab is still open (keep the login) or not (log out).

const SESSION_FLAG = 'glx-session-alive';
const HEARTBEAT_KEY = 'glx-last-active';
const HEARTBEAT_MS = 5000;
// No open tab for 65s = ERP was closed. (Not shorter: browsers can slow the
// timer in a tab left in the background to about once a minute.)
const CLOSED_AFTER_MS = 65000;

const AUTH_KEYS = ['token', 'user', 'auth-storage'];

function safe(fn) {
    try { return fn(); } catch { return undefined; }
}

function beat() {
    safe(() => localStorage.setItem(HEARTBEAT_KEY, String(Date.now())));
}

(function runSessionGuard() {
    const sameTab = safe(() => sessionStorage.getItem(SESSION_FLAG)) === '1';

    if (!sameTab) {
        const last = Number(safe(() => localStorage.getItem(HEARTBEAT_KEY)) || 0);
        const otherTabOpen = last && Date.now() - last < CLOSED_AFTER_MS;
        if (!otherTabOpen) {
            // ERP was closed: clear the saved login so the user must sign in again.
            AUTH_KEYS.forEach((k) => safe(() => localStorage.removeItem(k)));
        }
        safe(() => sessionStorage.setItem(SESSION_FLAG, '1'));
    }

    beat();
    setInterval(beat, HEARTBEAT_MS);
    // Keep the time fresh when the tab comes back from the background
    // (browsers slow down timers in hidden tabs).
    document.addEventListener('visibilitychange', beat);
})();
