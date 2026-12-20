import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Wallet, Trash2, Eye, CheckCircle2, Clock, ExternalLink } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import Modal from '../ui/Modal';
import ConfirmDialog from '../ui/ConfirmDialog';
import { salaryAdvanceRecordsApi } from '../../features/hr/hrApi';
import { cycleStartingInMonth } from '../../utils/salaryCycle';
import { todayStr, isDateStr } from '../../utils/localDate';
import SalaryAdvanceReceiptModal from './SalaryAdvanceReceiptModal';
import { fmtDay, fmtSalaryMonth } from '../print/SalaryAdvanceReceiptView';

// Salary Advance window (v91, Dilum). Opened from the "Salary Advance" button beside the Month box on the
// Manual paysheet. Saves an advance for one salary range (the month's saved range); that amount is then
// taken off that range's salary on the paysheet, payslip and Pay Salary.

const money = (n) => `Rs. ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const METHOD_TEXT = { cash: 'Cash', bank_transfer: 'Bank Transfer', cheque: 'Cheque' };

export default function SalaryAdvanceModal({
    isOpen, onClose, employee, employeeId, rangeStart, rangeEnd, cycleStartDay = null, cycleEndDay = null, onChanged
}) {
    const queryClient = useQueryClient();
    const [month, setMonth] = useState('');
    const [periodStart, setPeriodStart] = useState('');
    const [periodEnd, setPeriodEnd] = useState('');
    const [amount, setAmount] = useState('');
    const [dateString, setDateString] = useState(todayStr());
    const [paymentMethod, setPaymentMethod] = useState('cash');
    const [bankAccountId, setBankAccountId] = useState('');
    const [reference, setReference] = useState('');
    const [notes, setNotes] = useState('');
    const [receiptId, setReceiptId] = useState(null);
    const [deleting, setDeleting] = useState(null);

    // Start on the salary range shown on the paysheet
    useEffect(() => {
        if (!isOpen) return;
        setAmount('');
        setDateString(todayStr());
        setPaymentMethod('cash');
        setBankAccountId('');
        setReference('');
        setNotes('');
        setPeriodStart(rangeStart || '');
        setPeriodEnd(rangeEnd || '');
        setMonth(isDateStr(rangeStart) ? rangeStart.slice(0, 7) : todayStr().slice(0, 7));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    const pickMonth = (ym) => {
        setMonth(ym);
        if (!cycleStartDay || !/^\d{4}-\d{2}$/.test(ym || '')) return;
        const c = cycleStartingInMonth(cycleStartDay, Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), cycleEndDay);
        if (c) { setPeriodStart(c.start); setPeriodEnd(c.end); }
    };

    const rangeOk = isDateStr(periodStart) && isDateStr(periodEnd) && periodStart <= periodEnd;

    const { data: listRes, isFetching: listLoading } = useQuery({
        queryKey: ['salary-advance-range', employeeId, periodStart, periodEnd],
        queryFn: () => salaryAdvanceRecordsApi.forEmployeeRange(employeeId, periodStart, periodEnd),
        enabled: Boolean(isOpen && employeeId && rangeOk),
    });
    const advances = useMemo(() => listRes?.data || [], [listRes]);
    const totals = useMemo(() => advances.reduce((t, a) => {
        t.all += Number(a.amount) || 0;
        if (!a.isDeducted) t.pending += Number(a.amount) || 0;
        return t;
    }, { all: 0, pending: 0 }), [advances]);

    const { data: banksRes } = useQuery({
        queryKey: ['bankAccounts'],
        queryFn: async () => (await api.get('/finance/bank-accounts')).data?.data || [],
        enabled: Boolean(isOpen && paymentMethod !== 'cash'),
    });
    const banks = banksRes || [];

    const refreshAll = () => {
        queryClient.invalidateQueries({ queryKey: ['salary-advance-range'] });
        queryClient.invalidateQueries({ queryKey: ['salary-advance-records'] });
        queryClient.invalidateQueries({ queryKey: ['salary-advance-summary'] });
        queryClient.invalidateQueries({ queryKey: ['normal-payslip'] });
        queryClient.invalidateQueries({ queryKey: ['employee-salary-cycle'] });
        onChanged && onChanged();
    };

    const createMutation = useMutation({
        mutationFn: salaryAdvanceRecordsApi.create,
        onSuccess: (res) => {
            toast.success(res.message || 'Salary advance saved');
            setAmount('');
            setReference('');
            setNotes('');
            refreshAll();
            // Receipt opens only when the eye icon is clicked (Dilum, v93)
        },
        onError: (err) => toast.error(err.response?.data?.message || err.message || 'Could not save the salary advance'),
    });

    const deleteMutation = useMutation({
        mutationFn: (id) => salaryAdvanceRecordsApi.remove(id),
        onSuccess: (res) => {
            toast.success(res.message || 'Salary advance deleted');
            setDeleting(null);
            refreshAll();
        },
        onError: (err) => {
            setDeleting(null);
            toast.error(err.response?.data?.message || err.message || 'Could not delete');
        },
    });

    const handleSave = () => {
        const amt = Number(String(amount).replace(/,/g, ''));
        if (!(amt > 0)) return toast.error('Enter the salary advance amount');
        if (!rangeOk) return toast.error('Choose the salary month / range');
        if (!isDateStr(dateString)) return toast.error('Enter the advance date');
        createMutation.mutate({
            employeeId,
            amount: amt,
            dateString,
            salaryPeriodStart: periodStart,
            salaryPeriodEnd: periodEnd,
            paymentMethod,
            bankAccountId: paymentMethod !== 'cash' ? (bankAccountId || undefined) : undefined,
            reference: reference.trim(),
            notes: notes.trim(),
        });
    };

    const empName = employee?.fullName || employee?.name || `${employee?.firstName || ''} ${employee?.lastName || ''}`.trim() || 'Employee';
    const input = 'w-full bg-white border border-slate-300 rounded-md px-2 py-1.5 text-sm outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500';
    const lbl = 'block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-0.5';

    return (
        <>
            <Modal isOpen={isOpen} onClose={onClose} title={`Salary Advance · ${empName}`} size="lg">
                <div className="space-y-3">
                    {/* Salary range */}
                    <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-2.5 flex flex-wrap items-end gap-3">
                        {cycleStartDay ? (
                            <div>
                                <label className={lbl}>Salary Month</label>
                                <input type="month" value={month} onChange={(e) => pickMonth(e.target.value)} className={`${input} font-mono w-auto`} aria-label="Salary month" />
                            </div>
                        ) : (
                            <>
                                <div>
                                    <label className={lbl}>Salary From</label>
                                    <input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} className={`${input} w-auto`} />
                                </div>
                                <div>
                                    <label className={lbl}>Salary To</label>
                                    <input type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} className={`${input} w-auto`} />
                                </div>
                            </>
                        )}
                        <div className="text-xs text-emerald-900 leading-tight pb-1">
                            <div className="font-bold">Salary range</div>
                            <div className="font-mono">{rangeOk ? `${fmtDay(periodStart)} - ${fmtDay(periodEnd)}` : 'Choose a month'}</div>
                        </div>
                    </div>

                    {/* New advance */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                            <label className={lbl}>Amount (Rs.)</label>
                            <input type="text" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} placeholder="0.00" className={`${input} font-mono text-right font-bold`} autoComplete="off" />
                        </div>
                        <div>
                            <label className={lbl}>Advance Date</label>
                            <input type="date" value={dateString} onChange={(e) => setDateString(e.target.value)} className={input} />
                        </div>
                        <div>
                            <label className={lbl}>Payment Method</label>
                            <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className={input}>
                                <option value="cash">Cash</option>
                                <option value="bank_transfer">Bank Transfer</option>
                                <option value="cheque">Cheque</option>
                            </select>
                        </div>
                        {paymentMethod !== 'cash' ? (
                            <div>
                                <label className={lbl}>Bank Account</label>
                                <select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)} className={input}>
                                    <option value="">-- Select --</option>
                                    {banks.map(b => <option key={b._id} value={b._id}>{b.bankName} - {b.accountNumber}</option>)}
                                </select>
                            </div>
                        ) : <div className="hidden sm:block" />}
                        <div>
                            <label className={lbl}>Reference / Cheque No</label>
                            <input type="text" value={reference} onChange={(e) => setReference(e.target.value)} className={input} />
                        </div>
                        <div>
                            <label className={lbl}>Notes</label>
                            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} className={input} placeholder="Optional" />
                        </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                        <p className="text-[11px] text-slate-500">This amount is taken off the salary of the range above (paysheet, payslip and Pay Salary).</p>
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={createMutation.isPending}
                            className="flex items-center gap-1.5 bg-violet-600 hover:bg-violet-700 text-white rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-60"
                        >
                            <Wallet size={15} /> {createMutation.isPending ? 'Saving...' : 'Save Salary Advance'}
                        </button>
                    </div>

                    {/* Saved advances of this range */}
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                        <div className="flex items-center justify-between px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-xs">
                            <span className="font-bold text-slate-700">Salary advances of this range {listLoading ? '...' : `(${advances.length})`}</span>
                            <span className="font-mono text-slate-600">To deduct: <b className="text-violet-700">{money(totals.pending)}</b> · Total: {money(totals.all)}</span>
                        </div>
                        {advances.length === 0 ? (
                            <div className="px-3 py-4 text-center text-xs text-slate-400">No salary advance taken for this range</div>
                        ) : (
                            <table className="w-full text-xs no-sticky-height">
                                <thead className="bg-white text-slate-500">
                                    <tr>
                                        <th className="text-left px-3 py-1.5">Receipt</th>
                                        <th className="text-left px-2 py-1.5">Date</th>
                                        <th className="text-left px-2 py-1.5">Method</th>
                                        <th className="text-right px-2 py-1.5">Amount</th>
                                        <th className="text-left px-2 py-1.5">Status</th>
                                        <th className="px-2 py-1.5"></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {advances.map(a => (
                                        <tr key={a._id} className="border-t border-slate-100">
                                            <td className="px-3 py-1.5 font-mono font-bold text-slate-800">{a.receiptNumber}</td>
                                            <td className="px-2 py-1.5">{fmtDay(a.dateString)}</td>
                                            <td className="px-2 py-1.5">{METHOD_TEXT[a.paymentMethod] || 'Cash'}</td>
                                            <td className="px-2 py-1.5 text-right font-mono font-bold">{money(a.amount)}</td>
                                            <td className="px-2 py-1.5">
                                                {a.isDeducted
                                                    ? <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 size={12} /> Deducted</span>
                                                    : <span className="inline-flex items-center gap-1 text-amber-700"><Clock size={12} /> To deduct</span>}
                                            </td>
                                            <td className="px-2 py-1.5 text-right whitespace-nowrap">
                                                <button type="button" onClick={() => setReceiptId(a._id)} className="p-1 rounded hover:bg-slate-100 text-indigo-600" title="View / print receipt"><Eye size={14} /></button>
                                                {!a.isDeducted && (
                                                    <button type="button" onClick={() => setDeleting(a)} className="p-1 rounded hover:bg-rose-50 text-rose-600" title="Delete"><Trash2 size={14} /></button>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </div>

                    <div className="text-right">
                        <Link to="/hr/salary-advance-records" onClick={onClose} className="inline-flex items-center gap-1 text-xs font-bold text-violet-700 hover:underline">
                            All salary advances <ExternalLink size={12} />
                        </Link>
                    </div>
                </div>
            </Modal>

            <ConfirmDialog
                isOpen={Boolean(deleting)}
                onClose={() => { if (!deleteMutation.isPending) setDeleting(null); }}
                onConfirm={() => deleting && deleteMutation.mutate(deleting._id)}
                title="Delete salary advance?"
                message={deleting ? `Delete ${deleting.receiptNumber} (${money(deleting.amount)}) for ${fmtSalaryMonth(deleting.salaryPeriodStart)}? It will no longer be taken off the salary.` : ''}
                confirmLabel="Yes, Delete"
                cancelLabel="Cancel"
                variant="danger"
                loading={deleteMutation.isPending}
            />

            {receiptId && <SalaryAdvanceReceiptModal recordId={receiptId} onClose={() => setReceiptId(null)} />}
        </>
    );
}
