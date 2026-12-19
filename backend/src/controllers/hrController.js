import asyncHandler from 'express-async-handler';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Department from '../models/Department.js';
import Designation from '../models/Designation.js';
import Employee from '../models/Employee.js';
import Shift from '../models/Shift.js';
import Attendance from '../models/Attendance.js';
import LeaveRequest from '../models/LeaveRequest.js';
import Holiday from '../models/Holiday.js';
import SalaryStructure from '../models/SalaryStructure.js';
import LeaveStructure from '../models/LeaveStructure.js';
import AttendancePolicy from '../models/AttendancePolicy.js';
import SalaryAdvance from '../models/SalaryAdvance.js';
import { sendPaymentSheetSms } from '../services/smsService.js';
import { getEmployeeSalaryCycleInfo } from '../services/salaryCycleService.js';
import { normalizeCycleStartDay, normalizeCycleEndDay, cycleStartingInMonth, describeCycle } from '../utils/salaryCycle.js';
import { todayStr as slTodayStr, toDateStr as slDateStr, dateRange as slDateRange } from '../utils/localDate.js';
import { formatHoursHM, formatMinutesHM, hoursToMinutes, minutesToHours, payForHours, payForMinutes } from '../utils/timeFormat.js';

// ============================================================
// DEPARTMENTS
// ============================================================

export const createDepartment = asyncHandler(async (req, res) => {
    const dept = await Department.create(req.body);
    res.status(201).json({ success: true, data: dept });
});

export const getDepartments = asyncHandler(async (req, res) => {
    const { isActive } = req.query;
    const filter = {};
    if (isActive !== undefined && isActive !== '' && isActive !== null) {
        filter.isActive = isActive === 'true' || isActive === true;
    }

    const depts = await Department.find(filter)
        .populate('managerId', 'firstName lastName employeeCode')
        .populate('parentDepartmentId', 'name code')
        .sort({ name: 1 });

    res.json({ success: true, count: depts.length, data: depts });
});

export const updateDepartment = asyncHandler(async (req, res) => {
    const dept = await Department.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!dept) { res.status(404); throw new Error('Department not found'); }
    res.json({ success: true, data: dept });
});

export const deleteDepartment = asyncHandler(async (req, res) => {
    const dept = await Department.findById(req.params.id);
    if (!dept) { res.status(404); throw new Error('Department not found'); }
    dept.deletedAt = new Date();
    dept.isActive = false;
    await dept.save();
    res.json({ success: true });
});

// ============================================================
// DESIGNATIONS
// ============================================================

export const createDesignation = asyncHandler(async (req, res) => {
    const des = await Designation.create(req.body);
    res.status(201).json({ success: true, data: des });
});

export const getDesignations = asyncHandler(async (req, res) => {
    const { departmentId, isActive } = req.query;
    const filter = {};
    if (departmentId) filter.departmentId = departmentId;
    if (isActive !== undefined && isActive !== '' && isActive !== null) {
        filter.isActive = isActive === 'true' || isActive === true;
    }

    const list = await Designation.find(filter)
        .populate('departmentId', 'name code')
        .sort({ level: 1, name: 1 });

    res.json({ success: true, count: list.length, data: list });
});

export const updateDesignation = asyncHandler(async (req, res) => {
    const d = await Designation.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!d) { res.status(404); throw new Error('Designation not found'); }
    res.json({ success: true, data: d });
});

export const deleteDesignation = asyncHandler(async (req, res) => {
    const d = await Designation.findById(req.params.id);
    if (!d) { res.status(404); throw new Error('Designation not found'); }
    d.deletedAt = new Date(); d.isActive = false; await d.save();
    res.json({ success: true });
});

// ============================================================
// EMPLOYEES
// ============================================================

// No employee field is mandatory. Blank values from the form ('' / null) would make
// Mongoose fail on ObjectId refs and enum fields, so drop them before saving.
const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EMPLOYEE_REF_FIELDS = ['userId', 'departmentId', 'designationId', 'reportsToId', 'workShift', 'salaryStructureId', 'leaveStructureId'];
const EMPLOYEE_ENUM_FIELDS = ['paymentType', 'employeeCategory'];
const EMPLOYEE_DOC_FIELDS = ['gsCertificate', 'educationCertificates', 'policeReport'];
const sanitizeEmployeeBody = (body = {}, { forUpdate = false } = {}) => {
    const isBlank = (v) => v === '' || v === null || (typeof v === 'string' && v.trim() === '');
    for (const f of EMPLOYEE_REF_FIELDS) {
        if (f in body && isBlank(body[f])) {
            if (forUpdate) body[f] = null; else delete body[f];
        }
    }
    for (const f of EMPLOYEE_ENUM_FIELDS) {
        if (f in body && isBlank(body[f])) delete body[f];
    }
    for (const f of EMPLOYEE_DOC_FIELDS) {
        if (body[f] && typeof body[f] === 'object' && isBlank(body[f].status)) delete body[f].status;
    }
    if ('employeeCode' in body && isBlank(body.employeeCode)) delete body.employeeCode;
    return body;
};

export const createEmployee = asyncHandler(async (req, res) => {
    sanitizeEmployeeBody(req.body);

    let linkedUserId = req.body.userId || null;

    if (req.body.createLogin) {
        const loginEmail = (req.body.loginEmail || req.body.email || '').trim().toLowerCase();
        const loginPassword = req.body.loginPassword;
        const loginRole = req.body.loginRole || 'employee';

        if (!loginEmail) {
            res.status(400);
            throw new Error('Email is required to create a user login.');
        }
        if (!loginPassword || loginPassword.length < 6) {
            res.status(400);
            throw new Error('Password must be at least 6 characters for user login.');
        }

        const existingUser = await User.findOne({ email: loginEmail });
        if (existingUser) {
            res.status(400);
            throw new Error(`A user account with email "${loginEmail}" already exists in the system.`);
        }

        const newUser = await User.create({
            firstName: req.body.firstName || '',
            lastName: req.body.lastName || '',
            email: loginEmail,
            phone: req.body.phone || req.body.mobile || '',
            password: loginPassword,
            role: loginRole,
            createdBy: req.user._id,
        });

        linkedUserId = newUser._id;
    }

    if (req.body.leaveStructureId) {
        const ls = await LeaveStructure.findById(req.body.leaveStructureId);
        if (ls) req.body.leaveBalances = ls.leaveBalances;
    }

    // Auto-resolve or auto-create Department if typed as name string instead of ObjectId
    if (req.body.departmentId && typeof req.body.departmentId === 'string' && !mongoose.Types.ObjectId.isValid(req.body.departmentId)) {
        const deptName = req.body.departmentId.trim();
        if (deptName) {
            let dept = await Department.findOne({ name: { $regex: new RegExp('^' + escapeRegex(deptName) + '$', 'i') } });
            if (!dept) {
                const code = deptName.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, '') + '-' + Math.floor(100 + Math.random() * 900);
                dept = await Department.create({ name: deptName, code });
            }
            req.body.departmentId = dept._id;
        }
    }

    // Auto-resolve or auto-create Designation if typed as name string instead of ObjectId
    if (req.body.designationId && typeof req.body.designationId === 'string' && !mongoose.Types.ObjectId.isValid(req.body.designationId)) {
        const desName = req.body.designationId.trim();
        if (desName) {
            let des = await Designation.findOne({ name: { $regex: new RegExp('^' + escapeRegex(desName) + '$', 'i') } });
            if (!des) {
                const code = desName.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, '') + '-' + Math.floor(100 + Math.random() * 900);
                des = await Designation.create({ name: desName, code, departmentId: req.body.departmentId || undefined });
            }
            req.body.designationId = des._id;
        }
    }

    const emp = new Employee({
        ...req.body,
        userId: linkedUserId,
        createdBy: req.user._id,
    });
    await emp.save();

    const populated = await Employee.findById(emp._id)
        .populate('departmentId', 'name code')
        .populate('designationId', 'name code')
        .populate('reportsToId', 'firstName lastName employeeCode')
        .populate('leaveStructureId', 'name code leaveBalances')
        .populate('userId', 'email role isActive');

    res.status(201).json({ success: true, data: populated });
});

export const getEmployees = asyncHandler(async (req, res) => {
    const {
        search, departmentId, designationId, status, employmentType,
        page = 1, limit = 20,
        sortBy = 'createdAt', sortOrder = 'desc',
    } = req.query;

    // Auto-sync any existing active User accounts that do not have an Employee record
    try {
        const users = await User.find({ deletedAt: null, isActive: true });
        const existingEmpUserIds = (await Employee.find().select('userId')).map(e => e.userId?.toString()).filter(Boolean);
        for (const u of users) {
            if (!existingEmpUserIds.includes(u._id.toString())) {
                await Employee.create({
                    userId: u._id,
                    firstName: u.firstName || 'User',
                    lastName: u.lastName || '',
                    email: u.email,
                    phone: u.phone,
                    status: 'active',
                    basicSalary: 50000,
                    epfRate: 8,
                    etfRate: 3,
                    createdBy: u.createdBy || u._id,
                    dateOfJoining: u.createdAt || new Date(),
                }).catch(() => {});
            }
        }
    } catch (syncErr) {
        console.error('Error auto-syncing users to employees:', syncErr);
    }

    const filter = {};
    if (req.user.role === 'employee') {
        const emp = await Employee.findOne({ userId: req.user._id });
        if (!emp) {
            res.status(404);
            throw new Error('Employee profile not found');
        }
        filter._id = emp._id;
    } else {
        if (search) {
            filter.$or = [
                { firstName: { $regex: search, $options: 'i' } },
                { lastName: { $regex: search, $options: 'i' } },
                { employeeCode: { $regex: search, $options: 'i' } },
                { email: { $regex: search, $options: 'i' } },
                { phone: { $regex: search, $options: 'i' } },
            ];
        }
        if (departmentId) filter.departmentId = departmentId;
        if (designationId) filter.designationId = designationId;
        if (status) filter.status = status;
        if (employmentType) filter.employmentType = employmentType;
    }

    const skip = (Number(page) - 1) * Number(limit);
    const sortObj = { [sortBy]: sortOrder === 'asc' ? 1 : -1 };

    const [employees, total] = await Promise.all([
        Employee.find(filter)
            .populate('departmentId', 'name code')
            .populate('designationId', 'name code')
            .populate('reportsToId', 'firstName lastName employeeCode')
            .populate('userId', 'email role isActive')
            .sort(sortObj).skip(skip).limit(Number(limit)),
        Employee.countDocuments(filter),
    ]);

    res.json({
        success: true, count: employees.length, total,
        page: Number(page), totalPages: Math.ceil(total / Number(limit)),
        data: employees,
    });
});

export const getEmployeeById = asyncHandler(async (req, res) => {
    const emp = await Employee.findById(req.params.id)
        .populate('departmentId', 'name code')
        .populate('designationId', 'name code')
        .populate('reportsToId', 'firstName lastName employeeCode')
        .populate('userId', 'email role isActive')
        .populate('workShift', 'name startTime endTime')
        .populate('salaryStructureId', 'name code components')
        .populate('leaveStructureId', 'name code leaveBalances');
    if (!emp) { res.status(404); throw new Error('Employee not found'); }

    if (req.user.role === 'employee' && emp.userId?._id?.toString() !== req.user._id.toString()) {
        res.status(403);
        throw new Error('Not authorized to view this employee profile');
    }

    res.json({ success: true, data: emp });
});

export const updateEmployee = asyncHandler(async (req, res) => {
    const existingEmp = await Employee.findById(req.params.id);
    if (!existingEmp) {
        res.status(404);
        throw new Error('Employee not found');
    }
    sanitizeEmployeeBody(req.body, { forUpdate: true });

    // Do not block partial updates (like status toggling: active / inactive)
    const isPartialUpdate = req.body.status !== undefined && !req.body.firstName && !req.body.employeeCode;
    // Phone number is optional

    let linkedUserId = existingEmp.userId;

    if (req.body.createLogin && !linkedUserId) {
        const loginEmail = (req.body.loginEmail || req.body.email || existingEmp.email || '').trim().toLowerCase();
        const loginPassword = req.body.loginPassword;
        const loginRole = req.body.loginRole || 'employee';

        if (!loginEmail) {
            res.status(400);
            throw new Error('Email is required to create a user login.');
        }
        if (!loginPassword || loginPassword.length < 6) {
            res.status(400);
            throw new Error('Password must be at least 6 characters for user login.');
        }

        const existingUser = await User.findOne({ email: loginEmail });
        if (existingUser) {
            res.status(400);
            throw new Error(`A user account with email "${loginEmail}" already exists in the system.`);
        }

        const newUser = await User.create({
            firstName: req.body.firstName || existingEmp.firstName || '',
            lastName: req.body.lastName || existingEmp.lastName || '',
            email: loginEmail,
            phone: req.body.phone || req.body.mobile || existingEmp.phone || '',
            password: loginPassword,
            role: loginRole,
            createdBy: req.user._id,
        });

        linkedUserId = newUser._id;
    }

    if (req.body.leaveStructureId) {
        const ls = await LeaveStructure.findById(req.body.leaveStructureId);
        if (ls) req.body.leaveBalances = ls.leaveBalances;
    }

    // Auto-resolve or auto-create Department if typed as name string instead of ObjectId
    if (req.body.departmentId && typeof req.body.departmentId === 'string' && !mongoose.Types.ObjectId.isValid(req.body.departmentId)) {
        const deptName = req.body.departmentId.trim();
        if (deptName) {
            let dept = await Department.findOne({ name: { $regex: new RegExp('^' + escapeRegex(deptName) + '$', 'i') } });
            if (!dept) {
                const code = deptName.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, '') + '-' + Math.floor(100 + Math.random() * 900);
                dept = await Department.create({ name: deptName, code });
            }
            req.body.departmentId = dept._id;
        }
    }

    // Auto-resolve or auto-create Designation if typed as name string instead of ObjectId
    if (req.body.designationId && typeof req.body.designationId === 'string' && !mongoose.Types.ObjectId.isValid(req.body.designationId)) {
        const desName = req.body.designationId.trim();
        if (desName) {
            let des = await Designation.findOne({ name: { $regex: new RegExp('^' + escapeRegex(desName) + '$', 'i') } });
            if (!des) {
                const code = desName.slice(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, '') + '-' + Math.floor(100 + Math.random() * 900);
                des = await Designation.create({ name: desName, code, departmentId: req.body.departmentId || undefined });
            }
            req.body.designationId = des._id;
        }
    }

    const emp = await Employee.findByIdAndUpdate(
        req.params.id,
        { ...req.body, userId: linkedUserId, updatedBy: req.user._id },
        { new: true, runValidators: true }
    )
    .populate('departmentId', 'name code')
    .populate('designationId', 'name code')
    .populate('userId', 'email role isActive');

    res.json({ success: true, data: emp });
});

export const deleteEmployee = asyncHandler(async (req, res) => {
    const emp = await Employee.findById(req.params.id);
    if (!emp) { res.status(404); throw new Error('Employee not found'); }
    
    if (req.query.permanent === 'true' || req.body?.permanent === true) {
        await Employee.findByIdAndDelete(req.params.id);
        return res.json({ success: true, message: 'Employee permanently deleted' });
    }

    emp.deletedAt = new Date();
    emp.status = 'terminated';
    await emp.save();
    res.json({ success: true, message: 'Employee deleted successfully' });
});

export const createShift = asyncHandler(async (req, res) => {
    const shift = await Shift.create(req.body);
    res.status(201).json({ success: true, data: shift });
});

export const getShifts = asyncHandler(async (req, res) => {
    const shifts = await Shift.find().sort({ startTime: 1 });
    res.json({ success: true, count: shifts.length, data: shifts });
});

export const updateShift = asyncHandler(async (req, res) => {
    const shift = await Shift.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!shift) { res.status(404); throw new Error('Shift not found'); }
    res.json({ success: true, data: shift });
});

export const deleteShift = asyncHandler(async (req, res) => {
    const shift = await Shift.findById(req.params.id);
    if (!shift) { res.status(404); throw new Error('Shift not found'); }
    shift.deletedAt = new Date(); shift.isActive = false; await shift.save();
    res.json({ success: true });
});

// ============================================================
// ATTENDANCE
// ============================================================

/**
 * Mark attendance for one employee (manual entry)
 */
export const markAttendance = asyncHandler(async (req, res) => {
    const {
        employeeId, date, checkInTime, checkOutTime,
        status, shiftId, notes, lateMinutes, overtimeMinutes,
    } = req.body;

    const emp = await Employee.findById(employeeId);
    if (!emp) { res.status(404); throw new Error('Employee not found'); }

    const attendanceDate = new Date(date);
    attendanceDate.setHours(0, 0, 0, 0);

    // Try to find existing record
    let att = await Attendance.findOne({ employeeId, date: attendanceDate });

    if (att) {
        // Update
        if (checkInTime !== undefined) {
            const checkIn = (checkInTime && checkInTime !== "") ? new Date(checkInTime) : null;
            att.checkInTime = (checkIn && !isNaN(checkIn.getTime())) ? checkIn : null;
        }
        if (checkOutTime !== undefined) {
            const checkOut = (checkOutTime && checkOutTime !== "") ? new Date(checkOutTime) : null;
            att.checkOutTime = (checkOut && !isNaN(checkOut.getTime())) ? checkOut : null;
        }
        if (status) att.status = status;
        if (shiftId) att.shiftId = shiftId;
        if (notes !== undefined) att.notes = notes;
        if (lateMinutes !== undefined) att.lateMinutes = lateMinutes;
        if (overtimeMinutes !== undefined) att.overtimeMinutes = overtimeMinutes;
    } else {
        const checkIn = (checkInTime && checkInTime !== "") ? new Date(checkInTime) : null;
        const checkOut = (checkOutTime && checkOutTime !== "") ? new Date(checkOutTime) : null;
        att = new Attendance({
            employeeId: emp._id,
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            date: attendanceDate,
            checkInTime: (checkIn && !isNaN(checkIn.getTime())) ? checkIn : null,
            checkOutTime: (checkOut && !isNaN(checkOut.getTime())) ? checkOut : null,
            status: status || 'present',
            shiftId,
            lateMinutes: lateMinutes || 0,
            overtimeMinutes: overtimeMinutes || 0,
            notes,
            markedBy: req.user._id,
        });
    }

    // Calculate worked minutes, earned salary, and late penalty with work-back waiver
    if (att.checkInTime && att.checkOutTime) {
        const diff = (new Date(att.checkOutTime) - new Date(att.checkInTime)) / 60000;
        att.totalWorkedMinutes = Math.max(0, Math.floor(diff));
        const rate = emp.hourlyRate || emp.basicWageRate || 260;
        att.earnedSalary = payForMinutes(att.totalWorkedMinutes, rate);

        // Shift start timestamp (default 08:00 AM)
        const shiftStart = new Date(att.date);
        shiftStart.setHours(8, 0, 0, 0);
        const expectedShiftMins = 480; // 8 hours

        const checkInMs = new Date(att.checkInTime).getTime();
        const shiftStartMs = shiftStart.getTime();
        let lateMins = 0;
        if (checkInMs > shiftStartMs) {
            lateMins = Math.floor((checkInMs - shiftStartMs) / 60000);
        }
        att.lateMinutes = lateMins;

        let initialPenaltyHours = 0;
        if (lateMins > 5 && lateMins <= 30) {
            initialPenaltyHours = 0.5;
        } else if (lateMins > 30) {
            initialPenaltyHours = 1.0;
        }

        if (initialPenaltyHours > 0) {
            if (att.totalWorkedMinutes >= expectedShiftMins) {
                // Shift duration fully covered -> waive late penalty!
                att.waivedLatePenalty = true;
                att.latePenaltyHours = 0;
                att.latePenaltyAmount = 0;
                att.latePenaltyReason = `Waived: Late ${formatMinutesHM(lateMins)} covered by full shift`;
            } else {
                att.waivedLatePenalty = false;
                att.latePenaltyHours = initialPenaltyHours;
                att.latePenaltyAmount = payForHours(initialPenaltyHours, rate);
                att.latePenaltyReason = `Late ${formatMinutesHM(lateMins)} (${formatHoursHM(initialPenaltyHours)} salary cut)`;
            }
        } else {
            att.waivedLatePenalty = false;
            att.latePenaltyHours = 0;
            att.latePenaltyAmount = 0;
            att.latePenaltyReason = 'On Time';
        }
    } else {
        att.totalWorkedMinutes = 0;
        att.overtimeMinutes = 0;
        att.earnedSalary = 0;
        att.latePenaltyHours = 0;
        att.latePenaltyAmount = 0;
        att.waivedLatePenalty = false;
    }

    await att.save();
    res.status(201).json({ success: true, data: att });
});

export const getAttendance = asyncHandler(async (req, res) => {
    const {
        employeeId, departmentId, status,
        startDate, endDate, date,
        page = 1, limit = 50,
    } = req.query;

    const filter = {};
    if (req.user.role === 'employee') {
        const emp = await Employee.findOne({ userId: req.user._id });
        if (!emp) {
            res.status(404);
            throw new Error('Employee profile not found');
        }
        filter.employeeId = emp._id;
    } else {
        if (employeeId) filter.employeeId = employeeId;
        if (status) filter.status = status;
    }
    if (date) {
        const d = new Date(date); d.setHours(0, 0, 0, 0);
        const next = new Date(d); next.setDate(next.getDate() + 1);
        filter.date = { $gte: d, $lt: next };
    } else if (startDate || endDate) {
        filter.date = {};
        if (startDate) filter.date.$gte = new Date(startDate);
        if (endDate) filter.date.$lte = new Date(endDate);
    }

    // Department filter or active employee filter
    if (departmentId && req.user.role !== 'employee') {
        const empIds = await Employee.find({ departmentId, status: { $ne: 'terminated' } }).distinct('_id');
        filter.employeeId = { $in: empIds };
    } else if (!filter.employeeId && req.user.role !== 'employee') {
        const activeEmpIds = await Employee.find({ status: { $ne: 'terminated' } }).distinct('_id');
        filter.employeeId = { $in: activeEmpIds };
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [records, total] = await Promise.all([
        Attendance.find(filter)
            .populate('employeeId', 'firstName lastName employeeCode departmentId hourlyRate basicWageRate')
            .populate('shiftId', 'name startTime endTime')
            .sort({ date: -1 })
            .skip(skip).limit(Number(limit)),
        Attendance.countDocuments(filter),
    ]);

    res.json({
        success: true, count: records.length, total,
        page: Number(page), totalPages: Math.ceil(total / Number(limit)),
        data: records,
    });
});

/**
 * Bulk mark attendance for a day (for supervisors marking the whole team)
 */
export const bulkMarkAttendance = asyncHandler(async (req, res) => {
    const { date, records } = req.body;
    if (!date || !Array.isArray(records)) {
        res.status(400); throw new Error('date and records array required');
    }

    const dateStr = typeof date === 'string' ? date.slice(0, 10) : new Date(date).toISOString().slice(0, 10);
    const attendanceDate = new Date(dateStr);
    attendanceDate.setHours(0, 0, 0, 0);

    const results = [];
    for (const r of records) {
        if (!r.employeeId) continue;
        const emp = await Employee.findById(r.employeeId);
        if (!emp) continue;

        let att = await Attendance.findOne({ employeeId: r.employeeId, date: attendanceDate });
        if (!att) {
            att = new Attendance({
                employeeId: emp._id,
                employeeCode: emp.employeeCode,
                employeeName: emp.fullName || `${emp.firstName} ${emp.lastName}`,
                date: attendanceDate,
                markedBy: req.user._id,
            });
        }
        att.status = r.status || 'present';

        // Check if marked absent or on leave
        if (['absent', 'leave'].includes(att.status)) {
            att.checkInTime = null;
            att.checkOutTime = null;
            att.totalWorkedMinutes = 0;
            att.overtimeMinutes = 0;
            att.earnedSalary = 0;
            att.lateMinutes = 0;
            att.latePenaltyHours = 0;
            att.latePenaltyAmount = 0;
            att.waivedLatePenalty = false;
        } else {
            // Helper to parse time whether given as "HH:mm" or full ISO/Date
            const parseTime = (val) => {
                if (!val || val === '') return null;
                if (typeof val === 'string' && val.length === 5 && val.includes(':')) {
                    return new Date(`${dateStr}T${val}:00`);
                }
                const d = new Date(val);
                return !isNaN(d.getTime()) ? d : null;
            };

            const checkIn = parseTime(r.checkInTime);
            const checkOut = parseTime(r.checkOutTime);

            att.checkInTime = checkIn;
            att.checkOutTime = checkOut;
            att.lateMinutes = r.lateMinutes || 0;
            att.overtimeMinutes = r.overtimeMinutes || 0;
            att.notes = r.notes;

            const rate = emp.hourlyRate || emp.basicWageRate || 260;

            if (att.checkInTime && att.checkOutTime) {
                const diff = (new Date(att.checkOutTime) - new Date(att.checkInTime)) / 60000;
                att.totalWorkedMinutes = Math.max(0, Math.floor(diff));
                att.overtimeMinutes = Math.max(0, att.totalWorkedMinutes - 480);
                att.earnedSalary = payForMinutes(att.totalWorkedMinutes, rate);
            } else if (att.status === 'half_day') {
                att.totalWorkedMinutes = 240; // 4 hours
                att.overtimeMinutes = 0;
                att.earnedSalary = payForMinutes(240, rate);
            } else {
                att.totalWorkedMinutes = 0;
                att.overtimeMinutes = 0;
                att.earnedSalary = 0;
            }
        }
        await att.save();
        results.push(att);
    }

    res.json({ success: true, count: results.length, data: results });
});

// ============================================================
// LEAVE REQUESTS
// ============================================================

export const createLeaveRequest = asyncHandler(async (req, res) => {
    const { employeeId, leaveType, fromDate, toDate, ...rest } = req.body;

    let targetEmployeeId = employeeId;
    if (req.user.role === 'employee') {
        const empSelf = await Employee.findOne({ userId: req.user._id });
        if (!empSelf) {
            res.status(404);
            throw new Error('Employee profile not found');
        }
        targetEmployeeId = empSelf._id;
    }

    const emp = await Employee.findById(targetEmployeeId);
    if (!emp) { res.status(404); throw new Error('Employee not found'); }

    const from = new Date(fromDate);
    const to = new Date(toDate);
    const days = rest.isHalfDay ? 0.5 : (Math.floor((to - from) / (1000 * 60 * 60 * 24)) + 1);

    // Check balance (warn but don't block — admin can override)
    const balance = emp.leaveBalances?.[leaveType] || 0;

    const leave = new LeaveRequest({
        employeeId: emp._id,
        employeeCode: emp.employeeCode,
        employeeName: emp.fullName,
        leaveType, fromDate: from, toDate: to, numberOfDays: days,
        ...rest,
        status: req.user.role === 'employee' ? 'pending' : (rest.status || 'pending'),
        createdBy: req.user._id,
    });
    await leave.save();

    res.status(201).json({
        success: true, data: leave,
        warning: days > balance ? `Requested ${days} days exceeds balance of ${balance}` : undefined,
    });
});

export const getLeaveRequests = asyncHandler(async (req, res) => {
    const {
        employeeId, status, leaveType,
        startDate, endDate,
        page = 1, limit = 20,
    } = req.query;

    const filter = {};
    if (req.user.role === 'employee') {
        const emp = await Employee.findOne({ userId: req.user._id });
        if (!emp) {
            res.status(404);
            throw new Error('Employee profile not found');
        }
        filter.employeeId = emp._id;
    } else {
        if (employeeId) filter.employeeId = employeeId;
    }
    if (status) filter.status = status;
    if (leaveType) filter.leaveType = leaveType;
    if (req.query.isUninformed !== undefined) filter.isUninformed = req.query.isUninformed === 'true';
    if (startDate || endDate) {
        filter.fromDate = {};
        if (startDate) filter.fromDate.$gte = new Date(startDate);
        if (endDate) filter.fromDate.$lte = new Date(endDate);
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [leaves, total] = await Promise.all([
        LeaveRequest.find(filter)
            .populate('employeeId', 'firstName lastName employeeCode departmentId leaveBalances')
            .populate('approvedBy', 'firstName lastName')
            .sort({ fromDate: -1 }).skip(skip).limit(Number(limit)),
        LeaveRequest.countDocuments(filter),
    ]);

    res.json({
        success: true, count: leaves.length, total,
        page: Number(page), totalPages: Math.ceil(total / Number(limit)),
        data: leaves,
    });
});

export const approveLeaveRequest = asyncHandler(async (req, res) => {
    const leave = await LeaveRequest.findById(req.params.id);
    if (!leave) { res.status(404); throw new Error('Leave not found'); }
    if (leave.status !== 'pending') {
        res.status(400); throw new Error(`Cannot approve leave with status '${leave.status}'`);
    }

    leave.status = 'approved';
    leave.approvedBy = req.user._id;
    leave.approvedAt = new Date();
    await leave.save();

    // Deduct from employee balance
    const emp = await Employee.findById(leave.employeeId);
    if (emp) {
        emp.leaveBalances = emp.leaveBalances || {};
        const current = emp.leaveBalances[leave.leaveType] || 0;
        emp.leaveBalances[leave.leaveType] = Math.max(0, current - leave.numberOfDays);
        await emp.save();

        // Create attendance records for each day of the approved leave
        const fromDate = new Date(leave.fromDate);
        const toDate = new Date(leave.toDate);
        
        // Loop through each day of the leave period
        for (let date = new Date(fromDate); date <= toDate; date.setDate(date.getDate() + 1)) {
            const attendanceDate = new Date(date);
            attendanceDate.setHours(0, 0, 0, 0);
            
            // Check if attendance record already exists for this date
            const existingAttendance = await Attendance.findOne({
                employeeId: emp._id,
                date: attendanceDate
            });
            
            if (existingAttendance) {
                // Update existing record to mark as leave
                existingAttendance.status = 'leave';
                existingAttendance.leaveType = leave.leaveType;
                existingAttendance.leaveId = leave._id;
                existingAttendance.notes = existingAttendance.notes 
                    ? `${existingAttendance.notes} | Leave: ${leave.reason || leave.leaveType}`
                    : `Leave: ${leave.reason || leave.leaveType}`;
                await existingAttendance.save();
            } else {
                // Create new attendance record for leave
                const leaveAttendance = new Attendance({
                    employeeId: emp._id,
                    employeeCode: emp.employeeCode,
                    employeeName: emp.fullName,
                    date: attendanceDate,
                    status: 'leave',
                    leaveType: leave.leaveType,
                    leaveId: leave._id,
                    notes: `Leave: ${leave.reason || leave.leaveType}`,
                    checkInTime: null,
                    checkOutTime: null,
                    totalWorkedMinutes: 0,
                    overtimeMinutes: 0,
                    earnedSalary: 0,
                    markedBy: req.user._id,
                });
                await leaveAttendance.save();
            }
        }
    }

    res.json({ success: true, data: leave });
});

export const rejectLeaveRequest = asyncHandler(async (req, res) => {
    const { reason } = req.body;
    const leave = await LeaveRequest.findById(req.params.id);
    if (!leave) { res.status(404); throw new Error('Leave not found'); }
    if (leave.status !== 'pending') {
        res.status(400); throw new Error(`Cannot reject leave with status '${leave.status}'`);
    }
    leave.status = 'rejected';
    leave.rejectedBy = req.user._id;
    leave.rejectedAt = new Date();
    leave.rejectionReason = reason;
    await leave.save();
    res.json({ success: true, data: leave });
});

export const cancelLeaveRequest = asyncHandler(async (req, res) => {
    const leave = await LeaveRequest.findById(req.params.id);
    if (!leave) { res.status(404); throw new Error('Leave not found'); }

    const wasApproved = leave.status === 'approved';
    leave.status = 'cancelled';
    await leave.save();

    // Restore balance if was approved
    if (wasApproved) {
        const emp = await Employee.findById(leave.employeeId);
        if (emp) {
            emp.leaveBalances = emp.leaveBalances || {};
            const current = emp.leaveBalances[leave.leaveType] || 0;
            emp.leaveBalances[leave.leaveType] = current + leave.numberOfDays;
            await emp.save();

            // Remove or update attendance records for the cancelled leave
            const fromDate = new Date(leave.fromDate);
            const toDate = new Date(leave.toDate);
            
            for (let date = new Date(fromDate); date <= toDate; date.setDate(date.getDate() + 1)) {
                const attendanceDate = new Date(date);
                attendanceDate.setHours(0, 0, 0);
                
                const attendance = await Attendance.findOne({
                    employeeId: emp._id,
                    date: attendanceDate,
                    leaveId: leave._id
                });
                
                if (attendance) {
                    // If the attendance was specifically created for this leave, delete it
                    if (attendance.status === 'leave' && attendance.leaveId && attendance.leaveId.toString() === leave._id.toString()) {
                        await Attendance.findByIdAndDelete(attendance._id);
                    } else {
                        // If attendance existed before and was updated, revert the leave-related changes
                        attendance.status = 'present';
                        attendance.leaveType = undefined;
                        attendance.leaveId = undefined;
                        attendance.notes = attendance.notes?.replace(/ \| Leave:.*$/g, '')?.replace(/^Leave:.*$/g, '') || '';
                        await attendance.save();
                    }
                }
            }
        }
    }

    res.json({ success: true, data: leave });
});

export const updateUnauthorizedLeaveDeduction = asyncHandler(async (req, res) => {
    const { isUnauthorized, unauthorizedDeductionAmount, unauthorizedDeductionNotes } = req.body;
    const leave = await LeaveRequest.findById(req.params.id);
    if (!leave) { res.status(404); throw new Error('Leave not found'); }
    if (leave.status !== 'approved') {
        res.status(400); throw new Error('Can only set deduction for approved leaves');
    }

    leave.isUnauthorized = isUnauthorized;
    leave.unauthorizedDeductionAmount = unauthorizedDeductionAmount || 0;
    leave.unauthorizedDeductionNotes = unauthorizedDeductionNotes;
    await leave.save();

    res.json({ success: true, data: leave });
});

// ============================================================
// HOLIDAYS
// ============================================================

export const createHoliday = asyncHandler(async (req, res) => {
    const h = await Holiday.create(req.body);
    res.status(201).json({ success: true, data: h });
});

export const getHolidays = asyncHandler(async (req, res) => {
    const { year, type } = req.query;
    const filter = {};
    if (year) {
        const start = new Date(`${year}-01-01`);
        const end = new Date(`${year}-12-31`);
        filter.date = { $gte: start, $lte: end };
    }
    if (type) filter.type = type;

    const holidays = await Holiday.find(filter).sort({ date: 1 });
    res.json({ success: true, count: holidays.length, data: holidays });
});

export const updateHoliday = asyncHandler(async (req, res) => {
    const h = await Holiday.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!h) { res.status(404); throw new Error('Holiday not found'); }
    res.json({ success: true, data: h });
});

export const deleteHoliday = asyncHandler(async (req, res) => {
    const h = await Holiday.findById(req.params.id);
    if (!h) { res.status(404); throw new Error('Holiday not found'); }
    h.deletedAt = new Date(); h.isActive = false; await h.save();
    res.json({ success: true });
});

// ============================================================
// SALARY STRUCTURES
// ============================================================

export const createSalaryStructure = asyncHandler(async (req, res) => {
    const s = await SalaryStructure.create(req.body);
    res.status(201).json({ success: true, data: s });
});

export const getSalaryStructures = asyncHandler(async (req, res) => {
    const { isActive } = req.query;
    const filter = {};
    if (isActive !== undefined && isActive !== '' && isActive !== null) {
        filter.isActive = isActive === 'true' || isActive === true;
    }
    const list = await SalaryStructure.find(filter).sort({ name: 1 });
    res.json({ success: true, count: list.length, data: list });
});

export const updateSalaryStructure = asyncHandler(async (req, res) => {
    const s = await SalaryStructure.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!s) { res.status(404); throw new Error('Salary structure not found'); }
    res.json({ success: true, data: s });
});

export const deleteSalaryStructure = asyncHandler(async (req, res) => {
    const s = await SalaryStructure.findById(req.params.id);
    if (!s) { res.status(404); throw new Error('Salary structure not found'); }
    s.deletedAt = new Date(); s.isActive = false; await s.save();
    res.json({ success: true });
});

// ============================================================
// LEAVE STRUCTURES & PROFILE SELF-SERVICE
// ============================================================

export const createLeaveStructure = asyncHandler(async (req, res) => {
    const s = await LeaveStructure.create(req.body);
    res.status(201).json({ success: true, data: s });
});

export const getLeaveStructures = asyncHandler(async (req, res) => {
    const { isActive } = req.query;
    const filter = {};
    if (isActive !== undefined && isActive !== '' && isActive !== null) {
        filter.isActive = isActive === 'true' || isActive === true;
    }
    const list = await LeaveStructure.find(filter).sort({ name: 1 });
    res.json({ success: true, count: list.length, data: list });
});

export const updateLeaveStructure = asyncHandler(async (req, res) => {
    const s = await LeaveStructure.findByIdAndUpdate(req.params.id, req.body, { new: true });
    if (!s) { res.status(404); throw new Error('Leave structure not found'); }
    res.json({ success: true, data: s });
});

export const deleteLeaveStructure = asyncHandler(async (req, res) => {
    const s = await LeaveStructure.findById(req.params.id);
    if (!s) { res.status(404); throw new Error('Leave structure not found'); }
    s.deletedAt = new Date(); s.isActive = false; await s.save();
    res.json({ success: true });
});

export const getMyEmployeeProfile = asyncHandler(async (req, res) => {
    const emp = await Employee.findOne({ userId: req.user._id })
        .populate('departmentId', 'name code')
        .populate('designationId', 'name code')
        .populate('workShift', 'name startTime endTime')
        .populate('salaryStructureId', 'name code components')
        .populate('leaveStructureId', 'name code leaveBalances');
    if (!emp) {
        res.status(404);
        throw new Error('Employee profile not found for this user');
    }
    res.json({ success: true, data: emp });
});

// ============================================================
// ATTENDANCE & LEAVE POLICIES
// ============================================================

export const createAttendancePolicy = asyncHandler(async (req, res) => {
    const policy = new AttendancePolicy({
        ...req.body,
        createdBy: req.user._id,
    });
    await policy.save();
    res.status(201).json({ success: true, data: policy });
});

export const getAttendancePolicies = asyncHandler(async (req, res) => {
    const policies = await AttendancePolicy.find()
        .populate('assignedEmployees', 'firstName lastName employeeCode')
        .sort({ isDefault: -1, createdAt: -1 });
    res.json({ success: true, count: policies.length, data: policies });
});

export const updateAttendancePolicy = asyncHandler(async (req, res) => {
    const policy = await AttendancePolicy.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    if (!policy) { res.status(404); throw new Error('Attendance policy not found'); }
    res.json({ success: true, data: policy });
});

export const deleteAttendancePolicy = asyncHandler(async (req, res) => {
    const policy = await AttendancePolicy.findById(req.params.id);
    if (!policy) { res.status(404); throw new Error('Attendance policy not found'); }
    policy.deletedAt = new Date();
    await policy.save();
    res.json({ success: true, message: 'Attendance policy deleted' });
});

// Helper: Resolve effective AttendancePolicy for employee
const resolveEmployeePolicy = async (empId, empCategory) => {
    // 1. Specific employee policy
    let policy = await AttendancePolicy.findOne({
        applicableScope: 'SPECIFIC_EMPLOYEE',
        assignedEmployees: empId,
    });
    if (policy) return policy;

    // 2. Category policy (e.g. Permanent)
    if (empCategory) {
        policy = await AttendancePolicy.findOne({
            applicableScope: 'PERMANENT',
        });
        if (policy) return policy;
    }

    // 3. Default or Global policy
    policy = await AttendancePolicy.findOne({
        $or: [{ isDefault: true }, { applicableScope: 'ALL' }],
    }).sort({ isDefault: -1 });

    // Fallback default structure
    return policy || {
        shiftStartTime: '09:00',
        shiftEndTime: '17:00',
        standardWorkHours: 8,
        overtimeRatePerHour: 100,
        earlyLeavePenaltyRatePerHour: 100,
        lateArrivalPenaltyRatePerHour: 100,
    };
};

/**
 * Import Fingerprint Attendance Sheet & Auto-Calculate OT/Penalties using Policies
 */
export const importFingerprintAttendance = asyncHandler(async (req, res) => {
    const { records } = req.body; // Array of parsed row objects from Excel/CSV

    if (!records || !Array.isArray(records) || records.length === 0) {
        res.status(400);
        throw new Error('No attendance records provided in request');
    }

    let successCount = 0;
    let errors = [];

    for (let i = 0; i < records.length; i++) {
        const row = records[i];
        try {
            const empCode = (row.employeeCode || row.empCode || row.employeeId || row.code || '').trim();
            const empName = (row.employeeName || row.name || '').trim();
            const rawDate = row.date || row.punchDate;

            if (!empCode && !empName) {
                errors.push(`Row ${i + 1}: Missing employee identifier`);
                continue;
            }

            // Find employee
            let emp = null;
            if (empCode) {
                emp = await Employee.findOne({
                    $or: [
                        { employeeCode: { $regex: `^${empCode}$`, $options: 'i' } },
                        { nationalIdNumber: { $regex: `^${empCode}$`, $options: 'i' } }
                    ]
                });
            }
            if (!emp && empName) {
                emp = await Employee.findOne({
                    $or: [
                        { fullName: { $regex: empName, $options: 'i' } },
                        { firstName: { $regex: empName, $options: 'i' } }
                    ]
                });
            }

            if (!emp) {
                errors.push(`Row ${i + 1}: Employee '${empCode || empName}' not found`);
                continue;
            }

            // Parse Date
            const attDate = new Date(rawDate);
            if (isNaN(attDate.getTime())) {
                errors.push(`Row ${i + 1}: Invalid date '${rawDate}'`);
                continue;
            }
            attDate.setHours(0, 0, 0, 0);

            // Parse CheckIn / CheckOut
            let checkIn = null;
            let checkOut = null;

            if (row.checkIn) {
                if (typeof row.checkIn === 'string' && row.checkIn.includes(':')) {
                    const [h, m] = row.checkIn.split(':').map(Number);
                    checkIn = new Date(attDate);
                    checkIn.setHours(h, m, 0, 0);
                } else {
                    checkIn = new Date(row.checkIn);
                }
            }

            if (row.checkOut) {
                if (typeof row.checkOut === 'string' && row.checkOut.includes(':')) {
                    const [h, m] = row.checkOut.split(':').map(Number);
                    checkOut = new Date(attDate);
                    checkOut.setHours(h, m, 0, 0);
                } else {
                    checkOut = new Date(row.checkOut);
                }
            }

            // Resolve Attendance Policy
            const policy = await resolveEmployeePolicy(emp._id, emp.employeeCategory);

            // Calculate shift timestamps
            const [sh, sm] = (policy.shiftStartTime || '09:00').split(':').map(Number);
            const [eh, em] = (policy.shiftEndTime || '17:00').split(':').map(Number);

            const shiftStart = new Date(attDate); shiftStart.setHours(sh, sm, 0, 0);
            const shiftEnd = new Date(attDate); shiftEnd.setHours(eh, em, 0, 0);

            let totalWorkedMinutes = 0;
            let overtimeMinutes = 0;
            let overtimeAmount = 0;
            let lateMinutes = 0;
            let latePenaltyAmount = 0;
            let earlyLeaveMinutes = 0;
            let earlyLeavePenaltyAmount = 0;

            if (checkIn && checkOut) {
                totalWorkedMinutes = Math.max(0, Math.floor((checkOut - checkIn) / 60000));

                // Late arrival
                if (checkIn > shiftStart) {
                    lateMinutes = Math.floor((checkIn - shiftStart) / 60000);
                    const lateHours = Math.ceil(lateMinutes / 60);
                    latePenaltyAmount = lateHours * (policy.lateArrivalPenaltyRatePerHour || 100);
                }

                // Early leave
                if (checkOut < shiftEnd) {
                    earlyLeaveMinutes = Math.floor((shiftEnd - checkOut) / 60000);
                    const earlyHours = Math.ceil(earlyLeaveMinutes / 60);
                    earlyLeavePenaltyAmount = earlyHours * (policy.earlyLeavePenaltyRatePerHour || 100);
                }

                // Overtime
                if (checkOut > shiftEnd) {
                    overtimeMinutes = Math.floor((checkOut - shiftEnd) / 60000);
                    // Real-time OT: whole minutes x (rate per hour / 60)
                    overtimeAmount = Math.round(payForMinutes(overtimeMinutes, policy.overtimeRatePerHour || 100));
                }
            }

            // Status determination
            let status = row.status || 'present';
            if (!checkIn && !checkOut) status = 'absent';

            // Next day date threshold for lookup
            const nextDay = new Date(attDate); nextDay.setDate(nextDay.getDate() + 1);

            await Attendance.findOneAndUpdate(
                { employeeId: emp._id, date: { $gte: attDate, $lt: nextDay } },
                {
                    employeeId: emp._id,
                    employeeCode: emp.employeeCode,
                    employeeName: emp.fullName,
                    date: attDate,
                    checkInTime: checkIn,
                    checkOutTime: checkOut,
                    totalWorkedMinutes,
                    overtimeMinutes,
                    overtimeAmount,
                    lateMinutes,
                    latePenaltyAmount,
                    earlyLeaveMinutes,
                    earlyLeavePenaltyAmount,
                    status,
                    policyId: policy._id || null,
                    importedViaFingerprint: true,
                    markedBy: req.user._id,
                },
                { upsert: true, new: true }
            );

            successCount++;
        } catch (err) {
            errors.push(`Row ${i + 1}: ${err.message}`);
        }
    }

    res.json({
        success: true,
        message: `Successfully processed ${successCount} fingerprint attendance records`,
        successCount,
        errorCount: errors.length,
        errors,
    });
});
// ============================================================
// SALARY ADVANCES & PAYMENT SHEETS
// ============================================================

export const createSalaryAdvance = asyncHandler(async (req, res) => {
    let { employeeId, date, amount, advanceType, requestedPercentage, reason, numberOfInstallments } = req.body;

    if (req.user?.role === 'employee' || !employeeId) {
        const linkedEmp = await Employee.findOne({ userId: req.user._id });
        if (!linkedEmp) {
            res.status(404);
            throw new Error('Employee profile not found for this user');
        }
        employeeId = linkedEmp._id;
    }

    const emp = await Employee.findById(employeeId);
    if (!emp) {
        res.status(404);
        throw new Error('Employee not found');
    }

    const isEmpActive = (emp.status === 'active') && (emp.isActive !== false);
    if (!isEmpActive) {
        res.status(400);
        throw new Error('Cannot issue advance for an inactive employee. Inactive accounts are fully locked.');
    }

    let finalAmount = Number(amount) || 0;
    let calcAmount = 0;
    if (advanceType === 'percentage' && requestedPercentage) {
        let baseSalary = 0;
        if (emp.basicSalary && emp.basicSalary > 0) {
            baseSalary = emp.basicSalary;
        } else if (emp.hourlyRate && emp.hourlyRate > 0) {
            baseSalary = emp.hourlyRate * 200;
        } else if (emp.labourRate && emp.labourRate > 0) {
            baseSalary = emp.paymentType === 'per_day' ? emp.labourRate * 26 : emp.labourRate * 200;
        } else {
            baseSalary = 50000;
        }
        calcAmount = +((baseSalary * Number(requestedPercentage)) / 100).toFixed(2);
        if (calcAmount > 0) finalAmount = calcAmount;
    }

    const numInstallments = Math.max(1, Number(numberOfInstallments) || 1);
    const installmentAmt = Number((finalAmount / numInstallments).toFixed(2));

    const isDirectAdmin = req.user?.role === 'admin' 
        || req.user?.role === 'superadmin' 
        || req.user?.role === 'hr_manager'
        || req.user?.role === 'manager'
        || req.user?.role === 'accountant';

    const advance = await SalaryAdvance.create({
        employeeId,
        date: date ? new Date(date) : new Date(),
        advanceType: advanceType || 'amount',
        requestedPercentage: Number(requestedPercentage) || 0,
        calculatedAmount: calcAmount,
        amount: finalAmount,
        numberOfInstallments: numInstallments,
        installmentAmount: installmentAmt,
        installmentsPaid: 0,
        amountPaid: 0,
        remainingBalance: finalAmount,
        reason: reason || '',
        status: req.body.status || (isDirectAdmin ? 'approved' : 'pending'),
        approvedBy: isDirectAdmin ? req.user._id : undefined,
        approvedAt: isDirectAdmin ? new Date() : undefined,
        paidAt: req.body.isPaid ? new Date() : (isDirectAdmin ? new Date() : undefined),
        createdBy: req.user._id,
    });

    // Also sync to Attendance record for the given date so it displays on that exact day\'s attendance sheet
    try {
        const dObj = date ? new Date(date) : new Date();
        const dStr = dObj.toISOString().slice(0, 10);
        const existingAtt = await Attendance.findOne({ employeeId, dateString: dStr });
        if (existingAtt) {
            existingAtt.dailyAdvance = (Number(existingAtt.dailyAdvance) || 0) + finalAmount;
            await existingAtt.save();
        }
    } catch (attErr) {
        console.error('Error syncing advance to attendance:', attErr);
    }

    res.status(201).json({ success: true, data: advance });
});

export const deleteSalaryAdvance = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const advance = await SalaryAdvance.findById(id);
    if (!advance) {
        res.status(404);
        throw new Error('Salary advance not found');
    }
    await advance.deleteOne();
    res.json({ success: true, message: 'Salary advance deleted successfully' });
});

export const approveSalaryAdvance = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { approvalNotes } = req.body;
    const advance = await SalaryAdvance.findById(id);
    if (!advance) {
        res.status(404);
        throw new Error('Salary advance request not found');
    }
    advance.status = 'approved';
    if (approvalNotes) advance.approvalNotes = approvalNotes;
    advance.approvedBy = req.user._id;
    advance.approvedAt = new Date();
    await advance.save();
    res.json({ success: true, data: advance });
});

export const declineSalaryAdvance = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { rejectedReason } = req.body;
    const advance = await SalaryAdvance.findById(id);
    if (!advance) {
        res.status(404);
        throw new Error('Salary advance request not found');
    }
    advance.status = 'rejected';
    if (rejectedReason) advance.rejectedReason = rejectedReason;
    advance.rejectedBy = req.user._id;
    advance.rejectedAt = new Date();
    await advance.save();
    res.json({ success: true, data: advance });
});

export const recordAdvanceRepayment = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { amount, notes, date } = req.body;

    const advance = await SalaryAdvance.findById(id);
    if (!advance) {
        res.status(404);
        throw new Error('Salary advance request not found');
    }

    if (advance.status !== 'approved') {
        res.status(400);
        throw new Error('Can only record repayment for approved advances');
    }

    const currentRemaining = advance.remainingBalance !== undefined 
        ? advance.remainingBalance 
        : Math.max(0, advance.amount - (advance.amountPaid || 0));

    if (currentRemaining <= 0) {
        res.status(400);
        throw new Error('This advance is already fully repaid');
    }

    const repayAmt = Number(amount) || advance.installmentAmount || currentRemaining;
    if (repayAmt <= 0) {
        res.status(400);
        throw new Error('Invalid repayment amount');
    }

    const actualRepaid = Math.min(repayAmt, currentRemaining);
    const newAmountPaid = (advance.amountPaid || 0) + actualRepaid;
    const nextInstallmentNum = (advance.installmentsPaid || 0) + 1;

    advance.amountPaid = +newAmountPaid.toFixed(2);
    advance.installmentsPaid = nextInstallmentNum;
    advance.remainingBalance = Math.max(0, +(advance.amount - advance.amountPaid).toFixed(2));
    if (advance.remainingBalance === 0) {
        advance.isDeducted = true;
    }

    advance.repayments = advance.repayments || [];
    advance.repayments.push({
        date: date ? new Date(date) : new Date(),
        amount: actualRepaid,
        installmentNumber: nextInstallmentNum,
        notes: notes || `Installment ${nextInstallmentNum} repayment`,
        recordedBy: req.user._id,
    });

    await advance.save();

    res.json({ success: true, data: advance });
});

export const getSalaryAdvances = asyncHandler(async (req, res) => {
    const { employeeId } = req.params;
    const filter = {};

    if (req.user?.role === 'employee') {
        const linkedEmp = await Employee.findOne({ userId: req.user._id });
        if (!linkedEmp) {
            return res.json({ success: true, data: [] });
        }
        filter.employeeId = linkedEmp._id;
    } else {
        if (employeeId) filter.employeeId = employeeId;
        else if (req.query.employeeId) filter.employeeId = req.query.employeeId;
    }
    if (req.query.status) filter.status = req.query.status;

    const rawAdvances = await SalaryAdvance.find(filter)
        .populate('employeeId', 'firstName lastName employeeCode departmentId basicSalary labourRate paymentType status')
        .populate('approvedBy', 'firstName lastName')
        .populate('rejectedBy', 'firstName lastName')
        .sort({ date: -1 });

    const advances = rawAdvances.map(adv => {
        const doc = adv.toObject();
        const numInstallments = Math.max(1, doc.numberOfInstallments || 1);
        const installmentAmt = doc.installmentAmount || Number((doc.amount / numInstallments).toFixed(2));
        const amountPaid = doc.amountPaid !== undefined ? doc.amountPaid : (doc.isDeducted ? doc.amount : 0);
        const installmentsPaid = doc.installmentsPaid !== undefined ? doc.installmentsPaid : (doc.isDeducted ? numInstallments : 0);
        const remainingBalance = doc.remainingBalance !== undefined ? doc.remainingBalance : Math.max(0, doc.amount - amountPaid);
        return {
            ...doc,
            numberOfInstallments: numInstallments,
            installmentAmount: installmentAmt,
            installmentsPaid,
            amountPaid,
            remainingBalance,
            repayments: doc.repayments || []
        };
    });

    res.json({ success: true, data: advances });
});

/**
 * @desc    Get real-time advance management overview with worked days, accrued salary, max advance, and ledgers
 * @route   GET /api/hr/advances/earned-wage-overview
 * @access  Private (hr.employees.view)
 */
export const getAdvanceManagementOverview = asyncHandler(async (req, res) => {
    const { year, month, departmentId } = req.query;

    const now = new Date();
    const selYear = Number(year) || now.getFullYear();
    const selMonth = Number(month) || (now.getMonth() + 1);

    const pad = (n) => String(n).padStart(2, '0');
    const startStr = `${selYear}-${pad(selMonth)}-01`;
    const lastDayNum = new Date(selYear, selMonth, 0).getDate();
    const endStr = `${selYear}-${pad(selMonth)}-${pad(lastDayNum)}`;

    const startObj = new Date(`${startStr}T00:00:00.000Z`);
    const endObj = new Date(`${endStr}T23:59:59.999Z`);

    // 1. Fetch non-deleted employees
    const empFilter = { deletedAt: null };
    if (departmentId && departmentId !== 'all') {
        empFilter.departmentId = departmentId;
    }
    const employees = await Employee.find(empFilter)
        .populate('departmentId', 'name code')
        .populate('designationId', 'name code')
        .sort({ status: 1, firstName: 1, lastName: 1 });

    const empIds = employees.map(e => e._id);

    // 1b. Employees with a saved salary date range use their own range instead of the calendar month.
    //     This month's view opens the range that is still unpaid (next month's range once it is paid),
    //     exactly like the Manual paysheet; any other month shows the range that starts in that month.
    const today = slTodayStr();
    const isCurrentMonthView = today.slice(0, 7) === startStr.slice(0, 7);
    const empRangeMap = new Map(); // empId -> { start, end, startDay, description }
    await Promise.all(employees.map(async (emp) => {
        const sd = normalizeCycleStartDay(emp.salaryCycleStartDay);
        if (!sd) return;
        const ed = normalizeCycleEndDay(emp.salaryCycleEndDay);
        let range;
        if (isCurrentMonthView) {
            const info = await getEmployeeSalaryCycleInfo(emp, today);
            range = info.openCycle;
        } else {
            range = cycleStartingInMonth(sd, selYear, selMonth, ed);
        }
        if (range) empRangeMap.set(String(emp._id), { ...range, startDay: sd, endDay: ed, description: describeCycle(sd, ed) });
    }));
    let queryStartStr = startStr;
    let queryEndStr = endStr;
    empRangeMap.forEach(r => {
        if (r.start < queryStartStr) queryStartStr = r.start;
        if (r.end > queryEndStr) queryEndStr = r.end;
    });
    const qStartObj = new Date(`${queryStartStr}T00:00:00.000Z`);
    const qEndObj = new Date(`${queryEndStr}T23:59:59.999Z`);
    qStartObj.setUTCDate(qStartObj.getUTCDate() - 1); // advances saved just before midnight UTC
    const rangeOf = (emp) => empRangeMap.get(String(emp._id)) || { start: startStr, end: endStr };
    const dayOfAtt = (att) => att.dateString || slDateStr(att.date);
    const dayOfAdv = (adv) => slDateStr(adv.date || adv.createdAt);

    // 2. Fetch Attendances in date range
    const attendances = await Attendance.find({
        employeeId: { $in: empIds },
        $or: [
            { dateString: { $gte: queryStartStr, $lte: queryEndStr } },
            { date: { $gte: qStartObj, $lte: qEndObj } }
        ]
    });

    // 3. Fetch Salary Advances in date range (and all-time)
    const [periodAdvances, allTimeAdvances] = await Promise.all([
        SalaryAdvance.find({
            employeeId: { $in: empIds },
            status: { $ne: 'rejected' },
            $or: [
                { date: { $gte: qStartObj, $lte: qEndObj } },
                { createdAt: { $gte: qStartObj, $lte: qEndObj } }
            ]
        }).populate('approvedBy', 'firstName lastName')
          .populate('createdBy', 'firstName lastName')
          .sort({ date: -1 }),
        SalaryAdvance.find({
            employeeId: { $in: empIds },
            status: { $ne: 'rejected' }
        }).populate('approvedBy', 'firstName lastName')
          .populate('createdBy', 'firstName lastName')
          .sort({ date: -1 })
    ]);

    // Group Attendances by employeeId
    const attMap = new Map();
    attendances.forEach(att => {
        const idStr = String(att.employeeId);
        const r = empRangeMap.get(idStr) || { start: startStr, end: endStr };
        const d = dayOfAtt(att);
        if (!d || d < r.start || d > r.end) return;
        if (!attMap.has(idStr)) attMap.set(idStr, []);
        attMap.get(idStr).push(att);
    });

    // Group Period Advances by employeeId
    const advMap = new Map();
    periodAdvances.forEach(adv => {
        const idStr = String(adv.employeeId);
        const r = empRangeMap.get(idStr) || { start: startStr, end: endStr };
        const d = dayOfAdv(adv);
        if (!d || d < r.start || d > r.end) return;
        if (!advMap.has(idStr)) advMap.set(idStr, []);
        advMap.get(idStr).push(adv);
    });

    // Group All-Time Advances by employeeId
    const allAdvMap = new Map();
    allTimeAdvances.forEach(adv => {
        const idStr = String(adv.employeeId);
        if (!allAdvMap.has(idStr)) allAdvMap.set(idStr, []);
        allAdvMap.get(idStr).push(adv);
    });

    // Aggregate summary counters
    let overallDaysWorked = 0;
    let overallMinutesWorked = 0;
    let overallAccruedEarnings = 0;
    let overallAdvancesIssued = 0;
    let overallAvailableAdvance = 0;

    const rows = employees.map(emp => {
        const empIdStr = String(emp._id);
        const empAtts = attMap.get(empIdStr) || [];
        const empPeriodAdvs = advMap.get(empIdStr) || [];
        const empAllAdvs = allAdvMap.get(empIdStr) || [];

        const isEmpActive = (emp.status === 'active') && (emp.isActive !== false);
        const empRange = rangeOf(emp);
        const empCycle = empRangeMap.get(empIdStr) || null;
        const empPeriodDays = Math.max(1, slDateRange(empRange.start, empRange.end).length);

        // Count worked days and hours
        let daysWorked = 0;
        let minutesWorked = 0;
        let accruedDaySalaryTotal = 0;
        let totalDeductions = 0;

        if (isEmpActive) {
            empAtts.forEach(att => {
            const isPresent = att.isTicked !== undefined ? att.isTicked : (att.status === 'present');
            if (isPresent) {
                daysWorked++;
                minutesWorked += hoursToMinutes(att.payableHours || 0);
                const dSal = att.daySalary !== undefined ? att.daySalary : 0;
                accruedDaySalaryTotal += dSal;
            }
            if (att.dailyDeduction < 0) {
                totalDeductions += Math.abs(att.dailyDeduction);
            }
        });
        }

        // Determine rates & accrued gross earnings
        const hourlyRate = emp.hourlyRate || emp.labourRate || 260;
        const isMonthly = emp.paymentType === 'monthly';
        const monthlySalary = Number(emp.monthlySalary || emp.basicSalary || 0);

        let accruedGross = 0;
        if (isEmpActive) {
            if (isMonthly && monthlySalary > 0) {
                const dailyRate = monthlySalary / empPeriodDays;
                accruedGross = Number((dailyRate * daysWorked).toFixed(2));
            } else {
                if (accruedDaySalaryTotal > 0) {
                    accruedGross = Number(accruedDaySalaryTotal.toFixed(2));
                } else {
                    accruedGross = payForMinutes(minutesWorked, hourlyRate);
                }
            }
        }

        const netAccrued = isEmpActive ? Math.max(0, Number((accruedGross - totalDeductions).toFixed(2))) : 0;

        // Advances taken in this period
        const periodAdvancesTotal = isEmpActive ? empPeriodAdvs.reduce((sum, a) => sum + (Number(a.amount) || 0), 0) : 0;
        
        // Available advance to give (remaining unwithdrawn earned wage)
        const availableAdvance = isEmpActive ? Math.max(0, Number((netAccrued - periodAdvancesTotal).toFixed(2))) : 0;

        // All-time advances metrics
        const allTimeTotal = empAllAdvs.reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
        const allTimeRemaining = empAllAdvs.reduce((sum, a) => sum + (Number(a.remainingBalance !== undefined ? a.remainingBalance : (a.isDeducted ? 0 : a.amount)) || 0), 0);

        if (isEmpActive) {
            overallDaysWorked += daysWorked;
            overallMinutesWorked += minutesWorked;
            overallAccruedEarnings += netAccrued;
            overallAdvancesIssued += periodAdvancesTotal;
            overallAvailableAdvance += availableAdvance;
        }

        return {
            employee: {
                _id: emp._id,
                fullName: emp.fullName || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Employee',
                firstName: emp.firstName,
                lastName: emp.lastName,
                employeeCode: emp.employeeCode || emp.payrollNumber || 'EMP',
                payrollNumber: emp.payrollNumber,
                phone: emp.phone || emp.mobile,
                email: emp.email,
                department: emp.departmentId?.name || 'Operations',
                departmentId: emp.departmentId?._id,
                designation: emp.designationId?.name || 'Staff',
                status: emp.status || 'active',
                paymentType: emp.paymentType || 'hourly',
                hourlyRate: hourlyRate,
                monthlySalary: monthlySalary,
                minimumSalary: emp.minimumSalary || 0,
            },
            period: {
                year: selYear,
                month: selMonth,
                startDate: empRange.start,
                endDate: empRange.end,
                lastDayNum: empPeriodDays,
                isSalaryRange: Boolean(empCycle),
            },
            salaryCycle: empCycle ? {
                startDay: empCycle.startDay,
                description: empCycle.description,
                start: empCycle.start,
                end: empCycle.end,
            } : null,
            work: {
                daysWorked,
                hoursWorked: minutesToHours(minutesWorked),
                minutesWorked,
                hoursWorkedText: formatMinutesHM(minutesWorked),
                totalDeductions: Number(totalDeductions.toFixed(2)),
            },
            earnings: {
                accruedGross,
                netAccrued,
            },
            advances: {
                periodAdvancesTotal,
                availableAdvance,
                maxEligibleAdvance: availableAdvance,
                allTimeTotal,
                allTimeRemaining,
                periodCount: empPeriodAdvs.length,
            },
            ledger: empAllAdvs.map(a => ({
                _id: a._id,
                date: a.date || a.createdAt,
                amount: a.amount,
                status: a.status,
                reason: a.reason,
                remainingBalance: a.remainingBalance,
                isDeducted: a.isDeducted,
                approvedBy: a.approvedBy ? `${a.approvedBy.firstName || ''} ${a.approvedBy.lastName || ''}`.trim() : null,
                createdAt: a.createdAt,
            }))
        };
    });

    res.json({
        success: true,
        period: {
            year: selYear,
            month: selMonth,
            startDate: startStr,
            endDate: endStr,
        },
        summary: {
            totalEmployees: employees.length,
            activeEmployees: employees.filter(e => e.status === 'active').length,
            overallDaysWorked,
            overallHoursWorked: minutesToHours(overallMinutesWorked),
            overallMinutesWorked,
            overallHoursWorkedText: formatMinutesHM(overallMinutesWorked),
            overallAccruedEarnings: Number(overallAccruedEarnings.toFixed(2)),
            overallAdvancesIssued: Number(overallAdvancesIssued.toFixed(2)),
            overallAvailableAdvance: Number(overallAvailableAdvance.toFixed(2)),
        },
        data: rows
    });
});

/**
 * @desc    Get detailed advance summary for an employee (total advances, available advance, % of salary, and history)
 * @route   GET /api/hr/employees/:id/advance-summary
 * @access  Private (hr.employees.view)
 */
export const getEmployeeAdvanceSummary = asyncHandler(async (req, res) => {
    const { id } = req.params;

    const employee = await Employee.findById(id).populate('departmentId', 'name');
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    // Determine estimated base monthly salary
    let baseMonthlySalary = 0;
    if (employee.basicSalary && employee.basicSalary > 0) {
        baseMonthlySalary = employee.basicSalary;
    } else if (employee.hourlyRate && employee.hourlyRate > 0) {
        baseMonthlySalary = employee.hourlyRate * 200;
    } else if (employee.labourRate && employee.labourRate > 0) {
        baseMonthlySalary = employee.paymentType === 'per_day' ? employee.labourRate * 26 : employee.labourRate * 200;
    } else {
        baseMonthlySalary = 50000; // standard baseline
    }

    // Fetch all advances for this employee
    const rawHistory = await SalaryAdvance.find({ employeeId: id })
        .populate('approvedBy', 'firstName lastName')
        .populate('rejectedBy', 'firstName lastName')
        .sort({ date: -1, createdAt: -1 });

    const history = rawHistory.map(adv => {
        const doc = adv.toObject();
        const numInstallments = Math.max(1, doc.numberOfInstallments || 1);
        const installmentAmt = doc.installmentAmount || Number((doc.amount / numInstallments).toFixed(2));
        const amountPaid = doc.amountPaid !== undefined ? doc.amountPaid : (doc.isDeducted ? doc.amount : 0);
        const installmentsPaid = doc.installmentsPaid !== undefined ? doc.installmentsPaid : (doc.isDeducted ? numInstallments : 0);
        const remainingBalance = doc.remainingBalance !== undefined ? doc.remainingBalance : Math.max(0, doc.amount - amountPaid);
        return {
            ...doc,
            numberOfInstallments: numInstallments,
            installmentAmount: installmentAmt,
            installmentsPaid,
            amountPaid,
            remainingBalance,
            repayments: doc.repayments || []
        };
    });

    // Active advances: approved, with remaining balance > 0
    const activeAdvances = history.filter(a => a.status === 'approved' && (!a.isDeducted || a.remainingBalance > 0));
    const totalApprovedAdvance = activeAdvances.reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
    const totalRemainingBalance = activeAdvances.reduce((sum, a) => sum + (Number(a.remainingBalance) || 0), 0);
    const totalRepaidAmount = history.filter(a => a.status === 'approved').reduce((sum, a) => sum + (Number(a.amountPaid) || 0), 0);
    const totalAllAdvancesTaken = history.filter(a => a.status === 'approved').reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
    const pendingAdvanceAmount = history.filter(a => a.status === 'pending').reduce((sum, a) => sum + (Number(a.amount) || 0), 0);

    const isEmpActive = (employee.status === 'active') && (employee.isActive !== false);
    // Limit is 60% of monthly base salary
    const maxAdvanceLimit = isEmpActive ? +(baseMonthlySalary * 0.60).toFixed(2) : 0;
    const advancePercentage = (isEmpActive && baseMonthlySalary > 0) ? +((totalRemainingBalance / baseMonthlySalary) * 100).toFixed(1) : 0;
    const availableAdvance = isEmpActive ? Math.max(0, +(maxAdvanceLimit - totalRemainingBalance).toFixed(2)) : 0;

    res.json({
        success: true,
        data: {
            employee: {
                _id: employee._id,
                fullName: employee.fullName || `${employee.firstName} ${employee.lastName}`,
                employeeCode: employee.employeeCode,
                department: employee.departmentId?.name || '',
                basicSalary: employee.basicSalary || 0,
                hourlyRate: employee.hourlyRate || employee.basicWageRate || 260,
                baseMonthlySalary: +baseMonthlySalary.toFixed(2),
            },
            baseMonthlySalary: +baseMonthlySalary.toFixed(2),
            maxAdvanceLimit,
            maxAdvancePercentage: 60,
            totalApprovedAdvance: +totalApprovedAdvance.toFixed(2),
            totalAllAdvancesTaken: +totalAllAdvancesTaken.toFixed(2),
            totalRepaidAmount: +totalRepaidAmount.toFixed(2),
            totalRemainingBalance: +totalRemainingBalance.toFixed(2),
            pendingAdvanceAmount: +pendingAdvanceAmount.toFixed(2),
            advancePercentage,
            availableAdvance,
            history
        }
    });
});

export const paySalaryAdvance = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { method, bankAccountId, notes, transactionReference } = req.body;

    const advance = await SalaryAdvance.findById(id);
    if (!advance) {
        res.status(404);
        throw new Error('Salary advance request not found');
    }

    if (advance.status !== 'approved') {
        res.status(400);
        throw new Error('Only approved advances can be paid');
    }

    if (advance.isDeducted) {
        res.status(400);
        throw new Error('This advance has already been paid and deducted');
    }

    const emp = await Employee.findById(advance.employeeId);
    if (!emp) {
        res.status(404);
        throw new Error('Employee not found');
    }

    // Import Payment and BankAccount models
    const Payment = (await import('../models/Payment.js')).default;
    const BankAccount = (await import('../models/BankAccount.js')).default;

    // Clean up bankAccountId - convert empty string to undefined
    const cleanBankAccountId = bankAccountId && bankAccountId.trim() !== '' ? bankAccountId : undefined;

    // Update bank account balance if provided
    if (cleanBankAccountId) {
        const bankAccount = await BankAccount.findById(cleanBankAccountId);
        if (!bankAccount) throw new Error('Bank account not found');

        bankAccount.balance = +(bankAccount.balance - Number(advance.amount)).toFixed(2);
        await bankAccount.save();
    }

    // Create payment voucher
    const payment = await Payment.create({
        direction: 'paid',
        voucherType: 'salary_advance',
        voucherCategory: 'salary_advance',
        employeeId: advance.employeeId,
        partyName: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.employeeCode || 'Employee',
        bankAccountId: cleanBankAccountId,
        amount: advance.amount,
        method: method || 'cash',
        notes: notes || `Salary advance payment for ${emp.firstName} ${emp.lastName}`,
        transactionReference,
        receivedBy: req.user._id,
        createdBy: req.user._id,
    });

    // Update advance record
    advance.isDeducted = true;
    advance.paymentId = payment._id;
    advance.paidAt = new Date();
    await advance.save();

    const populatedPayment = await Payment.findById(payment._id)
        .populate('employeeId', 'firstName lastName employeeCode')
        .populate('bankAccountId', 'bankName accountNumber accountName');

    res.json({ success: true, data: { advance, payment: populatedPayment } });
});

export const getMyAdvanceLedger = asyncHandler(async (req, res) => {
    let targetEmployeeId = req.query.employeeId || req.params.employeeId;

    if (req.user?.role === 'employee' || !targetEmployeeId) {
        const linkedEmp = await Employee.findOne({ userId: req.user._id });
        if (!linkedEmp) {
            res.status(404);
            throw new Error('Employee profile not found for this user');
        }
        targetEmployeeId = linkedEmp._id;
    }

    const emp = await Employee.findById(targetEmployeeId)
        .populate('departmentId', 'name')
        .populate('designationId', 'name');

    if (!emp) {
        res.status(404);
        throw new Error('Employee not found');
    }

    const advances = await SalaryAdvance.find({ employeeId: targetEmployeeId })
        .populate('approvedBy', 'firstName lastName')
        .populate('rejectedBy', 'firstName lastName')
        .populate('deductedPayrollId', 'periodMonth periodYear status')
        .sort({ date: 1, createdAt: 1 });

    let totalRequested = 0;
    let totalApproved = 0;
    let totalPending = 0;
    let totalRejected = 0;
    let totalDeducted = 0;
    let runningBalance = 0;

    const ledgerEntries = [];

    advances.forEach((adv) => {
        const amt = adv.amount || 0;
        totalRequested += amt;

        if (adv.status === 'pending') {
            totalPending += amt;
            ledgerEntries.push({
                _id: adv._id,
                date: adv.date,
                type: 'request',
                description: `Requested Salary Advance (${adv.advanceType === 'percentage' ? adv.requestedPercentage + '%' : 'LKR ' + amt.toLocaleString()}) - ${adv.reason || 'No reason'}`,
                amount: amt,
                deduction: 0,
                status: 'pending',
                runningBalance: runningBalance,
            });
        } else if (adv.status === 'rejected') {
            totalRejected += amt;
            ledgerEntries.push({
                _id: adv._id,
                date: adv.date,
                type: 'rejected',
                description: `Advance Request Rejected (${adv.rejectedReason || 'Declined by Admin'})`,
                amount: amt,
                deduction: 0,
                status: 'rejected',
                runningBalance: runningBalance,
            });
        } else if (adv.status === 'approved') {
            totalApproved += amt;
            runningBalance += amt;

            ledgerEntries.push({
                _id: adv._id,
                date: adv.date,
                type: 'advance_issued',
                description: `Salary Advance Approved (${adv.advanceType === 'percentage' ? adv.requestedPercentage + '%' : 'LKR ' + amt.toLocaleString()})`,
                amount: amt,
                deduction: 0,
                status: adv.isDeducted ? 'approved' : 'active',
                runningBalance: runningBalance,
            });

            if (adv.isDeducted) {
                totalDeducted += amt;
                runningBalance -= amt;
                const monthName = adv.deductedPayrollId?.periodMonth
                    ? new Date(2000, adv.deductedPayrollId.periodMonth - 1, 1).toLocaleString('en-US', { month: 'short' })
                    : '';
                const periodLabel = adv.deductedPayrollId
                    ? `${monthName} ${adv.deductedPayrollId.periodYear}`
                    : 'Payroll';

                ledgerEntries.push({
                    _id: `${adv._id}-deduction`,
                    date: adv.updatedAt || adv.date,
                    type: 'payroll_deduction',
                    description: `Payroll Deduction Recovery (${periodLabel})`,
                    amount: 0,
                    deduction: amt,
                    status: 'deducted',
                    runningBalance: runningBalance,
                });
            }
        }
    });

    const outstandingBalance = Math.max(0, runningBalance);

    res.json({
        success: true,
        data: {
            employee: {
                id: emp._id,
                employeeCode: emp.employeeCode,
                fullName: `${emp.firstName} ${emp.lastName}`,
                department: emp.departmentId?.name || '',
                designation: emp.designationId?.name || '',
                basicSalary: emp.basicSalary || (emp.labourRate ? (emp.paymentType === 'per_day' ? emp.labourRate * 26 : emp.labourRate * 200) : 0),
            },
            summary: {
                totalRequested,
                totalApproved,
                totalPending,
                totalRejected,
                totalDeducted,
                outstandingBalance,
            },
            ledger: ledgerEntries.reverse(),
            advances,
        }
    });
});

/**
 * Get ongoing salary period information for advance request
 * This provides the current salary period details including:
 * - Current ongoing salary period (month/year)
 * - Maximum advance amount for that period
 * - Already taken advances for that period
 * - Remaining available advance amount
 */
export const getOngoingSalaryPeriodInfo = asyncHandler(async (req, res) => {
    let targetEmployeeId = req.query.employeeId || req.params.employeeId;

    if (req.user?.role === 'employee' || !targetEmployeeId) {
        const linkedEmp = await Employee.findOne({ userId: req.user._id });
        if (!linkedEmp) {
            res.status(404);
            throw new Error('Employee profile not found for this user');
        }
        targetEmployeeId = linkedEmp._id;
    }

    const emp = await Employee.findById(targetEmployeeId);
    if (!emp) {
        res.status(404);
        throw new Error('Employee not found');
    }

    // Import Payroll model to check existing payroll periods
    const Payroll = (await import('../models/Payroll.js')).default;
    const Settings = (await import('../models/Settings.js')).default;

    // Get current date and determine ongoing salary period
    const now = new Date();
    const currentMonth = now.getMonth() + 1; // 1-12
    const currentYear = now.getFullYear();

    // Get settings to determine payment day
    const settings = await Settings.findOne();
    const paymentDay = settings?.salaryPaymentDay || 25;

    // Determine ongoing salary period
    // If current day is before payment day, ongoing period is current month
    // If current day is after payment day, ongoing period is next month
    let ongoingMonth, ongoingYear;
    
    if (now.getDate() < paymentDay) {
        ongoingMonth = currentMonth;
        ongoingYear = currentYear;
    } else {
        if (currentMonth === 12) {
            ongoingMonth = 1;
            ongoingYear = currentYear + 1;
        } else {
            ongoingMonth = currentMonth + 1;
            ongoingYear = currentYear;
        }
    }

    // Calculate period dates
    const periodStartDate = new Date(ongoingYear, ongoingMonth - 1, 1);
    const periodEndDate = new Date(ongoingYear, ongoingMonth, 0, 23, 59, 59, 999);

    // Get employee's basic salary for the period
    // For daily/hourly workers, calculate based on their rate
    let ongoingSalary = emp.basicSalary || 0;
    
    // If employee has labourRate (daily/hourly worker), calculate monthly equivalent
    if (emp.labourRate && emp.labourRate > 0) {
        if (emp.paymentType === 'per_day') {
            ongoingSalary = emp.labourRate * 26; // Assume 26 working days per month
        } else if (emp.paymentType === 'per_hour') {
            ongoingSalary = emp.labourRate * 200; // Assume 200 working hours per month
        }
    }

    // Maximum advance percentage (default 60%)
    const maxAdvancePercentage = 60;
    const maxAdvanceAmount = (ongoingSalary * maxAdvancePercentage) / 100;

    // Get already taken advances for this period
    const existingAdvances = await SalaryAdvance.find({
        employeeId: targetEmployeeId,
        status: { $in: ['approved', 'pending'] },
        date: { $gte: periodStartDate, $lte: periodEndDate }
    });

    const alreadyTakenAdvance = existingAdvances.reduce((sum, adv) => sum + (adv.amount || 0), 0);

    // Calculate remaining available advance
    const remainingAdvanceAmount = Math.max(0, maxAdvanceAmount - alreadyTakenAdvance);

    // Get month name for display
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];
    const monthName = monthNames[ongoingMonth - 1];

    res.json({
        success: true,
        data: {
            employee: {
                id: emp._id,
                employeeCode: emp.employeeCode,
                fullName: emp.fullName || `${emp.firstName} ${emp.lastName}`,
                basicSalary: ongoingSalary,
                paymentType: emp.paymentType || 'monthly',
                labourRate: emp.labourRate || 0,
            },
            salaryPeriod: {
                month: ongoingMonth,
                year: ongoingYear,
                monthName: monthName,
                startDate: periodStartDate,
                endDate: periodEndDate,
                displayPeriod: `${monthName} ${ongoingYear}`
            },
            advanceLimits: {
                ongoingSalary: ongoingSalary,
                maxAdvancePercentage: maxAdvancePercentage,
                maxAdvanceAmount: maxAdvanceAmount,
                alreadyTakenAdvance: alreadyTakenAdvance,
                remainingAdvanceAmount: remainingAdvanceAmount,
                advancesCount: existingAdvances.length
            }
        }
    });
});

export const getEmployeePaymentSheet = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { startDate, endDate } = req.query;

    const employee = await Employee.findById(id);
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    const start = new Date(startDate || new Date(new Date().setDate(new Date().getDate() - 30)));
    const end = new Date(endDate || new Date());
    end.setHours(23, 59, 59, 999);

    // Fetch attendance records and advances
    const [attendanceLogs, advances] = await Promise.all([
        Attendance.find({
            employeeId: id,
            date: { $gte: start, $lte: end },
            status: { $in: ['present', 'late', 'half_day'] }
        }).sort({ date: 1 }),
        SalaryAdvance.find({
            employeeId: id,
            date: { $gte: start, $lte: end },
            status: 'approved'
        }).sort({ date: 1 })
    ]);

    const hourlyRate = employee.hourlyRate || employee.labourRate || 260;
    const empName = employee.fullName || `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.displayName || 'Employee';

    // Create a date-wise mapping
    const rows = [];
    const dateMap = {};

    // Standard loop day by day
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const dateStr = d.toLocaleDateString('en-GB'); // dd/mm/yyyy
        dateMap[dateStr] = {
            date: dateStr,
            inTime: '—',
            outTime: '—',
            hours: '00:00:00',
            hoursDecimal: 0,
            daySalary: 0,
            advance: 0
        };
    }

    // Populate attendance logs
    attendanceLogs.forEach(log => {
        const dateStr = new Date(log.date).toLocaleDateString('en-GB');
        if (dateMap[dateStr]) {
            let inStr = '—';
            let outStr = '—';
            let workedHrs = 0;
            let durationStr = '00:00:00';

            if (log.checkInTime && log.checkOutTime) {
                const inDate = new Date(log.checkInTime);
                const outDate = new Date(log.checkOutTime);
                
                inStr = inDate.toTimeString().split(' ')[0]; // HH:MM:SS
                outStr = outDate.toTimeString().split(' ')[0]; // HH:MM:SS
                
                const diffMs = outDate - inDate;
                const totalSec = Math.max(0, Math.floor(diffMs / 1000));
                
                const hrs = Math.floor(totalSec / 3600);
                const mins = Math.floor((totalSec % 3600) / 60);
                // Real time in whole hours + minutes (seconds are dropped so pay matches the time shown)
                durationStr = `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:00`;
                workedHrs = minutesToHours(Math.floor(totalSec / 60));
            }

            dateMap[dateStr].inTime = inStr;
            dateMap[dateStr].outTime = outStr;
            dateMap[dateStr].hours = durationStr;
            dateMap[dateStr].hoursDecimal = workedHrs;
            dateMap[dateStr].daySalary = payForHours(workedHrs, hourlyRate);
        }
    });

    // Populate advances
    advances.forEach(adv => {
        const dateStr = new Date(adv.date).toLocaleDateString('en-GB');
        if (dateMap[dateStr]) {
            dateMap[dateStr].advance = adv.amount;
        }
    });

    // Convert dateMap to sorted list
    const sortedDates = Object.keys(dateMap).sort((a, b) => {
        const [dayA, monthA, yearA] = a.split('/').map(Number);
        const [dayB, monthB, yearB] = b.split('/').map(Number);
        return new Date(yearA, monthA - 1, dayA) - new Date(yearB, monthB - 1, dayB);
    });

    const paymentRows = sortedDates.map(dateKey => dateMap[dateKey]);

    // Totals
    const totalSalary = paymentRows.reduce((sum, r) => sum + r.daySalary, 0);
    const totalAdvances = paymentRows.reduce((sum, r) => sum + r.advance, 0);
    const netSalary = totalSalary - totalAdvances;

    const minSalary = Number(employee.minimumSalary || employee.basicSalary || 0);
    const earnedTotal = +totalSalary.toFixed(2);
    let basicSalary = earnedTotal;
    let otCommission = 0;
    if (minSalary > 0) {
        if (earnedTotal > minSalary) {
            basicSalary = minSalary;
            otCommission = +(earnedTotal - minSalary).toFixed(2);
        } else {
            basicSalary = earnedTotal;
            otCommission = 0;
        }
    }

    res.json({
        success: true,
        data: {
            employee: {
                id: employee._id,
                code: employee.employeeCode,
                name: empName,
                hourlyRate: hourlyRate,
                minimumSalary: minSalary
            },
            startDate: start.toLocaleDateString('en-GB'),
            endDate: end.toLocaleDateString('en-GB'),
            rows: paymentRows,
            totalSalary: earnedTotal,
            basicSalary: +basicSalary.toFixed(2),
            otCommission: +otCommission.toFixed(2),
            minimumSalary: minSalary,
            totalAdvances: +totalAdvances.toFixed(2),
            netSalary: +netSalary.toFixed(2)
        }
    });
});

/**
 * @desc    Send payment sheet summary via SMS to employee
 * @route   POST /api/hr/employees/:id/payment-sheet/send-sms
 * @access  Private (hr.employees.view)
 */
export const sendPaymentSheetLinkSms = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { phone, startDate, endDate, customMessage } = req.body;

    if (!phone || !phone.trim()) {
        res.status(400);
        throw new Error('Phone number is required');
    }

    const employee = await Employee.findById(id);
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    const start = new Date(startDate || new Date(new Date().setDate(new Date().getDate() - 30)));
    const end = new Date(endDate || new Date());
    end.setHours(23, 59, 59, 999);

    // Fetch attendance records and advances
    const [attendanceLogs, advances] = await Promise.all([
        Attendance.find({
            employeeId: id,
            date: { $gte: start, $lte: end },
            status: { $in: ['present', 'late', 'half_day'] }
        }).sort({ date: 1 }),
        SalaryAdvance.find({
            employeeId: id,
            date: { $gte: start, $lte: end },
            status: 'approved'
        }).sort({ date: 1 })
    ]);

    const hourlyRate = employee.hourlyRate || employee.labourRate || 260;
    const empName = employee.fullName || `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.displayName || 'Employee';

    // Create a date-wise mapping
    const dateMap = {};

    // Standard loop day by day
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const dateStr = d.toLocaleDateString('en-GB');
        dateMap[dateStr] = {
            date: dateStr,
            inTime: '—',
            outTime: '—',
            hours: '00:00:00',
            hoursDecimal: 0,
            daySalary: 0,
            advance: 0
        };
    }

    // Populate attendance logs
    attendanceLogs.forEach(log => {
        const dateStr = new Date(log.date).toLocaleDateString('en-GB');
        if (dateMap[dateStr]) {
            let inStr = '—';
            let outStr = '—';
            let workedHrs = 0;
            let durationStr = '00:00:00';

            if (log.checkInTime && log.checkOutTime) {
                const inDate = new Date(log.checkInTime);
                const outDate = new Date(log.checkOutTime);
                
                inStr = inDate.toTimeString().split(' ')[0];
                outStr = outDate.toTimeString().split(' ')[0];
                
                const diffMs = outDate - inDate;
                const totalSec = Math.max(0, Math.floor(diffMs / 1000));
                
                const hrs = Math.floor(totalSec / 3600);
                const mins = Math.floor((totalSec % 3600) / 60);
                // Real time in whole hours + minutes (seconds are dropped so pay matches the time shown)
                durationStr = `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:00`;
                workedHrs = minutesToHours(Math.floor(totalSec / 60));
            }

            dateMap[dateStr].inTime = inStr;
            dateMap[dateStr].outTime = outStr;
            dateMap[dateStr].hours = durationStr;
            dateMap[dateStr].hoursDecimal = workedHrs;
            dateMap[dateStr].daySalary = payForHours(workedHrs, hourlyRate);
        }
    });

    // Populate advances
    advances.forEach(adv => {
        const dateStr = new Date(adv.date).toLocaleDateString('en-GB');
        if (dateMap[dateStr]) {
            dateMap[dateStr].advance = adv.amount;
        }
    });

    // Calculate totals
    const paymentRows = Object.values(dateMap);
    const totalSalary = paymentRows.reduce((sum, r) => sum + r.daySalary, 0);
    const totalAdvances = paymentRows.reduce((sum, r) => sum + r.advance, 0);
    const netSalary = totalSalary - totalAdvances;

    // Get host origin from request headers
    const hostOrigin = `${req.protocol}://${req.get('host')}`;

    // Send SMS
    const result = await sendPaymentSheetSms(
        {
            employeeName: empName,
            employeeCode: employee.employeeCode,
            totalSalary: +totalSalary.toFixed(2),
            totalAdvances: +totalAdvances.toFixed(2),
            netSalary: +netSalary.toFixed(2)
        },
        phone,
        start.toLocaleDateString('en-GB'),
        end.toLocaleDateString('en-GB'),
        hostOrigin,
        customMessage
    );

    res.json({
        success: result.success,
        message: result.success ? 'Payment sheet summary sent via SMS successfully' : 'Failed to send payment sheet SMS',
        status: result.status
    });
});

// ============================================================
// PUBLIC PAYSLIP ACCESS
// ============================================================

export const getPublicPayslip = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { startDate, endDate } = req.query;

    const employee = await Employee.findById(id);
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    const start = new Date(startDate || new Date(new Date().setDate(new Date().getDate() - 30)));
    const end = new Date(endDate || new Date());
    end.setHours(23, 59, 59, 999);

    // Fetch attendance records and advances
    const [attendanceLogs, advances] = await Promise.all([
        Attendance.find({
            employeeId: id,
            date: { $gte: start, $lte: end },
            status: { $in: ['present', 'late', 'half_day'] }
        }).sort({ date: 1 }),
        SalaryAdvance.find({
            employeeId: id,
            date: { $gte: start, $lte: end },
            status: 'approved'
        }).sort({ date: 1 })
    ]);

    const hourlyRate = employee.hourlyRate || employee.labourRate || 260;
    const empName = employee.fullName || `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.displayName || 'Employee';

    // Create a date-wise mapping
    const rows = [];
    const dateMap = {};

    // Standard loop day by day
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const dateStr = d.toLocaleDateString('en-GB'); // dd/mm/yyyy
        dateMap[dateStr] = {
            date: dateStr,
            inTime: '—',
            outTime: '—',
            hours: '00:00:00',
            hoursDecimal: 0,
            daySalary: 0,
            advance: 0
        };
    }

    // Populate attendance logs
    attendanceLogs.forEach(log => {
        const dateStr = new Date(log.date).toLocaleDateString('en-GB');
        if (dateMap[dateStr]) {
            let inStr = '—';
            let outStr = '—';
            let workedHrs = 0;
            let durationStr = '00:00:00';

            if (log.checkInTime && log.checkOutTime) {
                const inDate = new Date(log.checkInTime);
                const outDate = new Date(log.checkOutTime);
                
                inStr = inDate.toTimeString().split(' ')[0]; // HH:MM:SS
                outStr = outDate.toTimeString().split(' ')[0]; // HH:MM:SS
                
                const diffMs = outDate - inDate;
                const totalSec = Math.max(0, Math.floor(diffMs / 1000));
                
                const hrs = Math.floor(totalSec / 3600);
                const mins = Math.floor((totalSec % 3600) / 60);
                // Real time in whole hours + minutes (seconds are dropped so pay matches the time shown)
                durationStr = `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:00`;
                workedHrs = minutesToHours(Math.floor(totalSec / 60));
            }

            dateMap[dateStr].inTime = inStr;
            dateMap[dateStr].outTime = outStr;
            dateMap[dateStr].hours = durationStr;
            dateMap[dateStr].hoursDecimal = workedHrs;
            dateMap[dateStr].daySalary = payForHours(workedHrs, hourlyRate);
        }
    });

    // Populate advances
    advances.forEach(adv => {
        const dateStr = new Date(adv.date).toLocaleDateString('en-GB');
        if (dateMap[dateStr]) {
            dateMap[dateStr].advance = adv.amount;
        }
    });

    // Convert dateMap to sorted list
    const sortedDates = Object.keys(dateMap).sort((a, b) => {
        const [dayA, monthA, yearA] = a.split('/').map(Number);
        const [dayB, monthB, yearB] = b.split('/').map(Number);
        return new Date(yearA, monthA - 1, dayA) - new Date(yearB, monthB - 1, dayB);
    });

    const paymentRows = sortedDates.map(dateKey => dateMap[dateKey]);

    // Totals
    const totalSalary = paymentRows.reduce((sum, r) => sum + r.daySalary, 0);
    const totalAdvances = paymentRows.reduce((sum, r) => sum + r.advance, 0);
    const netSalary = totalSalary - totalAdvances;

    res.json({
        success: true,
        data: {
            employee: {
                id: employee._id,
                code: employee.employeeCode,
                name: empName,
                hourlyRate: hourlyRate
            },
            startDate: start.toLocaleDateString('en-GB'),
            endDate: end.toLocaleDateString('en-GB'),
            rows: paymentRows,
            totalSalary: +totalSalary.toFixed(2),
            totalAdvances: +totalAdvances.toFixed(2),
            netSalary: +netSalary.toFixed(2)
        }
    });
});

// ============================================================
// EMPLOYEE DOCUMENT UPLOAD
// ============================================================

export const uploadEmployeeDocument = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { documentType, title } = req.body;

    const employee = await Employee.findById(id);
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    if (!req.file) {
        res.status(400);
        throw new Error('No file uploaded');
    }

    const fileUrl = `/uploads/employee-documents/${documentType === 'gsCertificate' ? 'gs-certificates' : 
                      documentType === 'educationCertificates' ? 'education-certificates' : 
                      documentType === 'policeReport' ? 'police-reports' : 'general'}/${req.file.filename}`;

    // Update the specific document field based on type
    if (documentType === 'gsCertificate') {
        employee.gsCertificate = {
            ...employee.gsCertificate,
            status: 'submitted',
            url: fileUrl,
            uploadedAt: new Date()
        };
    } else if (documentType === 'educationCertificates') {
        employee.educationCertificates = {
            ...employee.educationCertificates,
            status: 'submitted',
            url: fileUrl,
            uploadedAt: new Date()
        };
    } else if (documentType === 'policeReport') {
        employee.policeReport = {
            ...employee.policeReport,
            status: 'submitted',
            url: fileUrl,
            uploadedAt: new Date()
        };
    } else {
        // Add to general documents array
        employee.documents.push({
            type: documentType || 'general',
            title: title || req.file.originalname,
            url: fileUrl,
            uploadedAt: new Date()
        });
    }

    await employee.save();

    res.json({
        success: true,
        data: {
            url: fileUrl,
            documentType,
            filename: req.file.filename,
            originalName: req.file.originalname
        }
    });
});

export const getEmployeeDocuments = asyncHandler(async (req, res) => {
    const { id } = req.params;

    const employee = await Employee.findById(id);
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    const documents = {
        gsCertificate: employee.gsCertificate,
        educationCertificates: employee.educationCertificates,
        policeReport: employee.policeReport,
        generalDocuments: employee.documents || []
    };

    res.json({
        success: true,
        data: documents
    });
});

export const deleteEmployeeDocument = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { documentType, documentId } = req.body;

    const employee = await Employee.findById(id);
    if (!employee) {
        res.status(404);
        throw new Error('Employee not found');
    }

    if (documentType === 'gsCertificate') {
        employee.gsCertificate.url = '';
        employee.gsCertificate.status = 'pending';
    } else if (documentType === 'educationCertificates') {
        employee.educationCertificates.url = '';
        employee.educationCertificates.status = 'pending';
    } else if (documentType === 'policeReport') {
        employee.policeReport.url = '';
        employee.policeReport.status = 'pending';
    } else if (documentId) {
        employee.documents = employee.documents.filter(doc => doc._id.toString() !== documentId);
    }

    await employee.save();

    res.json({
        success: true,
        message: 'Document deleted successfully'
    });
});
