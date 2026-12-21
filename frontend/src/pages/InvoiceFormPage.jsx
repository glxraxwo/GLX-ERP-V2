import { useState, useMemo, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams, useParams, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
    Plus, Trash2, ArrowLeft, Save, X, Edit2, Edit3, CheckCircle2, Search,
    User, Phone, Mail, MapPin, CreditCard, UserPlus, PackagePlus, Package,
    FileText, ClipboardList, Receipt, Building, Truck, Image as ImageIcon,
    Sparkles, Calculator, Layers, ChevronDown, ChevronUp, Barcode, Lock
} from 'lucide-react';

import PageHeader from '../components/ui/PageHeader';
import { translateText, detectLanguage } from '../utils/translationService';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Select from '../components/ui/Select';
import SearchableSelect from '../components/ui/SearchableSelect';
import CreatableCombobox from '../components/ui/CreatableCombobox';
import Input from '../components/ui/Input';
import Textarea from '../components/ui/Textarea';

import { customersApi } from '../features/customers/customersApi';
import { productsApi } from '../features/products/productsApi';
import { masterDataApi } from '../features/masterData/masterDataApi';
import { getSalesRepOptions, saveSalesRep } from '../utils/salesRepService';
import { getSavedTerms, saveDefaultTerms, fetchDefaultTerms } from '../utils/termsService';
import { fetchWarrantyOptions } from '../utils/warrantyService';
import WarrantyField from '../components/ui/WarrantyField';
import { useCreateInvoice } from '../features/invoices/useInvoices';
import ShareDocumentSmsModal from '../components/ShareDocumentSmsModal';
import { askManagerBeforeSave } from '../utils/managerSmsPrompt';
import { openPdfTab, closePdfTab, downloadAndOpenDocumentPdf } from '../utils/autoDocumentPdf';
import Modal from '../components/ui/Modal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import ProductFormModal from '../features/products/ProductFormModal';
import CustomerFormModal from '../features/customers/CustomerFormModal';
import api from '../api/axios';
import { useAuthStore } from '../store/authStore';
import { getDocumentEditHistory, formatEditItem } from '../utils/editHistoryUtils';
import { saveFormDraft, getFormDraft, clearFormDraft, formatDraftTime } from '../utils/draftStorageUtils';

const defaultItemState = {
    productId: '',
    productName: '',
    productTranslation: '',
    productCode: '',
    description: '',
    quantity: 1,
    unitPrice: 0,
    discount: 0,
    taxRate: 18,
    taxable: false, // Default tax is OFF; only added when tick/checkbox is checked
    unitOfMeasure: 'pcs',
};

export default function InvoiceFormPage({ defaultDocType }) {
    const navigate = useNavigate();
    const location = useLocation();
    const { id: routeId } = useParams();
    const queryClient = useQueryClient();
    const createMutation = useCreateInvoice();
    const [searchParams, setSearchParams] = useSearchParams();
    const { user } = useAuthStore();
    const editDocId = searchParams.get('edit') || routeId;
    const [existingInvoice, setExistingInvoice] = useState(null);

    // Post-Action SMS Confirmation State (Invoice, Quotation, Estimate - Create / Edit)
    const [postActionSms, setPostActionSms] = useState({
        isOpen: false,
        docId: null,
        docType: 'invoice',
        doc: null,
        actionTitle: '',
        onFinish: null
    });

    // Initial document category from prop, route, or query param
    const routeCategory = defaultDocType || (
        location.pathname.includes('/estimates') ? 'estimate' :
        location.pathname.includes('/quotations') ? 'quotation' :
        searchParams.get('type') || 'invoice'
    );
    const [docType, setDocType] = useState(routeCategory);

    useEffect(() => {
        if (!editDocId) {
            const t = searchParams.get('type') || defaultDocType;
            if (t && ['invoice', 'quotation', 'estimate'].includes(t)) {
                setDocType(t);
            }
        }
    }, [searchParams, defaultDocType, editDocId]);

    useEffect(() => {
        if (editDocId) {
            const isQuotationOrEstimate = routeCategory === 'quotation' || routeCategory === 'estimate' || searchParams.get('type') === 'quotation' || searchParams.get('type') === 'estimate';

            const populateQuotation = (quote) => {
                if (quote.status === 'converted' || quote.convertedInvoiceId) {
                    toast.error('This document has been converted to an invoice and is locked. You must revert the conversion before editing.');
                    navigate('/quotations');
                    return;
                }
                setExistingInvoice(quote);
                const loadedType = quote.documentType || routeCategory || 'quotation';
                setDocType(loadedType);
                if (quote.quoteNumber) setQuoteNumber(quote.quoteNumber);
                if (quote.date || quote.createdAt) setInvoiceDate(new Date(quote.date || quote.createdAt).toISOString().split('T')[0]);
                if (quote.expiryDate) setDueDate(new Date(quote.expiryDate).toISOString().split('T')[0]);

                if (quote.customerId) {
                    setCustomerId(quote.customerId?._id || quote.customerId);
                    setSelectedCustomer(quote.customerId);
                }
                const cName = quote.customerName || quote.vehicleOwner || quote.customerId?.companyName || '';
                if (cName) setCustomerSearch(cName);
                if (quote.customerPhone || quote.customerId?.primaryContact?.phone) {
                    setCustomerPhone(quote.customerPhone || quote.customerId?.primaryContact?.phone);
                }
                if (quote.customerEmail || quote.customerId?.primaryContact?.email) {
                    setCustomerEmail(quote.customerEmail || quote.customerId?.primaryContact?.email);
                }
                if (quote.customerAddress || quote.customerId?.billingAddress?.line1) {
                    setCustomerAddress(quote.customerAddress || quote.customerId?.billingAddress?.line1);
                }
                if (quote.whatsappNum || quote.customerId?.primaryContact?.whatsappNum) {
                    setCustomerWhatsapp(quote.whatsappNum || quote.customerId?.primaryContact?.whatsappNum);
                }
                if (quote.vatNumber || quote.customerVatNumber) setCustomerVatNumber(quote.vatNumber || quote.customerVatNumber);
                if (quote.brNumber || quote.customerBrNumber) setCustomerBrNumber(quote.brNumber || quote.customerBrNumber);
                if (quote.idNumber || quote.customerIdNumber) setCustomerIdNumber(quote.idNumber || quote.customerIdNumber);
                if (quote.salesRep) setCustomerSalesRep(quote.salesRep);

                if (quote.vehicleNo || quote.vehicleModel || quote.insuranceCompany || quote.jobCaption || quote.numberPlateImage || quote.lorryBodyImage || (quote.photos && quote.photos.length > 0)) {
                    setIncludeVehicleDetails(true);
                }
                if (quote.vehicleNo) setVehicleNo(quote.vehicleNo);
                if (quote.vehicleModel) setVehicleModel(quote.vehicleModel);
                if (quote.insuranceCompany) setInsuranceCompany(quote.insuranceCompany);
                if (quote.jobCaption) setJobCaption(quote.jobCaption);
                if (quote.numberPlateImage) setNumberPlateImage(quote.numberPlateImage);
                if (quote.lorryBodyImage) setLorryBodyImage(quote.lorryBodyImage);
                if (Array.isArray(quote.photos)) setPhotos(quote.photos);

                if (quote.introducer) setIntroducer(quote.introducer?._id || quote.introducer);
                if (quote.introducerName) setIntroducerName(quote.introducerName);
                if (quote.biller) setBiller(quote.biller?._id || quote.biller);
                if (quote.billerName) setBillerName(quote.billerName);

                if (quote.remarks || quote.notes) setRemarks(quote.remarks || quote.notes);
                if (quote.conditionOfPayments) setConditionOfPayments(quote.conditionOfPayments);
                if (quote.completionOfWork) setCompletionOfWork(quote.completionOfWork);
                if (quote.validityQuotation) setValidityQuotation(quote.validityQuotation);
                if (quote.warrantyCondition || quote.warrantyInfo) setWarrantyCondition(quote.warrantyCondition || quote.warrantyInfo);
                // Tick box: saved choice, or (older documents, which always printed it) on when there is a warranty
                setShowWarranty(quote.showWarranty !== undefined && quote.showWarranty !== null
                    ? quote.showWarranty === true
                    : Boolean(quote.warrantyCondition || quote.warrantyInfo));
                warrantyTouchedRef.current = true;
                {
                    // The document's own terms are the starting point, so "Modified" only shows after a real edit.
                    const base = getSavedTerms();
                    setInitialTerms({
                        remarks: quote.remarks || quote.notes || base.remarks,
                        conditionOfPayments: quote.conditionOfPayments || base.conditionOfPayments,
                        completionOfWork: quote.completionOfWork || base.completionOfWork,
                        validityQuotation: quote.validityQuotation || base.validityQuotation,
                        warrantyCondition: quote.warrantyCondition || quote.warrantyInfo || base.warrantyCondition,
                    });
                }
                if (quote.laborCost) setLaborCost(quote.laborCost);

                if (quote.advanceAmount > 0 || quote.advancePercentage > 0) {
                    setShowAdvance(true);
                    setAdvancePercentage(quote.advancePercentage || 0);
                    setAdvanceAmount(quote.advanceAmount || 0);
                }
                if (quote.notes) setNotes(quote.notes);

                if (Array.isArray(quote.items) && quote.items.length > 0) {
                    setItems(quote.items.map(it => ({
                        productId: it.product?._id || it.product || it.productId?._id || it.productId || '',
                        productCode: it.productCode || it.product?.productCode || '',
                        productName: it.productName || it.product?.name || '',
                        productTranslation: it.productTranslation || it.product?.sinhalaName || '',
                        description: it.description || it.product?.description || '',
                        quantity: it.quantity || 1,
                        unitPrice: it.unitPrice || 0,
                        discount: it.discount || 0,
                        taxable: false,
                        taxRate: 18,
                        unitOfMeasure: it.unitOfMeasure || it.product?.uom || 'pcs',
                    })));
                }
            };

            const populateInvoice = (inv) => {
                setExistingInvoice(inv);
                setDocType('invoice');
                    if (inv.invoiceType) setInvoiceType(inv.invoiceType);
                    if (inv.invoiceDate) setInvoiceDate(new Date(inv.invoiceDate).toISOString().split('T')[0]);
                    if (inv.dueDate) setDueDate(new Date(inv.dueDate).toISOString().split('T')[0]);

                    if (inv.customerId) {
                        setCustomerId(inv.customerId?._id || inv.customerId);
                        setSelectedCustomer(inv.customerId);
                    }
                    if (inv.customerSnapshot?.name) setCustomerSearch(inv.customerSnapshot.name);
                    if (inv.customerSnapshot?.contactName) setCustomerPhone(inv.customerSnapshot.contactName);
                    if (inv.customerPhone) setCustomerPhone(inv.customerPhone);
                    if (inv.customerEmail) setCustomerEmail(inv.customerEmail);
                    if (inv.customerAddress || inv.billingAddress?.line1) setCustomerAddress(inv.customerAddress || inv.billingAddress?.line1);
                    if (inv.whatsappNum || inv.customerSnapshot?.whatsappNum) setCustomerWhatsapp(inv.whatsappNum || inv.customerSnapshot?.whatsappNum);
                    if (inv.vatNumber || inv.customerSnapshot?.vatNumber || inv.customerSnapshot?.taxRegistrationNumber) setCustomerVatNumber(inv.vatNumber || inv.customerSnapshot?.vatNumber || inv.customerSnapshot?.taxRegistrationNumber);
                    if (inv.brNumber || inv.customerSnapshot?.brNumber) setCustomerBrNumber(inv.brNumber || inv.customerSnapshot?.brNumber);
                    if (inv.idNumber || inv.customerSnapshot?.idNumber) setCustomerIdNumber(inv.idNumber || inv.customerSnapshot?.idNumber);
                    if (inv.salesRep || inv.customerSnapshot?.salesRep) setCustomerSalesRep(inv.salesRep || inv.customerSnapshot?.salesRep);

                    if (inv.vehicleNo || inv.vehicleModel || inv.insuranceCompany || inv.numberPlateImage || inv.lorryBodyImage || (inv.photos && inv.photos.length > 0)) {
                        setIncludeVehicleDetails(true);
                    }
                    if (inv.vehicleNo) setVehicleNo(inv.vehicleNo);
                    if (inv.vehicleModel) setVehicleModel(inv.vehicleModel);
                    if (inv.insuranceCompany) setInsuranceCompany(inv.insuranceCompany);
                    if (inv.jobCaption) setJobCaption(inv.jobCaption);
                    if (inv.numberPlateImage) setNumberPlateImage(inv.numberPlateImage);
                    if (inv.lorryBodyImage) setLorryBodyImage(inv.lorryBodyImage);
                    if (inv.photos) setPhotos(inv.photos);

                    if (inv.remarks) setRemarks(inv.remarks);
                    if (inv.conditionOfPayments) setConditionOfPayments(inv.conditionOfPayments);
                    if (inv.completionOfWork) setCompletionOfWork(inv.completionOfWork);
                    if (inv.validityQuotation) setValidityQuotation(inv.validityQuotation);
                    if (inv.warrantyCondition) setWarrantyCondition(inv.warrantyCondition);
                    // Tick box: saved choice, or (older invoices, which always printed it) on when there is a warranty
                    setShowWarranty(inv.showWarranty !== undefined && inv.showWarranty !== null
                        ? inv.showWarranty === true
                        : Boolean(inv.warrantyCondition));
                    warrantyTouchedRef.current = true;
                    {
                        // The document's own terms are the starting point, so "Modified" only shows after a real edit.
                        const base = getSavedTerms();
                        setInitialTerms({
                            remarks: inv.remarks || base.remarks,
                            conditionOfPayments: inv.conditionOfPayments || base.conditionOfPayments,
                            completionOfWork: inv.completionOfWork || base.completionOfWork,
                            validityQuotation: inv.validityQuotation || base.validityQuotation,
                            warrantyCondition: inv.warrantyCondition || base.warrantyCondition,
                        });
                    }

                    if (inv.showAdvanceOnInvoice || (inv.advanceAmount > 0)) {
                        setShowAdvance(true);
                        setAdvancePercentage(inv.advancePercentage || 0);
                        setAdvanceAmount(inv.advanceAmount || 0);
                    }
                    if (inv.shippingCost) setShippingCost(inv.shippingCost);
                    if (inv.notes) setNotes(inv.notes);
                    if (inv.paymentInstructions) setPaymentInstructions(inv.paymentInstructions);

                    if (Array.isArray(inv.items) && inv.items.length > 0) {
                        setItems(inv.items.map(it => ({
                            productId: it.productId?._id || it.productId || '',
                            productCode: it.productCode || '',
                            productName: it.productName || '',
                            productTranslation: it.productTranslation || '',
                            description: it.description || '',
                            quantity: it.quantity || 1,
                            unitOfMeasure: it.unitOfMeasure || 'pcs',
                            unitPrice: it.unitPrice || 0,
                            discount: it.discount || 0,
                            taxRate: it.taxRate || 0,
                            taxable: it.taxable !== false,
                        })));
                    }
                };

                if (isQuotationOrEstimate) {
                    api.get(`/crm/quotations/${editDocId}?_t=${Date.now()}`)
                        .then(res => {
                            const quote = res.data?.data;
                            if (!quote) return;
                            populateQuotation(quote);
                        })
                        .catch(err => {
                            console.error('Failed to load quotation/estimate for edit:', err);
                            toast.error(err.response?.data?.message || 'Failed to load quotation/estimate for editing');
                            navigate('/invoices?tab=quotations');
                        });
                } else {
                    if (user && user.role !== 'admin') {
                        // Check if it might be a quotation before restricting
                        api.get(`/crm/quotations/${editDocId}?_t=${Date.now()}`)
                            .then(res => {
                                if (res.data?.data) {
                                    populateQuotation(res.data.data);
                                } else {
                                    toast.error('Only administrators are authorized to edit invoices');
                                    navigate('/invoices');
                                }
                            })
                            .catch(() => {
                                toast.error('Only administrators are authorized to edit invoices');
                                navigate('/invoices');
                            });
                        return;
                    }
                    api.get(`/invoices/${editDocId}?_t=${Date.now()}`)
                        .then(res => {
                            const inv = res.data?.data;
                            if (!inv) return;
                            populateInvoice(inv);
                        })
                        .catch(() => {
                            // Fallback check in quotations in case type wasn't in URL
                            api.get(`/crm/quotations/${editDocId}?_t=${Date.now()}`)
                                .then(res => {
                                    const quote = res.data?.data;
                                    if (quote) {
                                        populateQuotation(quote);
                                    } else {
                                        toast.error('Failed to load document for editing');
                                        navigate('/invoices');
                                    }
                                })
                                .catch(() => {
                                    toast.error('Failed to load document for editing');
                                    navigate('/invoices');
                                });
                        });
                }
            }
        }, [editDocId, routeCategory, user, navigate]);

    const docTypeLabel = docType === 'estimate' ? 'Estimate' : docType === 'quotation' ? 'Quotation' : 'Invoice';
    const docTypeLower = docTypeLabel.toLowerCase();

    // Invoice Customer & Item Modals state (For adding directly to this invoice)
    const [isAddCustomerModalOpen, setIsAddCustomerModalOpen] = useState(false);
    const [isAddItemModalOpen, setIsAddItemModalOpen] = useState(false);
    const [isSubmittingDoc, setIsSubmittingDoc] = useState(false);

    // Customer fields on invoice
    const [customerId, setCustomerId] = useState('');
    const [customerSearch, setCustomerSearch] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [customerEmail, setCustomerEmail] = useState('');
    const [customerAddress, setCustomerAddress] = useState('');
    const [customerWhatsapp, setCustomerWhatsapp] = useState('');
    const [customerVatNumber, setCustomerVatNumber] = useState('');
    const [customerBrNumber, setCustomerBrNumber] = useState('');
    const [customerIdNumber, setCustomerIdNumber] = useState('');
    const currentUserName = (user?.fullName || `${user?.firstName || ''} ${user?.lastName || ''}`.trim()) || '';
    const [customerSalesRep, setCustomerSalesRep] = useState(currentUserName);
    const hasInitializedSalesRep = useRef(false);
    useEffect(() => {
        if (user && !existingInvoice && !hasInitializedSalesRep.current) {
            hasInitializedSalesRep.current = true;
            const uName = (user.fullName || `${user.firstName || ''} ${user.lastName || ''}`.trim()) || '';
            if (uName) {
                setCustomerSalesRep(uName);
                setTempCustSalesRep(uName);
            }
        }
    }, [user, existingInvoice]);

    const [selectedCustomer, setSelectedCustomer] = useState(null);
    const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);

    // Temporary fields for Add Customer Modal
    const [custModalTab, setCustModalTab] = useState('existing'); // 'existing' | 'direct'
    const [tempCustSearch, setTempCustSearch] = useState('');
    const [highlightedCustIndex, setHighlightedCustIndex] = useState(0);
    const customerItemRefs = useRef([]);
    const custSearchInputRef = useRef(null);
    const directCustNameInputRef = useRef(null);
    const exCustomerRadioRef = useRef(null);
    const directCustomerRadioRef = useRef(null);
    const [tempCustName, setTempCustName] = useState('');
    const [tempCustPhone, setTempCustPhone] = useState('');
    const [tempCustEmail, setTempCustEmail] = useState('');
    const [tempCustWhatsapp, setTempCustWhatsapp] = useState('');
    const [tempCustVatNumber, setTempCustVatNumber] = useState('');
    const [tempCustBrNumber, setTempCustBrNumber] = useState('');
    const [tempCustAddress, setTempCustAddress] = useState('');
    const [tempCustIdNumber, setTempCustIdNumber] = useState('');
    const [tempCustSalesRep, setTempCustSalesRep] = useState('');
    const [modalItem, setModalItem] = useState(defaultItemState);

    // Master Product edit/create modal state & description sync confirmation
    const [editingMasterProduct, setEditingMasterProduct] = useState(null);
    const [isCreateProductModalOpen, setIsCreateProductModalOpen] = useState(false);
    const [isSaveDescConfirmOpen, setIsSaveDescConfirmOpen] = useState(false);
    const [isUpdatingCatalogProduct, setIsUpdatingCatalogProduct] = useState(false);

    // Keyboard navigation refs for Add Item modal (C# fast desktop style)
    const catalogSelectTriggerRef = useRef(null);
    const productNameInputRef = useRef(null);
    const vehicleNoInputRef = useRef(null);
    const productTranslationInputRef = useRef(null);
    const descriptionInputRef = useRef(null);
    const quantityInputRef = useRef(null);
    const unitPriceInputRef = useRef(null);
    const discountInputRef = useRef(null);
    const taxableInputRef = useRef(null);
    const taxRateInputRef = useRef(null);
    const addAnotherBtnRef = useRef(null);
    const addItemBtnRef = useRef(null);

    const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().split('T')[0]);
    const [dueDate, setDueDate] = useState('');
    const [invoiceType, setInvoiceType] = useState('standard');
    const [notes, setNotes] = useState('');
    const [paymentInstructions, setPaymentInstructions] = useState('');
    const [shippingCost, setShippingCost] = useState(0);

    // Added items list & editing state
    const [items, setItems] = useState([]);
    const [editingIndex, setEditingIndex] = useState(null);

    // Vehicle metadata (for Quotation & Estimate)
    const [quoteNumber, setQuoteNumber] = useState('');
    const [vehicleNo, setVehicleNo] = useState('');
    const [vehicleModel, setVehicleModel] = useState('');
    const [insuranceCompany, setInsuranceCompany] = useState('');
    const [jobCaption, setJobCaption] = useState('');

    const [introducer, setIntroducer] = useState('');
    const [introducerName, setIntroducerName] = useState('');
    const [biller, setBiller] = useState('');
    const [billerName, setBillerName] = useState('');
    const [numberPlateImage, setNumberPlateImage] = useState('');
    const [lorryBodyImage, setLorryBodyImage] = useState('');
    const [photos, setPhotos] = useState([]);

    // Terms & Conditions (for Quotation & Estimate)
    const initialSavedTerms = getSavedTerms(routeCategory || docType || 'invoice');
    const [remarks, setRemarks] = useState(initialSavedTerms.remarks);
    const [conditionOfPayments, setConditionOfPayments] = useState(initialSavedTerms.conditionOfPayments);
    const [completionOfWork, setCompletionOfWork] = useState(initialSavedTerms.completionOfWork);
    const [validityQuotation, setValidityQuotation] = useState(initialSavedTerms.validityQuotation);
    const [warrantyCondition, setWarrantyCondition] = useState(initialSavedTerms.warrantyCondition);
    // Warranty row is printed on the quotation/estimate only when this tick box is on
    const [showWarranty, setShowWarranty] = useState(false);
    const [warrantyHint, setWarrantyHint] = useState('');
    const warrantyTouchedRef = useRef(false);   // user typed/picked a warranty: never overwrite it
    const warrantyPrefilledRef = useRef(false); // current warranty came from the customer's last document
    const [laborCost, setLaborCost] = useState(0);

    const [isVehicleInfoOpen, setIsVehicleInfoOpen] = useState(false);
    const [isPhotosOpen, setIsPhotosOpen] = useState(false);
    const [isTermsOpen, setIsTermsOpen] = useState(false);
    const [isVehicleModalOpen, setIsVehicleModalOpen] = useState(false);

    // Optional Vehicle details toggle for Invoice
    const [includeVehicleDetails, setIncludeVehicleDetails] = useState(false);

    const [showAdvance, setShowAdvance] = useState(false);
    const [advancePercentage, setAdvancePercentage] = useState(0);
    const [advanceAmount, setAdvanceAmount] = useState(0);

    // ── Form Draft Persistence (Safe across page switches & refresh) ──
    const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
    const [draftSavedTime, setDraftSavedTime] = useState(null);
    const isRestoringDraftRef = useRef(false);

    const draftKey = editDocId ? `${docType}_edit_${editDocId}` : `${docType}_new`;

    // 1. Auto-restore draft on mount / type switch for new documents
    useEffect(() => {
        if (editDocId) return;

        const draftObj = getFormDraft(draftKey);
        if (draftObj && draftObj.data) {
            const d = draftObj.data;
            const hasData = Boolean(
                (Array.isArray(d.items) && d.items.length > 0) ||
                (d.customerSearch && d.customerSearch.trim()) ||
                (d.customerPhone && d.customerPhone.trim()) ||
                (d.vehicleNo && d.vehicleNo.trim()) ||
                (d.jobCaption && d.jobCaption.trim()) ||
                (d.notes && d.notes.trim())
            );

            if (hasData) {
                isRestoringDraftRef.current = true;
                if (d.invoiceDate) setInvoiceDate(d.invoiceDate);
                if (d.dueDate) setDueDate(d.dueDate);
                if (d.invoiceType) setInvoiceType(d.invoiceType);
                if (d.quoteNumber) setQuoteNumber(d.quoteNumber);

                if (d.customerId) setCustomerId(d.customerId);
                if (d.selectedCustomer) setSelectedCustomer(d.selectedCustomer);
                if (d.customerSearch) setCustomerSearch(d.customerSearch);
                if (d.customerPhone) setCustomerPhone(d.customerPhone);
                if (d.customerEmail) setCustomerEmail(d.customerEmail);
                if (d.customerAddress) setCustomerAddress(d.customerAddress);
                if (d.customerWhatsapp) setCustomerWhatsapp(d.customerWhatsapp);
                if (d.customerVatNumber) setCustomerVatNumber(d.customerVatNumber);
                if (d.customerBrNumber) setCustomerBrNumber(d.customerBrNumber);
                if (d.customerIdNumber) setCustomerIdNumber(d.customerIdNumber);
                if (d.customerSalesRep) setCustomerSalesRep(d.customerSalesRep);

                if (Array.isArray(d.items) && d.items.length > 0) setItems(d.items);

                if (d.includeVehicleDetails !== undefined) setIncludeVehicleDetails(d.includeVehicleDetails);
                if (d.vehicleNo) setVehicleNo(d.vehicleNo);
                if (d.vehicleModel) setVehicleModel(d.vehicleModel);
                if (d.insuranceCompany) setInsuranceCompany(d.insuranceCompany);
                if (d.jobCaption) setJobCaption(d.jobCaption);
                if (d.introducer) setIntroducer(d.introducer);
                if (d.introducerName) setIntroducerName(d.introducerName);
                if (d.biller) setBiller(d.biller);
                if (d.billerName) setBillerName(d.billerName);
                if (d.numberPlateImage) setNumberPlateImage(d.numberPlateImage);
                if (d.lorryBodyImage) setLorryBodyImage(d.lorryBodyImage);
                if (Array.isArray(d.photos)) setPhotos(d.photos);

                if (d.remarks !== undefined) setRemarks(d.remarks);
                if (d.conditionOfPayments !== undefined) setConditionOfPayments(d.conditionOfPayments);
                if (d.completionOfWork !== undefined) setCompletionOfWork(d.completionOfWork);
                if (d.validityQuotation !== undefined) setValidityQuotation(d.validityQuotation);
                if (d.warrantyCondition !== undefined) setWarrantyCondition(d.warrantyCondition);
                if (d.showWarranty !== undefined) setShowWarranty(Boolean(d.showWarranty));
                warrantyTouchedRef.current = true;
                if (d.laborCost !== undefined) setLaborCost(d.laborCost);
                if (d.shippingCost !== undefined) setShippingCost(d.shippingCost);
                if (d.notes !== undefined) setNotes(d.notes);
                if (d.paymentInstructions !== undefined) setPaymentInstructions(d.paymentInstructions);
                if (d.showAdvance !== undefined) setShowAdvance(d.showAdvance);
                if (d.advancePercentage !== undefined) setAdvancePercentage(d.advancePercentage);
                if (d.advanceAmount !== undefined) setAdvanceAmount(d.advanceAmount);

                setHasRestoredDraft(true);
                setDraftSavedTime(draftObj.savedAt);
                setTimeout(() => { isRestoringDraftRef.current = false; }, 300);
            }
        }
    }, [draftKey, editDocId]);

    // 2. Debounced auto-save draft to localStorage whenever form data changes
    useEffect(() => {
        if (isRestoringDraftRef.current) return;

        const hasData = Boolean(
            (items && items.length > 0) ||
            (customerSearch && customerSearch.trim()) ||
            (customerPhone && customerPhone.trim()) ||
            (vehicleNo && vehicleNo.trim()) ||
            (jobCaption && jobCaption.trim()) ||
            (notes && notes.trim())
        );

        if (!hasData) return;

        const timer = setTimeout(() => {
            saveFormDraft(draftKey, {
                docType,
                invoiceType,
                invoiceDate,
                dueDate,
                quoteNumber,
                customerId,
                selectedCustomer,
                customerSearch,
                customerPhone,
                customerEmail,
                customerAddress,
                customerWhatsapp,
                customerVatNumber,
                customerBrNumber,
                customerIdNumber,
                customerSalesRep,
                items,
                includeVehicleDetails,
                vehicleNo,
                vehicleModel,
                insuranceCompany,
                jobCaption,
                introducer,
                introducerName,
                biller,
                billerName,
                numberPlateImage,
                lorryBodyImage,
                photos,
                remarks,
                conditionOfPayments,
                completionOfWork,
                validityQuotation,
                warrantyCondition,
                showWarranty,
                laborCost,
                shippingCost,
                notes,
                paymentInstructions,
                showAdvance,
                advancePercentage,
                advanceAmount
            });
        }, 500);

        return () => clearTimeout(timer);
    }, [
        draftKey, docType, invoiceType, invoiceDate, dueDate, quoteNumber,
        customerId, selectedCustomer, customerSearch, customerPhone, customerEmail, customerAddress, customerWhatsapp, customerVatNumber, customerBrNumber, customerIdNumber, customerSalesRep,
        items, includeVehicleDetails, vehicleNo, vehicleModel, insuranceCompany, jobCaption,
        introducer, introducerName, biller, billerName, numberPlateImage, lorryBodyImage, photos,
        remarks, conditionOfPayments, completionOfWork, validityQuotation, warrantyCondition, showWarranty,
        laborCost, shippingCost, notes, paymentInstructions, showAdvance, advancePercentage, advanceAmount
    ]);

    // 3. Discard draft and reset form to pristine state
    const handleDiscardDraft = () => {
        clearFormDraft(draftKey);
        setHasRestoredDraft(false);
        setDraftSavedTime(null);
        if (editDocId) {
            window.location.reload();
            return;
        }
        setCustomerId('');
        setSelectedCustomer(null);
        setCustomerSearch('');
        setCustomerPhone('');
        setCustomerEmail('');
        setCustomerAddress('');
        setCustomerWhatsapp('');
        setCustomerVatNumber('');
        setCustomerBrNumber('');
        setCustomerIdNumber('');
        setItems([]);
        setIncludeVehicleDetails(false);
        setVehicleNo('');
        setVehicleModel('');
        setInsuranceCompany('');
        setJobCaption('');
        setIntroducer('');
        setIntroducerName('');
        setBiller('');
        setBillerName('');
        setNumberPlateImage('');
        setLorryBodyImage('');
        setPhotos([]);
        const defaultTerms = getSavedTerms(docType);
        setRemarks(defaultTerms.remarks);
        setConditionOfPayments(defaultTerms.conditionOfPayments);
        setCompletionOfWork(defaultTerms.completionOfWork);
        setValidityQuotation(defaultTerms.validityQuotation);
        setWarrantyCondition(defaultTerms.warrantyCondition);
        setShowWarranty(false);
        setWarrantyHint('');
        warrantyTouchedRef.current = false;
        warrantyPrefilledRef.current = false;
        setLaborCost(0);
        setShippingCost(0);
        setNotes('');
        setPaymentInstructions('');
        setShowAdvance(false);
        setAdvancePercentage(0);
        setAdvanceAmount(0);
        toast.success('Draft cleared! Form reset to fresh state.');
    };

    // 4. Warn before accidental window close or full page reload
    useEffect(() => {
        const hasUnsavedContent = Boolean(
            (items && items.length > 0) ||
            (customerSearch && customerSearch.trim()) ||
            (vehicleNo && vehicleNo.trim())
        );

        const handleBeforeUnload = (e) => {
            if (hasUnsavedContent && !isSubmittingDoc) {
                e.preventDefault();
                e.returnValue = '';
            }
        };

        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [items, customerSearch, vehicleNo, isSubmittingDoc]);

    // Global keyboard shortcut: F2 or Insert to open Add Item modal
    useEffect(() => {
        const handleGlobalKeyDown = (e) => {
            if ((e.key === 'F2' || (e.key === 'Insert' && !e.shiftKey)) && !isAddItemModalOpen && !isAddCustomerModalOpen && !isVehicleModalOpen) {
                e.preventDefault();
                setEditingIndex(null);
                setModalItem(defaultItemState);
                setIsAddItemModalOpen(true);
            }
        };
        window.addEventListener('keydown', handleGlobalKeyDown);
        return () => window.removeEventListener('keydown', handleGlobalKeyDown);
    }, [isAddItemModalOpen, isAddCustomerModalOpen, isVehicleModalOpen]);

    // When Add Item modal opens, focus catalog search for new item or quantity for edit (skip Item Name / Title)
    useEffect(() => {
        if (isAddItemModalOpen) {
            const timer = setTimeout(() => {
                if (editingIndex !== null) {
                    quantityInputRef.current?.focus();
                    quantityInputRef.current?.select();
                } else {
                    catalogSelectTriggerRef.current?.focus();
                }
            }, 60);
            return () => clearTimeout(timer);
        }
    }, [isAddItemModalOpen, editingIndex]);

    // When Vehicle Details modal opens, auto-focus immediately so user can type vehicle info directly
    useEffect(() => {
        if (isVehicleModalOpen) {
            const timer = setTimeout(() => {
                vehicleNoInputRef.current?.focus();
                vehicleNoInputRef.current?.select();
            }, 60);
            return () => clearTimeout(timer);
        }
    }, [isVehicleModalOpen]);

    // Helper to safely focus and select input element
    const focusAndSelect = (element) => {
        if (!element) return;
        element.focus();
        if (element.select && typeof element.select === 'function') {
            element.select();
        }
    };

    const handleImageUpload = (field, file) => {
        if (!file) return;
        const reader = new FileReader();
        reader.onloadend = () => {
            if (field === 'numberPlateImage') setNumberPlateImage(reader.result);
            if (field === 'lorryBodyImage') setLorryBodyImage(reader.result);
        };
        reader.readAsDataURL(file);
    };

    const handleMultiplePhotosUpload = (files) => {
        if (!files || files.length === 0) return;
        const fileList = Array.from(files);
        fileList.forEach((file) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                if (reader.result) {
                    setPhotos((prev) => [...prev, reader.result]);
                }
            };
            reader.readAsDataURL(file);
        });
    };

    const removePhoto = (index) => {
        setPhotos((prev) => prev.filter((_, i) => i !== index));
    };

    const { data: customersData } = useQuery({
        queryKey: ['customers', 'active'],
        queryFn: () => customersApi.list({ status: 'active', limit: 1000 }),
    });
    const { data: productsData } = useQuery({
        queryKey: ['products', 'active'],
        queryFn: () => productsApi.list({ status: 'active', limit: 2000 }),
    });
    const { data: employeesData } = useQuery({
        queryKey: ['employees', 'active'],
        queryFn: async () => {
            const { data } = await api.get('/hr/employees?limit=500&status=active');
            return data.data || [];
        }
    });
    const { data: usersData } = useQuery({
        queryKey: ['users'],
        queryFn: async () => {
            const { data } = await api.get('/users?limit=500');
            return data.data || [];
        }
    });

    const { data: vehicleModelsData } = useQuery({
        queryKey: ['vehicle-models', 'all'],
        queryFn: () => masterDataApi.getVehicleModels(),
    });
    const { data: insuranceData } = useQuery({
        queryKey: ['insurance-companies', 'all'],
        queryFn: () => masterDataApi.getInsuranceCompanies(),
    });

    const vehicleModelOptions = useMemo(() => {
        const list = Array.isArray(vehicleModelsData?.data) ? vehicleModelsData.data : (Array.isArray(vehicleModelsData) ? vehicleModelsData : []);
        return list.map(m => ({ value: m.name, label: m.name }));
    }, [vehicleModelsData]);

    const insuranceCompanyOptions = useMemo(() => {
        const list = Array.isArray(insuranceData?.data) ? insuranceData.data : (Array.isArray(insuranceData) ? insuranceData : []);
        return list.map(c => ({ value: c.name, label: c.name }));
    }, [insuranceData]);

    const [salesRepsVersion, setSalesRepsVersion] = useState(0);

    useEffect(() => {
        const handleRepsUpdated = () => setSalesRepsVersion((v) => v + 1);
        window.addEventListener('glx_sales_reps_updated', handleRepsUpdated);
        return () => window.removeEventListener('glx_sales_reps_updated', handleRepsUpdated);
    }, []);

    const salesRepOptions = useMemo(() => {
        const extra = [];
        if (currentUserName) extra.push(currentUserName);
        return getSalesRepOptions(extra);
    }, [currentUserName, salesRepsVersion]);

    const handleCreateVehicleModel = async (name) => {
        try {
            const res = await masterDataApi.createVehicleModel({ name });
            queryClient.invalidateQueries({ queryKey: ['vehicle-models'] });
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
            queryClient.invalidateQueries({ queryKey: ['insurance-companies'] });
            toast.success(`Insurance company "${name}" saved to master data!`);
            return res?.data;
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to save insurance company');
            throw err;
        }
    };

    const { data: nextNumberData } = useQuery({
        queryKey: ['next-document-number', docType, invoiceType],
        queryFn: () => masterDataApi.getNextDocumentNumber(
            docType === 'invoice' ? (invoiceType === 'proforma' ? 'proforma' : 'invoice') : docType
        ),
    });
    const autoGeneratedDocId = nextNumberData?.nextNumber || '';

    // Terms & Conditions Change Tracking
    const [initialTerms, setInitialTerms] = useState(null);
    const [isConfirmTermsModalOpen, setIsConfirmTermsModalOpen] = useState(false);

    useEffect(() => {
        if (!initialTerms) {
            setInitialTerms({
                remarks,
                conditionOfPayments,
                completionOfWork,
                validityQuotation,
                warrantyCondition,
            });
        }
    }, [initialTerms, remarks, conditionOfPayments, completionOfWork, validityQuotation, warrantyCondition]);

    const isTermsModified = useMemo(() => {
        if (!initialTerms) return false;
        return (
            remarks !== initialTerms.remarks ||
            conditionOfPayments !== initialTerms.conditionOfPayments ||
            completionOfWork !== initialTerms.completionOfWork ||
            validityQuotation !== initialTerms.validityQuotation ||
            warrantyCondition !== initialTerms.warrantyCondition
        );
    }, [initialTerms, remarks, conditionOfPayments, completionOfWork, validityQuotation, warrantyCondition]);

    // Per-field "Modified" check (compared with the terms this document started with / last saved defaults)
    const isTermFieldModified = (field, value) => Boolean(initialTerms) && (value ?? '') !== (initialTerms[field] ?? '');
    const renderTermModifiedTag = (field, value) => (
        isTermFieldModified(field, value) ? (
            <span className="text-[10px] font-bold normal-case text-amber-700 dark:text-amber-300 bg-amber-100/90 dark:bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800">
                Modified
            </span>
        ) : null
    );
    const [isSavingDefaultTerms, setIsSavingDefaultTerms] = useState(false);

    // New documents: load the shared default terms saved on the server (same on every computer).
    const isTermsModifiedRef = useRef(false);
    isTermsModifiedRef.current = isTermsModified;
    useEffect(() => {
        if (editDocId) return undefined;
        let cancelled = false;
        fetchDefaultTerms().then((serverTerms) => {
            if (cancelled || !serverTerms) return;
            if (!isTermsModifiedRef.current) {
                // Nothing typed yet: fill the fields with the saved defaults.
                setRemarks(serverTerms.remarks);
                setConditionOfPayments(serverTerms.conditionOfPayments);
                setCompletionOfWork(serverTerms.completionOfWork);
                setValidityQuotation(serverTerms.validityQuotation);
                setWarrantyCondition(serverTerms.warrantyCondition);
            }
            setInitialTerms(serverTerms);
        });
        return () => { cancelled = true; };
    }, [editDocId]);

    // New invoice/quotation/estimate: fill in the warranty automatically (and tick the box): the chosen
    // customer's own last warranty, otherwise (new customer / none yet) the last warranty used on any
    // document. Never overwrites a warranty the user typed or picked.
    useEffect(() => {
        if (editDocId) return undefined;
        if (isRestoringDraftRef.current || warrantyTouchedRef.current) return undefined;
        let cancelled = false;
        const clearPrefill = () => {
            if (!warrantyPrefilledRef.current) return;
            warrantyPrefilledRef.current = false;
            setWarrantyCondition(initialTerms?.warrantyCondition ?? getSavedTerms().warrantyCondition);
            setShowWarranty(false);
            setWarrantyHint('');
        };
        fetchWarrantyOptions({ customerId: customerId || undefined }).then(({ customerLast, latest }) => {
            if (cancelled || warrantyTouchedRef.current) return;
            const pick = customerLast?.text ? customerLast : latest;
            if (pick?.text) {
                warrantyPrefilledRef.current = true;
                setWarrantyCondition(pick.text);
                setShowWarranty(true);
                const from = pick.quoteNumber ? ` ${pick.quoteNumber}` : '';
                const lastType = pick.documentType === 'invoice' ? 'invoice' : pick.documentType === 'estimate' ? 'estimate' : 'quotation';
                setWarrantyHint(pick === customerLast
                    ? `Filled from this customer's last ${lastType}${from}. You can change it.`
                    : `Filled from the last ${lastType}${from}. You can change it.`);
            } else {
                clearPrefill();
            }
        }).catch(() => {});
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [customerId, docType, editDocId]);

    const employees = Array.isArray(employeesData) ? employeesData : [];
    const users = Array.isArray(usersData) ? usersData : [];

    const customerSuggestions = useMemo(() => {
        const all = Array.isArray(customersData?.data) ? customersData.data : (Array.isArray(customersData) ? customersData : []);
        if (!customerSearch.trim()) return all.slice(0, 8);
        const q = customerSearch.toLowerCase().trim();
        return all.filter((c) => {
            const name = String(c.displayName || c.companyName || '').toLowerCase();
            const phone = String(c.primaryContact?.phone || c.billingAddress?.phone || '').toLowerCase();
            const code = String(c.customerCode || '').toLowerCase();
            return name.includes(q) || phone.includes(q) || code.includes(q);
        }).slice(0, 10);
    }, [customerSearch, customersData]);

    const handleSelectCustomer = (cust) => {
        setSelectedCustomer(cust);
        setCustomerId(cust._id);
        setCustomerSearch(cust.displayName || cust.companyName || '');
        setCustomerPhone(cust.primaryContact?.phone || cust.primaryContact?.mobile || cust.phone || cust.billingAddress?.phone || '');
        setCustomerEmail(cust.primaryContact?.email || '');
        setCustomerAddress(cust.billingAddress?.line1 || cust.primaryAddress?.line1 || '');
        setCustomerWhatsapp(cust.primaryContact?.mobile || cust.primaryContact?.phone || cust.whatsappNumber || '');
        setCustomerVatNumber(cust.taxRegistrationNumber || '');
        setCustomerBrNumber(cust.businessRegistrationNumber || '');
        setCustomerIdNumber(cust.idNumber || '');
        setCustomerSalesRep(cust.assignedSalesRep?._id || cust.assignedSalesRep || currentUserName);
        if (cust.introducer) {
            setIntroducer(cust.introducer);
            setIntroducerName(cust.introducerName || '');
        } else {
            setIntroducer('');
            setIntroducerName('');
        }
        setIsCustomerDropdownOpen(false);
    };

    const openCustomerModal = () => {
        setTempCustSearch('');
        if (selectedCustomer) {
            setCustModalTab('existing');
        } else if (customerSearch.trim()) {
            setCustModalTab('direct');
            setTempCustName(customerSearch);
            setTempCustPhone(customerPhone);
            setTempCustEmail(customerEmail);
            setTempCustAddress(customerAddress);
            setTempCustWhatsapp(customerWhatsapp);
            setTempCustVatNumber(customerVatNumber);
            setTempCustBrNumber(customerBrNumber);
            setTempCustIdNumber(customerIdNumber);
            setTempCustSalesRep(customerSalesRep);
        } else {
            setCustModalTab('existing');
            setTempCustName('');
            setTempCustPhone('');
            setTempCustEmail('');
            setTempCustAddress('');
            setTempCustWhatsapp('');
            setTempCustVatNumber('');
            setTempCustBrNumber('');
            setTempCustIdNumber('');
            setTempCustSalesRep('');
        }
        setIsAddCustomerModalOpen(true);
    };

    // Opens the "Direct Customer" tab pre-filled with the customer currently on this
    // document, so its name / phone / address etc. can be corrected after it was added.
    const openEditCurrentCustomer = () => {
        setTempCustSearch('');
        setCustModalTab('direct');
        setTempCustName(customerSearch || selectedCustomer?.displayName || selectedCustomer?.companyName || '');
        setTempCustPhone(customerPhone || selectedCustomer?.primaryContact?.phone || selectedCustomer?.billingAddress?.phone || '');
        setTempCustEmail(customerEmail || selectedCustomer?.primaryContact?.email || '');
        setTempCustAddress(customerAddress || selectedCustomer?.billingAddress?.line1 || selectedCustomer?.primaryAddress?.line1 || '');
        setTempCustWhatsapp(customerWhatsapp || selectedCustomer?.primaryContact?.mobile || '');
        setTempCustVatNumber(customerVatNumber || selectedCustomer?.taxRegistrationNumber || '');
        setTempCustBrNumber(customerBrNumber || selectedCustomer?.businessRegistrationNumber || '');
        setTempCustIdNumber(customerIdNumber || selectedCustomer?.idNumber || '');
        setTempCustSalesRep(customerSalesRep || '');
        setIsAddCustomerModalOpen(true);
    };

    const modalCustomerSuggestions = useMemo(() => {
        const all = Array.isArray(customersData?.data) ? customersData.data : (Array.isArray(customersData) ? customersData : []);
        if (!tempCustSearch.trim()) return all.slice(0, 15);
        const q = tempCustSearch.toLowerCase().trim();
        return all.filter((c) => {
            const name = String(c.displayName || c.companyName || '').toLowerCase();
            const phone = String(c.primaryContact?.phone || c.billingAddress?.phone || '').toLowerCase();
            const code = String(c.customerCode || '').toLowerCase();
            return name.includes(q) || phone.includes(q) || code.includes(q);
        }).slice(0, 20);
    }, [tempCustSearch, customersData]);

    // Edit / delete a customer straight from the "Select Ex Customer" list
    const [editingListCustomer, setEditingListCustomer] = useState(null);
    const [deletingListCustomer, setDeletingListCustomer] = useState(null);
    const [isDeletingListCustomer, setIsDeletingListCustomer] = useState(false);

    const handleCloseListCustomerEdit = async () => {
        const edited = editingListCustomer;
        setEditingListCustomer(null);
        await queryClient.invalidateQueries({ queryKey: ['customers'] });
        // If the edited customer is the one on this document, refresh its details here too
        if (edited?._id && selectedCustomer?._id && String(edited._id) === String(selectedCustomer._id)) {
            try {
                const res = await customersApi.getById(edited._id);
                const fresh = res?.data || res;
                if (fresh?._id) handleSelectCustomer(fresh);
            } catch {
                /* keep current details */
            }
        }
    };

    const handleConfirmDeleteListCustomer = async () => {
        const target = deletingListCustomer;
        if (!target?._id) return;
        setIsDeletingListCustomer(true);
        try {
            await customersApi.delete(target._id);
            await queryClient.invalidateQueries({ queryKey: ['customers'] });
            // If it was on this document, keep the typed details but unlink the deleted record
            if (selectedCustomer?._id && String(selectedCustomer._id) === String(target._id)) {
                setSelectedCustomer(null);
                setCustomerId('');
            }
            toast.success(`Customer "${target.displayName || target.companyName}" deleted`);
            setDeletingListCustomer(null);
        } catch (err) {
            toast.error(err?.response?.data?.message || 'Failed to delete customer');
        } finally {
            setIsDeletingListCustomer(false);
        }
    };

    const handleApplyExistingCustomer = (cust) => {
        handleSelectCustomer(cust);
        setIsAddCustomerModalOpen(false);
        toast.success(`Customer "${cust.displayName || cust.companyName}" added to ${docTypeLower}!`);
    };

    // Reset highlighted customer index on search or modal open
    useEffect(() => {
        setHighlightedCustIndex(0);
    }, [tempCustSearch, isAddCustomerModalOpen, custModalTab]);

    // Auto-scroll highlighted customer into view
    useEffect(() => {
        if (isAddCustomerModalOpen && custModalTab === 'existing' && customerItemRefs.current[highlightedCustIndex]) {
            customerItemRefs.current[highlightedCustIndex]?.scrollIntoView({
                block: 'nearest',
                behavior: 'smooth'
            });
        }
    }, [highlightedCustIndex, isAddCustomerModalOpen, custModalTab]);

    // Keyboard shortcuts to switch tabs in Add Customer Modal (F3, Ctrl+Tab, Alt+1/Alt+E, Alt+2/Alt+D)
    useEffect(() => {
        if (!isAddCustomerModalOpen) return;

        const handleModalKeyDown = (e) => {
            if (e.key === 'F3' || (e.ctrlKey && e.key === 'Tab')) {
                e.preventDefault();
                setCustModalTab((prev) => (prev === 'existing' ? 'direct' : 'existing'));
            } else if (e.altKey && (e.key === '1' || e.key.toLowerCase() === 'e')) {
                e.preventDefault();
                setCustModalTab('existing');
            } else if (e.altKey && (e.key === '2' || e.key.toLowerCase() === 'd')) {
                e.preventDefault();
                setCustModalTab('direct');
            }
        };

        window.addEventListener('keydown', handleModalKeyDown);
        return () => window.removeEventListener('keydown', handleModalKeyDown);
    }, [isAddCustomerModalOpen]);

    // Focus corresponding input when switching tabs
    useEffect(() => {
        if (!isAddCustomerModalOpen) return;
        const timer = setTimeout(() => {
            if (custModalTab === 'existing') {
                custSearchInputRef.current?.focus();
            } else {
                directCustNameInputRef.current?.focus();
            }
        }, 50);
        return () => clearTimeout(timer);
    }, [custModalTab, isAddCustomerModalOpen]);

    const handleRadioKeyDown = (e, currentTab) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault();
            const nextTab = currentTab === 'existing' ? 'direct' : 'existing';
            setCustModalTab(nextTab);
            if (nextTab === 'existing') {
                exCustomerRadioRef.current?.focus();
            } else {
                directCustomerRadioRef.current?.focus();
            }
        } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
            e.preventDefault();
            if (currentTab === 'existing') {
                custSearchInputRef.current?.focus();
            } else {
                directCustNameInputRef.current?.focus();
            }
        }
    };

    const handleCustomerSearchKeyDown = (e) => {
        if (custModalTab !== 'existing') return;

        if (e.key === 'ArrowUp' && (highlightedCustIndex <= 0 || modalCustomerSuggestions.length === 0)) {
            e.preventDefault();
            e.stopPropagation();
            exCustomerRadioRef.current?.focus();
            return;
        }

        if (modalCustomerSuggestions.length === 0) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            setHighlightedCustIndex((prev) => (prev < modalCustomerSuggestions.length - 1 ? prev + 1 : 0));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            setHighlightedCustIndex((prev) => (prev > 0 ? prev - 1 : modalCustomerSuggestions.length - 1));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            const target = modalCustomerSuggestions[highlightedCustIndex];
            if (target) {
                handleApplyExistingCustomer(target);
            }
        }
    };

    const handleApplyManualCustomer = async () => {
        if (!tempCustName.trim()) {
            toast.error('Customer Name is required');
            return;
        }

        let savedCustomer = null;
        try {
            const payload = {
                displayName: tempCustName.trim(),
                companyName: tempCustName.trim(),
                businessRegistrationNumber: tempCustBrNumber.trim() || undefined,
                taxRegistrationNumber: tempCustVatNumber.trim() || undefined,
                idNumber: tempCustIdNumber.trim() || undefined,
                primaryContact: {
                    name: tempCustName.trim(),
                    phone: tempCustPhone.trim() || undefined,
                    mobile: tempCustWhatsapp.trim() || undefined,
                    email: tempCustEmail.trim() || undefined,
                },
                billingAddress: {
                    line1: tempCustAddress.trim() || undefined,
                },
                assignedSalesRep: tempCustSalesRep || undefined,
            };
            const { data: res } = await api.post('/customers', payload);
            if (res?.data) {
                savedCustomer = res.data;
                await queryClient.invalidateQueries({ queryKey: ['customers'] });
            }
        } catch (err) {
            console.warn('Customer DB registration notice:', err?.response?.data?.message || err.message);
        }

        if (savedCustomer) {
            handleSelectCustomer(savedCustomer);
            // The customer API returns the already-saved record when the name matches an
            // existing customer. Keep what the user typed, so edited details are not
            // silently replaced by the old stored ones.
            setCustomerSearch(tempCustName.trim());
            setCustomerPhone(tempCustPhone.trim());
            setCustomerEmail(tempCustEmail.trim());
            setCustomerAddress(tempCustAddress.trim());
            setCustomerWhatsapp(tempCustWhatsapp.trim());
            setCustomerVatNumber(tempCustVatNumber.trim());
            setCustomerBrNumber(tempCustBrNumber.trim());
            setCustomerIdNumber(tempCustIdNumber.trim());
            if (tempCustSalesRep) setCustomerSalesRep(tempCustSalesRep);
        } else {
            setSelectedCustomer(null);
            setCustomerId('');
            setCustomerSearch(tempCustName.trim());
            setCustomerPhone(tempCustPhone.trim());
            setCustomerEmail(tempCustEmail.trim());
            setCustomerAddress(tempCustAddress.trim());
            setCustomerWhatsapp(tempCustWhatsapp.trim());
            setCustomerVatNumber(tempCustVatNumber.trim());
            setCustomerBrNumber(tempCustBrNumber.trim());
            setCustomerIdNumber(tempCustIdNumber.trim());
            setCustomerSalesRep(tempCustSalesRep);
        }

        setIsAddCustomerModalOpen(false);
        toast.success(`Customer "${tempCustName.trim()}" added to ${docTypeLower}!`);
    };

    const updateModalItem = (field, value) => {
        setModalItem((prev) => {
            const next = { ...prev, [field]: value };
            if (field === 'productId') {
                if (value) {
                    const p = productsData?.data?.find((x) => String(x._id) === String(value));
                    if (p) {
                        next.productName = p.name || '';
                        next.productTranslation = p.sinhalaName || '';
                        next.productCode = p.productCode || '';
                        next.description = p.description || '';
                        next.initialCatalogDescription = p.description || '';
                        next.unitPrice = p.basePrice || p.costs?.lastPurchaseCost || p.costs?.averageCost || 0;
                        next.taxRate = p.tax?.taxRate ?? 18;
                        next.taxable = false; // Default tax is OFF; tick/check the box to apply
                        next.unitOfMeasure = p.unitOfMeasure || 'pcs';
                    }
                } else {
                    next.productId = '';
                    next.initialCatalogDescription = '';
                }
            } else if (field === 'unitPrice') {
                if (+value < 0) {
                    next.discount = 0;
                    next.taxable = false;
                }
            } else if (field === 'discount') {
                if (+next.unitPrice < 0 || +value < 0) {
                    next.discount = 0;
                }
            }
            return next;
        });
    };

    const handleTranslateModalItem = async () => {
        const text = modalItem.productName || '';
        if (!text.trim()) {
            toast.error('Please enter an item name to translate');
            return;
        }
        try {
            const detected = detectLanguage(text);
            if (detected === 'si' || detected === 'ta') {
                const translated = await translateText(text, 'en');
                setModalItem((prev) => ({
                    ...prev,
                    productName: translated,
                    productTranslation: text,
                }));
                toast.success('Translated to English!');
            } else {
                const translated = await translateText(text, 'si');
                setModalItem((prev) => ({
                    ...prev,
                    productTranslation: translated,
                }));
                toast.success('Translated to Sinhala!');
            }
        } catch (err) {
            toast.error('Translation failed: ' + err.message);
        }
    };

    const handleAddItemFromModal = (addAnother = false) => {
        if (!modalItem.productName || !modalItem.productName.trim()) {
            toast.error('Item Name is required');
            productNameInputRef.current?.focus();
            return false;
        }
        const q = +modalItem.quantity;
        if (!q || q <= 0) {
            toast.error('Quantity must be greater than 0');
            quantityInputRef.current?.focus();
            quantityInputRef.current?.select();
            return false;
        }

        const p = +modalItem.unitPrice || 0;
        const cleanedItem = {
            ...modalItem,
            quantity: q,
            unitPrice: p,
            discount: p < 0 ? 0 : Math.max(0, +modalItem.discount || 0),
            taxable: p < 0 ? false : !!modalItem.taxable,
        };

        if (editingIndex !== null) {
            setItems((prev) => {
                const updated = [...prev];
                updated[editingIndex] = cleanedItem;
                return updated;
            });
            toast.success(`Item #${editingIndex + 1} updated!`);
            setEditingIndex(null);
            setModalItem(defaultItemState);
            setIsAddItemModalOpen(false);
            return true;
        } else {
            setItems((prev) => [...prev, cleanedItem]);
            toast.success(`Item #${items.length + 1} "${modalItem.productName}" added to ${docTypeLower}!`);
            setModalItem(defaultItemState);
            if (!addAnother) {
                setIsAddItemModalOpen(false);
            } else {
                setTimeout(() => {
                    catalogSelectTriggerRef.current?.focus();
                }, 60);
            }
            return true;
        }
    };

    const handleEditItem = (idx) => {
        setEditingIndex(idx);
        setModalItem({ ...items[idx] });
        setIsAddItemModalOpen(true);
    };

    const handleRemoveItem = (idx) => {
        setItems((prev) => prev.filter((_, i) => i !== idx));
        if (editingIndex === idx) {
            setEditingIndex(null);
            setModalItem(defaultItemState);
        } else if (editingIndex !== null && editingIndex > idx) {
            setEditingIndex(editingIndex - 1);
        }
        toast.success(`Item #${idx + 1} removed`);
    };

    const isItemChosen = Boolean(modalItem.productId);

    const selectedCatalogProduct = useMemo(() => {
        if (!modalItem.productId || !productsData?.data) return null;
        return productsData.data.find((p) => String(p._id) === String(modalItem.productId)) || null;
    }, [modalItem.productId, productsData?.data]);

    const catalogOriginalDescription = modalItem.initialCatalogDescription ?? selectedCatalogProduct?.description ?? '';
    const isDescriptionModified = Boolean(
        modalItem.productId &&
        (modalItem.description || '').trim() !== (catalogOriginalDescription || '').trim()
    );

    const handleSaveDescToOriginalProduct = async () => {
        if (!modalItem.productId) return;
        try {
            setIsUpdatingCatalogProduct(true);
            await productsApi.update(modalItem.productId, {
                description: modalItem.description || '',
            });
            setModalItem((prev) => ({
                ...prev,
                initialCatalogDescription: prev.description || '',
            }));
            await queryClient.invalidateQueries({ queryKey: ['products'] });
            toast.success(`Catalog description updated for "${selectedCatalogProduct?.name || 'Product'}"!`);
            setIsSaveDescConfirmOpen(false);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to update catalog product description');
        } finally {
            setIsUpdatingCatalogProduct(false);
        }
    };

    const handleOpenMasterProductModal = (productOrItem) => {
        const prodId = productOrItem?._id || productOrItem?.productId || productOrItem?.product;
        if (!prodId) {
            toast.error('No linked catalog product found for this item');
            return;
        }
        const fullProd = productsData?.data?.find((p) => p._id === prodId);
        if (fullProd) {
            setEditingMasterProduct(fullProd);
        } else {
            setEditingMasterProduct({ _id: prodId, name: productOrItem.productName || productOrItem.name });
        }
    };

    const handleCloseProductFormModal = () => {
        setEditingMasterProduct(null);
        queryClient.invalidateQueries({ queryKey: ['products'] });
    };

    const handleOpenCreateProductModal = () => {
        setIsCreateProductModalOpen(true);
    };

    const handleCloseCreateProductModal = () => {
        setIsCreateProductModalOpen(false);
        queryClient.invalidateQueries({ queryKey: ['products'] });
    };

    const handleProductCreated = (createdProduct) => {
        if (!createdProduct) return;
        queryClient.invalidateQueries({ queryKey: ['products'] });

        // Auto-select and populate the new product details into the Add Item modal
        setModalItem((prev) => ({
            ...prev,
            productId: createdProduct._id || '',
            productName: createdProduct.name || '',
            productTranslation: createdProduct.sinhalaName || '',
            productCode: createdProduct.productCode || '',
            description: createdProduct.description || '',
            initialCatalogDescription: createdProduct.description || '',
            unitPrice: createdProduct.basePrice || createdProduct.costs?.lastPurchaseCost || createdProduct.costs?.averageCost || 0,
            taxRate: createdProduct.tax?.taxRate ?? 18,
            taxable: false,
            unitOfMeasure: createdProduct.unitOfMeasure || 'pcs',
        }));

        setIsCreateProductModalOpen(false);
        toast.success(`Product "${createdProduct.name}" added to catalog & selected!`);

        setTimeout(() => {
            focusAndSelect(quantityInputRef.current);
        }, 150);
    };

    const customerOptions = (customersData?.data || []).map((c) => ({
        value: c._id, label: `${c.displayName} (${c.customerCode})`,
    }));
    const productOptions = (productsData?.data || [])
        .filter((p) => p.canBeSold !== false)
        .map((p) => ({
            value: p._id,
            label: p.sinhalaName 
                ? `${p.name} (${p.sinhalaName})`
                : p.name,
            productName: p.name || '',
            name: p.name || '',
            productCode: p.productCode,
            sinhalaName: p.sinhalaName,
            subtext: `Code: ${p.productCode} • Price: LKR ${p.basePrice || 0}`,
            description: p.description || '',
        }));

    const totals = useMemo(() => {
        let sub = 0, totalDisc = 0, tax = 0;
        items.forEach((i) => {
            const q = +i.quantity || 0;
            const p = +i.unitPrice || 0;
            const lSub = q * p;
            const disc = (p > 0 && lSub > 0) ? Math.max(0, +i.discount || 0) : 0;
            const lDisc = (p > 0 && lSub > 0) ? Math.min(lSub, disc * q) : 0;
            const lTaxable = (p > 0 && lSub > 0) ? Math.max(0, lSub - lDisc) : 0;
            const lTax = (i.taxable && p > 0 && lSub > 0) ? lTaxable * (+i.taxRate || 0) / 100 : 0;
            sub += lSub;
            totalDisc += lDisc;
            tax += lTax;
        });
        const lCost = docType !== 'invoice' ? (+laborCost || 0) : 0;
        const sCost = docType === 'invoice' ? (+shippingCost || 0) : 0;
        const grand = Math.max(0, sub - totalDisc + tax + lCost + sCost);
        return { 
            sub: +sub.toFixed(2), 
            discount: +totalDisc.toFixed(2), 
            tax: +tax.toFixed(2), 
            grand: +grand.toFixed(2) 
        };
    }, [items, shippingCost, laborCost, docType]);

    const fmt = (n) => new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', minimumFractionDigits: 2 }).format(n || 0);

    const submit = async () => {
        if (customerSalesRep) {
            saveSalesRep(customerSalesRep);
        }
        const finalCustomerName = (customerSearch || selectedCustomer?.displayName || selectedCustomer?.companyName || '').trim();
        if (!customerId && !finalCustomerName) {
            toast.error('Please enter customer name or select a customer');
            return;
        }

        if (items.length === 0) {
            toast.error('Please add at least one item using "+ Add Item"');
            return;
        }

        if (items.some((i) => !i.productName || !i.quantity)) {
            toast.error('All items need a name and quantity');
            return;
        }

        setIsSubmittingDoc(true);
        // After a successful save the document's PDF downloads and opens by itself. The tab is opened
        // right before the save request (still inside the click) and closed again if the save fails.
        let pdfTab = null;
        const startAutoPdf = (docId, type, savedDoc) => {
            const tab = pdfTab;
            pdfTab = null;
            if (docId) downloadAndOpenDocumentPdf({ docId, docType: type, savedDoc, queryClient, pdfTab: tab });
            else closePdfTab(tab);
        };
        try {
            // Strict Separation:
            // When editing an existing document, enforce the exact document category of the document being edited
            const isEditingQuotation = Boolean(editDocId && existingInvoice && (
                existingInvoice.documentType === 'quotation' ||
                existingInvoice.documentType === 'estimate' ||
                existingInvoice.quoteNumber ||
                existingInvoice.quotationCode
            ));

            const isInvoiceDoc = !isEditingQuotation && (editDocId || docType === 'invoice');

            if (isInvoiceDoc) {
                const invoicePayload = {
                    customerId: customerId || undefined,
                    customerName: finalCustomerName,
                    customerPhone: customerPhone || undefined,
                    customerEmail: customerEmail || undefined,
                    customerAddress: customerAddress || (selectedCustomer?.primaryAddress?.line1 ? `${selectedCustomer.primaryAddress.line1}${selectedCustomer.primaryAddress.city ? ', ' + selectedCustomer.primaryAddress.city : ''}` : undefined),
                    whatsappNum: customerWhatsapp || undefined,
                    vatNumber: customerVatNumber || undefined,
                    brNumber: customerBrNumber || undefined,
                    idNumber: customerIdNumber || undefined,
                    salesRep: (customerSalesRep || '').trim() || undefined,
                    customerSnapshot: {
                        name: finalCustomerName,
                        code: selectedCustomer?.customerCode,
                        taxRegistrationNumber: customerVatNumber || selectedCustomer?.taxRegistrationNumber,
                        contactName: finalCustomerName,
                        vatNumber: customerVatNumber || undefined,
                        brNumber: customerBrNumber || undefined,
                        idNumber: customerIdNumber || undefined,
                        whatsappNum: customerWhatsapp || undefined,
                        salesRep: (customerSalesRep || '').trim() || undefined,
                    },
                    invoiceType,
                    invoiceDate,
                    items: items.map((i) => {
                        const q = +i.quantity || 1;
                        const p = +i.unitPrice || 0;
                        const d = p > 0 ? Math.max(0, +i.discount || 0) : 0;
                        return {
                            productId: i.productId || undefined,
                            productCode: i.productCode || undefined,
                            productName: i.productName,
                            productTranslation: i.productTranslation || undefined,
                            description: i.description || undefined,
                            quantity: q,
                            unitOfMeasure: i.unitOfMeasure || undefined,
                            unitPrice: p,
                            discount: d,
                            discountAmount: +(d * q).toFixed(2),
                            taxRate: p > 0 ? (+i.taxRate || 0) : 0,
                            taxable: p > 0 ? i.taxable : false,
                        };
                    }),
                    shippingCost: +shippingCost || 0,
                    advancePercentage: showAdvance ? (+advancePercentage || 0) : 0,
                    advanceAmount: showAdvance ? (+advanceAmount || 0) : 0,
                    showAdvanceOnInvoice: showAdvance,
                    // Advance receipt link goes in the same SMS as the invoice link (SMS window after saving)
                    combineReceiptSms: true,
                    notes: notes || undefined,
                    remarks: remarks || undefined,
                    conditionOfPayments: conditionOfPayments || undefined,
                    completionOfWork: completionOfWork || undefined,
                    validityQuotation: validityQuotation || undefined,
                    warrantyCondition: warrantyCondition || undefined,
                    showWarranty: Boolean(showWarranty),
                    paymentInstructions: paymentInstructions || undefined,
                    status: existingInvoice?.status || 'approved',
                    // Vehicle & Workshop metadata (included only when enabled)
                    vehicleNo: includeVehicleDetails ? (vehicleNo.trim() || undefined) : undefined,
                    vehicleModel: includeVehicleDetails ? (vehicleModel.trim() || undefined) : undefined,
                    vehicleOwner: includeVehicleDetails ? (finalCustomerName || undefined) : undefined,
                    insuranceCompany: includeVehicleDetails ? (insuranceCompany.trim() || undefined) : undefined,
                    jobCaption: includeVehicleDetails ? (jobCaption.trim() || undefined) : undefined,
                    numberPlateImage: includeVehicleDetails ? (numberPlateImage || undefined) : undefined,
                    lorryBodyImage: includeVehicleDetails ? (lorryBodyImage || undefined) : undefined,
                    photos: includeVehicleDetails ? photos : [],
                };

                if (editDocId) {
                    if (user?.role !== 'admin') {
                        toast.error('Only administrators are authorized to edit invoices');
                        return;
                    }
                    pdfTab = openPdfTab('invoice');
                    const { data: res } = await api.put(`/invoices/${editDocId}`, {
                        ...invoicePayload,
                        customerId: customerId || '',
                        customerPhone: customerPhone || '',
                        customerEmail: customerEmail || '',
                        customerAddress: invoicePayload.customerAddress || '',
                        whatsappNum: customerWhatsapp || '',
                        vatNumber: customerVatNumber || '',
                        brNumber: customerBrNumber || '',
                        idNumber: customerIdNumber || '',
                    });
                    if (res?.data) {
                        queryClient.setQueryData(['invoice', editDocId], res);
                    }
                    await queryClient.invalidateQueries({ queryKey: ['invoice'] });
                    await queryClient.invalidateQueries({ queryKey: ['invoices'] });
                    await queryClient.invalidateQueries({ queryKey: ['invoicesAging'] });
                    clearFormDraft(draftKey);
                    setHasRestoredDraft(false);
                    toast.success(`Invoice ${existingInvoice?.invoiceNumber || ''} updated successfully!`);
                    const updatedInvoice = res?.data || existingInvoice;
                    startAutoPdf(editDocId, 'invoice', updatedInvoice);
                    setPostActionSms({
                        isOpen: true,
                        docId: editDocId,
                        docType: 'invoice',
                        doc: updatedInvoice,
                        advanceReceipt: res?.advanceReceipt || null,
                        actionTitle: `Invoice ${existingInvoice?.invoiceNumber || ''} Updated`,
                        defaultPhone: customerPhone || selectedCustomer?.primaryContact?.mobile || selectedCustomer?.primaryContact?.phone || selectedCustomer?.phone || customerWhatsapp || '', // customer phone first, WhatsApp last
                        onFinish: () => navigate(`/invoices/${editDocId}`)
                    });
                } else {
                    // With an advance, the "copy to the manager?" question comes first, so the PDF tab does not cover it
                    const managerSms = await askManagerBeforeSave(api, { method: 'post', url: '/invoices', data: invoicePayload });
                    if (managerSms === 'cancel') {
                        toast.error('Cancelled. Nothing was saved and no SMS was sent.');
                        return;
                    }
                    pdfTab = openPdfTab('invoice');
                    const result = await createMutation.mutateAsync({ ...invoicePayload, managerSms });
                    clearFormDraft(draftKey);
                    setHasRestoredDraft(false);
                    toast.success('Invoice created successfully!');
                    const createdInvoice = result.data;
                    startAutoPdf(createdInvoice._id, 'invoice', createdInvoice);
                    setPostActionSms({
                        isOpen: true,
                        docId: createdInvoice._id,
                        docType: 'invoice',
                        doc: createdInvoice,
                        advanceReceipt: result?.advanceReceipt || null,
                        actionTitle: `Invoice ${createdInvoice.invoiceNumber || ''} Created`,
                        defaultPhone: customerPhone || selectedCustomer?.primaryContact?.mobile || selectedCustomer?.primaryContact?.phone || selectedCustomer?.phone || customerWhatsapp || '', // customer phone first, WhatsApp last
                        onFinish: () => navigate(`/invoices/${createdInvoice._id}`)
                    });
                }
            } else {
                // Quotation or Estimate document
                const effectiveDocType = isEditingQuotation ? (existingInvoice.documentType || 'quotation') : (docType === 'estimate' ? 'estimate' : 'quotation');
                // Default terms are NOT changed here. They change only via the terms card's Save + confirm.

                const rawQuoteNumber = quoteNumber.trim() || existingInvoice?.quoteNumber || '';
                const paddedQuoteNumber = rawQuoteNumber ? rawQuoteNumber.replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m) : undefined;
                const quotePayload = {
                    documentType: effectiveDocType,
                    quoteNumber: paddedQuoteNumber,
                    customerId: customerId || undefined,
                    customerName: finalCustomerName,
                    vehicleOwner: finalCustomerName,
                    customerPhone: customerPhone || undefined,
                    customerEmail: customerEmail || undefined,
                    customerAddress: customerAddress || (selectedCustomer?.primaryAddress?.line1
                        ? `${selectedCustomer.primaryAddress.line1}${selectedCustomer.primaryAddress.city ? ', ' + selectedCustomer.primaryAddress.city : ''}`
                        : undefined),
                    whatsappNum: customerWhatsapp || undefined,
                    vatNumber: customerVatNumber || undefined,
                    brNumber: customerBrNumber || undefined,
                    idNumber: customerIdNumber || undefined,
                    salesRep: (customerSalesRep || '').trim() || undefined,
                    date: invoiceDate,
                    expiryDate: dueDate || undefined,
                    vehicleNo: vehicleNo || undefined,
                    vehicleModel: vehicleModel || undefined,
                    insuranceCompany: insuranceCompany || undefined,
                    jobCaption: jobCaption || undefined,
                    introducer: introducer || undefined,
                    introducerName: introducerName || undefined,
                    biller: biller || undefined,
                    billerName: billerName || undefined,
                    numberPlateImage: includeVehicleDetails ? (numberPlateImage || null) : null,
                    lorryBodyImage: includeVehicleDetails ? (lorryBodyImage || null) : null,
                    photos: includeVehicleDetails ? photos : [],
                    remarks: remarks || undefined,
                    conditionOfPayments: conditionOfPayments || undefined,
                    completionOfWork: completionOfWork || undefined,
                    validityQuotation: validityQuotation || undefined,
                    warrantyCondition: warrantyCondition || undefined,
                    showWarranty: Boolean(showWarranty),
                    laborCost: +laborCost || 0,
                    items: items.map((i) => {
                        const q = +i.quantity || 1;
                        const p = +i.unitPrice || 0;
                        const d = p > 0 ? Math.max(0, +i.discount || 0) : 0;
                        const lineSub = p < 0 ? +(q * p).toFixed(2) : +(q * p - q * d).toFixed(2);
                        return {
                            product: i.productId || undefined,
                            productName: i.productName,
                            productTranslation: i.productTranslation || undefined,
                            description: i.description || undefined,
                            quantity: q,
                            unitPrice: p,
                            discount: d,
                            subtotal: lineSub,
                        };
                    }),
                    totalAmount: totals.sub,
                    discount: totals.discount,
                    tax: totals.tax,
                    grandTotal: totals.grand,
                    advancePercentage: showAdvance ? (+advancePercentage || 0) : 0,
                    advanceAmount: showAdvance ? (+advanceAmount || 0) : 0,
                    balanceAmount: showAdvance ? Math.max(0, totals.grand - (+advanceAmount || 0)) : totals.grand,
                    // New quotation/estimate with an advance: the advance is saved as a payment receipt,
                    // and its link goes in the same SMS as the document link
                    ...(!editDocId && showAdvance && (+advanceAmount || 0) > 0 ? { recordAdvancePayment: true, combineReceiptSms: true } : {}),
                    notes: notes || undefined,
                    status: existingInvoice?.status || 'draft',
                };

                const docLabel = effectiveDocType === 'estimate' ? 'Estimate' : 'Quotation';
                if (editDocId) {
                    pdfTab = openPdfTab(effectiveDocType);
                    const { data: res } = await api.put(`/crm/quotations/${editDocId}`, {
                        ...quotePayload,
                        customerId: customerId || '',
                        customerPhone: customerPhone || '',
                        customerEmail: customerEmail || '',
                        customerAddress: quotePayload.customerAddress || '',
                        whatsappNum: customerWhatsapp || '',
                        vatNumber: customerVatNumber || '',
                        brNumber: customerBrNumber || '',
                        idNumber: customerIdNumber || '',
                    });
                    await queryClient.invalidateQueries({ queryKey: ['quotations'] });
                    await queryClient.invalidateQueries({ queryKey: ['quotation', editDocId] });
                    clearFormDraft(draftKey);
                    setHasRestoredDraft(false);
                    toast.success(`${docLabel} ${paddedQuoteNumber || existingInvoice?.quoteNumber || ''} updated successfully!`);
                    const updatedQuote = res?.data || { ...existingInvoice, ...quotePayload, _id: editDocId };
                    startAutoPdf(editDocId, effectiveDocType, updatedQuote);
                    setPostActionSms({
                        isOpen: true,
                        docId: editDocId,
                        docType: effectiveDocType,
                        doc: updatedQuote,
                        actionTitle: `${docLabel} Updated`,
                        defaultPhone: customerPhone || selectedCustomer?.primaryContact?.mobile || selectedCustomer?.primaryContact?.phone || selectedCustomer?.phone || customerWhatsapp || '', // customer phone first, WhatsApp last
                        onFinish: () => navigate(`/invoices?tab=${effectiveDocType === 'estimate' ? 'estimates' : 'quotations'}`)
                    });
                } else {
                    pdfTab = openPdfTab(effectiveDocType);
                    const { data: res } = await api.post('/crm/quotations', quotePayload);
                    clearFormDraft(draftKey);
                    setHasRestoredDraft(false);
                    toast.success(`${docLabel} created successfully!`);
                    const createdQuote = res?.data;
                    startAutoPdf(createdQuote?._id, effectiveDocType, createdQuote);
                    setPostActionSms({
                        isOpen: true,
                        docId: createdQuote?._id,
                        docType: effectiveDocType,
                        doc: createdQuote,
                        advanceReceipt: res?.advanceReceipt || null,
                        actionTitle: `${docLabel} Created`,
                        defaultPhone: customerPhone || selectedCustomer?.primaryContact?.mobile || selectedCustomer?.primaryContact?.phone || selectedCustomer?.phone || customerWhatsapp || '', // customer phone first, WhatsApp last
                        onFinish: () => navigate(`/invoices?tab=${effectiveDocType === 'estimate' ? 'estimates' : 'quotations'}`)
                    });
                }
            }
        } catch (err) {
            closePdfTab(pdfTab);
            toast.error(err.response?.data?.message || err.message || 'Failed to create document');
        } finally {
            setIsSubmittingDoc(false);
        }
    };

    const renderItemsCard = () => (
        <Card className="p-6">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-100 dark:border-slate-700/60">
                <div>
                    <h3 className="text-sm font-bold text-gray-800 dark:text-white flex items-center gap-2">
                        <span>{docType === 'invoice' ? 'Invoice Items' : `${docTypeLabel} Items`}</span>
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                            docType === 'estimate'
                                ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/70'
                                : docType === 'quotation'
                                ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/70 dark:text-blue-200 dark:border-blue-700/70'
                                : 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/70 dark:text-blue-200 dark:border-blue-700/70'
                        }`}>
                            {items.length} {items.length === 1 ? 'item' : 'items'}
                        </span>
                    </h3>
                    <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">
                        {docType === 'invoice'
                            ? 'Items added to this invoice. Click "+ Add Item" to add items one by one.'
                            : `Parts, materials & charge items added to this ${docTypeLower}. Click "+ Add Item" to add.`}
                    </p>
                </div>
                <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => {
                        setEditingIndex(null);
                        setModalItem(defaultItemState);
                        setIsAddItemModalOpen(true);
                    }}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-xs"
                    title="Press F2 anywhere to quickly add item"
                >
                    <Plus size={14} className="mr-1" />
                    <span>Add Item</span>
                    <kbd className="ml-1.5 px-1.5 py-0.5 bg-emerald-800/40 rounded text-[10px] font-mono border border-emerald-400/40 font-bold">
                        F2
                    </kbd>
                </Button>
            </div>

            {items.length === 0 ? null : (
                <div className="space-y-3">
                    {items.map((item, idx) => {
                        const q = +item.quantity || 0;
                        const p = +item.unitPrice || 0;
                        const d = p > 0 ? Math.max(0, +item.discount || 0) : 0;
                        const lGross = q * p;
                        const lDisc = (lGross > 0 && d > 0) ? Math.min(lGross, d * q) : 0;
                        const lTaxable = lGross > 0 ? Math.max(0, lGross - lDisc) : 0;
                        const lTax = (item.taxable && lGross > 0) ? lTaxable * (+item.taxRate || 0) / 100 : 0;
                        const lTot = lGross < 0 ? lGross : (lTaxable + lTax);
                        const isBeingEdited = editingIndex === idx;

                        return (
                            <div
                                key={idx}
                                className={`border rounded-xl p-4 transition ${
                                    isBeingEdited
                                        ? 'border-emerald-500 bg-emerald-50/30 dark:bg-emerald-950/30 ring-1 ring-emerald-500'
                                        : 'border-gray-200 dark:border-slate-700/80 bg-white dark:bg-[#16253b] hover:border-gray-300 dark:hover:border-slate-600 hover:shadow-xs'
                                }`}
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-start gap-3 flex-1 min-w-0">
                                        <span className={`w-7 h-7 rounded-full font-bold text-xs flex items-center justify-center flex-shrink-0 mt-0.5 border ${
                                            isBeingEdited
                                                ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                                                : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/80 dark:text-blue-200 dark:border-blue-700/70'
                                        }`}>
                                            {idx + 1}
                                        </span>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <span className="text-xs font-bold text-gray-500 dark:text-slate-400 uppercase tracking-wide">
                                                    Item #{idx + 1}
                                                </span>
                                                <h4 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                                                    {item.productName}
                                                </h4>
                                                {item.productTranslation && (
                                                    <span className="text-xs text-gray-500 dark:text-slate-300 bg-gray-100 dark:bg-slate-800 px-2 py-0.5 rounded font-sans">
                                                        {item.productTranslation}
                                                    </span>
                                                )}
                                                {item.productCode && (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-bold bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shadow-2xs">
                                                        <Barcode size={12} className="text-indigo-600 dark:text-indigo-400" />
                                                        {item.productCode}
                                                    </span>
                                                )}
                                                {(() => {
                                                    // Description edited for this document only (catalog product unchanged)
                                                    if (!item.productId) return null;
                                                    const catalogProd = productsData?.data?.find((p) => String(p._id) === String(item.productId));
                                                    if (!catalogProd) return null;
                                                    if ((item.description || '').trim() === (catalogProd.description || '').trim()) return null;
                                                    return (
                                                        <span
                                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-700"
                                                            title={`Description changed for this ${docTypeLower} only. The product's catalog description is unchanged.`}
                                                        >
                                                            <Edit3 size={11} className="text-amber-700 dark:text-amber-400" />
                                                            Modified
                                                        </span>
                                                    );
                                                })()}
                                            </div>

                                            {item.description && (
                                                <p className="text-xs text-gray-600 dark:text-slate-300 mt-1 whitespace-pre-wrap break-words bg-gray-50 dark:bg-slate-900/60 p-2 rounded border border-gray-100 dark:border-slate-800 max-h-[22.5em] overflow-y-auto">
                                                    {item.description}
                                                </p>
                                            )}

                                            <div className="flex items-center gap-3 sm:gap-4 mt-2 text-xs text-gray-500 dark:text-slate-400 flex-wrap">
                                                <span>
                                                    Qty: <strong className="text-gray-800 dark:text-slate-200 font-mono">{item.quantity}</strong> {item.unitOfMeasure || 'pcs'}
                                                </span>
                                                <span>•</span>
                                                <span>
                                                    Unit Price: <strong className="text-gray-800 dark:text-slate-200 font-mono">{fmt(item.unitPrice)}</strong>
                                                </span>
                                                {d > 0 && (
                                                    <>
                                                        <span>•</span>
                                                        <span className="text-red-600 dark:text-red-400 font-mono">
                                                            Disc: -{fmt(lDisc)}
                                                        </span>
                                                    </>
                                                )}
                                                {+item.taxRate > 0 && (
                                                    <>
                                                        <span>•</span>
                                                        <span>Tax: {item.taxRate}%</span>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex flex-col items-end gap-2 flex-shrink-0">
                                        <div className="text-right">
                                            <span className="text-xs text-gray-400 dark:text-slate-500 block">Total</span>
                                            <span className={`text-base font-bold font-mono ${lTot < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-gray-900 dark:text-white'}`}>
                                                {lTot < 0 ? `-LKR ${Math.abs(lTot).toLocaleString(undefined, { minimumFractionDigits: 2 })}` : fmt(lTot)}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-1">
                                            {(item.productId || item.product) && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleOpenMasterProductModal(item)}
                                                    className="p-1.5 text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded text-xs flex items-center gap-1 font-medium transition cursor-pointer"
                                                    title="Edit master product in catalog"
                                                >
                                                    <Package size={14} />
                                                    <span className="hidden sm:inline">Edit Product</span>
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => handleEditItem(idx)}
                                                className={`p-1.5 rounded text-xs flex items-center gap-1 font-medium transition ${
                                                    isBeingEdited
                                                        ? 'bg-emerald-100 text-emerald-700'
                                                        : 'text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/50'
                                                }`}
                                                title="Edit item"
                                            >
                                                <Edit2 size={14} />
                                                <span className="hidden sm:inline">Edit</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveItem(idx)}
                                                className="p-1.5 text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/50 rounded text-xs flex items-center gap-1 font-medium transition"
                                                title="Remove item"
                                            >
                                                <Trash2 size={14} />
                                                <span className="hidden sm:inline">Remove</span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </Card>
    );

    return (
        <div>
            <PageHeader
                title={
                    existingInvoice
                        ? (docType === 'estimate'
                            ? `Edit Estimate #${(existingInvoice.quoteNumber || '').replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m)}`
                            : docType === 'quotation'
                            ? `Edit Quotation #${(existingInvoice.quoteNumber || '').replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m)}`
                            : existingInvoice.invoiceType === 'proforma'
                            ? `Edit Proforma Invoice #${(existingInvoice.invoiceNumber || '').replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m)}`
                            : `Edit Invoice #${(existingInvoice.invoiceNumber || '').replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m)}`)
                        : (docType === 'estimate' ? 'Add Estimate' : docType === 'quotation' ? 'Add Quotation' : 'Add Invoice')
                }
                description={
                    existingInvoice
                        ? (docType === 'estimate'
                            ? 'Update vehicle repair cost estimate details'
                            : docType === 'quotation'
                            ? 'Update quotation details and pricing'
                            : existingInvoice.invoiceType === 'proforma'
                            ? 'Update proforma invoice details'
                            : 'Update existing commercial invoice details')
                        : (docType === 'estimate'
                            ? 'Create a detailed repair/production cost estimate for vehicle body works'
                            : docType === 'quotation'
                            ? 'Create an official price quotation for client approval'
                            : 'Create an invoice directly (services, custom sales, or walk-in customers)')
                }
                actions={
                    <div className="flex items-center gap-2">
                        {(hasRestoredDraft || items.length > 0 || customerSearch || vehicleNo) && (
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={handleDiscardDraft}
                                className="text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30 border-red-200 dark:border-red-900/50"
                                title="Discard unsaved changes and start fresh"
                            >
                                <Trash2 size={15} className="mr-1" /> Clear Draft
                            </Button>
                        )}
                        <Button
                            variant="outline"
                            onClick={() => navigate(docType === 'invoice' ? '/invoices' : `/invoices?tab=${docType === 'estimate' ? 'estimates' : 'quotations'}`)}
                        >
                            <ArrowLeft size={16} className="mr-1.5" /> Back
                        </Button>
                    </div>
                }
            />

            {/* Auto-recovered draft notification banner */}
            {hasRestoredDraft && (
                <div className="mb-4 p-3.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-700/60 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200 shadow-xs animate-fade-in">
                    <div className="flex items-center gap-2.5">
                        <span className="text-base">📝</span>
                        <div>
                            <span className="font-bold">Unsaved Draft Recovered:</span> Your previously typed details (from {formatDraftTime(draftSavedTime)}) have been restored automatically so you don't lose any work.
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={handleDiscardDraft}
                            className="px-3 py-1 bg-white dark:bg-slate-800 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/40 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/30 font-bold transition shadow-2xs"
                        >
                            Discard &amp; Start Blank
                        </button>
                        <button
                            type="button"
                            onClick={() => setHasRestoredDraft(false)}
                            className="p-1 text-amber-700 hover:text-amber-900 dark:text-amber-300 rounded"
                            title="Dismiss notification"
                        >
                            ✕
                        </button>
                    </div>
                </div>
            )}

            {/* Document Type Switcher Banner & Inline Date/Type Controls */}
            <div className="bg-white dark:bg-[#111F33] p-3.5 sm:p-4 rounded-2xl border border-gray-200/90 dark:border-slate-700/80 shadow-xs mb-6 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 sm:gap-4">
                <div className="flex items-center gap-2">
                    {editDocId ? (
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-gray-500 dark:text-slate-400 uppercase tracking-wider">Document:</span>
                            <div className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 border shadow-2xs ${
                                docType === 'estimate'
                                    ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                                    : docType === 'quotation'
                                    ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30'
                                    : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                            }`}>
                                {docType === 'estimate' ? <ClipboardList size={15} /> : docType === 'quotation' ? <FileText size={15} /> : <Receipt size={15} />}
                                <span>{docType === 'estimate' ? 'Estimate' : docType === 'quotation' ? 'Quotation' : (existingInvoice?.invoiceType === 'proforma' ? 'Proforma Invoice' : 'Commercial Invoice')}</span>
                            </div>
                        </div>
                    ) : (
                        <>
                            <span className="text-xs font-bold text-gray-500 dark:text-slate-400 uppercase tracking-wider hidden sm:inline">Type:</span>
                            <div className="inline-flex p-1 bg-gray-100 dark:bg-slate-800/80 rounded-xl border border-gray-200/80 dark:border-slate-700 w-full sm:w-auto">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setDocType('invoice');
                                        setSearchParams(prev => { const n = new URLSearchParams(prev); n.set('type', 'invoice'); return n; });
                                    }}
                                    className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                                        docType === 'invoice'
                                            ? 'bg-blue-600 text-white shadow-sm dark:bg-blue-600 dark:text-white'
                                            : 'text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/50 dark:hover:bg-slate-700/50'
                                    }`}
                                >
                                    <Receipt size={14} />
                                    Invoice
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setDocType('quotation');
                                        setSearchParams(prev => { const n = new URLSearchParams(prev); n.set('type', 'quotation'); return n; });
                                        if (!isTermsModified) {
                                            const t = getSavedTerms('quotation');
                                            setRemarks(t.remarks);
                                            setConditionOfPayments(t.conditionOfPayments);
                                            setCompletionOfWork(t.completionOfWork);
                                            setValidityQuotation(t.validityQuotation);
                                            setWarrantyCondition(t.warrantyCondition);
                                            setInitialTerms(t);
                                        }
                                    }}
                                    className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                                        docType === 'quotation'
                                            ? 'bg-blue-600 text-white shadow-sm dark:bg-blue-600 dark:text-white'
                                            : 'text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/50 dark:hover:bg-slate-700/50'
                                    }`}
                                >
                                    <FileText size={14} />
                                    Quotation
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setDocType('estimate');
                                        setSearchParams(prev => { const n = new URLSearchParams(prev); n.set('type', 'estimate'); return n; });
                                        if (!isTermsModified) {
                                            const t = getSavedTerms('estimate');
                                            setRemarks(t.remarks);
                                            setConditionOfPayments(t.conditionOfPayments);
                                            setCompletionOfWork(t.completionOfWork);
                                            setValidityQuotation(t.validityQuotation);
                                            setWarrantyCondition(t.warrantyCondition);
                                            setInitialTerms(t);
                                        }
                                    }}
                                    className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
                                        docType === 'estimate'
                                            ? 'bg-amber-600 text-white shadow-sm dark:bg-amber-600 dark:text-white'
                                            : 'text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/50 dark:hover:bg-slate-700/50'
                                    }`}
                                >
                                    <ClipboardList size={14} />
                                    Estimate
                                </button>
                            </div>
                        </>
                    )}
                </div>

                {/* Auto-Generated or Existing Document ID Display */}
                <div className="flex flex-wrap items-center gap-2 bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200/90 dark:border-blue-800/60 px-3.5 py-1.5 rounded-xl shadow-2xs">
                    <div className="flex flex-col">
                        <span className="text-[10px] font-bold text-blue-700 dark:text-blue-300 uppercase tracking-wider leading-none">
                            {existingInvoice
                                ? (docType === 'estimate'
                                    ? 'Editing Estimate'
                                    : docType === 'quotation'
                                    ? 'Editing Quotation'
                                    : existingInvoice.invoiceType === 'proforma'
                                    ? 'Editing Proforma Invoice'
                                    : 'Editing Invoice')
                                : docType === 'invoice'
                                ? (invoiceType === 'proforma' ? 'Proforma ID' : 'Invoice ID')
                                : docType === 'estimate'
                                ? 'Estimate ID'
                                : 'Quotation ID'}
                        </span>
                        <span className="font-mono font-bold text-xs text-blue-950 dark:text-blue-100 mt-0.5">
                            {existingInvoice
                                ? ((existingInvoice.quoteNumber || existingInvoice.invoiceNumber || '').replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m))
                                : (docType !== 'invoice' && quoteNumber.trim()
                                    ? quoteNumber.replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m)
                                    : (autoGeneratedDocId ? autoGeneratedDocId.replace(/(\d+)$/, (m) => m.length < 5 ? m.padStart(5, '0') : m) : 'Generating...'))}
                        </span>
                    </div>
                    {existingInvoice && (() => {
                        const h = getDocumentEditHistory(existingInvoice);
                        return h.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1 border-l border-blue-200 dark:border-blue-800 pl-2">
                                <span className="text-[10px] font-black text-red-600 dark:text-red-400 bg-red-100/90 dark:bg-red-950/60 border border-red-300 dark:border-red-800 px-1.5 py-0.5 rounded font-mono">
                                    {formatEditItem(h[h.length - 1], h.length)}
                                </span>
                            </div>
                        ) : null;
                    })()}
                </div>

                {/* Inline Invoice / Quote Date & Expiry / Type Controls */}
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5">
                    {/* Vehicle & Photo details button (placed to the LEFT side of Date, highly visible) */}
                    <button
                        type="button"
                        onClick={() => setIsVehicleModalOpen(true)}
                        className={`flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xs select-none active:scale-95 ${
                            vehicleNo || vehicleModel || insuranceCompany || jobCaption || numberPlateImage || lorryBodyImage || (photos && photos.length > 0)
                                ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-500/20 border border-blue-700'
                                : 'bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-blue-700 dark:text-blue-300 border-2 border-blue-400 dark:border-blue-700 shadow-2xs'
                        }`}
                        title="Add or Edit Vehicle & Photo Details"
                    >
                        <div className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                            vehicleNo || vehicleModel || insuranceCompany || jobCaption || numberPlateImage || lorryBodyImage || (photos && photos.length > 0)
                                ? 'bg-white/20 text-white'
                                : 'bg-blue-600 text-white shadow-2xs'
                        }`}>
                            <Truck size={12} />
                        </div>
                        <span className="whitespace-nowrap font-semibold">
                            {vehicleNo ? vehicleNo : '+ Vehicle & Photos'}
                        </span>
                        {((numberPlateImage ? 1 : 0) + (lorryBodyImage ? 1 : 0) + (photos?.length || 0)) > 0 && (
                            <span className={`text-[10px] font-black px-1.5 py-0.2 rounded-full ${
                                vehicleNo
                                    ? 'bg-amber-400 text-slate-900'
                                    : 'bg-blue-600 text-white'
                            }`}>
                                {(numberPlateImage ? 1 : 0) + (lorryBodyImage ? 1 : 0) + (photos?.length || 0)}
                            </span>
                        )}
                    </button>

                    <div className="flex items-center gap-2 bg-gray-50 dark:bg-slate-800/80 hover:bg-gray-100/80 dark:hover:bg-slate-700/80 transition-colors px-3 py-1.5 rounded-xl border border-gray-200/80 dark:border-slate-700">
                        <label className="text-xs font-bold text-gray-500 dark:text-slate-400 whitespace-nowrap">
                            {docType === 'invoice' ? 'Invoice Date:' : docType === 'quotation' ? 'Quote Date:' : 'Estimate Date:'}
                        </label>
                        <input
                            type="date"
                            value={invoiceDate}
                            onChange={(e) => setInvoiceDate(e.target.value)}
                            className="bg-transparent border-0 text-xs font-semibold text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-0 p-0 cursor-pointer"
                        />
                    </div>

                    <div className="flex items-center gap-2 bg-gray-50 dark:bg-slate-800/80 hover:bg-gray-100/80 dark:hover:bg-slate-700/80 transition-colors px-3 py-1.5 rounded-xl border border-gray-200/80 dark:border-slate-700">
                        <label className="text-xs font-bold text-gray-500 dark:text-slate-400 whitespace-nowrap">Sales Person:</label>
                        <input
                            type="text"
                            list="sales-person-suggestions"
                            value={customerSalesRep ?? ''}
                            onChange={(e) => setCustomerSalesRep(e.target.value)}
                            onBlur={(e) => {
                                if (e.target.value?.trim()) saveSalesRep(e.target.value.trim());
                            }}
                            placeholder="Sales Person"
                            className="bg-transparent border-0 text-xs font-semibold text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-0 p-0 cursor-text w-36"
                        />
                        <datalist id="sales-person-suggestions">
                            {salesRepOptions.map((opt) => (
                                <option key={opt.value} value={opt.value} />
                            ))}
                        </datalist>
                    </div>

                    {docType !== 'invoice' && (
                        <div className="flex items-center gap-2 bg-gray-50 dark:bg-slate-800/80 hover:bg-gray-100/80 dark:hover:bg-slate-700/80 transition-colors px-3 py-1.5 rounded-xl border border-gray-200/80 dark:border-slate-700">
                            <label className="text-xs font-bold text-gray-500 dark:text-slate-400 whitespace-nowrap">
                                Valid Until:
                            </label>
                            <input
                                type="date"
                                value={dueDate}
                                onChange={(e) => setDueDate(e.target.value)}
                                className="bg-transparent border-0 text-xs font-semibold text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-0 p-0 cursor-pointer"
                            />
                        </div>
                    )}

                    {docType === 'invoice' && (
                        <div className="flex items-center gap-2 bg-gray-50 dark:bg-slate-800/80 hover:bg-gray-100/80 dark:hover:bg-slate-700/80 transition-colors px-3 py-1.5 rounded-xl border border-gray-200/80 dark:border-slate-700">
                            <label className="text-xs font-bold text-gray-500 dark:text-slate-400 whitespace-nowrap">Type:</label>
                            <select
                                value={invoiceType}
                                onChange={(e) => setInvoiceType(e.target.value)}
                                className="bg-transparent border-0 text-xs font-semibold text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-0 p-0 cursor-pointer pr-2 [&>option]:bg-white [&>option]:dark:bg-slate-900 [&>option]:text-gray-900 [&>option]:dark:text-white"
                            >
                                <option value="standard">Standard</option>
                                <option value="proforma">Proforma</option>
                                <option value="service">Service</option>
                            </select>
                        </div>
                    )}
                </div>
            </div>

            {/* Main Form Body Grid (Left 2 cols: Document Content | Right 1 col: Customer Details & Summary) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
                {/* Left Column: Main Form & Document Cards */}
                <div className="lg:col-span-2 space-y-6">
                    {docType === 'invoice' ? (
                        <>
                            {/* Invoice Items Card */}
                            {renderItemsCard()}

                            {/* Invoice Notes & Terms Card */}
                            <Card className="p-6">
                                <h3 className="text-sm font-semibold text-gray-700 dark:text-slate-200 mb-4">Notes & Terms</h3>
                                <div className="space-y-4">
                                    <Textarea
                                        label="Invoice Notes"
                                        rows={2}
                                        value={notes}
                                        onChange={(e) => setNotes(e.target.value)}
                                        placeholder="Optional notes for this invoice..."
                                    />
                                    <Textarea
                                        label="Payment Instructions"
                                        rows={2}
                                        value={paymentInstructions}
                                        onChange={(e) => setPaymentInstructions(e.target.value)}
                                        placeholder="Bank transfer instructions or payment details..."
                                    />
                                    <WarrantyField
                                        enabled={showWarranty}
                                        onEnabledChange={(on) => { warrantyTouchedRef.current = true; setShowWarranty(on); }}
                                        value={warrantyCondition}
                                        onChange={(text) => { warrantyTouchedRef.current = true; warrantyPrefilledRef.current = false; setWarrantyHint(''); setWarrantyCondition(text); }}
                                        docLabel="Invoice"
                                        hint={warrantyHint}
                                    />
                                </div>
                            </Card>
                        </>
                    ) : (
                        <>
                            {/* PARTS & LABOUR CHARGES (Items Card) */}
                            {renderItemsCard()}

                            {/* DOCUMENT TERMS & CONDITIONS Card (Always Visible) */}
                            <div className="bg-slate-50 dark:bg-[#111F33] rounded-2xl border border-gray-200/90 dark:border-slate-700/80 shadow-xs transition-all overflow-hidden">
                                <div className="p-4 sm:p-5 pb-3 flex flex-wrap items-center justify-between gap-2 border-b border-gray-200/60 dark:border-slate-700/60">
                                    <div className="flex items-center gap-2.5">
                                        <div className="w-7 h-7 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center flex-shrink-0">
                                            <FileText size={15} />
                                        </div>
                                        <div>
                                            <span className="text-xs font-black text-slate-800 dark:text-white uppercase tracking-wide">
                                                Document Terms &amp; Conditions
                                            </span>
                                            <p className="text-[11px] text-gray-500 dark:text-slate-400 mt-0.5">
                                                Customize remarks, payment condition, validity &amp; warranty
                                            </p>
                                        </div>
                                    </div>

                                    {/* Appears ONLY when Terms & Conditions are modified */}
                                    {isTermsModified && (
                                        <div className="flex items-center gap-2 animate-in fade-in">
                                            <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-100/90 dark:bg-amber-950/60 px-2 py-0.5 rounded-md flex items-center gap-1 border border-amber-200 dark:border-amber-800">
                                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                                                Modified
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setRemarks(initialTerms.remarks);
                                                    setConditionOfPayments(initialTerms.conditionOfPayments);
                                                    setCompletionOfWork(initialTerms.completionOfWork);
                                                    setValidityQuotation(initialTerms.validityQuotation);
                                                    setWarrantyCondition(initialTerms.warrantyCondition);
                                                    toast('Terms changes reverted', { icon: '↩️' });
                                                }}
                                                className="px-2.5 py-1 text-xs font-medium text-gray-600 dark:text-slate-300 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/60 dark:hover:bg-slate-800 rounded-lg transition"
                                            >
                                                Cancel
                                            </button>
                                            <Button
                                                type="button"
                                                variant="primary"
                                                size="sm"
                                                onClick={() => setIsConfirmTermsModalOpen(true)}
                                                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs px-3 py-1.5"
                                            >
                                                <Save size={13} className="mr-1" />
                                                Save as Default
                                            </Button>
                                        </div>
                                    )}
                                </div>

                                <div className="p-4 sm:p-5 space-y-4">
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        <div>
                                            <label className="flex items-center gap-2 text-xs font-bold text-gray-600 dark:text-slate-300 uppercase mb-1">
                                                Remarks
                                                {renderTermModifiedTag('remarks', remarks)}
                                            </label>
                                            <textarea
                                                rows={2}
                                                className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-slate-900 text-gray-900 dark:text-white focus:ring-1 focus:ring-primary-500 outline-none"
                                                placeholder="Remarks to appear under line items..."
                                                value={remarks}
                                                onChange={(e) => setRemarks(e.target.value)}
                                            />
                                        </div>

                                        <div>
                                            <label className="flex items-center gap-2 text-xs font-bold text-gray-600 dark:text-slate-300 uppercase mb-1">
                                                Condition of Payments
                                                {renderTermModifiedTag('conditionOfPayments', conditionOfPayments)}
                                            </label>
                                            <textarea
                                                rows={2}
                                                className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-slate-900 text-gray-900 dark:text-white focus:ring-1 focus:ring-primary-500 outline-none"
                                                placeholder="e.g. a). 0% Advance Payment with the firm Order.&#10;b). Balance Payment on Completion of Work"
                                                value={conditionOfPayments}
                                                onChange={(e) => setConditionOfPayments(e.target.value)}
                                            />
                                        </div>

                                        <div>
                                            <label className="flex items-center gap-2 text-xs font-bold text-gray-600 dark:text-slate-300 uppercase mb-1">
                                                Completion of Work
                                                {renderTermModifiedTag('completionOfWork', completionOfWork)}
                                            </label>
                                            <input
                                                type="text"
                                                className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-slate-900 text-gray-900 dark:text-white focus:ring-1 focus:ring-primary-500 outline-none"
                                                placeholder="e.g. 4 to 6 working Days after the Order Confirmation."
                                                value={completionOfWork}
                                                onChange={(e) => setCompletionOfWork(e.target.value)}
                                            />
                                        </div>

                                        <div>
                                            <label className="flex items-center gap-2 text-xs font-bold text-gray-600 dark:text-slate-300 uppercase mb-1">
                                                Validity ({docTypeLabel})
                                                {renderTermModifiedTag('validityQuotation', validityQuotation)}
                                            </label>
                                            <input
                                                type="text"
                                                className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-xs bg-white dark:bg-slate-900 text-gray-900 dark:text-white focus:ring-1 focus:ring-primary-500 outline-none"
                                                placeholder="e.g. 30 Working Days From the Issued Date.."
                                                value={validityQuotation}
                                                onChange={(e) => setValidityQuotation(e.target.value)}
                                            />
                                        </div>

                                        <WarrantyField
                                            enabled={showWarranty}
                                            onEnabledChange={(on) => { warrantyTouchedRef.current = true; setShowWarranty(on); }}
                                            value={warrantyCondition}
                                            onChange={(text) => { warrantyTouchedRef.current = true; warrantyPrefilledRef.current = false; setWarrantyHint(''); setWarrantyCondition(text); }}
                                            docLabel={docTypeLabel}
                                            modifiedTag={renderTermModifiedTag('warrantyCondition', warrantyCondition)}
                                            hint={warrantyHint}
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* 5. Workshop Notes Card */}
                            <Card className="p-6">
                                <h3 className="text-sm font-semibold text-gray-700 dark:text-slate-200 mb-4">Notes &amp; Internal Reference</h3>
                                <Textarea
                                    rows={4}
                                    value={notes}
                                    onChange={(e) => setNotes(e.target.value)}
                                    placeholder={`Special notes, internal references or details for this ${docTypeLower}...`}
                                />
                            </Card>
                        </>
                    )}
                </div>

                {/* Right Column: Customer Details (Top) & Summary (Bottom, Sticky) */}
                <div className="lg:col-span-1 space-y-4">
                    {/* Customer Details Box placed directly ABOVE Summary */}
                    <Card className="p-3.5 border-blue-100 dark:border-slate-700/80 shadow-sm">
                        <div className="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-slate-700/60 mb-2.5">
                            <div className="flex items-center gap-1.5">
                                <div className="w-6 h-6 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center font-bold">
                                    <User size={13} />
                                </div>
                                <div>
                                    <h3 className="text-xs font-bold text-gray-900 dark:text-white leading-tight">Customer Details</h3>
                                    <p className="text-[10px] text-gray-400 dark:text-slate-400">Selected client profile</p>
                                </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                                {selectedCustomer ? (
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 flex items-center gap-0.5">
                                        <CheckCircle2 size={10} /> {selectedCustomer.customerCode || 'Registered'}
                                    </span>
                                ) : customerSearch.trim() ? (
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                        Manual Customer
                                    </span>
                                ) : null}
                                <button
                                    type="button"
                                    onClick={openCustomerModal}
                                    className="text-[11px] font-bold text-white bg-blue-600 hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500 px-2.5 py-1 rounded-lg transition inline-flex items-center gap-1 shadow-xs cursor-pointer"
                                    title="Add / Select Customer"
                                >
                                    <UserPlus size={12} className="text-white" />
                                    <span>+ Add Customer</span>
                                </button>
                            </div>
                        </div>

                        {selectedCustomer || customerSearch.trim() ? (
                            <div className="space-y-1.5 text-[11px]">
                                <div>
                                    <span className="text-gray-400 dark:text-slate-400 block text-[9px] uppercase font-bold tracking-wider">Customer Name</span>
                                    <p className="font-bold text-gray-900 dark:text-white text-xs truncate">
                                        {selectedCustomer?.displayName || selectedCustomer?.companyName || customerSearch}
                                    </p>
                                    {selectedCustomer?.legalName && selectedCustomer.legalName !== selectedCustomer.displayName && (
                                        <p className="text-[10px] text-gray-500 dark:text-slate-400 truncate">{selectedCustomer.legalName}</p>
                                    )}
                                </div>

                                {(customerPhone || selectedCustomer?.primaryContact?.phone || selectedCustomer?.billingAddress?.phone) && (
                                    <div className="flex items-center gap-1.5 text-gray-700 dark:text-slate-300">
                                        <Phone size={11} className="text-blue-500 shrink-0" />
                                        <span className="font-semibold font-mono text-xs">
                                            {customerPhone || selectedCustomer?.primaryContact?.phone || selectedCustomer?.billingAddress?.phone}
                                        </span>
                                    </div>
                                )}

                                {(customerWhatsapp || selectedCustomer?.primaryContact?.mobile) && (
                                    <div className="flex items-center gap-1.5 text-gray-700 dark:text-slate-300">
                                        <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold shrink-0">WA:</span>
                                        <span className="font-semibold font-mono text-xs">
                                            {customerWhatsapp || selectedCustomer?.primaryContact?.mobile}
                                        </span>
                                    </div>
                                )}

                                {(customerEmail || selectedCustomer?.primaryContact?.email) && (
                                    <div className="flex items-center gap-1.5 text-gray-700 dark:text-slate-300">
                                        <Mail size={11} className="text-blue-500 shrink-0" />
                                        <span className="truncate text-[10px]">{customerEmail || selectedCustomer?.primaryContact?.email}</span>
                                    </div>
                                )}

                                {(customerVatNumber || selectedCustomer?.taxRegistrationNumber || customerBrNumber || selectedCustomer?.businessRegistrationNumber) && (
                                    <div className="flex flex-wrap gap-2 text-[10px] text-gray-600 dark:text-slate-400 pt-0.5">
                                        {(customerVatNumber || selectedCustomer?.taxRegistrationNumber) && (
                                            <span>VAT: <strong className="font-mono text-gray-800 dark:text-slate-200">{customerVatNumber || selectedCustomer?.taxRegistrationNumber}</strong></span>
                                        )}
                                        {(customerBrNumber || selectedCustomer?.businessRegistrationNumber) && (
                                            <span>BR: <strong className="font-mono text-gray-800 dark:text-slate-200">{customerBrNumber || selectedCustomer?.businessRegistrationNumber}</strong></span>
                                        )}
                                    </div>
                                )}

                                {(customerIdNumber || selectedCustomer?.idNumber) && (
                                    <div className="text-[10px] text-gray-600 dark:text-slate-400">
                                        ID: <strong className="font-mono text-gray-800 dark:text-slate-200">{customerIdNumber || selectedCustomer?.idNumber}</strong>
                                    </div>
                                )}

                                {(customerAddress || selectedCustomer?.primaryAddress?.line1 || selectedCustomer?.billingAddress?.line1) && (
                                    <div className="flex items-start gap-1.5 text-gray-600 dark:text-slate-400 text-[10px]">
                                        <MapPin size={11} className="text-blue-500 shrink-0 mt-0.5" />
                                        <span className="truncate">
                                            {customerAddress || [
                                                selectedCustomer?.primaryAddress?.line1 || selectedCustomer?.billingAddress?.line1,
                                                selectedCustomer?.primaryAddress?.city || selectedCustomer?.billingAddress?.city
                                            ].filter(Boolean).join(', ')}
                                        </span>
                                    </div>
                                )}

                                {selectedCustomer?.paymentTerms && (
                                    <div className="pt-1.5 border-t border-gray-100 dark:border-slate-700/60 flex items-center justify-between text-[10px]">
                                        <span className="text-gray-500 dark:text-slate-400">Payment Terms:</span>
                                        <span className="font-bold text-gray-800 dark:text-slate-200 uppercase">
                                            {selectedCustomer.paymentTerms.type || 'Cash'}
                                            {selectedCustomer.paymentTerms.creditDays ? ` (${selectedCustomer.paymentTerms.creditDays}d)` : ''}
                                        </span>
                                    </div>
                                )}

                                {selectedCustomer?.currentBalance !== undefined && (
                                    <div className="flex items-center justify-between text-[10px]">
                                        <span className="text-gray-500 dark:text-slate-400">Outstanding:</span>
                                        <span className={`font-bold ${selectedCustomer.currentBalance > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                            {fmt(selectedCustomer.currentBalance)}
                                        </span>
                                    </div>
                                )}

                                <div className="pt-1.5 border-t border-gray-100 dark:border-slate-700/60 flex gap-1.5">
                                    <button
                                        type="button"
                                        onClick={openEditCurrentCustomer}
                                        className="text-center text-[10px] text-amber-700 dark:text-amber-300 hover:text-amber-900 dark:hover:text-amber-200 px-2 py-0.5 bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/50 rounded font-semibold transition"
                                        title="Edit this customer's name, phone, address and other details"
                                    >
                                        Edit
                                    </button>
                                    <button
                                        type="button"
                                        onClick={openCustomerModal}
                                        className="flex-1 text-center text-[10px] text-blue-600 dark:text-blue-300 hover:text-blue-800 dark:hover:text-blue-200 py-0.5 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/50 rounded font-semibold transition"
                                    >
                                        + Change / New
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelectedCustomer(null);
                                            setCustomerId('');
                                            setCustomerSearch('');
                                            setCustomerPhone('');
                                            setCustomerEmail('');
                                            setCustomerAddress('');
                                            setCustomerWhatsapp('');
                                            setCustomerVatNumber('');
                                            setCustomerBrNumber('');
                                            setCustomerIdNumber('');
                                            setCustomerSalesRep('');
                                        }}
                                        className="text-center text-[10px] text-gray-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 px-2 py-0.5 border border-dashed border-gray-200 dark:border-slate-700 hover:border-red-200 dark:hover:border-red-800 rounded transition"
                                    >
                                        Clear
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div
                                onClick={openCustomerModal}
                                className="text-center py-3 px-2 bg-gray-50/80 dark:bg-slate-800/40 rounded-lg border border-dashed border-gray-200 dark:border-slate-700 cursor-pointer hover:bg-gray-100/80 dark:hover:bg-slate-800/70 transition"
                                title="Click to select or create customer"
                            >
                                <User size={18} className="mx-auto text-gray-400 dark:text-slate-500 mb-0.5" />
                                <p className="text-[11px] font-semibold text-gray-500 dark:text-slate-400">No Customer Selected</p>
                            </div>
                        )}
                    </Card>

                    {/* Vehicle & Photo Information Card (Right column) */}
                    {(vehicleNo || vehicleModel || insuranceCompany || jobCaption || numberPlateImage || lorryBodyImage || (photos && photos.length > 0)) ? (
                        <Card className="p-3.5 border-blue-100 dark:border-slate-700/80 shadow-sm">
                            <div className="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-slate-700/60 mb-2.5">
                                <div className="flex items-center gap-1.5">
                                    <div className="w-6 h-6 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center font-bold">
                                        <Truck size={13} />
                                    </div>
                                    <div>
                                        <h3 className="text-xs font-bold text-gray-900 dark:text-white leading-tight">Vehicle Details</h3>
                                        <p className="text-[10px] text-gray-400 dark:text-slate-400">Attached vehicle &amp; photos</p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => setIsVehicleModalOpen(true)}
                                        className="text-[10px] font-bold text-blue-600 dark:text-blue-300 hover:text-blue-800 dark:hover:text-blue-200 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/50 px-2 py-0.5 rounded border border-blue-200 dark:border-blue-800 flex items-center gap-1 transition"
                                    >
                                        <Edit2 size={10} /> Edit
                                    </button>
                                </div>
                            </div>

                            <div className="space-y-1.5 text-[11px]">
                                {vehicleNo && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-gray-400 dark:text-slate-400 text-[10px] uppercase font-bold">Plate No:</span>
                                        <span className="font-mono font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded border border-blue-200 dark:border-blue-800/60 text-xs">
                                            {vehicleNo}
                                        </span>
                                    </div>
                                )}
                                {vehicleModel && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-gray-400 dark:text-slate-400 text-[10px] uppercase font-bold">Model:</span>
                                        <span className="font-semibold text-gray-800 dark:text-slate-200 truncate max-w-[170px] text-right">{vehicleModel}</span>
                                    </div>
                                )}
                                {insuranceCompany && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-gray-400 dark:text-slate-400 text-[10px] uppercase font-bold">Insurance:</span>
                                        <span className="font-semibold text-gray-800 dark:text-slate-200 truncate max-w-[170px] text-right">{insuranceCompany}</span>
                                    </div>
                                )}
                                {jobCaption && (
                                    <div className="flex items-start justify-between gap-2">
                                        <span className="text-gray-400 dark:text-slate-400 text-[10px] uppercase font-bold shrink-0">Job Caption:</span>
                                        <span className="font-semibold text-gray-800 dark:text-slate-200 text-right line-clamp-2">{jobCaption}</span>
                                    </div>
                                )}

                                {/* Photo Previews */}
                                {((numberPlateImage ? 1 : 0) + (lorryBodyImage ? 1 : 0) + (photos?.length || 0)) > 0 && (
                                    <div className="pt-2 border-t border-gray-100 dark:border-slate-700/60 space-y-1.5">
                                        <div className="flex items-center justify-between">
                                            <span className="text-[10px] font-bold text-gray-500 dark:text-slate-400 uppercase flex items-center gap-1">
                                                <ImageIcon size={11} /> Photos
                                            </span>
                                            <span className="text-[10px] font-bold text-blue-600 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 px-1.5 py-0.5 rounded">
                                                {(numberPlateImage ? 1 : 0) + (lorryBodyImage ? 1 : 0) + (photos?.length || 0)} attached
                                            </span>
                                        </div>
                                        <div className="grid grid-cols-4 gap-1.5 pt-1">
                                            {numberPlateImage && (
                                                <div 
                                                    onClick={() => setIsVehicleModalOpen(true)}
                                                    className="relative group h-12 rounded border border-gray-200 dark:border-slate-700 overflow-hidden bg-gray-50 dark:bg-slate-800 cursor-pointer"
                                                >
                                                    <img src={numberPlateImage} alt="Plate" className="w-full h-full object-cover" />
                                                    <span className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-[8px] text-center font-bold">Plate</span>
                                                </div>
                                            )}
                                            {lorryBodyImage && (
                                                <div 
                                                    onClick={() => setIsVehicleModalOpen(true)}
                                                    className="relative group h-12 rounded border border-gray-200 dark:border-slate-700 overflow-hidden bg-gray-50 dark:bg-slate-800 cursor-pointer"
                                                >
                                                    <img src={lorryBodyImage} alt="Body" className="w-full h-full object-cover" />
                                                    <span className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-[8px] text-center font-bold">Body</span>
                                                </div>
                                            )}
                                            {photos?.slice(0, numberPlateImage && lorryBodyImage ? 2 : 3).map((p, i) => (
                                                <div 
                                                    key={i} 
                                                    onClick={() => setIsVehicleModalOpen(true)}
                                                    className="relative group h-12 rounded border border-gray-200 dark:border-slate-700 overflow-hidden bg-gray-50 dark:bg-slate-800 cursor-pointer"
                                                >
                                                    <img src={p} alt={`Photo ${i+1}`} className="w-full h-full object-cover" />
                                                    <span className="absolute bottom-0 inset-x-0 bg-black/60 text-white text-[8px] text-center font-bold">#{i+1}</span>
                                                </div>
                                            ))}
                                            {(photos?.length || 0) > (numberPlateImage && lorryBodyImage ? 2 : 3) && (
                                                <div 
                                                    onClick={() => setIsVehicleModalOpen(true)}
                                                    className="h-12 rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 flex flex-col items-center justify-center text-blue-700 dark:text-blue-300 cursor-pointer hover:bg-blue-100 dark:hover:bg-blue-900/60 transition"
                                                >
                                                    <span className="text-xs font-black">+{(photos?.length || 0) - (numberPlateImage && lorryBodyImage ? 2 : 3)}</span>
                                                    <span className="text-[8px] font-bold">more</span>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </Card>
                    ) : (
                        <Card className="p-3 border-dashed border-gray-200 dark:border-slate-700 bg-gray-50/60 dark:bg-slate-800/40 shadow-2xs">
                            <div className="flex items-center gap-2 text-left">
                                <div className="w-6 h-6 rounded-md bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-slate-400 flex items-center justify-center">
                                    <Truck size={13} />
                                </div>
                                <div>
                                    <p className="text-[11px] font-semibold text-gray-700 dark:text-slate-300">Vehicle Details</p>
                                    <p className="text-[9px] text-gray-400 dark:text-slate-500">No vehicle/photos added</p>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* Summary Card (Invoice or Workshop Summary) */}
                    {docType === 'invoice' ? (
                        <Card className="p-4">
                            <h3 className="text-xs font-bold text-gray-700 dark:text-slate-300 uppercase tracking-wide mb-2.5 pb-2 border-b border-gray-100 dark:border-slate-700/60">Summary</h3>
                            <div className="space-y-2 text-xs">
                                <div className="flex justify-between text-gray-600 dark:text-slate-300"><span>Subtotal</span><span className="font-mono text-gray-900 dark:text-white font-semibold">{fmt(totals.sub)}</span></div>
                                {totals.discount > 0 && (
                                    <div className="flex justify-between text-red-600 dark:text-red-400 font-medium">
                                        <span>Discount</span>
                                        <span className="font-mono font-bold">-{fmt(totals.discount)}</span>
                                    </div>
                                )}
                                <div className="flex justify-between text-gray-600 dark:text-slate-300"><span>Tax</span><span className="font-mono text-gray-900 dark:text-white">{fmt(totals.tax)}</span></div>
                                <div className="flex justify-between pt-2 border-t border-gray-100 dark:border-slate-700/60 font-bold text-xs text-gray-900 dark:text-white">
                                    <span>Total</span><span className="text-blue-600 dark:text-blue-400 font-extrabold text-sm font-mono">{fmt(totals.grand)}</span>
                                </div>

                                {/* Optional Advance Payment */}
                                <div className="pt-2 border-t border-gray-100 dark:border-slate-700/60 space-y-1.5">
                                    <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold text-gray-700 dark:text-slate-300">
                                        <input 
                                            type="checkbox" 
                                            checked={showAdvance} 
                                            onChange={(e) => {
                                                setShowAdvance(e.target.checked);
                                                if (!e.target.checked) {
                                                    setAdvancePercentage(0);
                                                    setAdvanceAmount(0);
                                                }
                                            }} 
                                            className="rounded text-blue-600 h-3.5 w-3.5"
                                        />
                                        <span>Add Advance Payment (Optional)</span>
                                    </label>

                                    {showAdvance && (
                                        <div className="bg-emerald-50/70 dark:bg-emerald-950/40 p-2 rounded-lg border border-emerald-200 dark:border-emerald-800/60 space-y-1.5 text-[11px]">
                                            <div className="flex justify-between items-center text-gray-700 dark:text-slate-300">
                                                <span>Advance %:</span>
                                                <input 
                                                    type="number" 
                                                    min="0" 
                                                    max="100" 
                                                    step="any" 
                                                    value={advancePercentage || ''} 
                                                    onChange={(e) => {
                                                        const pct = Number(e.target.value);
                                                        setAdvancePercentage(pct);
                                                        setAdvanceAmount(+((totals.grand * pct) / 100).toFixed(2));
                                                    }} 
                                                    className="w-14 px-1.5 py-0.5 border border-emerald-300 dark:border-emerald-700 rounded text-right font-mono font-bold bg-white dark:bg-slate-900 text-gray-900 dark:text-white text-xs" 
                                                    placeholder="0"
                                                />
                                            </div>
                                            <div className="flex justify-between items-center text-gray-700 dark:text-slate-300">
                                                <span>Advance LKR:</span>
                                                <input 
                                                    type="number" 
                                                    min="0" 
                                                    step="0.01" 
                                                    value={advanceAmount || ''} 
                                                    onChange={(e) => {
                                                        const amt = Number(e.target.value);
                                                        setAdvanceAmount(amt);
                                                        setAdvancePercentage(totals.grand > 0 ? +((amt / totals.grand) * 100).toFixed(1) : 0);
                                                    }} 
                                                    className="w-24 px-1.5 py-0.5 border border-emerald-300 dark:border-emerald-700 rounded text-right font-mono font-bold bg-white dark:bg-slate-900 text-gray-900 dark:text-white text-xs" 
                                                    placeholder="0.00"
                                                />
                                            </div>
                                            <div className="flex justify-between items-center font-bold text-emerald-800 dark:text-emerald-300 pt-1 border-t border-emerald-200 dark:border-emerald-800/60">
                                                <span>Balance Due:</span>
                                                <span className="font-mono">{fmt(Math.max(0, totals.grand - (advanceAmount || 0)))}</span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                            <Button
                                variant="primary"
                                fullWidth
                                className="mt-3.5 py-2 text-xs"
                                onClick={submit}
                                loading={isSubmittingDoc || createMutation.isPending}
                                disabled={(!customerId && !customerSearch.trim()) || items.length === 0}
                            >
                                <Save size={14} className="mr-1.5" />
                                {existingInvoice ? 'Update Invoice' : 'Create Invoice'}
                            </Button>
                        </Card>
                    ) : (
                        /* Workshop Summary Card (Quotation & Estimate - matches Image 2) */
                        <Card className="p-4 sticky top-4 shadow-sm border-gray-200 dark:border-slate-700/80">
                            <h3 className="text-xs font-bold text-gray-700 dark:text-slate-300 uppercase tracking-wide mb-2.5 pb-2 border-b border-gray-100 dark:border-slate-700/60">Summary</h3>
                            <div className="space-y-2 text-xs">
                                <div className="flex justify-between items-center text-gray-600 dark:text-slate-300">
                                    <span>Items Subtotal</span>
                                    <span className="font-mono text-gray-900 dark:text-white font-bold">{fmt(totals.sub)}</span>
                                </div>



                                {totals.discount > 0 && (
                                    <div className="flex justify-between items-center text-red-600 dark:text-red-400 font-medium">
                                        <span>Total Discounts</span>
                                        <span className="font-mono font-bold">-{fmt(totals.discount)}</span>
                                    </div>
                                )}

                                {totals.tax > 0 && (
                                    <div className="flex justify-between items-center text-gray-600 dark:text-slate-300">
                                        <span>Tax</span>
                                        <span className="font-mono font-bold text-gray-900 dark:text-white">{fmt(totals.tax)}</span>
                                    </div>
                                )}

                                <div className="flex justify-between items-center pt-2 border-t border-gray-200 dark:border-slate-700/60 font-bold text-gray-900 dark:text-white text-xs">
                                    <span>Grand Total</span>
                                    <span className="font-mono text-blue-800 dark:text-blue-300 text-sm font-extrabold">{fmt(totals.grand)}</span>
                                </div>

                                {/* Optional Advance Payment */}
                                <div className="pt-2 border-t border-gray-200 dark:border-slate-700/60 space-y-2">
                                    <label className="flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold text-gray-700 dark:text-slate-300 select-none">
                                        <input
                                            type="checkbox"
                                            checked={showAdvance}
                                            onChange={(e) => {
                                                const checked = e.target.checked;
                                                setShowAdvance(checked);
                                                if (!checked) {
                                                    setAdvancePercentage(0);
                                                    setAdvanceAmount(0);
                                                    setConditionOfPayments('a). 0% Advance Payment with the firm Order.\nb). Balance Payment on Completion of Work');
                                                }
                                            }}
                                            className="rounded text-blue-600 h-3.5 w-3.5 cursor-pointer"
                                        />
                                        <span>Add Advance Payment</span>
                                    </label>

                                    {showAdvance && (
                                        <div className="space-y-2 pt-0.5">
                                            <div className="p-2.5 bg-emerald-50/60 dark:bg-emerald-950/40 rounded-lg border border-emerald-200 dark:border-emerald-800/60 flex justify-between items-center text-xs text-gray-700 dark:text-slate-300">
                                                <span className="font-semibold text-xs">Advance Amount (LKR)</span>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    max={totals.grand}
                                                    step="0.01"
                                                    className="w-36 px-2.5 py-1 border rounded text-right font-mono text-xs bg-white dark:bg-slate-900 text-emerald-800 dark:text-emerald-300 font-bold border-emerald-300 dark:border-emerald-700 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                                                    value={advanceAmount || ''}
                                                    placeholder="0.00"
                                                    onChange={(e) => {
                                                        const amt = Math.max(0, Number(e.target.value));
                                                        setAdvanceAmount(amt);
                                                        setAdvancePercentage(0);
                                                        if (amt > 0) {
                                                            const cond = `a). Advance Payment of LKR ${amt.toLocaleString()} with the firm Order.\nb). Balance Payment on Completion of Work`;
                                                            setConditionOfPayments(cond);
                                                        }
                                                    }}
                                                />
                                            </div>

                                            <div className="flex justify-between items-center font-bold text-amber-900 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 px-2.5 py-1.5 rounded-lg border border-amber-200 dark:border-amber-800/60">
                                                <span className="text-[11px]">Balance Due</span>
                                                <span className="font-mono text-xs font-black">
                                                    {fmt(Math.max(0, totals.grand - (advanceAmount || 0)))}
                                                </span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <Button
                                variant="primary"
                                fullWidth
                                className="mt-3.5 py-2 text-xs"
                                onClick={submit}
                                loading={isSubmittingDoc}
                                disabled={(!customerId && !customerSearch.trim()) || items.length === 0}
                            >
                                <Save size={14} className="mr-1.5" />
                                {existingInvoice
                                    ? (docType === 'estimate' ? 'Update Estimate' : 'Update Quotation')
                                    : (docType === 'estimate' ? 'Create Estimate' : 'Create Quotation')}
                            </Button>
                        </Card>
                    )}
                </div>
            </div>

            {/* Modal: Add Customer */}
            <Modal
                isOpen={isAddCustomerModalOpen}
                onClose={() => setIsAddCustomerModalOpen(false)}
                title={`Add Customer to ${docTypeLabel}`}
                size="lg"
            >
                <div className="space-y-4">
                    {/* Radios: Select Ex Customer vs Direct Customer */}
                    <div className="flex items-center gap-6 py-2 px-1 border-b border-gray-200 dark:border-slate-700">
                        <label className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-gray-800 dark:text-slate-200 cursor-pointer select-none">
                            <input
                                ref={exCustomerRadioRef}
                                type="radio"
                                name="customerModalSource"
                                value="existing"
                                checked={custModalTab === 'existing'}
                                onChange={() => setCustModalTab('existing')}
                                onKeyDown={(e) => handleRadioKeyDown(e, 'existing')}
                                className="w-4 h-4 text-blue-600 focus:ring-blue-500 cursor-pointer"
                            />
                            <span>Select Ex Customer</span>
                        </label>

                        <label className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold text-gray-800 dark:text-slate-200 cursor-pointer select-none">
                            <input
                                ref={directCustomerRadioRef}
                                type="radio"
                                name="customerModalSource"
                                value="direct"
                                checked={custModalTab === 'direct'}
                                onChange={() => setCustModalTab('direct')}
                                onKeyDown={(e) => handleRadioKeyDown(e, 'direct')}
                                className="w-4 h-4 text-blue-600 focus:ring-blue-500 cursor-pointer"
                            />
                            <span>Direct Customer</span>
                        </label>
                    </div>

                    {custModalTab === 'existing' ? (
                        <div className="space-y-3">
                            <div className="relative">
                                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-400" />
                                <input
                                    ref={custSearchInputRef}
                                    type="text"
                                    placeholder="Search customer by name, phone number, or code..."
                                    value={tempCustSearch}
                                    onChange={(e) => setTempCustSearch(e.target.value)}
                                    onKeyDown={handleCustomerSearchKeyDown}
                                    className="w-full pl-9 pr-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                                    autoFocus
                                />
                            </div>

                            <div className="max-h-80 overflow-y-auto border border-gray-200 dark:border-slate-700 rounded-xl divide-y divide-gray-100 dark:divide-slate-800 bg-gray-50/40 dark:bg-slate-800/40">
                                {modalCustomerSuggestions.length === 0 ? (
                                    <div className="text-center py-8 text-gray-500 dark:text-slate-400 text-xs">
                                        No matching customers found. You can switch to &quot;Direct Customer&quot; above to enter details directly.
                                    </div>
                                ) : (
                                    modalCustomerSuggestions.map((c, idx) => {
                                        const phone = c.primaryContact?.phone || c.billingAddress?.phone || '';
                                        const isSelected = selectedCustomer?._id === c._id;
                                        const isHighlighted = idx === highlightedCustIndex;
                                        return (
                                            <div
                                                key={c._id}
                                                ref={(el) => (customerItemRefs.current[idx] = el)}
                                                onMouseEnter={() => setHighlightedCustIndex(idx)}
                                                onClick={() => handleApplyExistingCustomer(c)}
                                                className={`p-3 cursor-pointer transition-all flex items-center justify-between gap-3 ${
                                                    isHighlighted
                                                        ? 'bg-blue-100/90 dark:bg-blue-900/50 ring-2 ring-inset ring-blue-500'
                                                        : isSelected
                                                        ? 'bg-blue-50/90 dark:bg-blue-950/70 border-l-4 border-blue-600'
                                                        : 'hover:bg-blue-50/80 dark:hover:bg-slate-800/80'
                                                }`}
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center gap-2">
                                                        <h4 className="text-xs font-bold text-gray-900 dark:text-white truncate">
                                                            {c.displayName || c.companyName}
                                                        </h4>
                                                        <span className="text-[10px] font-mono px-1.5 py-0.2 bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 rounded">
                                                            {c.customerCode}
                                                        </span>
                                                        {isSelected && (
                                                            <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 px-1.5 rounded flex items-center gap-0.5">
                                                                <CheckCircle2 size={10} /> Currently Selected
                                                            </span>
                                                        )}
                                                        {isHighlighted && (
                                                            <span className="text-[10px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-200/60 dark:bg-blue-800/60 px-1.5 py-0.2 rounded font-mono">
                                                                ↵ Enter to Select
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-3 mt-1 text-[11px] text-gray-500 dark:text-slate-400">
                                                        {phone && (
                                                            <span className="flex items-center gap-1 font-mono">
                                                                <Phone size={11} className="text-gray-400 dark:text-slate-400" /> {phone}
                                                            </span>
                                                        )}
                                                        {c.primaryContact?.email && (
                                                            <span className="flex items-center gap-1 truncate">
                                                                <Mail size={11} className="text-gray-400 dark:text-slate-400" /> {c.primaryContact.email}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {c.currentBalance !== undefined && c.currentBalance > 0 && (
                                                        <p className="text-[10px] text-red-500 font-semibold mt-0.5">
                                                            Outstanding Balance: {fmt(c.currentBalance)}
                                                        </p>
                                                    )}
                                                </div>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant={isHighlighted ? 'primary' : 'outline'}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleApplyExistingCustomer(c);
                                                    }}
                                                    className={`text-xs shrink-0 ${
                                                        isHighlighted
                                                            ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
                                                            : 'bg-white dark:bg-slate-800 hover:bg-blue-600 hover:text-white border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300'
                                                    }`}
                                                >
                                                    Select for {docTypeLabel}
                                                </Button>
                                                <div className="flex items-center gap-1 shrink-0">
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setEditingListCustomer(c);
                                                        }}
                                                        className="p-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60 transition"
                                                        title="Edit customer"
                                                    >
                                                        <Edit2 size={14} />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setDeletingListCustomer(c);
                                                        }}
                                                        className="p-1.5 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/60 transition"
                                                        title="Delete customer"
                                                    >
                                                        <Trash2 size={14} />
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-3.5">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                {/* Row 1: Customer Name & Phone Num */}
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        Customer Name <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                        ref={directCustNameInputRef}
                                        type="text"
                                        placeholder="Customer Name"
                                        value={tempCustName}
                                        onChange={(e) => setTempCustName(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'ArrowUp') {
                                                e.preventDefault();
                                                directCustomerRadioRef.current?.focus();
                                            }
                                        }}
                                        className="w-full h-10 px-3 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 font-medium text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                                        autoFocus
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        Phone Num
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="Phone Num"
                                        value={tempCustPhone}
                                        onChange={(e) => setTempCustPhone(e.target.value)}
                                        className="w-full h-10 px-3 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 font-medium text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                                    />
                                </div>

                                {/* Row 2: Email & WhatsApp Num */}
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        Email
                                    </label>
                                    <input
                                        type="email"
                                        placeholder="Email Address"
                                        value={tempCustEmail}
                                        onChange={(e) => setTempCustEmail(e.target.value)}
                                        className="w-full h-10 px-3 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 font-medium text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        WhatsApp Num
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="WhatsApp Num"
                                        value={tempCustWhatsapp}
                                        onChange={(e) => setTempCustWhatsapp(e.target.value)}
                                        className="w-full h-10 px-3 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 font-medium text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                                    />
                                </div>

                                {/* Row 3: VAT Number & BR Number */}
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        VAT Number
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="VAT Number"
                                        value={tempCustVatNumber}
                                        onChange={(e) => setTempCustVatNumber(e.target.value)}
                                        className="w-full h-10 px-3 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 font-mono text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        BR Number
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="BR Number"
                                        value={tempCustBrNumber}
                                        onChange={(e) => setTempCustBrNumber(e.target.value)}
                                        className="w-full h-10 px-3 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 font-mono text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                                    />
                                </div>

                                {/* Row 4: Billing Address (Wide - Full width across 2 columns) */}
                                <div className="sm:col-span-2">
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        Billing Address
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="Billing Address"
                                        value={tempCustAddress}
                                        onChange={(e) => setTempCustAddress(e.target.value)}
                                        className="w-full h-10 px-3 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 font-medium text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                                    />
                                </div>

                                {/* Row 5: ID Number & Sales Rep */}
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        ID Number
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="ID Number (NIC / Passport)"
                                        value={tempCustIdNumber}
                                        onChange={(e) => setTempCustIdNumber(e.target.value)}
                                        className="w-full h-10 px-3 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 font-mono text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        Sales Rep
                                    </label>
                                    <select
                                        value={tempCustSalesRep}
                                        onChange={(e) => setTempCustSalesRep(e.target.value)}
                                        className="w-full h-10 px-3 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 font-medium text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-colors [&>option]:bg-white [&>option]:dark:bg-slate-900 [&>option]:text-gray-900 [&>option]:dark:text-white"
                                    >
                                        <option value="">-- Select Sales Rep (Optional) --</option>
                                        {users.map((u) => (
                                            <option key={u._id} value={u._id}>
                                                {u.firstName} {u.lastName || ''} {u.role ? `(${u.role})` : ''}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            <div className="flex justify-end gap-2 pt-3 border-t border-gray-100 dark:border-slate-700">
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => setIsAddCustomerModalOpen(false)}
                                >
                                    Cancel
                                </Button>
                                <Button
                                    type="button"
                                    variant="primary"
                                    onClick={handleApplyManualCustomer}
                                    className="bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-xs"
                                >
                                    <UserPlus size={15} className="mr-1.5" />
                                    Add Customer to {docTypeLabel}
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            </Modal>

            {/* Modal: Add Item to Invoice */}
            <Modal
                isOpen={isAddItemModalOpen}
                onClose={() => {
                    setIsAddItemModalOpen(false);
                    setEditingIndex(null);
                    setModalItem(defaultItemState);
                }}
                title={editingIndex !== null ? `Edit Item #${editingIndex + 1}` : `Add Item to ${docTypeLabel}`}
                size="2xl"
            >
                <div
                    className="space-y-4"
                    onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey || e.altKey) && e.key === 'Enter') {
                            e.preventDefault();
                            handleAddItemFromModal(editingIndex === null);
                        }
                    }}
                >
                    {/* Catalog Product Selection - Quick Fill Card */}
                    <div className="bg-gradient-to-r from-blue-50/80 via-indigo-50/50 to-blue-50/30 dark:from-blue-950/40 dark:via-indigo-950/30 dark:to-blue-950/20 border border-blue-200/80 dark:border-blue-900/50 rounded-xl p-3 sm:p-3.5 shadow-xs">
                        <div className="flex items-center justify-between mb-2">
                            <span className="flex items-center gap-1.5 text-xs font-bold text-blue-900 dark:text-blue-300 uppercase tracking-wider">
                                <Layers size={14} className="text-blue-600 dark:text-blue-400" />
                                Select Product from Catalog
                            </span>
                            <span className="text-[11px] text-blue-600/80 dark:text-blue-400 font-medium hidden sm:inline">
                                Auto-fills details, description &amp; standard pricing
                            </span>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                            <div className="flex-1 min-w-[220px]">
                                <SearchableSelect
                                    triggerRef={catalogSelectTriggerRef}
                                    triggerClassName="bg-blue-50/90 dark:bg-blue-950/60 border-2 border-blue-300 dark:border-blue-700 hover:bg-blue-50 focus-within:bg-white dark:focus-within:bg-slate-900 shadow-2xs"
                                    placeholder="Search by Product / Material Name (English)..."
                                    searchByNameOnly={true}
                                    options={productOptions}
                                    value={modalItem.productId || ''}
                                    onChange={(e) => updateModalItem('productId', e.target.value)}
                                    onSelect={(opt) => {
                                        if (opt) {
                                            focusAndSelect(quantityInputRef.current);
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            if (modalItem.productId) {
                                                focusAndSelect(quantityInputRef.current);
                                            }
                                        } else if (e.key === 'ArrowDown') {
                                            e.preventDefault();
                                            if (modalItem.productId) {
                                                focusAndSelect(quantityInputRef.current);
                                            }
                                        }
                                    }}
                                />
                            </div>

                            <button
                                type="button"
                                onClick={handleOpenCreateProductModal}
                                className="h-10 px-3 text-xs bg-blue-600 hover:bg-blue-700 text-white dark:bg-blue-600 dark:hover:bg-blue-500 rounded-lg shadow-2xs cursor-pointer font-bold shrink-0 inline-flex items-center gap-1.5 transition active:scale-95"
                                title="Create a new master product in catalog"
                            >
                                <Plus size={14} className="stroke-[2.5]" />
                                <span>Add Product</span>
                            </button>

                            {modalItem.productCode ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 h-10 rounded-lg bg-indigo-100 dark:bg-indigo-900/60 text-indigo-900 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700 font-mono text-xs font-bold shadow-2xs shrink-0">
                                    <Barcode size={14} className="text-indigo-600 dark:text-indigo-400" />
                                    Item Code: {modalItem.productCode}
                                </span>
                            ) : null}
                            {modalItem.productId ? (
                                <button
                                    type="button"
                                    onClick={() => handleOpenMasterProductModal(modalItem)}
                                    className="h-10 px-3 text-xs bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded-lg shadow-2xs cursor-pointer font-semibold shrink-0 inline-flex items-center gap-1.5 transition"
                                    title="Edit this master product in catalog"
                                >
                                    <Package size={14} className="text-indigo-600 dark:text-indigo-400" />
                                    <span>Edit Master Product</span>
                                </button>
                            ) : null}
                        </div>
                    </div>

                    {/* Item Name & Translation Grid - Distinct Light Blue Card */}
                    <div className="bg-blue-50/70 dark:bg-blue-950/35 border-2 border-blue-200/90 dark:border-blue-800/80 rounded-xl p-3.5 sm:p-4 shadow-xs space-y-3">
                        <div className="text-[11px] font-bold text-blue-900 dark:text-blue-200 uppercase tracking-wider flex items-center justify-between">
                            <span className="flex items-center gap-1.5">
                                <Layers size={13} className="text-blue-600 dark:text-blue-400" />
                                Item Name &amp; Multilingual Details
                            </span>
                            {modalItem.productCode ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-bold bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800 shadow-2xs">
                                    <Barcode size={12} className="text-indigo-600 dark:text-indigo-400" />
                                    Code: {modalItem.productCode}
                                </span>
                            ) : null}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                            <div>
                                <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1.5">
                                    Item Name / Title <span className="text-red-500">*</span>
                                </label>
                                <input
                                    ref={productNameInputRef}
                                    type="text"
                                    tabIndex={-1}
                                    disabled={!isItemChosen}
                                    required
                                    placeholder={!isItemChosen ? "Locked until catalog product is selected" : "e.g. Repair Works / Lorry Door Reconstruction"}
                                    value={modalItem.productName}
                                    onChange={(e) => updateModalItem('productName', e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === 'ArrowDown') {
                                            e.preventDefault();
                                            if (isItemChosen) {
                                                focusAndSelect(quantityInputRef.current);
                                            }
                                        } else if (e.key === 'ArrowUp') {
                                            e.preventDefault();
                                            catalogSelectTriggerRef.current?.focus();
                                        }
                                    }}
                                    className={`w-full h-10 px-3 border-2 rounded-lg text-sm transition-all shadow-2xs ${
                                        !isItemChosen
                                            ? 'border-gray-200 dark:border-slate-800 bg-gray-100/70 dark:bg-slate-800/50 text-gray-400 dark:text-slate-500 cursor-not-allowed'
                                            : 'border-blue-300/90 dark:border-blue-700 bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-50 dark:hover:bg-blue-950/70 focus:bg-white dark:focus:bg-slate-900 font-medium text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 placeholder:text-blue-900/40 dark:placeholder:text-blue-300/40'
                                    }`}
                                />
                            </div>

                            <div>
                                <div className="flex items-center justify-between mb-1.5">
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300">
                                        Translation (Sinhala / Tamil)
                                    </label>
                                    <button
                                        type="button"
                                        tabIndex={-1}
                                        disabled={!isItemChosen}
                                        onClick={handleTranslateModalItem}
                                        className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded transition ${
                                            !isItemChosen
                                                ? 'opacity-50 cursor-not-allowed bg-gray-100 text-gray-400 dark:bg-slate-800 dark:text-slate-500'
                                                : 'text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 bg-blue-100/70 dark:bg-blue-900/60 hover:bg-blue-200/70 dark:hover:bg-blue-800/60 cursor-pointer'
                                        }`}
                                    >
                                        <Sparkles size={11} className="text-blue-500 dark:text-blue-400" />
                                        Translate
                                    </button>
                                </div>
                                <input
                                    ref={productTranslationInputRef}
                                    type="text"
                                    tabIndex={-1}
                                    disabled={!isItemChosen}
                                    placeholder={!isItemChosen ? "Locked until catalog product is selected" : "සිංහල / தமிழ் නම"}
                                    value={modalItem.productTranslation || ''}
                                    onChange={(e) => updateModalItem('productTranslation', e.target.value)}
                                    onFocus={(e) => e.target.select()}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === 'ArrowDown') {
                                            e.preventDefault();
                                            if (isItemChosen) {
                                                focusAndSelect(quantityInputRef.current);
                                            }
                                        } else if (e.key === 'ArrowUp') {
                                            e.preventDefault();
                                            catalogSelectTriggerRef.current?.focus();
                                        }
                                    }}
                                    className={`w-full h-10 px-3 border-2 rounded-lg text-sm transition-all font-sans shadow-2xs ${
                                        !isItemChosen
                                            ? 'border-gray-200 dark:border-slate-800 bg-gray-100/70 dark:bg-slate-800/50 text-gray-400 dark:text-slate-500 cursor-not-allowed'
                                            : 'border-blue-300/90 dark:border-blue-700 bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-50 dark:hover:bg-blue-950/70 focus:bg-white dark:focus:bg-slate-900 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 placeholder:text-blue-900/40 dark:placeholder:text-blue-300/40'
                                    }`}
                                />
                            </div>
                        </div>
                    </div>

                    {/* Side-by-side Grid: Description (Left) & Pricing Panel (Right) */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                        {/* Left Column: Detailed Specifications / Multiline Description - Light Blue Card */}
                        <div className={`lg:col-span-7 border-2 rounded-xl p-3.5 sm:p-4 flex flex-col shadow-xs transition-all ${
                            !isItemChosen
                                ? 'bg-gray-50/70 dark:bg-slate-900/40 border-gray-200 dark:border-slate-800 opacity-70'
                                : 'bg-blue-50/50 dark:bg-blue-950/25 border-blue-200/90 dark:border-blue-800/70'
                        }`}>
                            <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
                                <label className="text-xs font-bold text-blue-900 dark:text-blue-200 uppercase tracking-wider flex items-center gap-1.5">
                                    <FileText size={13} className="text-blue-600 dark:text-blue-400" />
                                    Detailed Description / Specifications
                                </label>
                                
                                <div className="flex items-center gap-2 flex-wrap">
                                    {modalItem.productId ? (
                                        <>
                                            {isDescriptionModified ? (
                                                <>
                                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-700 shadow-2xs">
                                                        <Edit3 size={12} className="text-amber-700 dark:text-amber-400" />
                                                        Modified
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setIsSaveDescConfirmOpen(true)}
                                                        className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-lg bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-white border border-amber-600 shadow-xs transition cursor-pointer"
                                                        title="Save current description to original master product in catalog"
                                                    >
                                                        <Save size={13} className="text-white" />
                                                        <span>Save to Product</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => updateModalItem('description', catalogOriginalDescription)}
                                                        className="text-xs text-blue-600 hover:text-blue-800 dark:text-blue-400 underline font-semibold cursor-pointer px-1"
                                                        title="Reset to catalog original description"
                                                    >
                                                        Reset
                                                    </button>
                                                </>
                                            ) : (
                                                <span className="text-[11px] text-blue-600/80 dark:text-blue-400 font-medium">
                                                    (15 lines visible)
                                                </span>
                                            )}
                                        </>
                                    ) : (
                                        <span className="text-[11px] text-blue-600/80 dark:text-blue-400 font-medium">
                                            (15 lines visible)
                                        </span>
                                    )}
                                </div>
                            </div>
                            <textarea
                                ref={descriptionInputRef}
                                tabIndex={-1}
                                rows={15}
                                disabled={!isItemChosen}
                                className={`w-full p-3.5 border-2 rounded-xl text-xs leading-relaxed font-sans min-h-[280px] resize-y shadow-2xs transition-all ${
                                    !isItemChosen
                                        ? 'border-gray-200 dark:border-slate-800 bg-gray-100/70 dark:bg-slate-800/40 text-gray-400 dark:text-slate-500 cursor-not-allowed'
                                        : 'border-blue-300 dark:border-blue-700 bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-50 dark:hover:bg-blue-950/70 focus:bg-white dark:focus:bg-slate-900 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 placeholder:text-blue-900/40 dark:placeholder:text-blue-300/40'
                                }`}
                                placeholder={!isItemChosen ? "Locked until catalog product is selected." : "Specifications or repair scope (e.g.\n01. Side shutter replacement\n02. Waterproof rubber bead fitting\n03. Aluminium corrugated sheet fitting\n04. Subframe reinforcement...)"}
                                value={modalItem.description || ''}
                                onChange={(e) => updateModalItem('description', e.target.value)}
                                onKeyDown={(e) => {
                                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                        e.preventDefault();
                                        if (isItemChosen) {
                                            handleAddItemFromModal(editingIndex === null);
                                        }
                                    }
                                }}
                            />
                        </div>

                        {/* Right Column: Pricing, Quantity & Calculations Card - Light Blue Shade */}
                        <div className={`lg:col-span-5 border-2 rounded-xl p-3.5 sm:p-4 space-y-3 shadow-xs transition-all ${
                            !isItemChosen
                                ? 'bg-gray-50/70 dark:bg-slate-900/40 border-gray-200 dark:border-slate-800 opacity-70'
                                : 'bg-gradient-to-b from-blue-50/90 via-sky-50/60 to-blue-50/80 dark:from-blue-950/50 dark:via-sky-950/30 dark:to-blue-950/40 border-blue-200 dark:border-blue-800/80'
                        }`}>
                            <div className="text-[11px] font-bold text-blue-900 dark:text-blue-200 uppercase tracking-wider flex items-center gap-1.5">
                                <Calculator size={13} className="text-blue-600 dark:text-blue-400" />
                                Pricing &amp; Calculations
                            </div>

                            {/* Financial Inputs */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        Quantity <span className="text-red-500">*</span>
                                    </label>
                                    <input
                                        ref={quantityInputRef}
                                        type="number"
                                        step="any"
                                        min="0.01"
                                        disabled={!isItemChosen}
                                        value={modalItem.quantity}
                                        onChange={(e) => updateModalItem('quantity', e.target.value)}
                                        onFocus={(e) => e.target.select()}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === 'ArrowDown') {
                                                e.preventDefault();
                                                if (isItemChosen) {
                                                    focusAndSelect(unitPriceInputRef.current);
                                                }
                                            } else if (e.key === 'ArrowUp') {
                                                e.preventDefault();
                                                catalogSelectTriggerRef.current?.focus();
                                            }
                                        }}
                                        className={`w-full h-10 px-3 border-2 rounded-lg text-sm font-mono font-bold transition-all shadow-2xs ${
                                            !isItemChosen
                                                ? 'border-gray-200 dark:border-slate-800 bg-gray-100/70 dark:bg-slate-800/50 text-gray-400 dark:text-slate-500 cursor-not-allowed'
                                                : 'border-blue-300/90 dark:border-blue-700 bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-50 dark:hover:bg-blue-950/70 focus:bg-white dark:focus:bg-slate-900 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500'
                                        }`}
                                    />
                                </div>

                                <div>
                                    <div className="flex items-center justify-between mb-1">
                                        <label className="block text-xs font-bold text-gray-700 dark:text-slate-300">
                                            Unit Price (LKR) <span className="text-red-500">*</span>
                                        </label>
                                        <button
                                            type="button"
                                            tabIndex={-1}
                                            disabled={!isItemChosen}
                                            onClick={() => {
                                                if (!isItemChosen) return;
                                                const cur = +modalItem.unitPrice || 0;
                                                updateModalItem('unitPrice', cur !== 0 ? -cur : '-');
                                            }}
                                            className={`text-[10px] font-bold underline ${
                                                !isItemChosen
                                                    ? 'opacity-50 cursor-not-allowed text-gray-400'
                                                    : 'text-rose-600 hover:text-rose-700 cursor-pointer'
                                            }`}
                                            title="Toggle negative price for exchange / trade-in deduction"
                                        >
                                            {+modalItem.unitPrice < 0 ? 'Trade-in (-)' : 'Make Trade-in (-)'}
                                        </button>
                                    </div>
                                    <input
                                        ref={unitPriceInputRef}
                                        type="number"
                                        step="any"
                                        disabled={!isItemChosen}
                                        placeholder="0.00 or -50000"
                                        value={modalItem.unitPrice}
                                        onChange={(e) => updateModalItem('unitPrice', e.target.value)}
                                        onFocus={(e) => e.target.select()}
                                        onKeyDown={(e) => {
                                            const isNegative = (+modalItem.unitPrice < 0) || String(modalItem.unitPrice).trim().startsWith('-');
                                            if (e.key === 'Enter' || e.key === 'ArrowDown') {
                                                e.preventDefault();
                                                if (isNegative) {
                                                    if (editingIndex === null && addAnotherBtnRef.current) {
                                                        addAnotherBtnRef.current.focus();
                                                    } else if (addItemBtnRef.current) {
                                                        addItemBtnRef.current.focus();
                                                    }
                                                } else {
                                                    focusAndSelect(discountInputRef.current);
                                                }
                                            } else if (e.key === 'ArrowUp') {
                                                e.preventDefault();
                                                focusAndSelect(quantityInputRef.current);
                                            }
                                        }}
                                        className={`w-full h-10 px-3 border-2 rounded-lg text-sm font-mono font-bold transition-all shadow-2xs ${
                                            !isItemChosen
                                                ? 'border-gray-200 dark:border-slate-800 bg-gray-100/70 dark:bg-slate-800/50 text-gray-400 dark:text-slate-500 cursor-not-allowed'
                                                : (+modalItem.unitPrice < 0 || String(modalItem.unitPrice).trim().startsWith('-'))
                                                ? 'border-rose-400 bg-rose-50/80 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 focus:bg-white dark:focus:bg-slate-900 focus:ring-rose-500/20 focus:border-rose-500'
                                                : 'border-blue-300/90 dark:border-blue-700 bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-50 dark:hover:bg-blue-950/70 focus:bg-white dark:focus:bg-slate-900 text-gray-900 dark:text-white focus:ring-blue-500/30 focus:border-blue-500'
                                        }`}
                                    />
                                    {(+modalItem.unitPrice < 0 || String(modalItem.unitPrice).trim().startsWith('-')) && (
                                        <div className="text-[10.5px] font-semibold text-rose-600 dark:text-rose-400 mt-1 flex items-center gap-1">
                                            <span>Trade-in / Exchange deduction (reduces invoice total)</span>
                                        </div>
                                    )}
                                </div>

                                <div className="sm:col-span-2">
                                    <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 mb-1">
                                        Discount / Unit (LKR)
                                    </label>
                                    <input
                                        ref={discountInputRef}
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        disabled={!isItemChosen || +modalItem.unitPrice < 0}
                                        placeholder={+modalItem.unitPrice < 0 ? 'N/A' : '0.00'}
                                        value={+modalItem.unitPrice < 0 ? '' : (modalItem.discount || '')}
                                        onChange={(e) => {
                                            if (!isItemChosen || +modalItem.unitPrice < 0) return;
                                            const val = e.target.value;
                                            updateModalItem('discount', val === '' ? '' : Math.max(0, +val || 0));
                                        }}
                                        onFocus={(e) => e.target.select()}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                if (modalItem.taxable && taxRateInputRef.current) {
                                                    focusAndSelect(taxRateInputRef.current);
                                                } else {
                                                    handleAddItemFromModal(editingIndex === null);
                                                }
                                            } else if (e.key === 'ArrowDown') {
                                                e.preventDefault();
                                                if (modalItem.taxable && taxRateInputRef.current) {
                                                    focusAndSelect(taxRateInputRef.current);
                                                } else if (editingIndex === null && addAnotherBtnRef.current) {
                                                    addAnotherBtnRef.current.focus();
                                                } else if (addItemBtnRef.current) {
                                                    addItemBtnRef.current.focus();
                                                }
                                            } else if (e.key === 'ArrowUp') {
                                                e.preventDefault();
                                                focusAndSelect(unitPriceInputRef.current);
                                            }
                                        }}
                                        className={`w-full h-10 px-3 border-2 rounded-lg text-sm font-mono font-semibold transition-all shadow-2xs ${
                                            (!isItemChosen || +modalItem.unitPrice < 0 || String(modalItem.unitPrice).trim().startsWith('-'))
                                                ? 'bg-gray-100 dark:bg-slate-800 text-gray-400 dark:text-slate-500 border-gray-200 dark:border-slate-700 cursor-not-allowed'
                                                : 'border-blue-300/90 dark:border-blue-700 bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-50 dark:hover:bg-blue-950/70 focus:bg-white dark:focus:bg-slate-900 text-rose-600 dark:text-rose-400 placeholder:text-rose-300 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400'
                                        }`}
                                    />
                                    {(+modalItem.unitPrice < 0 || String(modalItem.unitPrice).trim().startsWith('-')) && (
                                        <div className="text-[10px] text-gray-400 dark:text-slate-500 mt-1">
                                            No discount on deduction items
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Tax Switch */}
                            <div
                                className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border transition-all ${
                                    (!isItemChosen || +modalItem.unitPrice < 0 || String(modalItem.unitPrice).trim().startsWith('-'))
                                        ? 'bg-slate-100/60 dark:bg-slate-800/20 border-slate-200 dark:border-slate-800 opacity-50 cursor-not-allowed'
                                        : modalItem.taxable
                                            ? 'bg-blue-50/80 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 shadow-xs'
                                            : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                                }`}
                            >
                                <label className={`flex items-center gap-2.5 select-none ${(!isItemChosen || +modalItem.unitPrice < 0 || String(modalItem.unitPrice).trim().startsWith('-')) ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                                    <input
                                        ref={taxableInputRef}
                                        type="checkbox"
                                        disabled={!isItemChosen || +modalItem.unitPrice < 0 || String(modalItem.unitPrice).trim().startsWith('-')}
                                        checked={modalItem.taxable && isItemChosen && !(+modalItem.unitPrice < 0 || String(modalItem.unitPrice).trim().startsWith('-'))}
                                        onChange={(e) => updateModalItem('taxable', e.target.checked)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                if (modalItem.taxable && taxRateInputRef.current) {
                                                    focusAndSelect(taxRateInputRef.current);
                                                } else {
                                                    handleAddItemFromModal(editingIndex === null);
                                                }
                                            } else if (e.key === 'ArrowDown') {
                                                e.preventDefault();
                                                if (modalItem.taxable && taxRateInputRef.current) {
                                                    focusAndSelect(taxRateInputRef.current);
                                                } else if (editingIndex === null && addAnotherBtnRef.current) {
                                                    addAnotherBtnRef.current.focus();
                                                } else if (addItemBtnRef.current) {
                                                    addItemBtnRef.current.focus();
                                                }
                                            } else if (e.key === 'ArrowUp') {
                                                e.preventDefault();
                                                focusAndSelect(discountInputRef.current);
                                            }
                                        }}
                                        className="h-4.5 w-4.5 rounded border-gray-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 cursor-pointer disabled:cursor-not-allowed"
                                    />
                                    <span
                                        className={`text-xs font-bold tracking-wide ${
                                            modalItem.taxable ? 'text-blue-900 dark:text-blue-200' : 'text-slate-700 dark:text-slate-300'
                                        }`}
                                    >
                                        Apply Tax {(+modalItem.unitPrice < 0 || String(modalItem.unitPrice).trim().startsWith('-')) ? '(N/A on trade-in)' : ''}
                                    </span>
                                </label>

                                {modalItem.taxable && (
                                    <div className="flex items-center gap-1.5 bg-blue-50/80 dark:bg-blue-950/50 border-2 border-blue-300 dark:border-blue-700 rounded-lg px-2.5 py-1 shadow-xs focus-within:bg-white dark:focus-within:bg-slate-900 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/30">
                                        <span className="text-[11px] font-bold text-blue-700 dark:text-blue-300 uppercase tracking-wide">Rate:</span>
                                        <input
                                            ref={taxRateInputRef}
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            disabled={!isItemChosen}
                                            value={modalItem.taxRate}
                                            onChange={(e) => updateModalItem('taxRate', e.target.value)}
                                            onFocus={(e) => e.target.select()}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    handleAddItemFromModal(editingIndex === null);
                                                } else if (e.key === 'ArrowDown') {
                                                    e.preventDefault();
                                                    if (editingIndex === null && addAnotherBtnRef.current) {
                                                        addAnotherBtnRef.current.focus();
                                                    } else if (addItemBtnRef.current) {
                                                        addItemBtnRef.current.focus();
                                                    }
                                                } else if (e.key === 'ArrowUp') {
                                                    e.preventDefault();
                                                    focusAndSelect(discountInputRef.current);
                                                }
                                            }}
                                            className="w-14 text-sm font-mono font-bold text-blue-900 dark:text-blue-200 text-right outline-none bg-transparent"
                                        />
                                        <span className="text-xs font-extrabold text-blue-600 dark:text-blue-400">%</span>
                                    </div>
                                )}
                            </div>

                            {/* Line Total Badge */}
                            <div className="flex items-center justify-between gap-3 bg-white dark:bg-slate-800/80 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 shadow-2xs">
                                <div>
                                    <div className="text-[10px] text-gray-400 dark:text-slate-400 font-bold uppercase tracking-wider">Line Total</div>
                                    <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">Calculated amount</div>
                                </div>
                                <div className={`text-lg font-extrabold font-mono ${
                                    (+modalItem.quantity || 0) * (+modalItem.unitPrice || 0) < 0
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-emerald-700 dark:text-emerald-400'
                                }`}>
                                    {(() => {
                                        const q = +modalItem.quantity || 0;
                                        const p = +modalItem.unitPrice || 0;
                                        const gross = q * p;
                                        if (gross < 0) {
                                            return `-LKR ${Math.abs(gross).toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
                                        }
                                        const disc = Math.min(gross, (+modalItem.discount || 0) * q);
                                        const taxable = Math.max(0, gross - disc);
                                        const tax = modalItem.taxable ? taxable * (+modalItem.taxRate || 0) / 100 : 0;
                                        return fmt(taxable + tax);
                                    })()}
                                </div>
                            </div>

                            {/* Action buttons directly below Line Total */}
                            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/80 space-y-2">
                                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                    <Button
                                        type="button"
                                        tabIndex={-1}
                                        variant="outline"
                                        onClick={() => {
                                            setIsAddItemModalOpen(false);
                                            setEditingIndex(null);
                                            setModalItem(defaultItemState);
                                        }}
                                        className="px-3 py-2 text-xs"
                                    >
                                        Close
                                    </Button>
                                    {editingIndex === null ? (
                                        <>
                                            <Button
                                                ref={addAnotherBtnRef}
                                                type="button"
                                                tabIndex={0}
                                                disabled={!isItemChosen}
                                                variant="outline"
                                                onClick={() => handleAddItemFromModal(true)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' || e.key === ' ') {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        handleAddItemFromModal(true);
                                                    } else if (e.key === 'ArrowRight' && addItemBtnRef.current) {
                                                        e.preventDefault();
                                                        addItemBtnRef.current.focus();
                                                    } else if (e.key === 'ArrowUp') {
                                                        e.preventDefault();
                                                        const isNeg = (+modalItem.unitPrice < 0) || String(modalItem.unitPrice).trim().startsWith('-');
                                                        focusAndSelect(isNeg ? unitPriceInputRef.current : (modalItem.taxable ? taxRateInputRef.current : discountInputRef.current));
                                                    }
                                                }}
                                                className={`flex-1 font-semibold text-xs whitespace-nowrap px-2.5 py-2 focus:ring-2 focus:ring-emerald-400 ${
                                                    !isItemChosen
                                                        ? 'opacity-50 cursor-not-allowed bg-gray-100 text-gray-400 border-gray-200 dark:bg-slate-800 dark:border-slate-700'
                                                        : 'bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                                                }`}
                                            >
                                                <Plus size={14} className="mr-1" />
                                                <span>Add &amp; Add Another</span>
                                                <kbd className="ml-1.5 px-1 py-0.2 bg-emerald-200/70 dark:bg-emerald-900 border border-emerald-400/60 dark:border-emerald-700 rounded text-[9px] font-mono text-emerald-900 dark:text-emerald-200 font-bold">
                                                    ↵
                                                </kbd>
                                            </Button>
                                            <Button
                                                ref={addItemBtnRef}
                                                type="button"
                                                tabIndex={0}
                                                disabled={!isItemChosen}
                                                variant="primary"
                                                onClick={() => handleAddItemFromModal(false)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' || e.key === ' ') {
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        handleAddItemFromModal(false);
                                                    } else if (e.key === 'ArrowLeft' && addAnotherBtnRef.current) {
                                                        e.preventDefault();
                                                        addAnotherBtnRef.current.focus();
                                                    } else if (e.key === 'ArrowUp') {
                                                        e.preventDefault();
                                                        const isNeg = (+modalItem.unitPrice < 0) || String(modalItem.unitPrice).trim().startsWith('-');
                                                        focusAndSelect(isNeg ? unitPriceInputRef.current : (modalItem.taxable ? taxRateInputRef.current : discountInputRef.current));
                                                    }
                                                }}
                                                className={`flex-1 font-semibold text-xs shadow-xs px-3 py-2 whitespace-nowrap focus:ring-2 focus:ring-emerald-400 ${
                                                    !isItemChosen
                                                        ? 'opacity-50 cursor-not-allowed bg-gray-300 text-gray-500 border-gray-300 dark:bg-slate-800 dark:text-slate-500'
                                                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                                }`}
                                            >
                                                <CheckCircle2 size={14} className="mr-1.5" />
                                                <span>Add to {docTypeLabel}</span>
                                            </Button>
                                        </>
                                    ) : (
                                        <Button
                                            ref={addItemBtnRef}
                                            type="button"
                                            tabIndex={0}
                                            disabled={!isItemChosen}
                                            variant="primary"
                                            onClick={() => handleAddItemFromModal(false)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    handleAddItemFromModal(false);
                                                } else if (e.key === 'ArrowUp') {
                                                    e.preventDefault();
                                                    const isNeg = (+modalItem.unitPrice < 0) || String(modalItem.unitPrice).trim().startsWith('-');
                                                    focusAndSelect(isNeg ? unitPriceInputRef.current : (modalItem.taxable ? taxRateInputRef.current : discountInputRef.current));
                                                }
                                            }}
                                            className={`flex-1 font-semibold text-xs shadow-xs px-3 py-2 whitespace-nowrap focus:ring-2 focus:ring-blue-400 ${
                                                !isItemChosen
                                                    ? 'opacity-50 cursor-not-allowed bg-gray-300 text-gray-500 border-gray-300 dark:bg-slate-800 dark:text-slate-500'
                                                    : 'bg-blue-600 hover:bg-blue-700 text-white'
                                            }`}
                                        >
                                            <CheckCircle2 size={14} className="mr-1.5" />
                                            <span>Update Item #{editingIndex + 1}</span>
                                        </Button>
                                    )}
                                </div>
                                <div className="text-[11px] text-gray-500 dark:text-slate-400 text-right">
                                    Currently <strong>{items.length}</strong> {items.length === 1 ? 'item' : 'items'} in this {docTypeLower}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </Modal>

            {/* Confirm Dialog: Save Description to Master Product Catalog */}
            <ConfirmDialog
                isOpen={isSaveDescConfirmOpen}
                onClose={() => setIsSaveDescConfirmOpen(false)}
                onConfirm={handleSaveDescToOriginalProduct}
                title="Update Master Product Description?"
                message={`Are you sure you want to permanently update the catalog description for "${selectedCatalogProduct?.name || 'this product'}"? Future quotations, estimates, and invoices will use this updated description.`}
                confirmLabel="Yes, Update Original Product"
                confirmVariant="primary"
                loading={isUpdatingCatalogProduct}
            />

            {/* Modal: Create New Master Product directly from Add Item Form */}
            {isCreateProductModalOpen && (
                <ProductFormModal
                    isOpen={isCreateProductModalOpen}
                    onClose={handleCloseCreateProductModal}
                    onSuccess={handleProductCreated}
                    product={null}
                    defaultProductType="finished_good"
                    zIndex="z-[60]"
                />
            )}

            {/* Modal: Edit Master Product in Catalog */}
            {Boolean(editingMasterProduct) && (
                <ProductFormModal
                    isOpen={Boolean(editingMasterProduct)}
                    onClose={handleCloseProductFormModal}
                    onSuccess={(updatedProduct) => {
                        handleCloseProductFormModal();
                        if (updatedProduct?._id && modalItem.productId === updatedProduct._id) {
                            setModalItem((prev) => ({
                                ...prev,
                                productName: updatedProduct.name || prev.productName,
                                productTranslation: updatedProduct.sinhalaName || prev.productTranslation,
                                productCode: updatedProduct.productCode || prev.productCode,
                                description: updatedProduct.description !== undefined ? updatedProduct.description : prev.description,
                                initialCatalogDescription: updatedProduct.description !== undefined ? updatedProduct.description : prev.initialCatalogDescription,
                                unitPrice: updatedProduct.basePrice ?? prev.unitPrice,
                            }));
                        }
                    }}
                    product={editingMasterProduct}
                    defaultProductType="finished_good"
                    zIndex="z-[60]"
                />
            )}

            {/* Edit customer from the "Select Ex Customer" list (rendered after that modal so it sits on top) */}
            {Boolean(editingListCustomer) && (
                <CustomerFormModal
                    isOpen={Boolean(editingListCustomer)}
                    onClose={handleCloseListCustomerEdit}
                    customer={editingListCustomer}
                />
            )}

            <ConfirmDialog
                isOpen={Boolean(deletingListCustomer)}
                onClose={() => !isDeletingListCustomer && setDeletingListCustomer(null)}
                onConfirm={handleConfirmDeleteListCustomer}
                title="Delete Customer?"
                message={`Delete "${deletingListCustomer?.displayName || deletingListCustomer?.companyName || 'this customer'}" from the customer list? Existing quotations, estimates and invoices keep their customer details.`}
                confirmLabel="Yes, Delete"
                confirmVariant="danger"
                loading={isDeletingListCustomer}
            />

            {/* Modal: Vehicle & Photo Information */}
            <Modal
                isOpen={isVehicleModalOpen}
                onClose={() => setIsVehicleModalOpen(false)}
                title="Vehicle & Photo Details"
                size="xl"
            >
                <div
                    className="space-y-5 max-h-[78vh] overflow-y-auto px-1 pr-2"
                    onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                            e.preventDefault();
                            setIsVehicleModalOpen(false);
                            toast.success('Vehicle details saved!');
                        }
                    }}
                >
                    {/* Section 1: Vehicle Information */}
                    <div className="bg-blue-50/70 dark:bg-blue-950/35 p-4 rounded-xl border-2 border-blue-200/90 dark:border-blue-800/80 space-y-4 shadow-xs">
                        <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 flex items-center justify-center font-bold">
                                <Truck size={14} />
                            </div>
                            <span className="text-xs font-black text-blue-900 dark:text-blue-200 uppercase tracking-wide">
                                Vehicle Information
                            </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                                <label className="block text-xs font-bold text-blue-900 dark:text-blue-300 uppercase mb-1">
                                    Vehicle Number (Plate No)
                                </label>
                                <input
                                    ref={vehicleNoInputRef}
                                    type="text"
                                    autoFocus
                                    className="w-full px-3 py-2 border-2 border-blue-300 dark:border-blue-700 rounded-lg text-sm bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-50 focus:bg-white dark:focus:bg-slate-900 font-mono uppercase font-bold text-blue-700 dark:text-blue-300 focus:ring-2 focus:ring-blue-500 focus:outline-none shadow-2xs"
                                    value={vehicleNo}
                                    placeholder="e.g. WP DAI-1974"
                                    onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
                                />
                            </div>

                            <div>
                                <CreatableCombobox
                                    label="Vehicle Model"
                                    allowFreeText={true}
                                    options={vehicleModelOptions}
                                    value={vehicleModel}
                                    placeholder="e.g. TATA / New Mahindra Bolero"
                                    onChange={(val) => setVehicleModel(val)}
                                    onCreate={handleCreateVehicleModel}
                                    createLabel="+ Save New Vehicle Model"
                                />
                            </div>

                            <div>
                                <CreatableCombobox
                                    label="Insurance Company"
                                    allowFreeText={true}
                                    options={insuranceCompanyOptions}
                                    value={insuranceCompany}
                                    placeholder="e.g. Fairfirst Insurance Limited"
                                    onChange={(val) => setInsuranceCompany(val)}
                                    onCreate={handleCreateInsuranceCompany}
                                    createLabel="+ Save New Insurance Company"
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 uppercase mb-1">
                                    Job Caption
                                </label>
                                <input
                                    type="text"
                                    className="w-full px-3 py-2 border-2 border-blue-300 dark:border-blue-700 rounded-lg text-sm bg-blue-50/80 dark:bg-blue-950/50 hover:bg-blue-50 focus:bg-white dark:focus:bg-slate-900 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none shadow-2xs"
                                    value={jobCaption}
                                    placeholder="e.g. Accident Repair / Body Construction"
                                    onChange={(e) => setJobCaption(e.target.value)}
                                />
                            </div>
                        </div>
                    </div>

                    {/* Section 2: Photo Attachments */}
                    <div className="bg-blue-50/50 dark:bg-slate-800/40 p-4 rounded-xl border border-blue-200/80 dark:border-slate-700 space-y-4">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <div className="w-6 h-6 rounded bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 flex items-center justify-center font-bold">
                                    <ImageIcon size={14} />
                                </div>
                                <span className="text-xs font-black text-blue-900 dark:text-blue-200 uppercase tracking-wide">
                                    Photo Attachments (Displayed on Print &amp; PDF)
                                </span>
                            </div>
                            {((numberPlateImage ? 1 : 0) + (lorryBodyImage ? 1 : 0) + (photos?.length || 0)) > 0 && (
                                <span className="bg-blue-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                                    {(numberPlateImage ? 1 : 0) + (lorryBodyImage ? 1 : 0) + (photos?.length || 0)} Photos Added
                                </span>
                            )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {/* Number Plate Photo */}
                            <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-blue-200 dark:border-slate-700 space-y-2">
                                <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 uppercase">Number Plate Photo</label>
                                <input
                                    type="file"
                                    accept="image/*"
                                    className="text-xs text-gray-500 dark:text-slate-400 w-full file:mr-2 file:py-1 file:px-3 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-blue-100 dark:file:bg-blue-950 file:text-blue-700 dark:file:text-blue-300 hover:file:bg-blue-200 cursor-pointer"
                                    onChange={(e) => handleImageUpload('numberPlateImage', e.target.files[0])}
                                />
                                {numberPlateImage ? (
                                    <div className="relative border border-gray-200 dark:border-slate-700 rounded-lg p-1 bg-gray-50 dark:bg-slate-800">
                                        <img src={numberPlateImage} alt="Number Plate Preview" className="h-24 object-contain mx-auto" />
                                        <button
                                            type="button"
                                            onClick={() => setNumberPlateImage('')}
                                            className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-0.5 hover:bg-red-700 shadow"
                                        >
                                            <X size={12} />
                                        </button>
                                    </div>
                                ) : (
                                    <input
                                        type="text"
                                        placeholder="Or paste Image URL..."
                                        className="w-full text-xs px-2.5 py-1.5 border border-gray-200 dark:border-slate-700 rounded bg-gray-50 dark:bg-slate-800 text-gray-900 dark:text-white"
                                        value={numberPlateImage}
                                        onChange={(e) => setNumberPlateImage(e.target.value)}
                                    />
                                )}
                            </div>

                            {/* Lorry Body Photo */}
                            <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-blue-200 dark:border-slate-700 space-y-2">
                                <label className="block text-xs font-bold text-gray-700 dark:text-slate-300 uppercase">Lorry Body Photo</label>
                                <input
                                    type="file"
                                    accept="image/*"
                                    className="text-xs text-gray-500 dark:text-slate-400 w-full file:mr-2 file:py-1 file:px-3 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-blue-100 dark:file:bg-blue-950 file:text-blue-700 dark:file:text-blue-300 hover:file:bg-blue-200 cursor-pointer"
                                    onChange={(e) => handleImageUpload('lorryBodyImage', e.target.files[0])}
                                />
                                {lorryBodyImage ? (
                                    <div className="relative border border-gray-200 dark:border-slate-700 rounded-lg p-1 bg-gray-50 dark:bg-slate-800">
                                        <img src={lorryBodyImage} alt="Lorry Body Preview" className="h-24 object-contain mx-auto" />
                                        <button
                                            type="button"
                                            onClick={() => setLorryBodyImage('')}
                                            className="absolute top-1 right-1 bg-red-600 text-white rounded-full p-0.5 hover:bg-red-700 shadow"
                                        >
                                            <X size={12} />
                                        </button>
                                    </div>
                                ) : (
                                    <input
                                        type="text"
                                        placeholder="Or paste Image URL..."
                                        className="w-full text-xs px-2.5 py-1.5 border border-gray-200 dark:border-slate-700 rounded bg-gray-50 dark:bg-slate-800 text-gray-900 dark:text-white"
                                        value={lorryBodyImage}
                                        onChange={(e) => setLorryBodyImage(e.target.value)}
                                    />
                                )}
                            </div>
                        </div>

                        {/* Additional Inspection Photos (Multiple Upload Allowed) */}
                        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-blue-200 dark:border-slate-700 space-y-3">
                            <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-1">
                                <div>
                                    <label className="block text-xs font-bold text-gray-800 dark:text-slate-200 uppercase">
                                        Additional Vehicle &amp; Damage Photos (Upload Multiple)
                                    </label>
                                    <span className="text-[11px] text-gray-500 dark:text-slate-400">
                                        Select multiple files at once to attach damage inspection, chassis, or repair progress photos.
                                    </span>
                                </div>
                                <span className="text-xs font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 px-2 py-1 rounded border border-blue-100 dark:border-blue-800 self-start sm:self-auto">
                                    {(photos?.length || 0)} photo{(photos?.length || 0) === 1 ? '' : 's'} added
                                </span>
                            </div>

                            <div className="flex items-center gap-3">
                                <input
                                    type="file"
                                    multiple
                                    accept="image/*"
                                    className="text-xs text-gray-600 dark:text-slate-400 w-full file:mr-3 file:py-1.5 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-blue-600 file:text-white hover:file:bg-blue-700 cursor-pointer"
                                    onChange={(e) => {
                                        handleMultiplePhotosUpload(e.target.files);
                                        e.target.value = '';
                                    }}
                                />
                                {(photos?.length || 0) > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setPhotos([])}
                                        className="text-[11px] text-red-600 dark:text-red-400 hover:text-red-800 font-bold whitespace-nowrap px-2.5 py-1.5 bg-red-50 dark:bg-red-950/50 hover:bg-red-100 rounded border border-red-200 dark:border-red-800"
                                    >
                                        Clear All ({photos.length})
                                    </button>
                                )}
                            </div>

                            {/* Gallery Preview of Additional Photos */}
                            {(photos?.length || 0) > 0 && (
                                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2.5 pt-2 border-t border-gray-100 dark:border-slate-700">
                                    {photos.map((src, idx) => (
                                        <div key={idx} className="relative group border border-gray-200 dark:border-slate-700 rounded-lg overflow-hidden bg-gray-50 dark:bg-slate-800 h-24 flex items-center justify-center shadow-xs">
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

                    {/* Modal Footer */}
                    <div className="flex items-center justify-between pt-3 border-t border-gray-200 dark:border-slate-700">
                        <button
                            type="button"
                            onClick={() => {
                                setVehicleNo('');
                                setVehicleModel('');
                                setInsuranceCompany('');
                                setJobCaption('');
                                setNumberPlateImage('');
                                setLorryBodyImage('');
                                setPhotos([]);
                            }}
                            className="text-xs text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-300 font-semibold px-2 py-1 hover:bg-red-50 dark:hover:bg-red-950/50 rounded transition"
                        >
                            Reset / Clear All
                        </button>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setIsVehicleModalOpen(false)}
                                className="px-4 py-2 rounded-lg text-xs font-bold text-gray-700 dark:text-slate-300 bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 transition"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setIsVehicleModalOpen(false);
                                    toast.success('Vehicle details saved!');
                                }}
                                className="px-5 py-2 rounded-lg text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition shadow-sm flex items-center gap-1.5"
                            >
                                <CheckCircle2 size={14} />
                                Done &amp; Save Details
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>

            <ConfirmDialog
                isOpen={isConfirmTermsModalOpen}
                title="Confirm?"
                message="Save these Terms & Conditions as the default? Every new invoice, quotation and estimate will start with this text. This document stays open so you can carry on."
                confirmLabel="Yes, Save"
                cancelLabel="Cancel"
                confirmVariant="primary"
                loading={isSavingDefaultTerms}
                onConfirm={async () => {
                    const termsToSave = {
                        remarks,
                        conditionOfPayments,
                        completionOfWork,
                        validityQuotation,
                        warrantyCondition,
                    };
                    setIsSavingDefaultTerms(true);
                    try {
                        await saveDefaultTerms(termsToSave);
                        setInitialTerms(termsToSave);
                        setIsConfirmTermsModalOpen(false);
                        toast.success('Saved. New documents will use these terms.');
                    } catch (err) {
                        toast.error(err?.response?.data?.message || 'Could not save the default terms. Please try again.');
                    } finally {
                        setIsSavingDefaultTerms(false);
                    }
                }}
                onClose={() => { if (!isSavingDefaultTerms) setIsConfirmTermsModalOpen(false); }}
            />

            {/* Post-Save SMS Prompt Modal (Invoice, Quotation, Estimate) */}
            {postActionSms.isOpen && (
                <ShareDocumentSmsModal
                    isOpen={postActionSms.isOpen}
                    onClose={() => {
                        const cb = postActionSms.onFinish;
                        setPostActionSms({ isOpen: false, docId: null, docType: 'invoice', doc: null, actionTitle: '', defaultPhone: '', onFinish: null });
                        if (typeof cb === 'function') cb();
                    }}
                    documentId={postActionSms.docId}
                    documentType={postActionSms.docType}
                    document={postActionSms.doc}
                    defaultPhone={postActionSms.defaultPhone}
                    isPostAction={true}
                    actionTitle={postActionSms.actionTitle}
                    advanceReceipt={postActionSms.advanceReceipt}
                />
            )}
        </div>
    );
}