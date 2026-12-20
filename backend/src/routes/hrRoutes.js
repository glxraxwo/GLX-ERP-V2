import express from 'express';
import {
    createDepartment, getDepartments, updateDepartment, deleteDepartment,
    createDesignation, getDesignations, updateDesignation, deleteDesignation,
    createEmployee, getEmployees, getEmployeeById, updateEmployee, deleteEmployee,
    createShift, getShifts, updateShift, deleteShift,
    markAttendance, getAttendance, bulkMarkAttendance,
    createLeaveRequest, getLeaveRequests, approveLeaveRequest, rejectLeaveRequest, cancelLeaveRequest, updateUnauthorizedLeaveDeduction,
    createHoliday, getHolidays, updateHoliday, deleteHoliday,
    createSalaryStructure, getSalaryStructures, updateSalaryStructure, deleteSalaryStructure,
    createLeaveStructure, getLeaveStructures, updateLeaveStructure, deleteLeaveStructure, getMyEmployeeProfile,
    createAttendancePolicy, getAttendancePolicies, updateAttendancePolicy, deleteAttendancePolicy, importFingerprintAttendance,
    getEmployeePaymentSheet, sendPaymentSheetLinkSms, createSalaryAdvance, getSalaryAdvances, getEmployeeAdvanceSummary, approveSalaryAdvance, declineSalaryAdvance, paySalaryAdvance, recordAdvanceRepayment, getMyAdvanceLedger, getOngoingSalaryPeriodInfo, deleteSalaryAdvance, getAdvanceManagementOverview,
    uploadEmployeeDocument, getEmployeeDocuments, deleteEmployeeDocument, getPublicPayslip,
} from '../controllers/hrController.js';
import {
    getDailyManualAttendance,
    saveDailyManualAttendance,
    getDetailedEmployeePaymentRecordSheet,
    saveDetailedEmployeePaymentRecordSheet,
    getNormalEmployeePayslip,
    getManualAttendancePolicies,
    saveManualAttendancePolicies,
    payEmployeeSalary,
    getEmployeeSalaryPayments,
    getSalaryPaymentVoucher,
    undoSalaryPayment,
    listSalaryPayments,
    updateSalaryPayment,
    getEmployeeSalaryCycle,
    saveEmployeeSalaryCycle,
    saveEmployeeWorkingTime
} from '../controllers/manualAttendanceController.js';
import { getPaysheetDraft, savePaysheetDraft } from '../controllers/paysheetDraftController.js';
import {
    listSalaryAdvanceRecords, getSalaryAdvanceSummary, getEmployeeRangeSalaryAdvances, getSalaryAdvanceRecord,
    createSalaryAdvanceRecord, updateSalaryAdvanceRecord, deleteSalaryAdvanceRecord
} from '../controllers/salaryAdvanceRecordController.js';
import { protect } from '../middleware/authMiddleware.js';
import { requirePermission, requireAnyPermission } from '../middleware/permissionMiddleware.js';
import { uploadEmployeeDocument as uploadDoc } from '../middleware/uploadMiddleware.js';
import Attendance from '../models/Attendance.js';
import Employee from '../models/Employee.js';
import ProductionBatch from '../models/ProductionBatch.js';
import { formatMinutesHM, minutesToHours } from '../utils/timeFormat.js';

const router = express.Router();
router.use(protect);

// ── Departments ────────────────────────────────────────────────────────────────
router.route('/departments')
    .get(requirePermission('hr.employees.view'), getDepartments)
    .post(requirePermission('hr.departments.manage'), createDepartment);

router.route('/departments/:id')
    .put(requirePermission('hr.departments.manage'), updateDepartment)
    .delete(requirePermission('hr.departments.manage'), deleteDepartment);

// ── Designations ───────────────────────────────────────────────────────────────
router.route('/designations')
    .get(requirePermission('hr.employees.view'), getDesignations)
    .post(requirePermission('hr.designations.manage'), createDesignation);

router.route('/designations/:id')
    .put(requirePermission('hr.designations.manage'), updateDesignation)
    .delete(requirePermission('hr.designations.manage'), deleteDesignation);

// ── Employees ──────────────────────────────────────────────────────────────────
router.route('/employees')
    .get(requirePermission('hr.employees.view'), getEmployees)
    .post(requirePermission('hr.employees.manage'), createEmployee);

router.get('/employees/me', getMyEmployeeProfile);

router.route('/employees/:id')
    .get(requirePermission('hr.employees.view'), getEmployeeById)
    .put(requirePermission('hr.employees.manage'), updateEmployee)
    .delete(requirePermission('hr.employees.manage'), deleteEmployee);

// ── Shifts ─────────────────────────────────────────────────────────────────────
router.route('/shifts')
    .get(requirePermission('hr.shifts.manage'), getShifts)
    .post(requirePermission('hr.shifts.manage'), createShift);

router.route('/shifts/:id')
    .put(requirePermission('hr.shifts.manage'), updateShift)
    .delete(requirePermission('hr.shifts.manage'), deleteShift);

// ── Attendance ─────────────────────────────────────────────────────────────────
router.route('/attendance')
    .get(requirePermission('hr.attendance.view'), getAttendance)
    .post(requirePermission('hr.attendance.manage'), markAttendance);

router.post('/attendance/bulk', requirePermission('hr.attendance.manage'), bulkMarkAttendance);
router.post('/attendance/import-fingerprint', requirePermission('hr.attendance.manage'), importFingerprintAttendance);

// ── Attendance Policies ────────────────────────────────────────────────────────
router.route('/attendance-policies')
    .get(getAttendancePolicies)
    .post(requirePermission('hr.attendance.manage'), createAttendancePolicy);

router.route('/attendance-policies/:id')
    .put(requirePermission('hr.attendance.manage'), updateAttendancePolicy)
    .delete(requirePermission('hr.attendance.manage'), deleteAttendancePolicy);

// ── Leave ──────────────────────────────────────────────────────────────────────
router.route('/leaves')
    .get(requirePermission('hr.leaves.view'), getLeaveRequests)
    .post(requireAnyPermission('hr.leaves.manage', 'hr.leaves.view'), createLeaveRequest);

router.patch('/leaves/:id/approve', requirePermission('hr.leaves.manage'), approveLeaveRequest);
router.patch('/leaves/:id/reject',  requirePermission('hr.leaves.manage'), rejectLeaveRequest);
router.patch('/leaves/:id/cancel',  requirePermission('hr.leaves.manage'), cancelLeaveRequest);
router.put('/leave-requests/:id/unauthorized-deduction', requirePermission('hr.leaves.manage'), updateUnauthorizedLeaveDeduction);

// ── Holidays ───────────────────────────────────────────────────────────────────
router.route('/holidays')
    .get(requirePermission('dashboard.view'), getHolidays)
    .post(requirePermission('hr.holidays.manage'), createHoliday);

router.route('/holidays/:id')
    .put(requirePermission('hr.holidays.manage'), updateHoliday)
    .delete(requirePermission('hr.holidays.manage'), deleteHoliday);

// ── Salary Structures ──────────────────────────────────────────────────────────
router.route('/salary-structures')
    .get(requirePermission('hr.salary.view'), getSalaryStructures)
    .post(requirePermission('hr.salary.manage'), createSalaryStructure);

router.route('/salary-structures/:id')
    .put(requirePermission('hr.salary.manage'), updateSalaryStructure)
    .delete(requirePermission('hr.salary.manage'), deleteSalaryStructure);

// ── Leave Structures ───────────────────────────────────────────────────────────
router.route('/leave-structures')
    .get(requirePermission('hr.leaves.view'), getLeaveStructures)
    .post(requirePermission('hr.leaves.manage'), createLeaveStructure);

router.route('/leave-structures/:id')
    .put(requirePermission('hr.leaves.manage'), updateLeaveStructure)
    .delete(requirePermission('hr.leaves.manage'), deleteLeaveStructure);

// ── Employee of the Month ─────────────────────────────────────────────────────
/**
 * @desc    Get top 3 employees by attendance + OT for a given month/year
 * @route   GET /api/hr/employee-of-month?month=6&year=2026
 * @access  Private
 *
 * Ranking criteria:
 *   1. Most days present  (primary)
 *   2. Most OT minutes    (secondary tiebreaker)
 */
router.get('/employee-of-month', requirePermission('hr.employees.view'), async (req, res) => {
    try {
        const month = parseInt(req.query.month) || (new Date().getMonth() + 1);
        const year  = parseInt(req.query.year)  || new Date().getFullYear();

        const startDate = new Date(year, month - 1, 1);
        const endDate   = new Date(year, month, 1);

        // Step 1: Aggregate attendance for the period
        const nominees = await Attendance.aggregate([
            {
                $match: {
                    date:   { $gte: startDate, $lt: endDate },
                    status: 'present',
                }
            },
            {
                $group: {
                    _id:         '$employeeId',
                    daysPresent: { $sum: 1 },
                    totalOTMins: { $sum: '$overtimeMinutes' },
                }
            },
            {
                $lookup: {
                    from:         'employees',
                    localField:   '_id',
                    foreignField: '_id',
                    as:           'employee',
                }
            },
            { $unwind: '$employee' },
            {
                $match: {
                    'employee.status': 'active',
                    'employee.deletedAt': null
                }
            },
            { $sort: { daysPresent: -1, totalOTMins: -1 } },
            { $limit: 3 },
        ]);

        // Step 2: For each nominee, fetch average batch efficiency
        const enriched = await Promise.all(nominees.map(async (n) => {
            const batches = await ProductionBatch.find({
                createdBy: n._id,
                date: { $gte: startDate, $lt: endDate },
                efficiencyPercentage: { $gt: 0 },
            }).select('efficiencyPercentage');

            const avgEfficiency = batches.length > 0
                ? parseFloat((batches.reduce((s, b) => s + b.efficiencyPercentage, 0) / batches.length).toFixed(2))
                : null;

            return {
                rank:           nominees.indexOf(n) + 1,
                employeeId:     n._id,
                name:           n.employee ? `${n.employee.firstName} ${n.employee.lastName}` : 'Unknown',
                employeeCode:   n.employee?.employeeCode,
                department:     n.employee?.department,
                daysPresent:    n.daysPresent,
                totalOTHours:   minutesToHours(n.totalOTMins || 0),
                totalOTMinutes: n.totalOTMins || 0,
                totalOTText:    formatMinutesHM(n.totalOTMins || 0),
                avgBatchEfficiency: avgEfficiency,
            };
        }));

        res.json({
            success: true,
            period: { month, year },
            data: enriched,
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});


// ── Salary Advances & Payment Sheets
router.get('/advances/earned-wage-overview', requirePermission('hr.employees.view'), getAdvanceManagementOverview);
router.get('/advances/my-ledger', getMyAdvanceLedger);
router.get('/advances/ongoing-period', getOngoingSalaryPeriodInfo);

router.route('/advances')
    .get(getSalaryAdvances)
    .post(createSalaryAdvance);

router.patch('/advances/:id/approve', requirePermission('hr.employees.manage'), approveSalaryAdvance);
router.patch('/advances/:id/decline', requirePermission('hr.employees.manage'), declineSalaryAdvance);
router.post('/advances/:id/pay', requirePermission('hr.employees.manage'), paySalaryAdvance);
router.post('/advances/:id/repay', requirePermission('hr.employees.manage'), recordAdvanceRepayment);
router.delete('/advances/:id', requirePermission('hr.employees.manage'), deleteSalaryAdvance);

router.route('/employees/:id/payment-sheet')
    .get(requirePermission('hr.employees.view'), getEmployeePaymentSheet);

router.post('/employees/:id/payment-sheet/send-sms', requirePermission('hr.employees.view'), sendPaymentSheetLinkSms);

router.route('/employees/:id/advances')
    .get(getSalaryAdvances)
    .post(createSalaryAdvance);

router.get('/employees/:id/advance-summary', requirePermission('hr.employees.view'), getEmployeeAdvanceSummary);

// ── Employee Documents ────────────────────────────────────────────────────────
router.post('/employees/:id/documents', protect, requirePermission('hr.employees.manage'), uploadDoc, uploadEmployeeDocument);
router.get('/employees/:id/documents', protect, requirePermission('hr.employees.view'), getEmployeeDocuments);
router.delete('/employees/:id/documents', protect, requirePermission('hr.employees.manage'), deleteEmployeeDocument);

// ── Manual Attendance & Spreadsheet Paysheets ───────────────────────────────────
router.route('/manual-attendance/daily')
    .get(requirePermission('hr.attendance.view'), getDailyManualAttendance)
    .post(requirePermission('hr.attendance.manage'), saveDailyManualAttendance);

router.route('/manual-attendance/employee-sheet')
    .get(requirePermission('hr.employees.view'), getDetailedEmployeePaymentRecordSheet)
    .post(requirePermission('hr.attendance.manage'), saveDetailedEmployeePaymentRecordSheet);

router.get('/manual-attendance/normal-payslip', requirePermission('hr.employees.view'), getNormalEmployeePayslip);

router.route('/manual-attendance/policies')
    .get(requirePermission('hr.employees.view'), getManualAttendancePolicies)
    .post(requirePermission('hr.attendance.manage'), saveManualAttendancePolicies);

router.post('/manual-attendance/pay-salary', requirePermission('hr.payroll.manage'), payEmployeeSalary);
router.get('/manual-attendance/salary-payments', requirePermission('hr.employees.view'), listSalaryPayments);
router.get('/manual-attendance/salary-payments/:employeeId', requirePermission('hr.employees.view'), getEmployeeSalaryPayments);
router.get('/manual-attendance/salary-payment/:id', requirePermission('hr.employees.view'), getSalaryPaymentVoucher);
router.delete('/manual-attendance/salary-payment/:id', requirePermission('hr.payroll.manage'), undoSalaryPayment);
router.put('/manual-attendance/salary-payment/:id', requirePermission('hr.payroll.manage'), updateSalaryPayment);
router.route('/manual-attendance/salary-cycle')
    .get(requirePermission('hr.employees.view'), getEmployeeSalaryCycle)
    .put(requirePermission('hr.attendance.manage'), saveEmployeeSalaryCycle);
// Employee's own shift working time on the Manual paysheet (v87)
router.put('/manual-attendance/working-time', requirePermission('hr.attendance.manage'), saveEmployeeWorkingTime);
// Unsaved typed paysheet days, kept in the database until Save Sheet (v79)
router.route('/manual-attendance/sheet-draft')
    .get(requirePermission('hr.employees.view'), getPaysheetDraft)
    .put(requirePermission('hr.attendance.manage'), savePaysheetDraft);

// Salary Advance records (v91): advance of a salary range, taken off that range's salary
router.route('/salary-advance-records')
    .get(requirePermission('hr.employees.view'), listSalaryAdvanceRecords)
    .post(requireAnyPermission('hr.payroll.manage', 'hr.attendance.manage'), createSalaryAdvanceRecord);
router.get('/salary-advance-records/summary', requirePermission('hr.employees.view'), getSalaryAdvanceSummary);
router.get('/salary-advance-records/employee', requirePermission('hr.employees.view'), getEmployeeRangeSalaryAdvances);
router.route('/salary-advance-records/:id')
    .get(requirePermission('hr.employees.view'), getSalaryAdvanceRecord)
    .put(requireAnyPermission('hr.payroll.manage', 'hr.attendance.manage'), updateSalaryAdvanceRecord)
    .delete(requireAnyPermission('hr.payroll.manage', 'hr.attendance.manage'), deleteSalaryAdvanceRecord);

export default router;
