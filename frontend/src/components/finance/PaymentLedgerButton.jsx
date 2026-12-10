import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer, Receipt } from 'lucide-react';
import toast from 'react-hot-toast';
import Modal from '../ui/Modal';
import PaymentLedgerPrintView from '../print/PaymentLedgerPrintView';
import { paymentsApi } from '../../features/payments/paymentsApi';
import { useSettings } from '../../features/settings/useSettings';
import { exportElementToPDF, printElementAsPDF, buildDocumentFileName } from '../../utils/dataExport';

/**
 * Payment Receipt button (opens the print view, with Print / Download PDF inside) for the Actions column of quotations,
 * estimates and invoices. The receipt lists every payment for the document with the
 * balance after each one (all payments on one receipt).
 */
export default function PaymentLedgerButton({ documentId }) {
    const [isOpen, setIsOpen] = useState(false);
    const [receipt, setReceipt] = useState(null);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [showLetterhead, setShowLetterhead] = useState(true);
    const viewRef = useRef(null);
    const { data: settingsData } = useSettings();
    const companyInfo = settingsData?.data;

    const open = async () => {
        if (!documentId) return;
        setIsOpen(true);
        setLoading(true);
        setReceipt(null);
        try {
            const res = await paymentsApi.getDocumentLedger(documentId);
            setReceipt(res?.data || null);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Could not load the payment receipt');
            setIsOpen(false);
        } finally {
            setLoading(false);
        }
    };

    const run = async (mode) => {
        if (!viewRef.current || busy) return;
        setBusy(true);
        const id = 'doc-payment-receipt';
        toast.loading(mode === 'print' ? 'Preparing payment receipt for printing...' : 'Preparing payment receipt PDF...', { id });
        try {
            if (mode === 'print') {
                await printElementAsPDF(viewRef.current);
                toast.dismiss(id);
            } else {
                const d = receipt?.document || {};
                await exportElementToPDF(viewRef.current, buildDocumentFileName('payment_receipt', d.number, d.customerName, showLetterhead ? '' : 'no_header'));
                toast.success('Payment receipt downloaded', { id });
            }
        } catch (err) {
            console.error('Payment receipt export error:', err);
            toast.error(mode === 'print' ? 'Failed to print payment receipt' : 'Failed to download payment receipt', { id });
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <button
                type="button"
                onClick={(e) => { e.stopPropagation(); open(); }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition border cursor-pointer bg-white text-slate-700 hover:bg-slate-50 border-slate-300 shadow-xs dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600 dark:hover:bg-slate-700"
                title="Payment Receipt - view, print or download (රිසිට්පත)"
            >
                <Receipt size={14} /> Payment Receipt
            </button>

            {isOpen && createPortal(
            <Modal
                zIndex="z-[60]"
                isOpen={isOpen}
                onClose={() => !busy && setIsOpen(false)}
                title={`Payment Receipt${receipt?.document?.number ? ` - ${receipt.document.number}` : ''}`}
                size="xl"
            >
                <div className="space-y-4" onClick={(e) => e.stopPropagation()}>
                    <div className="flex flex-wrap justify-between items-center gap-2 bg-gray-50 dark:bg-slate-800/80 p-3 rounded-lg border border-gray-200 dark:border-slate-700">
                        <div className="text-xs text-gray-600 dark:text-slate-300 font-medium">
                            {receipt
                                ? `${receipt.entries.length} payment(s) · Balance due LKR ${Number(receipt.totals.balanceDue || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
                                : 'Loading payments...'}
                        </div>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setShowLetterhead((v) => !v)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${showLetterhead ? 'bg-white text-gray-700 border-gray-300' : 'bg-amber-700 text-white border-amber-700'}`}
                            >
                                {showLetterhead ? 'With Header' : '✓ Without Header'}
                            </button>
                            <button
                                type="button"
                                disabled={!receipt || busy}
                                onClick={() => run('print')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm transition disabled:opacity-50"
                            >
                                <Printer size={15} /> Print
                            </button>
                            <button
                                type="button"
                                disabled={!receipt || busy}
                                onClick={() => run('pdf')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition disabled:opacity-50"
                            >
                                <Download size={15} /> Download PDF
                            </button>
                        </div>
                    </div>
                    <div className="overflow-x-auto bg-gray-100 dark:bg-slate-900/60 p-2 sm:p-4 rounded-xl">
                        {loading && <div className="text-sm text-gray-500 py-10 text-center">Loading payment receipt...</div>}
                        {receipt && (
                            <PaymentLedgerPrintView
                                ref={viewRef}
                                ledger={receipt}
                                companyInfo={companyInfo}
                                showLetterhead={showLetterhead}
                            />
                        )}
                    </div>
                </div>
            </Modal>,
            document.body
            )}
        </>
    );
}
