// Which days are locked by the Manual paysheet (Dilum, v112). Used by the Daily Attendance Grid.
// Leave Day Advance does not use it: Dilum wants it to accept an unticked day of a saved sheet.
//  - 'paid'  = the day is settled or inside a paid salary period: never changes.
//  - 'saved' = the day was saved with Save Sheet, unticked days included: changes only with "Edit Sheet".
import Attendance from '../models/Attendance.js';
import SalaryPayment from '../models/SalaryPayment.js';

/** Map of employeeId (string) -> 'paid' | 'saved' for one day ('YYYY-MM-DD'). Open employees are left out. */
export const getPaysheetLocks = async (employeeIds, day) => {
    const locks = new Map();
    if (!employeeIds?.length || !day) return locks;
    const [records, payments] = await Promise.all([
        Attendance.find({
            employeeId: { $in: employeeIds },
            dateString: day,
            $or: [{ isSettled: true }, { isManualSheetSaved: true }]
        }).select('employeeId isSettled').lean(),
        SalaryPayment.find({
            employeeId: { $in: employeeIds },
            status: { $ne: 'cancelled' },
            periodStartDate: { $lte: day },
            periodEndDate: { $gte: day }
        }).select('employeeId').lean()
    ]);
    records.forEach(r => locks.set(String(r.employeeId), r.isSettled ? 'paid' : 'saved'));
    payments.forEach(p => locks.set(String(p.employeeId), 'paid'));
    return locks;
};
