import mongoose from 'mongoose';
import { getNextSequence } from './Counter.js';

const employeeSchema = new mongoose.Schema({
    employeeCode: { type: String, unique: true, trim: true, uppercase: true },

    // Optional linked user account (for system login)
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

    // Personal info
    firstName: { type: String, required: false, trim: true, maxlength: 50 },
    lastName: { type: String, required: false, trim: true, maxlength: 50 },
    displayName: { type: String, trim: true },
    fullName: String, // auto-computed

    gender: { type: String },
    dateOfBirth: Date,
    nationalIdNumber: { type: String, trim: true }, // NIC in Sri Lanka
    maritalStatus: { type: String },
    nationality: { type: String, default: 'Sri Lankan' },
    religion: String,
    bloodGroup: String,

    // Contact (Mandatory 3 Contact Numbers)
    email: { type: String, lowercase: true, trim: true },
    phone: String,          // Contact Number 1
    secondaryPhone: String, // Contact Number 2
    tertiaryPhone: String,  // Contact Number 3
    mobile: String,
    permanentAddress: {
        line1: String, line2: String, city: String, state: String,
        postalCode: String, country: { type: String, default: 'Sri Lanka' },
    },
    currentAddress: {
        line1: String, line2: String, city: String, state: String,
        postalCode: String, country: { type: String, default: 'Sri Lanka' },
    },

    emergencyContact: {
        name: String,
        relationship: String,
        phone: String,
        mobile: String,
        address: String,
    },

    // Labour Rate & Payment Scheme (ගෙවීම් ක්‍රමය - පැයකට / දිනකට / මාසිකව)
    paymentType: {
        type: String,
        enum: ['monthly', 'per_day', 'per_hour'],
        default: 'monthly',
    },
    labourRate: {
        type: Number,
        default: 0, // rate per day or per hour
    },
    // Salary Settlement Tracking (Last Paid Date)
    lastSalarySettlementDate: Date,
    lastSalarySettlementDateString: String,
    lastSalaryPaymentId: { type: mongoose.Schema.Types.ObjectId, ref: 'SalaryPayment'
    },
    // Saved salary date range (Manual paysheet "Save Salary Date Range"): the day of the month the
    // salary starts, 1-31. The range ends the day before the next start (6 -> 6th to 5th of next month,
    // 1 -> whole month). null = no saved range (paysheet keeps the normal 1st - end of month).
    salaryCycleStartDay: { type: Number, min: 1, max: 31, default: null },
    // Saved TO day (1-31). null = the day before the next start. TO >= FROM ends in the same month,
    // TO < FROM ends in the next month (see utils/salaryCycle.js).
    salaryCycleEndDay: { type: Number, min: 1, max: 31, default: null },

    // Mandatory Document Tracking (Grama Niladhari, Education, Police Report)
    gsCertificate: {
        status: { type: String, enum: ['pending', 'submitted', 'verified', 'rejected'], default: 'pending' },
        certificateNo: String,
        issueDate: Date,
        url: String,
        notes: String,
    },
    educationCertificates: {
        status: { type: String, enum: ['pending', 'submitted', 'verified', 'rejected'], default: 'pending' },
        summary: String,
        url: String,
        notes: String,
    },
    policeReport: {
        status: { type: String, enum: ['pending', 'submitted', 'verified', 'expired'], default: 'pending' },
        reportNo: String,
        issueDate: Date,
        expiryDate: Date,
        url: String,
        notes: String,
    },

    // Employment details
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department' },
    designationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Designation' },
    reportsToId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },

    employmentType: {
        type: String,
        default: 'permanent',
    },
    employeeCategory: {
        type: String,
        enum: ['Permanent', 'Trainee'],
        default: 'Permanent',
    },
    epfRate: {
        type: Number,
        default: 8, // employee contribution %
    },
    etfRate: {
        type: Number,
        default: 3, // employer contribution %
    },
    hourlyRate: { type: Number, default: 0 },
    isSalesStaff: { type: Boolean, default: false },
    basicWageRate: {
        type: Number,
        default: 0, // rate per hour/day
    },
    otCutoffHours: {
        type: Number,
        default: 45, // OT limit per month
    },

    dateOfJoining: { type: Date, required: false },
    probationEndDate: Date,
    confirmationDate: Date,
    contractEndDate: Date,

    // Work info
    workLocation: { type: String, trim: true }, // Office / factory / warehouse
    workShift: { type: mongoose.Schema.Types.ObjectId, ref: 'Shift' },

    // Statutory (Sri Lanka specific)
    payrollNumber: { type: String, default: '' },
    epfApplicable: { type: Boolean, default: true },
    etfApplicable: { type: Boolean, default: true },
    otEligible: { type: Boolean, default: true },
    commissionEligible: { type: Boolean, default: false },
    standardDailyHours: { type: Number, default: 9 },
    // Shift working time on the Manual paysheet. Used only when workingTimeCustom is true
    // (saved for this employee on the paysheet); otherwise everyone works 08:00 - 18:00 (v87).
    defaultOnTime: { type: String, default: '08:00' },
    defaultOffTime: { type: String, default: '18:00' },
    workingTimeCustom: { type: Boolean, default: false },
    epfNumber: String, // Employee's EPF number
    etfNumber: String,
    taxRegistrationNumber: String, // TIN

    // Bank (for salary disbursement)
    bankDetails: {
        bankName: String,
        branchName: String,
        accountNumber: String,
        accountName: String,
    },

    // Compensation
    salaryStructureId: { type: mongoose.Schema.Types.ObjectId, ref: 'SalaryStructure' },
    leaveStructureId: { type: mongoose.Schema.Types.ObjectId, ref: 'LeaveStructure' },
    basicSalary: { type: Number, default: 0 }, // monthly basic
    monthlySalary: { type: Number, default: 0 },
    minimumSalary: { type: Number, default: 0 },
    currency: { type: String, default: 'LKR' },

    // Leave balances (current year)
    leaveBalances: {
        annual: { type: Number, default: 14 },
        sick: { type: Number, default: 7 },
        casual: { type: Number, default: 7 },
        maternity: { type: Number, default: 84 },
        paternity: { type: Number, default: 3 },
        unpaid: { type: Number, default: 0 },
    },

    // Skills and qualifications
    skills: [String],
    qualifications: [{
        degree: String,
        institution: String,
        yearOfCompletion: Number,
        grade: String,
    }],

    // Documents
    documents: [{
        type: { type: String },
        title: String,
        url: String,
        uploadedAt: { type: Date, default: Date.now },
    }],

    // Status
    status: {
        type: String,
        default: 'active',
    },

    dateOfExit: Date,
    exitReason: String,
    photoUrl: String,
    notes: String,
    internalNotes: String,

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    deletedAt: { type: Date, default: null },
}, { timestamps: true });

employeeSchema.index({ firstName: 'text', lastName: 'text', email: 'text' });
employeeSchema.index({ departmentId: 1, status: 1 });
employeeSchema.index({ designationId: 1 });
employeeSchema.index({ userId: 1 });
employeeSchema.index({ nationalIdNumber: 1 });
employeeSchema.index({ status: 1 });

employeeSchema.pre('save', async function () {
    if (this.isNew && !this.employeeCode) {
        const seq = await getNextSequence('employee');
        this.employeeCode = `EMP-${seq}`;
    }
    this.fullName = `${this.firstName || ''} ${this.lastName || ''}`.trim();
    if (!this.displayName) this.displayName = this.fullName;
    if (this.paymentType === 'monthly') {
        if (!this.monthlySalary && this.basicSalary > 0) this.monthlySalary = Number(this.basicSalary);
        if (!this.minimumSalary && this.basicSalary > 0) this.minimumSalary = Number(this.basicSalary);
    }
    if (!this.minimumSalary && this.basicSalary > 0) this.minimumSalary = Number(this.basicSalary);
    if (!this.basicSalary && this.minimumSalary > 0) this.basicSalary = Number(this.minimumSalary);
    if (this.labourRate && Number(this.labourRate) > 0 && (!this.hourlyRate || this.hourlyRate === 0 || this.hourlyRate === 260)) {
        this.hourlyRate = Number(this.labourRate);
    } else if (this.hourlyRate && Number(this.hourlyRate) > 0 && (!this.labourRate || this.labourRate === 0)) {
        this.labourRate = Number(this.hourlyRate);
    }
});

employeeSchema.pre(/^find/, function (next) {
    if (!this.getOptions || !this.getOptions().includeDeleted) this.where({ deletedAt: null });
    if (typeof next === 'function') next();
});

const Employee = mongoose.model('Employee', employeeSchema);
export default Employee;