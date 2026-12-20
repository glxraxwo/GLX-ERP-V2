import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { X, RefreshCw } from 'lucide-react';
import { salaryAdvanceRecordsApi } from '../../features/hr/hrApi';
import SalaryAdvanceReceiptView from '../print/SalaryAdvanceReceiptView';

// Shows one Salary Advance receipt (v91) with Print / Download PDF.
export default function SalaryAdvanceReceiptModal({ recordId, onClose }) {
    const printRef = useRef(null);
    const { data, isLoading, isError, error } = useQuery({
        queryKey: ['salary-advance-record', recordId],
        queryFn: () => salaryAdvanceRecordsApi.get(recordId),
        enabled: Boolean(recordId),
    });
    if (!recordId) return null;

    return createPortal(
        <div className="fixed inset-0 z-[70] flex items-start sm:items-center justify-center p-2 sm:p-4 bg-slate-950/70 backdrop-blur-xs overflow-y-auto">
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[95dvh] flex flex-col overflow-hidden">
                <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 bg-slate-50">
                    <h2 className="text-sm font-bold text-slate-800">Salary Advance Receipt</h2>
                    <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500" aria-label="Close" title="Close">
                        <X size={18} />
                    </button>
                </div>
                <div className="flex-1 overflow-auto p-3 sm:p-4 bg-slate-100">
                    {isLoading && (
                        <div className="py-16 text-center text-slate-500 text-xs"><RefreshCw size={20} className="animate-spin mx-auto mb-2" />Loading receipt...</div>
                    )}
                    {isError && (
                        <div className="py-16 text-center text-rose-600 text-xs">{error?.response?.data?.message || 'Could not load the receipt'}</div>
                    )}
                    {data?.data && (
                        <SalaryAdvanceReceiptView ref={printRef} record={data.data} company={data.company || {}} />
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
