import React, { useState, useEffect, useRef, useMemo } from 'react';
import api from '../api/axios';
import { format } from 'date-fns';
import {
    Plus, FileText, Trash2, Send,
    MapPin, Clock, X, ShoppingCart, Edit, Eye, Download, Search, Image as ImageIcon, Printer, CheckCircle, RotateCcw, Briefcase,
    Calendar, LayoutList, LayoutGrid, XCircle, Ban, Sparkles, Save, AlertCircle, Receipt, Lock
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import Modal from '../components/ui/Modal';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import Table from '../components/ui/Table';
import Badge from '../components/ui/Badge';
import PageHeader from '../components/ui/PageHeader';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import CreatableCombobox from '../components/ui/CreatableCombobox';
import { masterDataApi } from '../features/masterData/masterDataApi';
import { getSalesRepOptions, saveSalesRep } from '../utils/salesRepService';
import { getSavedTerms, saveDefaultTerms, fetchDefaultTerms } from '../utils/termsService';
import { fetchWarrantyOptions } from '../utils/warrantyService';
import WarrantyField from '../components/ui/WarrantyField';
import { useSettings } from '../features/settings/useSettings';
import DocumentPrintView from '../components/print/DocumentPrintView';
import PaymentReceiptPrintView from '../components/print/PaymentReceiptPrintView';
import ShareDocumentSmsModal from '../components/ShareDocumentSmsModal';
import { openPdfTab, closePdfTab, downloadAndOpenDocumentPdf } from '../utils/autoDocumentPdf';
import { exportDocumentToPDF, exportElementToPDF, printDocumentAsPDF, printElementAsPDF, buildDocumentFileName } from '../utils/dataExport';
import { getApiUrl } from '../api/config';
import { translateText, detectLanguage } from '../utils/translationService';
import { usePermission } from '../hooks/usePermission';
import { getDocumentEditHistory, formatEditItem } from '../utils/editHistoryUtils';
import DocumentEditLogModal from '../components/common/DocumentEditLogModal';
import { useAuthStore } from '../store/authStore';
import AddBankAccountButton from '../components/finance/AddBankAccountButton';
import PaymentLedgerButton from '../components/finance/PaymentLedgerButton';
import { saveFormDraft, getFormDraft, clearFormDraft, formatDraftTime } from '../utils/draftStorageUtils';

const fmt = (n) => new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', minimumFractionDigits: 2 }).format(n || 0);

const formatDate = (dateStr) => {
    if (!dateStr) return '—';
    try {
        return new Date(dateStr).toLocaleDateString('en-GB', {
            day: '2-digit',
            month: 'short',
            year: 'numeric'
        });
    } catch (e) {
        return String(dateStr);
    }
};

const QuotationsPage = ({ embedded = false, initialTab = null }) => {
    const navigate = useNavigate();
    const { user: currentUser } = useAuthStore();
    const currentSalesPerson = (currentUser?.fullName || `${currentUser?.firstName || ''} ${currentUser?.lastName || ''}`.trim()) || 'Asanka';
    const { hasPermission, isAdmin } = usePermission();
    const canCreate = isAdmin || hasPermission('sales.create');
    const canEdit = isAdmin || hasPermission('sales.edit');
    const canDelete = isAdmin || hasPermission('sales.delete');
    const queryClient = useQueryClient();
    const { data: settingsData } = useSettings();
    const settings = settingsData?.data;
    const [quotations, setQuotations] = useState([]);
    const [products, setProducts] = useState([]);
    const [customers, setCustomers] = useState([]);
    const [employees, setEmployees] = useState([]);
    const [users, setUsers] = useState([]);
    const [vehicleModels, setVehicleModels] = useState([]);
    const [insuranceCompanies, setInsuranceCompanies] = useState([]);
    const [nextQuoteNumber, setNextQuoteNumber] = useState('');
    const [initialQuoteTerms, setInitialQuoteTerms] = useState(null);
    const [isSavingDefaultTerms, setIsSavingDefaultTerms] = useState(false);
    // Refresh the shared default terms from the server so "New Quotation/Estimate" starts with the latest saved text.
    useEffect(() => { fetchDefaultTerms(); }, []);
    const [isConfirmQuoteTermsOpen, setIsConfirmQuoteTermsOpen] = useState(false);
    const [loading, setLoading] = useState(true);
    const [isFormOpen, setIsFormOpen] = useState(false);
    const [isPreviewOpen, setIsPreviewOpen] = useState(false);
    const [shareModalOpen, setShareModalOpen] = useState(false);
    const [previewQuote, setPreviewQuote] = useState(null);
    const [editing, setEditing] = useState(null);
    const [deleting, setDeleting] = useState(null);
    const [saving, setSaving] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [searchParams] = useSearchParams();
    const typeFromUrl = searchParams.get('type') || '';
    const [documentTypeFilter, setDocumentTypeFilter] = useState(typeFromUrl);

    useEffect(() => {
        if (typeFromUrl) {
            setDocumentTypeFilter(typeFromUrl);
        }
    }, [typeFromUrl]);
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [viewMode, setViewMode] = useState('table');
    const [activeTab, setActiveTab] = useState(initialTab || 'all');
    const [useSinhalaLanguage, setUseSinhalaLanguage] = useState(false);
    const [previewIncludeHeader, setPreviewIncludeHeader] = useState(true);
    const [selectedLogDoc, setSelectedLogDoc] = useState(null);

    useEffect(() => {
        if (initialTab) {
            setActiveTab(initialTab);
        }
    }, [initialTab]);

    const printRef = useRef();
    const directExportRef = useRef();
    const [directExportDoc, setDirectExportDoc] = useState(null);

    const handlePrintDocument = () => {
        if (printRef.current) {
            printElementAsPDF(printRef.current);
        }
    };

    const handleDirectDownloadPDF = async (quote) => {
        try {
            toast.loading('Preparing Document PDF...', { id: 'pdf-direct-download' });
            setDirectExportDoc(quote);
            setTimeout(async () => {
                try {
                    if (directExportRef.current) {
                        const docNumber = quote.quoteNumber || quote.quotationCode || 'document';
                        const docType = quote.documentType || 'quotation';
                        const custName = quote.customerName || quote.vehicleOwner || quote.customerId?.companyName || '';
                        const fileName = buildDocumentFileName(docType, docNumber, custName);
                        await exportElementToPDF(directExportRef.current, fileName);
                        toast.success('PDF downloaded successfully!', { id: 'pdf-direct-download' });
                    } else {
                        toast.error('Failed to generate PDF', { id: 'pdf-direct-download' });
                    }
                } catch (err) {
                    console.error('PDF export error:', err);
                    toast.error('Failed to download PDF', { id: 'pdf-direct-download' });
                } finally {
                    setDirectExportDoc(null);
                }
            }, 600);
        } catch (e) {
            toast.error('Error generating PDF', { id: 'pdf-direct-download' });
            setDirectExportDoc(null);
        }
    };

    // Form inputs state
    const initialSavedTerms = getSavedTerms('quotation');
    const [formData, setFormData] = useState({
        documentType: 'quotation',
        quoteNumber: '', 
        customerId: '',
        customerName: '',
        customerEmail: '',
        customerPhone: '',
        customerAddress: '',
        insuranceCompany: '',
        vehicleOwner: '',
        vehicleNo: '',
        vehicleModel: '',
        jobCaption: '',
        salesRep: currentSalesPerson,
        branch: 'JA-ELA',
        numberPlateImage: '',
        lorryBodyImage: '',
        photos: [],
        bodyDimensions: { length: '8 Feet 5 Inch', width: '67 Inch', height: '5 Feet 6 Inch' },
        specifications: ['Non Rivet White Color Body', 'Japan Model Original Corner Set Bar', 'Rear 2 Doors (Waterproof Board)', 'Rear Gutter & Footboard'],
        warrantyInfo: '10 Years For Body Structure, 10 Years Full Body Waterproofing, 03 Years For All Doors.',
        conditionOfPayments: initialSavedTerms.conditionOfPayments,
        completionOfWork: initialSavedTerms.completionOfWork,
        validityQuotation: initialSavedTerms.validityQuotation,
        warrantyCondition: initialSavedTerms.warrantyCondition,
        showWarranty: false,
        remarks: initialSavedTerms.remarks,
        status: 'draft',
        items: [{ product: '', productName: '', productTranslation: '', description: '', quantity: 1, unitPrice: 0, discount: 0, subtotal: 0 }],
        totalAmount: 0, 
        laborCost: 0,
        advanceAmount: 0,
        balanceAmount: 0,
        discount: 0,
        tax: 0,
        grandTotal: 0,
        expiryDate: '', 
        notes: ''
    });

    // ── Form Draft Persistence for QuotationsPage Modal ──
    const [hasRestoredModalDraft, setHasRestoredModalDraft] = useState(false);
    const [modalDraftSavedTime, setModalDraftSavedTime] = useState(null);
    const isRestoringModalDraftRef = useRef(false);

    const modalDraftKey = useMemo(() => {
        const dType = formData?.documentType || 'quotation';
        return editing ? `quotepage_${dType}_edit_${editing._id}` : `quotepage_${dType}_new`;
    }, [formData?.documentType, editing]);

    // Auto-save modal draft whenever formData changes while modal is open
    useEffect(() => {
        if (!isFormOpen || isRestoringModalDraftRef.current) return;

        const hasData = Boolean(
            (formData.customerName && formData.customerName.trim()) ||
            (formData.customerPhone && formData.customerPhone.trim()) ||
            (formData.vehicleNo && formData.vehicleNo.trim()) ||
            (formData.items && formData.items.some(it => (it.productName && it.productName.trim()) || (it.description && it.description.trim()) || it.unitPrice > 0)) ||
            (formData.notes && formData.notes.trim())
        );

        if (!hasData) return;

        const timer = setTimeout(() => {
            saveFormDraft(modalDraftKey, formData);
        }, 500);

        return () => clearTimeout(timer);
    }, [isFormOpen, modalDraftKey, formData]);

    // Warn before closing tab or refresh while modal has unsaved content
    useEffect(() => {
        const hasUnsavedContent = isFormOpen && Boolean(
            (formData.customerName && formData.customerName.trim()) ||
            (formData.vehicleNo && formData.vehicleNo.trim()) ||
            (formData.items && formData.items.some(it => it.productName || it.unitPrice > 0))
        );

        const handleBeforeUnload = (e) => {
            if (hasUnsavedContent && !saving) {
                e.preventDefault();
                e.returnValue = '';
            }
        };

        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [isFormOpen, formData, saving]);

    const handleDiscardModalDraft = () => {
        clearFormDraft(modalDraftKey);
        setHasRestoredModalDraft(false);
        setModalDraftSavedTime(null);
        openForm(null, formData.documentType || 'quotation');
        toast.success('Draft cleared! Form reset to blank.');
    };

    // Revert Conversion State
    const [isRevertModalOpen, setIsRevertModalOpen] = useState(false);
    const [revertQuote, setRevertQuote] = useState(null);
    const [revertAdminPassword, setRevertAdminPassword] = useState('');
    const [reverting, setReverting] = useState(false);

    // Autocomplete UI state
    const [customerSearch, setCustomerSearch] = useState('');
    const [showCustomerSuggestions, setShowCustomerSuggestions] = useState(false);
    const [showProductSuggestions, setShowProductSuggestions] = useState(null);
    const [hoveredProductSuggestion, setHoveredProductSuggestion] = useState(null);

    // Convert to Project Dialog State
    const [isConvertToProjectOpen, setIsConvertToProjectOpen] = useState(false);
    const [convertProjectYard, setConvertProjectYard] = useState('');
    const [convertProjectEmployees, setConvertProjectEmployees] = useState([]);
    const [isProjectAdvanceChecked, setIsProjectAdvanceChecked] = useState(false);
    const [projectAdvanceAmount, setProjectAdvanceAmount] = useState(0);
    const [projectAdvanceMethod, setProjectAdvanceMethod] = useState('cash');
    const [projectAdvanceBankAccountId, setProjectAdvanceBankAccountId] = useState('');
    const [projectAdvanceReference, setProjectAdvanceReference] = useState('');
    const [bankAccounts, setBankAccounts] = useState([]);

    // Convert to Invoice Confirmation State
    const [convertingQuote, setConvertingQuote] = useState(null);
    const [convertingType, setConvertingType] = useState('commercial');
    const [converting, setConverting] = useState(false);

    // Post-Action SMS Confirmation State (Create, Edit, Convert)
    const [postActionSms, setPostActionSms] = useState({
        isOpen: false,
        docId: null,
        docType: 'quotation',
        doc: null,
        actionTitle: '',
        defaultPhone: '',
        initialCustomMessage: '',
        onFinish: null
    });

    // Cancel Quotation / Project Modal State
    const [cancelModalOpen, setCancelModalOpen] = useState(false);
    const [cancelModalType, setCancelModalType] = useState('quotation'); // 'quotation' | 'project'
    const [targetCancelQuote, setTargetCancelQuote] = useState(null);
    const [cancelReason, setCancelReason] = useState('');
    const [cancelling, setCancelling] = useState(false);

    // Record Advance Payment Modal State
    const [selectedPayQuote, setSelectedPayQuote] = useState(null);
    const [payAmount, setPayAmount] = useState('');
    const [payMethod, setPayMethod] = useState('cash');
    const [payBankAccountId, setPayBankAccountId] = useState('');
    const [payReference, setPayReference] = useState('');
    const [payCustomerPhone, setPayCustomerPhone] = useState('');
    const [sendPaySms, setSendPaySms] = useState(true);
    const [isSubmittingPay, setIsSubmittingPay] = useState(false);

    // Payment Receipt Printing State (Exact Invoice Receipt Format)
    const [receiptToPrint, setReceiptToPrint] = useState(null);
    const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);
    const [sendingReceiptSms, setSendingReceiptSms] = useState(false);
    const receiptPrintRef = useRef(null);

    // View Past Receipts for a Quotation/Estimate
    const [receiptHistoryQuote, setReceiptHistoryQuote] = useState(null);
    const [quoteReceiptsList, setQuoteReceiptsList] = useState([]);
    const [isLoadingQuoteReceipts, setIsLoadingQuoteReceipts] = useState(false);
    const [cancellingQuotePayment, setCancellingQuotePayment] = useState(null);
    const [cancelQuotePayReason, setCancelQuotePayReason] = useState('');
    const [isCancellingQuotePay, setIsCancellingQuotePay] = useState(false);

    const handleConfirmCancelQuotePayment = async () => {
        if (!cancellingQuotePayment) return;
        setIsCancellingQuotePay(true);
        try {
            await api.put(`/payments/${cancellingQuotePayment._id}/cancel`, {
                reason: cancelQuotePayReason || 'Advance payment cancelled by user'
            });
            toast.success(`Payment ${cancellingQuotePayment.paymentNumber || ''} cancelled successfully`);
            setCancellingQuotePayment(null);
            setCancelQuotePayReason('');

            // Invalidate/refresh quotations
            fetchQuotations();

            // Refresh quote receipts list
            if (receiptHistoryQuote) {
                const res = await api.get(`/payments?documentId=${receiptHistoryQuote._id}`);
                setQuoteReceiptsList(res.data?.data || []);

                // Update receiptHistoryQuote state
                const cancelledAmt = Number(cancellingQuotePayment.amount || 0);
                setReceiptHistoryQuote(prev => {
                    const newAdv = Math.max(0, +(Number(prev.advanceAmount || 0) - cancelledAmt).toFixed(2));
                    const newBal = Math.max(0, +(Number(prev.grandTotal || 0) - newAdv).toFixed(2));
                    return {
                        ...prev,
                        advanceAmount: newAdv,
                        balanceAmount: newBal
                    };
                });
            }
        } catch (err) {
            console.error('Cancel payment error:', err);
            toast.error(err.response?.data?.message || 'Failed to cancel payment');
        } finally {
            setIsCancellingQuotePay(false);
        }
    };

    const fetchQuotations = async () => {
        try {
            setLoading(true);
            const { data } = await api.get('/crm/quotations?limit=1000');
            setQuotations(data.data || []);
        } catch (error) {
            toast.error('Failed to load quotations / estimates');
        } finally {
            setLoading(false);
        }
    };

    const summaryMetrics = useMemo(() => {
        let totalCount = quotations.length;
        let totalVal = 0;
        let qCount = 0;
        let qVal = 0;
        let estCount = 0;
        let estVal = 0;
        let convCount = 0;
        let convVal = 0;

        quotations.forEach(q => {
            const val = Number(q.grandTotal || q.totalAmount || 0);
            totalVal += val;
            const isEst = q.documentType === 'estimate' || q.quoteNumber?.startsWith('EST') || q.quoteNumber?.includes('/EST/') || q.quotationCode?.includes('/EST/');
            if (isEst) {
                estCount++;
                estVal += val;
            } else {
                qCount++;
                qVal += val;
            }
            if (q.status === 'converted') {
                convCount++;
                convVal += val;
            }
        });

        return { totalCount, totalVal, qCount, qVal, estCount, estVal, convCount, convVal };
    }, [quotations]);

    const filteredQuotations = useMemo(() => {
        const normalizeVeh = (v) => String(v || '').toLowerCase().replace(/[\s-]+/g, '');
        const qNorm = normalizeVeh(searchQuery);

        return quotations.filter((quote) => {
            const quoteVeh = (quote.vehicleNo || '').toLowerCase();
            const quoteVehNorm = normalizeVeh(quote.vehicleNo);

            const matchesSearch = 
                (quote.quoteNumber || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                (quote.quotationCode || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                quoteVeh.includes(searchQuery.toLowerCase()) ||
                (qNorm.length >= 2 && quoteVehNorm.includes(qNorm)) ||
                (quote.vehicleModel || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                (quote.insuranceCompany || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                (quote.customerName || quote.vehicleOwner || quote.customerId?.companyName || quote.customerId?.displayName || '').toLowerCase().includes(searchQuery.toLowerCase());
            
            // Tab filtering
            let matchesTab = true;
            const isEst = quote.documentType === 'estimate' || quote.quoteNumber?.startsWith('EST') || quote.quoteNumber?.includes('/EST/') || quote.quotationCode?.includes('/EST/');
            if (activeTab === 'quotation') matchesTab = !isEst;
            else if (activeTab === 'estimate') matchesTab = isEst;
            else if (activeTab === 'converted') matchesTab = quote.status === 'converted';

            const matchesStatus = statusFilter ? quote.status === statusFilter : true;
            const matchesDocType = documentTypeFilter ? quote.documentType === documentTypeFilter : true;

            // Date filtering
            let matchesDate = true;
            const rawDate = quote.date || quote.createdAt;
            if (rawDate) {
                const qDate = new Date(rawDate);
                if (startDate) {
                    matchesDate = matchesDate && qDate >= new Date(startDate);
                }
                if (endDate) {
                    const end = new Date(endDate);
                    end.setHours(23, 59, 59, 999);
                    matchesDate = matchesDate && qDate <= end;
                }
            } else if (startDate || endDate) {
                matchesDate = false;
            }

            return matchesSearch && matchesTab && matchesStatus && matchesDocType && matchesDate;
        });
    }, [quotations, searchQuery, activeTab, statusFilter, documentTypeFilter, startDate, endDate]);

    const fetchData = async () => {
        try {
            const [prodRes, custRes, empRes, userRes, bankRes] = await Promise.all([
                api.get('/products?limit=1000&status=active').catch(() => ({ data: { data: [] } })),
                api.get('/customers?limit=1000&status=active').catch(() => ({ data: { data: [] } })),
                api.get('/hr/employees?limit=500&status=active').catch(() => ({ data: { data: [] } })),
                api.get('/users?limit=500').catch(() => ({ data: { data: [] } })),
                api.get('/finance/bank-accounts').catch(() => ({ data: { data: [] } }))
            ]);
            setProducts(prodRes.data.data || []);
            setCustomers(custRes.data.data || []);
            setEmployees(empRes.data.data || []);
            setUsers(userRes.data.data || []);
            setBankAccounts(bankRes.data?.data || []);
        } catch (error) {
            console.error('Failed to load products/customers/employees/users/bank-accounts', error);
        }
    };

    const fetchVehicleAndInsuranceData = async () => {
        try {
            const [vRes, iRes] = await Promise.all([
                masterDataApi.getVehicleModels().catch(() => ({ data: [] })),
                masterDataApi.getInsuranceCompanies().catch(() => ({ data: [] }))
            ]);
            setVehicleModels(vRes.data || []);
            setInsuranceCompanies(iRes.data || []);
        } catch (error) {
            console.error('Failed to load vehicle models or insurance companies', error);
        }
    };

    const vehicleModelOptions = useMemo(() => {
        return (vehicleModels || []).map(m => ({ value: m.name, label: m.name }));
    }, [vehicleModels]);

    const insuranceCompanyOptions = useMemo(() => {
        return (insuranceCompanies || []).map(c => ({ value: c.name, label: c.name }));
    }, [insuranceCompanies]);

    const [salesRepsVersion, setSalesRepsVersion] = useState(0);

    useEffect(() => {
        const handleRepsUpdated = () => setSalesRepsVersion(v => v + 1);
        window.addEventListener('glx_sales_reps_updated', handleRepsUpdated);
        return () => window.removeEventListener('glx_sales_reps_updated', handleRepsUpdated);
    }, []);

    const salesRepOptions = useMemo(() => {
        const extra = [];
        if (currentSalesPerson) extra.push(currentSalesPerson);
        if (Array.isArray(employees)) {
            employees.forEach(e => {
                if (e.callingName) extra.push(e.callingName);
                if (e.firstName) extra.push(`${e.firstName} ${e.lastName || ''}`.trim());
            });
        }
        if (Array.isArray(users)) {
            users.forEach(u => {
                if (u.firstName) extra.push(`${u.firstName} ${u.lastName || ''}`.trim());
            });
        }
        if (Array.isArray(quotations)) {
            quotations.forEach(q => {
                if (q.salesRep) extra.push(q.salesRep);
            });
        }
        return getSalesRepOptions(extra);
    }, [employees, users, quotations, currentSalesPerson, salesRepsVersion]);

    const handleCreateSalesRep = async (name) => {
        saveSalesRep(name);
        handleFormChange('salesRep', name);
        toast.success(`Sales person "${name}" saved to suggestions!`);
        return { value: name, label: name };
    };

    const handleCreateVehicleModel = async (name) => {
        try {
            const res = await masterDataApi.createVehicleModel({ name });
            fetchVehicleAndInsuranceData();
            toast.success(`Vehicle model "${name}" saved to master data!`);
            return res?.data;
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to save vehicle model');
            throw err;
        }
    };

    const handleCreateInsuranceCompany = async (name) => {
        try {
            const res = await masterDataApi.createInsuranceCompany({ name });
            fetchVehicleAndInsuranceData();
            toast.success(`Insurance company "${name}" saved to master data!`);
            return res?.data;
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to save insurance company');
            throw err;
        }
    };

    useEffect(() => {
        fetchQuotations();
        // Defer secondary master data to keep initial quotation list loading instantaneous
        const timer = setTimeout(() => {
            fetchVehicleAndInsuranceData();
        }, 150);
        return () => clearTimeout(timer);
    }, []);

    // Lazy-load heavy product, customer, employee, and bank data only when form or conversion modal opens
    useEffect(() => {
        if (isFormOpen || isConvertToProjectOpen || editing) {
            if (products.length === 0 || customers.length === 0) {
                fetchData();
                fetchVehicleAndInsuranceData();
            }
        }
    }, [isFormOpen, isConvertToProjectOpen, editing]);

    const calculateTotals = (items, extraDiscount = 0, tax = 0, laborCost = 0, advanceAmount = 0) => {
        const subtotal = items.reduce((acc, item) => acc + (Number(item.quantity || 0) * Number(item.unitPrice || 0)), 0);
        const itemDiscounts = items.reduce((acc, item) => {
            const p = Number(item.unitPrice || 0);
            if (p < 0) return acc;
            return acc + (Math.max(0, Number(item.discount || 0)) * Math.max(0, Number(item.quantity || 1)));
        }, 0);
        const totalDiscount = itemDiscounts + Math.max(0, Number(extraDiscount || 0));
        const grandTotal = Math.max(0, subtotal + Number(laborCost || 0) + Number(tax || 0) - Number(totalDiscount || 0));
        const balanceAmount = Math.max(0, grandTotal - Number(advanceAmount || 0));
        return { subtotal, totalDiscount, grandTotal, balanceAmount };
    };

    const handleItemChange = (index, field, value) => {
        const newItems = [...formData.items];
        newItems[index][field] = value;
        const currentPrice = Number(newItems[index].unitPrice || 0);
        if (field === 'unitPrice') {
            if (Number(value || 0) < 0) {
                newItems[index].discount = 0;
            }
        }
        if (field === 'discount') {
            if (currentPrice < 0 || Number(value || 0) < 0) {
                newItems[index].discount = 0;
            } else {
                newItems[index].discount = Math.max(0, Number(value || 0));
            }
        }
        if (field === 'quantity' || field === 'unitPrice' || field === 'discount') {
            const qty = Number(newItems[index].quantity || 0);
            const price = Number(newItems[index].unitPrice || 0);
            const disc = price < 0 ? 0 : Math.max(0, Number(newItems[index].discount || 0));
            newItems[index].subtotal = price < 0 ? (qty * price) : (qty * price) - (qty * disc);
        }
        const { subtotal, totalDiscount, grandTotal, balanceAmount } = calculateTotals(newItems, formData.extraDiscount || 0, formData.tax, formData.laborCost, formData.advanceAmount);
        setFormData({ ...formData, items: newItems, totalAmount: subtotal, discount: totalDiscount, grandTotal, balanceAmount });
    };

    // Warranty (tick box + saved suggestions) in this form
    const [modalWarrantyHint, setModalWarrantyHint] = useState('');
    const modalWarrantyTouchedRef = useRef(false);
    const modalWarrantyPrefilledRef = useRef(false);

    // New quotation/estimate: when a customer is chosen, fill in the warranty from that customer's
    // last quotation/estimate (and tick the box). Never overwrites a warranty the user typed or picked.
    useEffect(() => {
        if (!isFormOpen || editing || modalWarrantyTouchedRef.current) return undefined;
        let cancelled = false;
        const clearPrefill = () => {
            if (!modalWarrantyPrefilledRef.current) return;
            modalWarrantyPrefilledRef.current = false;
            setFormData(prev => ({ ...prev, warrantyCondition: getSavedTerms().warrantyCondition, showWarranty: false }));
            setModalWarrantyHint('');
        };
        const custId = formData.customerId;
        fetchWarrantyOptions({ customerId: custId || undefined }).then(({ customerLast, latest }) => {
            if (cancelled || modalWarrantyTouchedRef.current) return;
            // The customer's own last warranty, otherwise the last one used on any document
            const pick = customerLast?.text ? customerLast : latest;
            if (pick?.text) {
                modalWarrantyPrefilledRef.current = true;
                setFormData(prev => ({ ...prev, warrantyCondition: pick.text, showWarranty: true }));
                const from = pick.quoteNumber ? ` ${pick.quoteNumber}` : '';
                const lastType = pick.documentType === 'invoice' ? 'invoice' : pick.documentType === 'estimate' ? 'estimate' : 'quotation';
                setModalWarrantyHint(pick === customerLast
                    ? `Filled from this customer's last ${lastType}${from}. You can change it.`
                    : `Filled from the last ${lastType}${from}. You can change it.`);
            } else {
                clearPrefill();
            }
        }).catch(() => {});
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [formData.customerId, isFormOpen, editing]);

    const handleFormChange = (name, value) => {
        const updated = { ...formData, [name]: value };
        const { subtotal, totalDiscount, grandTotal, balanceAmount } = calculateTotals(updated.items, name === 'discount' ? value : (updated.extraDiscount || 0), updated.tax, updated.laborCost, updated.advanceAmount);
        setFormData({ ...updated, totalAmount: subtotal, discount: totalDiscount, grandTotal, balanceAmount });
    };

    const handleImageUpload = (field, file) => {
        if (!file) return;
        const reader = new FileReader();
        reader.onloadend = () => {
            setFormData(prev => ({ ...prev, [field]: reader.result }));
        };
        reader.readAsDataURL(file);
    };

    const handleMultiplePhotosUpload = (files) => {
        if (!files || files.length === 0) return;
        const fileList = Array.from(files);
        fileList.forEach(file => {
            const reader = new FileReader();
            reader.onloadend = () => {
                if (reader.result) {
                    setFormData(prev => ({
                        ...prev,
                        photos: [...(prev.photos || []), reader.result]
                    }));
                }
            };
            reader.readAsDataURL(file);
        });
    };

    const removePhoto = (index) => {
        setFormData(prev => ({
            ...prev,
            photos: (prev.photos || []).filter((_, i) => i !== index)
        }));
    };

    const addItem = () => {
        const nextIndex = formData.items.length;
        setFormData(prev => ({ 
            ...prev, 
            items: [...prev.items, { product: '', productName: '', productTranslation: '', description: '', quantity: 1, unitPrice: 0, discount: 0, subtotal: 0 }] 
        }));
        setTimeout(() => {
            const inputEl = document.getElementById(`quote-item-name-${nextIndex}`);
            if (inputEl) {
                inputEl.focus();
            }
        }, 60);
    };

    const removeItem = (index) => {
        const newItems = formData.items.filter((_, i) => i !== index);
        const { subtotal, totalDiscount, grandTotal, balanceAmount } = calculateTotals(newItems, formData.extraDiscount || 0, formData.tax, formData.laborCost, formData.advanceAmount);
        setFormData({ ...formData, items: newItems, totalAmount: subtotal, discount: totalDiscount, grandTotal, balanceAmount });
    };

    
    const handleTranslate = async (index) => {
        const item = formData.items[index];
        const text = item.productName || '';
        if (!text.trim()) return;
        try {
            const detected = detectLanguage(text);
            if (detected === 'si' || detected === 'ta') {
                const translated = await translateText(text, 'en');
                handleItemChange(index, 'productName', translated);
                handleItemChange(index, 'productTranslation', text);
                toast.success('Translated Sinhala/Tamil to English!');
            } else {
                const translated = await translateText(text, 'si');
                handleItemChange(index, 'productTranslation', translated);
                toast.success('Translated English to Sinhala!');
            }
        } catch (err) {
            toast.error('Translation failed: ' + err.message);
        }
    };

    const openForm = (quote = null, defaultType = 'quotation') => {
        const savedTerms = getSavedTerms(defaultType);
        // Existing document: keep its warranty. New one: may be filled from the customer's last document.
        modalWarrantyTouchedRef.current = Boolean(quote);
        modalWarrantyPrefilledRef.current = false;
        setModalWarrantyHint('');
        if (quote) {
            setEditing(quote);
            setCustomerSearch(quote.customerName || quote.vehicleOwner || quote.customerId?.companyName || '');
            setFormData({
                documentType: quote.documentType || (quote.quoteNumber?.startsWith('EST') ? 'estimate' : 'quotation'),
                quoteNumber: quote.quoteNumber || '',
                customerId: quote.customerId?._id || quote.customerId || '',
                customerName: quote.customerName || quote.vehicleOwner || quote.customerId?.companyName || '',
                customerEmail: quote.customerEmail || '',
                customerPhone: quote.customerPhone || '',
                customerAddress: quote.customerAddress || '',
                insuranceCompany: quote.insuranceCompany || '',
                vehicleOwner: quote.vehicleOwner || quote.customerName || '',
                vehicleNo: quote.vehicleNo || '',
                vehicleModel: quote.vehicleModel || '',
                jobCaption: quote.jobCaption || '',
                salesRep: quote.salesRep ?? '',
                introducer: quote.introducer?._id || quote.introducer || '',
                introducerName: quote.introducerName || '',
                biller: quote.biller?._id || quote.biller || '',
                billerName: quote.billerName || '',
                branch: quote.branch || 'JA-ELA',
                numberPlateImage: quote.numberPlateImage || '',
                lorryBodyImage: quote.lorryBodyImage || '',
                photos: Array.isArray(quote.photos) ? quote.photos : [],
                bodyDimensions: quote.bodyDimensions || { length: '8 Feet 5 Inch', width: '67 Inch', height: '5 Feet 6 Inch' },
                specifications: quote.specifications?.length > 0 ? quote.specifications : ['Non Rivet White Color Body', 'Japan Model Original Corner Set Bar', 'Rear 2 Doors (Waterproof Board)', 'Rear Gutter & Footboard'],
                warrantyInfo: quote.warrantyInfo || '10 Years For Body Structure, 10 Years Full Body Waterproofing, 03 Years For All Doors.',
                conditionOfPayments: quote.conditionOfPayments || savedTerms.conditionOfPayments,
                completionOfWork: quote.completionOfWork || savedTerms.completionOfWork,
                validityQuotation: quote.validityQuotation || savedTerms.validityQuotation,
                warrantyCondition: quote.warrantyCondition || quote.warrantyInfo || savedTerms.warrantyCondition,
                // Tick box: saved choice, or (older documents, which always printed it) on when there is a warranty
                showWarranty: quote.showWarranty !== undefined && quote.showWarranty !== null
                    ? quote.showWarranty === true
                    : Boolean(quote.warrantyCondition || quote.warrantyInfo),
                remarks: quote.remarks || quote.notes || savedTerms.remarks,
                status: quote.status || 'draft',
                items: quote.items?.length > 0 ? quote.items.map(item => ({
                    product: item.product?._id || item.product || '',
                    productName: item.productName || item.product?.name || '',
                    productTranslation: item.productTranslation || '',
                    description: item.description || '',
                    quantity: item.quantity || 1,
                    unitPrice: item.unitPrice || 0,
                    discount: item.discount || 0,
                    subtotal: item.subtotal || ((item.quantity || 1) * (item.unitPrice || 0))
                })) : [{ product: '', productName: '', productTranslation: '', description: '', quantity: 1, unitPrice: 0, discount: 0, subtotal: 0 }],
                totalAmount: quote.totalAmount || 0,
                laborCost: quote.laborCost || 0,
                advanceAmount: quote.advanceAmount || 0,
                balanceAmount: quote.balanceAmount || Math.max(0, (quote.grandTotal || 0) - (quote.advanceAmount || 0)),
                discount: quote.discount || 0,
                tax: quote.tax || 0,
                grandTotal: quote.grandTotal || quote.totalAmount || 0,
                sendSms: false,
                expiryDate: quote.expiryDate ? new Date(quote.expiryDate).toISOString().split('T')[0] : '',
                notes: quote.notes || ''
            });

            // Check if there is an unsaved edit draft for this quote
            const editDraft = getFormDraft(`quotepage_${quote.documentType || 'quotation'}_edit_${quote._id}`);
            if (editDraft && editDraft.data) {
                isRestoringModalDraftRef.current = true;
                setFormData(editDraft.data);
                if (editDraft.data.customerName) setCustomerSearch(editDraft.data.customerName);
                setHasRestoredModalDraft(true);
                setModalDraftSavedTime(editDraft.savedAt);
                setTimeout(() => { isRestoringModalDraftRef.current = false; }, 300);
            } else {
                setHasRestoredModalDraft(false);
                setModalDraftSavedTime(null);
            }
        } else {
            setEditing(null);
            const savedDraft = getFormDraft(`quotepage_${defaultType}_new`);
            if (savedDraft && savedDraft.data && (
                (savedDraft.data.customerName && savedDraft.data.customerName.trim()) ||
                (savedDraft.data.vehicleNo && savedDraft.data.vehicleNo.trim()) ||
                (savedDraft.data.items && savedDraft.data.items.some(it => it.productName || it.unitPrice > 0))
            )) {
                isRestoringModalDraftRef.current = true;
                modalWarrantyTouchedRef.current = true; // restored draft keeps its own warranty
                setFormData(savedDraft.data);
                setCustomerSearch(savedDraft.data.customerName || '');
                setHasRestoredModalDraft(true);
                setModalDraftSavedTime(savedDraft.savedAt);
                setTimeout(() => { isRestoringModalDraftRef.current = false; }, 300);
            } else {
                setCustomerSearch('');
                setHasRestoredModalDraft(false);
                setModalDraftSavedTime(null);
                setFormData({
                    documentType: defaultType,
                    quoteNumber: '', 
                    customerId: '', 
                    customerName: '',
                    customerEmail: '',
                    customerPhone: '',
                    sendSms: false,
                    customerAddress: '',
                    insuranceCompany: '',
                    vehicleOwner: '',
                    vehicleNo: '',
                    vehicleModel: '',
                    jobCaption: defaultType === 'estimate' ? 'Accident Repair' : 'Truck Body Manufacture',
                    salesRep: currentSalesPerson,
                    introducer: '',
                    introducerName: '',
                    biller: '',
                    billerName: '',
                    branch: 'JA-ELA',
                    numberPlateImage: '',
                    lorryBodyImage: '',
                    photos: [],
                    bodyDimensions: { length: '8 Feet 5 Inch', width: '67 Inch', height: '5 Feet 6 Inch' },
                    specifications: ['Non Rivet White Color Body', 'Japan Model Original Corner Set Bar', 'Rear 2 Doors (Waterproof Board)', 'Rear Gutter & Footboard'],
                    warrantyInfo: '10 Years For Body Structure, 10 Years Full Body Waterproofing, 03 Years For All Doors.',
                    conditionOfPayments: savedTerms.conditionOfPayments,
                    completionOfWork: savedTerms.completionOfWork,
                    validityQuotation: savedTerms.validityQuotation,
                    warrantyCondition: savedTerms.warrantyCondition,
                    showWarranty: false,
                    remarks: savedTerms.remarks,
                    status: 'draft',
                    items: [{ product: '', productName: '', productTranslation: '', description: '', quantity: 1, unitPrice: 0, discount: 0, subtotal: 0 }],
                    totalAmount: 0, 
                    laborCost: 0,
                    advanceAmount: 0,
                    balanceAmount: 0,
                    discount: 0,
                    tax: 0,
                    grandTotal: 0,
                    expiryDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
                    notes: ''
                });
            }
        }

        setInitialQuoteTerms({
            conditionOfPayments: quote ? (quote.conditionOfPayments || savedTerms.conditionOfPayments) : savedTerms.conditionOfPayments,
            completionOfWork: quote ? (quote.completionOfWork || savedTerms.completionOfWork) : savedTerms.completionOfWork,
            validityQuotation: quote ? (quote.validityQuotation || savedTerms.validityQuotation) : savedTerms.validityQuotation,
            warrantyCondition: quote ? (quote.warrantyCondition || quote.warrantyInfo || savedTerms.warrantyCondition) : savedTerms.warrantyCondition,
            remarks: quote ? (quote.remarks || quote.notes || savedTerms.remarks) : savedTerms.remarks,
        });

        // Preload next auto sequence candidate if creating new
        if (!quote) {
            masterDataApi.getNextDocumentNumber(defaultType)
                .then(res => {
                    const num = res?.nextNumber || '';
                    setNextQuoteNumber(num.replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m));
                })
                .catch(() => {});
        } else {
            const raw = quote.quoteNumber || quote.quotationCode || '';
            setNextQuoteNumber(raw.replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m));
        }

        setIsFormOpen(true);
    };

    const isQuoteTermsModified = useMemo(() => {
        if (!initialQuoteTerms) return false;
        return (
            (formData.conditionOfPayments || '') !== (initialQuoteTerms.conditionOfPayments || '') ||
            (formData.completionOfWork || '') !== (initialQuoteTerms.completionOfWork || '') ||
            (formData.validityQuotation || '') !== (initialQuoteTerms.validityQuotation || '') ||
            (formData.warrantyCondition || '') !== (initialQuoteTerms.warrantyCondition || '') ||
            (formData.remarks || '') !== (initialQuoteTerms.remarks || '')
        );
    }, [initialQuoteTerms, formData.conditionOfPayments, formData.completionOfWork, formData.validityQuotation, formData.warrantyCondition, formData.remarks]);

    const editIdFromUrl = searchParams.get('edit') || '';
    const previewIdFromUrl = searchParams.get('preview') || '';

    useEffect(() => {
        if (!loading && quotations.length > 0) {
            if (editIdFromUrl) {
                const target = quotations.find(q => q._id === editIdFromUrl || q.quotationCode === editIdFromUrl || q.quoteNumber === editIdFromUrl);
                if (target) {
                    navigate(`/invoices/new?type=${target.documentType === 'estimate' ? 'estimate' : 'quotation'}&edit=${target._id}`, { replace: true });
                }
            } else if (previewIdFromUrl) {
                const target = quotations.find(q => q._id === previewIdFromUrl || q.quotationCode === previewIdFromUrl || q.quoteNumber === previewIdFromUrl);
                if (target) {
                    setPreviewQuote(target);
                    setIsPreviewOpen(true);
                }
            }
        }
    }, [editIdFromUrl, previewIdFromUrl, loading, quotations]);

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!formData.customerName && !formData.vehicleOwner) {
            toast.error('Please enter customer / vehicle owner name');
            return;
        }
        if (formData.items.some(item => !item.productName)) {
            toast.error('Please specify description for all line items');
            return;
        }

        setSaving(true);
        // After a successful save the PDF downloads and opens by itself. The tab is opened inside the
        // click so the browser does not block it, and closed again if the save fails.
        let pdfTab = null;
        try {
            const rawQuoteNum = (formData.quoteNumber || '').trim();
            const paddedQuoteNum = rawQuoteNum ? rawQuoteNum.replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m) : '';
            const payload = {
                ...formData,
                quoteNumber: paddedQuoteNum,
                salesRep: (formData.salesRep || '').trim(),
                items: formData.items.map(item => {
                    const cleaned = { ...item };
                    if (!cleaned.product || cleaned.product === '') {
                        delete cleaned.product;
                    }
                    const p = Number(cleaned.unitPrice || 0);
                    const q = Number(cleaned.quantity || 1);
                    if (p < 0) {
                        cleaned.discount = 0;
                        cleaned.subtotal = +(q * p).toFixed(2);
                    } else {
                        cleaned.discount = Math.max(0, Number(cleaned.discount || 0));
                        cleaned.subtotal = +(q * p - q * cleaned.discount).toFixed(2);
                    }
                    return cleaned;
                })
            };

            if (payload.salesRep) {
                saveSalesRep(payload.salesRep);
            }

            // Default terms are NOT changed here. They change only via the terms card's Save + confirm.

            let savedDoc = null;
            pdfTab = openPdfTab(formData.documentType || 'quotation');
            if (editing) {
                const res = await api.put(`/crm/quotations/${editing._id}`, { ...payload, sendSms: false });
                savedDoc = res.data?.data || editing;
                toast.success(`${formData.documentType === 'estimate' ? 'Estimate' : 'Quotation'} updated`);
            } else {
                const res = await api.post('/crm/quotations', { ...payload, sendSms: false });
                savedDoc = res.data?.data;
                toast.success(`${formData.documentType === 'estimate' ? 'Estimate' : 'Quotation'} created`);
            }
            clearFormDraft(modalDraftKey);
            setHasRestoredModalDraft(false);
            setIsFormOpen(false);
            fetchQuotations();
            if (savedDoc?._id) {
                downloadAndOpenDocumentPdf({ docId: savedDoc._id, docType: formData.documentType || 'quotation', savedDoc, queryClient, pdfTab });
            } else {
                closePdfTab(pdfTab);
            }
            pdfTab = null;

            // Prompt SMS review & confirmation modal with prefilled phone and message
            if (savedDoc) {
                const targetPhone = (formData.smsPhone || formData.customerPhone || '').trim();
                setPostActionSms({
                    isOpen: true,
                    docId: savedDoc._id,
                    docType: formData.documentType || 'quotation',
                    doc: savedDoc,
                    actionTitle: `${formData.documentType === 'estimate' ? 'Estimate' : 'Quotation'} ${editing ? 'Updated' : 'Created'}`,
                    defaultPhone: targetPhone,
                    initialCustomMessage: formData.customMessage || ''
                });
            }
        } catch (err) {
            closePdfTab(pdfTab);
            toast.error(err.response?.data?.message || 'Failed to save');
        } finally {
            setSaving(false);
        }
    };

    const handleConfirmDirectConvert = async () => {
        if (!convertingQuote) return;
        setConverting(true);
        try {
            const payload = {
                invoiceType: convertingType || 'commercial',
                advanceAmount: Number(convertingQuote.advanceAmount || 0),
                paymentMethod: 'cash'
            };

            const { data } = await api.post(`/crm/quotations/${convertingQuote._id}/convert-to-invoice`, payload);
            toast.success(`Successfully converted to ${convertingType === 'proforma' ? 'Proforma' : 'Commercial'} Invoice!`);
            const targetQuote = convertingQuote;
            setConvertingQuote(null);
            setIsPreviewOpen(false);
            fetchQuotations();

            const newInvoice = data.data;
            if (newInvoice?._id) {
                setPostActionSms({
                    isOpen: true,
                    docId: newInvoice._id,
                    docType: 'invoice',
                    doc: newInvoice,
                    actionTitle: `Converted to ${convertingType === 'proforma' ? 'Proforma' : 'Commercial'} Invoice`,
                    onFinish: () => navigate(`/invoices/${newInvoice._id}`)
                });
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to convert to invoice');
        } finally {
            setConverting(false);
        }
    };

    const handleConvertToProjectSubmit = async (e) => {
        e.preventDefault();
        if (!convertProjectYard.trim()) { toast.error('Enter yard or worksite location'); return; }
        setSaving(true);
        try {
            const payload = {
                yard: convertProjectYard,
                assignedEmployees: convertProjectEmployees,
                details: previewQuote.jobCaption,
                advancePaymentAmount: isProjectAdvanceChecked ? Number(projectAdvanceAmount) : 0,
                paymentMethod: isProjectAdvanceChecked ? projectAdvanceMethod : undefined,
                bankAccountId: isProjectAdvanceChecked ? projectAdvanceBankAccountId : undefined,
                paymentReference: isProjectAdvanceChecked ? projectAdvanceReference : undefined,
            };

            const { data } = await api.post(`/crm/quotations/${previewQuote._id}/convert-to-project`, payload);
            toast.success('Successfully converted to Project!');
            setIsConvertToProjectOpen(false);
            setIsPreviewOpen(false);
            fetchQuotations();
            if (data.data?._id) {
                navigate(`/crm/projects/${data.data._id}`);
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to convert to project');
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        try {
            await api.delete(`/crm/quotations/${deleting._id}`);
            toast.success('Document deleted');
            setDeleting(null);
            fetchQuotations();
        } catch { toast.error('Failed to delete'); }
    };

    const handleRevertConversionSubmit = async (e) => {
        e.preventDefault();
        if (!revertAdminPassword) {
            toast.error('Please enter Admin Password');
            return;
        }
        setReverting(true);
        try {
            await api.post(`/crm/quotations/${revertQuote._id}/revert-conversion`, {
                adminPassword: revertAdminPassword
            });
            toast.success('Successfully reverted conversion back to Draft!');
            setIsRevertModalOpen(false);
            setRevertQuote(null);
            setRevertAdminPassword('');
            fetchQuotations();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to revert conversion');
        } finally {
            setReverting(false);
        }
    };

    const handleOpenCancelModal = (quote, type = 'quotation') => {
        setTargetCancelQuote(quote);
        setCancelModalType(type);
        setCancelReason('');
        setCancelModalOpen(true);
    };

    const handleConfirmCancelSubmit = async (e) => {
        e.preventDefault();
        if (!targetCancelQuote) return;
        setCancelling(true);
        try {
            if (cancelModalType === 'project') {
                const { data } = await api.patch(`/crm/quotations/${targetCancelQuote._id}/cancel-project`, {
                    reason: cancelReason
                });
                toast.success(data.message || 'Project cancelled successfully and Quotation returned to Draft.');
            } else {
                const { data } = await api.patch(`/crm/quotations/${targetCancelQuote._id}/cancel`, {
                    reason: cancelReason,
                    cancelLinkedProject: true
                });
                toast.success(data.message || 'Quotation cancelled successfully.');
            }
            setCancelModalOpen(false);
            setTargetCancelQuote(null);
            setCancelReason('');
            if (previewQuote && targetCancelQuote._id === previewQuote._id) {
                setIsPreviewOpen(false);
                setPreviewQuote(null);
            }
            fetchQuotations();
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to cancel');
        } finally {
            setCancelling(false);
        }
    };

    const handleOpenPayModal = (quote, e) => {
        if (e) e.stopPropagation();
        setSelectedPayQuote(quote);
        const bal = quote.balanceAmount !== undefined ? quote.balanceAmount : Math.max(0, (quote.grandTotal || 0) - (quote.advanceAmount || 0));
        setPayAmount(bal > 0 ? bal : '');
        setPayMethod('cash');
        setPayBankAccountId(bankAccounts[0]?._id || '');
        setPayReference('');
        setPayCustomerPhone(quote.customerPhone || quote.contactPerson?.mobile || quote.contactPerson?.phone || quote.customerId?.primaryContact?.mobile || quote.customerId?.primaryContact?.phone || quote.whatsappNum || '');
        setSendPaySms(true);
    };

    const handleQuickPaySubmit = async (e) => {
        e.preventDefault();
        if (!selectedPayQuote) return;
        const pVal = Number(payAmount);
        const bal = selectedPayQuote.balanceAmount !== undefined ? selectedPayQuote.balanceAmount : Math.max(0, (selectedPayQuote.grandTotal || 0) - (selectedPayQuote.advanceAmount || 0));
        if (isNaN(pVal) || pVal <= 0) {
            toast.error('Please enter a valid payment amount');
            return;
        }
        if (pVal > bal + 0.01) {
            toast.error(`Payment amount exceeds balance due of LKR ${bal.toLocaleString()}`);
            return;
        }

        setIsSubmittingPay(true);
        try {
            const isEst = selectedPayQuote.documentType === 'estimate';
            const docTypeName = isEst ? 'Estimate' : 'Quotation';
            const payload = {
                direction: 'received',
                customerId: selectedPayQuote.customerId?._id || selectedPayQuote.customerId || undefined,
                partyName: selectedPayQuote.vehicleOwner || selectedPayQuote.customerName || 'Valued Customer',
                customerPhone: payCustomerPhone || selectedPayQuote.customerPhone || undefined,
                vehicleNo: selectedPayQuote.vehicleNo || '',
                amount: pVal,
                method: payMethod,
                bankAccountId: (payMethod === 'cheque' || payMethod === 'bank_transfer') ? (payBankAccountId || undefined) : undefined,
                paymentDate: new Date().toISOString().split('T')[0],
                sendSms: sendPaySms,
                allocations: [{
                    documentType: selectedPayQuote.documentType || 'quotation',
                    documentId: selectedPayQuote._id,
                    documentNumber: selectedPayQuote.quoteNumber || selectedPayQuote.quotationCode,
                    amount: pVal,
                    docTotal: selectedPayQuote.grandTotal,
                    balanceDue: Math.max(0, bal - pVal)
                }],
                notes: payReference || `Advance payment for ${docTypeName} ${selectedPayQuote.quoteNumber || selectedPayQuote.quotationCode}`,
                transactionReference: payReference || undefined
            };

            const res = await api.post('/payments', payload);
            const savedPayment = res.data?.data;

            toast.success(`Advance payment of LKR ${pVal.toLocaleString()} recorded for ${selectedPayQuote.quoteNumber || selectedPayQuote.quotationCode}!${sendPaySms ? ' (SMS receipt sent)' : ''}`);

            // Prepare receipt object with proper balance info for PaymentReceiptPrintView
            const receiptData = {
                ...(savedPayment || {}),
                partyName: selectedPayQuote.vehicleOwner || selectedPayQuote.customerName || savedPayment?.partyName || 'Valued Customer',
                customerPhone: payCustomerPhone || selectedPayQuote.customerPhone || '',
                vehicleNo: selectedPayQuote.vehicleNo || '',
                totalDocAmount: selectedPayQuote.grandTotal,
                totalBalanceDue: Math.max(0, +(bal - pVal).toFixed(2)),
                allocations: [{
                    documentType: selectedPayQuote.documentType || 'quotation',
                    documentId: selectedPayQuote._id,
                    documentNumber: selectedPayQuote.quoteNumber || selectedPayQuote.quotationCode,
                    amount: pVal,
                    docTotal: selectedPayQuote.grandTotal,
                    balanceDue: Math.max(0, +(bal - pVal).toFixed(2))
                }]
            };

            setSelectedPayQuote(null);
            fetchQuotations();

            // Open Receipt modal for instant printing in exact invoice receipt format!
            setReceiptToPrint(receiptData);
            setIsReceiptModalOpen(true);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to record advance payment');
        } finally {
            setIsSubmittingPay(false);
        }
    };

    const handleSendReceiptSms = async (paymentToUse, phoneToUse) => {
        const p = paymentToUse || receiptToPrint;
        if (!p?._id) return;
        setSendingReceiptSms(true);
        try {
            await api.post(`/payments/${p._id}/send-sms`, {
                phone: phoneToUse || p.customerPhone || payCustomerPhone || receiptHistoryQuote?.customerPhone || receiptHistoryQuote?.whatsappNum || undefined
            });
            toast.success('Payment receipt SMS dispatched successfully!');
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to dispatch SMS');
        } finally {
            setSendingReceiptSms(false);
        }
    };

    const handleViewQuoteReceipts = async (quote, e) => {
        if (e) e.stopPropagation();
        setReceiptHistoryQuote(quote);
        setIsLoadingQuoteReceipts(true);
        try {
            const res = await api.get(`/payments?documentId=${quote._id}`);
            setQuoteReceiptsList(res.data?.data || []);
        } catch (err) {
            console.error('Failed to load receipts', err);
            toast.error('Failed to load receipts');
        } finally {
            setIsLoadingQuoteReceipts(false);
        }
    };

    const getStatusStyle = (status) => {
        const colors = {
            draft: 'text-gray-600 bg-gray-50 border-gray-200',
            sent: 'text-blue-600 bg-blue-50 border-blue-200',
            accepted: 'text-emerald-600 bg-emerald-50 border-emerald-200',
            rejected: 'text-red-600 bg-red-50 border-red-200',
            expired: 'text-orange-600 bg-orange-50 border-orange-200',
            converted: 'text-purple-600 bg-purple-50 border-purple-200 font-bold',
            cancelled: 'text-rose-700 bg-rose-50 border-rose-200 font-bold'
        };
        return colors[status] || 'text-gray-400 bg-gray-50';
    };

    const getFilteredContacts = () => {
        const q = customerSearch.toLowerCase();
        const results = [];
        customers.forEach(c => {
            const name = c.displayName || c.companyName || '';
            if (name.toLowerCase().includes(q)) {
                results.push({ id: c._id, name, type: 'Customer', original: c });
            }
        });
        return results.slice(0, 8);
    };

    const handleSelectContact = (contact) => {
        setCustomerSearch(contact.name);
        setShowCustomerSuggestions(false);
        
        let email = '';
        let phone = '';
        let address = '';

        if (contact.type === 'Customer') {
            email = contact.original.primaryContact?.email || '';
            phone = contact.original.primaryContact?.phone || '';
            const b = contact.original.billingAddress;
            address = b ? `${b.line1 || ''}, ${b.city || ''}, ${b.country || 'Sri Lanka'}` : '';
        }

        const introducerId = contact.type === 'Customer' ? (contact.original.introducer || '') : '';
        const introducerName = contact.type === 'Customer' ? (contact.original.introducerName || '') : '';

        setFormData(prev => ({
            ...prev,
            customerId: contact.id,
            customerName: contact.name,
            vehicleOwner: contact.name,
            customerEmail: email,
            customerPhone: phone,
            customerAddress: address,
            introducer: introducerId,
            introducerName: introducerName
        }));
    };

    const getFilteredProducts = (query) => {
        const q = query.toLowerCase();
        return products.filter(p => (p.name || '').toLowerCase().includes(q)).slice(0, 8);
    };

    const handleSelectProduct = (index, product) => {
        const newItems = [...formData.items];
        newItems[index].product = product._id;
        newItems[index].productName = product.name;
        newItems[index].unitPrice = product.basePrice || product.mrp || 0;
        newItems[index].subtotal = newItems[index].quantity * newItems[index].unitPrice;
        
        setShowProductSuggestions(null);
        
        const { subtotal, grandTotal } = calculateTotals(newItems, formData.discount, formData.tax);
        setFormData({ ...formData, items: newItems, totalAmount: subtotal, grandTotal });
    };

    const columns = [
        {
            key: 'quoteNumber',
            label: 'Ref / Code #',
            width: '140px',
            render: (r) => {
                const isEst = r.documentType === 'estimate' || r.quoteNumber?.startsWith('EST') || r.quoteNumber?.includes('/EST/') || r.quotationCode?.includes('/EST/');
                const history = getDocumentEditHistory(r);
                return (
                    <div>
                        <button
                            type="button"
                            onClick={() => { setPreviewQuote(r); setIsPreviewOpen(true); }}
                            className="flex items-center gap-1.5 hover:opacity-80 text-left transition group cursor-pointer"
                            title="Click to View / Print Document"
                        >
                            <span className={`px-1.5 py-0.5 text-[10px] font-black rounded uppercase tracking-wider ${isEst ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}`}>
                                {isEst ? 'EST' : 'QT'}
                            </span>
                            <span className="font-mono font-bold text-xs text-blue-700 group-hover:underline">{r.quoteNumber || r.quotationCode}</span>
                        </button>
                        {history.length > 0 && (
                            <div className="flex flex-col gap-0.5 mt-1">
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedLogDoc(r);
                                    }}
                                    className="text-[10px] font-black text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 px-1.5 py-0.2 rounded font-mono w-max cursor-pointer transition text-left"
                                    title="Click to view full revision history & audit log"
                                >
                                    {formatEditItem(history[history.length - 1], history.length)}
                                </button>
                            </div>
                        )}
                    </div>
                );
            }
        },
        {
            key: 'date',
            label: 'Date',
            width: '110px',
            render: (r) => <span className="text-xs text-gray-700 font-medium">{formatDate(r.date || r.createdAt)}</span>
        },
        {
            key: 'customer',
            label: 'Customer / Owner',
            render: (r) => (
                <div>
                    <p className="font-medium text-gray-900 text-sm">{r.vehicleOwner || r.customerName || r.customerId?.displayName || r.customerId?.companyName || '—'}</p>
                    {r.insuranceCompany ? (
                        <p className="text-[11px] text-gray-500 font-semibold">🏢 {r.insuranceCompany}</p>
                    ) : r.customerId?.customerCode ? (
                        <p className="text-xs text-gray-400">{r.customerId.customerCode}</p>
                    ) : null}
                </div>
            )
        },
        {
            key: 'vehicle',
            label: 'Vehicle Details',
            render: (r) => (
                <div>
                    {r.vehicleNo ? (
                        <span className="px-2 py-0.5 bg-blue-50 text-blue-700 font-mono font-bold rounded text-xs border border-blue-200 inline-block">
                            {r.vehicleNo}
                        </span>
                    ) : (
                        <span className="text-gray-400 text-xs">—</span>
                    )}
                    {r.vehicleModel && (
                        <p className="text-[11px] text-gray-500 mt-0.5">{r.vehicleModel}</p>
                    )}
                </div>
            )
        },
        {
            key: 'grandTotal',
            label: 'Total & Advance',
            render: (r) => {
                const adv = Number(r.advanceAmount || 0);
                const bal = r.balanceAmount !== undefined ? Number(r.balanceAmount) : Math.max(0, Number(r.grandTotal || 0) - adv);
                return (
                    <div className="space-y-0.5">
                        <div className="font-bold text-gray-900 dark:text-white font-mono text-xs sm:text-sm">
                            {fmt(r.grandTotal || r.totalAmount || 0)}
                        </div>
                        {adv > 0 && (
                            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                                <span>Paid:</span> {fmt(adv)}
                            </div>
                        )}
                        {bal > 0 && adv > 0 && (
                            <div className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold flex items-center gap-1">
                                <span>Bal:</span> {fmt(bal)}
                            </div>
                        )}
                    </div>
                );
            }
        },
        {
            key: 'status',
            label: 'Status',
            width: '110px',
            render: (r) => (
                <span className={`px-2.5 py-1 rounded-lg border text-[10px] uppercase font-bold tracking-wider inline-block ${getStatusStyle(r.status)}`}>
                    {r.status}
                </span>
            )
        },
        {
            key: 'actions',
            label: 'Actions',
            width: '260px',
            render: (r) => {
                const isConverted = r.status === 'converted' || !!r.convertedInvoiceId;
                if (isConverted) {
                    return (
                        <div className="flex items-center gap-1.5 flex-wrap" onClick={(e) => e.stopPropagation()}>
                            <button
                                onClick={() => { setPreviewQuote(r); setIsPreviewOpen(true); }}
                                className="p-1.5 text-gray-500 hover:text-primary-600 hover:bg-primary-50 dark:hover:bg-slate-800 rounded transition cursor-pointer"
                                title="View Document (Preview)"
                            >
                                <Eye size={16} />
                            </button>
                            <button
                                onClick={() => handleDirectDownloadPDF(r)}
                                className="p-1.5 text-gray-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-slate-800 rounded transition cursor-pointer"
                                title="Download PDF"
                            >
                                <Download size={16} />
                            </button>
                            {canEdit && (
                                <button
                                    onClick={() => { setRevertQuote(r); setRevertAdminPassword(''); setIsRevertModalOpen(true); }}
                                    className="px-2.5 py-1 text-xs font-bold bg-amber-50 text-amber-700 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 rounded-lg transition flex items-center gap-1 border border-amber-200 dark:border-amber-800 cursor-pointer shadow-2xs"
                                    title="Revert Conversion (Admin Password required to unlock)"
                                >
                                    <RotateCcw size={12} /> Revert
                                </button>
                            )}
                            <span className="px-2 py-0.5 text-[11px] font-bold bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 rounded-md flex items-center gap-1 shadow-2xs select-none">
                                <Lock size={11} /> Locked
                            </span>
                        </div>
                    );
                }

                return (
                    <div className="flex items-center gap-1 flex-wrap" onClick={(e) => e.stopPropagation()}>
                        <button
                            onClick={() => { setPreviewQuote(r); setIsPreviewOpen(true); }}
                            className="p-1.5 text-gray-500 hover:text-primary-600 hover:bg-primary-50 rounded transition"
                            title="View Document"
                        >
                            <Eye size={16} />
                        </button>
                        {canEdit && (
                            <button
                                onClick={() => navigate(`/invoices/new?type=${r.documentType === 'estimate' ? 'estimate' : 'quotation'}&edit=${r._id}`)}
                                className="p-1.5 text-gray-500 hover:text-amber-600 hover:bg-amber-50 rounded transition"
                                title="Edit"
                            >
                                <Edit size={16} />
                            </button>
                        )}
                        {/* Pay Advance Button */}
                        {canEdit && r.status !== 'cancelled' && ((r.balanceAmount === undefined) || r.balanceAmount > 0) && (
                            <button
                                type="button"
                                onClick={(e) => handleOpenPayModal(r, e)}
                                className="px-2 py-1 text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 rounded-lg transition flex items-center gap-1 shadow-xs cursor-pointer"
                                title="Record Advance Payment (අත්තිකාරම් මුදල් භාරගැනීම)"
                            >
                                <CheckCircle size={12} /> Pay
                            </button>
                        )}
                        {/* View Receipts Button */}
                        {r.advanceAmount > 0 && (
                            <button
                                type="button"
                                onClick={(e) => handleViewQuoteReceipts(r, e)}
                                className="p-1.5 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 rounded transition cursor-pointer"
                                title="Print / View Advance Receipts (රිසිට්පත මුද්‍රණය)"
                            >
                                <Receipt size={16} />
                            </button>
                        )}
                        {canEdit && r.status !== 'cancelled' && (
                            <div className="flex items-center gap-1">
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setConvertingType('commercial');
                                        setConvertingQuote(r);
                                    }}
                                    className="px-2 py-1 text-xs font-bold bg-purple-600 text-white hover:bg-purple-700 rounded-lg transition flex items-center gap-1 shadow-xs cursor-pointer"
                                    title="Convert to Commercial Invoice"
                                >
                                    <ShoppingCart size={12} /> Invoice
                                </button>
                                <button
                                    onClick={() => handleOpenCancelModal(r, 'quotation')}
                                    className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded transition"
                                    title="Cancel Quotation (Quotation Cancel කිරීම)"
                                >
                                    <XCircle size={15} />
                                </button>
                            </div>
                        )}
                        <button
                            onClick={() => handleDirectDownloadPDF(r)}
                            className="p-1.5 text-gray-500 hover:text-emerald-600 hover:bg-emerald-50 rounded transition"
                            title="Download PDF"
                        >
                            <Download size={16} />
                        </button>
                        <button
                            onClick={() => { setPreviewQuote(r); setShareModalOpen(true); }}
                            className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded transition"
                            title="Share via SMS"
                        >
                            <Send size={16} />
                        </button>
                        {canDelete && (
                            <button
                                onClick={() => setDeleting(r)}
                                className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded transition"
                                title="Delete"
                            >
                                <Trash2 size={16} />
                            </button>
                        )}
                    </div>
                );
            }
        }
    ];

    return (
        <div className="space-y-6">
            {!embedded && (
                <PageHeader
                    title="Quotations & Estimates"
                    description="Manage vehicle body engineering quotations, insurance estimates & convert to invoices"
                    actions={canCreate && (
                        <div className="flex flex-wrap gap-2">
                            <Button variant="outline" onClick={() => openForm(null, 'estimate')}>
                                <Plus size={16} className="mr-1.5" /> New Estimate (JA/EST)
                            </Button>
                            <Button variant="primary" onClick={() => openForm(null, 'quotation')}>
                                <Plus size={16} className="mr-1.5" /> New Quotation (JA/QT)
                            </Button>
                        </div>
                    )}
                />
            )}

            {/* KPI Summary Banner (Matching Invoices Page aging/kpi summary) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                    {
                        key: 'all',
                        label: 'All Documents',
                        count: summaryMetrics.totalCount,
                        val: summaryMetrics.totalVal,
                        color: 'bg-slate-50 dark:bg-[#132238] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    },
                    {
                        key: 'quotation',
                        label: 'Quotations (JA/QT)',
                        count: summaryMetrics.qCount,
                        val: summaryMetrics.qVal,
                        color: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-900/50'
                    },
                    {
                        key: 'estimate',
                        label: 'Estimates (JA/EST)',
                        count: summaryMetrics.estCount,
                        val: summaryMetrics.estVal,
                        color: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-900/50'
                    },
                    {
                        key: 'converted',
                        label: 'Converted to Invoice/Project',
                        count: summaryMetrics.convCount,
                        val: summaryMetrics.convVal,
                        color: 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-900/50'
                    },
                ].map((b) => (
                    <button
                        key={b.key}
                        type="button"
                        onClick={() => setActiveTab(b.key)}
                        className={`border rounded-lg py-2 px-3 text-left transition-all ${b.color} ${
                            activeTab === b.key ? 'ring-2 ring-offset-1 ring-primary-500 shadow-xs' : 'hover:opacity-90'
                        }`}
                    >
                        <p className="text-[11px] font-semibold uppercase tracking-wide opacity-75 leading-tight">{b.label}</p>
                        <p className="text-base font-bold my-0.5 font-mono leading-tight">{fmt(b.val)}</p>
                        <p className="text-[11px] opacity-75 leading-tight">{b.count} documents</p>
                    </button>
                ))}
            </div>

            <Card>
                {/* Document Type Filter Pills (Matching Invoices layout) */}
                <div className="flex overflow-x-auto flex-nowrap border-b border-gray-200 dark:border-slate-800 bg-white dark:bg-[#111F33] rounded-t-xl">
                    <button
                        onClick={() => setActiveTab('all')}
                        className={`flex-1 py-3 px-4 text-xs md:text-sm font-semibold border-b-2 text-center transition-all ${
                            activeTab === 'all'
                                ? 'border-primary-600 text-primary-600 dark:text-primary-400 bg-slate-50 dark:bg-[#132238]'
                                : 'border-transparent text-gray-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132238]'
                        }`}
                    >
                        All Documents
                    </button>
                    <button
                        onClick={() => setActiveTab('quotation')}
                        className={`flex-1 py-3 px-4 text-xs md:text-sm font-semibold border-b-2 text-center transition-all ${
                            activeTab === 'quotation'
                                ? 'border-primary-600 text-primary-600 dark:text-primary-400 bg-slate-50 dark:bg-[#132238]'
                                : 'border-transparent text-gray-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132238]'
                        }`}
                    >
                        Quotations (JA/QT)
                    </button>
                    <button
                        onClick={() => setActiveTab('estimate')}
                        className={`flex-1 py-3 px-4 text-xs md:text-sm font-semibold border-b-2 text-center transition-all ${
                            activeTab === 'estimate'
                                ? 'border-primary-600 text-primary-600 dark:text-primary-400 bg-slate-50 dark:bg-[#132238]'
                                : 'border-transparent text-gray-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132238]'
                        }`}
                    >
                        Estimates (JA/EST)
                    </button>
                    <button
                        onClick={() => setActiveTab('converted')}
                        className={`flex-1 py-3 px-4 text-xs md:text-sm font-semibold border-b-2 text-center transition-all ${
                            activeTab === 'converted'
                                ? 'border-primary-600 text-primary-600 dark:text-primary-400 bg-slate-50 dark:bg-[#132238]'
                                : 'border-transparent text-gray-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#132238]'
                        }`}
                    >
                        Converted ({summaryMetrics.convCount})
                    </button>
                </div>

                {/* Filter Toolbar with Search, Status, Date Filters, and View Switcher */}
                <div className="p-4 border-b border-gray-200 dark:border-slate-800 flex flex-col lg:flex-row flex-wrap items-center gap-3">
                    <div className="relative flex-1 min-w-[220px] w-full lg:w-auto">
                        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-500" />
                        <input 
                            type="text"
                            placeholder="Search by ref #, customer, vehicle no, model..."
                            className="w-full pl-9 pr-4 py-2 border border-gray-300 dark:border-slate-700 bg-white dark:bg-[#132238] text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 rounded-lg text-sm text-[16px] min-h-[44px] focus:outline-none focus:ring-2 focus:ring-primary-500"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            onKeyDown={async (e) => {
                                if (e.key === 'Enter') {
                                    const searchVal = e.target.value.trim();
                                    if (searchVal.toUpperCase().startsWith('JA/QT') || searchVal.toUpperCase().startsWith('JA/EST') || searchVal.toUpperCase().startsWith('QUT-') || searchVal.toUpperCase().startsWith('EST-')) {
                                        const found = quotations.find(q => q.quoteNumber?.toUpperCase() === searchVal.toUpperCase() || q.quotationCode?.toUpperCase() === searchVal.toUpperCase());
                                        if (found) {
                                            setPreviewQuote(found);
                                            setIsPreviewOpen(true);
                                        } else {
                                            try {
                                                const res = await api.get(`/crm/quotations?search=${searchVal}`);
                                                const foundBack = res.data?.data?.find(q => q.quoteNumber?.toUpperCase() === searchVal.toUpperCase() || q.quotationCode?.toUpperCase() === searchVal.toUpperCase());
                                                if (foundBack) {
                                                    setPreviewQuote(foundBack);
                                                    setIsPreviewOpen(true);
                                                }
                                            } catch (err) {
                                                console.error('Barcode fetch failed', err);
                                            }
                                        }
                                    }
                                }
                            }}
                        />
                    </div>

                    <div className="w-full sm:w-44">
                        <select 
                            className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-[#132238] text-gray-900 dark:text-white min-h-[44px] focus:outline-none focus:ring-2 focus:ring-primary-500"
                            value={documentTypeFilter}
                            onChange={(e) => setDocumentTypeFilter(e.target.value)}
                        >
                            <option value="">All Document Types</option>
                            <option value="quotation">Quotations (JA/QT)</option>
                            <option value="estimate">Estimates (JA/EST)</option>
                        </select>
                    </div>

                    <div className="w-full sm:w-40">
                        <select 
                            className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-[#132238] text-gray-900 dark:text-white min-h-[44px] focus:outline-none focus:ring-2 focus:ring-primary-500"
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value)}
                        >
                            <option value="">All Statuses</option>
                            <option value="draft">Draft</option>
                            <option value="sent">Sent</option>
                            <option value="accepted">Accepted</option>
                            <option value="converted">Converted</option>
                            <option value="rejected">Rejected</option>
                        </select>
                    </div>

                    {/* Date-wise filter inputs */}
                    <div className="flex items-center gap-1.5 bg-gray-50 dark:bg-[#132238] border border-gray-300 dark:border-slate-700 rounded-lg px-2.5 py-1 min-h-[44px]">
                        <Calendar size={15} className="text-gray-400 shrink-0" />
                        <div className="flex flex-col">
                            <span className="text-[9px] font-bold text-gray-500 uppercase leading-none">From Date</span>
                            <input
                                type="date"
                                className="bg-transparent text-xs text-gray-800 dark:text-white focus:outline-none"
                                value={startDate}
                                onChange={(e) => setStartDate(e.target.value)}
                            />
                        </div>
                    </div>

                    <div className="flex items-center gap-1.5 bg-gray-50 dark:bg-[#132238] border border-gray-300 dark:border-slate-700 rounded-lg px-2.5 py-1 min-h-[44px]">
                        <Calendar size={15} className="text-gray-400 shrink-0" />
                        <div className="flex flex-col">
                            <span className="text-[9px] font-bold text-gray-500 uppercase leading-none">To Date</span>
                            <input
                                type="date"
                                className="bg-transparent text-xs text-gray-800 dark:text-white focus:outline-none"
                                value={endDate}
                                onChange={(e) => setEndDate(e.target.value)}
                            />
                        </div>
                    </div>

                    {(startDate || endDate) && (
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => { setStartDate(''); setEndDate(''); }}
                            className="text-xs text-red-600 border-red-200 hover:bg-red-50 flex items-center gap-1 self-center"
                            title="Clear date range"
                        >
                            <X size={13} /> Clear Dates
                        </Button>
                    )}

                    {/* View Switcher: Table vs Cards */}
                    <div className="flex items-center bg-gray-100 dark:bg-slate-800 p-1 rounded-lg border border-gray-200 dark:border-slate-700 ml-auto">
                        <button
                            type="button"
                            onClick={() => setViewMode('table')}
                            className={`p-1.5 rounded-md text-xs font-semibold flex items-center gap-1 transition ${
                                viewMode === 'table'
                                    ? 'bg-white dark:bg-[#111F33] text-primary-600 dark:text-primary-400 shadow-xs'
                                    : 'text-gray-500 dark:text-slate-400 hover:text-gray-800 dark:hover:text-slate-200'
                            }`}
                            title="Table View (Invoice Format)"
                        >
                            <LayoutList size={16} /> Table
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode('cards')}
                            className={`p-1.5 rounded-md text-xs font-semibold flex items-center gap-1 transition ${
                                viewMode === 'cards'
                                    ? 'bg-white dark:bg-[#111F33] text-primary-600 dark:text-primary-400 shadow-xs'
                                    : 'text-gray-500 dark:text-slate-400 hover:text-gray-800 dark:hover:text-slate-200'
                            }`}
                            title="Grid Cards View"
                        >
                            <LayoutGrid size={16} /> Cards
                        </button>
                    </div>
                </div>

                {/* Content Render: Table or Cards */}
                {loading ? (
                    <div className="py-16 text-center text-gray-500">Loading quotations & estimates...</div>
                ) : filteredQuotations.length === 0 ? (
                    <div className="py-16 text-center text-gray-500">
                        <FileText size={48} className="mx-auto text-gray-300 mb-3" />
                        <p className="font-semibold text-gray-700">No matching quotations or estimates found</p>
                        <p className="text-xs text-gray-400 mt-1">Try adjusting your search query, status, or date filters</p>
                    </div>
                ) : viewMode === 'table' ? (
                    <Table
                        columns={columns}
                        data={filteredQuotations}
                        onRowClick={(quote) => navigate(`/quotations/${quote._id}`)}
                    />
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 p-4">
                        {filteredQuotations.map((quote) => {
                            const isEst = quote.documentType === 'estimate' || quote.quoteNumber?.startsWith('EST');
                            return (
                                <div key={quote._id} className="bg-white dark:bg-[#111F33] border border-gray-200 dark:border-slate-800 rounded-2xl shadow-sm hover:shadow-md transition-all flex flex-col group h-full">
                                    <div className="p-5 border-b border-gray-100 dark:border-slate-800">
                                        <div className="flex justify-between items-start mb-2">
                                            <div className="text-gray-900">
                                                <div className="flex items-center gap-2">
                                                    <span className={`px-2 py-0.5 text-[10px] font-black rounded uppercase ${isEst ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'}`}>
                                                        {isEst ? 'ESTIMATE' : 'QUOTATION'}
                                                    </span>
                                                    <h3 className="font-bold font-mono tracking-tight">{quote.quoteNumber || quote.quotationCode}</h3>
                                                </div>
                                                <p className="text-xs font-semibold text-gray-700 mt-1">{quote.vehicleOwner || quote.customerName || 'Client'}</p>
                                            </div>
                                            <span className={`px-2.5 py-1 rounded-lg border text-[10px] uppercase tracking-widest ${getStatusStyle(quote.status)}`}>
                                                {quote.status}
                                            </span>
                                        </div>

                                        {quote.vehicleNo && (
                                            <div className="mt-2 text-xs font-mono text-blue-700 bg-blue-50 px-2 py-1 rounded inline-block font-bold">
                                                🚘 Vehicle No: {quote.vehicleNo}
                                            </div>
                                        )}

                                        {(() => {
                                            const h = getDocumentEditHistory(quote);
                                            return h.length > 0 ? (
                                                <div className="flex flex-wrap gap-1 mt-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => setSelectedLogDoc(quote)}
                                                        className="text-[10px] font-black text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 px-1.5 py-0.5 rounded font-mono cursor-pointer transition text-left"
                                                        title="Click to view full revision history & audit log"
                                                    >
                                                        {formatEditItem(h[h.length - 1], h.length)}
                                                    </button>
                                                </div>
                                            ) : null;
                                        })()}

                                        <div className="flex items-center justify-between mt-3">
                                            <div className="text-xl font-black text-gray-900 font-mono">
                                                {fmt(quote.grandTotal || quote.totalAmount || 0)}
                                            </div>
                                            <div className="text-[10px] font-bold text-gray-400 uppercase">Grand Total</div>
                                        </div>
                                    </div>

                                    <div className="p-5 flex-1 space-y-2 text-xs text-gray-600">
                                        {quote.insuranceCompany && (
                                            <p><span className="text-gray-400">Insurance:</span> {quote.insuranceCompany}</p>
                                        )}
                                        {quote.vehicleModel && (
                                            <p><span className="text-gray-400">Model:</span> {quote.vehicleModel}</p>
                                        )}
                                        <div className="flex items-center gap-2 text-[11px] text-gray-500 pt-1">
                                            <Clock size={13} className="text-gray-400" />
                                            Date: {formatDate(quote.date || quote.createdAt)}
                                        </div>

                                        {/* Thumbnail Indicators for photos */}
                                        <div className="flex gap-2 pt-2 flex-wrap">
                                            <div className={`px-2 py-0.5 rounded text-[10px] border flex items-center gap-1 ${quote.numberPlateImage ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-gray-50 text-gray-400 border-gray-200'}`}>
                                                <ImageIcon size={12} /> Plate {quote.numberPlateImage ? '✓' : ''}
                                            </div>
                                            <div className={`px-2 py-0.5 rounded text-[10px] border flex items-center gap-1 ${quote.lorryBodyImage ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-gray-50 text-gray-400 border-gray-200'}`}>
                                                <ImageIcon size={12} /> Body {quote.lorryBodyImage ? '✓' : ''}
                                            </div>
                                            {quote.photos?.length > 0 && (
                                                <div className="px-2 py-0.5 rounded text-[10px] border flex items-center gap-1 bg-blue-50 text-blue-700 border-blue-200 font-semibold">
                                                    <ImageIcon size={12} /> +{quote.photos.length} Photos ✓
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    <div className="p-3 bg-gray-50 dark:bg-[#0E1A2B] flex gap-2 rounded-b-2xl border-t border-gray-100 dark:border-slate-800 flex-wrap">
                                        {(quote.status === 'converted' || !!quote.convertedInvoiceId) ? (
                                            <>
                                                <Button variant="outline" size="sm" className="flex-1" onClick={() => { setPreviewQuote(quote); setIsPreviewOpen(true); }} title="View Document">
                                                    <Eye size={14} className="mr-1" /> View
                                                </Button>
                                                <Button variant="outline" size="sm" onClick={() => handleDirectDownloadPDF(quote)} title="Download PDF">
                                                    <Download size={14} className="mr-1" /> PDF
                                                </Button>
                                                {canEdit && (
                                                    <Button 
                                                        variant="outline" 
                                                        size="sm" 
                                                        className="text-amber-700 border-amber-300 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800 font-bold" 
                                                        onClick={() => { setRevertQuote(quote); setRevertAdminPassword(''); setIsRevertModalOpen(true); }} 
                                                        title="Revert Conversion (Admin Password required to unlock)"
                                                    >
                                                        <RotateCcw size={14} className="mr-1" /> Revert
                                                    </Button>
                                                )}
                                                <span className="px-2.5 py-1 text-xs font-bold bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 rounded-lg flex items-center gap-1 shadow-2xs select-none">
                                                    <Lock size={12} /> Locked
                                                </span>
                                            </>
                                        ) : (
                                            <>
                                                <Button variant="outline" size="sm" className="flex-1" onClick={() => { setPreviewQuote(quote); setIsPreviewOpen(true); }}>
                                                    <Eye size={14} className="mr-1" /> View
                                                </Button>
                                                {canEdit && (
                                                    <Button variant="outline" size="sm" className="flex-1" onClick={() => navigate(`/invoices/new?type=${quote.documentType === 'estimate' ? 'estimate' : 'quotation'}&edit=${quote._id}`)}>
                                                        <Edit size={14} className="mr-1" /> Edit
                                                    </Button>
                                                )}
                                                {canEdit && quote.status !== 'cancelled' && ((quote.balanceAmount === undefined) || quote.balanceAmount > 0) && (
                                                    <Button 
                                                        variant="primary" 
                                                        size="sm" 
                                                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold" 
                                                        onClick={(e) => handleOpenPayModal(quote, e)} 
                                                        title="Record Advance Payment"
                                                    >
                                                        <CheckCircle size={14} className="mr-1" /> Pay
                                                    </Button>
                                                )}
                                                {quote.advanceAmount > 0 && (
                                                    <Button 
                                                        variant="outline" 
                                                        size="sm" 
                                                        className="text-emerald-700 border-emerald-300 bg-emerald-50 hover:bg-emerald-100" 
                                                        onClick={(e) => handleViewQuoteReceipts(quote, e)} 
                                                        title="Print / View Payment Receipts"
                                                    >
                                                        <Receipt size={14} />
                                                    </Button>
                                                )}
                                                <Button variant="outline" size="sm" onClick={() => handleDirectDownloadPDF(quote)} title="Download PDF">
                                                    <Download size={14} />
                                                </Button>
                                                <Button variant="outline" size="sm" className="text-blue-600 border-blue-200 hover:bg-blue-50" onClick={() => { setPreviewQuote(quote); setShareModalOpen(true); }} title="Share Quotation Link via SMS">
                                                    <Send size={14} />
                                                </Button>
                                                {canEdit && quote.status !== 'cancelled' && (
                                                    <>
                                                        <Button 
                                                            variant="primary" 
                                                            size="sm" 
                                                            className="flex-1 bg-purple-600 hover:bg-purple-700 text-white" 
                                                            onClick={(e) => { 
                                                                e.stopPropagation(); 
                                                                setConvertingType('commercial'); 
                                                                setConvertingQuote(quote); 
                                                            }}
                                                        >
                                                            <ShoppingCart size={14} className="mr-1" /> Convert
                                                        </Button>
                                                        <Button 
                                                            variant="outline" 
                                                            size="sm" 
                                                            className="text-rose-600 border-rose-200 hover:bg-rose-50" 
                                                            onClick={() => handleOpenCancelModal(quote, 'quotation')} 
                                                            title="Cancel Quotation (Quotation Cancel කිරීම)"
                                                        >
                                                            <XCircle size={14} />
                                                        </Button>
                                                    </>
                                                )}
                                                {canDelete && (
                                                    <Button variant="outline" size="sm" onClick={() => setDeleting(quote)}>
                                                        <Trash2 size={14} className="text-red-500" />
                                                    </Button>
                                                )}
                                            </>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </Card>

            {/* Quotation / Estimate Form Modal */}
            <Modal isOpen={isFormOpen} onClose={() => setIsFormOpen(false)} title={editing ? `Edit ${formData.documentType === 'estimate' ? 'Estimate' : 'Quotation'}` : `New ${formData.documentType === 'estimate' ? 'Estimate (JA/EST)' : 'Quotation (JA/QT)'}`} size="xl">
                <form onSubmit={handleSubmit} className="p-3 sm:p-6 space-y-6 max-h-[85vh] overflow-y-auto">
                    
                    {/* Auto-recovered draft notification banner */}
                    {hasRestoredModalDraft && (
                        <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200 animate-fade-in shadow-2xs">
                            <div className="flex items-center gap-2">
                                <span className="text-sm">📝</span>
                                <span><strong>Unsaved Draft Recovered:</strong> Restored previously typed details from {formatDraftTime(modalDraftSavedTime)}.</span>
                            </div>
                            <button
                                type="button"
                                onClick={handleDiscardModalDraft}
                                className="px-2.5 py-1 bg-white dark:bg-slate-800 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/40 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 font-bold transition"
                            >
                                Discard Draft &amp; Reset
                            </button>
                        </div>
                    )}
                    
                    {/* Document Type Selector & Ref */}
                    <div className="bg-slate-100 dark:bg-slate-800 p-3 rounded-xl flex flex-wrap items-center justify-between gap-4">
                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${formData.documentType === 'quotation' ? 'bg-blue-600 text-white shadow' : 'bg-white dark:bg-[#132238] text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-700'}`}
                                onClick={() => {
                                    setFormData(prev => ({ ...prev, documentType: 'quotation' }));
                                    if (!editing) {
                                        masterDataApi.getNextDocumentNumber('quotation')
                                            .then(res => {
                                                const num = res?.nextNumber || '';
                                                setNextQuoteNumber(num.replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m));
                                            })
                                            .catch(() => {});
                                    }
                                }}
                            >
                                Quotation (JA/QT/...)
                            </button>
                            <button
                                type="button"
                                className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${formData.documentType === 'estimate' ? 'bg-amber-600 text-white shadow' : 'bg-white dark:bg-[#132238] text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-700'}`}
                                onClick={() => {
                                    setFormData(prev => ({ ...prev, documentType: 'estimate' }));
                                    if (!editing) {
                                        masterDataApi.getNextDocumentNumber('estimate')
                                            .then(res => {
                                                const num = res?.nextNumber || '';
                                                setNextQuoteNumber(num.replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m));
                                            })
                                            .catch(() => {});
                                    }
                                }}
                            >
                                Estimate (JA/EST/...)
                            </button>
                        </div>

                        {/* Auto-Generated Document ID Display */}
                        <div className="flex items-center bg-white dark:bg-[#132238] border border-gray-200/90 dark:border-slate-700 px-3.5 py-1.5 rounded-xl shadow-2xs">
                            <div className="flex flex-col">
                                <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider leading-none">
                                    {formData.documentType === 'estimate' ? 'Estimate ID' : 'Quotation ID'}
                                </span>
                                <span className="font-mono font-bold text-xs text-gray-900 mt-0.5">
                                    {editing ? (formData.quoteNumber || editing.quoteNumber || editing.quotationCode) : (nextQuoteNumber || 'Generating...')}
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* Vehicle & Client Details */}
                    <div className="bg-slate-50 dark:bg-[#132238]/60 p-4 rounded-xl border border-gray-200 dark:border-slate-700 space-y-4">
                        <span className="text-xs font-black text-slate-600 uppercase tracking-wide">Vehicle & Owner Information</span>
                        
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                            <div>
                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Vehicle Owner / Customer Name *</label>
                                <input 
                                    type="text"
                                    required
                                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-[#132238] text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500 focus:ring-2 focus:ring-blue-500"
                                    value={formData.customerName}
                                    placeholder="e.g. Mr. UPDK Dhanasekara"
                                    onChange={(e) => setFormData(prev => ({ ...prev, customerName: e.target.value, vehicleOwner: e.target.value }))}
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Vehicle Number (Plate No)</label>
                                <input 
                                    type="text"
                                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-[#132238] font-mono uppercase font-bold text-blue-700 dark:text-blue-400"
                                    value={formData.vehicleNo}
                                    placeholder="e.g. WP DAI-1974"
                                    onChange={(e) => handleFormChange('vehicleNo', e.target.value)}
                                />
                            </div>

                            <div>
                                <CreatableCombobox
                                    label="Insurance Company"
                                    allowFreeText={true}
                                    options={insuranceCompanyOptions}
                                    value={formData.insuranceCompany}
                                    placeholder="e.g. Fairfirst Insurance Limited"
                                    onChange={(val) => handleFormChange('insuranceCompany', val)}
                                    onCreate={handleCreateInsuranceCompany}
                                    createLabel="+ Save New Insurance Company"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div>
                                <CreatableCombobox
                                    label="Vehicle Model"
                                    allowFreeText={true}
                                    options={vehicleModelOptions}
                                    value={formData.vehicleModel}
                                    placeholder="e.g. TATA / New Mahindra Bolero"
                                    onChange={(val) => handleFormChange('vehicleModel', val)}
                                    onCreate={handleCreateVehicleModel}
                                    createLabel="+ Save New Vehicle Model"
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Job Caption</label>
                                <input 
                                    type="text"
                                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-[#132238] text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500"
                                    value={formData.jobCaption}
                                    placeholder="e.g. Accident Repair / Body Construction"
                                    onChange={(e) => handleFormChange('jobCaption', e.target.value)}
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Contact Phone</label>
                                <input 
                                    type="text" 
                                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-[#132238] text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-slate-500"
                                    value={formData.customerPhone}
                                    placeholder="e.g. 0714193455"
                                    onChange={(e) => handleFormChange('customerPhone', e.target.value)}
                                />
                                <div className="space-y-2 mt-2">
                                    <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-blue-700 font-semibold select-none bg-blue-50/70 p-2 rounded-lg border border-blue-100">
                                        <input 
                                            type="checkbox" 
                                            checked={formData.sendSms === true}
                                            onChange={(e) => handleFormChange('sendSms', e.target.checked)}
                                            className="rounded text-blue-600 focus:ring-blue-500 h-3.5 w-3.5"
                                        />
                                        <span>Send SMS link with {formData.documentType === 'estimate' ? 'Estimate' : 'Quotation'} PDF to customer</span>
                                    </label>

                                    {formData.sendSms === true && (
                                        <div className="p-3 bg-slate-50 border border-blue-200 rounded-lg space-y-2 text-xs">
                                            <div className="flex justify-between items-center text-gray-700">
                                                <span className="font-bold text-[11px] uppercase">SMS Recipient Phone / අංකය</span>
                                                <span className="text-[11px] text-gray-500">{formData.customerName || 'Customer'}</span>
                                            </div>
                                            <input
                                                type="tel"
                                                value={formData.smsPhone ?? formData.customerPhone ?? ''}
                                                onChange={(e) => {
                                                    handleFormChange('smsPhone', e.target.value);
                                                    if (!formData.customerPhone) {
                                                        handleFormChange('customerPhone', e.target.value);
                                                    }
                                                }}
                                                placeholder="e.g. 0771234567 or +94771234567"
                                                className="w-full px-2.5 py-1.5 border border-gray-300 rounded text-xs bg-white font-mono font-bold"
                                            />
                                            {formData.whatsappNum && formData.whatsappNum !== formData.customerPhone && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleFormChange('smsPhone', formData.whatsappNum)}
                                                    className="text-[10px] text-emerald-700 font-semibold hover:underline block"
                                                >
                                                    Use WhatsApp Number: {formData.whatsappNum}
                                                </button>
                                            )}
                                            <div className="space-y-1 pt-1 border-t border-slate-200">
                                                <div className="flex justify-between items-center text-gray-700">
                                                    <span className="font-bold text-[11px] uppercase">Message Content to Send (Editable / පණිවිඩය):</span>
                                                    <span className="text-[10px] text-blue-600 font-bold">Edit if needed</span>
                                                </div>
                                                <textarea
                                                    rows={3}
                                                    value={formData.customMessage !== undefined ? formData.customMessage : `Dear ${formData.customerName || 'Customer'}, here is the link to view your GLX Industries ${formData.documentType === 'estimate' ? 'Estimate' : 'Quotation'}: [link will be attached]`}
                                                    onChange={(e) => handleFormChange('customMessage', e.target.value)}
                                                    placeholder="Type or customize SMS message content..."
                                                    className="w-full p-2.5 bg-white border border-gray-300 rounded-lg text-xs leading-relaxed focus:ring-2 focus:ring-blue-500 font-sans"
                                                />
                                                <div className="flex justify-between text-[10px] text-gray-500">
                                                    <span>Review &amp; confirm dialog will appear upon saving</span>
                                                    <span>{(formData.customMessage || '').length} characters</span>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Sales Person, Introducer and Biller selection fields */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-gray-200 pt-3">
                            <div>
                                <CreatableCombobox
                                    label="Sales Person (Sales Rep)"
                                    required={true}
                                    allowFreeText={true}
                                    options={salesRepOptions}
                                    value={formData.salesRep ?? ''}
                                    placeholder="Select or type Sales Person..."
                                    onChange={(val) => handleFormChange('salesRep', val)}
                                    onCreate={handleCreateSalesRep}
                                    createLabel="+ Add New Sales Person"
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Introducer (Employee)</label>
                                <select
                                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-[#132238] text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500"
                                    value={formData.introducer || ''}
                                    onChange={(e) => {
                                        const empId = e.target.value;
                                        const emp = employees.find(x => x._id === empId);
                                        setFormData(prev => ({ 
                                            ...prev, 
                                            introducer: empId, 
                                            introducerName: emp ? `${emp.firstName} ${emp.lastName}` : '' 
                                        }));
                                    }}
                                >
                                    <option value="">-- Select Introducer --</option>
                                    {employees.map(emp => (
                                        <option key={emp._id} value={emp._id}>{emp.firstName} {emp.lastName} ({emp.employeeCode})</option>
                                    ))}
                                </select>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Biller (User)</label>
                                <select
                                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-[#132238] text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500"
                                    value={formData.biller || ''}
                                    onChange={(e) => {
                                        const userId = e.target.value;
                                        const usr = users.find(x => x._id === userId);
                                        setFormData(prev => ({ 
                                            ...prev, 
                                            biller: userId, 
                                            billerName: usr ? `${usr.firstName} ${usr.lastName}` : '' 
                                        }));
                                    }}
                                >
                                    <option value="">-- Select Biller --</option>
                                    {users.map(u => (
                                        <option key={u._id} value={u._id}>{u.firstName} {u.lastName}</option>
                                    ))}
                                </select>
                            </div>
                        </div>
                    </div>

                    {/* Photo Uploads (Number Plate, Lorry Body & Multiple Additional Photos) */}
                    <div className="bg-blue-50/60 p-4 rounded-xl border border-blue-200 space-y-3">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-black text-blue-900 uppercase tracking-wide flex items-center gap-1.5">
                                <ImageIcon size={16} /> Photo Attachments (Displayed on Print & PDF)
                            </span>
                            {((formData.numberPlateImage ? 1 : 0) + (formData.lorryBodyImage ? 1 : 0) + (formData.photos?.length || 0)) > 0 && (
                                <span className="bg-blue-600 text-white text-[11px] font-bold px-2.5 py-0.5 rounded-full shadow-sm">
                                    {(formData.numberPlateImage ? 1 : 0) + (formData.lorryBodyImage ? 1 : 0) + (formData.photos?.length || 0)} Total Photos Attached
                                </span>
                            )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {/* Number Plate Photo */}
                            <div className="bg-white dark:bg-[#111F33] p-3 rounded-lg border border-blue-200 dark:border-slate-700 space-y-2">
                                <label className="block text-xs font-bold text-gray-700 uppercase">Number Plate Photo</label>
                                <input 
                                    type="file" 
                                    accept="image/*"
                                    className="text-xs text-gray-500 w-full file:mr-2 file:py-1 file:px-3 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-blue-100 file:text-blue-700 hover:file:bg-blue-200 cursor-pointer"
                                    onChange={(e) => handleImageUpload('numberPlateImage', e.target.files[0])}
                                />
                                {formData.numberPlateImage ? (
                                    <div className="relative border rounded p-1 bg-gray-50">
                                        <img src={formData.numberPlateImage} alt="Number Plate Preview" className="h-24 object-contain mx-auto" />
                                        <button type="button" onClick={() => handleFormChange('numberPlateImage', '')} className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-0.5 hover:bg-red-700 shadow"><X size={12} /></button>
                                    </div>
                                ) : (
                                    <input 
                                        type="text" 
                                        placeholder="Or paste Image URL..." 
                                        className="w-full text-xs px-2 py-1 border rounded bg-gray-50"
                                        value={formData.numberPlateImage}
                                        onChange={(e) => handleFormChange('numberPlateImage', e.target.value)}
                                    />
                                )}
                            </div>

                            {/* Lorry Body Photo */}
                            <div className="bg-white dark:bg-[#111F33] p-3 rounded-lg border border-blue-200 dark:border-slate-700 space-y-2">
                                <label className="block text-xs font-bold text-gray-700 uppercase">Lorry Body Photo</label>
                                <input 
                                    type="file" 
                                    accept="image/*"
                                    className="text-xs text-gray-500 w-full file:mr-2 file:py-1 file:px-3 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-blue-100 file:text-blue-700 hover:file:bg-blue-200 cursor-pointer"
                                    onChange={(e) => handleImageUpload('lorryBodyImage', e.target.files[0])}
                                />
                                {formData.lorryBodyImage ? (
                                    <div className="relative border rounded p-1 bg-gray-50">
                                        <img src={formData.lorryBodyImage} alt="Lorry Body Preview" className="h-24 object-contain mx-auto" />
                                        <button type="button" onClick={() => handleFormChange('lorryBodyImage', '')} className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-0.5 hover:bg-red-700 shadow"><X size={12} /></button>
                                    </div>
                                ) : (
                                    <input 
                                        type="text" 
                                        placeholder="Or paste Image URL..." 
                                        className="w-full text-xs px-2 py-1 border rounded bg-gray-50"
                                        value={formData.lorryBodyImage}
                                        onChange={(e) => handleFormChange('lorryBodyImage', e.target.value)}
                                    />
                                )}
                            </div>
                        </div>

                        {/* Additional Inspection Photos (Multiple Upload Allowed) */}
                        <div className="bg-white dark:bg-[#111F33] p-3.5 rounded-lg border border-blue-200 dark:border-slate-700 space-y-2.5">
                            <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-1">
                                <div>
                                    <label className="block text-xs font-bold text-gray-800 uppercase">
                                        Additional Vehicle &amp; Damage Photos (Upload Multiple)
                                    </label>
                                    <span className="text-[11px] text-gray-500">
                                        Select multiple files at once to attach damage inspection, chassis, or repair progress photos.
                                    </span>
                                </div>
                                <span className="text-xs font-bold text-blue-700 bg-blue-50 px-2 py-1 rounded border border-blue-100 self-start sm:self-auto">
                                    {(formData.photos?.length || 0)} photo{(formData.photos?.length || 0) === 1 ? '' : 's'} added
                                </span>
                            </div>

                            <div className="flex items-center gap-3">
                                <input 
                                    type="file" 
                                    multiple 
                                    accept="image/*"
                                    className="text-xs text-gray-600 w-full file:mr-3 file:py-1.5 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-blue-600 file:text-white hover:file:bg-blue-700 cursor-pointer"
                                    onChange={(e) => {
                                        handleMultiplePhotosUpload(e.target.files);
                                        e.target.value = ''; // Reset input to allow selecting more
                                    }}
                                />
                                {formData.photos?.length > 0 && (
                                    <button 
                                        type="button" 
                                        onClick={() => handleFormChange('photos', [])}
                                        className="text-[11px] text-red-600 hover:text-red-800 font-bold whitespace-nowrap px-2 py-1 bg-red-50 hover:bg-red-100 rounded border border-red-200"
                                    >
                                        Clear All ({formData.photos.length})
                                    </button>
                                )}
                            </div>

                            {/* Gallery Preview of Additional Photos */}
                            {formData.photos && formData.photos.length > 0 && (
                                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5 pt-2 border-t border-gray-100">
                                    {formData.photos.map((src, idx) => (
                                        <div key={idx} className="relative group border border-gray-200 rounded-lg overflow-hidden bg-gray-50 h-24 flex items-center justify-center shadow-xs">
                                            <img src={src} alt={`Inspection Photo ${idx + 1}`} className="w-full h-full object-cover" />
                                            <div className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                                <button 
                                                    type="button" 
                                                    onClick={() => removePhoto(idx)} 
                                                    className="bg-red-600 text-white rounded-full p-1.5 shadow hover:bg-red-700 transition"
                                                    title="Remove Photo"
                                                >
                                                    <X size={14} />
                                                </button>
                                            </div>
                                            <span className="absolute bottom-1 left-1 bg-black/70 text-white text-[9px] font-bold px-1.5 py-0.5 rounded">
                                                #{idx + 1}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Parts and Labour Line Items Section */}
                    <div className="space-y-3">
                        <div className="flex justify-between items-center text-gray-700 border-b pb-2">
                            <span className="text-xs font-black uppercase">Parts & Labour Charges</span>
                            <Button type="button" variant="outline" size="sm" onClick={addItem}><Plus size={14} className="mr-1" /> Add Charge Item</Button>
                        </div>
                        <div className="overflow-x-auto space-y-2">
                        {formData.items.map((item, index) => (
                            <div key={index} className="grid grid-cols-12 gap-3 items-start bg-blue-50/60 dark:bg-blue-950/30 p-3.5 rounded-xl relative border-2 border-blue-200/90 dark:border-blue-800/70 mb-2.5 shadow-2xs">
                                <div className="col-span-12 md:col-span-4 space-y-1">
                                    <div className="flex justify-between items-center">
                                        <label className="text-[10px] font-bold text-gray-500 uppercase">Item Name / Title *</label>
                                        <button 
                                            type="button" 
                                            onClick={() => handleTranslate(index)} 
                                            className="text-[10px] text-blue-600 hover:text-blue-800 font-bold flex items-center gap-0.5 bg-blue-50 px-2 py-0.5 rounded"
                                        >
                                            Translate
                                        </button>
                                    </div>
                                    <div className="relative">
                                        <input 
                                            id={`quote-item-name-${index}`}
                                            type="text" 
                                            required
                                            className="w-full px-3 py-1.5 border-2 border-blue-300 dark:border-blue-700/80 rounded-lg text-sm bg-blue-50/80 dark:bg-blue-950/40 hover:bg-blue-50 focus:bg-white dark:focus:bg-[#132238] text-gray-900 dark:text-white font-calibri focus:ring-2 focus:ring-blue-500 focus:border-blue-500 shadow-2xs"
                                            placeholder="e.g. Repair Works / Cargo Lorry Body DOOR Reconstruction (Large)"
                                            value={item.productName}
                                            onChange={(e) => {
                                                handleItemChange(index, 'productName', e.target.value);
                                                setShowProductSuggestions(index);
                                            }}
                                            onFocus={() => setShowProductSuggestions(index)}
                                            onBlur={() => setTimeout(() => setShowProductSuggestions(null), 250)}
                                        />
                                        {showProductSuggestions === index && (
                                            <div className="relative">
                                                <div className="absolute z-50 left-0 right-0 max-h-48 overflow-y-auto bg-white dark:bg-[#111F33] border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl mt-1 divide-y divide-gray-100 dark:divide-slate-800 shadow-blue-500/10">
                                                    {products
                                                        .filter(p => {
                                                            const search = (item.productName || '').toLowerCase().trim();
                                                            if (!search) return true;
                                                            const tokens = search.split(/\s+/).filter(Boolean);
                                                            const nameCombined = `${p.name || p.productName || p.title || ''} ${p.sinhalaName || ''} ${p.productCode || p.code || p.sku || ''} ${p.description || ''}`.toLowerCase();
                                                            return tokens.every(t => nameCombined.includes(t));
                                                        })
                                                        .sort((a, b) => {
                                                            const search = (item.productName || '').toLowerCase().trim();
                                                            if (!search) return 0;
                                                            const tokens = search.split(/\s+/).filter(Boolean);
                                                            const escapeRegex = (s) => s.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');

                                                            const getScore = (p) => {
                                                                const rawName = String(p.name || p.productName || p.title || '').toLowerCase().trim();
                                                                const sinhala = String(p.sinhalaName || '').toLowerCase().trim();
                                                                const code = String(p.productCode || p.code || p.sku || '').toLowerCase().trim();

                                                                const isNameExactStart = rawName.startsWith(search);
                                                                const isNameWordStart = new RegExp(`(^|\\s)${escapeRegex(search)}`).test(rawName);
                                                                const isNameMatch = tokens.every(t => rawName.includes(t));

                                                                if (isNameExactStart) return 1;
                                                                if (isNameWordStart) return 2;
                                                                if (isNameMatch) return 3;
                                                                if (tokens.every(t => sinhala.includes(t))) return 4;
                                                                if (tokens.every(t => code.includes(t))) return 5;
                                                                return 6;
                                                            };

                                                            const scoreA = getScore(a);
                                                            const scoreB = getScore(b);
                                                            if (scoreA !== scoreB) {
                                                                return scoreA - scoreB;
                                                            }
                                                            return (a.name || '').length - (b.name || '').length;
                                                        })
                                                        .slice(0, 12)
                                                        .map(p => {
                                                            const pName = p.name || p.productName || 'Item';
                                                            const pSinhalaName = p.sinhalaName || '';
                                                            const pPrice = Number(p.basePrice || p.sellingPrice || p.retailPrice || p.costs?.lastPurchaseCost || p.costs?.averageCost || p.unitPrice || p.price || 0);
                                                            const pCode = p.productCode || p.code || 'NO-CODE';
                                                            return (
                                                                <button
                                                                    key={p._id}
                                                                    type="button"
                                                                    onMouseEnter={() => setHoveredProductSuggestion(p)}
                                                                    onMouseLeave={() => setHoveredProductSuggestion(null)}
                                                                    onMouseDown={() => {
                                                                        const newItems = [...formData.items];
                                                                        const qty = Number(newItems[index].quantity || 1);
                                                                        const disc = pPrice < 0 ? 0 : Number(newItems[index].discount || 0);
                                                                        newItems[index].product = p._id;
                                                                        newItems[index].productName = pName;
                                                                        newItems[index].productCode = p.productCode || p.code || '';
                                                                        if (pSinhalaName) {
                                                                            newItems[index].productTranslation = pSinhalaName;
                                                                        }
                                                                        if (p.description) {
                                                                            newItems[index].description = p.description;
                                                                        }
                                                                        newItems[index].unitPrice = pPrice;
                                                                        newItems[index].quantity = qty;
                                                                        newItems[index].subtotal = (qty * pPrice) - (qty * disc);
                                                                        
                                                                        const { subtotal, totalDiscount, grandTotal, balanceAmount } = calculateTotals(newItems, formData.extraDiscount, formData.tax, formData.laborCost, formData.advanceAmount);
                                                                        setFormData({ ...formData, items: newItems, totalAmount: subtotal, discount: totalDiscount, grandTotal, balanceAmount });
                                                                        setShowProductSuggestions(null);
                                                                        setHoveredProductSuggestion(null);
                                                                    }}
                                                                    className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50 dark:hover:bg-slate-800 transition cursor-pointer"
                                                                >
                                                                    <div className="font-bold text-gray-800 dark:text-white flex items-center justify-between">
                                                                        <span>{pName}</span>
                                                                        <span className="font-mono text-blue-600 dark:text-blue-400 font-semibold">LKR {pPrice.toLocaleString()}</span>
                                                                    </div>
                                                                    {pSinhalaName && (
                                                                        <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                                                                            {pSinhalaName}
                                                                        </div>
                                                                    )}
                                                                    <div className="text-gray-500 dark:text-slate-400 text-[11px] mt-0.5">
                                                                        <span>Code: {pCode}</span>
                                                                    </div>
                                                                </button>
                                                            );
                                                        })}
                                                </div>

                                                {/* Side Description Popup Preview */}
                                                {hoveredProductSuggestion?.description && (
                                                    <div className="hidden lg:block absolute left-[102%] top-1 w-80 max-h-56 overflow-y-auto bg-white dark:bg-[#16253b] border-2 border-blue-500 rounded-xl shadow-2xl p-3 z-50 animate-in fade-in slide-in-from-left-2">
                                                        <div className="flex items-center gap-1.5 pb-1 border-b border-gray-100 dark:border-slate-700 mb-1.5">
                                                            <FileText size={13} className="text-blue-600 dark:text-blue-400 shrink-0" />
                                                            <span className="text-[11px] font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wide">
                                                                Description Preview
                                                            </span>
                                                        </div>
                                                        <div className="text-xs font-bold text-gray-900 dark:text-white mb-0.5">
                                                            {hoveredProductSuggestion.name || hoveredProductSuggestion.productName}
                                                        </div>
                                                        {hoveredProductSuggestion.productCode && (
                                                            <div className="text-[10px] font-mono text-gray-500 dark:text-slate-400 mb-1">
                                                                Code: {hoveredProductSuggestion.productCode}
                                                            </div>
                                                        )}
                                                        <p className="text-xs text-gray-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed font-sans bg-slate-50 dark:bg-slate-900/60 p-2 rounded border border-slate-200 dark:border-slate-800 max-h-36 overflow-y-auto">
                                                            {hoveredProductSuggestion.description}
                                                        </p>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                    <input 
                                        type="text" 
                                        className="w-full px-3 py-1 border-2 border-blue-200 dark:border-blue-800 rounded-lg text-xs bg-blue-50/70 dark:bg-blue-950/30 hover:bg-blue-50 focus:bg-white dark:focus:bg-[#132238] text-blue-700 dark:text-blue-300 mt-1 font-calibri shadow-2xs" 
                                        placeholder="Translation (Sinhala/Tamil)" 
                                        value={item.productTranslation || ''} 
                                        onChange={(e) => handleItemChange(index, 'productTranslation', e.target.value)} 
                                    />
                                </div>

                                <div className="col-span-4 sm:col-span-2 md:col-span-1 space-y-1">
                                    <label className="text-[10px] font-bold text-gray-500 uppercase">Qty</label>
                                    <input 
                                        type="number" 
                                        step="any" 
                                        min="0.01" 
                                        className="w-full px-2 py-1.5 border-2 border-blue-300 dark:border-blue-700/80 rounded-lg text-sm bg-blue-50/80 dark:bg-blue-950/40 hover:bg-blue-50 focus:bg-white dark:focus:bg-[#132238] text-gray-900 dark:text-white text-center font-semibold shadow-2xs" 
                                        value={item.quantity} 
                                        onChange={e => handleItemChange(index, 'quantity', e.target.value)} 
                                    />
                                </div>

                                <div className="col-span-4 sm:col-span-2 md:col-span-2 space-y-1">
                                    <div className="flex justify-between items-center">
                                        <label className="text-[10px] font-bold text-gray-500 uppercase">Rate (LKR)</label>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const current = Number(item.unitPrice || 0);
                                                handleItemChange(index, 'unitPrice', current === 0 ? -1 : -Math.abs(current));
                                            }}
                                            className={`text-[9px] font-bold px-1.5 py-0.5 rounded transition ${
                                                Number(item.unitPrice || 0) < 0
                                                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                                                    : 'bg-gray-100 text-gray-600 hover:bg-rose-50 hover:text-rose-600 dark:bg-slate-800 dark:text-slate-400'
                                            }`}
                                            title="Make this a trade-in / exchange item with negative price"
                                        >
                                            Trade-in (-)
                                        </button>
                                    </div>
                                    <input 
                                        type="number" 
                                        step="any" 
                                        className={`w-full px-2 py-1.5 border-2 rounded-lg text-sm font-mono shadow-2xs ${
                                            Number(item.unitPrice || 0) < 0
                                                ? 'border-rose-300 bg-rose-50/80 dark:bg-rose-950/40 text-rose-600 font-bold dark:border-rose-900/60 dark:text-rose-400 focus:bg-white dark:focus:bg-[#132238]'
                                                : 'border-blue-300 dark:border-blue-700/80 bg-blue-50/80 dark:bg-blue-950/40 hover:bg-blue-50 focus:bg-white dark:focus:bg-[#132238] text-gray-900 dark:text-white'
                                        }`}
                                        value={item.unitPrice} 
                                        onChange={e => handleItemChange(index, 'unitPrice', e.target.value)} 
                                    />
                                </div>

                                <div className="col-span-4 sm:col-span-2 md:col-span-2 space-y-1">
                                    <label className="text-[10px] font-bold text-red-600 uppercase">Discount/Unit</label>
                                    <input 
                                        type="number" 
                                        step="any" 
                                        placeholder="0.00" 
                                        disabled={Number(item.unitPrice || 0) < 0}
                                        className={`w-full px-2 py-1.5 border-2 rounded-lg text-sm font-mono shadow-2xs ${
                                            Number(item.unitPrice || 0) < 0
                                                ? 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed'
                                                : 'border-blue-300 dark:border-blue-700/80 bg-blue-50/80 dark:bg-blue-950/40 hover:bg-blue-50 focus:bg-white dark:focus:bg-[#132238] text-red-600 placeholder-red-300'
                                        }`}
                                        value={Number(item.unitPrice || 0) < 0 ? '' : (item.discount || '')} 
                                        onChange={e => handleItemChange(index, 'discount', e.target.value)} 
                                    />
                                </div>

                                <div className="col-span-8 sm:col-span-4 md:col-span-2 space-y-1">
                                    <label className="text-[10px] font-bold text-gray-700 uppercase">Net Subtotal</label>
                                    <div className="w-full px-2.5 py-1.5 bg-white dark:bg-[#132238] border border-gray-200 dark:border-slate-700 rounded-lg">
                                        <div className={`text-xs font-mono font-bold truncate ${
                                            Number(item.subtotal || 0) < 0 ? 'text-rose-600' : 'text-gray-900'
                                        }`}>
                                            LKR {Number(item.subtotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                        </div>
                                        {Number(item.unitPrice || 0) < 0 ? (
                                            <div className="text-[9px] text-rose-600 font-semibold truncate">
                                                Exchange / Trade-in (-)
                                            </div>
                                        ) : Number(item.discount || 0) > 0 ? (
                                            <div className="text-[9px] text-red-500 font-mono truncate">
                                                -Disc: LKR {(Number(item.discount || 0) * Number(item.quantity || 1)).toLocaleString()}
                                            </div>
                                        ) : null}
                                    </div>
                                </div>

                                <div className="col-span-4 sm:col-span-2 md:col-span-1 flex justify-center items-center pt-2 md:pt-6">
                                    <button type="button" onClick={() => removeItem(index)} className="text-gray-400 hover:text-red-600 transition p-1.5 rounded-lg hover:bg-red-50" disabled={formData.items.length <= 1} title="Remove line item">
                                        <X size={18} />
                                    </button>
                                </div>

                                {/* Full-width 15-line Description Area */}
                                <div className="col-span-12 pt-2 border-t border-gray-200/70 mt-1">
                                    <div className="flex justify-between items-center mb-1">
                                        <label className="text-[10px] font-bold text-gray-600 uppercase flex items-center gap-1.5">
                                            <FileText size={12} className="text-blue-600" />
                                            Detailed Description / Specifications (Scope of Work)
                                        </label>
                                        <span className="text-[10px] text-gray-400">Multiline description (15 lines visible)</span>
                                    </div>
                                    {item.description ? (
                                        <div className="mb-2 p-2 bg-blue-50/70 border border-blue-200 rounded-lg flex items-center justify-between text-xs text-blue-900 animate-in fade-in">
                                            <span className="font-semibold text-[11px] flex items-center gap-1">
                                                <FileText size={13} className="text-blue-600" />
                                                Description Auto-Filled: {item.description.length} characters
                                            </span>
                                            <span className="text-[10px] font-mono text-blue-600 bg-white px-1.5 py-0.5 rounded border border-blue-200">
                                                Scope Ready
                                            </span>
                                        </div>
                                    ) : null}
                                    <textarea 
                                        rows={15} 
                                        className="w-full p-3 border border-gray-300 rounded-lg text-xs bg-white text-gray-800 font-calibri leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 min-h-[290px] resize-y"
                                        placeholder="Detailed Specifications (multiline e.g.&#10;01. Waterproof Shutter Board replacement&#10;02. Aluminium corrugated sheet fitting&#10;03. 2K Polyurethane primer coat&#10;04. Subframe chassis anti-rust coating...)"
                                        value={item.description || ''}
                                        onChange={(e) => handleItemChange(index, 'description', e.target.value)}
                                    />
                                </div>
                            </div>
                        ))}
                        </div>
                    </div>

                    {/* Quotation / Invoice Terms & Conditions Settings */}
                    <div className="bg-slate-50 p-4 rounded-xl border border-gray-200 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200/60 pb-2">
                            <div>
                                <span className="text-xs font-black text-slate-700 uppercase tracking-wide">Document Terms &amp; Conditions</span>
                                <p className="text-[11px] text-gray-500 mt-0.5">Customize payment conditions, work completion, validity &amp; warranty</p>
                            </div>

                            {/* Appears ONLY when Terms & Conditions are modified */}
                            {isQuoteTermsModified && (
                                <div className="flex items-center gap-2 animate-in fade-in">
                                    <span className="text-[11px] font-semibold text-amber-700 bg-amber-100/90 px-2 py-0.5 rounded-md flex items-center gap-1 border border-amber-200">
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                                        Modified
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setFormData(prev => ({
                                                ...prev,
                                                remarks: initialQuoteTerms.remarks,
                                                conditionOfPayments: initialQuoteTerms.conditionOfPayments,
                                                completionOfWork: initialQuoteTerms.completionOfWork,
                                                validityQuotation: initialQuoteTerms.validityQuotation,
                                                warrantyCondition: initialQuoteTerms.warrantyCondition,
                                            }));
                                            toast('Terms changes reverted', { icon: '↩️' });
                                        }}
                                        className="px-2.5 py-1 text-xs font-medium text-gray-600 hover:text-gray-900 hover:bg-gray-200/60 rounded-lg transition"
                                    >
                                        Cancel
                                    </button>
                                    <Button
                                        type="button"
                                        variant="primary"
                                        size="sm"
                                        onClick={() => setIsConfirmQuoteTermsOpen(true)}
                                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs px-3 py-1.5"
                                    >
                                        <Save size={13} className="mr-1" />
                                        Save as Default
                                    </Button>
                                </div>
                            )}
                        </div>
                        
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                                <label className="flex items-center gap-2 text-xs font-bold text-gray-600 uppercase mb-1">Remarks{initialQuoteTerms && (formData.remarks || '') !== (initialQuoteTerms.remarks || '') && <span className="text-[10px] font-bold normal-case text-amber-700 bg-amber-100/90 px-1.5 py-0.5 rounded border border-amber-200">Modified</span>}</label>
                                <textarea 
                                    rows={2}
                                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-[#132238] text-gray-900 dark:text-white"
                                    placeholder="Remarks to appear under line items..."
                                    value={formData.remarks || ''}
                                    onChange={(e) => handleFormChange('remarks', e.target.value)}
                                />
                            </div>

                            <div>
                                <label className="flex items-center gap-2 text-xs font-bold text-gray-600 uppercase mb-1">Condition of Payments{initialQuoteTerms && (formData.conditionOfPayments || '') !== (initialQuoteTerms.conditionOfPayments || '') && <span className="text-[10px] font-bold normal-case text-amber-700 bg-amber-100/90 px-1.5 py-0.5 rounded border border-amber-200">Modified</span>}</label>
                                <textarea 
                                    rows={2}
                                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-[#132238] text-gray-900 dark:text-white"
                                    placeholder="e.g. a). 0% Advance Payment with the firm Order.&#10;b). Balance Payment on Completion of Work"
                                    value={formData.conditionOfPayments}
                                    onChange={(e) => handleFormChange('conditionOfPayments', e.target.value)}
                                />
                            </div>

                            <div>
                                <label className="flex items-center gap-2 text-xs font-bold text-gray-600 uppercase mb-1">Completion of Work{initialQuoteTerms && (formData.completionOfWork || '') !== (initialQuoteTerms.completionOfWork || '') && <span className="text-[10px] font-bold normal-case text-amber-700 bg-amber-100/90 px-1.5 py-0.5 rounded border border-amber-200">Modified</span>}</label>
                                <input 
                                    type="text"
                                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-[#132238] text-gray-900 dark:text-white"
                                    placeholder="e.g. 4 to 6 working Days after the Order Confirmation."
                                    value={formData.completionOfWork}
                                    onChange={(e) => handleFormChange('completionOfWork', e.target.value)}
                                />
                            </div>

                            <div>
                                <label className="flex items-center gap-2 text-xs font-bold text-gray-600 uppercase mb-1">Validity (Quotation / Invoice){initialQuoteTerms && (formData.validityQuotation || '') !== (initialQuoteTerms.validityQuotation || '') && <span className="text-[10px] font-bold normal-case text-amber-700 bg-amber-100/90 px-1.5 py-0.5 rounded border border-amber-200">Modified</span>}</label>
                                <input 
                                    type="text"
                                    className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-[#132238] text-gray-900 dark:text-white"
                                    placeholder="e.g. 30 Working Days From the Issued Date.."
                                    value={formData.validityQuotation}
                                    onChange={(e) => handleFormChange('validityQuotation', e.target.value)}
                                />
                            </div>

                            <WarrantyField
                                enabled={Boolean(formData.showWarranty)}
                                onEnabledChange={(on) => { modalWarrantyTouchedRef.current = true; setFormData(prev => ({ ...prev, showWarranty: on })); }}
                                value={formData.warrantyCondition || ''}
                                onChange={(text) => { modalWarrantyTouchedRef.current = true; modalWarrantyPrefilledRef.current = false; setModalWarrantyHint(''); setFormData(prev => ({ ...prev, warrantyCondition: text })); }}
                                docLabel={formData.documentType === 'estimate' ? 'Estimate' : 'Quotation'}
                                modifiedTag={initialQuoteTerms && (formData.warrantyCondition || '') !== (initialQuoteTerms.warrantyCondition || '') ? <span className="text-[10px] font-bold normal-case text-amber-700 bg-amber-100/90 px-1.5 py-0.5 rounded border border-amber-200">Modified</span> : null}
                                hint={modalWarrantyHint}
                            />
                        </div>
                    </div>

                    {/* Summary & Totals */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-start">
                        <div>
                            <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Notes / Internal Notes</label>
                            <textarea 
                                rows={4}
                                className="w-full px-3 py-1.5 border border-gray-300 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-[#132238] text-gray-900 dark:text-white"
                                placeholder="Special notes, internal references..."
                                value={formData.notes}
                                onChange={(e) => handleFormChange('notes', e.target.value)}
                            />
                        </div>

                        <div className="bg-slate-100 p-4 rounded-xl space-y-2 border border-gray-200 text-xs">
                            <div className="flex justify-between items-center font-semibold text-gray-700">
                                <span>Items Subtotal</span>
                                <span className="font-mono text-gray-900">LKR {formData.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                            </div>

                            <div className="flex justify-between items-center font-semibold text-red-600">
                                <span>Total Discounts</span>
                                <span className="font-mono font-bold">-LKR {formData.discount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                            </div>
                            <div className="flex justify-between items-center pt-2 border-t font-black text-gray-900 text-sm">
                                <span>Grand Total</span>
                                <span className="font-mono text-blue-800">LKR {formData.grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                            </div>
                            <div className="space-y-1.5 pt-2 border-t">
                                <div className="flex justify-between items-center font-semibold text-gray-700">
                                    <span>Advance Amount (LKR)</span>
                                    <input 
                                        type="number" 
                                        min="0"
                                        step="0.01"
                                        placeholder="0.00"
                                        className="w-36 px-2 py-1 border rounded text-right font-mono text-xs bg-emerald-50 text-emerald-800 font-bold border-emerald-300 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                                        value={formData.advanceAmount || ''} 
                                        onChange={(e) => {
                                            const amt = Math.max(0, Number(e.target.value));
                                            setFormData(prev => {
                                                const updated = {
                                                    ...prev,
                                                    advanceAmount: amt,
                                                    advancePercentage: 0,
                                                    balanceAmount: Math.max(0, +( (prev.grandTotal || 0) - amt ).toFixed(2))
                                                };
                                                if (amt > 0) {
                                                    updated.conditionOfPayments = `a). Advance Payment of LKR ${amt.toLocaleString()} with the firm Order.\nb). Balance Payment on Completion of Work`;
                                                }
                                                return updated;
                                            });
                                        }}
                                    />
                                </div>
                            </div>
                            <div className="flex justify-between items-center font-bold text-amber-900 bg-amber-50 p-2 rounded-lg border border-amber-200">
                                <span>Balance Due</span>
                                <span className="font-mono text-sm font-black">LKR {(formData.balanceAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                            </div>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t">
                        <div>
                            {(hasRestoredModalDraft || formData.customerName || formData.vehicleNo || (formData.items && formData.items.length > 0 && formData.items[0].productName)) && (
                                <Button
                                    variant="outline"
                                    type="button"
                                    size="sm"
                                    onClick={handleDiscardModalDraft}
                                    className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30 border-red-200 dark:border-red-900/50"
                                >
                                    <Trash2 size={14} className="mr-1" /> Clear Draft
                                </Button>
                            )}
                        </div>
                        <div className="flex items-center gap-2">
                            <Button variant="outline" type="button" onClick={() => setIsFormOpen(false)}>Cancel</Button>
                            <Button variant="primary" type="submit" loading={saving}>{editing ? 'Save Changes' : `Create ${formData.documentType === 'estimate' ? 'Estimate' : 'Quotation'}`}</Button>
                        </div>
                    </div>
                </form>
            </Modal>

            {previewQuote && (
                <ShareDocumentSmsModal
                    isOpen={shareModalOpen}
                    onClose={() => setShareModalOpen(false)}
                    documentId={previewQuote._id}
                    documentType={previewQuote.documentType || 'quotation'}
                    defaultPhone={previewQuote.customerPhone || ''}
                    document={previewQuote}
                />
            )}

            {/* Post-Action SMS Modal for Create, Edit, or Convert */}
            {postActionSms.isOpen && (
                <ShareDocumentSmsModal
                    isOpen={postActionSms.isOpen}
                    onClose={() => {
                        const cb = postActionSms.onFinish;
                        setPostActionSms({ isOpen: false, docId: null, docType: 'quotation', doc: null, actionTitle: '', defaultPhone: '', initialCustomMessage: '', onFinish: null });
                        if (typeof cb === 'function') cb();
                    }}
                    documentId={postActionSms.docId}
                    documentType={postActionSms.docType}
                    document={postActionSms.doc}
                    defaultPhone={postActionSms.defaultPhone}
                    initialCustomMessage={postActionSms.initialCustomMessage}
                    isPostAction={true}
                    actionTitle={postActionSms.actionTitle}
                />
            )}
            {/* A4 Print & QR Preview Modal */}
            <Modal isOpen={isPreviewOpen} onClose={() => setIsPreviewOpen(false)} title={`${previewQuote?.documentType === 'estimate' ? 'Estimate' : 'Quotation'} Printable View & QR Code`} size="xl">
                {previewQuote && (
                    <div className="p-3 sm:p-6 space-y-6">
                        {/* Language & Header Controls */}
                        <div className="flex items-center justify-between bg-gray-50 dark:bg-[#111F33] p-3 rounded-xl border border-gray-200 dark:border-slate-800 flex-wrap gap-3">
                            {/* With Header / Without Header Mode Selector */}
                            <div className="flex items-center rounded-lg border border-gray-300 bg-white p-0.5 text-xs font-semibold shadow-xs">
                                <button
                                    type="button"
                                    onClick={() => setPreviewIncludeHeader(true)}
                                    className={`px-3 py-1 rounded-md transition-all flex items-center gap-1 ${previewIncludeHeader ? 'bg-blue-600 text-white font-bold shadow-xs' : 'text-gray-600 hover:text-gray-900'}`}
                                    title="Print / Download with company letterhead header"
                                >
                                    With Header
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPreviewIncludeHeader(false)}
                                    className={`px-3 py-1 rounded-md transition-all flex items-center gap-1 ${!previewIncludeHeader ? 'bg-amber-600 text-white font-bold shadow-xs' : 'text-gray-600 hover:text-gray-900'}`}
                                    title="Print / Download without header (For pre-printed letterhead paper)"
                                >
                                    Without Header
                                </button>
                            </div>

                            <label className="flex items-center space-x-2 cursor-pointer bg-white px-3 py-1.5 rounded-lg border border-gray-200 text-xs">
                                <input
                                    type="checkbox"
                                    checked={useSinhalaLanguage}
                                    onChange={(e) => setUseSinhalaLanguage(e.target.checked)}
                                    className="rounded text-primary-600 border-gray-300 w-4 h-4"
                                />
                                <span className="font-semibold text-gray-700">Show in Sinhala / සිංහලෙන් පෙන්වන්න</span>
                            </label>
                        </div>

                        <div className="max-h-[75vh] overflow-y-auto p-2 bg-gray-100 rounded-xl">
                            <DocumentPrintView 
                                ref={printRef} 
                                document={previewQuote} 
                                companyInfo={settings} 
                                useSinhalaLanguage={useSinhalaLanguage}
                                hideLetterheadHeader={!previewIncludeHeader}
                            />
                        </div>

                        {/* Professional Action Toolbar */}
                        <div className="flex items-center justify-between pt-4 border-t border-gray-100 gap-3 flex-wrap">
                            {/* Left: Close */}
                            <button
                                onClick={() => setIsPreviewOpen(false)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-gray-600 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 hover:border-gray-300 hover:text-gray-800 transition-all duration-150 shadow-sm"
                            >
                                <X size={15} />
                                Close
                            </button>

                            {/* Right: Action Groups */}
                            <div className="flex items-center gap-2 flex-wrap">
                                {/* Document Actions Group */}
                                <div className="flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-xl p-1">
                                    <button
                                        onClick={handlePrintDocument}
                                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg hover:shadow-sm transition-all duration-150 ${!previewIncludeHeader ? 'bg-amber-50 text-amber-800 border border-amber-200 font-bold' : 'text-gray-700 hover:bg-white hover:text-gray-900'}`}
                                        title={previewIncludeHeader ? 'Print with Header' : 'Print without Header (Pre-printed Paper)'}
                                    >
                                        <Printer size={14} />
                                        Print {!previewIncludeHeader && <span className="text-[10px] text-amber-600 font-bold">(No Header)</span>}
                                    </button>
                                    <div className="w-px h-5 bg-gray-200" />
                                    <button
                                        onClick={() => {
                                            const custName = previewQuote.customerName || previewQuote.vehicleOwner || previewQuote.customerId?.companyName || '';
                                            const docType = previewQuote.documentType || 'quotation';
                                            const docNum = previewQuote.quoteNumber || previewQuote.quotationCode || 'document';
                                            const suffix = !previewIncludeHeader ? 'no_header' : '';
                                            exportElementToPDF(printRef.current, buildDocumentFileName(docType, docNum, custName, suffix));
                                        }}
                                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg hover:shadow-sm transition-all duration-150 ${!previewIncludeHeader ? 'bg-amber-50 text-amber-800 border border-amber-200 font-bold' : 'text-emerald-700 hover:bg-emerald-50'}`}
                                        title={previewIncludeHeader ? 'Download PDF with Header' : 'Download PDF without Header'}
                                    >
                                        <Download size={14} />
                                        Download PDF {!previewIncludeHeader && <span className="text-[10px] text-amber-600 font-bold">(No Header)</span>}
                                    </button>
                                    {canEdit && previewQuote.status !== 'cancelled' && (
                                        <>
                                            <div className="w-px h-5 bg-gray-200" />
                                            <button
                                                onClick={() => {
                                                    setIsPreviewOpen(false);
                                                    navigate(`/invoices/new?type=${previewQuote.documentType === 'estimate' ? 'estimate' : 'quotation'}&edit=${previewQuote._id}`);
                                                }}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 transition-all duration-150"
                                                title="Edit Document"
                                            >
                                                <Edit size={14} />
                                                Edit
                                            </button>
                                        </>
                                    )}
                                    {canEdit && previewQuote.status !== 'converted' && previewQuote.status !== 'cancelled' && ((previewQuote.balanceAmount === undefined) || previewQuote.balanceAmount > 0) && (
                                        <>
                                            <div className="w-px h-5 bg-gray-200" />
                                            <button
                                                type="button"
                                                onClick={() => handleOpenPayModal(previewQuote)}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-xs transition-all duration-150 cursor-pointer"
                                                title="Record Advance Payment"
                                            >
                                                <CheckCircle size={14} />
                                                Pay Advance
                                            </button>
                                        </>
                                    )}
                                    {previewQuote.advanceAmount > 0 && (
                                        <>
                                            <div className="w-px h-5 bg-gray-200" />
                                            <button
                                                type="button"
                                                onClick={() => handleViewQuoteReceipts(previewQuote)}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-lg shadow-xs transition-all duration-150 cursor-pointer"
                                                title="View & Print Payment Receipts"
                                            >
                                                <Receipt size={14} />
                                                Receipts
                                            </button>
                                            {/* All payments on one receipt (print / download) */}
                                            <PaymentLedgerButton documentId={previewQuote._id} />
                                        </>
                                    )}
                                </div>

                                {/* Conversion / Cancellation Actions Group */}
                                {previewQuote.status === 'converted' ? (
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 rounded-lg select-none">
                                            <Lock size={13} /> Locked (Converted to Invoice)
                                        </span>
                                        {canEdit && (
                                            <button
                                                onClick={() => { setRevertQuote(previewQuote); setRevertAdminPassword(''); setIsRevertModalOpen(true); }}
                                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg hover:bg-amber-100 hover:border-amber-300 transition-all duration-150 shadow-xs cursor-pointer"
                                                title="Revert Conversion (Admin Password required to unlock)"
                                            >
                                                <RotateCcw size={13} />
                                                Revert Conversion
                                            </button>
                                        )}
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                        {previewQuote.status !== 'cancelled' && (
                                            <button
                                                onClick={() => handleOpenCancelModal(previewQuote, 'quotation')}
                                                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 transition-all duration-150 shadow-xs"
                                                title="Cancel Quotation (Quotation Cancel කිරීම)"
                                            >
                                                <XCircle size={13} />
                                                Cancel Quote
                                            </button>
                                        )}
                                        {previewQuote.status !== 'cancelled' && (
                                            <div className="flex items-center gap-1.5 bg-purple-50 border border-purple-100 rounded-xl p-1">
                                                <button
                                                    onClick={() => {
                                                        setConvertingType('commercial');
                                                        setConvertingQuote(previewQuote);
                                                    }}
                                                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-purple-600 rounded-lg hover:bg-purple-700 transition-all duration-150 shadow-sm cursor-pointer"
                                                    title="Convert to Commercial Invoice"
                                                >
                                                    <FileText size={13} />
                                                    To Invoice
                                                </button>
                                                <div className="w-px h-5 bg-purple-200" />
                                                <button
                                                    onClick={() => {
                                                        setConvertingType('proforma');
                                                        setConvertingQuote(previewQuote);
                                                    }}
                                                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-purple-700 rounded-lg hover:bg-purple-100 transition-all duration-150 cursor-pointer"
                                                    title="Convert to Proforma Invoice"
                                                >
                                                    <FileText size={13} />
                                                    To Proforma
                                                </button>
                                                <div className="w-px h-5 bg-purple-200" />
                                                <button
                                                    onClick={() => {
                                                        setConvertProjectYard('');
                                                        setConvertProjectEmployees([]);
                                                        setIsProjectAdvanceChecked(false);
                                                        setProjectAdvanceAmount(0);
                                                        setProjectAdvanceMethod('cash');
                                                        setProjectAdvanceBankAccountId('');
                                                        setProjectAdvanceReference('');
                                                        setIsConvertToProjectOpen(true);
                                                    }}
                                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 rounded-lg hover:bg-blue-100 transition-all duration-150"
                                                    title="Convert to Project"
                                                >
                                                    <Briefcase size={13} />
                                                    To Project
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </Modal>

            {/* Convert to Project Modal */}
            {isConvertToProjectOpen && (
                <div className="fixed inset-0 bg-black/45 backdrop-blur-xs z-50 flex items-center justify-center p-4">
                    <div className="bg-white dark:bg-[#111F33] border border-gray-200 dark:border-slate-800 text-gray-900 dark:text-white rounded-2xl w-full max-w-md p-6 shadow-2xl relative">
                        <div className="flex justify-between items-center mb-4 border-b pb-2">
                            <h3 className="text-lg font-bold text-slate-800">Convert to Project</h3>
                            <button onClick={() => setIsConvertToProjectOpen(false)} className="text-gray-400 hover:text-slate-600 text-lg">×</button>
                        </div>
                        <form onSubmit={handleConvertToProjectSubmit} className="space-y-4">
                            <div className="space-y-1">
                                <label className="text-xs font-bold text-gray-700 uppercase">Yard / Worksite Location</label>
                                <input
                                    type="text"
                                    required
                                    value={convertProjectYard}
                                    onChange={(e) => setConvertProjectYard(e.target.value)}
                                    className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-[#132238] text-gray-900 dark:text-white"
                                    placeholder="e.g. JA-ELA Workshop / Yard 1"
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-bold text-gray-700 uppercase">Assign Employees</label>
                                <div className="border border-gray-200 rounded-xl p-3 max-h-40 overflow-y-auto space-y-2 bg-slate-50">
                                    {employees.map(emp => (
                                        <label key={emp._id} className="flex items-center space-x-2 text-xs p-1 hover:bg-white rounded cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={convertProjectEmployees.includes(emp._id)}
                                                onChange={(e) => {
                                                    if (e.target.checked) {
                                                        setConvertProjectEmployees([...convertProjectEmployees, emp._id]);
                                                    } else {
                                                        setConvertProjectEmployees(convertProjectEmployees.filter(id => id !== emp._id));
                                                    }
                                                }}
                                                className="rounded text-primary-600 border-gray-300"
                                            />
                                            <span>{emp.fullName || `${emp.firstName} ${emp.lastName}`} ({emp.employeeCode})</span>
                                        </label>
                                    ))}
                                </div>
                            </div>

                            <div className="border-t pt-3 space-y-3">
                                <label className="flex items-center space-x-2 text-xs font-bold text-slate-700 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={isProjectAdvanceChecked}
                                        onChange={(e) => setIsProjectAdvanceChecked(e.target.checked)}
                                        className="rounded text-primary-600 border-gray-300 w-4 h-4"
                                    />
                                    <span>Record Advance Payment</span>
                                </label>

                                {isProjectAdvanceChecked && (
                                    <div className="p-3 bg-slate-50 border border-gray-200 rounded-xl space-y-3">
                                        <div className="grid grid-cols-2 gap-3">
                                            <div className="space-y-1">
                                                <label className="text-[10px] uppercase font-bold text-gray-500">Advance Amount (LKR)</label>
                                                <input
                                                    type="number"
                                                    required
                                                    min="1"
                                                    value={projectAdvanceAmount}
                                                    onChange={(e) => setProjectAdvanceAmount(Number(e.target.value))}
                                                    className="w-full px-2 py-1.5 border border-gray-300 rounded-lg text-xs bg-white"
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label className="text-[10px] uppercase font-bold text-gray-500">Payment Method</label>
                                                <select
                                                    value={projectAdvanceMethod}
                                                    onChange={(e) => setProjectAdvanceMethod(e.target.value)}
                                                    className="w-full px-2 py-1.5 border border-gray-300 rounded-lg text-xs bg-white"
                                                >
                                                    <option value="cash">Cash</option>
                                                    <option value="bank_transfer">Bank Transfer</option>
                                                    <option value="card">Card</option>
                                                    <option value="cheque">Cheque</option>
                                                </select>
                                            </div>
                                        </div>

                                        {(projectAdvanceMethod === 'cheque' || projectAdvanceMethod === 'bank_transfer') && (
                                            <div className="space-y-1">
                                                <div className="flex items-center justify-between gap-2">
                                                    <label className="text-[10px] uppercase font-bold text-gray-500">Company Bank Account</label>
                                                    <AddBankAccountButton onCreated={(acc) => { setBankAccounts((prev) => [acc, ...prev]); setProjectAdvanceBankAccountId(acc._id); }} />
                                                </div>
                                                <select
                                                    required
                                                    value={projectAdvanceBankAccountId}
                                                    onChange={(e) => setProjectAdvanceBankAccountId(e.target.value)}
                                                    className="w-full px-2 py-1.5 border border-gray-300 rounded-lg text-xs bg-white"
                                                >
                                                    <option value="">-- Select Account --</option>
                                                    {bankAccounts.map(acc => (
                                                        <option key={acc._id} value={acc._id}>
                                                            {acc.bankName} - {acc.accountNumber} (LKR {acc.balance?.toLocaleString()})
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                        )}

                                        <div className="space-y-1">
                                            <label className="text-[10px] uppercase font-bold text-gray-500">Payment Reference / Notes</label>
                                            <input
                                                type="text"
                                                value={projectAdvanceReference}
                                                onChange={(e) => setProjectAdvanceReference(e.target.value)}
                                                className="w-full px-2 py-1.5 border border-gray-300 rounded-lg text-xs bg-white"
                                                placeholder="e.g. Txn Ref, Cheque No, etc."
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div className="flex justify-end gap-2 pt-4 border-t">
                                <Button variant="outline" type="button" onClick={() => setIsConvertToProjectOpen(false)}>Cancel</Button>
                                <Button variant="primary" type="submit" loading={saving}>Convert to Project</Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Revert Conversion Modal */}
            {isRevertModalOpen && revertQuote && (
                <div className="fixed inset-0 bg-black/45 backdrop-blur-xs z-50 flex items-center justify-center p-4">
                    <div className="bg-white dark:bg-[#111F33] border border-gray-200 dark:border-slate-800 text-gray-900 dark:text-white rounded-2xl w-full max-w-md p-6 shadow-2xl relative space-y-4">
                        <div className="flex justify-between items-center pb-2 border-b">
                            <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                                <RotateCcw className="w-5 h-5 text-amber-600" />
                                Revert / Cancel Options
                            </h3>
                            <button onClick={() => setIsRevertModalOpen(false)} className="text-gray-400 hover:text-slate-600 text-lg font-bold">×</button>
                        </div>
                        <p className="text-xs text-slate-600 leading-normal">
                            Choose an action for <strong>{revertQuote.quoteNumber || revertQuote.quotationCode}</strong>:
                        </p>

                        <div className="grid grid-cols-2 gap-2 pb-2">
                            <button
                                type="button"
                                onClick={() => {
                                    const q = revertQuote;
                                    setIsRevertModalOpen(false);
                                    handleOpenCancelModal(q, 'project');
                                }}
                                className="p-2.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 text-xs font-bold text-left transition flex flex-col gap-1"
                            >
                                <span className="flex items-center gap-1.5"><Ban size={14} className="text-rose-600" /> Cancel Project Only</span>
                                <span className="text-[10px] font-normal text-rose-700">Project එක Cancel කර Quotation එක Draft තත්වයට පත් කරයි.</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    const q = revertQuote;
                                    setIsRevertModalOpen(false);
                                    handleOpenCancelModal(q, 'quotation');
                                }}
                                className="p-2.5 rounded-xl border border-gray-200 bg-gray-50 text-gray-800 hover:bg-gray-100 text-xs font-bold text-left transition flex flex-col gap-1"
                            >
                                <span className="flex items-center gap-1.5"><XCircle size={14} className="text-gray-600" /> Cancel Quotation</span>
                                <span className="text-[10px] font-normal text-gray-600">Quotation එක සම්පූර්ණයෙන්ම Cancel කරයි.</span>
                            </button>
                        </div>

                        <div className="pt-2 border-t text-xs font-bold text-slate-700">
                            Or Revert to Draft with Admin Password:
                        </div>

                        <form onSubmit={handleRevertConversionSubmit} className="space-y-4">
                            <div>
                                <input
                                    type="password"
                                    value={revertAdminPassword}
                                    onChange={(e) => setRevertAdminPassword(e.target.value)}
                                    placeholder="Enter Admin Password to confirm"
                                    required
                                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500 outline-none"
                                />
                            </div>
                            <div className="flex justify-end gap-2 pt-2 border-t">
                                <Button variant="outline" type="button" onClick={() => setIsRevertModalOpen(false)}>Cancel</Button>
                                <Button variant="primary" type="submit" loading={reverting} className="bg-amber-600 hover:bg-amber-700 text-white font-bold">
                                    Confirm Revert
                                </Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Cancel Quotation / Project Modal */}
            {cancelModalOpen && targetCancelQuote && (
                <div className="fixed inset-0 bg-black/45 backdrop-blur-xs z-50 flex items-center justify-center p-4">
                    <div className="bg-white dark:bg-[#111F33] border border-gray-200 dark:border-slate-800 text-gray-900 dark:text-white rounded-2xl w-full max-w-md p-6 shadow-2xl relative space-y-4 animate-[slideUp_0.2s_ease-out]">
                        <div className="flex justify-between items-center pb-2 border-b">
                            <h3 className="text-lg font-bold text-rose-700 flex items-center gap-2">
                                <XCircle className="w-5 h-5 text-rose-600" />
                                {cancelModalType === 'project' ? 'Cancel Project (Project Cancel කිරීම)' : 'Cancel Quotation (Quotation Cancel කිරීම)'}
                            </h3>
                            <button onClick={() => setCancelModalOpen(false)} className="text-gray-400 hover:text-slate-600 text-lg font-bold">×</button>
                        </div>
                        
                        <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-900 space-y-1">
                            <p className="font-bold">
                                Document: {targetCancelQuote.quoteNumber || targetCancelQuote.quotationCode}
                            </p>
                            <p>
                                {cancelModalType === 'project'
                                    ? 'මෙමගින් අදාළ Converted Project එක Cancel කර Quotation එක නැවත Draft තත්වයට පත් කරනු ලැබේ. ඔබට එය සංස්කරණය කිරීමට (Edit) හෝ අලුත් එකක් ලෙස භාවිතා කිරීමට හැකි වේ.'
                                    : 'මෙම Quotation එක Cancel කරනු ලැබේ (Status: Cancelled).'}
                            </p>
                        </div>

                        <form onSubmit={handleConfirmCancelSubmit} className="space-y-4">
                            <div>
                                <label className="block text-xs font-bold text-slate-700 mb-1">
                                    Reason for Cancellation / සටහන (Optional):
                                </label>
                                <textarea
                                    rows={2}
                                    value={cancelReason}
                                    onChange={(e) => setCancelReason(e.target.value)}
                                    placeholder="e.g. Customer cancelled order / Project cancelled / Design changed"
                                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs resize-none outline-none focus:ring-2 focus:ring-rose-500"
                                />
                            </div>

                            <div className="flex justify-end gap-2 pt-2 border-t">
                                <Button variant="outline" type="button" onClick={() => setCancelModalOpen(false)}>
                                    No, Keep Active
                                </Button>
                                <Button 
                                    variant="primary" 
                                    type="submit" 
                                    loading={cancelling} 
                                    className="bg-rose-600 hover:bg-rose-700 text-white font-bold"
                                >
                                    {cancelModalType === 'project' ? 'Yes, Cancel Project' : 'Yes, Cancel Quotation'}
                                </Button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Fast Permission & Confirmation Modal for Direct Convert to Invoice */}
            {convertingQuote && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
                    <div className="bg-white dark:bg-[#111F33] border border-gray-200 dark:border-slate-800 text-gray-900 dark:text-white rounded-2xl w-full max-w-md p-6 shadow-2xl relative animate-in fade-in zoom-in-95 duration-150">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="w-10 h-10 rounded-full bg-purple-100 dark:bg-purple-900/40 text-purple-600 dark:text-purple-400 flex items-center justify-center flex-shrink-0">
                                <ShoppingCart size={20} />
                            </div>
                            <div>
                                <h3 className="text-base font-bold text-gray-900 dark:text-white">
                                    {convertingType === 'proforma' ? 'Convert to Proforma Invoice' : 'Convert to Invoice'}
                                </h3>
                                <p className="text-xs text-gray-500 dark:text-slate-400">Permission & Confirmation / අනුමැතිය</p>
                            </div>
                            <button 
                                type="button"
                                disabled={converting}
                                onClick={() => setConvertingQuote(null)} 
                                className="ml-auto text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 text-lg font-bold"
                            >
                                ×
                            </button>
                        </div>

                        <p className="text-sm text-gray-700 dark:text-slate-300 mb-4">
                            ඔබට <strong>{convertingQuote.quoteNumber || convertingQuote.quotationCode}</strong> Quotation එක {convertingType === 'proforma' ? 'Proforma' : 'Commercial'} Invoice එකක් බවට Convert කිරීමට අවශ්‍ය බව තහවුරු කරන්න ද?
                        </p>

                        <div className="p-3 bg-purple-50 dark:bg-purple-950/30 rounded-xl border border-purple-200 dark:border-purple-800/50 mb-5 text-xs space-y-1.5">
                            <div className="flex justify-between items-center">
                                <span className="text-gray-500 dark:text-slate-400">Customer:</span>
                                <span className="font-semibold text-gray-900 dark:text-white">{convertingQuote.vehicleOwner || convertingQuote.customerName || 'N/A'}</span>
                            </div>
                            {convertingQuote.vehicleNo && (
                                <div className="flex justify-between items-center">
                                    <span className="text-gray-500 dark:text-slate-400">Vehicle No:</span>
                                    <span className="font-mono font-bold text-blue-600 dark:text-blue-400">{convertingQuote.vehicleNo}</span>
                                </div>
                            )}
                            <div className="flex justify-between items-center pt-1 border-t border-purple-200/60 dark:border-purple-800/40">
                                <span className="text-gray-500 dark:text-slate-400">Total Amount:</span>
                                <span className="font-mono font-bold text-purple-700 dark:text-purple-300 text-sm">
                                    LKR {(convertingQuote.grandTotal || convertingQuote.totalAmount || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                </span>
                            </div>
                            {convertingQuote.advanceAmount > 0 && (
                                <div className="flex justify-between items-center text-emerald-700 dark:text-emerald-400 font-semibold">
                                    <span>Already Paid Advance:</span>
                                    <span className="font-mono font-bold">
                                        - LKR {Number(convertingQuote.advanceAmount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </span>
                                </div>
                            )}
                            <div className="flex justify-between items-center pt-1 border-t border-purple-200/60 dark:border-purple-800/40 text-amber-900 dark:text-amber-300 font-bold">
                                <span>Remaining Balance on Invoice:</span>
                                <span className="font-mono text-sm">
                                    LKR {Math.max(0, (convertingQuote.grandTotal || 0) - (convertingQuote.advanceAmount || 0)).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                </span>
                            </div>
                        </div>

                        <div className="flex justify-end gap-2.5">
                            <Button 
                                variant="outline" 
                                type="button" 
                                disabled={converting}
                                onClick={() => setConvertingQuote(null)}
                            >
                                Cancel / අවලංගු කරන්න
                            </Button>
                            <Button 
                                variant="primary" 
                                type="button" 
                                loading={converting} 
                                className="bg-purple-600 hover:bg-purple-700 text-white font-bold"
                                onClick={handleConfirmDirectConvert}
                            >
                                Yes, Convert / තහවුරු කරන්න
                            </Button>
                        </div>
                    </div>
                </div>
            )}

            {/* QUICK PAY MODAL (RECORD ADVANCE PAYMENT) */}
            {selectedPayQuote && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
                    <div className="bg-white dark:bg-[#111F33] rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4 animate-scaleUp border border-gray-100 dark:border-slate-700">
                        <div className="flex justify-between items-center border-b border-gray-100 dark:border-slate-700 pb-3">
                            <div>
                                <h3 className="font-bold text-gray-900 dark:text-white text-lg">
                                    Record Advance Payment
                                </h3>
                                <p className="text-xs text-gray-500 dark:text-slate-400 font-mono">
                                    {selectedPayQuote.quoteNumber || selectedPayQuote.quotationCode} • {selectedPayQuote.vehicleOwner || selectedPayQuote.customerName || 'Valued Customer'}
                                </p>
                            </div>
                            <button
                                onClick={() => setSelectedPayQuote(null)}
                                className="text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300 text-lg"
                            >
                                ✕
                            </button>
                        </div>
                        <form onSubmit={handleQuickPaySubmit} className="space-y-4">
                            <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-between">
                                <div>
                                    <span className="text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-400">Balance Due</span>
                                    <p className="text-xl font-bold text-emerald-950 dark:text-emerald-200">
                                        {fmt(selectedPayQuote.balanceAmount !== undefined ? selectedPayQuote.balanceAmount : Math.max(0, (selectedPayQuote.grandTotal || 0) - (selectedPayQuote.advanceAmount || 0)))}
                                    </p>
                                </div>
                                <div className="text-right">
                                    <span className="text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-400">Grand Total</span>
                                    <p className="text-xs font-mono text-emerald-900 dark:text-emerald-300">{fmt(selectedPayQuote.grandTotal)}</p>
                                    {selectedPayQuote.advanceAmount > 0 && (
                                        <p className="text-[10px] text-emerald-600 font-semibold">Prev Adv: {fmt(selectedPayQuote.advanceAmount)}</p>
                                    )}
                                </div>
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-bold text-gray-700 dark:text-slate-300 uppercase">Advance Payment Amount (LKR) *</label>
                                <input
                                    type="number"
                                    min="1"
                                    max={selectedPayQuote.balanceAmount !== undefined ? selectedPayQuote.balanceAmount : Math.max(0, (selectedPayQuote.grandTotal || 0) - (selectedPayQuote.advanceAmount || 0))}
                                    step="0.01"
                                    required
                                    value={payAmount}
                                    onChange={(e) => setPayAmount(e.target.value)}
                                    placeholder="Enter advance amount"
                                    className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm font-bold font-mono bg-white dark:bg-slate-900 text-gray-900 dark:text-white"
                                />
                                <p className="text-[11px] text-gray-500 dark:text-slate-400">Enter partial advance or full balance payment.</p>
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-bold text-gray-700 dark:text-slate-300 uppercase">Payment Method</label>
                                <select
                                    value={payMethod}
                                    onChange={(e) => setPayMethod(e.target.value)}
                                    className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 text-gray-900 dark:text-white [&>option]:dark:bg-slate-900"
                                >
                                    <option value="cash">Cash</option>
                                    <option value="bank_transfer">Bank Transfer</option>
                                    <option value="card">Card</option>
                                    <option value="cheque">Cheque</option>
                                </select>
                            </div>

                            {(payMethod === 'cheque' || payMethod === 'bank_transfer') && (
                                <div className="space-y-1">
                                    <div className="flex items-center justify-between gap-2">
                                        <label className="text-xs font-bold text-gray-700 dark:text-slate-300 uppercase">Company Bank Account</label>
                                        <AddBankAccountButton onCreated={(acc) => { setBankAccounts((prev) => [acc, ...prev]); setPayBankAccountId(acc._id); }} />
                                    </div>
                                    <select
                                        required
                                        value={payBankAccountId}
                                        onChange={(e) => setPayBankAccountId(e.target.value)}
                                        className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 text-gray-900 dark:text-white [&>option]:dark:bg-slate-900"
                                    >
                                        <option value="">-- Select Account --</option>
                                        {bankAccounts.map(acc => (
                                            <option key={acc._id} value={acc._id}>
                                                {acc.bankName} - {acc.accountNumber} (LKR {acc.balance?.toLocaleString()})
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            <div className="space-y-1">
                                <label className="text-xs font-bold text-gray-700 dark:text-slate-300 uppercase">Reference / Cheque #</label>
                                <input
                                    type="text"
                                    value={payReference}
                                    onChange={(e) => setPayReference(e.target.value)}
                                    placeholder="e.g. Bank slip #, Cheque #, etc."
                                    className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 text-gray-900 dark:text-white"
                                />
                            </div>

                            {/* SMS Notification Option */}
                            <div className="p-3 bg-blue-50/70 dark:bg-blue-950/40 rounded-xl border border-blue-200 dark:border-blue-800/50 space-y-2">
                                <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-blue-900 dark:text-blue-300">
                                    <input
                                        type="checkbox"
                                        checked={sendPaySms}
                                        onChange={(e) => setSendPaySms(e.target.checked)}
                                        className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
                                    />
                                    <span>Send Payment Receipt SMS to Customer</span>
                                </label>
                                {sendPaySms && (
                                    <div className="space-y-1">
                                        <label className="text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                                            Recipient Mobile Number
                                        </label>
                                        <input
                                            type="tel"
                                            value={payCustomerPhone}
                                            onChange={(e) => setPayCustomerPhone(e.target.value)}
                                            placeholder="e.g. 0771234567 / +94771234567"
                                            className="w-full px-2.5 py-1.5 border border-blue-300 dark:border-blue-700 rounded-lg text-xs font-mono bg-white dark:bg-slate-900 text-gray-900 dark:text-white"
                                        />
                                    </div>
                                )}
                            </div>

                            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100 dark:border-slate-700">
                                <button
                                    type="button"
                                    onClick={() => setSelectedPayQuote(null)}
                                    className="px-4 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-xs font-semibold text-gray-700 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSubmittingPay}
                                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
                                >
                                    {isSubmittingPay ? 'Recording...' : 'Record Payment & Print Receipt'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* PAYMENT RECEIPT MODAL (INVOICE FORMAT) */}
            {isReceiptModalOpen && receiptToPrint && (
                <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-2 sm:p-4 overflow-y-auto">
                    <div className="bg-white dark:bg-[#111F33] rounded-2xl max-w-4xl w-full shadow-2xl overflow-hidden my-auto max-h-[95vh] flex flex-col border border-gray-200 dark:border-slate-700 animate-scaleUp">
                        <div className="flex justify-between items-center px-6 py-3.5 border-b border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/60">
                            <div>
                                <h3 className="font-bold text-gray-900 dark:text-white text-base">Payment Receipt (ගෙවීම් රිසිට්පත)</h3>
                                <p className="text-xs text-gray-500 dark:text-slate-400 font-mono">
                                    {receiptToPrint.paymentNumber} • {receiptToPrint.allocations?.[0]?.documentNumber || ''}
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => handleSendReceiptSms(receiptToPrint, receiptToPrint.customerPhone || payCustomerPhone)}
                                    disabled={sendingReceiptSms}
                                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-xs transition disabled:opacity-50 cursor-pointer"
                                    title="Send / Resend SMS Receipt to Customer"
                                >
                                    <Send size={13} />
                                    {sendingReceiptSms ? 'Sending...' : 'Send SMS'}
                                </button>
                                <button
                                    onClick={() => {
                                        setIsReceiptModalOpen(false);
                                        setReceiptToPrint(null);
                                    }}
                                    className="p-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-slate-700 text-lg transition cursor-pointer"
                                >
                                    <X size={18} />
                                </button>
                            </div>
                        </div>
                        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-100 dark:bg-slate-900 flex justify-center">
                            <PaymentReceiptPrintView
                                ref={receiptPrintRef}
                                payment={receiptToPrint}
                                companyInfo={settings}
                                hideToolbar={false}
                            />
                        </div>
                    </div>
                </div>
            )}

            {/* RECEIPTS HISTORY MODAL */}
            {receiptHistoryQuote && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
                    <div className="bg-white dark:bg-[#111F33] rounded-2xl p-6 max-w-lg w-full shadow-2xl space-y-4 animate-scaleUp border border-gray-100 dark:border-slate-700">
                        <div className="flex justify-between items-center border-b border-gray-100 dark:border-slate-700 pb-3">
                            <div>
                                <h3 className="font-bold text-gray-900 dark:text-white text-lg">Advance Payment Receipts</h3>
                                <p className="text-xs text-gray-500 dark:text-slate-400 font-mono">
                                    {receiptHistoryQuote.quoteNumber || receiptHistoryQuote.quotationCode} • {receiptHistoryQuote.vehicleOwner || receiptHistoryQuote.customerName || 'Client'}
                                </p>
                            </div>
                            <button
                                onClick={() => {
                                    setReceiptHistoryQuote(null);
                                    setQuoteReceiptsList([]);
                                }}
                                className="text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300 text-lg cursor-pointer"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 rounded-xl border border-emerald-200 dark:border-emerald-800/60 flex items-center justify-between text-xs">
                            <div>
                                <span className="text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-400">Total Advance Paid</span>
                                <p className="text-lg font-bold text-emerald-950 dark:text-emerald-200">{fmt(receiptHistoryQuote.advanceAmount || 0)}</p>
                            </div>
                            <div className="text-right">
                                <span className="text-[10px] uppercase font-bold text-emerald-700 dark:text-emerald-400">Balance Due</span>
                                <p className="text-sm font-bold text-amber-800 dark:text-amber-300">
                                    {fmt(receiptHistoryQuote.balanceAmount !== undefined ? receiptHistoryQuote.balanceAmount : Math.max(0, (receiptHistoryQuote.grandTotal || 0) - (receiptHistoryQuote.advanceAmount || 0)))}
                                </p>
                            </div>
                        </div>

                        <div className="max-h-60 overflow-y-auto space-y-2">
                            {isLoadingQuoteReceipts ? (
                                <p className="text-center text-xs text-gray-500 py-6">Loading payment receipts...</p>
                            ) : quoteReceiptsList.length === 0 ? (
                                <p className="text-center text-xs text-gray-500 py-6">No payment records found.</p>
                            ) : (
                                quoteReceiptsList.map((p) => {
                                    const quoteBal = receiptHistoryQuote.balanceAmount !== undefined ? receiptHistoryQuote.balanceAmount : Math.max(0, (receiptHistoryQuote.grandTotal || 0) - (receiptHistoryQuote.advanceAmount || 0));
                                    const clientPh = p.customerPhone || receiptHistoryQuote.customerPhone || receiptHistoryQuote.whatsappNum;
                                    const isCancelled = p.status === 'cancelled';
                                    return (
                                        <div key={p._id} className={`p-3 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl flex items-center justify-between gap-3 hover:shadow-xs transition ${isCancelled ? 'opacity-60 bg-red-50/20' : ''}`}>
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <span className={`font-mono font-bold text-xs ${isCancelled ? 'text-red-700 dark:text-red-400 line-through' : 'text-blue-700 dark:text-blue-400'}`}>{p.paymentNumber || 'REC'}</span>
                                                    <span className="text-[10px] text-gray-500 dark:text-slate-400">{formatDate(p.paymentDate)}</span>
                                                    {isCancelled && (
                                                        <span className="text-[9px] uppercase font-bold text-red-700 bg-red-50 px-1.5 py-0.2 rounded border border-red-200">
                                                            Cancelled
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-xs text-gray-600 dark:text-slate-300 capitalize">
                                                    {p.method?.replace('_', ' ')} {p.transactionReference ? `• Ref: ${p.transactionReference}` : ''}
                                                    {isCancelled && p.cancellationReason ? ` · Reason: ${p.cancellationReason}` : ''}
                                                </p>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <span className={`font-mono font-bold text-sm ${isCancelled ? 'line-through text-gray-400 dark:text-slate-500' : 'text-emerald-700 dark:text-emerald-300'}`}>{fmt(p.amount)}</span>
                                                <button
                                                    type="button"
                                                    onClick={() => handleSendReceiptSms(p, clientPh)}
                                                    disabled={sendingReceiptSms || isCancelled}
                                                    className="p-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg text-xs font-semibold flex items-center gap-1 border border-blue-200 cursor-pointer disabled:opacity-40"
                                                    title="Send SMS Receipt to Customer"
                                                >
                                                    <Send size={12} /> SMS
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setReceiptToPrint({
                                                            ...p,
                                                            partyName: receiptHistoryQuote.vehicleOwner || receiptHistoryQuote.customerName || p.partyName || 'Valued Customer',
                                                            customerPhone: clientPh || '',
                                                            vehicleNo: receiptHistoryQuote.vehicleNo || '',
                                                            totalDocAmount: receiptHistoryQuote.grandTotal,
                                                            totalBalanceDue: quoteBal,
                                                            allocations: [{
                                                                documentType: receiptHistoryQuote.documentType || 'quotation',
                                                                documentId: receiptHistoryQuote._id,
                                                                documentNumber: receiptHistoryQuote.quoteNumber,
                                                                amount: p.amount,
                                                                docTotal: receiptHistoryQuote.grandTotal,
                                                                balanceDue: quoteBal
                                                            }]
                                                        });
                                                        setIsReceiptModalOpen(true);
                                                    }}
                                                    className="p-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg text-xs font-semibold flex items-center gap-1 border border-emerald-200 cursor-pointer"
                                                    title="Print / Download Receipt"
                                                >
                                                    <Printer size={13} /> Print / PDF
                                                </button>
                                                {!isCancelled && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setCancellingQuotePayment(p);
                                                            setCancelQuotePayReason('');
                                                        }}
                                                        className="p-1.5 bg-red-50 text-red-700 hover:bg-red-100 rounded-lg text-xs font-semibold flex items-center gap-1 border border-red-200 cursor-pointer"
                                                        title="Cancel Payment & Reverse Advance"
                                                    >
                                                        <Ban size={13} /> Cancel
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Cancel Advance Payment Confirmation Modal */}
            <Modal
                zIndex="z-[70]"
                isOpen={!!cancellingQuotePayment}
                onClose={() => !isCancellingQuotePay && setCancellingQuotePayment(null)}
                title={`Cancel Payment - ${cancellingQuotePayment?.paymentNumber || ''}`}
                size="md"
            >
                {cancellingQuotePayment && (
                    <div className="space-y-4">
                        <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl text-xs text-red-800 dark:text-red-300">
                            <p className="font-bold mb-1">⚠️ Are you sure you want to cancel this payment?</p>
                            <p>
                                Cancelling payment <span className="font-mono font-bold">{cancellingQuotePayment.paymentNumber}</span> for <span className="font-bold">{fmt(cancellingQuotePayment.amount)}</span> will automatically deduct this advance from the quotation/estimate, restore the balance due, and reverse linked bank/cash and invoice entries.
                            </p>
                        </div>

                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1">
                                Cancellation Reason (Required)
                            </label>
                            <textarea
                                value={cancelQuotePayReason}
                                onChange={(e) => setCancelQuotePayReason(e.target.value)}
                                placeholder="E.g. Customer cancelled advance, cheque bounced, payment recorded on wrong quote..."
                                rows={3}
                                className="w-full text-xs p-2.5 border border-gray-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 focus:ring-2 focus:ring-red-500"
                            />
                        </div>

                        <div className="flex justify-end items-center gap-2 pt-2 border-t border-gray-200 dark:border-slate-700">
                            <button
                                type="button"
                                disabled={isCancellingQuotePay}
                                onClick={() => setCancellingQuotePayment(null)}
                                className="px-4 py-2 text-xs font-semibold text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-xl transition"
                            >
                                Back / Keep Payment
                            </button>
                            <button
                                type="button"
                                disabled={isCancellingQuotePay}
                                onClick={handleConfirmCancelQuotePayment}
                                className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl shadow-xs transition disabled:opacity-50 flex items-center gap-1.5"
                            >
                                <Ban size={14} />
                                {isCancellingQuotePay ? 'Cancelling Payment...' : 'Yes, Cancel Payment'}
                            </button>
                        </div>
                    </div>
                )}
            </Modal>

            <ConfirmDialog isOpen={!!deleting} onClose={() => setDeleting(null)} onConfirm={handleDelete}
                title="Delete Document" message={`Permanently remove ${deleting?.quoteNumber || deleting?.quotationCode}?`} />

            <ConfirmDialog
                isOpen={isConfirmQuoteTermsOpen}
                title="Confirm?"
                message="Save these Terms & Conditions as the default? Every new invoice, quotation and estimate will start with this text. This document stays open so you can carry on."
                confirmText="Yes, Save"
                cancelText="Cancel"
                variant="primary"
                loading={isSavingDefaultTerms}
                onConfirm={async () => {
                    const termsToSave = {
                        remarks: formData.remarks || '',
                        conditionOfPayments: formData.conditionOfPayments || '',
                        completionOfWork: formData.completionOfWork || '',
                        validityQuotation: formData.validityQuotation || '',
                        warrantyCondition: formData.warrantyCondition || '',
                    };
                    setIsSavingDefaultTerms(true);
                    try {
                        await saveDefaultTerms(termsToSave);
                        setInitialQuoteTerms(termsToSave);
                        setIsConfirmQuoteTermsOpen(false);
                        toast.success('Saved. New documents will use these terms.');
                    } catch (err) {
                        toast.error(err?.response?.data?.message || 'Could not save the default terms. Please try again.');
                    } finally {
                        setIsSavingDefaultTerms(false);
                    }
                }}
                onClose={() => { if (!isSavingDefaultTerms) setIsConfirmQuoteTermsOpen(false); }}
            />

            {/* Offscreen print renderer for direct row/card PDF downloads */}
            {directExportDoc && (
                <div style={{ position: 'fixed', left: '-9999px', top: 0, width: '210mm', pointerEvents: 'none', zIndex: -100 }}>
                    <DocumentPrintView
                        ref={directExportRef}
                        document={directExportDoc}
                        companyInfo={settings}
                        useSinhalaLanguage={useSinhalaLanguage}
                        hideToolbar={true}
                        hideLetterheadHeader={false}
                    />
                </div>
            )}

            <DocumentEditLogModal
                isOpen={!!selectedLogDoc}
                onClose={() => setSelectedLogDoc(null)}
                document={selectedLogDoc}
            />
        </div>
    );
};

export default QuotationsPage;
