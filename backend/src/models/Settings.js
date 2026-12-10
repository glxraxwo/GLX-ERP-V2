import mongoose from 'mongoose';

const settingsSchema = new mongoose.Schema({
    companyName: {
        type: String,
        required: false,
        default: 'GLX INDUSTRIES'
    },
    companyAddress: String,
    companyPhone: String,
    companyEmail: String,
    companyWebsite: {
        type: String,
        default: 'www.glxgroup.lk'
    },
    companyLogo: String,
    taxId: String,
    currency: {
        type: String,
        default: 'LKR'
    },
    currencySymbol: {
        type: String,
        default: 'Rs.'
    },
    managerSmsPhone: {
        type: String,
        default: '+94716666888'
    },
    bossSignature: {
        type: String,
        default: ''
    },
    companySeal: {
        type: String,
        default: ''
    },
    bossTitle: {
        type: String,
        default: 'Authorized Signature / Managing Director'
    },
    defaultTaxRate: {
        type: Number,
        default: 0
    },
    lowStockThreshold: {
        type: Number,
        default: 10
    },
    appHubPinnedPaths: {
        type: [String],
        default: ['/invoices', '/customers', '/pos']
    },
    // Custom Print Templates
    invoiceCustomTemplateUrl: String,
    quotationCustomTemplateUrl: String,
    activeInvoiceTemplate: {
        enum: ['default', 'custom'],
        type: String,
        default: 'default'
    },
    activeQuotationTemplate: {
        enum: ['default', 'custom'],
        type: String,
        default: 'default'
    },
    // Default Shift Times & Rate for Manual Attendance
    defaultOnTime: {
        type: String,
        default: '08:00'
    },
    defaultOffTime: {
        type: String,
        default: '18:00'
    },
    defaultHourlyRate: {
        type: Number,
        default: 260
    },
    // Salary Payment Configuration
    salaryPaymentDay: {
        type: Number,
        default: 25,
        min: 1,
        max: 31,
        description: 'Day of month when salary is paid (1-31)'
    },
    salaryPaymentDayType: {
        type: String,
        enum: ['fixed_day', 'last_working_day'],
        default: 'fixed_day',
        description: 'Whether to pay on fixed day or last working day of month'
    },
    allowEarlySalaryPayment: {
        type: Boolean,
        default: false,
        description: 'Allow salary payment before scheduled date'
    },
    // Manual Attendance Salary Policies & Statutory EPF/ETF Rates
    salaryPolicies: {
        type: Array,
        default: []
    },
    epfEmployeeRate: {
        type: Number,
        default: 8
    },
    epfEmployerRate: {
        type: Number,
        default: 12
    },
    etfEmployerRate: {
        type: Number,
        default: 3
    },
    // Default Terms & Conditions for new Invoices / Quotations / Estimates.
    // Changed only when a user edits the terms on a document, presses Save and confirms.
    documentTerms: {
        remarks: { type: String },
        conditionOfPayments: { type: String },
        completionOfWork: { type: String },
        validityQuotation: { type: String },
        warrantyCondition: { type: String },
        updatedAt: { type: Date },
        updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
    },
    updatedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    }
}, { timestamps: true });

const Settings = mongoose.model('Settings', settingsSchema);
export default Settings;
