import mongoose from 'mongoose';
import { getNextSequence } from './Counter.js';

// Salary Advance (v91, Dilum): part of a salary paid to the employee before the salary is settled.
// It belongs to one salary date range (salaryPeriodStart..salaryPeriodEnd, e.g. 6th to 5th of next month)
// and is taken off that range's salary on the manual paysheet, the payslip and Pay Salary.
// Kept apart from SalaryAdvance (daily advances typed on the paysheet), so the paysheet's
// day-by-day advance sync can never overwrite or double count it.
const employeeSalaryAdvanceSchema = new mongoose.Schema({
    receiptNumber: { type: String, unique: true, uppercase: true, trim: true },

    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    employeeCode: { type: String, default: '' },
    employeeName: { type: String, default: '' },

    amount: { type: Number, required: true, min: 0.01 },
    // Day the advance was given (Sri Lanka calendar day)
    dateString: { type: String, required: true }, // 'YYYY-MM-DD'
    // Salary range this advance is taken from
    salaryPeriodStart: { type: String, required: true }, // 'YYYY-MM-DD'
    salaryPeriodEnd: { type: String, required: true },   // 'YYYY-MM-DD'
    salaryMonth: { type: String, default: '' },          // 'YYYY-MM' (month the range starts in)

    paymentMethod: { type: String, enum: ['cash', 'bank_transfer', 'cheque'], default: 'cash' },
    bankAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'BankAccount' },
    reference: { type: String, default: '' },
    notes: { type: String, default: '' },

    // Set when a salary payment takes it off the salary
    isDeducted: { type: Boolean, default: false },
    deductedSalaryPaymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'SalaryPayment', default: null },

    status: { type: String, enum: ['active', 'cancelled'], default: 'active' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    deleteReason: { type: String, default: '' }
}, { timestamps: true });

employeeSalaryAdvanceSchema.index({ employeeId: 1, salaryPeriodStart: 1 });
employeeSalaryAdvanceSchema.index({ dateString: -1 });

employeeSalaryAdvanceSchema.pre('save', async function () {
    if (this.isNew && !this.receiptNumber) {
        const seq = await getNextSequence('employee_salary_advance');
        const ym = (this.dateString || '').slice(0, 7).replace('-', '') || '000000';
        this.receiptNumber = `SAD-${ym}-${seq}`;
    }
    if (!this.salaryMonth && this.salaryPeriodStart) this.salaryMonth = this.salaryPeriodStart.slice(0, 7);
});

/** Mongo filter: live salary advances of an employee whose salary range overlaps from..to. */
export const salaryAdvanceOverlapFilter = (employeeId, from, to, extra = {}) => ({
    employeeId,
    status: { $ne: 'cancelled' },
    deletedAt: null,
    salaryPeriodStart: { $lte: to },
    salaryPeriodEnd: { $gte: from },
    ...extra
});

const EmployeeSalaryAdvance = mongoose.model('EmployeeSalaryAdvance', employeeSalaryAdvanceSchema);
export default EmployeeSalaryAdvance;
