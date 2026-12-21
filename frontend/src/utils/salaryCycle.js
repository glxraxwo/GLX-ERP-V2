// Per-employee salary date range ("salary cycle") for GLX ERP (Dilum, Dec 2026).
// The same file exists in frontend/src/utils and backend/src/utils. Keep them identical.
//
// Saved on the employee as a FROM day and an optional TO day of the month:
//   from 1,  to none -> 1st to the last day of the same month
//   from 6,  to none -> 6th to the 5th of the next month (TO = day before the next FROM)
//   from 6,  to 5    -> same as above
//   from 1,  to 25   -> 1st to 25th of the same month (TO >= FROM = same month)
//   from 26, to 20   -> 26th to the 20th of the next month (TO < FROM = next month)
// Days 29-31 are cut to the month's last day (Feb 28/29). Every month repeats the same days.
// All dates are plain 'YYYY-MM-DD' Sri Lanka calendar days (see localDate.js).

import { addDays, monthEndStr } from './localDate.js';

const pad = (n) => String(n).padStart(2, '0');

/** A valid day 1-31, or null. */
export const normalizeCycleStartDay = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Math.trunc(Number(value));
    return Number.isFinite(n) && n >= 1 && n <= 31 ? n : null;
};
export const normalizeCycleEndDay = normalizeCycleStartDay;

const nextMonth = (y, m) => (m === 12 ? [y + 1, 1] : [y, m + 1]);
const prevMonth = (y, m) => (m === 1 ? [y - 1, 12] : [y, m - 1]);
const dayIn = (day, y, m) => {
    const last = Number(monthEndStr(y, m).slice(8, 10));
    return `${y}-${pad(m)}-${pad(Math.min(day, last))}`;
};

/** TO day that only means "day before the next FROM" is stored as null. */
export const isDefaultEndDay = (startDay, endDay) => {
    const sd = normalizeCycleStartDay(startDay);
    const ed = normalizeCycleEndDay(endDay);
    if (!sd || !ed) return true;
    return sd === 1 ? ed === 31 : ed === sd - 1;
};

/** The cycle that STARTS in month (y, m): { start, end } as 'YYYY-MM-DD'. */
export const cycleStartingInMonth = (startDay, y, m, endDay = null) => {
    const sd = normalizeCycleStartDay(startDay);
    if (!sd) return null;
    const ed = normalizeCycleEndDay(endDay);
    const [ny, nm] = nextMonth(y, m);
    const start = dayIn(sd, y, m);
    let end;
    if (!ed) end = addDays(dayIn(sd, ny, nm), -1);
    else if (ed >= sd) end = dayIn(ed, y, m);
    else end = dayIn(ed, ny, nm);
    if (end < start) end = start;
    return { start, end };
};

const monthOf = (dateStr) => [Number(dateStr.slice(0, 4)), Number(dateStr.slice(5, 7))];

/** The cycle right after / before the given one (by the month it starts in). */
export const nextCycle = (startDay, cycle, endDay = null) => {
    if (!cycle) return null;
    const [ny, nm] = nextMonth(...monthOf(cycle.start));
    return cycleStartingInMonth(startDay, ny, nm, endDay);
};
export const previousCycle = (startDay, cycle, endDay = null) => {
    if (!cycle) return null;
    const [py, pm] = prevMonth(...monthOf(cycle.start));
    return cycleStartingInMonth(startDay, py, pm, endDay);
};

/** The cycle that contains the day (or, for a day between two cycles, the next cycle). */
export const cycleContaining = (startDay, dateStr, endDay = null) => {
    const sd = normalizeCycleStartDay(startDay);
    if (!sd || !dateStr) return null;
    const [y, m] = monthOf(dateStr);
    let c = cycleStartingInMonth(sd, y, m, endDay);
    if (dateStr < c.start) c = previousCycle(sd, c, endDay);
    if (dateStr > c.end) c = nextCycle(sd, c, endDay);
    return c;
};

/** Short text for the screen, e.g. "6th - 5th of next month". */
const ordinal = (n) => {
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
    return `${n}${s}`;
};
export const describeCycle = (startDay, endDay = null) => {
    const sd = normalizeCycleStartDay(startDay);
    if (!sd) return '';
    const ed = isDefaultEndDay(sd, endDay) ? null : normalizeCycleEndDay(endDay);
    if (!ed) return sd === 1 ? '1st - end of the month' : `${ordinal(sd)} - ${ordinal(sd - 1)} of next month`;
    return ed >= sd ? `${ordinal(sd)} - ${ordinal(ed)} of the month` : `${ordinal(sd)} - ${ordinal(ed)} of next month`;
};

/**
 * Work out FROM/TO days from two picked dates. Returns { startDay, endDay } (endDay null = day before
 * next FROM) or { error } when the range is not a repeatable monthly range.
 */
export const daysFromDateRange = (fromStr, toStr) => {
    if (!fromStr || !toStr) return { error: 'Choose both FROM and TO dates' };
    if (toStr < fromStr) return { error: 'TO date cannot be before FROM date' };
    const startDay = Number(fromStr.slice(8, 10));
    const endDay = Number(toStr.slice(8, 10));
    const [fy, fm] = monthOf(fromStr);
    const [ny, nm] = nextMonth(fy, fm);
    const sameMonth = toStr.slice(0, 7) === fromStr.slice(0, 7);
    const nextMon = toStr.slice(0, 7) === `${ny}-${pad(nm)}`;
    if (!sameMonth && !nextMon) return { error: 'The range can be at most one month long' };
    if (nextMon && toStr >= dayIn(startDay, ny, nm)) return { error: 'The range can be at most one month long (TO must be before the same day next month)' };
    // TO on a month's last day while FROM is 1 -> whole month
    const toIsMonthEnd = toStr === monthEndStr(...monthOf(toStr));
    if (startDay === 1 && sameMonth && toIsMonthEnd) return { startDay: 1, endDay: null };
    if (nextMon && toStr === addDays(dayIn(startDay, ny, nm), -1)) return { startDay, endDay: null };
    return { startDay, endDay: sameMonth && toIsMonthEnd ? 31 : endDay };
};

/**
 * Which cycle the paysheet / advance screen should open for an employee.
 *  - Starts from the cycle after the last PAID day (or the previous cycle when nothing was paid),
 *    but never further back than the cycle before today's cycle...
 *  - ...unless older UNPAID days exist (options.earliestUnpaid, after the last paid day): then it opens
 *    the cycle of the oldest unpaid day, so an older month typed in by hand can still be paid (v87).
 *  - A new employee who was never paid opens on the cycle of their joining date (options.joinedOn,
 *    at most ~13 months back), so their earlier months can be entered and paid (v87).
 *  - A cycle that has already ended and has nothing left to pay counts as paid: the next one opens
 *    (for a never-paid employee with a joining date, empty cycles from the joining date are kept).
 *  - So once a cycle's salary is paid, the employee opens on the next month's range automatically.
 */
export const findOpenCycle = async (startDay, today, lastPaidEnd, hasUnpaidWork, endDay = null, options = {}) => {
    const sd = normalizeCycleStartDay(startDay);
    if (!sd) return null;
    const todayCycle = cycleContaining(sd, today, endDay);
    let floor = previousCycle(sd, todayCycle, endDay);
    const oldestAllowed = addDays(today, -400); // never reach back more than ~13 months
    const { earliestUnpaid = null, joinedOn = null, isSavedSheet = null, keepUnfilledAfterPaid = false } = options || {};
    if (earliestUnpaid && earliestUnpaid >= oldestAllowed && (!lastPaidEnd || earliestUnpaid > lastPaidEnd)) {
        const c = cycleContaining(sd, earliestUnpaid, endDay);
        if (c.start < floor.start) floor = c;
    }
    let keepFrom = null; // cycles starting from here are not skipped for being empty
    if (!lastPaidEnd && joinedOn && joinedOn >= oldestAllowed && joinedOn <= today) {
        const c = cycleContaining(sd, joinedOn, endDay);
        keepFrom = c.start;
        if (c.start < floor.start) floor = c;
    }
    // v112 (Dilum: open the month that still has to be filled): cycles after the last paid one are not
    // passed over for being empty, e.g. October paid, November never filled -> November, not December.
    if (keepUnfilledAfterPaid && lastPaidEnd && lastPaidEnd >= oldestAllowed) {
        const c = cycleContaining(sd, addDays(lastPaidEnd, 1), endDay);
        keepFrom = c.start > lastPaidEnd ? c.start : nextCycle(sd, c, endDay).start; // c itself may be the paid one
        if (c.start < floor.start) floor = c;
    }
    let cand = lastPaidEnd ? cycleContaining(sd, addDays(lastPaidEnd, 1), endDay) : floor;
    if (cand.start < floor.start) cand = floor;
    for (let guard = 0; guard < 40 && cand.end < today; guard++) {
        // v111 (Dilum): an ended range whose sheet was already saved is passed over (even if not paid yet),
        // so the paysheet opens the range that still has to be filled. It stays reachable with the Month box.
        if (isSavedSheet && await isSavedSheet(cand.start, cand.end)) { cand = nextCycle(sd, cand, endDay); continue; }
        if (keepFrom && cand.start >= keepFrom) break;
        const from = lastPaidEnd && lastPaidEnd >= cand.start ? addDays(lastPaidEnd, 1) : cand.start;
        const unpaid = from <= cand.end ? await hasUnpaidWork(from, cand.end) : false;
        if (unpaid) break;
        cand = nextCycle(sd, cand, endDay);
    }
    const prev = previousCycle(sd, cand, endDay);
    return {
        start: cand.start,
        end: cand.end,
        todayCycle,
        isNextAfterPaid: Boolean(lastPaidEnd && lastPaidEnd >= prev.end && lastPaidEnd < cand.start),
    };
};
