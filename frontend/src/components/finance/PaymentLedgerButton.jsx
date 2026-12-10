import { useRef, useState } from 'react';
import { Download, Printer, Receipt } from 'lucide-react';
import toast from 'react-hot-toast';
import PaymentLedgerPrintView from '../print/PaymentLedgerPrintView';
import { paymentsApi } from '../../features/payments/paymentsApi';
import { useSettings } from '../../features/settings/useSettings';
import { exportElementToPDF, printElementAsPDF, buildDocumentFileName } from '../../utils/dataExport';

/**
 * Payment Receipt "Download" + "Print" buttons for the Actions column of quotations,
 * estimates and invoices. The receipt lists every payment for the document with the
 * balance after each one (all payments on one receipt).
 */
export default function PaymentLedgerButton({ documentId, compact = false }) {
    const [receipt, setReceipt] = useState(null);
    const [busy, setBusy] = useState(false);
    const viewRef = useRef(null);
    const { data: settingsData } = useSettings();
    const companyInfo = settingsData?.data;

    const run = async (e, mode) => {
        e?.stopPropagation?.();
        if (!documentId || busy) return;
        setBusy(true);
        const id = 'doc-payment-receipt';
        toast.loading(mode === 'print' ? 'Preparing payment receipt for printing...' : 'Preparing payment receipt PDF...', { id });
        try {
            const res = await paymentsApi.getDocumentLedger(documentId);
            const data = res?.data;
            if (!data) throw new Error('No data');
            setReceipt(data);
            // Let the hidden receipt render (logo image) before capturing it
            await new Promise((r) => setTimeout(r, 500));
            if (!viewRef.current) throw new Error('Receipt view not ready');
            if (mode === 'print') {
                await printElementAsPDF(viewRef.current);
                toast.dismiss(id);
            } else {
                const d = data.document || {};
                await exportElementToPDF(viewRef.current, buildDocumentFileName('payment_receipt', d.number, d.customerName));
                toast.success('Payment receipt downloaded', { id });
            }
        } catch (err) {
            console.error('Payment receipt export error:', err);
            toast.error(err.response?.data?.message || (mode === 'print' ? 'Failed to print payment receipt' : 'Failed to download payment receipt'), { id });
        } finally {
            setReceipt(null);
            setBusy(false);
        }
    };

    const btn = 'px-2 py-1 text-xs font-bold rounded-lg transition flex items-center gap-1 border cursor-pointer disabled:opacity-50 disabled:cursor-wait';

    return (
        <>
            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                <button
                    type="button"
                    disabled={busy}
                    onClick={(e) => run(e, 'pdf')}
                    className={`${btn} bg-teal-50 text-teal-700 hover:bg-teal-100 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800`}
                    title="Download Payment Receipt (all payments) - රිසිට්පත බාගන්න"
                >
                    <Receipt size={12} /><Download size={12} />{!compact && ' Receipt'}
                </button>
                <button
                    type="button"
                    disabled={busy}
                    onClick={(e) => run(e, 'print')}
                    className={`${btn} bg-teal-50 text-teal-700 hover:bg-teal-100 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800`}
                    title="Print Payment Receipt (all payments) - රිසිට්පත මුද්‍රණය"
                >
                    <Receipt size={12} /><Printer size={12} />{!compact && ' Receipt'}
                </button>
            </div>

            {/* Hidden receipt used for the download / print */}
            {receipt && (
                <div style={{ position: 'fixed', left: '-9999px', top: 0, width: '210mm', pointerEvents: 'none', zIndex: -100 }}>
                    <PaymentLedgerPrintView ref={viewRef} ledger={receipt} companyInfo={companyInfo} showLetterhead />
                </div>
            )}
        </>
    );
}
