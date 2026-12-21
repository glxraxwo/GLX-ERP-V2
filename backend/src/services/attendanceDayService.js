// One attendance record per employee per Sri Lanka calendar day (Dilum, v115).
// Attendance is written from two sides: the Attendance page / fingerprint import / leave (by `date`) and the
// paysheets (by `dateString`). A record without dateString made Save Sheet try to add the same day twice and fail.
import Attendance from '../models/Attendance.js';
import { dayStartUtc } from '../utils/localDate.js';

const SL_OFFSET = '+05:30';
const SL_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Filter for the record of one day, also one saved by a server running in Sri Lanka time (18:30Z the day before). */
export const attendanceDayFilter = (employeeId, day) => {
    const start = dayStartUtc(day);
    return {
        employeeId,
        $or: [
            { dateString: day },
            { dateString: { $in: [null, ''] }, date: { $gte: new Date(start.getTime() - SL_OFFSET_MS), $lte: start } }
        ]
    };
};

/** 'HH:mm' on a 'YYYY-MM-DD' day as a real moment in Sri Lanka time, whatever time zone the server runs in. */
export const slTimeOnDay = (day, hhmm) => {
    const [h, m] = String(hhmm || '').split(':').map(Number);
    const d = new Date(`${day}T${String(h || 0).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}:00${SL_OFFSET}`);
    return isNaN(d.getTime()) ? null : d;
};

/** Clock time sent by the screens: 'YYYY-MM-DDTHH:mm' without a zone is Sri Lanka time. null when empty / invalid. */
export const parseClockTime = (value) => {
    if (!value) return null;
    const noZone = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value);
    const d = new Date(noZone ? `${value}${SL_OFFSET}` : value);
    return isNaN(d.getTime()) ? null : d;
};

/**
 * Before a paysheet / daily grid save: give records of these days that have no dateString their day,
 * so the save updates them instead of adding a second record for the same day.
 */
export const linkUndatedAttendance = async (employeeIds, days) => {
    if (!employeeIds?.length || !days?.length) return;
    await Attendance.bulkWrite(days.map(day => ({
        updateMany: {
            filter: { employeeId: { $in: employeeIds }, dateString: { $in: [null, ''] }, date: dayStartUtc(day) },
            update: { $set: { dateString: day } }
        }
    })), { ordered: false });
};
