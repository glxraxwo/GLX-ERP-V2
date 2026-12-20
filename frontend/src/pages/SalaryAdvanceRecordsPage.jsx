import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Wallet, Search, Eye, Trash2, Edit, FileSpreadsheet, FileText, RefreshCw, Plus, X, CheckCircle2, Clock, Ban } from 'lucide-react';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import PageHeader from '../components/ui/PageHeader';
import Modal from '../components/ui/Modal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import Pagination from '../components/ui/Pagination';
import { salaryAdvanceRecordsApi, employeesApi, manualAttendanceApi } from '../features/hr/hrApi';
import SalaryAdvanceReceiptModal from '../components/hr/SalaryAdvanceReceiptModal';
import SalaryAdvanceModal from '../components/hr/SalaryAdvanceModal';
import { fmtDay, fmtSalaryMonth, METHOD_LABELS } from '../components/print/SalaryAdvanceReceiptView';
import { todayStr, isDateStr } from '../utils/localDate';
import { cycleContaining } from '../utils/salaryCycle';

// Salary Advance records (v91, Dilum): every salary advance, with search, employee, salary month,
// date range, status and method filters; receipt view / print / download, edit, delete, Excel + PDF list.

const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const EMPTY = { search: '', employeeId: '', month: '', from: '', to: '', status: 'live', paymentMethod: '', sortBy: 'date', sortDir: 'desc' };

export default function SalaryAdvanceRecordsPage() {
    const queryClient = useQueryClient();
    const [searchParams] = useSearchParams();
    const [filters, setFilters] = useState(() => ({ ...EMPTY, search: searchParams.get('receipt') || '' }));
    const [searchText, setSearchText] = useState(filters.search);
    const [page, setPage] = useState(1);
    const [receiptId, setReceiptId] = useState(null);
    const [editing, setEditing] = useState(null);
    const [deleting, setDeleting] = useState(null);
    const [newEmployeeId, setNewEmployeeId] = useState('');
    const [newModal, setNewModal] = useState(null); // { employee, start, end, startDay, endDay }
    const limit = 50;

    // Search box waits a moment before searching
    useEffect(() => {
        const t = setTimeout(() => { setFilters(f => (f.search === searchText ? f : { ...f, search: searchText })); setPage(1); }, 300);
        return () => clearTimeout(t);
    }, [searchText]);

    const setFilter = (k, v) => { setFilters(f => ({ ...f, [k]: v })); setPage(1); };
    const params = useMemo(() => {
        const p = { page, limit, sortBy: filters.sortBy, sortDir: filters.sortDir, status: filters.status };
        ['search', 'employeeId', 'month', 'from', 'to', 'paymentMethod'].forEach(k => { if (filters[k]) p[k] = filters[k]; });
        return p;
    }, [filters, page]);

    const { data, isLoading, isFetching, refetch } = useQuery({
        queryKey: ['salary-advance-records', params],
        queryFn: () => salaryAdvanceRecordsApi.list(params),
        keepPreviousData: true,
    });
    const records = data?.data || [];
    const totals = data?.totals || { count: 0, amount: 0, deducted: 0, pending: 0, employees: 0 };
    const pagination = data?.pagination || { page: 1, pages: 1, total: 0 };

    const { data: empData } = useQuery({ queryKey: ['all-employees-list'], queryFn: () => employeesApi.list({ limit: 500 }) });
    const employees = useMemo(() => (empData?.data || []).slice().sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)), [empData]);
    const empLabel = (e) => `${e.firstName || ''} ${e.lastName || ''}`.trim() + (e.employeeCode ? ` (${e.employeeCode})` : '');

    const refreshAll = () => {
        queryClient.invalidateQueries({ queryKey: ['salary-advance-records'] });
        queryClient.invalidateQueries({ queryKey: ['salary-advance-summary'] });
        queryClient.invalidateQueries({ queryKey: ['salary-advance-range'] });
        queryClient.invalidateQueries({ queryKey: ['employee-sheet'] });
        queryClient.invalidateQueries({ queryKey: ['normal-payslip'] });
    };

    const deleteMutation = useMutation({
        mutationFn: ({ id }) => salaryAdvanceRecordsApi.remove(id),
        onSuccess: (res) => { toast.success(res.message || 'Deleted'); setDeleting(null); refreshAll(); },
        onError: (err) => { setDeleting(null); toast.error(err.response?.data?.message || 'Could not delete'); },
    });
    const updateMutation = useMutation({
        mutationFn: ({ id, body }) => salaryAdvanceRecordsApi.update(id, body),
        onSuccess: (res) => { toast.success(res.message || 'Updated'); setEditing(null); refreshAll(); },
        onError: (err) => toast.error(err.response?.data?.message || 'Could not update'),
    });

    // New advance for a chosen employee: opens the same window as the paysheet, on that employee's current range
    const openNew = async () => {
        const emp = employees.find(e => e._id === newEmployeeId);
        if (!emp) return toast.error('Choose an employee first');
        let start = `${todayStr().slice(0, 7)}-01`;
        let end = todayStr();
        let startDay = null;
        let endDay = null;
        try {
            const res = await manualAttendanceApi.getSalaryCycle(emp._id);
            const info = res?.data;
            if (info?.startDay) {
                startDay = info.startDay;
                endDay = info.endDay ?? null;
                const c = cycleContaining(info.startDay, todayStr(), info.endDay ?? null) || info.openCycle;
                if (c) { start = c.start; end = c.end; }
            }
        } catch { /* no saved range: use this calendar month */ }
        if (!startDay) {
            const [y, m] = todayStr().split('-').map(Number);
            end = `${todayStr().slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
        }
        setNewModal({ employee: emp, start, end, startDay, endDay });
    };

    const rowsForExport = async () => {
        const res = await salaryAdvanceRecordsApi.list({ ...params, page: 1, limit: 1000 });
        return res?.data || [];
    };
    const statusText = (r) => (r.status === 'cancelled' ? 'Deleted' : r.isDeducted ? 'Deducted' : 'To deduct');

    const exportExcel = async () => {
        try {
            const list = await rowsForExport();
            const ws = XLSX.utils.json_to_sheet(list.map(r => ({
                'Receipt No': r.receiptNumber,
                Date: r.dateString,
                Employee: r.employeeName,
                'Employee ID': r.employeeCode,
                'Salary Month': fmtSalaryMonth(r.salaryMonth),
                'Salary From': r.salaryPeriodStart,
                'Salary To': r.salaryPeriodEnd,
                Method: METHOD_LABELS[r.paymentMethod] || 'CASH',
                Reference: r.reference || '',
                Amount: Number(r.amount || 0),
                Status: statusText(r),
                'Salary Voucher': r.deductedSalaryPaymentId?.voucherNumber || '',
                Notes: r.notes || '',
            })));
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Salary Advances');
            XLSX.writeFile(wb, `Salary_Advances_${todayStr()}.xlsx`);
        } catch (e) {
            toast.error('Excel export failed');
        }
    };

    const exportPdf = async () => {
        try {
            const list = await rowsForExport();
            const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(14);
            doc.text('SALARY ADVANCES', 14, 14);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(9);
            const bits = [];
            if (filters.month) bits.push(`Salary month: ${fmtSalaryMonth(filters.month)}`);
            if (filters.from || filters.to) bits.push(`Date: ${filters.from || '...'} to ${filters.to || '...'}`);
            if (filters.employeeId) { const e = employees.find(x => x._id === filters.employeeId); if (e) bits.push(`Employee: ${empLabel(e)}`); }
            if (filters.search) bits.push(`Search: ${filters.search}`);
            doc.text(bits.join('   |   ') || 'All salary advances', 14, 20);
            autoTable(doc, {
                startY: 24,
                head: [['Receipt No', 'Date', 'Employee', 'Salary Month', 'Salary Range', 'Method', 'Status', 'Amount (Rs.)']],
                body: list.map(r => [
                    r.receiptNumber, fmtDay(r.dateString), `${r.employeeName}${r.employeeCode ? ` (${r.employeeCode})` : ''}`,
                    fmtSalaryMonth(r.salaryMonth), `${fmtDay(r.salaryPeriodStart)} - ${fmtDay(r.salaryPeriodEnd)}`,
                    METHOD_LABELS[r.paymentMethod] || 'CASH', statusText(r), money(r.amount)
                ]),
                foot: [['', '', '', '', '', '', 'Total', money(list.filter(r => r.status !== 'cancelled').reduce((s, r) => s + Number(r.amount || 0), 0))]],
                styles: { fontSize: 8.5, cellPadding: 1.8 },
                headStyles: { fillColor: [91, 33, 182] },
                footStyles: { fillColor: [237, 233, 254], textColor: [46, 16, 101], fontStyle: 'bold' },
                columnStyles: { 7: { halign: 'right' } },
                didParseCell: (d) => { if (d.column.index === 7) d.cell.styles.halign = 'right'; },
            });
            doc.save(`Salary_Advances_${todayStr()}.pdf`);
        } catch (e) {
            toast.error('PDF export failed');
        }
    };

    const ctl = 'bg-white border border-slate-300 rounded-md px-2 py-1.5 text-xs outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500';
    const lbl = 'block text-[9.5px] font-bold uppercase tracking-wider text-slate-500 mb-0.5';
    const hasFilters = JSON.stringify({ ...filters }) !== JSON.stringify(EMPTY);

    return (
        <div className="space-y-3">
            <PageHeader
                title="Salary Advance"
                description="Salary advances given to employees. Each one is taken off the salary of its salary range on the paysheet, payslip and Pay Salary."
                actions={
                    <div className="flex items-center gap-2 flex-wrap">
                        <select value={newEmployeeId} onChange={(e) => setNewEmployeeId(e.target.value)} className={`${ctl} min-w-[200px]`} aria-label="Employee for new salary advance">
                            <option value="">Choose employee...</option>
                            {employees.map(e => <option key={e._id} value={e._id}>{empLabel(e)}</option>)}
                        </select>
                        <button type="button" onClick={openNew} className="flex items-center gap-1 bg-violet-600 hover:bg-violet-700 text-white rounded-lg px-3 py-2 text-xs font-bold">
                            <Plus size={14} /> New Salary Advance
                        </button>
                    </div>
                }
            />

            {/* Totals */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                {[
                    ['Salary Advances', `${totals.count}`, `${totals.employees} employee(s)`, 'text-slate-900'],
                    ['Total Amount', `Rs. ${money(totals.amount)}`, 'filtered list', 'text-violet-700'],
                    ['To Deduct', `Rs. ${money(totals.pending)}`, 'not yet taken off a salary', 'text-amber-700'],
                    ['Deducted', `Rs. ${money(totals.deducted)}`, 'taken off paid salaries', 'text-emerald-700'],
                ].map(([t, v, sub, color]) => (
                    <div key={t} className="bg-white border border-slate-200 rounded-xl px-3 py-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{t}</div>
                        <div className={`text-base font-black font-mono ${color}`}>{v}</div>
                        <div className="text-[10px] text-slate-400">{sub}</div>
                    </div>
                ))}
            </div>

            {/* Filters */}
            <div className="bg-white border border-slate-200 rounded-xl p-3">
                <div className="flex flex-wrap items-end gap-2">
                    <div className="flex-1 min-w-[240px]">
                        <label className={lbl}>Search</label>
                        <div className="relative">
                            <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input type="text" value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Employee name, ID, receipt no, reference..." className={`${ctl} w-full pl-7 text-sm`} />
                        </div>
                    </div>
                    <div>
                        <label className={lbl}>Employee</label>
                        <select value={filters.employeeId} onChange={(e) => setFilter('employeeId', e.target.value)} className={`${ctl} max-w-[220px]`}>
                            <option value="">All employees</option>
                            {employees.map(e => <option key={e._id} value={e._id}>{empLabel(e)}</option>)}
                        </select>
                    </div>
                    <div>
                        <label className={lbl}>Salary Month</label>
                        <input type="month" value={filters.month} onChange={(e) => setFilter('month', e.target.value)} className={`${ctl} font-mono`} />
                    </div>
                    <div>
                        <label className={lbl}>Date From</label>
                        <input type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} className={ctl} />
                    </div>
                    <div>
                        <label className={lbl}>Date To</label>
                        <input type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} className={ctl} />
                    </div>
                    <div>
                        <label className={lbl}>Status</label>
                        <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)} className={ctl}>
                            <option value="live">All</option>
                            <option value="pending">To deduct</option>
                            <option value="deducted">Deducted</option>
                            <option value="cancelled">Deleted</option>
                        </select>
                    </div>
                    <div>
                        <label className={lbl}>Method</label>
                        <select value={filters.paymentMethod} onChange={(e) => setFilter('paymentMethod', e.target.value)} className={ctl}>
                            <option value="">All</option>
                            <option value="cash">Cash</option>
                            <option value="bank_transfer">Bank Transfer</option>
                            <option value="cheque">Cheque</option>
                        </select>
                    </div>
                    <div>
                        <label className={lbl}>Sort</label>
                        <select value={`${filters.sortBy}:${filters.sortDir}`} onChange={(e) => { const [b, d] = e.target.value.split(':'); setFilters(f => ({ ...f, sortBy: b, sortDir: d })); }} className={ctl}>
                            <option value="date:desc">Newest first</option>
                            <option value="date:asc">Oldest first</option>
                            <option value="amount:desc">Amount high-low</option>
                            <option value="amount:asc">Amount low-high</option>
                            <option value="name:asc">Employee A-Z</option>
                            <option value="month:desc">Salary month</option>
                        </select>
                    </div>
                    {hasFilters && (
                        <button type="button" onClick={() => { setFilters(EMPTY); setSearchText(''); setPage(1); }} className="flex items-center gap-1 text-xs font-bold text-slate-600 hover:text-rose-600 px-2 py-1.5">
                            <X size={13} /> Clear
                        </button>
                    )}
                    <div className="flex items-center gap-1.5 ml-auto">
                        <button type="button" onClick={() => refetch()} className="p-2 rounded-md border border-slate-300 hover:bg-slate-50" title="Refresh"><RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} /></button>
                        <button type="button" onClick={exportExcel} className="flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-emerald-300 text-emerald-700 hover:bg-emerald-50 text-xs font-bold"><FileSpreadsheet size={14} /> Excel</button>
                        <button type="button" onClick={exportPdf} className="flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold"><FileText size={14} /> PDF</button>
                    </div>
                </div>
            </div>

            {/* List */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-xs no-sticky-height">
                        <thead className="bg-slate-50 text-slate-500 uppercase text-[10px] tracking-wider">
                            <tr>
                                <th className="text-left px-3 py-2">Receipt No</th>
                                <th className="text-left px-2 py-2">Date</th>
                                <th className="text-left px-2 py-2">Employee</th>
                                <th className="text-left px-2 py-2">Salary Month / Range</th>
                                <th className="text-left px-2 py-2">Method</th>
                                <th className="text-right px-2 py-2">Amount (Rs.)</th>
                                <th className="text-left px-2 py-2">Status</th>
                                <th className="text-right px-3 py-2">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {isLoading && (
                                <tr><td colSpan={8} className="py-10 text-center text-slate-400"><RefreshCw size={18} className="animate-spin mx-auto mb-1" />Loading...</td></tr>
                            )}
                            {!isLoading && records.length === 0 && (
                                <tr><td colSpan={8} className="py-10 text-center text-slate-400">
                                    <Wallet size={22} className="mx-auto mb-1 text-slate-300" />
                                    No salary advances found
                                </td></tr>
                            )}
                            {records.map(r => {
                                const cancelled = r.status === 'cancelled';
                                return (
                                    <tr key={r._id} className={`border-t border-slate-100 hover:bg-violet-50/40 ${cancelled ? 'opacity-60' : ''}`}>
                                        <td className="px-3 py-2">
                                            <button type="button" onClick={() => setReceiptId(r._id)} className="font-mono font-bold text-violet-700 hover:underline">{r.receiptNumber}</button>
                                        </td>
                                        <td className="px-2 py-2 whitespace-nowrap">{fmtDay(r.dateString)}</td>
                                        <td className="px-2 py-2">
                                            <div className="font-semibold text-slate-800">{r.employeeName}</div>
                                            <div className="text-[10px] text-slate-400">{r.employeeCode}</div>
                                        </td>
                                        <td className="px-2 py-2">
                                            <div className="font-semibold">{fmtSalaryMonth(r.salaryMonth)}</div>
                                            <div className="text-[10px] text-slate-400 font-mono">{r.salaryPeriodStart} to {r.salaryPeriodEnd}</div>
                                        </td>
                                        <td className="px-2 py-2">{METHOD_LABELS[r.paymentMethod] || 'CASH'}{r.reference ? <div className="text-[10px] text-slate-400">{r.reference}</div> : null}</td>
                                        <td className="px-2 py-2 text-right font-mono font-bold text-slate-900">{money(r.amount)}</td>
                                        <td className="px-2 py-2">
                                            {cancelled
                                                ? <span className="inline-flex items-center gap-1 text-rose-600"><Ban size={12} /> Deleted</span>
                                                : r.isDeducted
                                                    ? <span className="inline-flex items-center gap-1 text-emerald-700" title={r.deductedSalaryPaymentId?.voucherNumber || ''}><CheckCircle2 size={12} /> Deducted{r.deductedSalaryPaymentId?.voucherNumber ? ` · ${r.deductedSalaryPaymentId.voucherNumber}` : ''}</span>
                                                    : <span className="inline-flex items-center gap-1 text-amber-700"><Clock size={12} /> To deduct</span>}
                                        </td>
                                        <td className="px-3 py-2 text-right whitespace-nowrap">
                                            <button type="button" onClick={() => setReceiptId(r._id)} className="p-1.5 rounded hover:bg-slate-100 text-indigo-600" title="View / Print / Download receipt"><Eye size={14} /></button>
                                            {!cancelled && (
                                                <button type="button" onClick={() => setEditing({ ...r })} className="p-1.5 rounded hover:bg-slate-100 text-slate-600" title="Edit"><Edit size={14} /></button>
                                            )}
                                            {!cancelled && !r.isDeducted && (
                                                <button type="button" onClick={() => setDeleting(r)} className="p-1.5 rounded hover:bg-rose-50 text-rose-600" title="Delete"><Trash2 size={14} /></button>
                                            )}
                                            <Link to={`/manual-paysheet?employeeId=${r.employeeId?._id || r.employeeId}&startDate=${r.salaryPeriodStart}&endDate=${r.salaryPeriodEnd}`} className="p-1.5 rounded hover:bg-slate-100 text-emerald-700 inline-flex" title="Open this salary range on the Manual paysheet"><FileSpreadsheet size={14} /></Link>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <Pagination page={pagination.page} totalPages={pagination.pages} total={pagination.total} onPageChange={setPage} />
            </div>

            {receiptId && <SalaryAdvanceReceiptModal recordId={receiptId} onClose={() => setReceiptId(null)} />}

            <ConfirmDialog
                isOpen={Boolean(deleting)}
                onClose={() => { if (!deleteMutation.isPending) setDeleting(null); }}
                onConfirm={() => deleting && deleteMutation.mutate({ id: deleting._id })}
                title="Delete salary advance?"
                message={deleting ? `Delete ${deleting.receiptNumber} (Rs. ${money(deleting.amount)}) of ${deleting.employeeName}? It will no longer be taken off the salary.` : ''}
                confirmLabel="Yes, Delete"
                cancelLabel="Cancel"
                variant="danger"
                loading={deleteMutation.isPending}
            />

            {editing && (
                <Modal isOpen onClose={() => setEditing(null)} title={`Edit ${editing.receiptNumber}`} size="md">
                    <div className="space-y-2.5">
                        {editing.isDeducted && (
                            <p className="text-[11px] bg-amber-50 border border-amber-200 text-amber-800 rounded-md px-2 py-1.5">
                                Already taken off a paid salary ({editing.deductedSalaryPaymentId?.voucherNumber || 'salary voucher'}). Only method, reference and notes can change.
                            </p>
                        )}
                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className={lbl}>Amount (Rs.)</label>
                                <input type="number" min="0" step="0.01" value={editing.amount} disabled={editing.isDeducted} onChange={(e) => setEditing(x => ({ ...x, amount: e.target.value }))} className={`${ctl} w-full text-sm font-mono text-right`} />
                            </div>
                            <div>
                                <label className={lbl}>Advance Date</label>
                                <input type="date" value={editing.dateString} disabled={editing.isDeducted} onChange={(e) => setEditing(x => ({ ...x, dateString: e.target.value }))} className={`${ctl} w-full text-sm`} />
                            </div>
                            <div>
                                <label className={lbl}>Salary From</label>
                                <input type="date" value={editing.salaryPeriodStart} disabled={editing.isDeducted} onChange={(e) => setEditing(x => ({ ...x, salaryPeriodStart: e.target.value }))} className={`${ctl} w-full text-sm`} />
                            </div>
                            <div>
                                <label className={lbl}>Salary To</label>
                                <input type="date" value={editing.salaryPeriodEnd} disabled={editing.isDeducted} onChange={(e) => setEditing(x => ({ ...x, salaryPeriodEnd: e.target.value }))} className={`${ctl} w-full text-sm`} />
                            </div>
                            <div>
                                <label className={lbl}>Method</label>
                                <select value={editing.paymentMethod} onChange={(e) => setEditing(x => ({ ...x, paymentMethod: e.target.value }))} className={`${ctl} w-full text-sm`}>
                                    <option value="cash">Cash</option>
                                    <option value="bank_transfer">Bank Transfer</option>
                                    <option value="cheque">Cheque</option>
                                </select>
                            </div>
                            <div>
                                <label className={lbl}>Reference</label>
                                <input type="text" value={editing.reference || ''} onChange={(e) => setEditing(x => ({ ...x, reference: e.target.value }))} className={`${ctl} w-full text-sm`} />
                            </div>
                        </div>
                        <div>
                            <label className={lbl}>Notes</label>
                            <input type="text" value={editing.notes || ''} onChange={(e) => setEditing(x => ({ ...x, notes: e.target.value }))} className={`${ctl} w-full text-sm`} />
                        </div>
                        <div className="flex justify-end gap-2 pt-1">
                            <button type="button" onClick={() => setEditing(null)} className="px-3 py-1.5 rounded-md border border-slate-300 text-xs font-bold">Cancel</button>
                            <button
                                type="button"
                                disabled={updateMutation.isPending}
                                onClick={() => {
                                    const body = { paymentMethod: editing.paymentMethod, reference: editing.reference || '', notes: editing.notes || '' };
                                    if (!editing.isDeducted) {
                                        if (!(Number(editing.amount) > 0)) return toast.error('Enter the amount');
                                        if (!isDateStr(editing.dateString) || !isDateStr(editing.salaryPeriodStart) || !isDateStr(editing.salaryPeriodEnd)) return toast.error('Check the dates');
                                        Object.assign(body, { amount: Number(editing.amount), dateString: editing.dateString, salaryPeriodStart: editing.salaryPeriodStart, salaryPeriodEnd: editing.salaryPeriodEnd });
                                    }
                                    updateMutation.mutate({ id: editing._id, body });
                                }}
                                className="px-3 py-1.5 rounded-md bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold disabled:opacity-60"
                            >
                                {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
                            </button>
                        </div>
                    </div>
                </Modal>
            )}

            {newModal && (
                <SalaryAdvanceModal
                    isOpen
                    onClose={() => setNewModal(null)}
                    employee={newModal.employee}
                    employeeId={newModal.employee._id}
                    rangeStart={newModal.start}
                    rangeEnd={newModal.end}
                    cycleStartDay={newModal.startDay}
                    cycleEndDay={newModal.endDay}
                    onChanged={refreshAll}
                />
            )}
        </div>
    );
}
