import mongoose from 'mongoose';
import { getNextSequence } from './Counter.js';

const quotationSchema = new mongoose.Schema({
    documentType: { type: String, enum: ['quotation', 'estimate'], default: 'quotation' },
    publicToken: { type: String, default: () => Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15) },
    quotationCode: { type: String, unique: true },
    quoteNumber: { type: String },
    // customerId can reference either Customer or be provided as a string name
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', set: v => v === '' ? undefined : v },
    customerName: { type: String },
    customerEmail: { type: String },
    customerPhone: { type: String },
    customerAddress: { type: String },
    vatNumber: { type: String, default: '' },
    brNumber: { type: String, default: '' },
    idNumber: { type: String, default: '' },
    whatsappNum: { type: String, default: '' },
    
    // Vehicle & Body engineering metadata
    insuranceCompany: { type: String, default: '' },
    vehicleOwner: { type: String, default: '' },
    vehicleNo: { type: String, default: '' },
    vehicleModel: { type: String, default: '' },
    jobCaption: { type: String, default: '' },
    salesRep: { type: String, default: '' },
    introducer: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
    introducerName: { type: String, default: '' },
    biller: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    billerName: { type: String, default: '' },
    branch: { type: String, default: 'JA-ELA' },

    // Photo Attachments (Number Plate photo, Lorry Body photo & Multiple Photos)
    numberPlateImage: { type: String, default: '' },
    lorryBodyImage: { type: String, default: '' },
    photos: [{ type: String }],

    // RMB Outside Body Dimensions & Warranty
    bodyDimensions: {
        length: { type: String, default: '' },
        width: { type: String, default: '' },
        height: { type: String, default: '' }
    },
    specifications: [{ type: String }],
    warrantyInfo: { type: String, default: '' },
    paymentConditions: [{ type: String }],

    // Terms & Conditions matching quotation/invoice print layout
    conditionOfPayments: { type: String, default: 'a). 0% Advance Payment with the firm Order.\nb). Balance Payment on Completion of Work' },
    completionOfWork: { type: String, default: '4 to 6 working Days after the Order Confirmation.' },
    validityQuotation: { type: String, default: '30 Working Days From the Issued Date..' },
    warrantyCondition: { type: String, default: 'a). Please See the Description..\nb). Warranty Will be Issued with the Invoice.' },
    // Tick box on the form: true = print the Warranty row. Older documents (not set) keep printing it.
    showWarranty: { type: Boolean },
    remarks: { type: String, default: '' },

    version: { type: Number, default: 1 },
    editCount: { type: Number, default: 0 },
    editHistory: [{
        editNumber: { type: Number },
        editedAt: { type: Date, default: Date.now },
        editedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        editedByName: { type: String },
        userRole: { type: String },
        notes: { type: String },
    }],
    items: [{
        product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', set: v => v === '' || !v ? undefined : v },
        productName: { type: String },
        productTranslation: { type: String },
        description: { type: String },
        quantity: { type: Number, default: 1 },
        unitPrice: { type: Number, default: 0 },
        discount: { type: Number, default: 0 },
        subtotal: { type: Number, default: 0 }
    }],
    totalAmount: { type: Number, default: 0 },
    laborCost: { type: Number, default: 0 },
    advancePercentage: { type: Number, default: 0 },
    advanceAmount: { type: Number, default: 0 },
    balanceAmount: { type: Number, default: 0 },
    tax: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    grandTotal: { type: Number, default: 0 },
    terms: {
        incoterm: { type: String, default: 'FOB' },
        paymentTerms: String,
        deliveryWeeks: Number,
        validUntil: Date,
        notes: String,
    },
    date: { type: Date, default: Date.now },
    status: { type: String, default: 'draft' }, // draft, sent, accepted, rejected, converted
    convertedInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
    convertedProjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project' },
    sentAt: Date,
    acceptedAt: Date,
    notes: { type: String },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    deletedAt: { type: Date, default: null },
}, { timestamps: true });

quotationSchema.pre('validate', async function () {
    if (this.customerId === '') {
        this.customerId = undefined;
    }

    if (!this.quotationCode && this.quoteNumber && this.quoteNumber.trim() !== '') {
        this.quotationCode = this.quoteNumber.trim();
    }

    if (!this.quotationCode || this.quotationCode.trim() === '') {
        const isEstimate = this.documentType === 'estimate';
        const prefix = isEstimate ? 'JA/EST' : 'JA/QT';
        const seqKey = isEstimate ? 'estimate' : 'quotation';
        let seq = await getNextSequence(seqKey);
        let seqFormatted = String(seq).padStart(5, '0');
        let code = `${prefix}/${seqFormatted}`;
        while (await mongoose.model('Quotation').findOne({ $or: [{ quotationCode: code }, { quoteNumber: code }] })) {
            seq = await getNextSequence(seqKey);
            seqFormatted = String(seq).padStart(5, '0');
            code = `${prefix}/${seqFormatted}`;
        }
        this.quotationCode = code;
        this.quoteNumber = this.quotationCode;
    } else {
        // Ensure trailing number is padded to 5 digits
        const formatted = this.quotationCode.replace(/(\d+)$/, (match) => match.length < 5 ? match.padStart(5, '0') : match);
        this.quotationCode = formatted;
        this.quoteNumber = formatted;
    }
    // Auto-calculate grand total & balance
    if (Array.isArray(this.items)) {
        this.items.forEach(i => {
            const p = Number(i.unitPrice || 0);
            const q = Number(i.quantity || 1);
            if (p < 0) {
                i.discount = 0;
                i.subtotal = +(q * p).toFixed(2);
            } else {
                i.discount = Math.max(0, Number(i.discount || 0));
                i.subtotal = +(q * p - q * i.discount).toFixed(2);
            }
        });
    }

    this.totalAmount = (this.items || []).reduce((sum, i) => sum + (Number(i.quantity || 0) * Number(i.unitPrice || 0)), 0);
    const itemDiscounts = (this.items || []).reduce((sum, i) => {
        const p = Number(i.unitPrice || 0);
        if (p < 0) return sum;
        return sum + (Math.max(0, Number(i.discount || 0)) * Math.max(0, Number(i.quantity || 1)));
    }, 0);
    const totalDiscount = Math.max(0, Math.max(Number(this.discount || 0), itemDiscounts));
    this.discount = totalDiscount;
    this.grandTotal = Math.max(0, (this.totalAmount || 0) + (this.laborCost || 0) + (this.tax || 0) - (this.discount || 0));

    // Handle advance amount and balance calculation directly in currency (without forced percentage)
    if (this.advanceAmount > 0) {
        this.advanceAmount = +Number(this.advanceAmount).toFixed(2);
        if (this.grandTotal > 0) {
            this.advancePercentage = +((this.advanceAmount / this.grandTotal) * 100).toFixed(1);
        }
    } else if (this.advancePercentage > 0) {
        this.advanceAmount = +( (this.grandTotal * this.advancePercentage) / 100 ).toFixed(2);
    } else {
        this.advanceAmount = 0;
        this.advancePercentage = 0;
    }

    this.balanceAmount = Math.max(0, +( (this.grandTotal || 0) - (this.advanceAmount || 0) ).toFixed(2));
});

// Indexes for fast list queries, sorting, and search
quotationSchema.index({ deletedAt: 1, createdAt: -1 });
quotationSchema.index({ deletedAt: 1, documentType: 1, createdAt: -1 });
quotationSchema.index({ deletedAt: 1, status: 1, createdAt: -1 });
quotationSchema.index({ quoteNumber: 1 });
quotationSchema.index({ quotationCode: 1 });
quotationSchema.index({ vehicleNo: 1 });
quotationSchema.index({ customerId: 1, createdAt: -1 });

export default mongoose.model('Quotation', quotationSchema);
