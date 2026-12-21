import { useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer, Download, Eye, Edit, CheckCircle, FileText, ExternalLink } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/axios';
import PageHeader from '../components/ui/PageHeader';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Badge from '../components/ui/Badge';
import Modal from '../components/ui/Modal';
import DocumentPrintView from '../components/print/DocumentPrintView';
import DocumentPaymentAudit from '../components/finance/DocumentPaymentAudit';
import { useSettings } from '../features/settings/useSettings';
import { usePermission } from '../hooks/usePermission';
import { exportElementToPDF, printElementAsPDF, buildDocumentFileName } from '../utils/dataExport';
import { todayStr } from '../utils/localDate';

const statusVariant = {
    draft: 'default', sent: 'info', accepted: 'success', rejected: 'danger',
    converted: 'primary', cancelled: 'danger',
};

/**
 * Full page for one quotation / estimate, laid out like the invoice detail page:
 * customer & vehicle, line items, payment history, and a summary on the right.
 */
export default function QuotationDetailPage() {
    const { id } = useParams();
    const navigate = useNavigate();
    const { hasPermission, isAdmin } = usePermission();
    const canEdit = isAdmin || hasPermission('sales.edit');
    const { data: settingsData } = useSettings();
    const settings = settingsData?.data;

    const [includeHeader, setIncludeHeader] = useState(true);
    const [isPreviewOpen, setIsPreviewOpen] = useState(false);
    const printRef = useRef();

    // Quick advance payment
    const [isPayOpen, setIsPayOpen] = useState(false);
    const [payAmount, setPayAmount] = useState('');
    const [payMethod, setPayMethod] = useState('cash');
    const [payBankAccountId, setPayBankAccountId] = useState('');
    const [payReference, setPayReference] = useState('');
    const [payPhone, setPayPhone] = useState('');
    const [sendPaySms, setSendPaySms] = useState(true);
    const [isSavingPay, setIsSavingPay] = useState(false);
    const [historyKey, setHistoryKey] = useState(0);

    const { data, isLoading, isError, refetch } = useQuery({
        queryKey: ['quotation', id],
        queryFn: async () => (await api.get(`/crm/quotations/${id}`)).data,
        enabled: !!id,
    });
    const q = data?.data;

    const { data: bankAccountsData } = useQuery({
        queryKey: ['bankAccounts'],
        queryFn: async () => (await api.get('/finance/bank-accounts')).data?.data || [],
        enabled: isPayOpen,
    });
    const bankAccounts = bankAccountsData || [];

    const fmt = (n) => new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', minimumFractionDigits: 2 }).format(n || 0);
    const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-LK') : '—');

    if (isLoading) return <div className="py-16 text-center text-gray-500">Loading...</div>;
    if (isError || !q) {
        return (
            <div className="py-16 text-center text-gray-500">
                Document not found.
                <div className="mt-3"><Button variant="outline" size="sm" onClick={() => navigate(-1)}>Go back</Button></div>
            </div>
        );
    }

    const isEstimate = q.documentType === 'estimate';
    const docLabel = isEstimate ? 'Estimate' : 'Quotation';
    const docNumber = q.quoteNumber || q.quotationCode || '';
    const isConverted = q.status === 'converted' || !!q.convertedInvoiceId;
    const isCancelled = q.status === 'cancelled';
    const paid = Number(q.advanceAmount || 0);
    const balance = q.balanceAmount !== undefined ? Number(q.balanceAmount) : Math.max(0, Number(q.grandTotal || 0) - paid);
    const customerName = q.vehicleOwner || q.customerName || q.customerId?.displayName || q.customerId?.companyName || '';
    const backUrl = `/invoices?tab=${isEstimate ? 'estimates' : 'quotations'}`;
    const items = Array.isArray(q.items) ? q.items : [];
    const itemsSubtotal = items.reduce((s, it) => s + Number(it.subtotal || (it.quantity || 0) * (it.unitPrice || 0)), 0);
    const printDoc = { ...q, documentType: q.documentType || 'quotation' };

    const fileName = () => buildDocumentFileName(q.documentType || 'quotation', docNumber, customerName, includeHeader ? '' : 'no_header');

    const handlePrint = () => {
        if (printRef.current) printElementAsPDF(printRef.current);
    };
    const handleDownload = () => {
        if (printRef.current) exportElementToPDF(printRef.current, fileName());
    };

    const openPay = () => {
        setPayAmount(balance > 0 ? balance : '');
        setPayMethod('cash');
        setPayBankAccountId('');
        setPayReference('');
        setPayPhone(q.customerPhone || q.customerId?.primaryContact?.mobile || q.customerId?.primaryContact?.phone || q.whatsappNum || '');
        setSendPaySms(true);
        setIsPayOpen(true);
    };

    const handlePaySubmit = async (e) => {
        e.preventDefault();
        const pVal = Number(payAmount);
        if (isNaN(pVal) || pVal <= 0) { toast.error('Please enter a valid payment amount'); return; }
        if (pVal > balance + 0.01) { toast.error(`Payment amount exceeds balance due of LKR ${balance.toLocaleString()}`); return; }
        if ((payMethod === 'cheque' || payMethod === 'bank_transfer') && !payBankAccountId) {
            toast.error('Please choose the bank account'); return;
        }
        setIsSavingPay(true);
        try {
            await api.post('/payments', {
                direction: 'received',
                customerId: q.customerId?._id || q.customerId || undefined,
                partyName: customerName || 'Valued Customer',
                customerPhone: payPhone || undefined,
                vehicleNo: q.vehicleNo || '',
                amount: pVal,
                method: payMethod,
                bankAccountId: (payMethod === 'cheque' || payMethod === 'bank_transfer') ? payBankAccountId : undefined,
                paymentDate: todayStr(),
                sendSms: sendPaySms,
                allocations: [{
                    documentType: q.documentType || 'quotation',
                    documentId: q._id,
                    documentNumber: docNumber,
                    amount: pVal,
                    docTotal: q.grandTotal,
                    balanceDue: Math.max(0, balance - pVal),
                }],
                notes: payReference || `Advance payment for ${docLabel} ${docNumber}`,
                transactionReference: payReference || undefined,
            });
            toast.success(`Payment of LKR ${pVal.toLocaleString()} recorded${sendPaySms ? ' (SMS receipt sent)' : ''}`);
            setIsPayOpen(false);
            await refetch();
            setHistoryKey((k) => k + 1);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to record payment');
        } finally {
            setIsSavingPay(false);
        }
    };

    return (
        <div>
            <PageHeader
                title={<span className="inline-flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <span className="break-all">{docLabel} {docNumber}</span>
                    <Badge variant={statusVariant[q.status] || 'default'}>{q.status || 'draft'}</Badge>
                    {paid > 0 && balance <= 0 && <Badge variant="success">paid</Badge>}
                    {paid > 0 && balance > 0 && <Badge variant="info">partially paid</Badge>}
                </span>}
                description={<div>Issued {fmtDate(q.date || q.createdAt)}{q.terms?.validUntil ? ` · Valid until ${fmtDate(q.terms.validUntil)}` : ''}</div>}
                actions={
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
                        <Button variant="outline" size="sm" onClick={() => navigate(backUrl)} title={`Back to ${docLabel}s`}>
                            <ArrowLeft size={14} className="sm:mr-1" /> <span className="hidden sm:inline">Back</span>
                        </Button>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setIsPreviewOpen(true)}
                            className="border-blue-300 text-blue-700 bg-blue-50/60 hover:bg-blue-100 font-bold"
                            title="A4 print preview"
                        >
                            <Eye size={14} className="sm:mr-1" /> <span className="hidden sm:inline">Preview</span>
                        </Button>
                        <div className="flex items-center rounded-lg border border-gray-300 bg-white p-0.5 text-xs font-semibold shadow-xs">
                            <button
                                type="button"
                                onClick={() => setIncludeHeader(true)}
                                className={`px-1.5 sm:px-2.5 py-1 rounded-md transition-all ${includeHeader ? 'bg-blue-600 text-white font-bold shadow-xs' : 'text-gray-600 hover:text-gray-900'}`}
                            >
                                <span className="hidden sm:inline">With</span> Header
                            </button>
                            <button
                                type="button"
                                onClick={() => setIncludeHeader(false)}
                                className={`px-1.5 sm:px-2.5 py-1 rounded-md transition-all ${!includeHeader ? 'bg-amber-600 text-white font-bold shadow-xs' : 'text-gray-600 hover:text-gray-900'}`}
                            >
                                No Header
                            </button>
                        </div>
                        <Button variant="outline" size="sm" onClick={handlePrint} title="Print">
                            <Printer size={14} className="sm:mr-1" /> <span className="hidden sm:inline">Print</span>
                        </Button>
                        <Button variant="outline" size="sm" onClick={handleDownload} title="Download PDF">
                            <Download size={14} className="sm:mr-1" /> <span className="hidden sm:inline">PDF</span>
                        </Button>
                        {canEdit && !isConverted && !isCancelled && (
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => navigate(`/invoices/new?type=${isEstimate ? 'estimate' : 'quotation'}&edit=${q._id}`)}
                                title="Edit"
                            >
                                <Edit size={14} className="sm:mr-1" /> <span className="hidden sm:inline">Edit</span>
                            </Button>
                        )}
                        {canEdit && !isConverted && !isCancelled && balance > 0 && (
                            <Button variant="primary" size="sm" className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold" onClick={openPay} title="Record Payment">
                                <CheckCircle size={14} className="sm:mr-1" /> <span className="hidden sm:inline">Pay / Record Payment</span>
                            </Button>
                        )}
                    </div>
                }
            />

            {isConverted && q.convertedInvoiceId && (
                <div className="mb-6 p-3.5 rounded-xl border border-purple-200 dark:border-purple-800 bg-purple-50/70 dark:bg-purple-950/30 text-purple-900 dark:text-purple-200 flex items-center justify-between gap-4 flex-wrap">
                    <div className="flex items-center gap-2.5">
                        <div className="p-1.5 bg-purple-600 text-white rounded-lg"><FileText size={16} /></div>
                        <span className="text-sm font-medium">This {docLabel.toLowerCase()} was converted to an invoice.</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => navigate(`/invoices/${q.convertedInvoiceId?._id || q.convertedInvoiceId}`)}
                        className="text-xs font-bold text-purple-700 dark:text-purple-300 hover:underline inline-flex items-center gap-1"
                    >
                        Open Invoice <ExternalLink size={12} />
                    </button>
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-6">
                    <Card className="p-3 sm:p-6">
                        <h3 className="text-sm font-semibold text-gray-700 mb-4">Customer & Vehicle Details</h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                            <div>
                                <p className="text-xs text-gray-500 uppercase mb-1">Customer / Owner</p>
                                <p className="font-medium">{customerName || '—'}</p>
                                {q.customerPhone && <p className="text-sm text-gray-600">{q.customerPhone}</p>}
                                {q.insuranceCompany && <p className="text-sm text-gray-600 font-semibold mt-1">Insurance: {q.insuranceCompany}</p>}
                                {q.customerAddress && <p className="text-sm text-gray-600 mt-2 whitespace-pre-wrap">{q.customerAddress}</p>}
                            </div>
                            <div>
                                <p className="text-xs text-gray-500 uppercase mb-1">Vehicle Metadata</p>
                                {q.vehicleNo && <p className="text-sm text-blue-700 font-bold font-mono">Vehicle No: {q.vehicleNo}</p>}
                                {q.vehicleModel && <p className="text-sm text-gray-600">Model: {q.vehicleModel}</p>}
                                {q.jobCaption && <p className="text-sm text-gray-600">Job: {q.jobCaption}</p>}
                            </div>
                        </div>
                        {(q.numberPlateImage || q.lorryBodyImage) && (
                            <div className="mt-4 pt-4 border-t grid grid-cols-1 sm:grid-cols-2 gap-4">
                                {q.numberPlateImage && (
                                    <div>
                                        <p className="text-xs font-bold text-gray-500 uppercase mb-2">Number Plate Photo</p>
                                        <img src={q.numberPlateImage} alt="Number Plate" className="h-32 object-contain rounded border bg-gray-50 p-1" />
                                    </div>
                                )}
                                {q.lorryBodyImage && (
                                    <div>
                                        <p className="text-xs font-bold text-gray-500 uppercase mb-2">Lorry Body Photo</p>
                                        <img src={q.lorryBodyImage} alt="Lorry Body" className="h-32 object-contain rounded border bg-gray-50 p-1" />
                                    </div>
                                )}
                            </div>
                        )}
                    </Card>

                    <Card>
                        <div className="px-3 sm:px-6 py-4 border-b">
                            <h3 className="text-sm font-semibold text-gray-700">Line Items</h3>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full">
                                <thead className="bg-gray-50 border-b">
                                    <tr>
                                        <th className="px-4 py-2 text-left text-xs font-semibold text-gray-600">Item</th>
                                        <th className="px-4 py-2 text-right text-xs font-semibold text-gray-600">Qty</th>
                                        <th className="px-4 py-2 text-right text-xs font-semibold text-gray-600">Price</th>
                                        <th className="px-4 py-2 text-right text-xs font-semibold text-gray-600">Discount</th>
                                        <th className="px-4 py-2 text-right text-xs font-semibold text-gray-600">Total</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y">
                                    {items.map((item, idx) => {
                                        const lineTotal = item.subtotal !== undefined && item.subtotal !== null
                                            ? Number(item.subtotal)
                                            : Number(item.quantity || 0) * Number(item.unitPrice || 0) - Number(item.discount || 0);
                                        return (
                                            <tr key={item._id || idx}>
                                                <td className="px-4 py-3">
                                                    <p className="font-medium text-sm text-gray-900">{item.productName || item.product?.name}</p>
                                                    {item.productTranslation && <p className="text-xs text-blue-600 font-medium">{item.productTranslation}</p>}
                                                    {item.description && <p className="text-xs text-gray-600 mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{item.description}</p>}
                                                </td>
                                                <td className="px-4 py-3 text-right text-sm">{item.quantity}</td>
                                                <td className="px-4 py-3 text-right text-sm">{fmt(item.unitPrice)}</td>
                                                <td className="px-4 py-3 text-right text-sm font-mono text-red-600">{Number(item.discount || 0) > 0 ? `-${fmt(item.discount)}` : '-'}</td>
                                                <td className="px-4 py-3 text-right text-sm font-semibold">{fmt(lineTotal)}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </Card>

                    <DocumentPaymentAudit
                        key={historyKey}
                        documentId={q._id}
                        onPaymentCancelled={refetch}
                        docTotal={q.grandTotal}
                        balanceDue={balance}
                    />

                    {(q.notes || q.remarks) && (
                        <Card className="p-6">
                            <h3 className="text-sm font-semibold text-gray-700 mb-2">Notes</h3>
                            {q.notes && <p className="text-sm whitespace-pre-wrap">{q.notes}</p>}
                            {q.remarks && <p className="text-sm whitespace-pre-wrap mt-2 text-gray-600">{q.remarks}</p>}
                        </Card>
                    )}
                </div>

                <div className="space-y-6">
                    <Card className="p-3 sm:p-6">
                        <h3 className="text-sm font-semibold text-gray-700 mb-4">Summary</h3>
                        <div className="space-y-2 text-sm">
                            <div className="flex justify-between"><span className="text-gray-500">Subtotal</span><span>{fmt(q.totalAmount || itemsSubtotal)}</span></div>
                            {Number(q.discount || 0) > 0 && <div className="flex justify-between"><span className="text-gray-500">Discount</span><span className="text-red-600">-{fmt(q.discount)}</span></div>}
                            {Number(q.laborCost || 0) > 0 && <div className="flex justify-between"><span className="text-gray-500">Labour</span><span>{fmt(q.laborCost)}</span></div>}
                            {Number(q.tax || 0) > 0 && <div className="flex justify-between"><span className="text-gray-500">Tax</span><span>{fmt(q.tax)}</span></div>}
                            <div className="flex justify-between pt-2 border-t font-semibold"><span>Grand Total</span><span>{fmt(q.grandTotal)}</span></div>
                            <div className="flex justify-between text-green-700"><span>Paid</span><span>{fmt(paid)}</span></div>
                            <div className={`flex justify-between pt-2 border-t font-bold ${balance > 0 ? 'text-red-600' : 'text-gray-900'}`}><span>Balance Due</span><span>{fmt(balance)}</span></div>
                        </div>
                    </Card>

                    <Card className="p-3 sm:p-6">
                        <h3 className="text-sm font-semibold text-gray-700 mb-4">Details</h3>
                        <div className="space-y-2 text-sm">
                            <div className="flex justify-between"><span className="text-gray-500">{docLabel} Date</span><span>{fmtDate(q.date || q.createdAt)}</span></div>
                            {q.terms?.validUntil && <div className="flex justify-between"><span className="text-gray-500">Valid Until</span><span>{fmtDate(q.terms.validUntil)}</span></div>}
                            <div className="flex justify-between"><span className="text-gray-500">Type</span><span>{docLabel}</span></div>
                            <div className="flex justify-between"><span className="text-gray-500">Status</span><span className="capitalize">{q.status || 'draft'}</span></div>
                            {q.salesRep && <div className="flex justify-between"><span className="text-gray-500">Sales Rep</span><span>{q.salesRep}</span></div>}
                            {q.branch && <div className="flex justify-between"><span className="text-gray-500">Branch</span><span>{q.branch}</span></div>}
                            {q.createdBy?.firstName && <div className="flex justify-between"><span className="text-gray-500">Created By</span><span>{q.createdBy.firstName} {q.createdBy.lastName || ''}</span></div>}
                        </div>
                    </Card>
                </div>
            </div>

            {/* Hidden print copy used by Print / PDF */}
            <div style={{ position: 'fixed', left: '-9999px', top: 0, width: '210mm', pointerEvents: 'none', zIndex: -100 }}>
                <DocumentPrintView ref={printRef} document={printDoc} companyInfo={settings} hideToolbar={true} hideLetterheadHeader={!includeHeader} />
            </div>

            <Modal isOpen={isPreviewOpen} onClose={() => setIsPreviewOpen(false)} title={`${docLabel} ${docNumber} — A4 Preview`} size="xl">
                <div className="space-y-4">
                    <div className="max-h-[70vh] overflow-y-auto p-2 bg-gray-100 rounded-xl">
                        <DocumentPrintView document={printDoc} companyInfo={settings} hideToolbar={true} hideLetterheadHeader={!includeHeader} />
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
                        <Button variant="outline" size="sm" onClick={handlePrint}><Printer size={14} className="mr-1" /> Print</Button>
                        <Button variant="outline" size="sm" onClick={handleDownload}><Download size={14} className="mr-1" /> PDF</Button>
                    </div>
                </div>
            </Modal>

            <Modal isOpen={isPayOpen} onClose={() => !isSavingPay && setIsPayOpen(false)} title={`Record Payment — ${docLabel} ${docNumber}`} size="md">
                <form onSubmit={handlePaySubmit} className="space-y-3">
                    <div className="flex justify-between text-sm bg-gray-50 dark:bg-slate-800 rounded-lg p-3 border border-gray-200 dark:border-slate-700">
                        <span className="text-gray-500">Balance due</span>
                        <span className="font-bold">{fmt(balance)}</span>
                    </div>
                    <div>
                        <label className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1">Amount (LKR)</label>
                        <input type="number" step="0.01" min="0" value={payAmount} onChange={(e) => setPayAmount(e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-800" required />
                    </div>
                    <div>
                        <label className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1">Method</label>
                        <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-800">
                            <option value="cash">Cash</option>
                            <option value="cheque">Cheque</option>
                            <option value="bank_transfer">Bank Transfer</option>
                        </select>
                    </div>
                    {(payMethod === 'cheque' || payMethod === 'bank_transfer') && (
                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1">Bank Account</label>
                            <select value={payBankAccountId} onChange={(e) => setPayBankAccountId(e.target.value)}
                                className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-800">
                                <option value="">Select account</option>
                                {bankAccounts.map((b) => (
                                    <option key={b._id} value={b._id}>{b.bankName} - {b.accountNumber}</option>
                                ))}
                            </select>
                        </div>
                    )}
                    <div>
                        <label className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1">Reference / Notes</label>
                        <input type="text" value={payReference} onChange={(e) => setPayReference(e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-800" />
                    </div>
                    <div>
                        <label className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1">Customer Phone (SMS)</label>
                        <input type="text" value={payPhone} onChange={(e) => setPayPhone(e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-800" />
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={sendPaySms} onChange={(e) => setSendPaySms(e.target.checked)} />
                        Send SMS receipt to customer
                    </label>
                    <div className="flex justify-end gap-2 pt-3 border-t border-gray-100 dark:border-slate-700">
                        <Button type="button" variant="outline" size="sm" onClick={() => setIsPayOpen(false)} disabled={isSavingPay}>Cancel</Button>
                        <Button type="submit" variant="primary" size="sm" className="bg-emerald-600 hover:bg-emerald-700" disabled={isSavingPay}>
                            {isSavingPay ? 'Saving...' : 'Record Payment'}
                        </Button>
                    </div>
                </form>
            </Modal>
        </div>
    );
}
