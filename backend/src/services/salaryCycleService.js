// Works out which salary date range an employee's paysheet / advance screen should open on.
// Cycle maths is in utils/salaryCycle.js; this file only reads payments and unpaid days from the DB.
import Attendance from '../models/Attendance.js';
import SalaryAdvance from '../models/SalaryAdvance.js';
import SalaryPayment from '../models/SalaryPayment.js';
import EmployeeSalaryAdvance, { salaryAdvanceOverlapFilter } from '../models/EmployeeSalaryAdvance.js';
import { todayStr, dayStartUtc, dayEndUtc, toDateStr, addDays } from '../utils/localDate.js';
import { normalizeCycleStartDay, normalizeCycleEndDay, findOpenCycle, describeCycle, nextCycle } from '../utils/salaryCycle.js';

/** Last paid day ('YYYY-MM-DD') of the employee's salary payments that are not deleted. */
export const getLastPaidDay = async (employee) => {
    const latest = await SalaryPayment.findOne({ employeeId: employee._id, status: { $ne: 'cancelled' } })
        .sort({ periodEndDate: -1 }).select('periodEndDate').lean();
    return latest?.periodEndDate || null;
};

/** Is anything still unpaid for the employee between two days (worked day, deduction or advance)? */
export const hasUnpaidWorkBetween = async (employeeId, from, to) => {
    const att = await Attendance.exists({
        employeeId,
        isSettled: { $ne: true },
        dateString: { $gte: from, $lte: to },
        $or: [{ isTicked: true }, { dailyDeduction: { $ne: 0 } }],
    });
    if (att) return true;
    const advances = await SalaryAdvance.find({
        employeeId,
        status: { $ne: 'rejected' },
        isDeducted: { $ne: true },
        date: { $gte: dayStartUtc(addDays(from, -1)), $lte: dayEndUtc(to) },
    }).select('date').lean();
    if (advances.some(a => { const d = toDateStr(a.date); return d >= from && d <= to; })) return true;
    // A Salary Advance (v91) of this range that is not taken off a salary yet keeps the range open
    return Boolean(await EmployeeSalaryAdvance.exists(salaryAdvanceOverlapFilter(employeeId, from, to, { isDeducted: { $ne: true } })));
};

/** Was the manual paysheet saved for this range (a saved day with a tick, an advance or a deduction)? (v111) */
export const hasSavedSheetBetween = async (employeeId, from, to) => Boolean(await Attendance.exists({
    employeeId,
    dateString: { $gte: from, $lte: to },
    isManualSheetSaved: true,
    $or: [{ isTicked: true }, { dailyAdvance: { $gt: 0 } }, { dailyDeduction: { $ne: 0 } }],
}));

/** Oldest unpaid day ('YYYY-MM-DD') after the last paid day that has work / a deduction / an advance. */
export const getEarliestUnpaidDay = async (employeeId, afterDay = null) => {
    const att = await Attendance.findOne({
        employeeId,
        isSettled: { $ne: true },
        ...(afterDay ? { dateString: { $gt: afterDay } } : {}),
        $or: [{ isTicked: true }, { dailyDeduction: { $ne: 0 } }],
    }).sort({ dateString: 1 }).select('dateString').lean();
    const adv = await SalaryAdvance.findOne({
        employeeId,
        status: { $ne: 'rejected' },
        isDeducted: { $ne: true },
        ...(afterDay ? { date: { $gte: dayStartUtc(afterDay) } } : {}),
    }).sort({ date: 1 }).select('date').lean();
    let advDay = adv?.date ? toDateStr(adv.date) : null;
    if (advDay && afterDay && advDay <= afterDay) advDay = null;
    const days = [att?.dateString, advDay].filter(Boolean).sort();
    return days[0] || null;
};

/**
 * The employee's saved range and the range to open now.
 * Returns { startDay: null } when the employee has no saved range.
 * options.reachBack (Manual paysheet, v87): may open an older unpaid range too (the oldest unpaid day,
 * or the joining date of a new employee who was never paid), not only the previous / current range.
 */
export const getEmployeeSalaryCycleInfo = async (employee, today = todayStr(), options = {}) => {
    const startDay = normalizeCycleStartDay(employee?.salaryCycleStartDay);
    if (!startDay) return { startDay: null, endDay: null };
    const endDay = normalizeCycleEndDay(employee?.salaryCycleEndDay);
    const lastPaidDay = await getLastPaidDay(employee);
    const reach = options.reachBack
        ? {
            earliestUnpaid: await getEarliestUnpaidDay(employee._id, lastPaidDay),
            joinedOn: employee?.dateOfJoining ? toDateStr(employee.dateOfJoining) : null,
            keepUnfilledAfterPaid: true,
            isSavedSheet: (from, to) => hasSavedSheetBetween(employee._id, from, to),
        }
        : {};
    const open = await findOpenCycle(startDay, today, lastPaidDay,
        (from, to) => hasUnpaidWorkBetween(employee._id, from, to), endDay, reach);
    return {
        startDay,
        endDay,
        description: describeCycle(startDay, endDay),
        lastPaidDay,
        openCycle: { start: open.start, end: open.end },
        todayCycle: open.todayCycle,
        nextCycle: nextCycle(startDay, open, endDay),
        openedNextAfterPaid: open.isNextAfterPaid,
    };
};
