import express from 'express';
import { getSettings, updateSettings, getDocumentTerms, updateDocumentTerms, getWarrantyOptions, addWarrantyOption, deleteWarrantyOption } from '../controllers/settingsController.js';
import { protect } from '../middleware/authMiddleware.js';
import { requirePermission, requireAnyPermission } from '../middleware/permissionMiddleware.js';

const router = express.Router();

router.use(protect);

router.route('/')
    .get(getSettings)
    .put(requirePermission('admin.settings'), updateSettings);

// Default Terms & Conditions for new invoices / quotations / estimates
router.route('/document-terms')
    .get(getDocumentTerms)
    .put(requireAnyPermission('invoices.create', 'sales.create', 'sales.edit', 'sales.manage'), updateDocumentTerms);

// Saved warranty texts suggested on quotations / estimates
const canEditSalesDocs = requireAnyPermission('invoices.create', 'sales.create', 'sales.edit', 'sales.manage');
router.route('/warranty-options')
    .get(getWarrantyOptions)
    .post(canEditSalesDocs, addWarrantyOption);
router.delete('/warranty-options/:id', canEditSalesDocs, deleteWarrantyOption);

export default router;
