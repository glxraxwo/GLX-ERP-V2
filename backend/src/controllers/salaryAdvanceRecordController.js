// Salary Advance records (v91, Dilum): money paid to an employee before the salary of a salary range
// is settled. Saved from the Manual paysheet (button beside the Month box), listed on the
// Salary Advance page (Employee Master card), and taken off that range's salary on the paysheet,
// payslip and Pay Salary (see manualAttendanceController.js).
import mongoose from 'mongoose';
import asyncHandler from 'express-async-handler';
import Employee from '../models/Employee.js';
import Settings from '../models/Settings.js';
import SalaryPayment from '../models/SalaryPayment.js';
import EmployeeSalaryAdvance from '../models/EmployeeSalaryAdvance.js';
import { createAuditLog } from '../utils/auditLogger.js';
import { toDateStr, todayStr, isDateStr } from '../utils/localDate.js';

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const METHODS = ['cash', 'bank_transfer', 'cheque'];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const empName = (e) => e?.fullName || `${e?.firstName || ''} ${e?.lastName || ''}`.trim() || e?.displayName || 'Employee';

const daysBetween = (a, b) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000);

/** Check and clean the fields sent from the form. Throws with status 400 on a bad value. */
const readBody = (body, res, { partial = false } = {}) => {
    const out = {};
    const fail = (msg) => { res.status(400); throw new Error(msg); };

    if (!partial || body.amount !== undefined) {
        const amount = r2(body.amount);
        if (!(amount > 0)) fail('Enter the salary advance amount');
        out.amount = amount;
    }
    if (!partial || body.dateString !== undefined || body.date !== undefined) {
        const d = toDateStr(body.dateString || body.date) || (partial ? '' : todayStr());
        if (!isDateStr(d)) fail('Enter a valid advance date');
        out.dateString = d;
    }
    if (!partial || body.salaryPeriodStart !== undefined || body.salaryPeriodEnd !== undefined) {
        const s = toDateStr(body.salaryPeriodStart);
        const e = toDateStr(body.salaryPeriodEnd);
        if (!isDateStr(s) || !isDateStr(e)) fail('Choose the salary date range (month) for this advance');
        if (s > e) fail('Salary range start cannot be after its end');
        if (daysBetween(s, e) > 62) fail('Salary range can be at most about two months long');
        out.salaryPeriodStart = s;
        out.salaryPeriodEnd = e;
        out.salaryMonth = s.slice(0, 7);
    }
    if (body.paymentMethod !== undefined) {
        if (!METHODS.includes(body.paymentMethod)) fail('Unknown payment method');
        out.paymentMethod = body.paymentMethod;
    }
    if (body.bankAccountId !== undefined) {
        out.bankAccountId = body.bankAccountId && mongoose.isValidObjectId(body.bankAccountId) ? body.bankAccountId : undefined;
    }
    if (body.reference !== undefined) out.reference = String(body.reference || '').trim().slice(0, 200);
    if (body.notes !== undefined) out.notes = String(body.notes || '').trim().slice(0, 500);
    return out;
};

/**
 * The salary of this range is already paid when a salary payment starts on/before the range start and
 * reaches into the range (a payment only runs to the last filled day, so it can end before the range end).
 * A new advance there could never be taken off a salary, so it must go on the next month.
 */
const findPaymentCoveringRange = (employeeId, start, end) => SalaryPayment.findOne({
    employeeId,
    deletedAt: null,
    status: { $ne: 'cancelled' },
    periodStartDate: { $lte: start },
    periodEndDate: { $gte: start, $lte: '9999-12-31' }
}).sort({ periodEndDate: -1 }).select('voucherNumber periodStartDate periodEndDate').lean();

const populateRecord = (q) => q
    .populate('employeeId', 'firstName lastName fullName employeeCode payrollNumber phone departmentId designationId salaryCycleStartDay salaryCycleEndDay')
    .populate({ path: 'employeeId', populate: [{ path: 'departmentId', select: 'name' }, { path: 'designationId', select: 'title name' }] })
    .populate('createdBy', 'firstName lastName fullName name signature')
    .populate('bankAccountId', 'bankName accountNumber accountName')
    .populate('deductedSalaryPaymentId', 'voucherNumber paymentDateString periodStartDate periodEndDate');

/**
 * @route GET /api/hr/salary-advance-records
 * query: search, employeeId, month (salary month YYYY-MM), from, to (advance date), status (all|pending|deducted|cancelled), paymentMethod, page, limit, sortBy, sortDir
 */
export const listSalaryAdvanceRecords = asyncHandler(async (req, res) => {
    const { search = '', employeeId, month, from, to, status = 'live', paymentMethod, sortBy = 'date', sortDir = 'desc' } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit, 10) || 50));

    const filter = {};
    if (status === 'cancelled') filter.status = 'cancelled';
    else {
        filter.status = { $ne: 'cancelled' };
        filter.deletedAt = null;
        if (status === 'pending') filter.isDeducted = { $ne: true };
        if (status === 'deducted') filter.isDeducted = true;
    }
    if (employeeId && employeeId !== 'all' && mongoose.isValidObjectId(employeeId)) filter.employeeId = employeeId;
    if (month && /^\d{4}-\d{2}$/.test(month)) filter.salaryMonth = month;
    if (from || to) {
        filter.dateString = {};
        if (isDateStr(from)) filter.dateString.$gte = from;
        if (isDateStr(to)) filter.dateString.$lte = to;
    }
    if (paymentMethod && METHODS.includes(paymentMethod)) filter.paymentMethod = paymentMethod;

    const term = String(search || '').trim();
    if (term) {
        const rx = new RegExp(escapeRegex(term), 'i');
        const emps = await Employee.find({
            $or: [{ firstName: rx }, { lastName: rx }, { fullName: rx }, { employeeCode: rx }, { payrollNumber: rx }, { phone: rx }, { nic: rx }]
        }).select('_id').lean();
        filter.$or = [
            { employeeName: rx }, { employeeCode: rx }, { receiptNumber: rx }, { reference: rx }, { notes: rx },
            { employeeId: { $in: emps.map(e => e._id) } }
        ];
    }

    const dir = sortDir === 'asc' ? 1 : -1;
    const sort = sortBy === 'amount' ? { amount: dir, dateString: -1 }
        : sortBy === 'name' ? { employeeName: dir, dateString: -1 }
            : sortBy === 'month' ? { salaryPeriodStart: dir, dateString: -1 }
                : { dateString: dir, createdAt: dir };

    const [total, records, totalsAgg] = await Promise.all([
        EmployeeSalaryAdvance.countDocuments(filter),
        populateRecord(EmployeeSalaryAdvance.find(filter).sort(sort).skip((page - 1) * limit).limit(limit)).lean(),
        EmployeeSalaryAdvance.aggregate([
            { $match: filter.employeeId ? { ...filter, employeeId: new mongoose.Types.ObjectId(String(filter.employeeId)) } : filter },
            {
                $group: {
                    _id: null,
                    count: { $sum: 1 },
                    amount: { $sum: '$amount' },
                    deducted: { $sum: { $cond: ['$isDeducted', '$amount', 0] } },
                    pending: { $sum: { $cond: ['$isDeducted', 0, '$amount'] } },
                    employees: { $addToSet: '$employeeId' }
                }
            }
        ])
    ]);
    const t = totalsAgg[0] || {};
    res.json({
        success: true,
        data: records,
        totals: { count: t.count || 0, amount: r2(t.amount), deducted: r2(t.deducted), pending: r2(t.pending), employees: (t.employees || []).length },
        pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) }
    });
});

/** @route GET /api/hr/salary-advance-records/summary  (Employee Master card): this month + still to be deducted */
export const getSalaryAdvanceSummary = asyncHandler(async (req, res) => {
    const month = todayStr().slice(0, 7);
    const live = { status: { $ne: 'cancelled' }, deletedAt: null };
    const [thisMonth, pending] = await Promise.all([
        EmployeeSalaryAdvance.aggregate([{ $match: { ...live, dateString: { $gte: `${month}-01`, $lte: `${month}-31` } } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
        EmployeeSalaryAdvance.aggregate([{ $match: { ...live, isDeducted: { $ne: true } } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' } } }])
    ]);
    res.json({
        success: true,
        data: {
            month,
            thisMonthCount: thisMonth[0]?.count || 0,
            thisMonthAmount: r2(thisMonth[0]?.amount),
            pendingCount: pending[0]?.count || 0,
            pendingAmount: r2(pending[0]?.amount)
        }
    });
});

/** @route GET /api/hr/salary-advance-records/employee?employeeId&from&to  (paysheet: advances of the range shown) */
export const getEmployeeRangeSalaryAdvances = asyncHandler(async (req, res) => {
    const { employeeId, from, to } = req.query;
    if (!mongoose.isValidObjectId(employeeId) || !isDateStr(from) || !isDateStr(to)) {
        res.status(400);
        throw new Error('employeeId, from and to are required');
    }
    const records = await EmployeeSalaryAdvance.find({
        employeeId, status: { $ne: 'cancelled' }, deletedAt: null,
        salaryPeriodStart: { $lte: to }, salaryPeriodEnd: { $gte: from }
    }).sort({ dateString: 1, createdAt: 1 }).lean();
    res.json({ success: true, data: records });
});

/** @route GET /api/hr/salary-advance-records/:id  (receipt view) */
export const getSalaryAdvanceRecord = asyncHandler(async (req, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) { res.status(404); throw new Error('Salary advance not found'); }
    const record = await populateRecord(EmployeeSalaryAdvance.findById(req.params.id)).lean();
    if (!record) { res.status(404); throw new Error('Salary advance not found'); }
    const settings = await Settings.findOne().lean() || {};
    res.json({
        success: true,
        data: record,
        company: {
            companyName: settings.companyName || 'GLX INDUSTRIES',
            companyAddress: settings.companyAddress || '',
            companyPhone: settings.companyPhone || '',
            companyWebsite: settings.companyWebsite || '',
            bossSignature: settings.bossSignature || '',
            bossName: settings.bossName || '',
            bossTitle: settings.bossTitle || '',
            companySeal: settings.companySeal || ''
        }
    });
});

/** @route POST /api/hr/salary-advance-records */
export const createSalaryAdvanceRecord = asyncHandler(async (req, res) => {
    const { employeeId } = req.body || {};
    if (!mongoose.isValidObjectId(employeeId)) { res.status(400); throw new Error('Select an employee'); }
    const employee = await Employee.findById(employeeId);
    if (!employee) { res.status(404); throw new Error('Employee not found'); }
    if (employee.status && employee.status !== 'active' || employee.isActive === false) {
        res.status(400);
        throw new Error('Cannot record a salary advance for an inactive employee');
    }
    const data = readBody(req.body || {}, res);
    const paid = await findPaymentCoveringRange(employee._id, data.salaryPeriodStart, data.salaryPeriodEnd);
    if (paid) {
        res.status(400);
        throw new Error(`The salary for ${data.salaryPeriodStart} to ${data.salaryPeriodEnd} is already paid (${paid.voucherNumber}). Choose the next month.`);
    }
    const record = await EmployeeSalaryAdvance.create({
        ...data,
        paymentMethod: data.paymentMethod || 'cash',
        employeeId: employee._id,
        employeeCode: employee.employeeCode || employee.payrollNumber || '',
        employeeName: empName(employee),
        createdBy: req.user?._id
    });
    await createAuditLog({
        action: 'CREATE',
        module: 'SalaryAdvance',
        documentId: record._id,
        documentCode: record.receiptNumber,
        description: `Salary advance ${record.receiptNumber} Rs. ${record.amount.toLocaleString()} to ${record.employeeName} for ${record.salaryPeriodStart} to ${record.salaryPeriodEnd}`,
        req
    });
    const full = await populateRecord(EmployeeSalaryAdvance.findById(record._id)).lean();
    res.status(201).json({ success: true, message: `Salary advance ${record.receiptNumber} saved`, data: full });
});

/** @route PUT /api/hr/salary-advance-records/:id  (amount / range locked once the salary is paid) */
export const updateSalaryAdvanceRecord = asyncHandler(async (req, res) => {
    const record = mongoose.isValidObjectId(req.params.id) ? await EmployeeSalaryAdvance.findById(req.params.id) : null;
    if (!record || record.deletedAt || record.status === 'cancelled') { res.status(404); throw new Error('Salary advance not found'); }
    const data = readBody(req.body || {}, res, { partial: true });
    if (record.isDeducted) {
        const locked = ['amount', 'dateString', 'salaryPeriodStart', 'salaryPeriodEnd'].filter(k => data[k] !== undefined && String(data[k]) !== String(record[k]));
        if (locked.length) {
            res.status(400);
            throw new Error('This advance is already taken off a paid salary. Delete that salary payment first to change the amount, date or range.');
        }
    }
    if (data.salaryPeriodStart && (data.salaryPeriodStart !== record.salaryPeriodStart || data.salaryPeriodEnd !== record.salaryPeriodEnd)) {
        const paid = await findPaymentCoveringRange(record.employeeId, data.salaryPeriodStart, data.salaryPeriodEnd);
        if (paid) { res.status(400); throw new Error(`The salary for that range is already paid (${paid.voucherNumber}).`); }
    }
    const previousData = record.toObject();
    Object.assign(record, data);
    await record.save();
    await createAuditLog({
        action: 'UPDATE',
        module: 'SalaryAdvance',
        documentId: record._id,
        documentCode: record.receiptNumber,
        description: `Edited salary advance ${record.receiptNumber} of ${record.employeeName}`,
        changes: data,
        previousData,
        req
    });
    const full = await populateRecord(EmployeeSalaryAdvance.findById(record._id)).lean();
    res.json({ success: true, message: 'Salary advance updated', data: full });
});

/** @route DELETE /api/hr/salary-advance-records/:id?reason=  (soft delete; not when already taken off a paid salary) */
export const deleteSalaryAdvanceRecord = asyncHandler(async (req, res) => {
    const record = mongoose.isValidObjectId(req.params.id) ? await EmployeeSalaryAdvance.findById(req.params.id) : null;
    if (!record || record.deletedAt || record.status === 'cancelled') { res.status(404); throw new Error('Salary advance not found'); }
    if (record.isDeducted) {
        res.status(400);
        throw new Error('This advance is already taken off a paid salary. Delete that salary payment first.');
    }
    const previousData = record.toObject();
    record.status = 'cancelled';
    record.deletedAt = new Date();
    record.deletedBy = req.user?._id;
    record.deleteReason = String(req.query.reason || req.body?.reason || '').slice(0, 300);
    await record.save();
    await createAuditLog({
        action: 'DELETE',
        module: 'SalaryAdvance',
        documentId: record._id,
        documentCode: record.receiptNumber,
        description: `Deleted salary advance ${record.receiptNumber} Rs. ${record.amount.toLocaleString()} of ${record.employeeName}`,
        previousData,
        req
    });
    res.json({ success: true, message: `Salary advance ${record.receiptNumber} deleted` });
});
