// ─────────────────────────────────────────────────────────────────────────────
// Real-time (hours + minutes) helpers.
//
// Hours are still stored as a Number of hours in the database (e.g. payableHours),
// but every calculation goes through whole MINUTES so that 7h 20m is exactly
// 440 minutes (not 7.33 h) and every value shown to the user is "7h 20m" / "7:20",
// never a decimal like 7.33 or 7.5.
// ─────────────────────────────────────────────────────────────────────────────

/** Decimal hours -> whole minutes (7.5 -> 450, 7.33 -> 440). */
export const hoursToMinutes = (hours) => {
    const n = Number(hours);
    if (!isFinite(n) || n === 0) return 0;
    return Math.round(n * 60);
};

/** Whole minutes -> exact decimal hours for storage/maths (440 -> 7.333333). */
export const minutesToHours = (minutes) => {
    const n = Math.round(Number(minutes) || 0);
    return n / 60;
};

/** Round any hour value to the nearest whole minute (keeps maths exact). */
export const roundHoursToMinute = (hours) => minutesToHours(hoursToMinutes(hours));

/**
 * Format minutes as real time.
 *   style 'long'  -> "7h 30m"  (default)
 *   style 'clock' -> "7:30"
 *   style 'hhmmss'-> "07:30:00"
 */
export const formatMinutesHM = (minutes, style = 'long') => {
    let total = Math.round(Number(minutes) || 0);
    const neg = total < 0;
    total = Math.abs(total);
    const h = Math.floor(total / 60);
    const m = total % 60;
    const sign = neg ? '-' : '';
    if (style === 'clock') return `${sign}${h}:${String(m).padStart(2, '0')}`;
    if (style === 'hhmmss') return `${sign}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
    if (h === 0) return `${sign}${m}m`;
    if (m === 0) return `${sign}${h}h`;
    return `${sign}${h}h ${m}m`;
};

/** Format decimal hours as real time ("7h 30m" / "7:30"). */
export const formatHoursHM = (hours, style = 'long') => formatMinutesHM(hoursToMinutes(hours), style);

/**
 * Parse a duration typed by a user into MINUTES.
 * Accepts "7:30", "7h 30m", "7h", "30m", "7 30", "7.30" (7 hours 30 minutes) or "7".
 * Returns null when it can't be read.
 */
export const parseDurationToMinutes = (value) => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') return isFinite(value) ? Math.round(value * 60) : null;
    const s = String(value).trim().toLowerCase();
    if (!s) return null;

    const hm = s.match(/^(\d+)\s*h(?:rs?|ours?)?\s*(?:(\d+)\s*m(?:in(?:s|utes?)?)?)?$/);
    if (hm) return Number(hm[1]) * 60 + Number(hm[2] || 0);
    const mOnly = s.match(/^(\d+)\s*m(?:in(?:s|utes?)?)?$/);
    if (mOnly) return Number(mOnly[1]);
    const sep = s.match(/^(\d+)\s*[:.\s]\s*(\d{1,2})$/);
    if (sep) {
        const mins = Number(sep[2].length === 1 ? sep[2] + '0' : sep[2]);
        if (mins > 59) return null;
        return Number(sep[1]) * 60 + mins;
    }
    if (/^\d+$/.test(s)) return Number(s) * 60;
    return null;
};

/** Parse a typed duration into exact decimal hours (or null). */
export const parseDurationToHours = (value) => {
    const mins = parseDurationToMinutes(value);
    return mins === null ? null : minutesToHours(mins);
};

/** Pay for a duration: minutes × (rate per hour / 60), rounded to cents. */
export const payForMinutes = (minutes, hourlyRate) =>
    Math.round(((Math.round(Number(minutes) || 0) * (Number(hourlyRate) || 0)) / 60) * 100) / 100;

/** Pay for decimal hours, worked out through whole minutes. */
export const payForHours = (hours, hourlyRate) => payForMinutes(hoursToMinutes(hours), hourlyRate);

/** Sum a list of hour values minute-accurately; returns total MINUTES. */
export const sumHoursAsMinutes = (list, pick = (x) => x) =>
    (list || []).reduce((acc, item) => acc + hoursToMinutes(pick(item)), 0);
