// Pay period rule for the Manual Paysheet (Dilum, Dec 2026). Keep this the ONLY place that works it out.
//
//  - START = the "Date From" day the user picked, even when the first days were not worked.
//            Example: Date From 12/06, 12/06-12/08 not worked -> period starts 12/06 (NOT 12/09).
//            Only when days in the range are already PAID does it start on the day after the last
//            paid day, so two payments never cover the same day.
//  - END   = the last unpaid day that has something filled in (worked / advance / deduction).
//            Days after it stay unpaid and start again from 0.
// Never take the start from "first worked/ticked day": that is the bug this file exists to prevent.
// Regression test: glx-edits tests/payPeriod-test.mjs (node).

const isFilled = (r) => r.isTicked || Number(r.advance) > 0 || Number(r.deduction) !== 0;

/**
 * @param {Array<{date:string,isTicked?:boolean,isSettled?:boolean,advance?:number,deduction?:number}>} rows
 *        the sheet rows ('YYYY-MM-DD' dates), first row = the "Date From" day
 * @returns {{ payStartDate: string|null, payEndDate: string|null }}
 */
export const getPayPeriod = (rows = []) => {
    const sorted = rows.filter(r => r && r.date).slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const unpaidFilled = sorted.filter(r => !r.isSettled && isFilled(r)).map(r => r.date);
    if (unpaidFilled.length === 0) return { payStartDate: null, payEndDate: null };
    const end = unpaidFilled[unpaidFilled.length - 1];
    const firstUnpaidFilled = unpaidFilled[0];

    const inRange = sorted.filter(r => r.date <= end);
    let start = inRange[0].date; // the "Date From" day
    inRange.forEach((r, i) => {
        // after a paid day, the period can only start on the next day
        if (r.isSettled && inRange[i + 1] && inRange[i + 1].date <= firstUnpaidFilled) start = inRange[i + 1].date;
    });
    if (start > firstUnpaidFilled) start = firstUnpaidFilled; // never start after the first unpaid day to pay
    return { payStartDate: start, payEndDate: end };
};
