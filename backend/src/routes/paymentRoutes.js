import express from 'express';
import {
    createPayment, createVoucher, getPayments, getPaymentById, clearPaymentCheque, updatePaymentChequeStatus,
    searchLinkableDocuments, getDocumentPaymentSummary, getDocumentPaymentLedger, downloadPaymentReceipt, sendPaymentSms, previewPaymentSms, cancelPayment, updatePayment
} from '../controllers/paymentController.js';
import { protect } from '../middleware/authMiddleware.js';
import { requirePermission } from '../middleware/permissionMiddleware.js';

const router = express.Router();
router.use(protect);

router
    .route('/')
    .get(requirePermission('payments.view'), getPayments)
    .post(requirePermission('payments.manage'), createPayment);

router.post('/voucher', requirePermission('payments.manage'), createVoucher);
router.get('/linkable-documents', requirePermission('payments.view'), searchLinkableDocuments);
router.get('/document-summary/:documentId', requirePermission('payments.view'), getDocumentPaymentSummary);
router.get('/document-ledger/:documentId', requirePermission('payments.view'), getDocumentPaymentLedger);

router.get('/:id/receipt', requirePermission('payments.view'), downloadPaymentReceipt);
router.post('/:id/send-sms', requirePermission('payments.view'), sendPaymentSms);
router.post('/:id/sms-preview', requirePermission('payments.view'), previewPaymentSms);
router.route('/:id')
    .get(requirePermission('payments.view'), getPaymentById)
    .put(requirePermission('payments.manage'), updatePayment);
router.put('/:id/clear', requirePermission('payments.manage'), clearPaymentCheque);
router.put('/:id/status', requirePermission('payments.manage'), updatePaymentChequeStatus);
router.put('/:id/cancel', requirePermission('payments.manage'), cancelPayment);
router.post('/:id/cancel', requirePermission('payments.manage'), cancelPayment);

export default router;
