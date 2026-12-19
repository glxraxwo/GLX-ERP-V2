import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
    Search, Download, FileText, FileSpreadsheet, Pencil, Trash2, Eye, X, RefreshCw,
    Filter, ChevronLeft, ChevronRight, RotateCcw, Receipt
} from 'lucide-react';
import toast from 'react-hot-toast';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import api from '../../api/axios';
import { manualAttendanceApi, departmentsApi } from '../../features/hr/hrApi';
import { toDateStr, todayStr, addDays, monthStartStr, monthEndStr } from '../../utils/localDate';

const METHOD_LABELS = { cash: 'Cash', bank_transfer: 'Bank Transfer', cheque: 'Cheque' };
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const money = (n) => `Rs. ${(Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pad = (n) => String(n).padStart(2, '0');
// Sri Lanka calendar day 'YYYY-MM-DD' (see utils/localDate.js)
const ymd = (d) => toDateStr(d);

const empOf = (p) => (p.employeeId && typeof p.employeeId === 'object' ? p.employeeId : null);
const deptOf = (p) => empOf(p)?.departmentId?.name || '-';
const desigOf = (p) => empOf(p)?.designationId?.title || '';
const bankOf = (p) => (p.bankAccountId ? `${p.bankAccountId.bankName || ''} ${p.bankAccountId.accountNumber || ''}`.trim() : '');
const periodLabel = (p) => `${p.periodStartDate || '-'} to ${p.periodEndDate || '-'}`;

const inputCls = 'w-full px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-indigo-500';
const labelCls = 'block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1';

/**
 * Paid salary records: search, filter, download (slip PDF / list Excel / list PDF), edit and delete.
 */
export default function SalaryPaymentsRecords({ selectedYear, selectedMonth, companyName = 'GLX INDUSTRIES', onViewSlip }) {
    const queryClient = useQueryClient();
    const pageMonth = `${selectedYear}-${pad(selectedMonth)}`;

    const [searchInput, setSearchInput] = useState('');
    const [search, setSearch] = useState('');
    const [periodMonth, setPeriodMonth] = useState(pageMonth);
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [departmentId, setDepartmentId] = useState('all');
    const [staffType, setStaffType] = useState('monthly');
    const [paymentMethod, setPaymentMethod] = useState('all');
    const [status, setStatus] = useState('paid');
    const [minAmount, setMinAmount] = useState('');
    const [maxAmount, setMaxAmount] = useState('');
    const [sortBy, setSortBy] = useState('date');
    const [sortDir, setSortDir] = useState('desc');
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(25);
    const [showMoreFilters, setShowMoreFilters] = useState(false);

    const [editing, setEditing] = useState(null);
    const [deleting, setDeleting] = useState(null);

    // Follow the month chosen at the top of the page
    useEffect(() => { setPeriodMonth(pageMonth); setPage(1); }, [pageMonth]);

    // Debounce the search box
    useEffect(() => {
        const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 350);
        return () => clearTimeout(t);
    }, [searchInput]);

    const filters = useMemo(() => ({
        search, periodMonth, from, to, departmentId, staffType, paymentMethod, status, minAmount, maxAmount, sortBy, sortDir
    }), [search, periodMonth, from, to, departmentId, staffType, paymentMethod, status, minAmount, maxAmount, sortBy, sortDir]);

    const cleanParams = (extra = {}) => {
        const p = { ...filters, ...extra };
        Object.keys(p).forEach(k => { if (p[k] === '' || p[k] === null || p[k] === undefined) delete p[k]; });
        return p;
    };

    const { data, isLoading, isFetching, refetch } = useQuery({
        queryKey: ['salary-payments', 'list', filters, page, limit],
        queryFn: () => manualAttendanceApi.listAllSalaryPayments(cleanParams({ page, limit })),
        placeholderData: keepPreviousData,
    });
    const rows = data?.data || [];
    const totals = data?.totals || {};
    const pagination = data?.pagination || { page: 1, pages: 1, total: 0 };

    const { data: deptData } = useQuery({
        queryKey: ['departments-list-simple'],
        queryFn: () => departmentsApi.list(),
        staleTime: 5 * 60 * 1000,
    });
    const departments = deptData?.data || [];

    const setFilter = (setter) => (e) => { setter(e.target.value); setPage(1); };

    const setQuickRange = (key) => {
        const today = todayStr();
        const y = Number(today.slice(0, 4));
        const m = Number(today.slice(5, 7));
        const prevY = m === 1 ? y - 1 : y;
        const prevM = m === 1 ? 12 : m - 1;
        setPeriodMonth('');
        if (key === 'today') { setFrom(today); setTo(today); }
        else if (key === 'thisMonth') { setFrom(monthStartStr(y, m)); setTo(monthEndStr(y, m)); }
        else if (key === 'lastMonth') { setFrom(monthStartStr(prevY, prevM)); setTo(monthEndStr(prevY, prevM)); }
        else if (key === 'last7') { setFrom(addDays(today, -6)); setTo(today); }
        else if (key === 'thisYear') { setFrom(`${y}-01-01`); setTo(`${y}-12-31`); }
        else if (key === 'all') { setFrom(''); setTo(''); }
        setPage(1);
    };

    const resetFilters = () => {
        setSearchInput(''); setSearch(''); setPeriodMonth(pageMonth); setFrom(''); setTo('');
        setDepartmentId('all'); setStaffType('monthly'); setPaymentMethod('all'); setStatus('paid');
        setMinAmount(''); setMaxAmount(''); setSortBy('date'); setSortDir('desc'); setPage(1);
    };

    const filterSummary = () => {
        const parts = [];
        if (periodMonth) { const [y, m] = periodMonth.split('-'); parts.push(`Salary month: ${MONTH_NAMES[Number(m) - 1]} ${y}`); }
        if (from || to) parts.push(`Paid: ${from || '...'} to ${to || '...'}`);
        if (staffType !== 'all') parts.push(staffType === 'monthly' ? 'Monthly staff' : 'Hourly / daily staff');
        if (departmentId !== 'all') parts.push(`Dept: ${departments.find(d => d._id === departmentId)?.name || ''}`);
        if (paymentMethod !== 'all') parts.push(METHOD_LABELS[paymentMethod]);
        if (status !== 'paid') parts.push(status === 'deleted' ? 'Deleted only' : 'Paid + deleted');
        if (search) parts.push(`Search: "${search}"`);
        return parts.join('  |  ') || 'All salary payments';
    };

    // ---------- Downloads ----------
    const fetchAllForExport = async () => {
        const res = await manualAttendanceApi.listAllSalaryPayments(cleanParams({ page: 1, limit: 1000 }));
        return { list: res.data || [], totals: res.totals || {} };
    };

    const exportExcel = async () => {
        try {
            const { list, totals: t } = await fetchAllForExport();
            if (!list.length) return toast.error('No salary payments to export');
            const sheetRows = list.map(p => ({
                'Voucher No': p.voucherNumber,
                'Employee': p.employeeName,
                'Emp Code': p.employeeCode,
                'Department': deptOf(p),
                'Designation': desigOf(p),
                'Salary Period': periodLabel(p),
                'Paid Date': p.paymentDateString || '',
                'Method': METHOD_LABELS[p.paymentMethod] || p.paymentMethod,
                'Bank Account': bankOf(p),
                'Reference': p.reference || '',
                'Basic Salary': Number(p.basicSalary || 0),
                'OT / Commission': Number(p.otCommission || 0),
                'Gross Salary': Number(p.grossSalary || 0),
                'Advance': Number(p.totalAdvance || 0),
                'Other Deductions': Number(p.totalDeductions || 0),
                'EPF (Employee)': Number(p.epfEmployeeDeduction || 0),
                'Net Paid': Number(p.netSalary || 0),
                'Status': p.deletedAt ? 'Deleted' : 'Paid',
                'Notes': p.notes || ''
            }));
            sheetRows.push({
                'Voucher No': 'TOTAL', 'Employee': `${list.length} payments`,
                'Basic Salary': t.basic || 0, 'OT / Commission': t.otCommission || 0, 'Gross Salary': t.gross || 0,
                'Advance': t.advance || 0, 'Other Deductions': t.deductions || 0, 'EPF (Employee)': t.epf || 0, 'Net Paid': t.net || 0
            });
            const ws = XLSX.utils.json_to_sheet(sheetRows);
            ws['!cols'] = Object.keys(sheetRows[0]).map(k => ({ wch: Math.max(12, k.length + 2) }));
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Salary Payments');
            XLSX.writeFile(wb, `Salary_Payments_${todayStr()}.xlsx`);
            toast.success(`Exported ${list.length} salary payments to Excel`);
        } catch (err) {
            toast.error('Excel export failed: ' + (err.response?.data?.message || err.message));
        }
    };

    const exportListPdf = async () => {
        try {
            const { list, totals: t } = await fetchAllForExport();
            if (!list.length) return toast.error('No salary payments to export');
            const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
            doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
            doc.text(`${companyName} - Salary Payments`, 14, 14);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
            doc.text(filterSummary(), 14, 20);
            doc.text(`Printed: ${new Date().toLocaleString()}`, 283, 14, { align: 'right' });
            const n = (v) => (Number(v) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            autoTable(doc, {
                startY: 25,
                head: [['Voucher', 'Employee', 'Dept', 'Salary Period', 'Paid Date', 'Method', 'Gross', 'Advance', 'Deduct.', 'EPF', 'Net Paid', 'Status']],
                body: list.map(p => [
                    p.voucherNumber, `${p.employeeName}\n${p.employeeCode}`, deptOf(p), periodLabel(p), p.paymentDateString || '',
                    METHOD_LABELS[p.paymentMethod] || p.paymentMethod, n(p.grossSalary), n(p.totalAdvance), n(p.totalDeductions),
                    n(p.epfEmployeeDeduction), n(p.netSalary), p.deletedAt ? 'Deleted' : 'Paid'
                ]),
                foot: [['TOTAL', `${list.length} payments`, '', '', '', '', n(t.gross), n(t.advance), n(t.deductions), n(t.epf), n(t.net), '']],
                theme: 'striped',
                headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
                footStyles: { fillColor: [236, 253, 245], textColor: [6, 95, 70], fontStyle: 'bold', fontSize: 8 },
                bodyStyles: { fontSize: 7.5 },
                columnStyles: { 6: { halign: 'right' }, 7: { halign: 'right' }, 8: { halign: 'right' }, 9: { halign: 'right' }, 10: { halign: 'right', fontStyle: 'bold' } },
                margin: { left: 10, right: 10 }
            });
            doc.save(`Salary_Payments_${todayStr()}.pdf`);
            toast.success(`Downloaded list of ${list.length} salary payments`);
        } catch (err) {
            toast.error('PDF export failed: ' + (err.response?.data?.message || err.message));
        }
    };

    const downloadSlipPdf = (p) => {
        try {
            const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
            doc.setFillColor(15, 23, 42); doc.rect(0, 0, 148, 28, 'F');
            doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(15);
            doc.text('SALARY PAYMENT VOUCHER', 12, 13);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
            doc.text(companyName, 12, 20);
            doc.setFontSize(8);
            doc.text(`No: ${p.voucherNumber || '-'}`, 136, 12, { align: 'right' });
            doc.text(`Paid: ${p.paymentDateString || '-'}`, 136, 18, { align: 'right' });
            doc.text(p.deletedAt ? 'STATUS: DELETED' : 'STATUS: PAID', 136, 24, { align: 'right' });

            doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5);
            doc.text(`Employee: ${p.employeeName} (${p.employeeCode})`, 12, 36);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
            doc.text(`Dept: ${deptOf(p)}${desigOf(p) ? '   |   ' + desigOf(p) : ''}`, 12, 41.5);
            doc.text(`Salary period: ${periodLabel(p)}`, 12, 47);
            const methodLine = `Method: ${METHOD_LABELS[p.paymentMethod] || p.paymentMethod}${bankOf(p) ? '  (' + bankOf(p) + ')' : ''}${p.reference ? '   Ref: ' + p.reference : ''}`;
            doc.text(methodLine, 12, 52.5);

            const body = [
                ['Basic Salary', money(p.basicSalary)],
                ['OT / Commission', money(p.otCommission)],
                ['Gross Salary', money(p.grossSalary)],
            ];
            if (Number(p.totalAdvance) > 0) body.push(['Less: Salary Advance', `- ${money(p.totalAdvance)}`]);
            if (Number(p.totalDeductions) > 0) body.push(['Less: Other Deductions', `- ${money(p.totalDeductions)}`]);
            if (Number(p.epfEmployeeDeduction) > 0) body.push(['Less: EPF (Employee)', `- ${money(p.epfEmployeeDeduction)}`]);
            autoTable(doc, {
                startY: 57,
                head: [['Description', 'Amount']],
                body,
                theme: 'striped',
                headStyles: { fillColor: [15, 23, 42], fontSize: 8 },
                bodyStyles: { fontSize: 8.5 },
                columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
                margin: { left: 12, right: 12 }
            });
            const y = doc.lastAutoTable.finalY + 6;
            doc.setFillColor(236, 253, 245); doc.roundedRect(12, y, 124, 13, 2, 2, 'F');
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(15, 23, 42);
            doc.text('NET PAID:', 16, y + 8.5);
            doc.setFontSize(12); doc.setTextColor(22, 101, 52);
            doc.text(money(p.netSalary), 132, y + 8.5, { align: 'right' });
            if (p.notes) {
                doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(71, 85, 105);
                doc.text(doc.splitTextToSize(`Notes: ${p.notes}`, 124), 12, y + 20);
            }
            doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(100, 116, 139);
            doc.line(12, y + 38, 55, y + 38); doc.text('Authorized Signature', 12, y + 42);
            doc.line(93, y + 38, 136, y + 38); doc.text('Employee Signature', 93, y + 42);
            doc.save(`Salary_${(p.employeeName || 'Employee').replace(/\s+/g, '_')}_${p.voucherNumber || p.periodEndDate}.pdf`);
        } catch (err) {
            toast.error('Failed to create PDF: ' + err.message);
        }
    };

    // ---------- Delete ----------
    const deleteMutation = useMutation({
        mutationFn: ({ id, reason }) => manualAttendanceApi.deleteSalaryPayment(id, reason),
        onSuccess: (res) => {
            toast.success(res.message || 'Salary payment deleted');
            setDeleting(null);
            queryClient.invalidateQueries({ queryKey: ['salary-payments'] });
            queryClient.invalidateQueries({ queryKey: ['employee-sheet'] });
            queryClient.invalidateQueries({ queryKey: ['normal-payslip'] });
            queryClient.invalidateQueries({ queryKey: ['manual-attendance-daily'] });
            queryClient.invalidateQueries({ queryKey: ['advances'] });
        },
        onError: (err) => toast.error(err.response?.data?.message || err.message || 'Delete failed')
    });

    const sortHeader = (key, label, align = 'left') => (
        <th
            className={`py-2.5 px-3 cursor-pointer select-none hover:text-indigo-600 ${align === 'right' ? 'text-right' : ''}`}
            onClick={() => {
                if (sortBy === key) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
                else { setSortBy(key); setSortDir(key === 'name' ? 'asc' : 'desc'); }
                setPage(1);
            }}
            title="Click to sort"
        >
            {label}{sortBy === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
        </th>
    );

    return (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
            {/* Header */}
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                        <Receipt size={18} className="text-emerald-600" /> Paid Salary Records
                    </h2>
                    <p className="text-[11px] text-slate-500">Search, filter, download, edit or delete salary payments that were already made.</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={exportExcel} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 cursor-pointer">
                        <FileSpreadsheet size={14} /> Excel
                    </button>
                    <button type="button" onClick={exportListPdf} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-900 text-white flex items-center gap-1.5 cursor-pointer">
                        <FileText size={14} /> PDF List
                    </button>
                    <button type="button" onClick={() => refetch()} className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 cursor-pointer" title="Refresh">
                        <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
                    </button>
                </div>
            </div>

            {/* Filters */}
            <div className="p-3 bg-slate-50/60 dark:bg-slate-800/30 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2">
                    <div className="col-span-2">
                        <label className={labelCls}>Search employee</label>
                        <div className="relative">
                            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                            <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Name, code, voucher no, reference..." className={`${inputCls} pl-8`} />
                        </div>
                    </div>
                    <div>
                        <label className={labelCls}>Salary month</label>
                        <input type="month" value={periodMonth} onChange={setFilter(setPeriodMonth)} className={inputCls} />
                    </div>
                    <div>
                        <label className={labelCls}>Paid from</label>
                        <input type="date" value={from} onChange={setFilter(setFrom)} className={inputCls} />
                    </div>
                    <div>
                        <label className={labelCls}>Paid to</label>
                        <input type="date" value={to} onChange={setFilter(setTo)} className={inputCls} />
                    </div>
                    <div>
                        <label className={labelCls}>Department</label>
                        <select value={departmentId} onChange={setFilter(setDepartmentId)} className={inputCls}>
                            <option value="all">All departments</option>
                            {departments.map(d => <option key={d._id} value={d._id}>{d.name}</option>)}
                        </select>
                    </div>
                    <div>
                        <label className={labelCls}>Payment method</label>
                        <select value={paymentMethod} onChange={setFilter(setPaymentMethod)} className={inputCls}>
                            <option value="all">All methods</option>
                            <option value="cash">Cash</option>
                            <option value="bank_transfer">Bank Transfer</option>
                            <option value="cheque">Cheque</option>
                        </select>
                    </div>
                </div>

                {showMoreFilters && (
                    <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2">
                        <div>
                            <label className={labelCls}>Staff type</label>
                            <select value={staffType} onChange={setFilter(setStaffType)} className={inputCls}>
                                <option value="monthly">Monthly staff</option>
                                <option value="hourly">Hourly / daily staff</option>
                                <option value="all">All staff</option>
                            </select>
                        </div>
                        <div>
                            <label className={labelCls}>Status</label>
                            <select value={status} onChange={setFilter(setStatus)} className={inputCls}>
                                <option value="paid">Paid</option>
                                <option value="deleted">Deleted</option>
                                <option value="all">Paid + deleted</option>
                            </select>
                        </div>
                        <div>
                            <label className={labelCls}>Net from (Rs.)</label>
                            <input type="number" min="0" value={minAmount} onChange={setFilter(setMinAmount)} placeholder="0" className={inputCls} />
                        </div>
                        <div>
                            <label className={labelCls}>Net to (Rs.)</label>
                            <input type="number" min="0" value={maxAmount} onChange={setFilter(setMaxAmount)} placeholder="Any" className={inputCls} />
                        </div>
                        <div>
                            <label className={labelCls}>Rows per page</label>
                            <select value={limit} onChange={(e) => { setLimit(Number(e.target.value)); setPage(1); }} className={inputCls}>
                                {[10, 25, 50, 100, 200].map(n => <option key={n} value={n}>{n}</option>)}
                            </select>
                        </div>
                    </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase text-slate-400 mr-1">Paid date:</span>
                    {[['today', 'Today'], ['last7', 'Last 7 days'], ['thisMonth', 'This month'], ['lastMonth', 'Last month'], ['thisYear', 'This year'], ['all', 'Any date']].map(([k, l]) => (
                        <button key={k} type="button" onClick={() => setQuickRange(k)} className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400 cursor-pointer">{l}</button>
                    ))}
                    {periodMonth && (
                        <button type="button" onClick={() => { setPeriodMonth(''); setPage(1); }} className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 cursor-pointer">
                            All salary months ✕
                        </button>
                    )}
                    <div className="ml-auto flex items-center gap-1.5">
                        <button type="button" onClick={() => setShowMoreFilters(v => !v)} className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 flex items-center gap-1 cursor-pointer">
                            <Filter size={12} /> {showMoreFilters ? 'Fewer filters' : 'More filters'}
                        </button>
                        <button type="button" onClick={resetFilters} className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 flex items-center gap-1 cursor-pointer">
                            <RotateCcw size={12} /> Reset
                        </button>
                    </div>
                </div>
            </div>

            {/* Totals */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 p-3 border-b border-slate-200 dark:border-slate-800 text-center">
                {[
                    ['Payments', String(totals.count || 0), 'text-slate-900 dark:text-white'],
                    ['Gross', money(totals.gross), 'text-indigo-600 dark:text-indigo-400'],
                    ['Advances', money(totals.advance), 'text-amber-600'],
                    ['Deductions', money(totals.deductions), 'text-rose-600'],
                    ['EPF', money(totals.epf), 'text-rose-600'],
                    ['Net Paid', money(totals.net), 'text-emerald-700 dark:text-emerald-300'],
                ].map(([l, v, c]) => (
                    <div key={l} className="rounded-xl bg-slate-50 dark:bg-slate-800/50 py-1.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{l}</div>
                        <div className={`text-sm font-black font-mono ${c}`}>{v}</div>
                    </div>
                ))}
            </div>

            {/* Table */}
            {isLoading ? (
                <div className="py-14 text-center text-slate-400 text-xs font-semibold">
                    <RefreshCw size={20} className="animate-spin mx-auto mb-2 text-indigo-600" /> Loading salary payments...
                </div>
            ) : rows.length === 0 ? (
                <div className="py-14 text-center text-slate-400">
                    <Receipt size={30} className="mx-auto mb-2 opacity-40" />
                    <p className="font-bold text-sm text-slate-600 dark:text-slate-300">No salary payments found</p>
                    <p className="text-xs mt-1">Try another month, clear the search, or press Reset.</p>
                </div>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse">
                        <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700">
                            <tr className="text-[10.5px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300">
                                <th className="py-2.5 px-3">Voucher</th>
                                {sortHeader('name', 'Employee')}
                                {sortHeader('period', 'Salary Period')}
                                {sortHeader('date', 'Paid Date')}
                                <th className="py-2.5 px-3">Method</th>
                                <th className="py-2.5 px-3 text-right">Gross</th>
                                <th className="py-2.5 px-3 text-right">Advance</th>
                                <th className="py-2.5 px-3 text-right">Deduct. + EPF</th>
                                {sortHeader('amount', 'Net Paid', 'right')}
                                <th className="py-2.5 px-3 text-center min-w-[150px]">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {rows.map(p => {
                                const isDeleted = Boolean(p.deletedAt);
                                return (
                                    <tr key={p._id} className={isDeleted ? 'bg-rose-50/40 dark:bg-rose-950/10 opacity-70' : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'}>
                                        <td className="py-2.5 px-3 font-mono font-bold text-slate-700 dark:text-slate-300">
                                            {p.voucherNumber}
                                            {isDeleted && <span className="ml-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-100 text-rose-700">DELETED</span>}
                                        </td>
                                        <td className="py-2.5 px-3">
                                            <div className="font-bold text-slate-900 dark:text-white">{p.employeeName}</div>
                                            <div className="text-[10.5px] text-slate-400 font-mono">{p.employeeCode} · {deptOf(p)}</div>
                                        </td>
                                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">{p.periodStartDate}<br />{p.periodEndDate}</td>
                                        <td className="py-2.5 px-3 font-mono font-semibold">{p.paymentDateString || '-'}</td>
                                        <td className="py-2.5 px-3">
                                            <div className="font-semibold">{METHOD_LABELS[p.paymentMethod] || p.paymentMethod}</div>
                                            {(bankOf(p) || p.reference) && <div className="text-[10px] text-slate-400">{bankOf(p)}{p.reference ? ` · ${p.reference}` : ''}</div>}
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono">{money(p.grossSalary)}</td>
                                        <td className="py-2.5 px-3 text-right font-mono text-amber-600">{Number(p.totalAdvance) ? money(p.totalAdvance) : '-'}</td>
                                        <td className="py-2.5 px-3 text-right font-mono text-rose-600">
                                            {Number(p.totalDeductions) + Number(p.epfEmployeeDeduction) ? money(Number(p.totalDeductions || 0) + Number(p.epfEmployeeDeduction || 0)) : '-'}
                                        </td>
                                        <td className="py-2.5 px-3 text-right font-mono font-black text-emerald-700 dark:text-emerald-300">{money(p.netSalary)}</td>
                                        <td className="py-2.5 px-3">
                                            <div className="flex items-center justify-center gap-1">
                                                {onViewSlip && (
                                                    <button type="button" onClick={() => onViewSlip(p)} className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 cursor-pointer" title="View salary slip (print / PDF)">
                                                        <Eye size={13} />
                                                    </button>
                                                )}
                                                <button type="button" onClick={() => downloadSlipPdf(p)} className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer" title="Download payment voucher PDF">
                                                    <Download size={13} />
                                                </button>
                                                {!isDeleted && (
                                                    <>
                                                        <button type="button" onClick={() => setEditing(p)} className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 cursor-pointer" title="Edit payment">
                                                            <Pencil size={13} />
                                                        </button>
                                                        <button type="button" onClick={() => setDeleting(p)} className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer" title="Delete payment">
                                                            <Trash2 size={13} />
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {/* Pagination */}
            {pagination.total > 0 && (
                <div className="flex items-center justify-between p-3 text-xs text-slate-500 border-t border-slate-200 dark:border-slate-800">
                    <span>Showing {(pagination.page - 1) * pagination.limit + 1}–{Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total}</span>
                    <div className="flex items-center gap-1">
                        <button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="p-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40 cursor-pointer"><ChevronLeft size={14} /></button>
                        <span className="px-2 font-bold">Page {pagination.page} / {pagination.pages}</span>
                        <button type="button" disabled={page >= pagination.pages} onClick={() => setPage(p => p + 1)} className="p-1 rounded-lg bg-slate-100 dark:bg-slate-800 disabled:opacity-40 cursor-pointer"><ChevronRight size={14} /></button>
                    </div>
                </div>
            )}

            {editing && <EditSalaryPaymentModal payment={editing} onClose={() => setEditing(null)} />}

            {deleting && (
                <DeleteSalaryPaymentModal
                    payment={deleting}
                    isLoading={deleteMutation.isPending}
                    onClose={() => setDeleting(null)}
                    onConfirm={(reason) => deleteMutation.mutate({ id: deleting._id, reason })}
                />
            )}
        </div>
    );
}

function ModalShell({ title, onClose, children, footer }) {
    return (
        <div className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-3" onClick={onClose}>
            <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-xl max-h-[92vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="font-black text-sm text-slate-900 dark:text-white">{title}</h3>
                    <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"><X size={16} /></button>
                </div>
                <div className="p-5 overflow-y-auto">{children}</div>
                <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">{footer}</div>
            </div>
        </div>
    );
}

function EditSalaryPaymentModal({ payment, onClose }) {
    const queryClient = useQueryClient();
    const [form, setForm] = useState({
        paymentDate: payment.paymentDateString || (payment.paymentDate ? ymd(payment.paymentDate) : ''),
        paymentMethod: payment.paymentMethod || 'cash',
        bankAccountId: payment.bankAccountId?._id || payment.bankAccountId || '',
        reference: payment.reference || '',
        notes: payment.notes || '',
        basicSalary: payment.basicSalary ?? 0,
        otCommission: payment.otCommission ?? 0,
        totalAdvance: payment.totalAdvance ?? 0,
        totalDeductions: payment.totalDeductions ?? 0,
        epfEmployeeDeduction: payment.epfEmployeeDeduction ?? 0,
        netSalary: payment.netSalary ?? 0,
    });
    const originalCalcNet = Math.max(0, Number(payment.grossSalary || 0) - Number(payment.totalAdvance || 0) - Number(payment.totalDeductions || 0) - Number(payment.epfEmployeeDeduction || 0));
    const [manualNet, setManualNet] = useState(Math.abs(originalCalcNet - Number(payment.netSalary || 0)) > 0.01);

    const { data: banks = [] } = useQuery({
        queryKey: ['bank-accounts-simple'],
        queryFn: async () => (await api.get('/finance/bank-accounts')).data?.data || [],
        staleTime: 5 * 60 * 1000,
    });

    const gross = Number(form.basicSalary || 0) + Number(form.otCommission || 0);
    const calcNet = Math.max(0, gross - Number(form.totalAdvance || 0) - Number(form.totalDeductions || 0) - Number(form.epfEmployeeDeduction || 0));
    const net = manualNet ? Number(form.netSalary || 0) : Math.round(calcNet * 100) / 100;

    const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

    const mutation = useMutation({
        mutationFn: (data) => manualAttendanceApi.updateSalaryPayment(payment._id, data),
        onSuccess: (res) => {
            toast.success(res.message || 'Salary payment updated');
            queryClient.invalidateQueries({ queryKey: ['salary-payments'] });
            queryClient.invalidateQueries({ queryKey: ['normal-payslip'] });
            queryClient.invalidateQueries({ queryKey: ['employee-sheet'] });
            onClose();
        },
        onError: (err) => toast.error(err.response?.data?.message || err.message || 'Update failed')
    });

    const save = () => {
        if (!form.paymentDate) return toast.error('Choose a payment date');
        if (form.paymentMethod === 'bank_transfer' && !form.bankAccountId) {
            return toast.error('Choose the bank account for a bank transfer');
        }
        mutation.mutate({
            paymentDate: form.paymentDate,
            paymentMethod: form.paymentMethod,
            bankAccountId: form.paymentMethod === 'cash' ? '' : form.bankAccountId,
            reference: form.reference,
            notes: form.notes,
            basicSalary: Number(form.basicSalary || 0),
            otCommission: Number(form.otCommission || 0),
            totalAdvance: Number(form.totalAdvance || 0),
            totalDeductions: Number(form.totalDeductions || 0),
            epfEmployeeDeduction: Number(form.epfEmployeeDeduction || 0),
            netSalary: net,
        });
    };

    const numField = (k, label) => (
        <div>
            <label className={labelCls}>{label}</label>
            <input type="number" min="0" step="0.01" value={form[k]} onChange={set(k)} className={`${inputCls} text-right font-mono`} />
        </div>
    );

    return (
        <ModalShell
            title={`Edit salary payment ${payment.voucherNumber}`}
            onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} className="px-4 py-1.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer">Cancel</button>
                <button type="button" disabled={mutation.isPending} onClick={save} className="px-4 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 cursor-pointer">
                    {mutation.isPending ? 'Saving...' : 'Save changes'}
                </button>
            </>}
        >
            <div className="mb-3 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs">
                <div className="font-bold text-slate-900 dark:text-white">{payment.employeeName} <span className="font-mono text-slate-400">({payment.employeeCode})</span></div>
                <div className="text-slate-500">Salary period: {periodLabel(payment)}. To change the period, delete this payment and pay again.</div>
            </div>
            <div className="grid grid-cols-2 gap-3">
                <div>
                    <label className={labelCls}>Paid date</label>
                    <input type="date" value={form.paymentDate} onChange={set('paymentDate')} className={inputCls} />
                </div>
                <div>
                    <label className={labelCls}>Payment method</label>
                    <select value={form.paymentMethod} onChange={set('paymentMethod')} className={inputCls}>
                        <option value="cash">Cash</option>
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="cheque">Cheque</option>
                    </select>
                </div>
                {form.paymentMethod !== 'cash' && (
                    <div>
                        <label className={labelCls}>Bank account</label>
                        <select value={form.bankAccountId} onChange={set('bankAccountId')} className={inputCls}>
                            <option value="">Select account</option>
                            {banks.map(b => <option key={b._id} value={b._id}>{b.bankName} - {b.accountNumber}</option>)}
                        </select>
                    </div>
                )}
                <div className={form.paymentMethod === 'cash' ? 'col-span-2' : ''}>
                    <label className={labelCls}>Reference / cheque no</label>
                    <input value={form.reference} onChange={set('reference')} className={inputCls} />
                </div>
                {numField('basicSalary', 'Basic salary')}
                {numField('otCommission', 'OT / Commission')}
                {numField('totalAdvance', 'Advance deducted')}
                {numField('totalDeductions', 'Other deductions')}
                {numField('epfEmployeeDeduction', 'EPF (employee)')}
                <div>
                    <label className={labelCls}>Gross salary</label>
                    <div className={`${inputCls} text-right font-mono bg-slate-100`}>{money(gross)}</div>
                </div>
                <div className="col-span-2 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-emerald-800 dark:text-emerald-300">NET PAID</span>
                        <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
                            <input type="checkbox" checked={manualNet} onChange={(e) => { setManualNet(e.target.checked); if (e.target.checked) setForm(f => ({ ...f, netSalary: Math.round(calcNet * 100) / 100 })); }} />
                            Type net amount myself
                        </label>
                    </div>
                    {manualNet ? (
                        <input type="number" min="0" step="0.01" value={form.netSalary} onChange={set('netSalary')} className={`${inputCls} mt-2 text-right font-mono font-black text-base`} />
                    ) : (
                        <div className="mt-1 text-right font-mono font-black text-lg text-emerald-700 dark:text-emerald-300">{money(net)}</div>
                    )}
                    {!manualNet && <div className="text-[10px] text-slate-500 text-right">Gross − advance − deductions − EPF</div>}
                </div>
                <div className="col-span-2">
                    <label className={labelCls}>Notes</label>
                    <textarea rows={2} value={form.notes} onChange={set('notes')} className={inputCls} />
                </div>
            </div>
        </ModalShell>
    );
}

function DeleteSalaryPaymentModal({ payment, isLoading, onClose, onConfirm }) {
    const [reason, setReason] = useState('');
    return (
        <ModalShell
            title="Delete salary payment?"
            onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} className="px-4 py-1.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer">Cancel</button>
                <button type="button" disabled={isLoading} onClick={() => onConfirm(reason)} className="px-4 py-1.5 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50 cursor-pointer">
                    {isLoading ? 'Deleting...' : 'Yes, delete'}
                </button>
            </>}
        >
            <div className="text-xs space-y-2 text-slate-700 dark:text-slate-300">
                <p>
                    <strong>{payment.voucherNumber}</strong> for <strong>{payment.employeeName}</strong>, period {periodLabel(payment)}, net <strong>{money(payment.netSalary)}</strong>.
                </p>
                <ul className="list-disc pl-5 text-slate-500">
                    <li>The days in this period become <strong>unpaid</strong> again on the paysheet, so you can pay them again.</li>
                    <li>Advances that were taken off in this payment become <strong>not deducted</strong> again.</li>
                    <li>The record is kept as "Deleted" (Status filter → Deleted) and the change is saved in the audit log.</li>
                </ul>
                <div>
                    <label className={labelCls}>Reason (optional)</label>
                    <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. wrong amount, paid twice" className={inputCls} />
                </div>
            </div>
        </ModalShell>
    );
}
