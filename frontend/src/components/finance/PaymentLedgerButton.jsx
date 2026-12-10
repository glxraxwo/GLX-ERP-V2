import { useRef, useState } from 'react';
import { BookOpen, Download, Printer } from 'lucide-react';
import toast from 'react-hot-toast';
import Modal from '../ui/Modal';
import PaymentLedgerPrintView from '../print/PaymentLedgerPrintView';
import { paymentsApi } from '../../features/payments/paymentsApi';
import { useSettings } from '../../features/settings/useSettings';
import { exportElementToPDF, printElementAsPDF, buildDocumentFileName } from '../../utils/dataExport';

/**
 * "Ledger" button for the Actions column of quotations, estimates and invoices.
 * Opens a preview of all payments for the document (running balance) with Print and Download PDF.
 */
export default function PaymentLedgerButton({ documentId, label = 'Ledger', className = '' }) {
    const [isOpen, setIsOpen] = useState(false);
    const [ledger, setLedger] = useState(null);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [showLetterhead, setShowLetterhead] = useState(true);
    const viewRef = useRef(null);
    const { data: settingsData } = useSettings();
    const companyInfo = settingsData?.data;

    const open = async (e) => {
        e?.stopPropagation?.();
        if (!documentId) return;
        setIsOpen(true);
        setLoading(true);
        setLedger(null);
        try {
            const res = await paymentsApi.getDocumentLedger(documentId);
            setLedger(res?.data || null);
        } catch (err) {
            toast.error(err.response?.data?.message || 'Could not load the payment ledger');
            setIsOpen(false);
        } finally {
            setLoading(false);
        }
    };

    const fileName = () => {
        const d = ledger?.document || {};
        return buildDocumentFileName('payment_ledger', d.number, d.customerName, showLetterhead ? '' : 'no_header');
    };

    const run = async (mode) => {
        if (!viewRef.current || busy) return;
        setBusy(true);
        const id = 'ledger-export';
        toast.loading(mode === 'print' ? 'Preparing ledger for printing...' : 'Preparing ledger PDF...', { id });
        try {
            if (mode === 'print') {
                await printElementAsPDF(viewRef.current);
                toast.dismiss(id);
            } else {
                await exportElementToPDF(viewRef.current, fileName());
                toast.success('Ledger PDF downloaded', { id });
            }
        } catch (err) {
            console.error('Ledger export error:', err);
            toast.error(mode === 'print' ? 'Failed to print ledger' : 'Failed to download ledger', { id });
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <button
                type="button"
                onClick={open}
                className={className || 'px-2 py-1 text-xs font-bold bg-teal-50 text-teal-700 hover:bg-teal-100 dark:bg-teal-950/40 dark:text-teal-300 rounded-lg transition flex items-center gap-1 border border-teal-200 dark:border-teal-800 cursor-pointer'}
                title="Payment Ledger - download / print all payments (ගෙවීම් ලෙජරය)"
            >
                <BookOpen size={12} /> {label}
            </button>

            <Modal
                isOpen={isOpen}
                onClose={() => !busy && setIsOpen(false)}
                title={`Payment Ledger${ledger?.document?.number ? ` - ${ledger.document.number}` : ''}`}
                size="xl"
            >
                <div className="space-y-4" onClick={(e) => e.stopPropagation()}>
                    <div className="flex flex-wrap justify-between items-center gap-2 bg-gray-50 dark:bg-slate-800/80 p-3 rounded-lg border border-gray-200 dark:border-slate-700">
                        <div className="text-xs text-gray-600 dark:text-slate-300 font-medium">
                            {ledger
                                ? `${ledger.entries.length} payment record(s) · Balance due LKR ${Number(ledger.totals.balanceDue || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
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
                                disabled={!ledger || busy}
                                onClick={() => run('print')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm transition disabled:opacity-50"
                            >
                                <Printer size={15} /> Print
                            </button>
                            <button
                                type="button"
                                disabled={!ledger || busy}
                                onClick={() => run('pdf')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition disabled:opacity-50"
                            >
                                <Download size={15} /> Download PDF
                            </button>
                        </div>
                    </div>
                    <div className="overflow-x-auto bg-gray-100 dark:bg-slate-900/60 p-2 sm:p-4 rounded-xl">
                        {loading && <div className="text-sm text-gray-500 py-10 text-center">Loading payment ledger...</div>}
                        {ledger && (
                            <PaymentLedgerPrintView
                                ref={viewRef}
                                ledger={ledger}
                                companyInfo={companyInfo}
                                showLetterhead={showLetterhead}
                            />
                        )}
                    </div>
                </div>
            </Modal>
        </>
    );
}
