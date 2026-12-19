// Calendar-date helpers for GLX ERP (salary / paysheet / attendance).
// A "date" here is a plain 'YYYY-MM-DD' string for a Sri Lanka calendar day.
//
// Rules that stop a day from shifting (e.g. Dec 8 showing as Dec 9 or Dec 7):
//  - Never use new Date('YYYY-MM-DD') + getDate()/getMonth() (that mixes UTC and local time).
//  - Never use toISOString().slice(0, 10) for a calendar day (that is the UTC day, not the Sri Lanka day).
//  - A 'YYYY-MM-DD' string is already the answer: keep it as a string.
//  - A real Date/timestamp is turned into a day in Sri Lanka time (Asia/Colombo), whatever
//    time zone the server or the browser runs in.
// The same file exists in frontend/src/utils and backend/src/utils. Keep them identical.

export const APP_TIME_ZONE = 'Asia/Colombo';

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const DAY_NAMES = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const pad = (n) => String(n).padStart(2, '0');

let ymdFormatter = null;
const getFormatter = () => {
    if (!ymdFormatter) {
        ymdFormatter = new Intl.DateTimeFormat('en-CA', {
            timeZone: APP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
        });
    }
    return ymdFormatter;
};

/** Sri Lanka calendar day ('YYYY-MM-DD') of a date string, Date or timestamp. '' if invalid. */
export const toDateStr = (value) => {
    if (value === null || value === undefined || value === '') return '';
    if (typeof value === 'string') {
        const m = value.match(DATE_ONLY_RE);
        // Plain 'YYYY-MM-DD' (or 'YYYY-MM-DDT00:00:00.000Z' stored for that day): the date part is the day
        if (m && (value.length === 10 || /T00:00:00(\.000)?Z$/.test(value))) return `${m[1]}-${m[2]}-${m[3]}`;
    }
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return '';
    const parts = getFormatter().formatToParts(d);
    const get = (t) => parts.find(p => p.type === t)?.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
};

/** Today in Sri Lanka as 'YYYY-MM-DD'. */
export const todayStr = () => toDateStr(new Date());

const parts = (dateStr) => {
    const m = String(dateStr || '').match(DATE_ONLY_RE);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

/** True for a real 'YYYY-MM-DD' calendar day. */
export const isDateStr = (dateStr) => {
    const p = parts(dateStr);
    if (!p || String(dateStr).length !== 10) return false;
    const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
};

/** 'YYYY-MM-DD' plus n days (n may be negative). Pure calendar maths, no time zone. */
export const addDays = (dateStr, n) => {
    const p = parts(dateStr);
    if (!p) return '';
    const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + Number(n || 0)));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

/** Every day from start to end, inclusive, as 'YYYY-MM-DD' strings. */
export const dateRange = (startStr, endStr, maxDays = 1000) => {
    const out = [];
    if (!isDateStr(startStr) || !isDateStr(endStr) || startStr > endStr) return out;
    for (let d = startStr; d <= endStr && out.length < maxDays; d = addDays(d, 1)) out.push(d);
    return out;
};

/** 'MONDAY', 'TUESDAY', ... for a 'YYYY-MM-DD' day. */
export const dayNameOf = (dateStr) => {
    const p = parts(dateStr);
    if (!p) return '';
    return DAY_NAMES[new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()];
};

/** First and last day of a month (month 1-12) as 'YYYY-MM-DD'. */
export const monthStartStr = (year, month) => `${year}-${pad(month)}-01`;
export const monthEndStr = (year, month) => {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${year}-${pad(month)}-${pad(last)}`;
};

/** How the database stores a calendar day: UTC midnight of that day (00:00:00.000Z). */
export const dayStartUtc = (dateStr) => {
    const p = parts(dateStr);
    return p ? new Date(Date.UTC(p[0], p[1] - 1, p[2], 0, 0, 0, 0)) : null;
};
/** Last millisecond of that day in UTC (23:59:59.999Z). */
export const dayEndUtc = (dateStr) => {
    const p = parts(dateStr);
    return p ? new Date(Date.UTC(p[0], p[1] - 1, p[2], 23, 59, 59, 999)) : null;
};

/** 'YYYY-MM-DD' -> 'M/D/YYYY' (paper paysheet style), no Date parsing. */
export const toPrintDate = (value) => {
    const s = toDateStr(value);
    const p = parts(s);
    return p ? `${p[1]}/${p[2]}/${p[0]}` : (value ? String(value) : '');
};
