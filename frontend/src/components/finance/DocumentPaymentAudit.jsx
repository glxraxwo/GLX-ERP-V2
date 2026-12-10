import { useState, useEffect, useRef } from 'react';
import { Clock, AlertCircle, Download, Printer, Ban } from 'lucide-react';
import toast from 'react-hot-toast';
import axios from 'axios';
import { getApiUrl } from '../../api/config';
import { paymentsApi } from '../../features/payments/paymentsApi';
import Modal from '../ui/Modal';
import PaymentReceiptPrintView from '../print/PaymentReceiptPrintView';
import { exportElementToPDF, printElementAsPDF, buildPaymentFileName } from '../../utils/dataExport';
import { useSettings } from '../../features/settings/useSettings';
import PaymentLedgerButton from './PaymentLedgerButton';

export default function DocumentPaymentAudit({ documentId, title = 'Payment History', onPaymentCancelled, docTotal, balanceDue }) {
    const [summary, setSummary] = useState(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState(null);
    const [previewPayment, setPreviewPayment] = useState(null);
    const [cancellingPayment, setCancellingPayment] = useState(null);
    const [cancelReason, setCancelReason] = useState('');
    const [isCancelling, setIsCancelling] = useState(false);
    const printModalRef = useRef(null);
    const directExportRef = useRef(null);
    const [directExportPayment, setDirectExportPayment] = useState(null);
    const { data: settingsData } = useSettings();
    const companyInfo = settingsData?.data;

    useEffect(() => {
        if (!documentId) return;
        setIsLoading(true);
        setError(null);

        paymentsApi.getDocumentSummary(documentId)
            .then((res) => {
                setSummary(res);
                setIsLoading(false);
            })
            .catch((err) => {
                console.error('Failed to load document payment history summary:', err);
                setError('Unable to fetch payment history.');
                setIsLoading(false);
            });
    }, [documentId]);

    const handleConfirmCancelPayment = async () => {
        if (!cancellingPayment) return;
        setIsCancelling(true);
        try {
            await paymentsApi.cancel(cancellingPayment.paymentId, { reason: cancelReason || 'Cancelled by user' });
            toast.success(`Payment ${cancellingPayment.paymentNumber} has been cancelled successfully`);
            setCancellingPayment(null);
            setCancelReason('');
            const res = await paymentsApi.getDocumentSummary(documentId);
            setSummary(res);
            if (onPaymentCancelled) {
                onPaymentCancelled();
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to cancel payment');
        } finally {
            setIsCancelling(false);
        }
    };

    const handleDownloadReceipt = async (paymentId, paymentNumber, isVoucher) => {
        let filename = buildPaymentFileName({ _id: paymentId, paymentNumber, direction: isVoucher ? 'paid' : 'received' });

        toast.loading('Downloading PDF...', { id: 'audit-receipt' });
        try {
            const token = localStorage.getItem('token');
            const res = await axios.get(`${getApiUrl()}/payments/${paymentId}`, {
                headers: token ? { Authorization: `Bearer ${token}` } : {}
            });
            const fullPayment = res.data?.data || { _id: paymentId, paymentNumber, direction: isVoucher ? 'paid' : 'received' };
            // Use the full record so the customer name is included in the file name
            filename = buildPaymentFileName(fullPayment);

            setDirectExportPayment(fullPayment);
            setTimeout(async () => {
                try {
                    if (directExportRef.current) {
                        await exportElementToPDF(directExportRef.current, filename);
                        toast.success('Downloaded successfully', { id: 'audit-receipt' });
                    } else {
                        throw new Error('Export ref missing');
                    }
                } catch (err) {
                    console.warn('In-browser PDF export failed, fallback to server:', err);
                    const fallbackRes = await axios.get(`${getApiUrl()}/payments/${paymentId}/receipt`, {
                        responseType: 'blob',
                        headers: token ? { Authorization: `Bearer ${token}` } : {}
                    });
                    const blob = new Blob([fallbackRes.data], { type: 'application/pdf' });
                    const link = document.createElement('a');
                    link.href = window.URL.createObjectURL(blob);
                    link.download = filename;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                    toast.success('Downloaded successfully', { id: 'audit-receipt' });
                } finally {
                    setDirectExportPayment(null);
                }
            }, 500);
        } catch (err) {
            console.error('Download error:', err);
            toast.error('Failed to download PDF', { id: 'audit-receipt' });
            setDirectExportPayment(null);
        }
    };

    const handlePrintReceipt = async (paymentId, paymentObj) => {
        const token = localStorage.getItem('token');
        toast.loading('Loading receipt...', { id: 'audit-receipt' });
        try {
            const res = await axios.get(`${getApiUrl()}/payments/${paymentId}`, {
                headers: token ? { Authorization: `Bearer ${token}` } : {}
            });
            if (res.data?.data) {
                setPreviewPayment(res.data.data);
            } else {
                setPreviewPayment(paymentObj);
            }
            toast.dismiss('audit-receipt');
        } catch (err) {
            setPreviewPayment(paymentObj);
            toast.dismiss('audit-receipt');
        }
    };

    if (!documentId) return null;

    const money = (n) => Number(n || 0).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const methodText = (p) => {
        const m = { cash: 'Cash', cheque: 'Cheque', bank_transfer: 'Bank Transfer', online: 'Online', card: 'Card' }[p.method] || String(p.method || '').replace(/_/g, ' ');
        return p.chequeNumber ? `${m} #${p.chequeNumber}` : m;
    };
    const activeCount = summary?.payments?.filter((p) => p.status !== 'cancelled').length || 0;
    const hasDocTotals = docTotal !== undefined && docTotal !== null;
    const paidSoFar = summary?.totalPaidSoFar || 0;
    const balance = hasDocTotals ? (balanceDue !== undefined && balanceDue !== null ? balanceDue : Math.max(0, Number(docTotal) - paidSoFar)) : null;
    const iconBtn = 'inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-700 transition cursor-pointer';

    return (
        <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm my-6 overflow-hidden">
            {/* Header */}
            <div className="px-5 py-4 flex items-center justify-between gap-3 flex-wrap border-b border-slate-200 dark:border-slate-700">
                <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {summary ? `${activeCount} payment${activeCount === 1 ? '' : 's'} recorded` : 'Receipts recorded for this document'}
                    </p>
                </div>
                {summary?.count > 0 && <PaymentLedgerButton documentId={documentId} />}
            </div>

            {/* Totals */}
            {summary && (
                <div className={`grid ${hasDocTotals ? 'grid-cols-3' : 'grid-cols-1'} divide-x divide-slate-200 dark:divide-slate-700 border-b border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/30`}>
                    {hasDocTotals && (
                        <div className="px-5 py-3">
                            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Document Total</p>
                            <p className="text-base font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">LKR {money(docTotal)}</p>
                        </div>
                    )}
                    <div className="px-5 py-3">
                        <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Total Paid</p>
                        <p className="text-base font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">LKR {money(paidSoFar)}</p>
                    </div>
                    {hasDocTotals && (
                        <div className="px-5 py-3">
                            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Balance Due</p>
                            <p className={`text-base font-semibold tabular-nums mt-0.5 ${balance > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-900 dark:text-white'}`}>LKR {money(balance)}</p>
                        </div>
                    )}
                </div>
            )}

            <div>
                {isLoading ? (
                    <div className="flex items-center gap-2 text-slate-500 text-sm px-5 py-6">
                        <Clock className="w-4 h-4 animate-spin" />
                        Loading payments...
                    </div>
                ) : error ? (
                    <div className="text-sm text-rose-600 flex items-center gap-2 px-5 py-4">
                        <AlertCircle className="w-4 h-4" />
                        {error}
                    </div>
                ) : summary?.payments?.length > 0 ? (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                                    <th className="px-5 py-2.5 font-medium">Date</th>
                                    <th className="px-3 py-2.5 font-medium">Receipt No</th>
                                    <th className="px-3 py-2.5 font-medium">Method</th>
                                    <th className="px-3 py-2.5 font-medium">Received By</th>
                                    <th className="px-3 py-2.5 font-medium text-right">Amount (LKR)</th>
                                    <th className="px-3 py-2.5 font-medium">Status</th>
                                    <th className="px-5 py-2.5 font-medium text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-slate-700 dark:text-slate-200">
                                {summary.payments.map((p) => {
                                    const isVoucher = p.direction === 'paid' || !!p.voucherType;
                                    const isCancelled = p.status === 'cancelled';
                                    const note = isCancelled && p.cancellationReason ? `Cancelled: ${p.cancellationReason}` : (p.signatureNote || p.notes || '');
                                    return (
                                        <tr key={p.paymentId} className={`hover:bg-slate-50 dark:hover:bg-slate-700/30 ${isCancelled ? 'text-slate-400 dark:text-slate-500' : ''}`}>
                                            <td className="px-5 py-3 whitespace-nowrap">{new Date(p.paymentDate).toLocaleDateString('en-GB')}</td>
                                            <td className="px-3 py-3">
                                                <div className="font-medium text-slate-900 dark:text-white whitespace-nowrap">
                                                    {p.paymentNumber}
                                                    {isVoucher && <span className="ml-1.5 text-[11px] font-normal text-slate-500">({p.voucherType ? p.voucherType.replace(/_/g, ' ') : 'voucher'})</span>}
                                                </div>
                                                {note && <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-[260px] truncate" title={note}>{note}</div>}
                                            </td>
                                            <td className="px-3 py-3 whitespace-nowrap">{methodText(p)}</td>
                                            <td className="px-3 py-3 whitespace-nowrap">{p.handledBy}</td>
                                            <td className={`px-3 py-3 text-right tabular-nums font-semibold whitespace-nowrap ${isCancelled ? 'line-through' : (isVoucher ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-white')}`}>
                                                {isVoucher ? '-' : ''}{money(p.amount)}
                                            </td>
                                            <td className="px-3 py-3 whitespace-nowrap">
                                                {isCancelled ? (
                                                    <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">Cancelled</span>
                                                ) : (
                                                    <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">Paid</span>
                                                )}
                                            </td>
                                            <td className="px-5 py-2 text-right whitespace-nowrap">
                                                <div className="inline-flex items-center gap-0.5">
                                                    <button type="button" onClick={() => handlePrintReceipt(p.paymentId, p)} className={iconBtn} title="Print receipt">
                                                        <Printer className="w-4 h-4" />
                                                    </button>
                                                    <button type="button" onClick={() => handleDownloadReceipt(p.paymentId, p.paymentNumber, isVoucher)} className={iconBtn} title="Download receipt PDF">
                                                        <Download className="w-4 h-4" />
                                                    </button>
                                                    {!isCancelled && (
                                                        <button
                                                            type="button"
                                                            onClick={() => { setCancellingPayment(p); setCancelReason(''); }}
                                                            className={`${iconBtn} hover:!text-rose-600 hover:!bg-rose-50 dark:hover:!bg-rose-950/40`}
                                                            title="Cancel payment"
                                                        >
                                                            <Ban className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                ) : summary ? (
                    <p className="text-sm text-slate-500 px-5 py-6">No payments recorded for this document yet.</p>
                ) : null}
            </div>

            {/* Print Official Receipt Modal */}
            <Modal
                isOpen={!!previewPayment}
                onClose={() => setPreviewPayment(null)}
                title={`Print ${previewPayment?.direction === 'paid' ? 'Payment Voucher' : 'Payment Receipt'} - ${previewPayment?.paymentNumber || ''}`}
                size="xl"
            >
                {previewPayment && (
                    <div className="space-y-4">
                        <div className="flex justify-between items-center bg-gray-50 dark:bg-slate-800/80 p-3 rounded-lg border border-gray-200 dark:border-slate-700 no-print">
                            <div className="text-xs text-gray-600 dark:text-slate-300 font-medium">
                                Review official receipt layout below with your company letterhead options.
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (printModalRef.current) {
                                            printElementAsPDF(printModalRef.current);
                                        } else {
                                            window.print();
                                        }
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm transition cursor-pointer"
                                >
                                    <Printer size={15} /> Print Now
                                </button>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        if (!previewPayment || !printModalRef.current) return;
                                        await exportElementToPDF(printModalRef.current, buildPaymentFileName(previewPayment));
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition cursor-pointer"
                                >
                                    <Download size={15} /> Download PDF
                                </button>
                            </div>
                        </div>
                        <div className="overflow-x-auto bg-gray-100 dark:bg-slate-900/60 p-2 sm:p-4 rounded-xl flex justify-center">
                            <PaymentReceiptPrintView
                                ref={printModalRef}
                                payment={previewPayment}
                                companyInfo={companyInfo}
                                hideToolbar={false}
                            />
                        </div>
                    </div>
                )}
            </Modal>

            {/* Cancel Payment Confirmation Modal */}
            <Modal
                isOpen={!!cancellingPayment}
                onClose={() => !isCancelling && setCancellingPayment(null)}
                title={`Cancel Payment - ${cancellingPayment?.paymentNumber || ''}`}
                size="md"
            >
                {cancellingPayment && (
                    <div className="space-y-4">
                        <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl text-xs text-red-800 dark:text-red-300">
                            <p className="font-bold mb-1">⚠️ Warning: Are you sure you want to cancel this payment?</p>
                            <p>
                                Cancelling payment <span className="font-mono font-bold">{cancellingPayment.paymentNumber}</span> for <span className="font-bold">LKR {(cancellingPayment.amount || 0).toLocaleString('en-LK', { minimumFractionDigits: 2 })}</span> will automatically reverse the settlement and restore the balance due on this document.
                            </p>
                        </div>

                        <div>
                            <label className="block text-xs font-semibold text-gray-700 dark:text-slate-300 mb-1">
                                Cancellation Reason (Required)
                            </label>
                            <textarea
                                value={cancelReason}
                                onChange={(e) => setCancelReason(e.target.value)}
                                placeholder="E.g. Customer requested refund, duplicate entry, incorrect payment amount..."
                                rows={3}
                                className="w-full text-xs p-2.5 border border-gray-300 dark:border-slate-700 rounded-xl bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 focus:ring-2 focus:ring-red-500"
                            />
                        </div>

                        <div className="flex justify-end items-center gap-2 pt-2 border-t border-gray-200 dark:border-slate-700">
                            <button
                                type="button"
                                disabled={isCancelling}
                                onClick={() => setCancellingPayment(null)}
                                className="px-4 py-2 text-xs font-semibold text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-xl transition"
                            >
                                Back / Keep Payment
                            </button>
                            <button
                                type="button"
                                disabled={isCancelling}
                                onClick={handleConfirmCancelPayment}
                                className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl shadow-xs transition disabled:opacity-50 flex items-center gap-1.5"
                            >
                                <Ban size={14} />
                                {isCancelling ? 'Cancelling Payment...' : 'Yes, Cancel Payment'}
                            </button>
                        </div>
                    </div>
                )}
            </Modal>

            {/* Offscreen print renderer for direct row/card PDF downloads */}
            {directExportPayment && (
                <div style={{ position: 'fixed', left: '-9999px', top: 0, width: '210mm', pointerEvents: 'none', zIndex: -100 }}>
                    <PaymentReceiptPrintView
                        ref={directExportRef}
                        payment={directExportPayment}
                        companyInfo={companyInfo}
                        hideToolbar={true}
                        hideLetterheadHeader={false}
                    />
                </div>
            )}
        </div>
    );
}
