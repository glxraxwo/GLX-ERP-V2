import mongoose from 'mongoose';
import asyncHandler from 'express-async-handler';
import Employee from '../models/Employee.js';
import Attendance from '../models/Attendance.js';
import SalaryAdvance from '../models/SalaryAdvance.js';
import Settings from '../models/Settings.js';
import SalaryPayment from '../models/SalaryPayment.js';
import EmployeeSalaryAdvance, { salaryAdvanceOverlapFilter } from '../models/EmployeeSalaryAdvance.js';
import { createAuditLog } from '../utils/auditLogger.js';
import { getEmployeeSalaryCycleInfo } from '../services/salaryCycleService.js';
import { getPaysheetLocks } from '../services/paysheetLockService.js';
import { linkUndatedAttendance, slTimeOnDay } from '../services/attendanceDayService.js';
import { normalizeCycleStartDay, normalizeCycleEndDay, isDefaultEndDay, describeCycle } from '../utils/salaryCycle.js';
import { formatHoursHM, minutesToHours, payForHours, roundHoursToMinute } from '../utils/timeFormat.js';
import { toDateStr, todayStr, addDays, dayNameOf, dayStartUtc, dayEndUtc } from '../utils/localDate.js';

// Helper: calendar day 'YYYY-MM-DD' in Sri Lanka time (Asia/Colombo), whatever time zone the
// server runs in. A 'YYYY-MM-DD' string is returned as it is. See utils/localDate.js.
const formatDateStr = (d) => toDateStr(d);

// Default shift working time for every employee (v87). An employee only gets another time when it
// was saved for them on the Manual paysheet (Employee.workingTimeCustom = true).
export const DEFAULT_WORK_ON_TIME = '08:00';
export const DEFAULT_WORK_OFF_TIME = '18:00';
const isValidHHMM = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
export const getEmployeeWorkingTime = (employee) => {
    if (employee?.workingTimeCustom && isValidHHMM(employee.defaultOnTime) && isValidHHMM(employee.defaultOffTime)) {
        return { onTime: employee.defaultOnTime, offTime: employee.defaultOffTime, isCustom: true };
    }
    return { onTime: DEFAULT_WORK_ON_TIME, offTime: DEFAULT_WORK_OFF_TIME, isCustom: false };
};

// Helper: Calculate working hours with overnight shift support
export const calculateWorkingHours = (inTimeStr, outTimeStr, unpaidBreakMinutes = 0) => {
    if (!inTimeStr || !outTimeStr) return 0;
    const [inH, inM] = inTimeStr.split(':').map(Number);
    const [outH, outM] = outTimeStr.split(':').map(Number);
    if (isNaN(inH) || isNaN(outH)) return 0;

    let inMin = inH * 60 + (inM || 0);
    let outMin = outH * 60 + (outM || 0);

    // Support overnight shift
    if (outMin < inMin) {
        outMin += 24 * 60;
    }

    const netMinutes = Math.max(0, (outMin - inMin) - (unpaidBreakMinutes || 0));
    return minutesToHours(netMinutes); // exact real time (7h 20m = 440 min), not rounded to 2 decimals
};

// Helper: Day name in uppercase
const getDayName = (dateStr) => dayNameOf(dateStr);

// Helper: Get employee's registered payment rate from employee profile
export const getEmployeeRegisteredRate = (employee, fallback = 260) => {
    if (!employee) return fallback;
    if (employee.labourRate && Number(employee.labourRate) > 0) {
        return Number(employee.labourRate);
    }
    if (employee.hourlyRate && Number(employee.hourlyRate) > 0 && Number(employee.hourlyRate) !== 260) {
        return Number(employee.hourlyRate);
    }
    if (employee.basicWageRate && Number(employee.basicWageRate) > 0) {
        return Number(employee.basicWageRate);
    }
    if (employee.hourlyRate && Number(employee.hourlyRate) > 0) {
        return Number(employee.hourlyRate);
    }
    if (employee.basicSalary && Number(employee.basicSalary) > 0) {
        return Number((Number(employee.basicSalary) / 200).toFixed(2));
    }
    return fallback;
};

/**
 * @desc    Get Daily Manual Attendance for all active employees for a selected date
 * @route   GET /api/hr/manual-attendance/daily
 * @access  Private (hr.attendance.view)
 */
export const getDailyManualAttendance = asyncHandler(async (req, res) => {
    const { date } = req.query;
    const selectedDateStr = date || todayStr();

    // 1. Fetch all employees (active & inactive) and settings
    const [employees, settings] = await Promise.all([
        Employee.find({
            deletedAt: null
        }).sort({ status: 1, fullName: 1, firstName: 1 }),
        Settings.findOne()
    ]);
    const activePolicies = (settings?.salaryPolicies && settings.salaryPolicies.length > 0) ? settings.salaryPolicies : defaultSalaryPolicies;

    // 2. Query existing attendance records for this dateString
    const existingAttendance = await Attendance.find({
        dateString: selectedDateStr
    });

    const attendanceMap = new Map();
    existingAttendance.forEach(att => {
        if (att.employeeId) {
            attendanceMap.set(att.employeeId.toString(), att);
        }
    });

    // 3. Query advances on this date (with timezone tolerance)
    const [dY, dM, dD] = selectedDateStr.split('-').map(Number);
    const dayQueryStart = new Date(Date.UTC(dY, dM - 1, dD, 0, 0, 0));
    dayQueryStart.setUTCDate(dayQueryStart.getUTCDate() - 1);
    const dayQueryEnd = new Date(Date.UTC(dY, dM - 1, dD, 23, 59, 59, 999));
    dayQueryEnd.setUTCDate(dayQueryEnd.getUTCDate() + 1);

    const existingAdvances = await SalaryAdvance.find({
        status: { $ne: 'rejected' },
        $or: [
            { date: { $gte: dayQueryStart, $lte: dayQueryEnd } },
            { createdAt: { $gte: dayQueryStart, $lte: dayQueryEnd } }
        ]
    });
    const advanceMap = new Map();
    existingAdvances.forEach(adv => {
        if (adv.employeeId) {
            const d = adv.date || adv.createdAt;
            if (formatDateStr(d) === selectedDateStr) {
                const current = advanceMap.get(adv.employeeId.toString()) || 0;
                advanceMap.set(adv.employeeId.toString(), current + (adv.amount || 0));
            }
        }
    });

    // 4. Default Shift Times
    const defaultOnTime = settings?.defaultOnTime || '08:00';
    const defaultOffTime = settings?.defaultOffTime || '18:00';

    // Days saved on the manual paysheet (unticked ones too) or paid: shown locked on the grid (v112)
    const paysheetLocks = await getPaysheetLocks(employees.map(e => e._id), selectedDateStr);

    // 5. Construct rows
    const rows = employees.map(emp => {
        const empIdStr = emp._id.toString();
        const paysheetLock = paysheetLocks.get(empIdStr) || null;
        const existing = attendanceMap.get(empIdStr);
        const hourlyRate = getEmployeeRegisteredRate(emp);
        const recordedAdvance = advanceMap.get(empIdStr) || 0;
        const employeeStatus = emp.status || 'active';
        const isEmpActive = (employeeStatus === 'active') && (emp.isActive !== false);

        // Strict Inactive Employee Policy: If employee is inactive, lock completely and force all calculations to 0
        if (!isEmpActive) {
            return {
                employeeId: emp._id,
                payrollNumber: emp.payrollNumber || emp.employeeCode || '',
                name: emp.fullName || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.displayName || 'Employee',
                hourlyRate: hourlyRate,
                employeeStatus: employeeStatus,
                isTicked: false,
                inTime: defaultOnTime,
                outTime: defaultOffTime,
                hours: 0,
                daySalary: 0,
                advance: 0,
                deduction: 0,
                reason: 'INACTIVE_LOCKED',
                isSaved: existing ? true : false,
                isLocked: true,
                isInactive: true
            };
        }

        if (existing) {
            const isTicked = existing.isTicked !== undefined
                ? Boolean(existing.isTicked)
                : (existing.status === 'present');
            const inTime = existing.manualInTime || defaultOnTime;
            const outTime = existing.manualOutTime || defaultOffTime;
            const deduction = existing.dailyDeduction || 0;
            const reason = deduction !== 0 ? (existing.deductionReason || '') : '';
            let hours = existing.payableHours !== undefined ? existing.payableHours : calculateWorkingHours(inTime, outTime);

            // Late rows: hours are the real time worked (IN -> OUT); the late fine is only the flat deduction
            const isLateRow = deduction < 0 && reason && reason.startsWith('Late');
            if (isLateRow) {
                hours = calculateWorkingHours(inTime, outTime);
            }
            const daySalary = (existing.daySalary !== undefined && !isLateRow) ? existing.daySalary : (isTicked ? payForHours(hours, hourlyRate) : 0);

            return {
                employeeId: emp._id,
                payrollNumber: emp.payrollNumber || emp.employeeCode || '',
                name: emp.fullName || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.displayName || 'Employee',
                hourlyRate: hourlyRate,
                employeeStatus: employeeStatus,
                isTicked: isTicked,
                inTime: inTime,
                outTime: outTime,
                hours: hours,
                daySalary: daySalary,
                advance: existing.dailyAdvance !== undefined ? existing.dailyAdvance : recordedAdvance,
                deduction: deduction,
                reason: reason,
                isSaved: true,
                isLocked: Boolean(paysheetLock),
                paysheetLock,
                isInactive: false
            };
        } else {
            // New record for this date (auto-tick only active employees)
            const isTicked = isEmpActive && !paysheetLock;
            const hours = isTicked ? calculateWorkingHours(defaultOnTime, defaultOffTime) : 0;
            const daySalary = isTicked ? payForHours(hours, hourlyRate) : 0;

            return {
                employeeId: emp._id,
                payrollNumber: emp.payrollNumber || emp.employeeCode || '',
                name: emp.fullName || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.displayName || 'Employee',
                hourlyRate: hourlyRate,
                employeeStatus: employeeStatus,
                isTicked: isTicked,
                inTime: defaultOnTime,
                outTime: defaultOffTime,
                hours: hours,
                daySalary: daySalary,
                advance: recordedAdvance,
                deduction: 0,
                reason: '',
                isSaved: false,
                isLocked: Boolean(paysheetLock),
                paysheetLock,
                isInactive: false
            };
        }
    });

    res.json({
        success: true,
        date: selectedDateStr,
        defaultOnTime,
        defaultOffTime,
        rows,
        epfEmployeeRate: settings?.epfEmployeeRate !== undefined ? settings.epfEmployeeRate : 8,
        epfEmployerRate: settings?.epfEmployerRate !== undefined ? settings.epfEmployerRate : 12,
        etfEmployerRate: settings?.etfEmployerRate !== undefined ? settings.etfEmployerRate : 3,
        salaryPolicies: activePolicies
    });
});

/**
 * @desc    Save Daily Manual Attendance for all employees for a selected date
 * @route   POST /api/hr/manual-attendance/daily
 * @access  Private (hr.attendance.manage)
 */
export const saveDailyManualAttendance = asyncHandler(async (req, res) => {
    const { date, defaultOnTime = '08:00', defaultOffTime = '18:00', rows } = req.body;

    if (!date) {
        res.status(400);
        throw new Error('Date is required in YYYY-MM-DD format');
    }
    if (!Array.isArray(rows)) {
        res.status(400);
        throw new Error('Attendance rows must be provided');
    }

    const dateObj = new Date(date + 'T00:00:00.000Z');

    if (defaultOnTime || defaultOffTime) {
        let settings = await Settings.findOne();
        if (!settings) settings = await Settings.create({});
        if (defaultOnTime) settings.defaultOnTime = defaultOnTime;
        if (defaultOffTime) settings.defaultOffTime = defaultOffTime;
        await settings.save();
    }

    const bulkOperations = [];
    const advancesToUpsert = [];

    // Query active status of employees being saved to strictly lock inactive staff at 0
    const employeeIds = rows.map(r => r.employeeId).filter(Boolean);
    const existingEmployees = await Employee.find({ _id: { $in: employeeIds } }).select('_id status isActive');
    const employeeStatusMap = new Map();
    existingEmployees.forEach(e => {
        const isAct = (e.status === 'active') && (e.isActive !== false);
        employeeStatusMap.set(e._id.toString(), isAct);
    });

    // v103 (Dilum): days saved on the manual paysheet (or already paid) are fully locked,
    // so this daily grid never overwrites them either. v112: unticked saved days and every day
    // inside a paid salary period too.
    const lockedEmployeeIds = new Set((await getPaysheetLocks(employeeIds, date)).keys());

    for (const row of rows) {
        if (!row.employeeId) continue;

        const empIdStr = row.employeeId.toString();
        if (lockedEmployeeIds.has(empIdStr)) continue; // saved / paid day: locked
        const isEmpActive = employeeStatusMap.get(empIdStr) !== false && (row.employeeStatus !== 'inactive');

        // For inactive employees: strictly enforce locked 0 values and do not allow ticking
        const isTicked = isEmpActive ? Boolean(row.isTicked) : false;
        const inTimeStr = row.inTime || defaultOnTime;
        const outTimeStr = row.outTime || defaultOffTime;
        const hours = (isEmpActive && isTicked) ? roundHoursToMinute(Number(row.hours) || calculateWorkingHours(inTimeStr, outTimeStr)) : 0;
        const hourlyRate = Number(row.hourlyRate) || 260;
        const daySalary = (isEmpActive && isTicked) ? (Number(row.daySalary) || payForHours(hours, hourlyRate)) : 0;
        const advance = isEmpActive ? (Number(row.advance) || 0) : 0;
        const deduction = isEmpActive ? (Number(row.deduction) || 0) : 0;
        const reason = (isEmpActive && deduction !== 0) ? (row.reason || '') : (isEmpActive ? '' : 'INACTIVE_LOCKED');

        // Construct checkInTime & checkOutTime timestamps for integration
        const overnight = Number(outTimeStr.split(':')[0]) < Number(inTimeStr.split(':')[0]);
        const checkIn = slTimeOnDay(date, inTimeStr);
        const checkOut = slTimeOnDay(overnight ? addDays(date, 1) : date, outTimeStr);

        bulkOperations.push({
            updateOne: {
                filter: { employeeId: row.employeeId, dateString: date },
                update: {
                    $set: {
                        employeeId: row.employeeId,
                        date: dateObj,
                        dateString: date,
                        isTicked: isTicked,
                        manualInTime: inTimeStr,
                        manualOutTime: outTimeStr,
                        checkInTime: checkIn,
                        checkOutTime: checkOut,
                        totalWorkedMinutes: Math.round(hours * 60),
                        payableHours: hours,
                        hourlyRateApplied: hourlyRate,
                        daySalary: daySalary,
                        dailyAdvance: advance,
                        dailyDeduction: deduction,
                        deductionReason: reason,
                        defaultOnTime: defaultOnTime,
                        defaultOffTime: defaultOffTime,
                        status: isTicked ? 'present' : 'absent',
                        checkInMethod: 'manual_spreadsheet',
                        markedBy: req.user?._id
                    }
                },
                upsert: true
            }
        });

        // Sync Advance if entered
        if (advance > 0) {
            advancesToUpsert.push({
                employeeId: row.employeeId,
                date: dateObj,
                amount: advance,
                reason: `Daily Advance entered in Manual Attendance (${date})`
            });
        }
    }

    if (bulkOperations.length > 0) {
        await linkUndatedAttendance(employeeIds, [date]);
        await Attendance.bulkWrite(bulkOperations);
    }

    // Sync advances to SalaryAdvance collection
    for (const row of rows) {
        const advanceAmount = Number(row.advance) || 0;
        if (advanceAmount > 0 && row.date) {
            const dayStart = new Date(row.date + 'T00:00:00.000Z');
            const dayEnd = new Date(row.date + 'T23:59:59.999Z');
            const existingAdv = await SalaryAdvance.findOne({
                employeeId: employee._id,
                date: { $gte: dayStart, $lte: dayEnd }
            });
            if (existingAdv) {
                existingAdv.amount = advanceAmount;
                await existingAdv.save();
            } else {
                await SalaryAdvance.create({
                    employeeId: employee._id,
                    amount: advanceAmount,
                    date: dayStart,
                    reason: `Advance entered in Manual Payment Sheet (${row.date})`,
                    status: 'approved',
                    approvedBy: req.user?._id
                });
            }
        }
    }

    // Advance record sync
    for (const adv of advancesToUpsert) {
        const advDay = toDateStr(adv.date);
        const start = dayStartUtc(advDay);
        const end = dayEndUtc(advDay);

        const existingAdv = await SalaryAdvance.findOne({
            employeeId: adv.employeeId,
            date: { $gte: start, $lte: end },
            reason: { $regex: /Daily Advance entered in Manual Attendance/i }
        });

        if (existingAdv) {
            existingAdv.amount = adv.amount;
            await existingAdv.save();
        } else {
            await SalaryAdvance.create({
                employeeId: adv.employeeId,
                amount: adv.amount,
                date: adv.date,
                reason: adv.reason,
                status: 'approved',
                approvedBy: req.user?._id
            });
        }
    }

    res.json({
        success: true,
        skippedLockedCount: lockedEmployeeIds.size,
        message: `Successfully saved attendance records for ${bulkOperations.length} employees on ${date}`
            + (lockedEmployeeIds.size ? ` (${lockedEmployeeIds.size} not changed: already saved on the manual paysheet or paid)` : '')
    });
});

// Days that count for pay: worked (ticked) days, plus absent days saved on the manual paysheet with a
// deduction (the absent policy cut). Before v81 absent days were left out, so their -1000 was lost.
const ABSENT_DEDUCTION_OR_WORKED = [
    { isTicked: true },
    { isManualSheetSaved: true, dailyDeduction: { $lt: 0 } }
];

/**
 * @desc    Get Detailed Employee Payment Record Sheet for a single employee over date range
 * @route   GET /api/hr/manual-attendance/employee-sheet
 * @access  Private (hr.employees.view)
 */
export const getDetailedEmployeePaymentRecordSheet = asyncHandler(async (req, res) => {
    const { employeeId, startDate, endDate } = req.query;

    if (!employeeId) {
        res.status(400);
        throw new Error('Employee ID is required');
    }

    const [employee, settings] = await Promise.all([
        Employee.findById(employeeId),
        Settings.findOne()
    ]);
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    // Default to last 30 days if not provided
    const today = todayStr();
    const startStr = toDateStr(startDate) || addDays(today, -30);
    const endStr = toDateStr(endDate) || today;

    const startObj = new Date(startStr + 'T00:00:00.000Z');
    const endObj = new Date(endStr + 'T23:59:59.999Z');

    // Query existing attendances in range
    // Query existing salary advances for this employee in range (with timezone buffer)
    const [sY, sM, sD] = startStr.split('-').map(Number);
    const [eY, eM, eD] = endStr.split('-').map(Number);
    const advQueryStart = new Date(Date.UTC(sY, sM - 1, sD, 0, 0, 0));
    advQueryStart.setUTCDate(advQueryStart.getUTCDate() - 2);
    const advQueryEnd = new Date(Date.UTC(eY, eM - 1, eD, 23, 59, 59, 999));
    advQueryEnd.setUTCDate(advQueryEnd.getUTCDate() + 2);

    const existingAdvances = await SalaryAdvance.find({
        employeeId: employee._id,
        status: { $ne: 'rejected' },
        ...(employee.lastSalarySettlementDateString && !startDate ? { isDeducted: { $ne: true } } : {}),
        $or: [
            { date: { $gte: advQueryStart, $lte: advQueryEnd } },
            { createdAt: { $gte: advQueryStart, $lte: advQueryEnd } }
        ]
    });
    const advanceMap = new Map();
    existingAdvances.forEach(adv => {
        const d = adv.date || adv.createdAt;
        const dateKey = formatDateStr(d);
        if (dateKey >= startStr && dateKey <= endStr) {
            const cur = advanceMap.get(dateKey) || 0;
            advanceMap.set(dateKey, cur + (adv.amount || 0));
        }
    });

    const attendances = await Attendance.find({
        employeeId: employee._id,
        $or: [
            { dateString: { $gte: startStr, $lte: endStr } },
            { date: { $gte: startObj, $lte: endObj } }
        ]
    }).sort({ date: 1, dateString: 1 });

    const attendanceMap = new Map();
    attendances.forEach(att => {
        const key = att.dateString || formatDateStr(att.date);
        attendanceMap.set(key, att);
    });

    const hourlyRate = getEmployeeRegisteredRate(employee, settings?.defaultHourlyRate || 260);
    const isEmpActive = (employee.status === 'active') && (employee.isActive !== false);

    // Generate date sequence
    const rows = [];
    // Walk the days as 'YYYY-MM-DD' strings (no Date maths, so no day can shift with time zones)
    let curr = startStr;

    let totalLeave = 0;
    let totalDays = 0;
    let totalHours = 0;
    let totalSalary = 0;
    let totalAdvance = 0;
    let totalDeduction = 0;

    const employeeWorkTime = getEmployeeWorkingTime(employee);
    const defaultShiftOn = employeeWorkTime.onTime;
    const defaultShiftOff = employeeWorkTime.offTime;

    while (curr && curr <= endStr) {
        const dateStr = curr;
        const dayName = getDayName(dateStr);
        const att = attendanceMap.get(dateStr);

        let row;
        if (!isEmpActive) {
            // Strictly lock inactive employee rows at 0
            totalLeave += 1;
            row = {
                date: dateStr,
                day: dayName,
                isTicked: false,
                inTime: defaultShiftOn,
                outTime: defaultShiftOff,
                hours: 0,
                daySalary: 0,
                advance: 0,
                deduction: 0,
                reason: 'INACTIVE_LOCKED',
                attendanceId: att?._id || null,
                isSettled: false,
                settledDate: null,
                settledDateString: null,
                settledPaymentId: null,
                isLocked: true,
                isInactive: true
            };
        } else if (att) {
            // Do NOT auto-tick rows on employee selection unless explicitly saved in this manual payment sheet
            const isTicked = att.isManualSheetSaved ? Boolean(att.isTicked) : false;
            const inTime = att.manualInTime || defaultShiftOn;
            const outTime = att.manualOutTime || defaultShiftOff;
            // A saved absent (unticked) day keeps its deduction too, e.g. the absent policy's -1000
            const deduction = (isTicked || att.isManualSheetSaved) ? (Number(att.dailyDeduction) || 0) : 0;
            const reason = deduction !== 0 ? (att.deductionReason || '') : '';
            let hours = isTicked ? (att.payableHours !== undefined ? att.payableHours : calculateWorkingHours(inTime, outTime)) : 0;
            // Late rows: hours are the real time worked (IN -> OUT); the late fine is only the flat deduction
            const isLateRow = isTicked && deduction < 0 && reason && reason.startsWith('Late');
            if (isLateRow) {
                hours = calculateWorkingHours(inTime, outTime);
            }
            const daySalary = isTicked ? ((att.daySalary !== undefined && !isLateRow) ? att.daySalary : payForHours(hours, hourlyRate)) : 0;
            const advance = Math.max(Number(att.dailyAdvance) || 0, Number(advanceMap.get(dateStr)) || 0);

            if (isTicked) {
                totalDays += 1;
            } else {
                totalLeave += 1;
            }
            totalHours += roundHoursToMinute(hours);
            totalSalary += daySalary;
            totalAdvance += advance;
            totalDeduction += deduction;

            row = {
                date: dateStr,
                day: dayName,
                isTicked,
                inTime,
                outTime,
                hours,
                daySalary,
                advance,
                deduction,
                reason,
                // Whether the saved deduction was typed by hand (null = saved before this was recorded)
                deductionManual: typeof att.deductionManual === 'boolean' ? att.deductionManual : null,
                attendanceId: att._id,
                // Only days that were saved with something filled in count as saved (and get locked on the sheet)
                isSaved: Boolean(att.isManualSheetSaved) && (isTicked || Number(att.dailyAdvance) > 0 || deduction !== 0),
                // Part of a saved sheet, also when the day was left unticked (locks the sheet, v112)
                sheetSaved: Boolean(att.isManualSheetSaved),
                isSettled: Boolean(att.isSettled),
                settledDate: att.settledDate || null,
                settledDateString: att.settledDateString || null,
                settledPaymentId: att.settledPaymentId || null,
                isLocked: false,
                isInactive: false
            };
        } else {
            // Default row for date without record
            totalLeave += 1;
            const advance = Number(advanceMap.get(dateStr)) || 0;
            totalAdvance += advance;
            row = {
                date: dateStr,
                day: dayName,
                isTicked: false,
                inTime: defaultShiftOn,
                outTime: defaultShiftOff,
                hours: 0,
                daySalary: 0,
                advance: advance,
                deduction: 0,
                reason: '',
                attendanceId: null,
                isSettled: false,
                settledDate: null,
                settledDateString: null,
                settledPaymentId: null,
                isLocked: false,
                isInactive: false
            };
        }

        rows.push(row);
        curr = addDays(curr, 1);
    }

    // Salary Advances (v91) of the salary range(s) shown: taken off the net like advances
    const salaryAdvanceDocs = await EmployeeSalaryAdvance.find(salaryAdvanceOverlapFilter(employee._id, startStr, endStr))
        .sort({ dateString: 1, createdAt: 1 }).lean();
    let totalSalaryAdvance = 0;
    let unsettledSalaryAdvance = 0;
    salaryAdvanceDocs.forEach(a => {
        totalSalaryAdvance += Number(a.amount) || 0;
        if (!a.isDeducted) unsettledSalaryAdvance += Number(a.amount) || 0;
    });

    const netSalary = Math.max(0, totalSalary - totalAdvance + totalDeduction);
    const activePolicies = (settings?.salaryPolicies && settings.salaryPolicies.length > 0) ? settings.salaryPolicies : defaultSalaryPolicies;

    const isMonthly = employee.paymentType === 'monthly';
    const monthlySalary = isMonthly ? Number(employee.monthlySalary || employee.basicSalary || 0) : 0;
    const minSalary = Number(employee.minimumSalary || employee.basicSalary || 0);

    let earnedTotal = 0;
    let basicSalary = 0;
    let otCommission = 0;
    let effectiveTotalSalary = Number(totalSalary.toFixed(2));

    if (isMonthly && monthlySalary > 0) {
        effectiveTotalSalary = monthlySalary;
        earnedTotal = monthlySalary;
        if (minSalary > 0) {
            basicSalary = Math.min(minSalary, monthlySalary);
            otCommission = Number((monthlySalary - basicSalary).toFixed(2));
        } else {
            basicSalary = monthlySalary;
            otCommission = 0;
        }
    } else {
        earnedTotal = Number(totalSalary.toFixed(2));
        if (minSalary > 0) {
            if (earnedTotal > minSalary) {
                basicSalary = minSalary;
                otCommission = Number((earnedTotal - minSalary).toFixed(2));
            } else {
                basicSalary = earnedTotal;
                otCommission = 0;
            }
        } else {
            basicSalary = earnedTotal;
            otCommission = 0;
        }
    }

    let effectiveNetSalary = Math.max(0, effectiveTotalSalary - totalAdvance - totalSalaryAdvance + totalDeduction);

    // Calculate unsettled totals starting from day after last salary settlement date
    const lastSettledDateStr = employee.lastSalarySettlementDateString || null;
    let unsettledDays = 0;
    let unsettledHours = 0;
    let unsettledSalary = 0;
    let unsettledAdvance = 0;
    let unsettledDeduction = 0;

    rows.forEach(r => {
        // Use each day's own PAID flag (an older unpaid month must still be counted)
        const isAlreadySettled = Boolean(r.isSettled);
        if (!isAlreadySettled) {
            if (r.isTicked) {
                unsettledDays += 1;
                unsettledHours += roundHoursToMinute(Number(r.hours) || 0);
                unsettledSalary += Number(r.daySalary) || 0;
            }
            unsettledDeduction += Number(r.deduction) || 0; // absent days can carry a deduction too
            unsettledAdvance += Number(r.advance) || 0;
        }
    });

    let effectiveUnsettledSalary = unsettledSalary;
    if (isMonthly && monthlySalary > 0) {
        effectiveUnsettledSalary = monthlySalary;
    }
    let unsettledNetSalary = Math.max(0, effectiveUnsettledSalary - unsettledAdvance - unsettledSalaryAdvance + (isMonthly ? 0 : unsettledDeduction));

    // Strictly enforce 0 totals if employee is inactive
    if (!isEmpActive) {
        effectiveTotalSalary = 0;
        basicSalary = 0;
        otCommission = 0;
        totalAdvance = 0;
        totalDeduction = 0;
        effectiveNetSalary = 0;
        totalDays = 0;
        totalHours = 0;
        effectiveUnsettledSalary = 0;
        unsettledAdvance = 0;
        unsettledDeduction = 0;
        unsettledNetSalary = 0;
        totalSalaryAdvance = 0;
        unsettledSalaryAdvance = 0;
        unsettledDays = 0;
        unsettledHours = 0;
    }

    res.json({
        success: true,
        employee: {
            id: employee._id,
            name: employee.fullName || `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.displayName,
            payrollNumber: employee.payrollNumber || employee.employeeCode || '000-00-0293',
            status: employee.status || 'active',
            isLocked: !isEmpActive,
            isInactive: !isEmpActive,
            paymentType: employee.paymentType || (isMonthly ? 'monthly' : 'hourly'),
            monthlySalary: isEmpActive ? monthlySalary : 0,
            hourlyRate: isEmpActive ? hourlyRate : 0,
            department: employee.departmentId?.name || '',
            designation: employee.designationId?.title || '',
            minimumSalary: isEmpActive ? minSalary : 0,
            // Employee's own EPF % (same one the payslip and Pay Salary use)
            epfRate: Number(employee.epfRate) > 0 ? Number(employee.epfRate) : null
        },
        startDate: startStr,
        endDate: endStr,
        defaultOnTime: defaultShiftOn,
        defaultOffTime: defaultShiftOff,
        workingTimeCustom: employeeWorkTime.isCustom,
        totals: {
            totalLeave,
            totalDays,
            totalHours: roundHoursToMinute(totalHours),
            totalHoursText: formatHoursHM(totalHours),
            totalSalary: effectiveTotalSalary,
            basicSalary: Number(basicSalary.toFixed(2)),
            otCommission: Number(otCommission.toFixed(2)),
            minimumSalary: minSalary,
            totalAdvance: Number(totalAdvance.toFixed(2)),
            totalSalaryAdvance: Number(totalSalaryAdvance.toFixed(2)),
            totalDeduction: Number(totalDeduction.toFixed(2)),
            netSalary: Number(effectiveNetSalary.toFixed(2))
        },
        // Salary Advances of this range (v91). isDeducted = already taken off a paid salary.
        salaryAdvances: salaryAdvanceDocs.map(a => ({
            _id: a._id,
            receiptNumber: a.receiptNumber,
            amount: a.amount,
            dateString: a.dateString,
            salaryPeriodStart: a.salaryPeriodStart,
            salaryPeriodEnd: a.salaryPeriodEnd,
            paymentMethod: a.paymentMethod,
            notes: a.notes,
            isDeducted: Boolean(a.isDeducted),
            deductedSalaryPaymentId: a.deductedSalaryPaymentId || null
        })),
        salaryPolicies: activePolicies,
        lastSalarySettlementDateString: lastSettledDateStr,
        lastSalarySettlementDate: employee.lastSalarySettlementDate || null,
        lastSalaryPaymentId: employee.lastSalaryPaymentId || null,
        unsettledTotals: {
            totalLeave: rows.filter(r => !r.isTicked && !r.isSettled).length,
            totalDays: unsettledDays,
            totalHours: roundHoursToMinute(unsettledHours),
            totalHoursText: formatHoursHM(unsettledHours),
            totalSalary: Number(effectiveUnsettledSalary.toFixed(2)),
            basicSalary: Number(basicSalary.toFixed(2)),
            otCommission: Number(otCommission.toFixed(2)),
            minimumSalary: minSalary,
            totalAdvance: Number(unsettledAdvance.toFixed(2)),
            totalSalaryAdvance: Number(unsettledSalaryAdvance.toFixed(2)),
            totalDeduction: Number(unsettledDeduction.toFixed(2)),
            netSalary: Number(unsettledNetSalary.toFixed(2))
        },
        epfEmployeeRate: settings?.epfEmployeeRate !== undefined ? settings.epfEmployeeRate : 8,
        epfEmployerRate: settings?.epfEmployerRate !== undefined ? settings.epfEmployerRate : 12,
        etfEmployerRate: settings?.etfEmployerRate !== undefined ? settings.etfEmployerRate : 3,
        rows
    });
});

/**
 * @desc    Save/Update Detailed Employee Payment Record Sheet for an employee
 * @route   POST /api/hr/manual-attendance/employee-sheet
 * @access  Private (hr.attendance.manage)
 */
export const saveDetailedEmployeePaymentRecordSheet = asyncHandler(async (req, res) => {
    const { employeeId, rows, hourlyRate: inputRate, onTime, offTime, editSavedDays } = req.body;

    if (!employeeId) {
        res.status(400);
        throw new Error('Employee ID is required');
    }
    if (!Array.isArray(rows)) {
        res.status(400);
        throw new Error('Rows must be provided');
    }

    const employee = await Employee.findById(employeeId);
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    const isEmpActive = (employee.status === 'active') && (employee.isActive !== false);
    if (!isEmpActive) {
        res.status(400);
        throw new Error('Cannot edit or save payment sheet for an inactive employee. Inactive accounts are fully locked.');
    }

    // Persist default rate and shift times for this employee
    if (inputRate !== undefined && !isNaN(inputRate) && Number(inputRate) > 0) {
        employee.hourlyRate = Number(inputRate);
    }
    // Shift working time belongs to THIS employee only (v87): saved for them when it differs from
    // what they have now, never copied into the system defaults for other employees.
    if (isValidHHMM(onTime) && isValidHHMM(offTime)) {
        const current = getEmployeeWorkingTime(employee);
        if (current.onTime !== onTime || current.offTime !== offTime) {
            employee.defaultOnTime = onTime;
            employee.defaultOffTime = offTime;
            employee.workingTimeCustom = !(onTime === DEFAULT_WORK_ON_TIME && offTime === DEFAULT_WORK_OFF_TIME);
        }
    }
    await employee.save();

    let settings = await Settings.findOne();
    if (!settings) settings = await Settings.create({});
    if (inputRate && Number(inputRate) > 0) settings.defaultHourlyRate = Number(inputRate);
    await settings.save();

    if (inputRate !== undefined && !isNaN(inputRate) && Number(inputRate) > 0) {
        employee.hourlyRate = Number(inputRate);
        employee.labourRate = Number(inputRate);
        await employee.save();
    }

    const hourlyRate = (inputRate !== undefined && !isNaN(inputRate) && Number(inputRate) > 0)
        ? Number(inputRate)
        : getEmployeeRegisteredRate(employee, settings?.defaultHourlyRate || 260);
    const bulkOperations = [];
    // Every row day as a plain 'YYYY-MM-DD' Sri Lanka calendar day before anything is saved
    rows.forEach(r => { if (r && r.date) r.date = toDateStr(r.date); });

    // Paid (settled) days are never overwritten by a sheet save (v62)
    const rowDates = rows.filter(r => r && r.date).map(r => r.date);
    const paidDays = rowDates.length
        ? await Attendance.find({ employeeId, dateString: { $in: rowDates }, isSettled: true }).select('dateString').lean()
        : [];
    const paidDateSet = new Set(paidDays.map(a => a.dateString));
    // v110 (Dilum): every day inside a paid salary period is locked too, also days that were left unticked
    // (they have no settled attendance record, so they were open to a late tick before)
    if (rowDates.length) {
        const sortedDates = [...rowDates].sort();
        const payments = await SalaryPayment.find({
            employeeId,
            status: { $ne: 'cancelled' },
            periodStartDate: { $lte: sortedDates[sortedDates.length - 1] },
            periodEndDate: { $gte: sortedDates[0] }
        }).select('periodStartDate periodEndDate').lean();
        for (const d of rowDates) {
            if (payments.some(pm => toDateStr(pm.periodStartDate) <= d && d <= toDateStr(pm.periodEndDate))) paidDateSet.add(d);
        }
    }

    // v103 (Dilum): a day already SAVED on the manual paysheet is locked (same rule as the sheet's isSaved:
    // saved with a tick, an advance or a deduction). v109: it can be changed only when the sheet was unlocked
    // with "Edit Sheet" (editSavedDays: true). Paid days are never changed.
    // v112: a day saved UNTICKED counts too, so moving FROM / TO past the ticked days does not open the sheet.
    const savedDays = (rowDates.length && editSavedDays !== true)
        ? await Attendance.find({
            employeeId,
            // the whole sheet being saved (first to last day sent), not only the days sent
            dateString: { $gte: [...rowDates].sort()[0], $lte: [...rowDates].sort()[rowDates.length - 1] },
            isManualSheetSaved: true
        }).select('dateString').lean()
        : [];
    const lockedDateSet = new Set(savedDays.map(a => a.dateString));
    // v110 (Dilum): once a sheet has saved days, the WHOLE sheet is locked (unticked days too) until
    // "Edit Sheet" is used (editSavedDays: true)
    if (savedDays.length > 0) rowDates.forEach(d => lockedDateSet.add(d));
    paidDateSet.forEach(d => lockedDateSet.add(d));

    for (const row of rows) {
        if (!row.date) continue;
        if (lockedDateSet.has(row.date)) continue;

        const isTicked = Boolean(row.isTicked);
        const inTimeStr = row.inTime || '08:00';
        const outTimeStr = row.outTime || '18:00';
        const hours = isTicked ? roundHoursToMinute(Number(row.hours) || calculateWorkingHours(inTimeStr, outTimeStr)) : 0;
        const daySalary = isTicked ? (Number(row.daySalary) || payForHours(hours, hourlyRate)) : 0;
        const advance = Number(row.advance) || 0;
        const deduction = Number(row.deduction) || 0;
        const reason = deduction !== 0 ? (row.reason || '') : '';

        const dateObj = new Date(row.date + 'T00:00:00.000Z');

        bulkOperations.push({
            updateOne: {
                filter: { employeeId, dateString: row.date },
                update: {
                    $set: {
                        employeeId,
                        date: dateObj,
                        dateString: row.date,
                        isTicked,
                        manualInTime: inTimeStr,
                        manualOutTime: outTimeStr,
                        payableHours: hours,
                        hourlyRateApplied: hourlyRate,
                        daySalary,
                        dailyAdvance: advance,
                        dailyDeduction: deduction,
                        deductionReason: reason,
                        deductionManual: Boolean(row.deductionEdited),
                        status: isTicked ? 'present' : 'absent',
                        checkInMethod: 'manual_spreadsheet',
                        isManualSheetSaved: true,
                        markedBy: req.user?._id
                    }
                },
                upsert: true
            }
        });
    }

    if (bulkOperations.length > 0) {
        await linkUndatedAttendance([employeeId], rowDates.filter(d => !lockedDateSet.has(d)));
        await Attendance.bulkWrite(bulkOperations);
    }

    // Sync non-zero advances to SalaryAdvance collection
    for (const row of rows) {
        const advanceAmount = Number(row.advance) || 0;
        if (advanceAmount > 0 && row.date && !lockedDateSet.has(row.date)) {
            const dayStart = dayStartUtc(row.date);
            // Look one day either side, then keep only the advance whose Sri Lanka day is this row's day
            // (the same rule the sheet uses to show it), so an advance saved at e.g. 00:10 Sri Lanka time
            // is updated instead of being added a second time.
            const nearby = await SalaryAdvance.find({
                employeeId: employee._id,
                status: { $ne: 'rejected' },
                $or: [
                    { date: { $gte: dayStartUtc(addDays(row.date, -1)), $lte: dayEndUtc(addDays(row.date, 1)) } },
                    { createdAt: { $gte: dayStartUtc(addDays(row.date, -1)), $lte: dayEndUtc(addDays(row.date, 1)) } }
                ]
            }).sort({ createdAt: 1 });
            const existingAdv = nearby.find(a => formatDateStr(a.date || a.createdAt) === row.date) || null;

            if (existingAdv) {
                existingAdv.amount = advanceAmount;
                await existingAdv.save();
            } else {
                await SalaryAdvance.create({
                    employeeId: employee._id,
                    amount: advanceAmount,
                    date: dayStart,
                    reason: `Advance entered in Manual Payment Sheet (${row.date})`,
                    status: 'approved',
                    approvedBy: req.user?._id
                });
            }
        }
    }

    // Read back how many days really carry this save, so the screen never says "saved" when it wasn't
    const savedCount = bulkOperations.length
        ? await Attendance.countDocuments({ employeeId, dateString: { $in: rowDates.filter(d => !lockedDateSet.has(d)) }, isManualSheetSaved: true })
        : 0;
    const skippedSavedCount = lockedDateSet.size - paidDateSet.size;

    res.json({
        success: true,
        savedCount,
        skippedPaidCount: paidDateSet.size,
        skippedSavedCount,
        message: savedCount > 0
            ? `Successfully saved ${savedCount} payment sheet rows`
            : (lockedDateSet.size > 0 ? 'Nothing new to save: the other days are already saved (locked) or paid.' : 'Nothing was saved. Please check the sheet and save again.')
    });
});

/**
 * @desc    Get Normal Payslip (Employee Copy) data with Sri Lankan EPF/ETF breakdown
 * @route   GET /api/hr/manual-attendance/normal-payslip
 * @access  Private (hr.employees.view)
 */
export const getNormalEmployeePayslip = asyncHandler(async (req, res) => {
    const { employeeId, startDate, endDate, includeEpfEtf, paymentId } = req.query;

    const employee = await Employee.findById(employeeId);
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    const isEmpActive = (employee.status === 'active') && (employee.isActive !== false);
    if (!paymentId && !isEmpActive) {
        const isMonthlyP = employee.paymentType === 'monthly';
        const settings = await Settings.findOne() || {};
        return res.json({
            success: true,
            isPaid: false,
            paymentStatus: 'locked',
            isLocked: true,
            isInactive: true,
            company: {
                name: settings.companyName || 'GLX INDUSTRIES',
                address: settings.companyAddress || '',
                phone: settings.companyPhone || '',
                logo: settings.companyLogo || ''
            },
            employee: {
                id: employee._id,
                name: employee.fullName || `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.displayName,
                payrollNumber: employee.payrollNumber || employee.employeeCode || '000-00-0293',
                designation: employee.designationId?.title || '',
                department: employee.departmentId?.name || '',
                paymentType: employee.paymentType || (isMonthlyP ? 'monthly' : 'hourly'),
                monthlySalary: 0,
                hourlyRate: 0,
                minimumSalary: 0,
                epfNumber: employee.epfNumber || '',
                isLocked: true,
                isInactive: true
            },
            period: {
                startDate: startDate || todayStr(),
                endDate: endDate || todayStr(),
                totalDays: 0,
                totalHours: 0
            },
            earnings: {
                basicSalary: 0,
                totalHours: 0,
                overtimePayment: 0,
                commission: 0,
                otherAllowances: 0,
                grossEarnings: 0
            },
            deductions: {
                epfEmployee: 0,
                advances: 0,
                salaryAdvance: 0,
                otherDeductions: 0,
                totalDeductions: 0
            },
            employerContributions: {
                epfEmployer: 0,
                etfEmployer: 0,
                totalContributions: 0
            },
            netSalary: 0
        });
    }

    const settings = await Settings.findOne() || {};

    // 1. If requesting a specific settled payment voucher:
    if (paymentId) {
        const payment = await SalaryPayment.findById(paymentId).populate('bankAccountId');
        if (payment) {
            const isMonthlyP = employee.paymentType === 'monthly';
            const monthlySalaryP = isMonthlyP ? Number(employee.monthlySalary || employee.basicSalary || 0) : 0;
            const minSalaryP = Number(employee.minimumSalary || employee.basicSalary || 0);

            return res.json({
                success: true,
                isPaid: true,
                paymentStatus: 'paid',
                voucherNumber: payment.voucherNumber,
                paymentDate: payment.paymentDate,
                paymentDateString: payment.paymentDateString,
                paymentMethod: payment.paymentMethod,
                bankAccount: payment.bankAccountId ? `${payment.bankAccountId.bankName} - ${payment.bankAccountId.accountNumber}` : '',
                reference: payment.reference,
                notes: payment.notes,
                company: {
                    name: settings.companyName || 'GLX INDUSTRIES',
                    address: settings.companyAddress || '',
                    phone: settings.companyPhone || '',
                    logo: settings.companyLogo || '',
                    bossSignature: settings.bossSignature || '',
                    bossTitle: settings.bossTitle || 'MANAGING DIRECTOR',
                    companySeal: settings.companySeal || ''
                },
                employee: {
                    id: employee._id,
                    name: payment.employeeName,
                    payrollNumber: payment.employeeCode,
                    designation: employee.designationId?.title || '',
                    department: employee.departmentId?.name || '',
                    paymentType: employee.paymentType || (isMonthlyP ? 'monthly' : 'hourly'),
                    monthlySalary: monthlySalaryP,
                    hourlyRate: payment.hourlyRateApplied || getEmployeeRegisteredRate(employee, 260),
                    minimumSalary: minSalaryP,
                    epfNumber: employee.epfNumber || '',
                    accountNumber: employee.bankDetails?.accountNumber || ''
                },
                period: {
                    startDate: payment.periodStartDate,
                    endDate: payment.periodEndDate,
                    totalDays: payment.workingDays,
                    totalHours: payment.totalHours
                },
                earnings: {
                    basicSalary: payment.basicSalary,
                    totalHours: payment.totalHours,
                    overtimePayment: payment.otCommission,
                    commission: 0,
                    otherAllowances: 0,
                    grossEarnings: payment.grossSalary
                },
                deductions: {
                    epfEmployee: payment.epfEmployeeDeduction,
                    advances: payment.totalAdvance,
                    salaryAdvance: Number(payment.totalSalaryAdvance || 0),
                    otherDeductions: payment.totalDeductions,
                    totalDeductions: Number((payment.epfEmployeeDeduction + payment.totalAdvance + Number(payment.totalSalaryAdvance || 0) + payment.totalDeductions).toFixed(2))
                },
                employerContributions: {
                    epfEmployer: payment.epfEmployerContribution,
                    etfEmployer: payment.etfEmployerContribution,
                    totalContributions: Number((payment.epfEmployerContribution + payment.etfEmployerContribution).toFixed(2))
                },
                netSalary: payment.netSalary
            });
        }
    }

    const today = todayStr();

    // If no startDate provided and last settlement date exists, start from next day after settlement
    let effectiveStartStr = toDateStr(startDate);
    if (!effectiveStartStr && employee.lastSalarySettlementDateString) {
        effectiveStartStr = addDays(toDateStr(employee.lastSalarySettlementDateString), 1);
    }

    const startStr = effectiveStartStr || addDays(today, -30);
    const endStr = toDateStr(endDate) || today;

    // Get attendance records in date range: ticked (worked) days, plus saved absent days that carry a deduction
    const attendances = await Attendance.find({
        employeeId: employee._id,
        dateString: { $gte: startStr, $lte: endStr },
        $or: ABSENT_DEDUCTION_OR_WORKED,
        ...(employee.lastSalarySettlementDateString && !startDate ? { isSettled: { $ne: true } } : {})
    });

    const hourlyRate = getEmployeeRegisteredRate(employee, 260);
    let totalHours = 0;
    let totalEarnedSalary = 0;
    let totalAdvance = 0;
    let totalDeductions = 0;

    attendances.forEach(att => {
        if (!att.isTicked) {
            // Absent day: no hours or pay, only its deduction (e.g. absent policy -1000)
            if (att.dailyDeduction < 0) totalDeductions += Math.abs(att.dailyDeduction);
            return;
        }
        const hrs = att.payableHours || 0;
        totalHours += roundHoursToMinute(hrs);
        // Prioritize employee's registered hourly rate unless daySalary was locked via saved manual sheet with matching rate
        const effectiveRate = (att.isManualSheetSaved && att.hourlyRateApplied && Math.abs(att.hourlyRateApplied - hourlyRate) < 0.01)
            ? att.hourlyRateApplied
            : hourlyRate;
        const dSal = (att.isManualSheetSaved && att.daySalary !== undefined && att.daySalary > 0 && Math.abs(att.hourlyRateApplied - hourlyRate) < 0.01)
            ? att.daySalary
            : payForHours(hrs, effectiveRate);
        totalEarnedSalary += dSal;
        totalAdvance += att.dailyAdvance || 0;
        if (att.dailyDeduction < 0) {
            totalDeductions += Math.abs(att.dailyDeduction);
        }
    });

    // Also include any advances recorded in SalaryAdvance collection
    const [sY, sM, sD] = startStr.split('-').map(Number);
    const [eY, eM, eD] = endStr.split('-').map(Number);
    const advQueryStart = new Date(Date.UTC(sY, sM - 1, sD, 0, 0, 0));
    advQueryStart.setUTCDate(advQueryStart.getUTCDate() - 2);
    const advQueryEnd = new Date(Date.UTC(eY, eM - 1, eD, 23, 59, 59, 999));
    advQueryEnd.setUTCDate(advQueryEnd.getUTCDate() + 2);

    const existingAdvances = await SalaryAdvance.find({
        employeeId: employee._id,
        status: { $ne: 'rejected' },
        $or: [
            { date: { $gte: advQueryStart, $lte: advQueryEnd } },
            { createdAt: { $gte: advQueryStart, $lte: advQueryEnd } }
        ]
    });

    let advanceFromCollection = 0;
    existingAdvances.forEach(adv => {
        const d = adv.date || adv.createdAt;
        const dateKey = formatDateStr(d);
        if (dateKey >= startStr && dateKey <= endStr) {
            advanceFromCollection += (adv.amount || 0);
        }
    });

    totalAdvance = Math.max(totalAdvance, advanceFromCollection);

    // Calculate Minimum Salary vs OT / Commission breakdown
    // For monthly employee: Basic = minimumSalary, OT/Commission = monthlySalary - minimumSalary, Total = monthlySalary
    const isMonthly = employee.paymentType === 'monthly';
    const monthlySalary = isMonthly ? Number(employee.monthlySalary || employee.basicSalary || 0) : 0;
    const minSalary = Number(employee.minimumSalary || employee.basicSalary || 0);

    let basicSalary = 0;
    let overtimePayment = 0;
    let earnedTotal = 0;

    if (isMonthly && monthlySalary > 0) {
        earnedTotal = monthlySalary;
        if (minSalary > 0) {
            basicSalary = Math.min(minSalary, monthlySalary);
            overtimePayment = Number((monthlySalary - basicSalary).toFixed(2));
        } else {
            basicSalary = monthlySalary;
            overtimePayment = 0;
        }
    } else {
        earnedTotal = Number(totalEarnedSalary.toFixed(2));
        if (minSalary > 0) {
            if (earnedTotal > minSalary) {
                basicSalary = minSalary;
                overtimePayment = Number((earnedTotal - minSalary).toFixed(2));
            } else {
                basicSalary = earnedTotal;
                overtimePayment = 0;
            }
        } else {
            basicSalary = earnedTotal;
            overtimePayment = 0;
        }
    }

    // EPF/ETF statutory calculation ONLY if includeEpfEtf is true/ticked!
    const shouldIncludeEpf = (includeEpfEtf === 'true' || includeEpfEtf === true);

    const epfEmployeeRate = shouldIncludeEpf ? (employee.epfRate || settings?.epfEmployeeRate || 8) : 0;
    const epfEmployerRate = shouldIncludeEpf ? (settings?.epfEmployerRate || 12) : 0;
    const etfEmployerRate = shouldIncludeEpf ? (settings?.etfEmployerRate || 3) : 0;

    const epfEmployee = shouldIncludeEpf ? Number(((basicSalary * epfEmployeeRate) / 100).toFixed(2)) : 0;
    const epfEmployer = shouldIncludeEpf ? Number(((basicSalary * epfEmployerRate) / 100).toFixed(2)) : 0;
    const etfEmployer = shouldIncludeEpf ? Number(((basicSalary * etfEmployerRate) / 100).toFixed(2)) : 0;

    const commission = 0;
    const otherAllowances = 0;
    const grossEarnings = Number((basicSalary + overtimePayment + commission + otherAllowances).toFixed(2));

    // Salary Advances (v91) of this range that are not yet taken off a paid salary
    const slipSalaryAdvances = await EmployeeSalaryAdvance.find(salaryAdvanceOverlapFilter(employee._id, startStr, endStr, { isDeducted: { $ne: true } })).select('amount').lean();
    const totalSalaryAdvance = Number(slipSalaryAdvances.reduce((s, a) => s + (Number(a.amount) || 0), 0).toFixed(2));

    // Net Salary: Gross - Employee EPF (if included) - Advances - Salary Advance - Deductions
    const netSalary = Math.max(0, Number((grossEarnings - epfEmployee - totalAdvance - totalSalaryAdvance - totalDeductions).toFixed(2)));

    res.json({
        success: true,
        company: {
            name: settings.companyName || 'GLX INDUSTRIES',
            address: settings.companyAddress || '',
            phone: settings.companyPhone || '',
            logo: settings.companyLogo || '',
            bossSignature: settings.bossSignature || '',
            bossTitle: settings.bossTitle || 'MANAGING DIRECTOR',
            companySeal: settings.companySeal || ''
        },
        employee: {
            id: employee._id,
            name: employee.fullName || `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.displayName,
            payrollNumber: employee.payrollNumber || employee.employeeCode || '000-00-0293',
            designation: employee.designationId?.title || '',
            department: employee.departmentId?.name || '',
            paymentType: employee.paymentType || (isMonthly ? 'monthly' : 'hourly'),
            monthlySalary,
            hourlyRate,
            minimumSalary: minSalary,
            epfNumber: employee.epfNumber || ''
        },
        period: {
            startDate: startStr,
            endDate: endStr
        },
        earnings: {
            basicSalary: Number(basicSalary.toFixed(2)),
            totalHours: roundHoursToMinute(totalHours),
            totalHoursText: formatHoursHM(totalHours),
            overtimePayment,
            commission,
            otherAllowances,
            grossEarnings
        },
        deductions: {
            epfEmployee,
            advances: Number(totalAdvance.toFixed(2)),
            salaryAdvance: totalSalaryAdvance,
            otherDeductions: Number(totalDeductions.toFixed(2)),
            totalDeductions: Number((epfEmployee + totalAdvance + totalSalaryAdvance + totalDeductions).toFixed(2))
        },
        employerContributions: {
            epfEmployer,
            etfEmployer,
            totalContributions: Number((epfEmployer + etfEmployer).toFixed(2))
        },
        netSalary
    });
});


export const defaultSalaryPolicies = [
    {
        id: 'pol-1',
        type: 'LATE_DEDUCTION',
        name: 'Late > 10 mins (Tier 1)',
        thresholdMinutes: 10,
        deductionAmount: 100,
        bonusAmount: 0,
        waiveIfHoursCovered: false,
        standardShiftHours: 9,
        appliesTo: 'ALL',
        isActive: true
    },
    {
        id: 'pol-2',
        type: 'LATE_DEDUCTION',
        name: 'Late > 20 mins (Tier 2)',
        thresholdMinutes: 20,
        deductionAmount: 200,
        bonusAmount: 0,
        waiveIfHoursCovered: false,
        standardShiftHours: 9,
        appliesTo: 'ALL',
        isActive: true
    },
    {
        id: 'pol-3',
        type: 'LATE_DEDUCTION',
        name: 'Late > 30 mins (Tier 3)',
        thresholdMinutes: 30,
        deductionAmount: 300,
        bonusAmount: 0,
        waiveIfHoursCovered: false,
        standardShiftHours: 9,
        appliesTo: 'ALL',
        isActive: true
    },
    {
        id: 'pol-4',
        type: 'ABSENT_DEDUCTION',
        name: 'Absent / Unticked Day',
        thresholdMinutes: 0,
        deductionAmount: 0,
        bonusAmount: 0,
        waiveIfHoursCovered: false,
        standardShiftHours: 9,
        appliesTo: 'ALL',
        isActive: false
    },
    {
        id: 'pol-5',
        type: 'EARLY_DEPARTURE',
        name: 'Early Leave > 15 mins (Cut Rs. 150)',
        thresholdMinutes: 15,
        deductionAmount: 150,
        bonusAmount: 0,
        waiveIfHoursCovered: false,
        standardShiftHours: 9,
        appliesTo: 'ALL',
        isActive: false
    }
];


// @desc    Get Manual Attendance Policies & Global EPF/ETF Rates
// @route   GET /api/hr/manual-attendance/policies
export const getManualAttendancePolicies = asyncHandler(async (req, res) => {
    let settings = await Settings.findOne();
    if (!settings) {
        settings = await Settings.create({});
    }

    const salaryPolicies = (settings.salaryPolicies && settings.salaryPolicies.length > 0)
        ? settings.salaryPolicies
        : defaultSalaryPolicies;

    res.json({
        success: true,
        epfEmployeeRate: settings.epfEmployeeRate !== undefined ? settings.epfEmployeeRate : 8,
        epfEmployerRate: settings.epfEmployerRate !== undefined ? settings.epfEmployerRate : 12,
        etfEmployerRate: settings.etfEmployerRate !== undefined ? settings.etfEmployerRate : 3,
        salaryPolicies
    });
});

// @desc    Save Manual Attendance Policies & Global EPF/ETF Rates
// @route   POST /api/hr/manual-attendance/policies
export const saveManualAttendancePolicies = asyncHandler(async (req, res) => {
    const { salaryPolicies, epfEmployeeRate, epfEmployerRate, etfEmployerRate } = req.body;

    let settings = await Settings.findOne();
    if (!settings) {
        settings = await Settings.create({});
    }

    if (salaryPolicies !== undefined) {
        if (!Array.isArray(salaryPolicies)) {
            res.status(400);
            throw new Error('Salary policies must be an array');
        }

        // Helper to check if two policy scopes overlap (ALL vs specific employees or shared employees)
        const doScopesOverlap = (scopeA, scopeB) => {
            const isAllA = !scopeA || scopeA === 'ALL' || (Array.isArray(scopeA) && (scopeA.length === 0 || scopeA.includes('ALL')));
            const isAllB = !scopeB || scopeB === 'ALL' || (Array.isArray(scopeB) && (scopeB.length === 0 || scopeB.includes('ALL')));
            if (isAllA || isAllB) return true;
            const listA = Array.isArray(scopeA) ? scopeA : [scopeA];
            const listB = Array.isArray(scopeB) ? scopeB : [scopeB];
            return listA.some(idA => listB.some(idB => String(idA) === String(idB)));
        };

        // Validate no duplicate thresholdMinutes for policies of same type with overlapping employees
        for (let i = 0; i < salaryPolicies.length; i++) {
            const polA = salaryPolicies[i];
            if (polA.type && polA.thresholdMinutes !== undefined && polA.thresholdMinutes !== null) {
                const minsA = Number(polA.thresholdMinutes);
                if (['LATE_DEDUCTION', 'EARLY_DEPARTURE', 'OVERTIME_BONUS', 'MIN_HOURS_FULL_PAY'].includes(polA.type)) {
                    for (let j = i + 1; j < salaryPolicies.length; j++) {
                        const polB = salaryPolicies[j];
                        if (polB.type === polA.type && Number(polB.thresholdMinutes) === minsA) {
                            if (doScopesOverlap(polA.appliesTo, polB.appliesTo)) {
                                res.status(400);
                                throw new Error(`Duplicate minutes (${minsA} mins) found for ${polA.type} policy with overlapping employees. Duplicate minutes are not allowed.`);
                            }
                        }
                    }
                }
            }
        }
        settings.salaryPolicies = salaryPolicies;
    }
    if (epfEmployeeRate !== undefined) settings.epfEmployeeRate = Number(epfEmployeeRate);
    if (epfEmployerRate !== undefined) settings.epfEmployerRate = Number(epfEmployerRate);
    if (etfEmployerRate !== undefined) settings.etfEmployerRate = Number(etfEmployerRate);

    await settings.save();

    res.json({
        success: true,
        message: 'Policies and EPF/ETF rates saved successfully',
        epfEmployeeRate: settings.epfEmployeeRate,
        epfEmployerRate: settings.epfEmployerRate,
        etfEmployerRate: settings.etfEmployerRate,
        salaryPolicies: settings.salaryPolicies
    });
});


/**
 * @desc    Pay Employee Salary / Mark Salary as Paid (Settle pay cycle)
 * @route   POST /api/hr/manual-attendance/pay-salary
 * @access  Private (hr.payroll.manage)
 */
export const payEmployeeSalary = asyncHandler(async (req, res) => {
    const {
        employeeId,
        periodStartDate: rawPeriodStart,
        periodEndDate: rawPeriodEnd,
        paymentDate,
        paymentMethod = 'cash',
        bankAccountId,
        reference,
        notes,
        includeEpfEtf = false,
        overrideNetSalary,
        customTotalAdvance
    } = req.body;

    if (!employeeId) {
        res.status(400);
        throw new Error('Employee ID is required');
    }
    // Pay period days are plain 'YYYY-MM-DD' Sri Lanka calendar days
    const periodStartDate = toDateStr(rawPeriodStart);
    const periodEndDate = toDateStr(rawPeriodEnd);
    if (!periodStartDate || !periodEndDate) {
        res.status(400);
        throw new Error('Period start date and end date are required');
    }
    if (periodStartDate > periodEndDate) {
        res.status(400);
        throw new Error('Period start date cannot be after the end date');
    }

    const [employee, settings] = await Promise.all([
        Employee.findById(employeeId),
        Settings.findOne()
    ]);
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    const isEmpActive = (employee.status === 'active') && (employee.isActive !== false);
    if (!isEmpActive) {
        res.status(400);
        throw new Error('Cannot process salary payment for an inactive employee. Inactive accounts are fully locked.');
    }

    // Payment day as a Sri Lanka calendar day; stored like every other day (UTC midnight)
    const payDateStr = toDateStr(paymentDate) || todayStr();
    const payDate = dayStartUtc(payDateStr);

    // Only settle up to the LAST day that actually has work / advance / deduction filled in.
    // Otherwise paying would also close all the empty future days of the period, and the
    // next days could never start again from 0.
    const lastFilled = await Attendance.findOne({
        employeeId: employee._id,
        dateString: { $gte: periodStartDate, $lte: periodEndDate },
        isSettled: { $ne: true },
        $or: [{ isTicked: true }, { dailyAdvance: { $gt: 0 } }, { dailyDeduction: { $ne: 0 } }]
    }).sort({ dateString: -1 }).select('dateString');
    if (!lastFilled) {
        res.status(400);
        throw new Error('There are no unpaid worked days in this period to pay.');
    }
    const settleEndDate = lastFilled.dateString < periodEndDate ? lastFilled.dateString : periodEndDate;

    // 1. Fetch attendances in period (unpaid days only)
    const attendances = await Attendance.find({
        employeeId: employee._id,
        dateString: { $gte: periodStartDate, $lte: settleEndDate },
        $or: ABSENT_DEDUCTION_OR_WORKED,
        isSettled: { $ne: true }
    });

    const hourlyRate = getEmployeeRegisteredRate(employee, settings?.defaultHourlyRate || 260);

    let workingDays = 0;
    let totalHours = 0;
    let totalEarnedSalary = 0;
    let totalAdvanceFromAtt = 0;
    let totalDeductions = 0;

    attendances.forEach(att => {
        if (!att.isTicked) {
            // Absent day: no hours or pay, only its deduction (e.g. absent policy -1000)
            if (att.dailyDeduction < 0) totalDeductions += Math.abs(att.dailyDeduction);
            return;
        }
        workingDays += 1;
        const hrs = att.payableHours || 0;
        totalHours += roundHoursToMinute(hrs);
        const effectiveRate = (att.isManualSheetSaved && att.hourlyRateApplied && Math.abs(att.hourlyRateApplied - hourlyRate) < 0.01)
            ? att.hourlyRateApplied
            : hourlyRate;
        const dSal = (att.isManualSheetSaved && att.daySalary !== undefined && att.daySalary > 0 && Math.abs(att.hourlyRateApplied - hourlyRate) < 0.01)
            ? att.daySalary
            : payForHours(hrs, effectiveRate);
        totalEarnedSalary += dSal;
        totalAdvanceFromAtt += Number(att.dailyAdvance) || 0;
        if (att.dailyDeduction < 0) {
            totalDeductions += Math.abs(att.dailyDeduction);
        }
    });

    // 2. Fetch advances in period
    const [sY, sM, sD] = periodStartDate.split('-').map(Number);
    const [eY, eM, eD] = periodEndDate.split('-').map(Number);
    const advQueryStart = new Date(Date.UTC(sY, sM - 1, sD, 0, 0, 0));
    advQueryStart.setUTCDate(advQueryStart.getUTCDate() - 2);
    const advQueryEnd = new Date(Date.UTC(eY, eM - 1, eD, 23, 59, 59, 999));
    advQueryEnd.setUTCDate(advQueryEnd.getUTCDate() + 2);

    const activeAdvances = await SalaryAdvance.find({
        employeeId: employee._id,
        status: { $ne: 'rejected' },
        isDeducted: { $ne: true },
        $or: [
            { date: { $gte: advQueryStart, $lte: advQueryEnd } },
            { createdAt: { $gte: advQueryStart, $lte: advQueryEnd } }
        ]
    });

    let advanceFromCollection = 0;
    const advanceIds = [];
    activeAdvances.forEach(adv => {
        const d = adv.date || adv.createdAt;
        const dateKey = formatDateStr(d);
        if (dateKey >= periodStartDate && dateKey <= settleEndDate) {
            advanceFromCollection += (adv.amount || 0);
            advanceIds.push(adv._id);
        }
    });

    const finalAdvance = customTotalAdvance !== null && customTotalAdvance !== undefined
        ? Number(customTotalAdvance)
        : Math.max(totalAdvanceFromAtt, advanceFromCollection);

    // 3. Earnings & Statutory
    const isMonthly = employee.paymentType === 'monthly';
    const monthlySalary = isMonthly ? Number(employee.monthlySalary || employee.basicSalary || 0) : 0;
    const minSalary = Number(employee.minimumSalary || employee.basicSalary || 0);

    let grossSalary = 0;
    let basicSalary = 0;
    let otCommission = 0;

    if (isMonthly && monthlySalary > 0) {
        grossSalary = monthlySalary;
        if (minSalary > 0) {
            basicSalary = Math.min(minSalary, monthlySalary);
            otCommission = Number((monthlySalary - basicSalary).toFixed(2));
        } else {
            basicSalary = monthlySalary;
            otCommission = 0;
        }
    } else {
        grossSalary = Number(totalEarnedSalary.toFixed(2));
        if (minSalary > 0) {
            if (grossSalary > minSalary) {
                basicSalary = minSalary;
                otCommission = Number((grossSalary - minSalary).toFixed(2));
            } else {
                basicSalary = grossSalary;
                otCommission = 0;
            }
        } else {
            basicSalary = grossSalary;
            otCommission = 0;
        }
    }

    const shouldIncludeEpf = Boolean(includeEpfEtf);
    const epfEmployeeRate = shouldIncludeEpf ? (employee.epfRate || settings?.epfEmployeeRate || 8) : 0;
    const epfEmployerRate = shouldIncludeEpf ? (settings?.epfEmployerRate || 12) : 0;
    const etfEmployerRate = shouldIncludeEpf ? (settings?.etfEmployerRate || 3) : 0;

    const epfEmployee = shouldIncludeEpf ? Number(((basicSalary * epfEmployeeRate) / 100).toFixed(2)) : 0;
    const epfEmployer = shouldIncludeEpf ? Number(((basicSalary * epfEmployerRate) / 100).toFixed(2)) : 0;
    const etfEmployer = shouldIncludeEpf ? Number(((basicSalary * etfEmployerRate) / 100).toFixed(2)) : 0;

    // Salary Advances (v91) of this salary range not yet taken off a salary. The asked-for period end is
    // used (not the last filled day), so an advance of a range paid before its end date is still included.
    const salaryAdvanceDocs = await EmployeeSalaryAdvance.find(salaryAdvanceOverlapFilter(employee._id, periodStartDate, periodEndDate, { isDeducted: { $ne: true } })).select('amount').lean();
    const totalSalaryAdvance = Number(salaryAdvanceDocs.reduce((s, a) => s + (Number(a.amount) || 0), 0).toFixed(2));
    const salaryAdvanceIds = salaryAdvanceDocs.map(a => a._id);

    const calculatedNet = Math.max(0, grossSalary - finalAdvance - totalSalaryAdvance - (isMonthly ? 0 : totalDeductions) - epfEmployee);
    const finalNet = (overrideNetSalary !== undefined && overrideNetSalary !== null)
        ? Number(overrideNetSalary)
        : calculatedNet;

    // 4. Create and save SalaryPayment
    const salaryPayment = new SalaryPayment({
        employeeId: employee._id,
        employeeCode: employee.employeeCode || 'EMP',
        employeeName: employee.fullName || `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.displayName || 'Employee',
        periodStartDate,
        periodEndDate: settleEndDate,
        paymentDate: payDate,
        paymentDateString: payDateStr,
        workingDays,
        totalHours: roundHoursToMinute(totalHours),
        totalHoursText: formatHoursHM(totalHours),
        hourlyRateApplied: hourlyRate,
        basicSalary,
        otCommission,
        grossSalary,
        totalAdvance: finalAdvance,
        totalSalaryAdvance,
        totalDeductions: isMonthly ? 0 : totalDeductions,
        epfEmployeeDeduction: epfEmployee,
        epfEmployerContribution: epfEmployer,
        etfEmployerContribution: etfEmployer,
        includeEpfEtf: shouldIncludeEpf,
        netSalary: finalNet,
        paymentMethod,
        bankAccountId: bankAccountId || undefined,
        reference: reference || '',
        notes: notes || '',
        attendanceIds: attendances.map(a => a._id),
        advanceIds,
        salaryAdvanceIds,
        status: 'paid',
        paidBy: req.user?._id
    });

    // Guard (Dilum, Dec 2026): the saved pay period must start on the day that was asked for
    // (the paysheet's "Date From"), never on the first worked day. Unworked days at the start stay in
    // the period with 0 pay. See frontend/src/utils/payPeriod.js.
    if (salaryPayment.periodStartDate !== periodStartDate) {
        res.status(500);
        throw new Error(`Pay period start changed from ${periodStartDate} to ${salaryPayment.periodStartDate}. Payment not saved.`);
    }
    await salaryPayment.save();

    // 5. Mark attendances up to periodEndDate as settled
    await Attendance.updateMany(
        {
            employeeId: employee._id,
            dateString: { $gte: periodStartDate, $lte: settleEndDate },
            isSettled: { $ne: true }
        },
        {
            $set: {
                isSettled: true,
                settledDate: payDate,
                settledDateString: payDateStr,
                settledPaymentId: salaryPayment._id
            }
        }
    );

    // 6. Mark advances as deducted
    if (advanceIds.length > 0) {
        await SalaryAdvance.updateMany(
            { _id: { $in: advanceIds } },
            {
                $set: {
                    isDeducted: true,
                    deductedSalaryPaymentId: salaryPayment._id,
                    status: 'approved'
                }
            }
        );
    }

    // 6b. Mark Salary Advances as taken off this salary
    if (salaryAdvanceIds.length > 0) {
        await EmployeeSalaryAdvance.updateMany(
            { _id: { $in: salaryAdvanceIds } },
            { $set: { isDeducted: true, deductedSalaryPaymentId: salaryPayment._id } }
        );
    }

    // 7. Update Employee settlement tracker
    employee.lastSalarySettlementDate = payDate;
    // Keep the latest paid-up-to date (paying an older unpaid month must not move it backwards)
    employee.lastSalarySettlementDateString = (employee.lastSalarySettlementDateString && employee.lastSalarySettlementDateString > settleEndDate)
        ? employee.lastSalarySettlementDateString
        : settleEndDate;
    employee.lastSalaryPaymentId = salaryPayment._id;
    await employee.save();

    res.status(201).json({
        success: true,
        message: `Salary payment of Rs. ${finalNet.toLocaleString()} for ${employee.firstName} ${employee.lastName || ''} marked as paid successfully!`,
        salaryPayment
    });
});

/**
 * @desc    Undo (cancel) the LATEST salary payment of an employee: its days become unpaid again
 * @route   DELETE /api/hr/manual-attendance/salary-payment/:id
 * @access  Private (hr.payroll.manage)
 */
export const undoSalaryPayment = asyncHandler(async (req, res) => {
    const payment = await SalaryPayment.findById(req.params.id);
    if (!payment || payment.deletedAt) {
        res.status(404);
        throw new Error('Salary payment record not found');
    }
    // The paysheet "Undo" button only undoes the latest payment.
    // The Salary Payments list (?anyPayment=true) may delete any payment: only that payment's own days/advances are released.
    const anyPayment = String(req.query.anyPayment || '') === 'true';
    if (!anyPayment) {
        const latest = await SalaryPayment.findOne({ employeeId: payment.employeeId, deletedAt: null })
            .sort({ paymentDate: -1, createdAt: -1 });
        if (!latest || String(latest._id) !== String(payment._id)) {
            res.status(400);
            throw new Error('Only the latest salary payment can be undone.');
        }
    }
    const previousData = payment.toObject();

    await Attendance.updateMany(
        { settledPaymentId: payment._id },
        { $set: { isSettled: false, settledDate: null, settledDateString: null, settledPaymentId: null } }
    );
    if (payment.advanceIds && payment.advanceIds.length > 0) {
        await SalaryAdvance.updateMany(
            { _id: { $in: payment.advanceIds } },
            { $set: { isDeducted: false, deductedSalaryPaymentId: null } }
        );
    }
    // Salary Advances taken off this payment count again for that range
    await EmployeeSalaryAdvance.updateMany(
        { deductedSalaryPaymentId: payment._id },
        { $set: { isDeducted: false, deductedSalaryPaymentId: null } }
    );
    payment.deletedAt = new Date();
    payment.status = 'cancelled';
    if (req.body?.reason || req.query.reason) {
        payment.notes = `${payment.notes ? payment.notes + ' | ' : ''}Deleted: ${req.body?.reason || req.query.reason}`;
    }
    await payment.save({ validateBeforeSave: false });

    // Move the employee's "last paid" marker back to the remaining payments (if any)
    await refreshEmployeeSettlementMarker(payment.employeeId);

    await createAuditLog({
        action: 'DELETE',
        module: 'SalaryPayment',
        documentId: payment._id,
        documentCode: payment.voucherNumber,
        description: `Deleted salary payment ${payment.voucherNumber} of ${payment.employeeName} (Rs. ${Number(payment.netSalary || 0).toLocaleString()}, ${payment.periodStartDate} to ${payment.periodEndDate})`,
        previousData,
        req
    });

    res.json({ success: true, message: 'Salary payment deleted. Those days are unpaid again.' });
});

// Recalculate the employee's "last paid" marker from the payments that are still active
const refreshEmployeeSettlementMarker = async (employeeId) => {
    const latestByPayDate = await SalaryPayment.findOne({ employeeId, deletedAt: null })
        .sort({ paymentDate: -1, createdAt: -1 });
    const latestByPeriod = await SalaryPayment.findOne({ employeeId, deletedAt: null })
        .sort({ periodEndDate: -1, createdAt: -1 });
    await Employee.updateOne({ _id: employeeId }, {
        $set: {
            lastSalarySettlementDate: latestByPayDate ? latestByPayDate.paymentDate : null,
            lastSalarySettlementDateString: latestByPeriod ? latestByPeriod.periodEndDate : null,
            lastSalaryPaymentId: latestByPayDate ? latestByPayDate._id : null
        }
    });
};

const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * @desc    List ALL salary payments with search & filters (Salary Payments list)
 * @route   GET /api/hr/manual-attendance/salary-payments
 * @query   search, employeeId, departmentId, staffType (monthly|hourly), paymentMethod, status (paid|deleted|all),
 *          from, to (YYYY-MM-DD, on paymentDateString), periodMonth (YYYY-MM, period overlaps month),
 *          minAmount, maxAmount (net), sortBy (date|amount|name), sortDir (asc|desc), page, limit
 * @access  Private (hr.employees.view)
 */
export const listSalaryPayments = asyncHandler(async (req, res) => {
    const {
        search = '', employeeId, departmentId, staffType, paymentMethod,
        status = 'paid', from, to, periodMonth, minAmount, maxAmount,
        sortBy = 'date', sortDir = 'desc'
    } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit, 10) || 100));

    const filter = {};
    if (status === 'paid') filter.deletedAt = null;
    else if (status === 'deleted') filter.deletedAt = { $ne: null };

    if (paymentMethod && paymentMethod !== 'all') filter.paymentMethod = paymentMethod;

    if (from || to) {
        filter.paymentDateString = {};
        if (from) filter.paymentDateString.$gte = from;
        if (to) filter.paymentDateString.$lte = to;
    }

    if (periodMonth && /^\d{4}-\d{2}$/.test(periodMonth)) {
        const [py, pm] = periodMonth.split('-').map(Number);
        const lastDay = new Date(py, pm, 0).getDate();
        const mStart = `${periodMonth}-01`;
        const mEnd = `${periodMonth}-${String(lastDay).padStart(2, '0')}`;
        // Pay period overlaps the chosen month
        filter.periodStartDate = { $lte: mEnd };
        filter.periodEndDate = { $gte: mStart };
    }

    if (minAmount !== undefined && minAmount !== '' || maxAmount !== undefined && maxAmount !== '') {
        filter.netSalary = {};
        if (minAmount !== undefined && minAmount !== '') filter.netSalary.$gte = Number(minAmount);
        if (maxAmount !== undefined && maxAmount !== '') filter.netSalary.$lte = Number(maxAmount);
    }

    // Employee-based filters (department / staff type / chosen employee)
    let employeeIdSet = null;
    const empFilter = {};
    if (departmentId && departmentId !== 'all') empFilter.departmentId = departmentId;
    if (staffType === 'monthly') empFilter.paymentType = 'monthly';
    else if (staffType === 'hourly') empFilter.paymentType = { $ne: 'monthly' };
    if (Object.keys(empFilter).length > 0) {
        const emps = await Employee.find(empFilter).select('_id').lean();
        employeeIdSet = emps.map(e => String(e._id));
    }
    if (employeeId && employeeId !== 'all') {
        employeeIdSet = employeeIdSet ? employeeIdSet.filter(id => id === String(employeeId)) : [String(employeeId)];
    }

    const term = String(search || '').trim();
    if (term) {
        const rx = new RegExp(escapeRegex(term), 'i');
        const matchedEmps = await Employee.find({
            $or: [{ firstName: rx }, { lastName: rx }, { fullName: rx }, { employeeCode: rx }, { payrollNumber: rx }, { phone: rx }, { nic: rx }]
        }).select('_id').lean();
        filter.$or = [
            { employeeName: rx },
            { employeeCode: rx },
            { voucherNumber: rx },
            { reference: rx },
            { notes: rx },
            { employeeId: { $in: matchedEmps.map(e => e._id) } }
        ];
    }
    if (employeeIdSet) {
        employeeIdSet = employeeIdSet.filter(id => mongoose.isValidObjectId(id));
        filter.employeeId = { $in: employeeIdSet };
    }

    const dir = sortDir === 'asc' ? 1 : -1;
    const sort = sortBy === 'amount' ? { netSalary: dir, paymentDate: -1 }
        : sortBy === 'name' ? { employeeName: dir, paymentDate: -1 }
            : sortBy === 'period' ? { periodEndDate: dir, createdAt: -1 }
                : { paymentDate: dir, createdAt: dir };

    const [total, payments, totalsAgg] = await Promise.all([
        SalaryPayment.countDocuments(filter),
        SalaryPayment.find(filter)
            .sort(sort)
            .skip((page - 1) * limit)
            .limit(limit)
            .populate({
                path: 'employeeId',
                select: 'firstName lastName fullName employeeCode payrollNumber phone paymentType departmentId designationId status',
                populate: [{ path: 'departmentId', select: 'name' }, { path: 'designationId', select: 'title' }]
            })
            .populate('bankAccountId', 'bankName accountNumber accountName')
            .populate('paidBy', 'name firstName lastName')
            .lean(),
        SalaryPayment.aggregate([
            { $match: filter.employeeId ? { ...filter, employeeId: { $in: employeeIdSet.map(id => new mongoose.Types.ObjectId(id)) } } : filter },
            {
                $group: {
                    _id: null,
                    count: { $sum: 1 },
                    gross: { $sum: '$grossSalary' },
                    basic: { $sum: '$basicSalary' },
                    otCommission: { $sum: '$otCommission' },
                    advance: { $sum: '$totalAdvance' },
                    salaryAdvance: { $sum: { $ifNull: ['$totalSalaryAdvance', 0] } },
                    deductions: { $sum: '$totalDeductions' },
                    epf: { $sum: '$epfEmployeeDeduction' },
                    net: { $sum: '$netSalary' }
                }
            }
        ])
    ]);

    res.json({
        success: true,
        data: payments,
        totals: totalsAgg[0] || { count: 0, gross: 0, basic: 0, otCommission: 0, advance: 0, salaryAdvance: 0, deductions: 0, epf: 0, net: 0 },
        pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) }
    });
});

/**
 * @desc    Edit a salary payment (pay date, method, bank, reference, notes, amounts)
 *          The pay period and settled days are NOT changed here: to change the period, delete and pay again.
 * @route   PUT /api/hr/manual-attendance/salary-payment/:id
 * @access  Private (hr.payroll.manage)
 */
export const updateSalaryPayment = asyncHandler(async (req, res) => {
    const payment = await SalaryPayment.findById(req.params.id);
    if (!payment || payment.deletedAt) {
        res.status(404);
        throw new Error('Salary payment record not found (or it was deleted)');
    }
    const previousData = payment.toObject();
    const body = req.body || {};
    const changes = {};
    const setField = (key, value) => {
        const oldVal = payment[key] instanceof Date ? payment[key].toISOString() : (payment[key] == null ? null : String(payment[key]));
        const newVal = value instanceof Date ? value.toISOString() : (value == null ? null : String(value));
        if (oldVal !== newVal) {
            changes[key] = { from: payment[key], to: value };
            payment[key] = value;
        }
    };

    // Payment date
    if (body.paymentDate) {
        const ds = String(body.paymentDate).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) {
            res.status(400);
            throw new Error('Payment date must be YYYY-MM-DD');
        }
        if (ds !== payment.paymentDateString) {
            const [y, m, d] = ds.split('-').map(Number);
            setField('paymentDate', new Date(Date.UTC(y, m - 1, d, 0, 0, 0)));
            setField('paymentDateString', ds);
        }
    }

    // Method & bank
    if (body.paymentMethod !== undefined) {
        if (!['cash', 'bank_transfer', 'cheque'].includes(body.paymentMethod)) {
            res.status(400);
            throw new Error('Payment method must be cash, bank_transfer or cheque');
        }
        setField('paymentMethod', body.paymentMethod);
    }
    if (payment.paymentMethod === 'cash') {
        if (payment.bankAccountId) setField('bankAccountId', undefined);
    } else if (body.bankAccountId !== undefined) {
        setField('bankAccountId', body.bankAccountId || undefined);
    }
    if (body.reference !== undefined) setField('reference', String(body.reference || ''));
    if (body.notes !== undefined) setField('notes', String(body.notes || ''));

    // Amounts
    const numKeys = ['basicSalary', 'otCommission', 'totalAdvance', 'totalDeductions', 'epfEmployeeDeduction'];
    let amountsChanged = false;
    numKeys.forEach(k => {
        if (body[k] !== undefined && body[k] !== null && body[k] !== '') {
            const v = round2(body[k]);
            if (v < 0) {
                res.status(400);
                throw new Error(`${k} cannot be negative`);
            }
            if (v !== round2(payment[k])) {
                setField(k, v);
                amountsChanged = true;
            }
        }
    });
    if (amountsChanged) {
        // Employer EPF/ETF follow the basic salary at the same rate as before
        const oldBasic = Number(previousData.basicSalary) || 0;
        if (changes.basicSalary && oldBasic > 0) {
            const ratio = (Number(payment.basicSalary) || 0) / oldBasic;
            setField('epfEmployerContribution', round2((previousData.epfEmployerContribution || 0) * ratio));
            setField('etfEmployerContribution', round2((previousData.etfEmployerContribution || 0) * ratio));
        }
        setField('grossSalary', round2((payment.basicSalary || 0) + (payment.otCommission || 0)));
        if (payment.includeEpfEtf === false && (payment.epfEmployeeDeduction || 0) > 0) {
            setField('includeEpfEtf', true);
        }
    }
    const calculatedNet = round2(Math.max(0, (payment.grossSalary || 0) - (payment.totalAdvance || 0) - (payment.totalSalaryAdvance || 0) - (payment.totalDeductions || 0) - (payment.epfEmployeeDeduction || 0)));
    if (body.netSalary !== undefined && body.netSalary !== null && body.netSalary !== '') {
        const v = round2(body.netSalary);
        if (v < 0) {
            res.status(400);
            throw new Error('Net salary cannot be negative');
        }
        setField('netSalary', v);
    } else if (amountsChanged) {
        setField('netSalary', calculatedNet);
    }

    if (Object.keys(changes).length === 0) {
        return res.json({ success: true, message: 'Nothing changed.', data: payment });
    }

    await payment.save();

    // Keep the employee's "last paid on" date right if the pay date moved
    if (changes.paymentDate) await refreshEmployeeSettlementMarker(payment.employeeId);

    await createAuditLog({
        action: 'UPDATE',
        module: 'SalaryPayment',
        documentId: payment._id,
        documentCode: payment.voucherNumber,
        description: `Edited salary payment ${payment.voucherNumber} of ${payment.employeeName}: ${Object.keys(changes).join(', ')}`,
        changes,
        previousData,
        req
    });

    res.json({ success: true, message: `Salary payment ${payment.voucherNumber} updated.`, data: payment });
});

/**
 * @desc    Get Salary Payment History for an employee
 * @route   GET /api/hr/manual-attendance/salary-payments/:employeeId
 * @access  Private (hr.employees.view)
 */
export const getEmployeeSalaryPayments = asyncHandler(async (req, res) => {
    const { employeeId } = req.params;
    const payments = await SalaryPayment.find({ employeeId, deletedAt: null })
        .sort({ paymentDate: -1, createdAt: -1 })
        .populate('bankAccountId', 'bankName accountNumber')
        .populate('paidBy', 'name firstName lastName');

    res.json({
        success: true,
        data: payments
    });
});

/**
 * @desc    Get Single Salary Payment Voucher details
 * @route   GET /api/hr/manual-attendance/salary-payment/:id
 * @access  Private (hr.employees.view)
 */
export const getSalaryPaymentVoucher = asyncHandler(async (req, res) => {
    const payment = await SalaryPayment.findById(req.params.id)
        .populate('employeeId')
        .populate('bankAccountId')
        .populate('paidBy', 'name firstName lastName');

    if (!payment) {
        res.status(404);
        throw new Error('Salary payment record not found');
    }

    const settings = await Settings.findOne() || {};

    res.json({
        success: true,
        data: payment,
        company: {
            name: settings.companyName || 'GLX INDUSTRIES',
            address: settings.companyAddress || '',
            phone: settings.companyPhone || '',
            logo: settings.companyLogo || '',
            bossSignature: settings.bossSignature || '',
            bossTitle: settings.bossTitle || 'MANAGING DIRECTOR',
            companySeal: settings.companySeal || ''
        }
    });
});


/**
 * @desc    An employee's saved salary date range and the range the paysheet should open on
 *          (next month's range once the current one is paid).
 * @route   GET /api/hr/manual-attendance/salary-cycle?employeeId=
 */
export const getEmployeeSalaryCycle = asyncHandler(async (req, res) => {
    const { employeeId } = req.query;
    if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
        res.status(400);
        throw new Error('Employee ID is required');
    }
    const employee = await Employee.findById(employeeId).select('salaryCycleStartDay salaryCycleEndDay firstName lastName fullName dateOfJoining');
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }
    res.json({ success: true, data: await getEmployeeSalaryCycleInfo(employee, undefined, { reachBack: true }) });
});

/**
 * @desc    Save (or remove) an employee's salary date range: the day of the month the salary starts.
 * @route   PUT /api/hr/manual-attendance/salary-cycle   body { employeeId, startDay, endDay }  (startDay null = remove, endDay null = day before next start)
 */
export const saveEmployeeSalaryCycle = asyncHandler(async (req, res) => {
    const { employeeId } = req.body || {};
    if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
        res.status(400);
        throw new Error('Employee ID is required');
    }
    const raw = req.body?.startDay;
    const startDay = normalizeCycleStartDay(raw);
    if (raw !== null && raw !== undefined && raw !== '' && !startDay) {
        res.status(400);
        throw new Error('Salary start day must be a day of the month from 1 to 31');
    }
    const rawEnd = req.body?.endDay;
    let endDay = normalizeCycleEndDay(rawEnd);
    if (rawEnd !== null && rawEnd !== undefined && rawEnd !== '' && !endDay) {
        res.status(400);
        throw new Error('Salary end day must be a day of the month from 1 to 31');
    }
    if (!startDay || isDefaultEndDay(startDay, endDay)) endDay = null; // "day before next start" is the default
    const employee = await Employee.findById(employeeId).select('salaryCycleStartDay salaryCycleEndDay employeeCode firstName lastName fullName dateOfJoining');
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }
    const beforeText = employee.salaryCycleStartDay ? describeCycle(employee.salaryCycleStartDay, employee.salaryCycleEndDay) : 'none';
    // updateOne so no other employee field is re-validated or changed
    await Employee.updateOne({ _id: employee._id }, { $set: { salaryCycleStartDay: startDay, salaryCycleEndDay: endDay } });
    employee.salaryCycleStartDay = startDay;
    employee.salaryCycleEndDay = endDay;
    try {
        await createAuditLog({
            action: 'UPDATE',
            module: 'Employee',
            documentId: employee._id,
            documentCode: employee.employeeCode,
            description: `Salary date range for ${employee.fullName || `${employee.firstName || ''} ${employee.lastName || ''}`.trim()}: ${beforeText} -> ${startDay ? describeCycle(startDay, endDay) : 'none'}`,
            req,
        });
    } catch { /* audit log must never block the save */ }
    res.json({ success: true, data: await getEmployeeSalaryCycleInfo(employee, undefined, { reachBack: true }) });
});

/**
 * @desc    Save an employee's own shift working time (IN/OUT) used every time their Manual paysheet opens (v87).
 * @route   PUT /api/hr/manual-attendance/working-time   body { employeeId, onTime, offTime } or { employeeId, reset: true }
 *          reset (or 08:00 - 18:00) = back to the default working time.
 */
export const saveEmployeeWorkingTime = asyncHandler(async (req, res) => {
    const { employeeId, onTime, offTime, reset } = req.body || {};
    if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
        res.status(400);
        throw new Error('Employee ID is required');
    }
    if (!reset && (!isValidHHMM(onTime) || !isValidHHMM(offTime))) {
        res.status(400);
        throw new Error('IN and OUT time must be like 08:00 and 18:00');
    }
    if (!reset && onTime === offTime) {
        res.status(400);
        throw new Error('IN and OUT time cannot be the same');
    }
    const employee = await Employee.findById(employeeId).select('defaultOnTime defaultOffTime workingTimeCustom employeeCode firstName lastName fullName');
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }
    const before = getEmployeeWorkingTime(employee);
    const isDefault = reset || (onTime === DEFAULT_WORK_ON_TIME && offTime === DEFAULT_WORK_OFF_TIME);
    const set = isDefault
        ? { defaultOnTime: DEFAULT_WORK_ON_TIME, defaultOffTime: DEFAULT_WORK_OFF_TIME, workingTimeCustom: false }
        : { defaultOnTime: onTime, defaultOffTime: offTime, workingTimeCustom: true };
    // updateOne so no other employee field is re-validated or changed
    await Employee.updateOne({ _id: employee._id }, { $set: set });
    const after = getEmployeeWorkingTime(set);
    if (before.onTime !== after.onTime || before.offTime !== after.offTime || before.isCustom !== after.isCustom) {
        try {
            await createAuditLog({
                action: 'UPDATE',
                module: 'Employee',
                documentId: employee._id,
                documentCode: employee.employeeCode,
                description: `Working time for ${employee.fullName || `${employee.firstName || ''} ${employee.lastName || ''}`.trim()}: ${before.onTime}-${before.offTime} -> ${after.onTime}-${after.offTime}${after.isCustom ? '' : ' (default)'}`,
                req,
            });
        } catch { /* audit log must never block the save */ }
    }
    res.json({ success: true, data: after });
});
