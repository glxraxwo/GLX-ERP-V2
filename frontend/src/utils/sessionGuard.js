// Auto logout when the ERP is closed.
//
// The login (token + user) is kept in localStorage, which survives closing the
// browser. This guard runs once, before the app shows anything, and logs the
// user out if the ERP was fully closed since the last visit.
//
// How it knows:
// - sessionStorage keeps a flag only while this browser tab is open. It
//   survives a page refresh (F5), but is gone after the tab/browser is closed.
// - Every open ERP tab writes a "still open" time to localStorage every few
//   seconds. So when a new tab opens without the flag, we can tell whether
//   another ERP tab is still open (keep the login) or not (log out).
// - v40: browsers slow down timers in background/minimised tabs (and stop them
//   while the computer sleeps), so that time can be old even though an ERP tab
//   is still open. Before logging out, the new tab now asks the other tabs
//   directly ("anyone open?"). Before this, opening a second tab could log out
//   the tab the user was working in, which then jumped to the login page.

const SESSION_FLAG = 'glx-session-alive';
const HEARTBEAT_KEY = 'glx-last-active';
const HEARTBEAT_MS = 5000;
// No heartbeat for 65s = maybe closed; then the other tabs are asked.
const CLOSED_AFTER_MS = 65000;
const ASK_TIMEOUT_MS = 500;

const AUTH_KEYS = ['token', 'user', 'auth-storage'];

function safe(fn) {
    try { return fn(); } catch { return undefined; }
}

function beat() {
    safe(() => localStorage.setItem(HEARTBEAT_KEY, String(Date.now())));
}

const channel = safe(() => (typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('glx-session') : null)) || null;
let established = false; // this tab has decided and is part of the open session

if (channel) {
    channel.addEventListener('message', (e) => {
        if (e.data === 'anyone-open?' && established) channel.postMessage('open');
    });
}

function askOtherTabs() {
    if (!channel) return Promise.resolve(false);
    return new Promise((resolve) => {
        const done = (answer) => { clearTimeout(timer); channel.removeEventListener('message', onMsg); resolve(answer); };
        const onMsg = (e) => { if (e.data === 'open') done(true); };
        const timer = setTimeout(() => done(false), ASK_TIMEOUT_MS);
        channel.addEventListener('message', onMsg);
        channel.postMessage('anyone-open?');
    });
}

function clearLogin() {
    AUTH_KEYS.forEach((k) => safe(() => localStorage.removeItem(k)));
}

// Resolves to true if the saved login was cleared (the ERP had been closed).
export const sessionReady = (async function runSessionGuard() {
    let loggedOut = false;
    const sameTab = safe(() => sessionStorage.getItem(SESSION_FLAG)) === '1';

    if (!sameTab) {
        const last = Number(safe(() => localStorage.getItem(HEARTBEAT_KEY)) || 0);
        let otherTabOpen = last && Date.now() - last < CLOSED_AFTER_MS;
        if (!otherTabOpen) otherTabOpen = await askOtherTabs();
        if (!otherTabOpen) {
            // ERP was closed: clear the saved login so the user must sign in again.
            clearLogin();
            loggedOut = true;
        }
        safe(() => sessionStorage.setItem(SESSION_FLAG, '1'));
    }

    established = true;
    beat();
    setInterval(beat, HEARTBEAT_MS);
    // Keep the time fresh when the tab comes back from the background
    // (browsers slow down timers in hidden tabs).
    document.addEventListener('visibilitychange', beat);
    window.addEventListener('focus', beat);
    return loggedOut;
})();
