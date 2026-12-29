import express from 'express';
import mongoose from 'mongoose';
import { createServer } from 'http';
import dotenv from 'dotenv';
import cors from 'cors';
import morgan from 'morgan';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import authRoutes from './routes/authRoutes.js';
import categoryRoutes from './routes/categoryRoutes.js';
import brandRoutes from './routes/brandRoutes.js';
import uomRoutes from './routes/uomRoutes.js';
import productRoutes from './routes/productRoutes.js';
import customerRoutes from './routes/customerRoutes.js';
import publicRoutes from './routes/publicRoutes.js';
import { sendPublicDocumentSms } from './services/smsService.js';
import { requestContextMiddleware } from './utils/requestContext.js';
import Quotation from './models/Quotation.js';
import Invoice from './models/Invoice.js';
import asyncHandler from 'express-async-handler';
import { protect } from './middleware/authMiddleware.js';
import userRoutes from './routes/userRoutes.js';
import salesOrderRoutes from './routes/salesOrderRoutes.js';
import warehouseRoutes from './routes/warehouseRoutes.js';
import stockRoutes from './routes/stockRoutes.js';
import supplierRoutes from './routes/supplierRoutes.js';
import purchaseOrderRoutes from './routes/purchaseOrderRoutes.js';
import grnRoutes from './routes/grnRoutes.js';
import invoiceRoutes from './routes/invoiceRoutes.js';
import billRoutes from './routes/billRoutes.js';
import paymentRoutes from './routes/paymentRoutes.js';
import bomRoutes from './routes/bomRoutes.js';
import productionOrderRoutes from './routes/productionOrderRoutes.js';
import customerReturnRoutes from './routes/customerReturnRoutes.js';
import creditNoteRoutes from './routes/creditNoteRoutes.js';
import damageRoutes from './routes/damageRoutes.js';
import supplierReturnRoutes from './routes/supplierReturnRoutes.js';
import repairRoutes from './routes/repairRoutes.js';
import hrRoutes from './routes/hrRoutes.js';
import payrollRoutes from './routes/payrollRoutes.js';
import inventoryRecipeRoutes from './routes/inventoryRecipeRoutes.js';

import reportsRoutes from './routes/reportsRoutes.js';
import settingsRoutes from './routes/settingsRoutes.js';
import importRoutes from './routes/importRoutes.js';
import syncRoutes from './routes/syncRoutes.js';
import exportRoutes from './routes/exportRoutes.js';
import auditRoutes from './routes/auditRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import processTemplateRoutes from './routes/processTemplateRoutes.js';
import productionBatchRoutes from './routes/productionBatchRoutes.js';
import qcRoutes from './routes/qcRoutes.js';
import crmRoutes from './routes/crmRoutes.js';
import projectRoutes from './routes/projectRoutes.js';
import exportShipmentRoutes from './routes/exportShipmentRoutes.js';
import pettyCashRoutes from './routes/pettyCashRoutes.js';
import fixedAssetRoutes from './routes/fixedAssetRoutes.js';
import bankAccountRoutes from './routes/bankAccountRoutes.js';
import machineRoutes from './routes/machineRoutes.js';
import { initSocket } from './services/socketService.js';
import './services/autoBackupService.js'; // Initialize automated backup listener
import { initCertificationAlerts } from './services/certificationAlertService.js';
import { initMongoClusterBackup } from './services/mongoClusterBackupService.js';
import gatePassRoutes from './routes/gatePassRoutes.js';
import expenseRoutes from './routes/expenseRoutes.js';
import vehicleModelRoutes from './routes/vehicleModelRoutes.js';
import insuranceCompanyRoutes from './routes/insuranceCompanyRoutes.js';
import smsRoutes from './routes/smsRoutes.js';

import { seedDefaults } from './utils/seedDefaults.js';

import connectDB from './config/db.js';
import { notFound, errorHandler } from './middleware/errorMiddleware.js';

// Load environment variables
dotenv.config({ path: path.join(__dirname, '../.env') });
dotenv.config();


connectDB().then(async () => {
    await seedDefaults();
    try {
        // Drop problematic legacy index if it exists
        const { default: PettyCash } = await import('./models/PettyCash.js');
        await PettyCash.collection.dropIndex('voucherCode_1').catch(() => {});
        const { default: ProductionBatch } = await import('./models/ProductionBatch.js');
        await ProductionBatch.collection.dropIndex('batchCode_1').catch(() => {});
        await ProductionBatch.collection.dropIndex('batchNumber_1').catch(() => {});

        
        const { default: excelService } = await import('./services/excelService.js');
        await excelService.syncAllFilesToDB();
    } catch (err) {
        console.error('[Startup] Excel Sync failed:', err.message);
    }
});

const app = express();

// Trust reverse proxy (needed for hosting environments behind Nginx / Cloudflare / cPanel / Netlify / Render)
app.set('trust proxy', 1);

// Security & parsing middleware
app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginEmbedderPolicy: false,
}));
app.use(cors({
    origin: function (origin, callback) {
        const defaultOrigins = [
            'https://manage.glxgroup.lk',
            'http://manage.glxgroup.lk',
            'https://manage-v1.glxgroup.lk',
            'https://glx-raxwo.netlify.app',
            'https://glx-4a76.onrender.com',
            'https://glx-industries.netlify.app',
            'https://glxindustries.netlify.app',
            'https://export-lanka.netlify.app',
            'http://localhost:5173',
            'http://localhost:3000',
            'http://localhost:5000'
        ];
        const allowedOrigins = process.env.FRONTEND_URL 
            ? process.env.FRONTEND_URL.split(',').map(o => o.trim()) 
            : [];
        const allAllowed = [...new Set([...allowedOrigins, ...defaultOrigins])];
        if (!origin || allAllowed.includes(origin) || allAllowed.includes(origin.replace(/\/$/, '')) || origin.includes('glxgroup.lk')) {
            callback(null, true);
        } else {
            callback(null, true);
        }
    },
    credentials: true,
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Remember the user's "Also send SMS to manager?" answer (X-Manager-Sms header) for this request
app.use(requestContextMiddleware);

// Recursive request body sanitizer to prevent Mongoose Date/ID casting errors
const cleanRequestBody = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
        obj.forEach(item => cleanRequestBody(item));
        return;
    }
    if (Object.prototype.hasOwnProperty.call(obj, 'createdAt')) {
        delete obj.createdAt;
    }
    if (Object.prototype.hasOwnProperty.call(obj, 'updatedAt')) {
        delete obj.updatedAt;
    }
    if (obj._id === '' || (obj._id && typeof obj._id === 'object' && Object.keys(obj._id).length === 0)) {
        delete obj._id;
    }
    for (const key in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, key) && typeof obj[key] === 'object') {
            cleanRequestBody(obj[key]);
        }
    }
};


// Recursive query sanitizer to prevent invalid Date/ID casting errors from empty objects
const cleanRequestQuery = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    for (const key in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
            const val = obj[key];
            if (val && typeof val === 'object') {
                if (Object.keys(val).length === 0) {
                    delete obj[key];
                } else {
                    cleanRequestQuery(val);
                }
            } else if (val === 'undefined' || val === 'null' || val === '' || val === '{}') {
                delete obj[key];
            }
        }
    }
};

app.use((req, res, next) => {
    if (req.query) {
        cleanRequestQuery(req.query);
    }
    next();
});


app.use((req, res, next) => {
    if (req.body) {
        cleanRequestBody(req.body);
    }
    next();
});

// Prevent browser caching on sensitive API routes (ERR-005 fix)
app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    next();
});


// Logging in dev
if (process.env.NODE_ENV === 'development') {
    app.use(morgan('dev'));
}

// Rate limiting for auth routes (prevents brute force)
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 100, // 100 login attempts per 15 min
    message: 'Too many login attempts, please try again later',
    standardHeaders: true,
    legacyHeaders: false,
});

// Public routes (no authentication required)
app.use('/api/public', publicRoutes);
app.get('/api/public/payslip/:id', asyncHandler(async (req, res) => {
    const { getPublicPayslip } = await import('./controllers/hrController.js');
    await getPublicPayslip(req, res);
}));

// API Routes
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/brands', brandRoutes);
app.use('/api/uoms', uomRoutes);
app.use('/api/products', productRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/users', userRoutes);
app.use('/api/sales-orders', salesOrderRoutes);
app.use('/api/warehouses', warehouseRoutes);
app.use('/api/stock', stockRoutes);
app.use('/api/suppliers', supplierRoutes);
app.use('/api/purchase-orders', purchaseOrderRoutes);
app.use('/api/grns', grnRoutes);
app.use('/api/inventory-recipes', inventoryRecipeRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/bills', billRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/boms', bomRoutes);
app.use('/api/production-orders', productionOrderRoutes);
app.use('/api/customer-returns', customerReturnRoutes);
app.use('/api/credit-notes', creditNoteRoutes);
app.use('/api/damages', damageRoutes);
app.use('/api/supplier-returns', supplierReturnRoutes);
app.use('/api/repairs', repairRoutes);
app.use('/api/hr', hrRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/import', importRoutes);
app.use('/api/sync', syncRoutes);
app.use('/api/export', exportRoutes);
app.use('/api/exports', exportRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/process-templates', processTemplateRoutes);
app.use('/api/production-batches', productionBatchRoutes);
app.use('/api/qc', qcRoutes);
app.use('/api/crm', crmRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/export-shipments', exportShipmentRoutes);
app.use('/api/petty-cash', pettyCashRoutes);
app.use('/api/finance/petty-cash', pettyCashRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/finance/fixed-assets', fixedAssetRoutes);
app.use('/api/finance/bank-accounts', bankAccountRoutes);
app.use('/api/production/machines', machineRoutes);
app.use('/api/vehicle-models', vehicleModelRoutes);
app.use('/api/insurance-companies', insuranceCompanyRoutes);
app.use('/api/sms', smsRoutes);



// Unified sharing endpoint (Supports Customer, Manager, or Both recipients)
app.post('/api/documents/:id/share-sms', protect, asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { 
        phone, 
        documentType, 
        customMessage,
        sendToCustomer = true,
        customerPhone,
        sendToManager = false,
        managerPhone,
        saveToCustomer
    } = req.body;
    
    let doc;
    if (documentType === 'invoice') {
        doc = await Invoice.findById(id);
    } else if (documentType === 'payment') {
        // Payment receipt or cancellation SMS: the text always comes from the SMS window
        doc = await (await import('./models/Payment.js')).default.findById(id);
        if (doc && !customMessage) {
            res.status(400);
            throw new Error('SMS text is missing');
        }
    } else {
        doc = await Quotation.findById(id);
    }
    
    if (!doc) {
        res.status(404);
        throw new Error('Document not found');
    }
    
    if (!doc.publicToken) {
        doc.publicToken = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
        await doc.save();
    }
    
    let hostOrigin = 'http://localhost:5173';
    if (req.headers.origin) {
        hostOrigin = req.headers.origin;
    } else if (req.headers.referer) {
        try {
            hostOrigin = new URL(req.headers.referer).origin;
        } catch {
            hostOrigin = req.headers.referer;
        }
    } else if (process.env.FRONTEND_URL) {
        hostOrigin = process.env.FRONTEND_URL.split(',')[0].trim();
    }

    const actualCustomerPhone = (customerPhone || phone || '').trim();
    let customerDispatched = false;
    let managerDispatched = false;
    const failures = [];

    if (sendToCustomer && !actualCustomerPhone) {
        failures.push('Customer: no phone number given');
    }

    // 1. Send to Customer if selected
    if (sendToCustomer && actualCustomerPhone) {
        const customerResult = await sendPublicDocumentSms(
            doc, 
            actualCustomerPhone, 
            documentType || (doc.documentType || 'quotation'), 
            hostOrigin, 
            customMessage,
            { skipManagerDuplicate: true, exactMessage: documentType === 'payment' }
        );
        customerDispatched = customerResult?.status === 'sent';
        if (!customerDispatched) {
            failures.push(`Customer (${actualCustomerPhone}): ${customerResult?.error || 'SMS failed'}`);
        }

        if (saveToCustomer === true) {
            try {
                if (doc.customerId) {
                    const Customer = (await import('./models/Customer.js')).default;
                    await Customer.findByIdAndUpdate(doc.customerId, {
                        $set: { 'primaryContact.phone': actualCustomerPhone, phone: actualCustomerPhone }
                    });
                }
                doc.customerPhone = actualCustomerPhone;
                await doc.save();
            } catch (e) {
                console.error('[Save Phone to Customer Error]:', e.message);
            }
        }
    }

    // 2. Send to Manager if selected
    if (sendToManager) {
        const Settings = (await import('./models/Settings.js')).default;
        const settings = await Settings.findOne();
        const actualManagerPhone = (managerPhone || settings?.managerSmsPhone || '').trim();

        if (!actualManagerPhone) {
            failures.push('Manager: no manager phone number');
        } else {
            const token = doc.publicToken;
            const link = `${hostOrigin}/public/documents/${token}`;
            const docCode = doc.quoteNumber || doc.quotationCode || doc.invoiceNumber || doc.paymentNumber || doc._id.toString();
            const clientName = doc.customerName || doc.vehicleOwner || doc.partyName || 'Valued Customer';
            const docTypeTitle = (documentType === 'payment' ? 'Payment' : documentType === 'estimate' ? 'Estimate' : (documentType === 'invoice' ? 'Invoice' : 'Quotation'));

            const managerMsg = customMessage
                ? `[Manager Copy - ${docTypeTitle}] ${customMessage}`
                : `[Manager Copy] ${docTypeTitle} ${docCode} (${clientName}) sent for Review: ${link}`;

            const { sendSmsViaGateway } = await import('./services/smsService.js');
            const managerResult = await sendSmsViaGateway(actualManagerPhone, managerMsg);

            const SmsLog = (await import('./models/SmsLog.js')).default;
            await SmsLog.create({
                supplierName: `Manager (${docTypeTitle})`,
                supplierPhone: actualManagerPhone,
                message: managerMsg,
                status: managerResult.status,
                errorMessage: managerResult.error || null
            });
            managerDispatched = managerResult.status === 'sent';
            if (!managerDispatched) {
                failures.push(`Manager (${actualManagerPhone}): ${managerResult.error || 'SMS failed'}`);
            }
        }
    }

    const messages = [];
    if (customerDispatched) messages.push(`Customer (${actualCustomerPhone})`);
    if (managerDispatched) messages.push('Manager');

    if (failures.length > 0) {
        // Tell the user the real reason instead of a fake "sent" message
        return res.status(422).json({
            success: false,
            sent: messages,
            message: `${messages.length ? `Sent to ${messages.join(' & ')}. ` : ''}SMS NOT sent - ${failures.join(' | ')}`
        });
    }

    if (messages.length > 0) {
        res.json({ success: true, message: `SMS dispatched successfully to ${messages.join(' & ')}!` });
    } else {
        res.json({ success: true, message: 'No SMS sent (Recipients unselected or skipped)' });
    }
}));

// Authenticated PDF document download endpoint
app.get('/api/documents/:id/download-pdf', protect, asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { documentType } = req.query;
    const { generateDocumentPDF } = await import('./services/documentPdfService.js');
    const Settings = (await import('./models/Settings.js')).default;
    const settings = await Settings.findOne().lean();
    
    let doc;
    const docType = documentType || 'quotation';
    if (docType === 'invoice') {
        doc = await Invoice.findById(id)
            .populate('customerId', 'displayName companyName primaryContact billingAddress')
            .populate('items.productId', 'name productCode uom basePrice sku')
            .lean();
    } else {
        doc = await Quotation.findById(id)
            .populate('customerId', 'displayName companyName primaryContact billingAddress')
            .populate('introducer', 'firstName lastName callingName employeeCode')
            .populate('items.product', 'name productCode uom basePrice sku')
            .lean();
    }
    
    if (!doc) {
        res.status(404);
        throw new Error('Document not found');
    }
    
    const docCode = doc.quotationCode || doc.invoiceNumber || doc.quoteNumber || doc._id.toString();
    const filename = `${docType}_${String(docCode).replace(/[\\/:*?"<>|]/g, '_')}.pdf`;
    
    const pdfBuffer = await generateDocumentPDF({ doc, docType, settings });
    
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(pdfBuffer);
}));

// Next document ID endpoint (read-only candidate generation for UI visibility)
app.get('/api/documents/next-number', protect, asyncHandler(async (req, res) => {
    const { type } = req.query; // 'invoice' | 'proforma' | 'quotation' | 'estimate'
    let prefix = 'JA/INV';
    let seqKey = 'invoice';
    let modelName = 'Invoice';
    let fieldName = 'invoiceNumber';

    if (type === 'proforma') {
        prefix = 'JA/PI';
        seqKey = 'proforma_invoice';
        modelName = 'Invoice';
        fieldName = 'invoiceNumber';
    } else if (type === 'quotation') {
        prefix = 'JA/QT';
        seqKey = 'quotation';
        modelName = 'Quotation';
        fieldName = 'quotationCode';
    } else if (type === 'estimate') {
        prefix = 'JA/EST';
        seqKey = 'estimate';
        modelName = 'Quotation';
        fieldName = 'quotationCode';
    }

    const { default: Counter } = await import('./models/Counter.js');
    const counter = await Counter.findById(seqKey);
    let currentSeq = counter ? counter.sequence : 0;
    let nextSeq = currentSeq + 1;
    let seqFormatted = String(nextSeq).padStart(5, '0');
    let candidate = `${prefix}/${seqFormatted}`;

    const Model = mongoose.model(modelName);
    while (await Model.findOne({ [fieldName]: candidate })) {
        nextSeq++;
        seqFormatted = String(nextSeq).padStart(5, '0');
        candidate = `${prefix}/${seqFormatted}`;
    }

    res.json({ success: true, nextNumber: candidate });
}));

// Health check endpoint
app.get('/api/health', (req, res) => {
    res.json({
        success: true,
        message: 'Server is running',
        timestamp: new Date().toISOString(),
    });
});

// Serve static uploaded files (employee docs, vehicle photos, etc.)
const candidateUploadPaths = [
    path.resolve('uploads'),
    path.join(__dirname, '../../uploads'),
    path.join(__dirname, '../uploads'),
];
const uploadsPath = candidateUploadPaths.find(p => fs.existsSync(p)) || path.resolve('uploads');
if (!fs.existsSync(uploadsPath)) {
    fs.mkdirSync(uploadsPath, { recursive: true });
}
app.use('/uploads', express.static(uploadsPath));

// Serve static files in production (React build)
const candidateDistPaths = [
    path.join(__dirname, '../../frontend/dist'),
    path.resolve('frontend/dist'),
    path.resolve('dist'),
    path.resolve('../frontend/dist'),
];
const frontendDistPath = candidateDistPaths.find(p => fs.existsSync(p));

if (frontendDistPath) {
    // index.html must never be cached (so a deploy is picked up at once);
    // hashed files in /assets never change, so they can be cached for a year.
    const noCache = (res) => {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    };
    app.use(express.static(frontendDistPath, {
        setHeaders: (res, filePath) => {
            if (filePath.endsWith('.html')) {
                noCache(res);
            } else if (/[\\/]assets[\\/]/.test(filePath)) {
                res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
        },
    }));
    app.get('/*splat', (req, res, next) => {
        // Skip for API routes and uploads so they can reach notFound/errorHandler
        if (req.originalUrl.startsWith('/api') || req.originalUrl.startsWith('/uploads')) {
            return next();
        }
        // A missing JS/CSS file (old version after a deploy) must be a 404, not index.html,
        // so the browser reports the error and the app reloads itself onto the new version.
        if (req.originalUrl.startsWith('/assets/')) {
            return res.status(404).end();
        }
        noCache(res);
        res.sendFile(path.join(frontendDistPath, 'index.html'));
    });
} else {
    app.get('/', (req, res) => {
        res.json({
            success: true,
            message: 'GLX Factory ERP API is running',
            timestamp: new Date().toISOString(),
        });
    });
}

// Error handling (must be LAST)
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;

const httpServer = createServer(app);
const io = initSocket(httpServer);
// Initialise certification expiry alert cron (daily 08:00 AM)
initCertificationAlerts(io);
// Initialise hourly secondary MongoDB cluster backup (Asia/Colombo)
initMongoClusterBackup();

httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`✓ Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
});