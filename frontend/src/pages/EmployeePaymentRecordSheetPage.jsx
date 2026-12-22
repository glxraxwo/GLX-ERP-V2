import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
    Save, Printer, ArrowLeft, RefreshCw, FileText, Check,
    Calendar, Users, Download, Sparkles, Building2, Eye,
    ShieldAlert, Sliders, Keyboard, Percent, Search, Clock, CheckCheck, Briefcase
} from 'lucide-react';
import toast from 'react-hot-toast';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { manualAttendanceApi, employeesApi } from '../features/hr/hrApi';
import { useSettings } from '../features/settings/useSettings';
import NormalPayslipModal from '../components/NormalPayslipModal';
import SalaryPoliciesModal from '../components/SalaryPoliciesModal';
import RecordAdvanceModal from '../components/RecordAdvanceModal';
import PaySalaryModal from '../components/PaySalaryModal';
import SalaryAdvanceModal from '../components/hr/SalaryAdvanceModal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { Plus, Wallet, CheckCircle2, Lock } from 'lucide-react';
import { formatHoursHM, formatMinutesHM, hoursToMinutes, minutesToHours, payForHours, parseDurationToHours } from '../utils/timeFormat';
import { toDateStr, todayStr, isDateStr, addDays, dateRange, dayNameOf, monthStartStr, monthEndStr, toPrintDate } from '../utils/localDate';
import { getPayPeriod } from '../utils/payPeriod';
import { askDownloadPdf } from '../utils/askDownloadPdf';
import { PAYSHEET_COLUMNS, ALIGN_CLASS, PDF_TABLE_LEFT, PDF_TABLE_WIDTH, paysheetPdfHead, paysheetPdfColumnStyles, paysheetCellsInOrder, paysheetPdfColumnX, PAYSHEET_HEADER, paysheetHeaderCss, PAYSHEET_TABLE, paysheetBodyCss, paysheetPdfSummaryHeight, formatPaysheetTime, PAYSHEET_TIME_FORMATS, PAYSHEET_TIME_FORMAT_DEFAULT, PAYSHEET_TIME_FORMAT_STORAGE_KEY } from '../utils/paysheetColumns';
import { cycleContaining, cycleStartingInMonth, describeCycle, daysFromDateRange, normalizeCycleStartDay } from '../utils/salaryCycle';

// Helper: calendar day 'YYYY-MM-DD' in Sri Lanka time. Strings stay as they are, so a day can never
// move by one because of UTC/local time conversion. See utils/localDate.js.
const formatDateStr = (d) => toDateStr(d);

// Helper: Format Date to M/D/YYYY matching physical payment sheet (e.g. 8/8/2026)
const formatPrintDate = (val) => toPrintDate(val);

// IN / OUT times on the PDF / Print view: formatPaysheetTime() in utils/paysheetColumns.js (12h or 24h)

// Helper: Format duration between IN and OUT as HH:mm:00 (e.g. 09:20:00)
const formatPrintDuration = (row) => {
    if (!row) return '00:00:00';
    const inT = row.inTime || row.in;
    const outT = row.outTime || row.out;
    if (inT && outT) {
        const inMins = parseTimeToMinutes(inT);
        let outMins = parseTimeToMinutes(outT);
        if (inMins !== null && outMins !== null) {
            let diff = outMins - inMins;
            if (diff < 0) diff += 24 * 60; // overnight shift
            const h = Math.floor(diff / 60);
            const m = diff % 60;
            return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
        }
    }
    if (row.hours && !isNaN(row.hours) && Number(row.hours) > 0) {
        const totalMins = Math.round(Number(row.hours) * 60);
        const h = Math.floor(totalMins / 60);
        const m = totalMins % 60;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
    }
    return '00:00:00';
};

// Helper: Format Currency with 2 decimals (e.g. 2,333.33)
const formatPrintCurrency = (amount) => {
    const num = Number(amount) || 0;
    return num.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
};

// Flexible Time Parser
const parseTimeToMinutes = (str) => {
    if (!str) return null;
    const s = String(str).trim().toLowerCase();
    const isPm = s.includes('pm') || s.includes('p');
    const isAm = s.includes('am') || s.includes('a');
    const cleaned = s.replace(/[a-z]/g, '').trim();
    if (!cleaned) return null;

    let h = 0;
    let m = 0;
    if (cleaned.includes(':')) {
        const parts = cleaned.split(':');
        h = parseInt(parts[0], 10);
        m = parseInt(parts[1] || '0', 10);
    } else if (cleaned.includes('.')) {
        const parts = cleaned.split('.');
        h = parseInt(parts[0], 10);
        m = parseInt(parts[1] || '0', 10);
    } else {
        const digits = cleaned.replace(/\D/g, '');
        if (digits.length <= 2) {
            h = parseInt(digits, 10);
            m = 0;
        } else if (digits.length === 3) {
            if (parseInt(digits[0], 10) > 2) {
                h = parseInt(digits.slice(0, 1), 10);
                m = parseInt(digits.slice(1, 3), 10);
            } else {
                h = parseInt(digits.slice(0, 2), 10);
                m = parseInt(digits.slice(2, 3), 10) * 10;
            }
        } else if (digits.length >= 4) {
            h = parseInt(digits.slice(0, 2), 10);
            m = parseInt(digits.slice(2, 4), 10);
        }
    }

    if (isNaN(h)) return null;
    if (isNaN(m)) m = 0;

    if (isPm && h < 12) h += 12;
    if (isAm && h === 12) h = 0;

    return h * 60 + m;
};

// Helper: Format time as user types digits (e.g. "1800" -> "18:00", "830" -> "8:30")
const formatTimeAsYouType = (val) => {
    if (!val) return '';
    const clean = String(val).replace(/[^0-9:]/g, '');
    if (clean.includes(':')) {
        const parts = clean.split(':');
        const h = parts[0].slice(0, 2);
        const m = (parts[1] || '').slice(0, 2);
        return `${h}:${m}`;
    }
    const digits = clean.replace(/\D/g, '').slice(0, 4);
    if (digits.length <= 2) {
        if (digits.length === 2 && parseInt(digits, 10) > 23) {
            return `${digits[0]}:${digits[1]}`;
        }
        return digits;
    }
    if (digits.length === 3) {
        if (parseInt(digits[0], 10) > 2) {
            return `${digits[0]}:${digits.slice(1, 3)}`;
        }
        return `${digits.slice(0, 2)}:${digits[2]}`;
    }
    return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
};

// Helper: true when a typed time is complete (e.g. "09:30", "18:00", or "8:30")
const isCompleteTime = (val) => /^([01]\d|2[0-3]):[0-5]\d$/.test(val) || /^[3-9]:[0-5]\d$/.test(val);

// Helper: Normalize user time inputs (e.g. "8" -> "08:00", "8:30" -> "08:30", "1700" -> "17:00")
const normalizeTimeString = (val, fallback = '08:00') => {
    if (!val || typeof val !== 'string') return fallback;
    let clean = val.trim().replace(/[^0-9:]/g, '');
    if (!clean) return fallback;

    let h = 0;
    let m = 0;

    if (clean.includes(':')) {
        const parts = clean.split(':');
        h = parseInt(parts[0], 10);
        let mPart = parts[1] || '';
        if (mPart.length === 1) {
            m = parseInt(mPart + '0', 10);
        } else {
            m = parseInt(mPart, 10);
        }
    } else {
        const digits = clean.replace(/\D/g, '');
        if (digits.length === 1 || digits.length === 2) {
            h = parseInt(digits, 10);
            m = 0;
        } else if (digits.length === 3) {
            if (parseInt(digits[0], 10) > 2) {
                h = parseInt(digits.slice(0, 1), 10);
                m = parseInt(digits.slice(1, 3), 10);
            } else {
                h = parseInt(digits.slice(0, 2), 10);
                m = (parseInt(digits.slice(2, 3), 10) || 0) * 10;
            }
        } else if (digits.length >= 4) {
            h = parseInt(digits.slice(0, 2), 10);
            m = parseInt(digits.slice(2, 4), 10);
        }
    }

    if (isNaN(h)) h = 8;
    if (isNaN(m)) m = 0;
    h = Math.min(23, Math.max(0, h));
    m = Math.min(59, Math.max(0, m));
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

// Calculate Working Hours
const calculateHoursFromTimes = (inStr, outStr) => {
    const inMin = parseTimeToMinutes(inStr);
    const outMin = parseTimeToMinutes(outStr);
    if (inMin === null || outMin === null) return 0;

    let diff = outMin - inMin;
    if (diff < 0) diff += 24 * 60; // Overnight shift
    return minutesToHours(diff); // exact real time (e.g. 7h 20m = 440 min), never rounded to 2 decimals
};

// Default Policies Fallback
const defaultPoliciesFallback = [
    {
        id: 'pol-1',
        type: 'LATE_DEDUCTION',
        name: 'Late 10+ mins (Tier 1)',
        thresholdMinutes: 10,
        deductionAmount: 100,
        bonusAmount: 0,
        waiveIfHoursCovered: false,
        standardShiftHours: 9,
        appliesTo: 'ALL',
        isActive: true
    },
    {
        id: 'pol-2',
        type: 'LATE_DEDUCTION',
        name: 'Late 20+ mins (Tier 2)',
        thresholdMinutes: 20,
        deductionAmount: 200,
        bonusAmount: 0,
        waiveIfHoursCovered: false,
        standardShiftHours: 9,
        appliesTo: 'ALL',
        isActive: true
    },
    {
        id: 'pol-3',
        type: 'LATE_DEDUCTION',
        name: 'Late 30+ mins (Tier 3)',
        thresholdMinutes: 30,
        deductionAmount: 300,
        bonusAmount: 0,
        waiveIfHoursCovered: false,
        standardShiftHours: 9,
        appliesTo: 'ALL',
        isActive: true
    },
    {
        id: 'pol-4',
        type: 'ABSENT_DEDUCTION',
        name: 'Absent / Unticked Day',
        thresholdMinutes: 0,
        deductionAmount: 0,
        bonusAmount: 0,
        waiveIfHoursCovered: false,
        standardShiftHours: 9,
        appliesTo: 'ALL',
        isActive: false
    }
];

// Has this day been changed on screen compared with what the server gave? (v62)
const ROW_EDIT_FIELDS = ['isTicked', 'inTime', 'outTime', 'hours', 'daySalary', 'advance', 'deduction', 'reason'];
const isRowChangedOnScreen = (local, server) => ROW_EDIT_FIELDS.some(f => (
    f === 'isTicked'
        ? Boolean(local?.[f]) !== Boolean(server?.[f])
        : String(local?.[f] ?? '') !== String(server?.[f] ?? '')
));

// --- Remember the paysheet when leaving the page (v77) ---
// Last selected employee + date range, so coming back to the Manual paysheet opens the same sheet.
const LAST_SHEET_KEY = 'glx_manual_paysheet_last';
const readLastSheet = () => {
    try {
        const v = JSON.parse(localStorage.getItem(LAST_SHEET_KEY) || 'null');
        return v && typeof v.employeeId === 'string' && v.employeeId ? v : null;
    } catch {
        return null;
    }
};

// Was a saved day's deduction typed by hand? (then policies must keep it)
// Days saved since v57 carry deductionManual; older days are judged by their reason:
// no deduction, or a "Late..." / "Early..." / absent-policy reason, came from the policies.
const isSavedDeductionManual = (row, policies = []) => {
    if (typeof row.deductionManual === 'boolean') return row.deductionManual;
    const ded = Number(row.deduction) || 0;
    if (ded === 0) return false;
    const reason = String(row.reason || '').trim();
    if (reason.startsWith('Late') || reason.startsWith('Early')) return false;
    if (reason.startsWith('Absent') || policies.some(p => p && p.type === 'ABSENT_DEDUCTION' && p.name && reason.startsWith(p.name))) return false;
    return true;
};

// Pure Helper: Evaluate policy for a single row
const doesPolicyApplyToEmployee = (policy, employeeId) => {
    if (!policy) return false;
    const scope = policy.appliesTo;
    if (!scope || scope === 'ALL') return true;
    if (Array.isArray(scope)) {
        if (scope.length === 0 || scope.includes('ALL')) return true;
        return scope.some(id => String(id) === String(employeeId));
    }
    return String(scope) === String(employeeId);
};

const isPolicyEmployeeSpecific = (policy, employeeId) => {
    if (!policy) return false;
    const scope = policy.appliesTo;
    if (!scope || scope === 'ALL') return false;
    if (Array.isArray(scope)) {
        if (scope.length === 0 || scope.includes('ALL')) return false;
        return scope.some(id => String(id) === String(employeeId));
    }
    return String(scope) === String(employeeId);
};

const evaluateRowPolicy = (row, shiftOnTime, shiftOffTime, hourlyRate, activePolicies = [], currentEmployeeId = null, isMonthly = false) => {
    // Unticking day -> NO automatic 1000 cut!
    if (!row.isTicked) {
        const absentPol = activePolicies.find(p => p.isActive && p.type === 'ABSENT_DEDUCTION' && doesPolicyApplyToEmployee(p, currentEmployeeId));
        const cut = (!isMonthly && absentPol && absentPol.deductionAmount > 0) ? -Math.abs(absentPol.deductionAmount) : 0;
        return {
            ...row,
            inTime: '',
            outTime: '',
            in: '',
            out: '',
            hours: 0,
            daySalary: 0,
            deduction: row.deductionEdited ? row.deduction : cut,
            // Shown on the day like the late/early cuts, e.g. "Absent (-1000)", and saved with the day
            reason: row.deductionEdited ? (row.reason || '') : (cut !== 0 ? `Absent (${cut})` : '')
        };
    }

    const inT = row.inTime || shiftOnTime;
    const outT = row.outTime || shiftOffTime;
    const hrs = calculateHoursFromTimes(inT, outT) || 9;
    const standardHrs = calculateHoursFromTimes(shiftOnTime, shiftOffTime) || 9;

    // For monthly salary employee: late/early/absent policy deductions do NOT apply
    if (isMonthly) {
        return {
            ...row,
            inTime: inT,
            outTime: outT,
            in: inT,
            out: outT,
            hours: hrs,
            daySalary: payForHours(hrs, hourlyRate),
            deduction: 0,
            reason: ''
        };
    }

    let deduction = 0;
    let reasonParts = [];

    const inMin = parseTimeToMinutes(inT);
    const shiftInMin = parseTimeToMinutes(shiftOnTime);
    const outMin = parseTimeToMinutes(outT);
    const shiftOutMin = parseTimeToMinutes(shiftOffTime);

    // Filter policies for this specific employee or ALL
    const activePols = activePolicies.filter(p => p.isActive);

    // Prefer employee-specific late rules if defined, otherwise fallback to ALL rules
    const empSpecificLatePols = activePols.filter(p => p.type === 'LATE_DEDUCTION' && isPolicyEmployeeSpecific(p, currentEmployeeId));
    const latePolsToUse = empSpecificLatePols.length > 0
        ? empSpecificLatePols
        : activePols.filter(p => p.type === 'LATE_DEDUCTION' && doesPolicyApplyToEmployee(p, currentEmployeeId));

    // 1. Late Arrival Policies
    if (inMin !== null && shiftInMin !== null && inMin > shiftInMin) {
        const lateMinutes = inMin - shiftInMin;
        const matchedLatePolicies = latePolsToUse
            .filter(p => lateMinutes >= p.thresholdMinutes)
            .sort((a, b) => b.thresholdMinutes - a.thresholdMinutes);

        if (matchedLatePolicies.length > 0) {
            const matchedPol = matchedLatePolicies[0];
            if (matchedPol.waiveIfHoursCovered && hrs >= standardHrs) {
                reasonParts.push(`Late ${formatMinutesHM(lateMinutes)} (Covered)`);
            } else {
                deduction -= Math.abs(matchedPol.deductionAmount);
                reasonParts.push(`Late ${formatMinutesHM(lateMinutes)} (-${matchedPol.deductionAmount})`);
            }
        }
    }

    // 2. Early Departure Policies
    const empSpecificEarlyPols = activePols.filter(p => p.type === 'EARLY_DEPARTURE' && isPolicyEmployeeSpecific(p, currentEmployeeId));
    const earlyPolsToUse = empSpecificEarlyPols.length > 0
        ? empSpecificEarlyPols
        : activePols.filter(p => p.type === 'EARLY_DEPARTURE' && doesPolicyApplyToEmployee(p, currentEmployeeId));

    if (outMin !== null && shiftOutMin !== null && outMin < shiftOutMin) {
        const earlyMinutes = shiftOutMin - outMin;
        const matchedEarlyPolicies = earlyPolsToUse
            .filter(p => earlyMinutes >= p.thresholdMinutes)
            .sort((a, b) => b.thresholdMinutes - a.thresholdMinutes);

        if (matchedEarlyPolicies.length > 0) {
            const matchedPol = matchedEarlyPolicies[0];
            deduction -= Math.abs(matchedPol.deductionAmount);
            reasonParts.push(`Early ${formatMinutesHM(earlyMinutes)} (-${matchedPol.deductionAmount})`);
        }
    }

    // 3. Day Salary & Working Hours (Method 1: Full shift day pay & hours when late penalty applies)
    const hasLatePenalty = reasonParts.some(p => p.startsWith('Late') && p.includes('(-'));
    const minHoursPol = activePols.find(p => p.type === 'MIN_HOURS_FULL_PAY' && doesPolicyApplyToEmployee(p, currentEmployeeId));
    const meetsMinHours = minHoursPol && hrs >= (minHoursPol.thresholdMinutes / 60);

    // Hours are ALWAYS the real time worked (IN -> OUT), e.g. 09:30 -> 18:00 = 8h 30m.
    // A late arrival is only charged through its flat Deduction; no extra hours are credited.
    // MIN_HOURS_FULL_PAY keeps the real hours but pays the full shift day salary.
    const finalHours = hrs;
    const daySalary = meetsMinHours
        ? payForHours(Math.max(hrs, standardHrs), hourlyRate)
        : payForHours(hrs, hourlyRate);

    const finalReason = deduction !== 0
        ? (reasonParts.join(', ') || (row.reason && !row.reason.startsWith('Late') && !row.reason.startsWith('Early') && row.reason !== 'No Work' ? row.reason : ''))
        : (reasonParts.filter(p => p.includes('Covered')).join(', ') || '');

    return {
        ...row,
        inTime: inT,
        outTime: outT,
        hours: finalHours,
        daySalary,
        // A deduction typed by the user is kept as-is; auto late/early rules only fill it when untouched
        deduction: row.deductionEdited ? row.deduction : deduction,
        reason: row.deductionEdited ? (row.reason || '') : finalReason
    };
};

// Searchable Employee Combobox with Autocomplete Suggestions, Status Badges & Quick Tick Activation
function EmployeeSearchCombobox({ employees, selectedEmployeeId, onSelectEmployee, employeeFullName, onToggleStatus }) {
    const [searchTerm, setSearchTerm] = useState('');
    const [isOpen, setIsOpen] = useState(false);
    const [statusFilter, setStatusFilter] = useState('active'); // 'active' | 'inactive' | 'all'
    const containerRef = useRef(null);

    useEffect(() => {
        setSearchTerm(employeeFullName || '');
    }, [employeeFullName, selectedEmployeeId]);

    const counts = useMemo(() => {
        const all = employees.length;
        const active = employees.filter(e => e.status === 'active').length;
        const inactive = all - active;
        return { all, active, inactive };
    }, [employees]);

    const filteredEmployees = useMemo(() => {
        let list = employees;
        if (statusFilter === 'active') {
            list = list.filter(e => e.status === 'active');
        } else if (statusFilter === 'inactive') {
            list = list.filter(e => e.status !== 'active');
        }
        if (!searchTerm.trim()) return list;
        const q = searchTerm.toLowerCase();
        return list.filter(emp => {
            const name = (emp.fullName || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.displayName || '').toLowerCase();
            const code = (emp.payrollNumber || emp.employeeCode || '').toLowerCase();
            const desig = (emp.designationId?.title || '').toLowerCase();
            return name.includes(q) || code.includes(q) || desig.includes(q);
        });
    }, [employees, searchTerm, statusFilter]);

    useEffect(() => {
        const handleClickOutside = (e) => {
            if (containerRef.current && !containerRef.current.contains(e.target)) {
                setIsOpen(false);
                setSearchTerm(employeeFullName || '');
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [employeeFullName]);

    return (
        <div ref={containerRef} className="relative flex-1 min-h-[40px] flex items-center">
            {/* Screen Search Input */}
            <div className="flex items-center w-full print-hide-input px-1">
                <Search size={18} className="text-slate-700 mr-2 shrink-0" />
                <input
                    type="text"
                    value={searchTerm}
                    placeholder="Search employee by name or code..."
                    onChange={(e) => {
                        setSearchTerm(e.target.value);
                        setIsOpen(true);
                    }}
                    onFocus={() => setIsOpen(true)}
                    className="w-full bg-transparent font-bold text-black focus:outline-none focus:bg-white text-[16px] py-1.5"
                />
                {searchTerm && (
                    <button
                        type="button"
                        onClick={() => {
                            setSearchTerm('');
                            setIsOpen(true);
                        }}
                        className="text-gray-500 hover:text-black px-1 text-xs cursor-pointer"
                        title="Clear search"
                    >
                        ×
                    </button>
                )}
            </div>

            {/* Print Clean Typography */}
            <span className="hidden print:block font-bold text-black px-1 uppercase tracking-wide">
                {employeeFullName}
            </span>

            {/* Autocomplete Suggestions Popover */}
            {isOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-full min-w-[480px] max-w-[92vw] bg-white border border-slate-400 ring-4 ring-indigo-500/10 shadow-[0_18px_45px_-8px_rgba(15,23,42,0.45)] rounded-xl z-[60] overflow-hidden flex flex-col">
                    {/* Filter Tabs Header */}
                    <div className="p-2 bg-slate-50 border-b border-slate-200 shrink-0">
                        <div className="flex items-center justify-between gap-1 mb-1.5">
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                                Employees ({filteredEmployees.length})
                            </span>
                            <span className="text-[9px] text-slate-400">
                                Click tick to activate/deactivate
                            </span>
                        </div>
                        <div className="flex items-center gap-1 bg-slate-200/70 p-0.5 rounded-lg text-[10px] font-bold">
                            <button
                                type="button"
                                onClick={() => setStatusFilter('all')}
                                className={`flex-1 py-1 px-1.5 rounded-md transition cursor-pointer text-center ${
                                    statusFilter === 'all'
                                        ? 'bg-white text-slate-900 shadow-2xs font-extrabold'
                                        : 'text-slate-600 hover:text-slate-900'
                                }`}
                            >
                                All ({counts.all})
                            </button>
                            <button
                                type="button"
                                onClick={() => setStatusFilter('active')}
                                className={`flex-1 py-1 px-1.5 rounded-md transition cursor-pointer text-center ${
                                    statusFilter === 'active'
                                        ? 'bg-emerald-600 text-white shadow-2xs font-extrabold'
                                        : 'text-emerald-700 hover:text-emerald-900'
                                }`}
                            >
                                Active ({counts.active})
                            </button>
                            <button
                                type="button"
                                onClick={() => setStatusFilter('inactive')}
                                className={`flex-1 py-1 px-1.5 rounded-md transition cursor-pointer text-center ${
                                    statusFilter === 'inactive'
                                        ? 'bg-rose-600 text-white shadow-2xs font-extrabold'
                                        : 'text-rose-700 hover:text-rose-900'
                                }`}
                            >
                                Inactive ({counts.inactive})
                            </button>
                        </div>
                    </div>

                    {/* Scrollable list */}
                    {/* About 10 employees visible at once (each row ~50px), scroll for more */}
                    <div className="overflow-y-auto flex-1 divide-y divide-slate-200" style={{ maxHeight: 'min(500px, calc(100vh - 260px))' }}>
                        {filteredEmployees.length === 0 ? (
                            <div className="p-4 text-xs text-slate-500 text-center italic">
                                No employees matching "{searchTerm}" ({statusFilter})
                            </div>
                        ) : (
                            filteredEmployees.map(emp => {
                                const name = emp.fullName || `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.displayName;
                                const isSelected = emp._id === selectedEmployeeId;
                                const isActive = emp.status === 'active';

                                return (
                                    <div
                                        key={emp._id}
                                        onClick={() => {
                                            onSelectEmployee(emp._id);
                                            setSearchTerm(name);
                                            setIsOpen(false);
                                        }}
                                        className={`w-full min-h-[50px] px-3 py-1.5 text-xs flex items-center justify-between gap-2 hover:bg-indigo-50 transition cursor-pointer border-l-4 ${
                                            isSelected ? 'bg-indigo-100/80 border-l-indigo-600 font-bold' : 'border-l-transparent'
                                        }`}
                                    >
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-1.5">
                                                <span className="font-bold text-[13px] text-slate-900 truncate">{name}</span>
                                                <span className={`px-1.5 py-0.2 rounded text-[8.5px] font-bold ${
                                                    isActive 
                                                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' 
                                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                                }`}>
                                                    {isActive ? 'Active' : 'Inactive'}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2 text-[11px] text-slate-600 font-mono mt-0.5">
                                                <span>{emp.payrollNumber || emp.employeeCode || 'EMP'}</span>
                                                {emp.designationId?.title && <span>· {emp.designationId.title}</span>}
                                            </div>
                                        </div>

                                        {/* Quick Tick / Toggle Checkbox to Activate or Deactivate in 1-Click */}
                                        <div 
                                            onClick={(e) => e.stopPropagation()} 
                                            className="shrink-0 flex items-center pl-1"
                                        >
                                            <label 
                                                className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded border cursor-pointer select-none transition hover:bg-slate-100"
                                                title={isActive ? 'Active (Click tick to deactivate)' : 'Inactive (Click tick to ACTIVATE)'}
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={isActive}
                                                    onChange={(e) => onToggleStatus && onToggleStatus(emp._id, emp.status, e)}
                                                    className="w-3.5 h-3.5 text-emerald-600 accent-emerald-600 rounded cursor-pointer"
                                                />
                                                <span className={isActive ? 'text-emerald-700' : 'text-slate-500 font-normal'}>
                                                    {isActive ? 'Active' : 'Inactive'}
                                                </span>
                                            </label>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

export default function EmployeePaymentRecordSheetPage() {
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const [searchParams, setSearchParams] = useSearchParams();
    const { data: settingsData } = useSettings();
    const systemSettings = settingsData?.data || {};

    // Default Date Range: 1st of month to end of month (Sri Lanka calendar)
    const todayYmd = todayStr();
    const year = Number(todayYmd.slice(0, 4));
    const month = Number(todayYmd.slice(5, 7)); // 1-12
    const firstDayStr = monthStartStr(year, month);
    const lastDayStr = monthEndStr(year, month);

    // Opened without ?employeeId= (sidebar, tab, back from another page): reopen the last sheet (v77)
    const [restoredSheet] = useState(() => (searchParams.get('employeeId') ? null : readLastSheet()));
    const restoredDatesOk = Boolean(restoredSheet && isDateStr(restoredSheet.startDate) && isDateStr(restoredSheet.endDate) && restoredSheet.startDate <= restoredSheet.endDate);
    const [selectedEmployeeId, setSelectedEmployeeId] = useState(() => searchParams.get('employeeId') || restoredSheet?.employeeId || '');
    const [startDate, setStartDate] = useState(() => {
        const fromUrl = searchParams.get('startDate');
        if (isDateStr(fromUrl)) return fromUrl;
        return restoredDatesOk ? restoredSheet.startDate : firstDayStr;
    });
    const [endDate, setEndDate] = useState(() => {
        const fromUrl = searchParams.get('endDate');
        if (isDateStr(fromUrl)) return fromUrl;
        return restoredDatesOk ? restoredSheet.endDate : lastDayStr;
    });
    // true while FROM / TO are the employee's saved salary range (not picked by hand),
    // so coming back after that range was paid opens the next range instead of the old one.
    const autoRangeRef = useRef(Boolean(restoredSheet?.autoRange));
    // --- Saved salary date range per employee ---
    // An employee can have a saved salary range (e.g. 6th - 5th of next month). Selecting that employee
    // sets DATE FROM / TO to the range that is still unpaid; once it is paid, the next month's range opens.
    const [isCycleModalOpen, setIsCycleModalOpen] = useState(false);
    const [cycleFrom, setCycleFrom] = useState(''); // Salary Date Range window: FROM date
    const [cycleTo, setCycleTo] = useState('');     // Salary Date Range window: TO date
    const [isSavingCycle, setIsSavingCycle] = useState(false);
    const [onTime, setOnTime] = useState('08:00');
    const [offTime, setOffTime] = useState('18:00');
    // --- Each employee's own shift working time (v87) ---
    // Default for everyone is 08:00 - 18:00. Changing Shift Working Hours saves that time for the
    // selected employee in the database, and it is used every time their sheet opens.
    const [workingTimeCustom, setWorkingTimeCustom] = useState(false);
    const [isSavingWorkTime, setIsSavingWorkTime] = useState(false);
    const savedWorkTimeRef = useRef({ employeeId: '', onTime: '', offTime: '' }); // what the server has
    const workTimeSaveTimerRef = useRef(null);
    const [customHourlyRate, setCustomHourlyRate] = useState(null);
    const [customTotalAdvance, setCustomTotalAdvance] = useState(null);
    const [rows, setRows] = useState([]);
    // --- Save Sheet safety (v62) ---
    // Which employee + date range the rows on screen were loaded from the server for.
    // '' while the sheet is still loading: saving then would write blank/old rows over the saved days.
    const sheetKey = `${selectedEmployeeId}|${startDate}|${endDate}`;
    const loadedSheetKeyRef = useRef('');
    // The rows exactly as the server last gave them (by date), to tell which days were changed on screen.
    const serverRowsRef = useRef({});
    // After a save the next server load replaces the rows completely.
    const forceFreshLoadRef = useRef(false);
    const [sheetReloadTick, setSheetReloadTick] = useState(0);
    const savingRef = useRef(false);
    const [saveConfirm, setSaveConfirm] = useState(null); // { worked, changed } while the confirm box is open
    // Days that are SAVED open fully locked (tick, IN/OUT, advance, deduction); unsaved days stay editable.
    // v109 (Dilum): the "Edit Sheet" button unlocks them; saving locks them again. The server only changes
    // saved days when the save says the sheet was unlocked with Edit Sheet. Paid days always stay locked.
    const [isSheetLocked, setIsSheetLocked] = useState(true);
    const isSheetLockedRef = useRef(true);
    useEffect(() => { isSheetLockedRef.current = isSheetLocked; }, [isSheetLocked]);
    const lockLoadKeyRef = useRef('');
    // Paid (settled) days are always locked; other saved days are locked until "Edit Saved Days"
    // v110 (Dilum: "edit sheet dunnoth witarai edit karanna puluwan"): once a sheet has been SAVED, every day
    // on it is locked, unticked days included, in every month. Only "Edit Sheet" opens it. A sheet never
    // saved stays editable. Paid days, and every day up to the last paid date on a paid sheet, stay locked
    // even after Edit Sheet (the server refuses them too).
    const closedSheetRef = useRef({ closed: false, paidUpTo: null }); // filled in after the sheet query below
    const isPaidLocked = (row, cs = closedSheetRef.current) => Boolean(row && (row.isSettled || (cs.paidUpTo && row.date <= cs.paidUpTo)));
    const lockedFor = (row, sheetLocked, cs = closedSheetRef.current) => Boolean(row && (
        isPaidLocked(row, cs) || (sheetLocked && cs.closed)
    ));
    const isRowLocked = (row) => lockedFor(row, isSheetLockedRef.current);
    const blockIfRowLocked = (row) => {
        if (isRowLocked(row)) {
            toast.error(isPaidLocked(row)
                ? 'This day is already paid and cannot be changed.'
                : 'This sheet is saved and locked. Click "Edit Sheet" to change it.');
            return true;
        }
        return false;
    };
    const [isPayslipModalOpen, setIsPayslipModalOpen] = useState(false);
    const [isPoliciesModalOpen, setIsPoliciesModalOpen] = useState(false);
    const [isAdvanceModalOpen, setIsAdvanceModalOpen] = useState(false);
    const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState(false);
    const [isPaySalaryModalOpen, setIsPaySalaryModalOpen] = useState(false);
    const [paidPaymentIdForPayslip, setPaidPaymentIdForPayslip] = useState(null);
    const [hideHeaderForLetterhead, setHideHeaderForLetterhead] = useState(false);
    // IN / OUT time format for the PDF and Print view only: '12h' (AM/PM, default) or '24h'. Remembered in this browser.
    const [printTimeFormat, setPrintTimeFormat] = useState(() => {
        try {
            const saved = localStorage.getItem(PAYSHEET_TIME_FORMAT_STORAGE_KEY);
            return PAYSHEET_TIME_FORMATS.includes(saved) ? saved : PAYSHEET_TIME_FORMAT_DEFAULT;
        } catch { return PAYSHEET_TIME_FORMAT_DEFAULT; }
    });
    const changePrintTimeFormat = (fmt) => {
        setPrintTimeFormat(fmt);
        try { localStorage.setItem(PAYSHEET_TIME_FORMAT_STORAGE_KEY, fmt); } catch { /* private mode: just don't remember */ }
    };
    const renderTimeFormatToggle = () => (
        <div className="flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden text-xs font-semibold" title="IN / OUT time format on the PDF and Print view">
            {PAYSHEET_TIME_FORMATS.map(fmt => (
                <button
                    key={fmt}
                    type="button"
                    onClick={() => changePrintTimeFormat(fmt)}
                    className={`px-2 py-[3px] transition cursor-pointer ${printTimeFormat === fmt ? 'bg-indigo-600 text-white font-bold' : 'text-slate-700 hover:bg-slate-50'}`}
                >
                    {fmt === '12h' ? '12h AM/PM' : '24h'}
                </button>
            ))}
        </div>
    );
    const sheetPrintRef = useRef(null);
    const officialPrintRef = useRef(null);
    const onTimeInputRef = useRef(null);
    const offTimeInputRef = useRef(null);
    const [logoBase64, setLogoBase64] = useState(null);

    // Preload GLX Monochrome Logo for high-resolution instant PDF rendering
    useEffect(() => {
        const img = new Image();
        img.crossOrigin = 'Anonymous';
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = img.naturalWidth || img.width;
                canvas.height = img.naturalHeight || img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                setLogoBase64(canvas.toDataURL('image/png'));
            } catch (e) {
                console.warn('Could not encode logo to base64', e);
            }
        };
        img.src = '/logo-mono-white.png';
    }, []);

    const getLogoDataUrl = async () => {
        if (logoBase64) return logoBase64;
        return new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = 'Anonymous';
            img.onload = () => {
                try {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.naturalWidth || img.width;
                    canvas.height = img.naturalHeight || img.height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    const dataUrl = canvas.toDataURL('image/png');
                    setLogoBase64(dataUrl);
                    resolve(dataUrl);
                } catch (e) {
                    resolve(null);
                }
            };
            img.onerror = () => resolve(null);
            img.src = '/logo-mono-white.png';
        });
    };

    // EPF / ETF Toggle & Rates (Global for all employees)
    const [includeEpfEtf, setIncludeEpfEtf] = useState(false);
    const [epfEmployeeRate, setEpfEmployeeRate] = useState(8);
    const [epfEmployerRate, setEpfEmployerRate] = useState(12);
    const [etfEmployerRate, setEtfEmployerRate] = useState(3);
    const [salaryPolicies, setSalaryPolicies] = useState(defaultPoliciesFallback);

    // Rows for the official print/PDF matching GLX physical paysheet.
    // The list always starts on the "Date From" day (so it matches the period on the sheet), and runs
    // up to the last day that has something filled in. Days not worked show "-" for IN/OUT/HOURS.
    const printableRows = useMemo(() => {
        const isActive = (r) => r.isTicked || (Number(r.hours) > 0) || (Number(r.advance) > 0) || (Number(r.daySalary) > 0) || (Number(r.deduction) || 0) !== 0;
        let lastActive = -1;
        rows.forEach((r, i) => { if (isActive(r)) lastActive = i; });
        if (lastActive < 0) return rows;
        return rows.slice(0, lastActive + 1).map(r => (isActive(r) ? r : { ...r, __off: true }));
    }, [rows]);

    // Per-day deduction for the printed / downloaded paysheet (negative = cut, 0.00 when none).
    // Monthly staff get no policy deductions (same as the Deductions total), so they print 0.00.
    const printRowDeduction = (r) => (isMonthlyEmployee || r.__off ? 0 : (Number(r.deduction) || 0));

    // Values of one printed paysheet row, by column key. Column order, labels and alignment come from
    // utils/paysheetColumns.js (PAYSHEET_COLUMNS) so PDF, Print and Print Preview always match.
    const paysheetRowCells = (r) => paysheetCellsInOrder({
        date: formatPrintDate(r.date),
        // Absent days (not ticked) print "-" for IN/OUT/HOURS but still show their deduction
        in: (r.__off || !r.isTicked) ? '-' : formatPaysheetTime(r.inTime || r.in, printTimeFormat),
        out: (r.__off || !r.isTicked) ? '-' : formatPaysheetTime(r.outTime || r.out, printTimeFormat),
        hours: (r.__off || !r.isTicked) ? '-' : formatPrintDuration(r),
        daySalary: formatPrintCurrency(r.daySalary),
        advance: formatPrintCurrency(r.advance),
        deduction: formatPrintCurrency(printRowDeduction(r))
    });

    // Days Worked / Leaves / Total Hours, shown as plain text next to Name / Dates on the printed paysheet
    const getPrintStatCards = () => [
        { label: 'Days Worked', value: String(dynamicTotals?.totalDays ?? 0) },
        { label: 'Leaves', value: String(dynamicTotals?.totalLeave ?? 0) },
        { label: 'Total Hours', value: dynamicTotals?.totalHoursText || '0h' }
    ];
    // Compact top part (logo, title, Name / Salary Per Hour / Dates + Days Worked / Leaves / Total Hours) for Print Preview and the
    // print layout. Sizes come from PAYSHEET_HEADER / paysheetHeaderCss() (utils/paysheetColumns.js),
    // the same ones the Print iframe and the PDF use.
    const renderPrintHeader = () => (
        <>
            <style>{paysheetHeaderCss() + paysheetBodyCss()}</style>
            <div className="psh-head" style={hideHeaderForLetterhead ? { paddingTop: `${PAYSHEET_HEADER.pdf.letterheadTop}mm` } : undefined}>
                {/* No logo on the paysheet (Dilum 2026-12-19); the title is always shown */}
                <div className="psh-title">EMPLOYEE PAYMENT SHEET</div>
                <hr className="psh-rule" />
            </div>
            <table className="psh-meta">
                <tbody>
                    {[
                        ['Name', <span className="psh-bold">{employeeFullName}</span>],
                        ['Salary Per Hour', formatPrintCurrency(effectiveHourlyRate)],
                        ['Date From', formatPrintDate(startDate)],
                        ['Date To', formatPrintDate(endDate)]
                    ].map(([label, value], ri) => {
                        const st = getPrintStatCards()[ri];
                        return (
                            <tr key={label}>
                                <td className="psh-meta-label">{label}</td>
                                <td className="psh-meta-sep">:</td>
                                <td style={{ width: '44%' }}>{value}</td>
                                <td className="psh-meta-label">{st ? st.label : ''}</td>
                                <td className="psh-meta-sep">{st ? ':' : ''}</td>
                                <td>{st ? st.value : ''}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </>
    );

    // Fetch active employees
    const { data: employeesData } = useQuery({
        queryKey: ['all-employees-list'],
        queryFn: () => employeesApi.list({ limit: 500 }),
    });

    const employees = useMemo(() => employeesData?.data || [], [employeesData]);

    // Saved salary date range of the selected employee
    const { data: salaryCycleRes } = useQuery({
        queryKey: ['employee-salary-cycle', selectedEmployeeId],
        queryFn: () => manualAttendanceApi.getSalaryCycle(selectedEmployeeId),
        enabled: Boolean(selectedEmployeeId),
    });
    const salaryCycle = salaryCycleRes?.data || null;
    const savedCycleDay = normalizeCycleStartDay(salaryCycle?.startDay);

    /** Ask the server which saved range to open for an employee (null when none is saved). */
    const fetchOpenCycle = async (empId) => {
        if (!empId) return null;
        try {
            const res = await queryClient.fetchQuery({
                queryKey: ['employee-salary-cycle', empId],
                queryFn: () => manualAttendanceApi.getSalaryCycle(empId),
                staleTime: 0,
            });
            return res?.data?.startDay ? res.data : null;
        } catch {
            return null; // range lookup failing must never stop the paysheet from opening
        }
    };

    /** Show a toast for the range that was put into DATE FROM / TO. */
    const announceCycle = (info) => {
        if (!info?.openCycle) return;
        const { start, end } = info.openCycle;
        toast.success(info.openedNextAfterPaid
            ? `Previous salary range is paid. Opened the next range: ${start} to ${end}`
            : `Salary date range applied: ${start} to ${end}`, { id: 'salary-cycle-applied' });
    };

    /** Select an employee and, when they have a saved range, open the range that is still unpaid. */
    const openEmployeeSheet = async (empId, { quiet = false } = {}) => {
        const info = await fetchOpenCycle(empId);
        const nextStart = info?.openCycle?.start || startDate;
        const nextEnd = info?.openCycle?.end || endDate;
        autoRangeRef.current = Boolean(info?.openCycle);
        if (empId !== selectedEmployeeId) {
            setSelectedEmployeeId(empId);
            setCustomHourlyRate(null);
        }
        if (nextStart !== startDate) setStartDate(nextStart);
        if (nextEnd !== endDate) setEndDate(nextEnd);
        setSearchParams({ employeeId: empId, startDate: nextStart, endDate: nextEnd }, { replace: quiet });
        // Coming back to the same range needs no message; a range that moved on (paid) still says so
        if (!quiet || nextStart !== startDate || nextEnd !== endDate) announceCycle(info);
    };

    // Opened with ?employeeId= but no dates (e.g. from Advance Payment): use the saved range
    const urlCycleCheckedRef = useRef(false);
    useEffect(() => {
        if (urlCycleCheckedRef.current) return;
        urlCycleCheckedRef.current = true;
        const empId = searchParams.get('employeeId');
        if (empId && !searchParams.get('startDate') && !searchParams.get('endDate')) {
            openEmployeeSheet(empId);
        } else if (restoredSheet) {
            if (restoredSheet.autoRange || !restoredDatesOk) {
                // Saved salary range: open the range that is unpaid now (the next one if the old one got paid)
                openEmployeeSheet(restoredSheet.employeeId, { quiet: true });
            } else {
                // Dates picked by hand before leaving: keep them
                setSearchParams({ employeeId: restoredSheet.employeeId, startDate, endDate }, { replace: true });
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const defaultCycleTo = (fromStr) => {
        if (!isDateStr(fromStr)) return '';
        const c = cycleStartingInMonth(Number(fromStr.slice(8, 10)), Number(fromStr.slice(0, 4)), Number(fromStr.slice(5, 7)));
        return c ? c.end : '';
    };

    // --- Month picker for employees with a saved salary range (v89, Dilum) ---
    // Picking a month opens THAT month's saved range (e.g. 6th - 5th of next month) in DATE FROM / TO.
    // Like the Pay Period FROM / TO, this is only a view filter: it never changes the saved range.
    const savedCycleEndDay = salaryCycle?.endDay ?? null;
    const rangeMonthValue = useMemo(() => {
        if (!savedCycleDay || !isDateStr(startDate)) return '';
        const c = cycleStartingInMonth(savedCycleDay, Number(startDate.slice(0, 4)), Number(startDate.slice(5, 7)), savedCycleEndDay);
        return c && c.start === startDate && c.end === endDate ? startDate.slice(0, 7) : '';
    }, [savedCycleDay, savedCycleEndDay, startDate, endDate]);
    const openRangeMonth = (ym) => {
        if (!savedCycleDay || !/^\d{4}-\d{2}$/.test(ym || '')) return;
        const c = cycleStartingInMonth(savedCycleDay, Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), savedCycleEndDay);
        if (!c) return;
        autoRangeRef.current = false; // picked by hand: kept when coming back
        setStartDate(c.start);
        setEndDate(c.end);
        setSearchParams({ employeeId: selectedEmployeeId, startDate: c.start, endDate: c.end });
        toast.success(`Showing ${c.start} to ${c.end}`, { id: 'salary-range-month' });
    };
    const shiftRangeMonth = (delta) => {
        const base = rangeMonthValue || (isDateStr(startDate) ? startDate.slice(0, 7) : todayStr().slice(0, 7));
        let y = Number(base.slice(0, 4));
        let m = Number(base.slice(5, 7)) + delta;
        if (m < 1) { m = 12; y -= 1; }
        if (m > 12) { m = 1; y += 1; }
        openRangeMonth(`${y}-${String(m).padStart(2, '0')}`);
    };

    // Salary Advance window (v91)
    const [isSalaryAdvanceModalOpen, setIsSalaryAdvanceModalOpen] = useState(false);
    const openSalaryAdvanceModal = () => {
        if (!selectedEmployeeId) {
            toast.error('Select an employee first');
            return;
        }
        setIsSalaryAdvanceModalOpen(true);
    };

    const openCycleModal = () => {
        if (!selectedEmployeeId) {
            toast.error('Select an employee first');
            return;
        }
        // Shows the employee's SAVED range only. The Pay Period Range (DATE FROM / TO) is just a filter
        // for viewing the sheet and is never copied into the saved salary range (Dilum, v78).
        if (salaryCycle?.openCycle) {
            setCycleFrom(salaryCycle.openCycle.start);
            setCycleTo(salaryCycle.openCycle.end);
        } else {
            setCycleFrom('');
            setCycleTo('');
        }
        setIsCycleModalOpen(true);
    };

    // remove = true clears the saved range; otherwise the FROM / TO dates of the window are saved
    const saveCycle = async (remove = false) => {
        if (!selectedEmployeeId || isSavingCycle) return;
        let days = { startDay: null, endDay: null };
        if (!remove) {
            days = daysFromDateRange(cycleFrom, cycleTo);
            if (days.error) {
                toast.error(days.error);
                return;
            }
        }
        setIsSavingCycle(true);
        try {
            const res = await manualAttendanceApi.saveSalaryCycle(selectedEmployeeId, days.startDay, days.endDay);
            queryClient.setQueryData(['employee-salary-cycle', selectedEmployeeId], res);
            queryClient.invalidateQueries({ queryKey: ['advance-management-overview'] });
            setIsCycleModalOpen(false);
            const info = res?.data;
            if (info?.openCycle && !remove && isDateStr(cycleFrom) && isDateStr(cycleTo) && cycleFrom < info.openCycle.start) {
                // An older month was picked in the window (e.g. a new employee's past months, v87):
                // show exactly those dates so that month can be filled and paid. Kept as picked by hand.
                autoRangeRef.current = false;
                setStartDate(cycleFrom);
                setEndDate(cycleTo);
                setSearchParams({ employeeId: selectedEmployeeId, startDate: cycleFrom, endDate: cycleTo });
                toast.success(`Salary date range saved (${info.description}). Showing ${cycleFrom} to ${cycleTo}`);
            } else if (info?.openCycle) {
                const { start, end } = info.openCycle;
                autoRangeRef.current = true;
                setStartDate(start);
                setEndDate(end);
                setSearchParams({ employeeId: selectedEmployeeId, startDate: start, endDate: end });
                toast.success(`Salary date range saved (${info.description}). Showing ${start} to ${end}`);
            } else {
                toast.success('Salary date range removed. This employee uses the normal month again.');
            }
        } catch (err) {
            toast.error(err.response?.data?.message || err.message || 'Could not save the salary date range');
        } finally {
            setIsSavingCycle(false);
        }
    };

    // By user requirement: Default NO employee selected on page load (manual paysheet form ekata yaddi default kisima employee kenek select wela inna ba)
    // Only select an employee if provided via URL searchParams or chosen by the user in the combobox

    // Generate initial blank calendar rows (always unticked by default)
    useEffect(() => {
        // Days are walked as 'YYYY-MM-DD' strings, so the first row is always exactly the "Date From" day
        const days = dateRange(startDate, endDate);
        if (days.length > 0) {
            const daysList = [];
            for (const dateStr of days) {
                const dayName = dayNameOf(dateStr);
                daysList.push({
                    date: dateStr,
                    day: dayName,
                    isTicked: false,
                    inTime: onTime || '08:00',
                    outTime: offTime || '18:00',
                    in: onTime || '08:00',
                    out: offTime || '18:00',
                    hours: 0,
                    daySalary: 0,
                    advance: 0,
                    deduction: 0,
                    reason: ''
                });
            }
            setRows(daysList);
        }
        // These blank rows are only a placeholder until the server sheet arrives: they must never be saved.
        loadedSheetKeyRef.current = '';
        serverRowsRef.current = {};
    }, [selectedEmployeeId, startDate, endDate]);

    // Remember this sheet so leaving the page and coming back opens it again (v77)
    useEffect(() => {
        if (!selectedEmployeeId || !isDateStr(startDate) || !isDateStr(endDate)) return;
        try {
            localStorage.setItem(LAST_SHEET_KEY, JSON.stringify({
                employeeId: selectedEmployeeId, startDate, endDate, autoRange: autoRangeRef.current
            }));
        } catch { /* storage blocked: the page still works, it just won't remember */ }
    }, [selectedEmployeeId, startDate, endDate]);

    // Reset custom rates and advances when employee changes so their own rate is loaded
    useEffect(() => {
        setCustomHourlyRate(null);
        setCustomTotalAdvance(null);
    }, [selectedEmployeeId]);

    // Fetch Policies from Backend
    const { data: policiesData } = useQuery({
        queryKey: ['manual-attendance-policies'],
        queryFn: () => manualAttendanceApi.getPolicies(),
    });

    useEffect(() => {
        if (policiesData) {
            if (policiesData.salaryPolicies && policiesData.salaryPolicies.length > 0) {
                setSalaryPolicies(policiesData.salaryPolicies);
            }
            if (policiesData.epfEmployeeRate !== undefined) setEpfEmployeeRate(policiesData.epfEmployeeRate);
            if (policiesData.epfEmployerRate !== undefined) setEpfEmployerRate(policiesData.epfEmployerRate);
            if (policiesData.etfEmployerRate !== undefined) setEtfEmployerRate(policiesData.etfEmployerRate);
        }
    }, [policiesData]);

    // Fetch Payment Sheet Data
    const { data: sheetData, isLoading, isFetching, refetch } = useQuery({
        queryKey: ['employee-payment-sheet', selectedEmployeeId, startDate, endDate],
        queryFn: () => manualAttendanceApi.getEmployeeSheet({
            employeeId: selectedEmployeeId,
            startDate,
            endDate
        }),
        enabled: Boolean(selectedEmployeeId),
    });
    // v110: is this sheet saved (whole sheet locked until Edit Sheet) and up to which day is it paid
    const closedSheet = useMemo(() => ({
        closed: rows.some(r => r.isSaved || r.sheetSaved || r.isSettled), // sheetSaved: saved days left unticked (v112)
        paidUpTo: rows.some(r => r.isSettled) ? (sheetData?.lastSalarySettlementDateString || null) : null
    }), [rows, sheetData]);
    closedSheetRef.current = closedSheet;
    // Salary Advances (v91) saved for the salary range shown (from the sheet response)
    const rangeSalaryAdvances = useMemo(() => (Array.isArray(sheetData?.salaryAdvances) ? sheetData.salaryAdvances : []), [sheetData]);

    // Populate rows and defaults from backend
    useEffect(() => {
        if (sheetData?.rows) {
            const defaultOn = sheetData.defaultOnTime || onTime || '08:00';
            const defaultOff = sheetData.defaultOffTime || offTime || '18:00';
            const pols = (sheetData.salaryPolicies && sheetData.salaryPolicies.length > 0)
                ? sheetData.salaryPolicies
                : salaryPolicies;
            const rate = (sheetData.employee?.hourlyRate !== undefined && customHourlyRate === null)
                ? sheetData.employee.hourlyRate
                : (customHourlyRate !== null ? customHourlyRate : effectiveHourlyRate);

            // v106 (Dilum): the v102 default tick was removed again; unsaved days open unticked.
            const tickByDefault = false;
            const freshRows = sheetData.rows.map(r => {
                // Saved days open showing exactly the deduction & reason that were saved...
                const row = r.isSaved
                    ? { ...r, deductionEdited: true }
                    : (tickByDefault && !r.isSettled && !r.isTicked
                        ? { ...r, isTicked: true, inTime: r.inTime || defaultOn, outTime: r.outTime || defaultOff, deductionEdited: false }
                        : r);
                const shown = row.isTicked
                    ? evaluateRowPolicy(row, defaultOn, defaultOff, rate, pols, selectedEmployeeId, sheetData.employee?.paymentType === 'monthly')
                    : row;
                if (!r.isSaved) return shown;
                // ...but once "Edit Saved Days" is used, changing IN/OUT re-applies the policies,
                // unless that day's deduction was typed by hand.
                return { ...shown, deductionEdited: isSavedDeductionManual(r, pols) };
            });
            // A reload of the SAME sheet (after recording an advance, saving policies...) must not wipe
            // days typed on screen that are not saved yet. Those days keep what was typed.
            const prevServer = serverRowsRef.current;
            const keepTyped = loadedSheetKeyRef.current === sheetKey && !forceFreshLoadRef.current;
            forceFreshLoadRef.current = false;
            serverRowsRef.current = Object.fromEntries(freshRows.map(r => [r.date, r]));
            loadedSheetKeyRef.current = sheetKey;
            if (keepTyped) {
                setRows(prev => {
                    const prevByDate = new Map(prev.map(r => [r.date, r]));
                    return freshRows.map(r => {
                        const local = prevByDate.get(r.date);
                        const old = prevServer[r.date];
                        if (!local || !old || r.isSettled || !isRowChangedOnScreen(local, old)) return r;
                        const merged = { ...local, isSaved: r.isSaved, sheetSaved: r.sheetSaved, isSettled: r.isSettled, settledPaymentId: r.settledPaymentId };
                        // An advance recorded elsewhere still shows, unless the advance box itself was typed in
                        if (String(local.advance ?? '') === String(old.advance ?? '')) merged.advance = r.advance;
                        return merged;
                    });
                });
            } else {
                setRows(freshRows);
            }
            // Lock the sheet when it is opened (new employee / new date range) and it already has saved days
            const loadKey = `${selectedEmployeeId}|${sheetData.startDate || ''}|${sheetData.endDate || ''}`;
            if (lockLoadKeyRef.current !== loadKey) {
                lockLoadKeyRef.current = loadKey;
                setIsSheetLocked(true); // only matters on a saved sheet (closedSheet); a new sheet stays editable
            }
            if (sheetData.defaultOnTime) setOnTime(sheetData.defaultOnTime);
            if (sheetData.defaultOffTime) setOffTime(sheetData.defaultOffTime);
            savedWorkTimeRef.current = {
                employeeId: String(selectedEmployeeId || ''),
                onTime: sheetData.defaultOnTime || '08:00',
                offTime: sheetData.defaultOffTime || '18:00'
            };
            setWorkingTimeCustom(Boolean(sheetData.workingTimeCustom));
            if (sheetData.employee?.hourlyRate !== undefined && customHourlyRate === null) {
                setCustomHourlyRate(sheetData.employee.hourlyRate);
            }
            if (sheetData.salaryPolicies && sheetData.salaryPolicies.length > 0) {
                setSalaryPolicies(sheetData.salaryPolicies);
            }
            if (sheetData.epfEmployeeRate !== undefined) setEpfEmployeeRate(sheetData.epfEmployeeRate);
            if (sheetData.epfEmployerRate !== undefined) setEpfEmployerRate(sheetData.epfEmployerRate);
            if (sheetData.etfEmployerRate !== undefined) setEtfEmployerRate(sheetData.etfEmployerRate);
        }
    }, [sheetData, sheetReloadTick]);

    // --- Unsaved typed days kept in the DATABASE (v79) ---
    // Days typed on screen but not saved with "Save Sheet" yet are sent to the server (a draft), so
    // leaving the page, closing the browser or opening the sheet on another computer does not lose them.
    // Saving the sheet makes the rows equal to the saved days again, which clears the draft.
    const [draftResult, setDraftResult] = useState(null); // { key, days } as the server gave it for sheetKey
    const draftReadyKeyRef = useRef('');   // sheetKey whose draft was loaded + applied (writing is off until then)
    const draftSentRef = useRef('');       // JSON of the days the server holds now for draftReadyKeyRef
    const draftTimerRef = useRef(null);
    const draftPendingRef = useRef(null);  // payload waiting for the timer

    const sendDraftNow = () => {
        if (draftTimerRef.current) { clearTimeout(draftTimerRef.current); draftTimerRef.current = null; }
        const payload = draftPendingRef.current;
        draftPendingRef.current = null;
        if (!payload) return;
        manualAttendanceApi.saveSheetDraft(payload).catch(() => {
            // Not stored: try again with the next change
            if (draftSentRef.current === payload.json) draftSentRef.current = '';
        });
    };

    // Load this sheet's draft from the server whenever the employee / date range changes
    useEffect(() => {
        sendDraftNow(); // the previous sheet's last change goes first
        draftReadyKeyRef.current = '';
        draftSentRef.current = '';
        setDraftResult(null);
        if (!selectedEmployeeId || !isDateStr(startDate) || !isDateStr(endDate)) return;
        let cancelled = false;
        const key = sheetKey;
        manualAttendanceApi.getSheetDraft({ employeeId: selectedEmployeeId, startDate, endDate })
            .then(res => { if (!cancelled) setDraftResult({ key, days: Array.isArray(res?.data?.days) ? res.data.days : [] }); })
            .catch(() => { /* draft could not be read: writing stays off so the server draft is never overwritten */ });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sheetKey]);

    // Put the draft days back once both the sheet and its draft have arrived (once per sheet)
    useEffect(() => {
        if (!draftResult || draftResult.key !== sheetKey) return;
        if (loadedSheetKeyRef.current !== sheetKey || draftReadyKeyRef.current === sheetKey) return;
        draftReadyKeyRef.current = sheetKey;
        const byDate = new Map(draftResult.days.map(d => [d.date, d]));
        draftSentRef.current = JSON.stringify(draftResult.days.map(d => ({ date: d.date, local: d.local, base: d.base })));
        if (!byDate.size) return;
        const server = serverRowsRef.current;
        // v107 fix: this runs in the same render as the sheet load, when `rows` here can still be the blank
        // placeholder rows. Building from those wiped the saved days on screen after a page refresh (and then
        // wrote them into the draft). So decide from the server rows, and update with the latest rows.
        const usable = (date) => {
            const d = byDate.get(date);
            const base = server[date];
            // Only if nobody changed / paid / saved that day since it was typed
            if (!d || !d.local || !base || base.isSettled || isRowChangedOnScreen(base, d.base || {})) return null;
            // A saved sheet only takes back what was typed after "Edit Sheet" (v112)
            if ((base.isSaved || base.sheetSaved) && !d.local.typedInEditSheet) return null;
            return isRowChangedOnScreen(base, d.local) ? d : null;
        };
        const restored = Object.keys(server).filter(date => usable(date)).length;
        if (!restored) return;
        setRows(prev => prev.map(r => {
            const d = usable(r.date);
            if (!d || r.isSettled) return r;
            const { typedInEditSheet: _flag, ...typed } = d.local;
            return { ...typed, isSaved: r.isSaved, sheetSaved: r.sheetSaved, isSettled: r.isSettled, settledPaymentId: r.settledPaymentId };
        }));
        // v112: they were typed after "Edit Sheet", so the sheet is still being edited: keep it unlocked to save them
        if (Object.keys(server).some(date => usable(date)?.local.typedInEditSheet)) setIsSheetLocked(false);
        toast(`${restored} unsaved day(s) typed earlier were put back. Click Save Sheet to keep them.`, { id: 'sheet-draft-restored', icon: '📝', duration: 6000 });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [draftResult, sheetData, sheetReloadTick, sheetKey]);

    // Send the typed-but-unsaved days to the server (1 second after the last change)
    useEffect(() => {
        if (!selectedEmployeeId || loadedSheetKeyRef.current !== sheetKey || draftReadyKeyRef.current !== sheetKey) return;
        const server = serverRowsRef.current;
        const editingSaved = closedSheetRef.current.closed && !isSheetLockedRef.current; // "Edit Sheet" is on
        const days = [];
        for (const r of rows) {
            const base = server[r.date];
            if (!base || r.isSettled || !isRowChangedOnScreen(r, base)) continue;
            days.push({ date: r.date, local: editingSaved ? { ...r, typedInEditSheet: true } : r, base });
        }
        const json = JSON.stringify(days);
        if (json === draftSentRef.current) return; // the server already has exactly this
        draftSentRef.current = json;
        draftPendingRef.current = { employeeId: selectedEmployeeId, startDate, endDate, days, json };
        if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
        draftTimerRef.current = setTimeout(sendDraftNow, 1000);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows]);

    // Leaving the page: send a waiting change straight away
    useEffect(() => () => sendDraftNow(), []); // eslint-disable-line react-hooks/exhaustive-deps
    // Refreshing / closing the browser within that second: the waiting change still reaches the server (v112)
    useEffect(() => {
        const flush = () => {
            const payload = draftPendingRef.current;
            if (!payload) return;
            if (draftTimerRef.current) { clearTimeout(draftTimerRef.current); draftTimerRef.current = null; }
            draftPendingRef.current = null;
            manualAttendanceApi.saveSheetDraftOnLeave(payload).catch(() => { /* page is closing */ });
        };
        window.addEventListener('pagehide', flush);
        return () => window.removeEventListener('pagehide', flush);
    }, []);

    // Current employee
    const currentEmployee = useMemo(() => {
        if (!selectedEmployeeId) return {};
        if (sheetData?.employee) return sheetData.employee;
        return employees.find(e => e._id === selectedEmployeeId) || {};
    }, [sheetData, employees, selectedEmployeeId]);

    // EPF % for this employee: the employee's own rate (Employee.epfRate), else the company rate.
    // Same rule as the payslip and Pay Salary on the server, so all of them give the same EPF.
    const epfRateForEmployee = Number(currentEmployee?.epfRate) > 0 ? Number(currentEmployee.epfRate) : Number(epfEmployeeRate || 8);

    const isMonthlyEmployee = useMemo(() => {
        return currentEmployee?.paymentType === 'monthly';
    }, [currentEmployee]);

    // Inactive Employee Check: Inactive employees are fully locked and forced to 0
    const isEmployeeActive = useMemo(() => {
        if (!selectedEmployeeId) return true;
        const status = currentEmployee?.status || currentEmployee?.employeeStatus;
        return (status === 'active' || !status) && currentEmployee?.isActive !== false && !currentEmployee?.isInactive && !currentEmployee?.isLocked;
    }, [currentEmployee, selectedEmployeeId]);

    const employeeFullName = useMemo(() => {
        if (!selectedEmployeeId) return '';
        return currentEmployee.name || currentEmployee.fullName || `${currentEmployee.firstName || ''} ${currentEmployee.lastName || ''}`.trim() || currentEmployee.displayName || '';
    }, [currentEmployee, selectedEmployeeId]);

    // Effective hourly rate (uses employee profile rate by default)
    const effectiveHourlyRate = useMemo(() => {
        if (customHourlyRate !== null && !isNaN(customHourlyRate) && Number(customHourlyRate) > 0) {
            return Number(customHourlyRate);
        }
        const regRate = currentEmployee.labourRate || currentEmployee.hourlyRate || currentEmployee.basicWageRate;
        if (regRate && Number(regRate) > 0) {
            return Number(regRate);
        }
        if (currentEmployee.basicSalary && Number(currentEmployee.basicSalary) > 0) {
            return Number((Number(currentEmployee.basicSalary) / 200).toFixed(2));
        }
        return 260;
    }, [customHourlyRate, currentEmployee]);

    // Save Sheet Mutation
    // Quick activate / deactivate employee status
    const toggleStatusMutation = useMutation({
        mutationFn: async ({ id, newStatus }) => {
            return employeesApi.update(id, { status: newStatus });
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: ['all-employees-list'] });
            toast.success(`Employee marked as ${variables.newStatus}!`);
        },
        onError: (err) => {
            toast.error(err.response?.data?.message || err.message || 'Failed to update employee status');
        }
    });

    const handleToggleEmployeeStatus = (empId, currentStatus, e) => {
        if (e) e.stopPropagation();
        const newStatus = currentStatus === 'active' ? 'inactive' : 'active';
        toggleStatusMutation.mutate({ id: empId, newStatus });
    };

    const saveMutation = useMutation({
        mutationFn: (payload) => manualAttendanceApi.saveEmployeeSheet(payload),
        onSuccess: async (res, vars) => {
            const saved = Number(res?.savedCount ?? res?.saved ?? NaN);
            if (res?.success === false || saved === 0) {
                toast.error(res?.message || 'Nothing was saved. Please check the sheet and save again.', { id: 'sheet-save', duration: 8000 });
            } else {
                const paidNote = Number(res?.skippedPaidCount) > 0 ? ` (${res.skippedPaidCount} paid day(s) were left unchanged)` : '';
                toast.success(`Payment sheet saved${Number.isFinite(saved) ? `: ${saved} day(s)` : ''}${paidNote}. Saved days are now locked.`, { id: 'sheet-save' });
            }
            setIsSheetLocked(true);
            // v111 (Dilum): next time this employee is opened, go to the salary range that still has to be filled
            // (a saved ended range is passed over by the server). Remembered for a page refresh too.
            if (saved !== 0) {
                autoRangeRef.current = true;
                try {
                    const last = JSON.parse(localStorage.getItem(LAST_SHEET_KEY) || 'null');
                    if (last && String(last.employeeId) === String(vars?.employeeId)) localStorage.setItem(LAST_SHEET_KEY, JSON.stringify({ ...last, autoRange: true }));
                } catch { /* storage blocked */ }
                queryClient.invalidateQueries({ queryKey: ['employee-salary-cycle'] });
            }
            // Load the saved sheet back from the server straight away (no manual refresh needed)
            forceFreshLoadRef.current = true;
            queryClient.invalidateQueries({ queryKey: ['manual-attendance-daily'] });
            await queryClient.invalidateQueries({ queryKey: ['employee-payment-sheet', vars?.employeeId] });
            // Even if the server answer looks the same as before, re-apply it to the rows
            setSheetReloadTick(t => t + 1);
        },
        onError: (err) => {
            const msg = err.response?.data?.message || err.message || 'Unknown error';
            toast.error(`Payment sheet NOT saved: ${msg}`, { id: 'sheet-save', duration: 8000 });
        }
    });

    // Latest values for saving, so Ctrl+S and the confirm box never send old rows
    const latestSaveRef = useRef({});
    latestSaveRef.current = { rows, hourlyRate: effectiveHourlyRate, onTime, offTime, employeeId: selectedEmployeeId, sheetKey, isEmployeeActive };

    // Finish the box being typed in: its blur rounds the time / turns the deduction negative
    const commitFocusedCell = async () => {
        const el = document.activeElement;
        if (el && el !== document.body && typeof el.blur === 'function') el.blur();
        await new Promise(resolve => setTimeout(resolve, 0)); // let React apply that last change
    };

    // Saves exactly what is on screen. Returns true only when the server confirmed the save.
    const saveSheetNow = async () => {
        if (savingRef.current) return false; // a save is already running (double click / Ctrl+S)
        await commitFocusedCell();
        const cur = latestSaveRef.current;
        if (!cur.employeeId) {
            toast.error('Please select an employee');
            return false;
        }
        if (!cur.isEmployeeActive) {
            toast.error('Cannot save payment sheet for an inactive employee. Inactive accounts are fully locked.');
            return false;
        }
        if (loadedSheetKeyRef.current !== cur.sheetKey || !cur.rows.length) {
            toast.error('The sheet is still loading. Wait a moment, then click Save Sheet again.', { id: 'sheet-save' });
            return false;
        }
        savingRef.current = true;
        try {
            const res = await saveMutation.mutateAsync({
                employeeId: cur.employeeId,
                rows: cur.rows,
                // v109: saved days are only changed when the sheet was unlocked with "Edit Sheet"
                editSavedDays: !isSheetLockedRef.current,
                hourlyRate: cur.hourlyRate,
                onTime: cur.onTime,
                offTime: cur.offTime
            });
            return res || true; // truthy = saved (Pay Salary only checks this)
        } catch {
            return false; // the error toast is already shown
        } finally {
            savingRef.current = false;
        }
    };

    // Undo the latest salary payment (its days become unpaid again)
    const undoPaymentMutation = useMutation({
        mutationFn: (paymentId) => manualAttendanceApi.undoSalaryPayment(paymentId),
        onSuccess: (res) => {
            toast.success(res?.message || 'Salary payment undone.');
            forceFreshLoadRef.current = true;
            queryClient.invalidateQueries({ queryKey: ['employee-payment-sheet', selectedEmployeeId] });
        },
        onError: (err) => {
            toast.error(err.response?.data?.message || err.message || 'Failed to undo payment');
        }
    });
    const handleUndoLastPayment = () => {
        const paymentId = sheetData?.lastSalaryPaymentId;
        if (!paymentId) return;
        if (!window.confirm(`Undo the last salary payment (paid up to ${sheetData.lastSalarySettlementDateString})? Those days will become unpaid again.`)) return;
        undoPaymentMutation.mutate(paymentId);
    };

    // Save Policies Mutation
    const savePoliciesMutation = useMutation({
        mutationFn: (payload) => manualAttendanceApi.savePolicies(payload),
        onSuccess: (res) => {
            queryClient.invalidateQueries({ queryKey: ['manual-attendance-policies'] });
            queryClient.invalidateQueries({ queryKey: ['employee-payment-sheet'] });
        }
    });

    // Update Hourly Rate and instantly recalculate all row Day Salaries
    const handleHourlyRateChange = (newRate) => {
        const rateVal = Number(newRate) || 0;
        setCustomHourlyRate(rateVal);
        setRows(prevRows => prevRows.map(r => {
            if (!r.isTicked || isRowLocked(r)) return r;
            const daySalary = payForHours(r.hours, rateVal);
            return { ...r, daySalary };
        }));
    };

    // Apply Active Policies to ALL Rows
    const handleApplyPoliciesToAllRows = (policiesToApply = salaryPolicies) => {
        setRows(prevRows => prevRows.map(r => {
            if (isRowLocked(r)) return r; // saved days stay as saved
            return evaluateRowPolicy(r, onTime, offTime, effectiveHourlyRate, policiesToApply, selectedEmployeeId, isMonthlyEmployee);
        }));
        toast.success('Policies applied to all days successfully!');
    };

    // Save policies from modal and immediately apply to sheet
    const handleSavePoliciesFromModal = async (payload) => {
        await savePoliciesMutation.mutateAsync(payload);
        setSalaryPolicies(payload.salaryPolicies);
        if (payload.epfEmployeeRate !== undefined) setEpfEmployeeRate(payload.epfEmployeeRate);
        if (payload.epfEmployerRate !== undefined) setEpfEmployerRate(payload.epfEmployerRate);
        if (payload.etfEmployerRate !== undefined) setEtfEmployerRate(payload.etfEmployerRate);

        // Immediately recalculate all rows currently in the sheet with the newly saved policies!
        // (locked saved days and paid days stay as saved)
        setRows(prevRows => prevRows.map(r => {
            if (isRowLocked(r)) return r;
            return evaluateRowPolicy(r, onTime, offTime, effectiveHourlyRate, payload.salaryPolicies, selectedEmployeeId, isMonthlyEmployee);
        }));
    };

    // Helper: Select all text on mouse click/focus/mouseup (never leaves cursor in the middle)
    const handleCellSelectAll = (e) => {
        const target = e.target;
        if (!target || target.type === 'checkbox') return;
        setTimeout(() => {
            try {
                if (typeof target.select === 'function') {
                    target.select();
                }
                if (typeof target.setSelectionRange === 'function' && target.value !== undefined) {
                    target.setSelectionRange(0, String(target.value).length);
                }
            } catch {}
        }, 15);
    };

    // Handle in-place row editing with AUTO-POLICY EVALUATION
    // Focus grid cell helper for spreadsheet keyboard responsiveness
    // Focus a grid cell directly after React has re-rendered
    const focusCellDirect = (r, c) => {
        setTimeout(() => {
            const target = document.querySelector(`[data-grid-cell="true"][data-row="${r}"][data-col="${c}"]`);
            if (target && !target.disabled) {
                target.focus();
                if (target.type !== 'checkbox' && typeof target.select === 'function') target.select();
            }
        }, 30);
    };

    // After OUT is complete: jump to the next day that can be filled (skips saved/locked and PAID days).
    // A ticked day -> its IN box; an unticked day -> its tick box (tick it and the cursor goes to IN).
    const focusNextFillableRow = (fromIndex) => {
        for (let j = fromIndex + 1; j < rows.length; j++) {
            if (isRowLocked(rows[j])) continue;
            focusCellDirect(j, rows[j].isTicked ? 1 : 0);
            return;
        }
    };

    const focusGridCell = (rowIndex, colIndex, preferredDirection = 'next') => {
        let r = Math.max(0, Math.min(rowIndex, rows.length - 1));
        let c = colIndex;

        // If target row is NOT ticked, it is locked! Only Col 0 (Checkbox) can be focused.
        if (!rows[r]?.isTicked) {
            c = 0;
        } else {
            // Col 3 (hours) and Col 4 (daySalary) are locked
            if (c === 3 || c === 4) {
                c = (preferredDirection === 'next' || preferredDirection === 'down') ? 5 : 2;
            }
        }
        c = Math.max(0, Math.min(c, 7));

        setTimeout(() => {
            let target = document.querySelector(`[data-grid-cell="true"][data-row="${r}"][data-col="${c}"]`);
            
            if (!target) {
                if (preferredDirection === 'next' || preferredDirection === 'down') {
                    for (let nextC = c + 1; nextC <= 7; nextC++) {
                        if (nextC === 3 || nextC === 4) continue;
                        target = document.querySelector(`[data-grid-cell="true"][data-row="${r}"][data-col="${nextC}"]`);
                        if (target && !target.disabled) break;
                    }
                } else {
                    for (let prevC = c - 1; prevC >= 0; prevC--) {
                        if (prevC === 3 || prevC === 4) continue;
                        target = document.querySelector(`[data-grid-cell="true"][data-row="${r}"][data-col="${prevC}"]`);
                        if (target && !target.disabled) break;
                    }
                }
            }

            if (target && !target.disabled) {
                target.focus();
                try {
                    if (target.type !== 'checkbox') {
                        target.select();
                        if (typeof target.setSelectionRange === 'function' && target.value !== undefined) {
                            target.setSelectionRange(0, String(target.value).length);
                        }
                    }
                } catch {}
            }
        }, 30);
    };

    const handleCellKeyDown = (e, rowIndex, colIndex) => {
        const isText = e.target.type === 'text';
        let cursorAtStart = true;
        let cursorAtEnd = true;
        if (isText) {
            try {
                cursorAtStart = e.target.selectionStart === 0 && e.target.selectionEnd === 0;
                cursorAtEnd = e.target.selectionStart === e.target.value?.length && e.target.selectionEnd === e.target.value?.length;
            } catch {
                cursorAtStart = true;
                cursorAtEnd = true;
            }
        }

        // Enter -> Alternate between IN and OUT ONLY (respecting row locking)
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (colIndex === 1) {
                // In IN -> normalize and commit current value first
                const formatted = normalizeTimeString(e.target.value, onTime);
                handleRowChange(rowIndex, 'inTime', formatted);
                // From IN -> go to OUT on same row
                focusGridCell(rowIndex, 2, 'next');
            } else if (colIndex === 2) {
                // In OUT -> normalize and commit current value first
                const formatted = normalizeTimeString(e.target.value, offTime);
                handleRowChange(rowIndex, 'outTime', formatted);
                // From OUT -> go to next row
                if (rowIndex < rows.length - 1) {
                    if (rows[rowIndex + 1]?.isTicked) {
                        focusGridCell(rowIndex + 1, 1, 'next');
                    } else {
                        // Next row is locked -> focus its Checkbox (Col 0)
                        focusGridCell(rowIndex + 1, 0, 'next');
                    }
                }
            } else if (colIndex === 0) {
                // From Checkbox -> if ticked, go to IN on same row
                if (rows[rowIndex]?.isTicked) {
                    focusGridCell(rowIndex, 1, 'next');
                }
            } else if (colIndex === 5 || colIndex === 6 || colIndex === 7) {
                // From Advance, Deduction, or Reason -> go down
                if (rowIndex < rows.length - 1) {
                    if (rows[rowIndex + 1]?.isTicked) {
                        focusGridCell(rowIndex + 1, colIndex, 'down');
                    } else {
                        focusGridCell(rowIndex + 1, 0, 'down');
                    }
                }
            }
            return;
        }

        // Shift + Enter -> Prev IN/OUT navigation
        if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            if (colIndex === 2) {
                const formatted = normalizeTimeString(e.target.value, offTime);
                handleRowChange(rowIndex, 'outTime', formatted);
                // From OUT -> go to IN on same row
                focusGridCell(rowIndex, 1, 'prev');
            } else if (colIndex === 1) {
                const formatted = normalizeTimeString(e.target.value, onTime);
                handleRowChange(rowIndex, 'inTime', formatted);
                // From IN -> go to OUT on prev row
                if (rowIndex > 0) {
                    focusGridCell(rowIndex - 1, 2, 'prev');
                }
            } else {
                focusGridCell(rowIndex, 1, 'prev');
            }
            return;
        }

        // ArrowDown / ArrowUp -> Navigate rows smoothly with full cell selection
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            focusGridCell(rowIndex + 1, colIndex, 'down');
            return;
        }
        if (e.key === 'ArrowUp') {
            e.preventDefault();
            focusGridCell(rowIndex - 1, colIndex, 'up');
            return;
        }

        // Tab -> Next cell in row or wrap to next row (skipping locked 3 & 4)
        if (e.key === 'Tab' && !e.shiftKey) {
            e.preventDefault();
            let nextCol = colIndex + 1;
            if (nextCol === 3 || nextCol === 4) nextCol = 5;
            if (nextCol <= 7) {
                focusGridCell(rowIndex, nextCol, 'next');
            } else if (rowIndex < rows.length - 1) {
                focusGridCell(rowIndex + 1, 0, 'next');
            }
            return;
        }

        // Shift + Tab -> Prev cell in row or wrap to prev row (skipping locked 4 & 3)
        if (e.key === 'Tab' && e.shiftKey) {
            e.preventDefault();
            let prevCol = colIndex - 1;
            if (prevCol === 4 || prevCol === 3) prevCol = 2;
            if (prevCol >= 0) {
                focusGridCell(rowIndex, prevCol, 'prev');
            } else if (rowIndex > 0) {
                focusGridCell(rowIndex - 1, 7, 'prev');
            }
            return;
        }

        // ArrowRight -> if at end of text or checkbox (skipping 3 & 4)
        if (e.key === 'ArrowRight' && (cursorAtEnd || !isText)) {
            let nextCol = colIndex + 1;
            if (nextCol === 3 || nextCol === 4) nextCol = 5;
            if (nextCol <= 7) {
                e.preventDefault();
                focusGridCell(rowIndex, nextCol, 'next');
            }
            return;
        }

        // ArrowLeft -> if at start of text or checkbox (skipping 4 & 3)
        if (e.key === 'ArrowLeft' && (cursorAtStart || !isText)) {
            let prevCol = colIndex - 1;
            if (prevCol === 4 || prevCol === 3) prevCol = 2;
            if (prevCol >= 0) {
                e.preventDefault();
                focusGridCell(rowIndex, prevCol, 'prev');
            }
            return;
        }
    };

    // Global shortcut listener for spreadsheet actions
    useEffect(() => {
        const handleGlobalKeyDown = (e) => {
            // Ctrl+S or Cmd+S -> Save
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                handleSave();
                return;
            }
            // Ctrl+P or Cmd+P -> Print / Export PDF
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
                e.preventDefault();
                handlePrint();
                return;
            }
            // Alt+A used to open Record Advance (removed in v104)
            if (false && e.altKey && e.key.toLowerCase() === 'a') {
                e.preventDefault();
                setIsAdvanceModalOpen(true);
                return;
            }
            // Alt+S -> Open Salary Slip Modal
            if (e.altKey && e.key.toLowerCase() === 's') {
                e.preventDefault();
                setIsPayslipModalOpen(true);
                return;
            }
            // Alt+P -> Open Salary Policies Modal
            if (e.altKey && e.key.toLowerCase() === 'p') {
                e.preventDefault();
                setIsPoliciesModalOpen(true);
                return;
            }
            // Alt+F -> Fill All Shift Hours
            if (e.altKey && e.key.toLowerCase() === 'f') {
                e.preventDefault();
                handleFillAllDays();
                return;
            }
            // Alt+T -> Toggle EPF/ETF
            if (e.altKey && e.key.toLowerCase() === 't') {
                e.preventDefault();
                setIncludeEpfEtf(prev => !prev);
                return;
            }
            // Escape -> Close any open modals
            if (e.key === 'Escape') {
                setIsAdvanceModalOpen(false);
                setIsPayslipModalOpen(false);
                setIsPoliciesModalOpen(false);
            }
        };

        window.addEventListener('keydown', handleGlobalKeyDown);
        return () => window.removeEventListener('keydown', handleGlobalKeyDown);
    }, [rows, isAdvanceModalOpen, isPayslipModalOpen, isPoliciesModalOpen]);

    const handleRowChange = (index, field, value) => {
        if (blockIfRowLocked(rows[index])) return; // saved days are locked as a whole row (deduction included)
        if (!isEmployeeActive) {
            toast.error('This employee is inactive and locked. No modifications allowed.');
            return;
        }

        setRows(prevRows => {
            const updated = [...prevRows];
            let row = { ...updated[index] };

            if (field === 'isTicked') {
                row.isTicked = Boolean(value);
                row.deductionEdited = false; // ticking/unticking a day re-runs the automatic rules
                if (row.isTicked) {
                    if (!row.inTime) row.inTime = onTime;
                    if (!row.outTime) row.outTime = offTime;
                } else {
                    // Row is UNTICKED -> LOCK ROW AND RESET DATA
                    row.inTime = '';
                    row.outTime = '';
                    row.in = '';
                    row.out = '';
                    row.hours = 0;
                    row.daySalary = 0;
                    // v116 (Dilum): an advance given on this day stays when the tick changes (leave days too)
                    row.deduction = 0;
                    row.reason = '';
                }
                row = evaluateRowPolicy(row, onTime, offTime, effectiveHourlyRate, salaryPolicies, selectedEmployeeId, isMonthlyEmployee);
            } else if (field === 'inTime' || field === 'outTime') {
                if (!row.isTicked) return prevRows; // Locked row: cannot edit
                row[field] = value;
                row = evaluateRowPolicy(row, onTime, offTime, effectiveHourlyRate, salaryPolicies, selectedEmployeeId, isMonthlyEmployee);
            } else if (field === 'hours') {
                if (!row.isTicked) return prevRows; // Locked row: cannot edit
                const val = String(value).trim();
                // Accept real time: "7:30", "7h 30m", "7.30" all mean 7 hours 30 minutes
                const hrs = val === '' ? 0 : parseDurationToHours(val);
                row.hours = (hrs === null || isNaN(hrs)) ? row.hours : hrs;
                if (row.hours > 0) {
                    row.daySalary = payForHours(row.hours, effectiveHourlyRate);
                } else {
                    row.daySalary = 0;
                }
            } else if (field === 'daySalary') {
                if (!row.isTicked) return prevRows; // Locked row: cannot edit
                const val = String(value).trim();
                const num = val === '' ? 0 : Number(val);
                row.daySalary = isNaN(num) ? row.daySalary : num;
            } else if (field === 'advance') {
                // v116: an advance can be typed on a leave (unticked) day too
                const val = String(value).trim();
                const num = val === '' ? 0 : Number(val);
                row.advance = isNaN(num) ? row.advance : num;
                setCustomTotalAdvance(null);
            } else if (field === 'deduction') {
                row.deductionEdited = true; // typed by the user: auto late/early rules must not overwrite it
                if (value === '' || value === '-') {
                    row.deduction = value;
                    if (row.reason && (row.reason.startsWith('Late') || row.reason.startsWith('Early'))) {
                        row.reason = '';
                    }
                } else {
                    const num = Number(value);
                    row.deduction = isNaN(num) ? value : num;
                    if (num === 0 && row.reason && (row.reason.startsWith('Late') || row.reason.startsWith('Early'))) {
                        row.reason = '';
                    }
                }
            } else if (field === 'reason') {
                row.deductionEdited = true;
                row.reason = value;
            }

            updated[index] = row;
            return updated;
        });
    };

    // Handle Direct Typing in Header TOTAL ADVENCE
    const handleHeaderAdvanceChange = (val) => {
        const num = val === '' ? 0 : Number(val);
        setCustomTotalAdvance(num);
    };

    // Save the shift working time for this employee in the database (v87).
    // Waits a moment so typing 08:30 saves once; nothing is sent when the time did not change.
    const patchCachedSheetsWorkTime = (employeeId, on, off, isCustom) => {
        // Other date ranges of this employee already in memory get the new time too (no refetch, so
        // days typed on the sheet on screen are never reloaded).
        queryClient.getQueriesData({ queryKey: ['employee-payment-sheet', employeeId] }).forEach(([key, data]) => {
            if (!data || (key[2] === startDate && key[3] === endDate)) return;
            queryClient.setQueryData(key, { ...data, defaultOnTime: on, defaultOffTime: off, workingTimeCustom: isCustom });
        });
    };
    const scheduleWorkTimeSave = (on, off) => {
        const employeeId = selectedEmployeeId;
        if (!employeeId || !isEmployeeActive) return;
        const saved = savedWorkTimeRef.current;
        if (saved.employeeId !== String(employeeId)) return; // sheet of this employee not loaded yet
        clearTimeout(workTimeSaveTimerRef.current);
        if (saved.onTime === on && saved.offTime === off) return;
        if (on === off) return; // IN and OUT the same: not a working time
        workTimeSaveTimerRef.current = setTimeout(async () => {
            setIsSavingWorkTime(true);
            try {
                const res = await manualAttendanceApi.saveWorkingTime(employeeId, on, off);
                const data = res?.data || { onTime: on, offTime: off, isCustom: true };
                if (savedWorkTimeRef.current.employeeId === String(employeeId)) {
                    savedWorkTimeRef.current = { employeeId: String(employeeId), onTime: data.onTime, offTime: data.offTime };
                    setWorkingTimeCustom(Boolean(data.isCustom));
                }
                patchCachedSheetsWorkTime(employeeId, data.onTime, data.offTime, Boolean(data.isCustom));
                toast.success(`Working time ${data.onTime} - ${data.offTime} saved for ${sheetData?.employee?.name || 'this employee'}`, { id: 'work-time-save' });
            } catch (err) {
                toast.error(err?.response?.data?.message || 'Could not save the working time for this employee', { id: 'work-time-save' });
            } finally {
                setIsSavingWorkTime(false);
            }
        }, 700);
    };
    useEffect(() => () => clearTimeout(workTimeSaveTimerRef.current), []);

    // Back to the default working time 08:00 - 18:00 for this employee
    const resetWorkingTime = async () => {
        const employeeId = selectedEmployeeId;
        if (!employeeId || !isEmployeeActive) return;
        clearTimeout(workTimeSaveTimerRef.current);
        setIsSavingWorkTime(true);
        try {
            await manualAttendanceApi.resetWorkingTime(employeeId);
            savedWorkTimeRef.current = { employeeId: String(employeeId), onTime: '08:00', offTime: '18:00' };
            setWorkingTimeCustom(false);
            patchCachedSheetsWorkTime(employeeId, '08:00', '18:00', false);
            applyShiftWorkingHours('08:00', '18:00', true, false);
            toast.success('Working time set back to default 08:00 - 18:00', { id: 'work-time-save' });
        } catch (err) {
            toast.error(err?.response?.data?.message || 'Could not reset the working time', { id: 'work-time-save' });
        } finally {
            setIsSavingWorkTime(false);
        }
    };

    // Apply shift working hours to onTime, offTime, and update all table rows below
    // (and save them as this employee's working time, unless saveForEmployee is false)
    const applyShiftWorkingHours = (newOn, newOff, forceAllRows = false, saveForEmployee = true) => {
        const validatedOn = normalizeTimeString(newOn, onTime || '08:00');
        const validatedOff = normalizeTimeString(newOff, offTime || '18:00');
        setOnTime(validatedOn);
        setOffTime(validatedOff);
        if (saveForEmployee) scheduleWorkTimeSave(validatedOn, validatedOff);

        setRows(prevRows => prevRows.map(r => {
            if (isRowLocked(r)) return r; // saved days stay as saved
            const wasCustomIn = r.inTime && r.inTime !== '08:00' && r.inTime !== onTime && r.inTime !== validatedOn;
            const wasCustomOut = r.outTime && r.outTime !== '17:00' && r.outTime !== '18:00' && r.outTime !== offTime && r.outTime !== validatedOff;

            const shouldUpdate = forceAllRows || (!wasCustomIn && !wasCustomOut);

            const updatedIn = shouldUpdate ? validatedOn : (r.inTime || validatedOn);
            const updatedOut = shouldUpdate ? validatedOff : (r.outTime || validatedOff);

            const updated = {
                ...r,
                inTime: r.isTicked ? updatedIn : validatedOn,
                outTime: r.isTicked ? updatedOut : validatedOff,
                in: validatedOn,
                out: validatedOff
            };

            if (r.isTicked) {
                return evaluateRowPolicy(updated, validatedOn, validatedOff, effectiveHourlyRate, salaryPolicies, selectedEmployeeId, isMonthlyEmployee);
            }
            return updated;
        }));
    };

    // Quick Fill All Days with Default Shift
    const handleFillAllDays = () => {
        if (!isEmployeeActive) {
            toast.error('Cannot fill hours for an inactive employee. Inactive accounts are locked.');
            return;
        }
        const hrs = calculateHoursFromTimes(onTime, offTime) || 9;
        setRows(prevRows => prevRows.map(r => {
            if (isRowLocked(r)) return r; // saved days stay as saved
            const raw = {
                ...r,
                isTicked: true,
                inTime: onTime,
                outTime: offTime,
                hours: hrs
            };
            return evaluateRowPolicy(raw, onTime, offTime, effectiveHourlyRate, salaryPolicies, selectedEmployeeId, isMonthlyEmployee);
        }));
        toast.success(`Filled all days with ${onTime} - ${offTime} and applied policies`);
    };

    // Calculate Summary Totals dynamically with EPF/ETF Support
    const dynamicTotals = useMemo(() => {
        // Strict Inactive Employee Policy: Inactive employees must be strictly 0 across all calculations
        if (!isEmployeeActive) {
            return {
                totalLeave: rows.length,
                totalDays: 0,
                totalHours: 0,
                totalMinutes: 0,
                totalHoursText: '0h',
                totalSalary: 0,
                totalAdvance: 0,
                totalSalaryAdvance: 0,
                totalDeduction: 0,
                basicSalary: 0,
                otCommission: 0,
                minimumSalary: 0,
                epfEmployeeDeduction: 0,
                epfEmployerContribution: 0,
                etfEmployerContribution: 0,
                netSalary: 0
            };
        }

        let totalLeave = 0;
        let totalDays = 0;
        let totalMinutes = 0;
        let totalSalary = 0;
        let rowAdvanceSum = 0;
        let totalDeduction = 0;

        rows.forEach(r => {
            // Days already paid (marked PAID) are not counted again: the new cycle starts from 0.
            // Only the day's own PAID flag is used, so an unpaid older month still shows its totals.
            if (r.isSettled) return;
            if (r.isTicked) {
                totalDays++;
                totalMinutes += hoursToMinutes(r.hours);
                totalSalary += Number(r.daySalary) || 0;
            } else {
                totalLeave++;
            }
            rowAdvanceSum += Number(r.advance) || 0;
            totalDeduction += Number(r.deduction) || 0;
        });

        const effectiveTotalAdvance = customTotalAdvance !== null ? customTotalAdvance : rowAdvanceSum;
        // Salary Advances (v91) of the range shown that are not yet taken off a paid salary
        const totalSalaryAdvance = rangeSalaryAdvances
            .filter(a => !a.isDeducted)
            .reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
        const minSalary = Number(currentEmployee?.minimumSalary || currentEmployee?.basicSalary || 0);
        const monthlyPackage = isMonthlyEmployee ? Number(currentEmployee?.monthlySalary || currentEmployee?.basicSalary || 0) : 0;

        let finalTotalSalary = Number(totalSalary.toFixed(2));
        let basicSalary = 0;
        let otCommission = 0;

        if (isMonthlyEmployee && monthlyPackage > 0) {
            // For Monthly salaried employee: Fixed monthly package, NOT daily hours!
            finalTotalSalary = monthlyPackage;
            if (minSalary > 0) {
                basicSalary = Math.min(minSalary, monthlyPackage);
                otCommission = Math.max(0, Number((monthlyPackage - basicSalary).toFixed(2)));
            } else {
                basicSalary = monthlyPackage;
                otCommission = 0;
            }
        } else {
            // For Hourly/Daily employee: Accumulated from daily hours worked
            const earnedTotal = Number(totalSalary.toFixed(2));
            finalTotalSalary = earnedTotal;
            if (minSalary > 0) {
                if (earnedTotal > minSalary) {
                    basicSalary = minSalary;
                    otCommission = Number((earnedTotal - minSalary).toFixed(2));
                } else {
                    basicSalary = earnedTotal;
                    otCommission = 0;
                }
            } else {
                basicSalary = earnedTotal;
                otCommission = 0;
            }
        }

        // EPF / ETF calculations (v101): on the Basic Salary (not OT / commission), employee's own EPF %.
        // This is the same rule the payslip and Pay Salary use on the server, so the sheet, PDF, payslip
        // and the saved payment all show the same EPF and Net.
        const epfBase = Number(basicSalary.toFixed(2));
        const epfEmployeeDeduction = includeEpfEtf ? Number((epfBase * (epfRateForEmployee / 100)).toFixed(2)) : 0;
        const epfEmployerContribution = includeEpfEtf ? Number((epfBase * (epfEmployerRate / 100)).toFixed(2)) : 0;
        const etfEmployerContribution = includeEpfEtf ? Number((epfBase * (etfEmployerRate / 100)).toFixed(2)) : 0;

        // Net Salary calculation (no penalty policy deductions for monthly staff)
        const netSalary = Math.max(0, finalTotalSalary - effectiveTotalAdvance - totalSalaryAdvance + (isMonthlyEmployee ? 0 : totalDeduction) - epfEmployeeDeduction);

        return {
            totalLeave,
            totalDays,
            totalHours: minutesToHours(totalMinutes),
            totalMinutes,
            totalHoursText: formatMinutesHM(totalMinutes),
            totalSalary: Number(finalTotalSalary.toFixed(2)),
            basicSalary: Number(basicSalary.toFixed(2)),
            otCommission: Number(otCommission.toFixed(2)),
            minimumSalary: minSalary,
            totalAdvance: Number(effectiveTotalAdvance.toFixed(2)),
            totalSalaryAdvance: Number(totalSalaryAdvance.toFixed(2)),
            totalDeduction: isMonthlyEmployee ? 0 : Number(totalDeduction.toFixed(2)),
            epfEmployeeDeduction,
            epfRate: includeEpfEtf ? epfRateForEmployee : 0,
            epfEmployerContribution,
            etfEmployerContribution,
            netSalary: Number(netSalary.toFixed(2))
        };
    }, [rows, customTotalAdvance, rangeSalaryAdvances, includeEpfEtf, epfRateForEmployee, epfEmployerRate, etfEmployerRate, currentEmployee, isMonthlyEmployee]);

    // Pay period for the Pay Salary box: starts on the chosen "Date From" day (not the first worked day).
    // The rule lives in utils/payPeriod.js so it can't drift back to the old "first ticked day" bug.
    const { payStartDate, payEndDate } = useMemo(() => getPayPeriod(rows), [rows]);

    // If every filled day on this sheet is already PAID, the slip shows that payment's real figures
    const paidPaymentIdInSheet = useMemo(() => {
        if (payEndDate) return null; // there are unpaid days -> show the live unpaid totals
        const paid = rows.filter(r => r.isSettled && r.settledPaymentId).sort((a, b) => (a.date < b.date ? 1 : -1));
        return paid.length ? paid[0].settledPaymentId : null;
    }, [rows, payEndDate]);
    const slipPaymentId = paidPaymentIdForPayslip || paidPaymentIdInSheet;

    // Save the sheet first (so unsaved days are included), then open the Pay modal
    const handleOpenPayModal = async () => {
        if (!selectedEmployeeId || !isEmployeeActive) return;
        if (!payEndDate) {
            toast.error('There are no unpaid days to pay yet.');
            return;
        }
        await commitFocusedCell();
        // Already saved, locked and nothing changed: there is nothing to save, so go straight to paying (v115)
        const cur = latestSaveRef.current;
        const nothingToSave = loadedSheetKeyRef.current === cur.sheetKey && closedSheetRef.current.closed && isSheetLockedRef.current
            && !cur.rows.some(r => isRowChangedOnScreen(r, serverRowsRef.current[r.date]));
        if (!nothingToSave && !(await saveSheetNow())) return; // not saved: the reason is already shown
        setIsPaySalaryModalOpen(true);
    };

    // Save Sheet button / Ctrl+S: ask first, then save (v62)
    const handleSave = async () => {
        if (savingRef.current || saveConfirm) return;
        await commitFocusedCell();
        const cur = latestSaveRef.current;
        if (!cur.employeeId) {
            toast.error('Please select an employee');
            return;
        }
        if (!cur.isEmployeeActive) {
            toast.error('Cannot save payment sheet for an inactive employee. Inactive accounts are fully locked.');
            return;
        }
        if (loadedSheetKeyRef.current !== cur.sheetKey || !cur.rows.length) {
            toast.error('The sheet is still loading. Wait a moment, then click Save Sheet again.', { id: 'sheet-save' });
            return;
        }
        const worked = cur.rows.filter(r => r.isTicked).length;
        const changed = cur.rows.filter(r => !r.isSettled && isRowChangedOnScreen(r, serverRowsRef.current[r.date])).length;
        setSaveConfirm({ worked, changed });
    };

    const handleConfirmSave = async () => {
        const res = await saveSheetNow();
        const savedCount = res && typeof res === 'object' ? Number(res.savedCount ?? res.saved ?? NaN) : NaN;
        const reallySaved = Boolean(res) && !(res && typeof res === 'object' && (res.success === false || savedCount === 0));
        if (res) setSaveConfirm(null);
        if (reallySaved) {
            // Dilum: after a successful save ask first, then a normal download (the PDF does not open)
            if (await askDownloadPdf('payment sheet')) handleDownloadOfficialPdf();
        }
    };

    // Dedicated Corporate Print Handler - Prints Official 6-Column Format Matching GLX Physical Paysheet
    const handlePrint = () => {
        // v100 (Dilum): Print uses exactly the same layout as the downloaded PDF
        handleDownloadOfficialPdf('print');
    };

    // Old HTML print (kept for reference, no longer used by the Print button)
    // eslint-disable-next-line no-unused-vars
    const handlePrintHtmlLegacy = () => {
        toast.dismiss();
        const empName = employeeFullName || 'Employee';

        // Clean up any existing print iframe
        const existingFrame = document.getElementById('employee-sheet-print-iframe');
        if (existingFrame) existingFrame.remove();

        const iframe = document.createElement('iframe');
        iframe.id = 'employee-sheet-print-iframe';
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.border = '0';
        iframe.style.visibility = 'hidden';
        document.body.appendChild(iframe);

        const rowsHtml = printableRows.map(r => {
            const cells = paysheetRowCells(r);
            return `<tr>${PAYSHEET_COLUMNS.map((c, ci) => `<td style="padding: 3px 6px; text-align: ${c.align};${c.key === 'date' ? '' : " font-family: 'Courier New', Courier, monospace;"}">${cells[ci]}</td>`).join('')}</tr>`;
        }).join('');

        const doc = iframe.contentDocument || iframe.contentWindow.document;
        doc.open();
        doc.write(`
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="utf-8" />
                <title>Employee Payment Sheet - ${empName}</title>
                <style>
                    @page {
                        size: A4 portrait;
                        margin: ${PAYSHEET_TABLE.html.pageMargin};
                    }
                    * {
                        box-sizing: border-box;
                    }
                    html, body {
                        margin: 0 !important;
                        padding: 0 !important;
                        background: #ffffff !important;
                        color: #000000 !important;
                        font-family: Arial, "Helvetica Neue", Helvetica, sans-serif !important;
                        -webkit-print-color-adjust: exact !important;
                        print-color-adjust: exact !important;
                    }
                    .container {
                        width: 100% !important;
                        max-width: 100% !important;
                        margin: 0 auto !important;
                    }
                    ${paysheetHeaderCss()}
                    .data-table {
                        width: 100% !important;
                        border-collapse: collapse !important;
                        font-size: 8.5pt !important;
                    }
                    .data-table th {
                        border-top: 1px solid #000000 !important;
                        border-bottom: 1px solid #000000 !important;
                        padding: 5px 6px !important;
                        font-weight: 700 !important;
                        text-transform: uppercase !important;
                    }
                    .data-table td {
                        padding: 3px 6px !important;
                        border: none !important;
                    }
                    /* Long sheets flow onto extra pages: repeat the header, never split a row, keep the totals together */
                    .data-table thead {
                        display: table-header-group !important;
                    }
                    .data-table tr {
                        page-break-inside: avoid !important;
                        break-inside: avoid !important;
                    }
                    .summary-block {
                        page-break-inside: avoid !important;
                        break-inside: avoid !important;
                    }
                    .table-bottom-line {
                        border-top: 1px solid #000000 !important;
                        width: 100% !important;
                        margin-top: 0 !important;
                        margin-bottom: 8px !important;
                    }
                    .summary-table {
                        width: 250px !important;
                        border-collapse: collapse !important;
                        font-size: 9pt !important;
                        margin-left: auto !important;
                        margin-right: 0 !important;
                    }
                    .summary-table td {
                        padding: 2.5px 0 !important;
                    }
                    .line-single {
                        border-bottom: 1px solid #000000 !important;
                    }
                    .line-double {
                        border-bottom: 3px double #000000 !important;
                    }
                    .text-left { text-align: left !important; }
                    .text-center { text-align: center !important; }
                    .text-right { text-align: right !important; }
                    .font-bold { font-weight: 700 !important; }
                    ${paysheetBodyCss()}
                </style>
            </head>
            <body>
                <div class="container">
                    <div class="psh-head"${hideHeaderForLetterhead ? ` style="padding-top: ${PAYSHEET_HEADER.pdf.letterheadTop}mm;"` : ''}>
                        <div class="psh-title">EMPLOYEE PAYMENT SHEET</div>
                        <hr class="psh-rule" />
                    </div>

                    <table class="psh-meta">
                        ${[
                            ['Name', `<span class="psh-bold">${empName}</span>`],
                            ['Salary Per Hour', formatPrintCurrency(effectiveHourlyRate)],
                            ['Date From', formatPrintDate(startDate)],
                            ['Date To', formatPrintDate(endDate)]
                        ].map(([label, value], ri) => {
                            const st = getPrintStatCards()[ri];
                            return `<tr>
                                <td class="psh-meta-label">${label}</td>
                                <td class="psh-meta-sep">:</td>
                                <td style="width: 44%;">${value}</td>
                                <td class="psh-meta-label">${st ? st.label : ''}</td>
                                <td class="psh-meta-sep">${st ? ':' : ''}</td>
                                <td>${st ? st.value : ''}</td>
                            </tr>`;
                        }).join('')}
                    </table>

                    <table class="data-table psh-table">
                        <thead>
                            <tr>
                                ${PAYSHEET_COLUMNS.map(c => `<th class="${ALIGN_CLASS[c.align]}" style="width: ${c.pct}%;">${c.label}</th>`).join('')}
                            </tr>
                        </thead>
                        <tbody>
                            ${rowsHtml}
                        </tbody>
                    </table>
                    <div class="summary-block">
                    <div class="table-bottom-line psh-table-end"></div>

                    <table class="summary-table psh-summary">
                        <tr>
                            <td class="font-bold text-left">Total Salary</td>
                            <td class="text-right">${formatPrintCurrency(dynamicTotals.totalSalary)}</td>
                        </tr>
                        <tr>
                            <td class="font-bold text-left">Total Advances</td>
                            <td class="text-right">${formatPrintCurrency(dynamicTotals.totalAdvance)}</td>
                        </tr>
                        <tr>
                            <td class="font-bold text-left">Salary Advance</td>
                            <td class="text-right">${formatPrintCurrency(dynamicTotals.totalSalaryAdvance || 0)}</td>
                        </tr>
                        <tr class="line-single">
                            <td class="font-bold text-left" style="padding-bottom: 3px;">Deductions</td>
                            <td class="text-right" style="padding-bottom: 3px;">${formatPrintCurrency(dynamicTotals.totalDeduction)}</td>
                        </tr>
                        ${includeEpfEtf && dynamicTotals.epfEmployeeDeduction > 0 ? `
                            <tr class="line-single">
                                <td class="font-bold text-left" style="padding-bottom: 3px;">EPF (${epfRateForEmployee}%)</td>
                                <td class="text-right" style="padding-bottom: 3px;">-${formatPrintCurrency(dynamicTotals.epfEmployeeDeduction)}</td>
                            </tr>
                        ` : ''}
                        <tr class="line-double">
                            <td class="font-bold text-left" style="padding-top: 4px; padding-bottom: 3px;">Net Salary</td>
                            <td class="font-bold text-right" style="padding-top: 4px; padding-bottom: 3px;">${formatPrintCurrency(dynamicTotals.netSalary)}</td>
                        </tr>
                    </table>
                    </div>
                </div>
            </body>
            </html>
        `);
        doc.close();

        setTimeout(() => {
            try {
                iframe.contentWindow.focus();
                iframe.contentWindow.print();
            } catch (err) {
                console.error('Print iframe error:', err);
                window.print();
            }
            setTimeout(() => {
                if (document.body.contains(iframe)) {
                    iframe.remove();
                }
            }, 3000);
        }, 300);
    };

    // Prints a jsPDF document through a hidden iframe (the browser's print window shows the exact PDF).
    // If the browser blocks printing a PDF in a frame, the PDF opens in a new tab to print from there.
    const printPdfDocument = (doc, fileName) => {
        const old = document.getElementById('employee-sheet-pdf-print-frame');
        if (old) old.remove();
        const url = URL.createObjectURL(doc.output('blob'));
        const frame = document.createElement('iframe');
        frame.id = 'employee-sheet-pdf-print-frame';
        frame.title = fileName;
        Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
        const openInTab = () => {
            const w = window.open(url, '_blank');
            if (!w) toast.error('Allow pop-ups for this site to print, or use PDF download.');
        };
        frame.onload = () => {
            setTimeout(() => {
                try {
                    frame.contentWindow.focus();
                    frame.contentWindow.print();
                } catch (err) {
                    console.error('PDF print frame error:', err);
                    openInTab();
                }
            }, 250);
        };
        frame.src = url;
        document.body.appendChild(frame);
        // Clean up long after the print window has closed
        setTimeout(() => {
            if (document.body.contains(frame)) frame.remove();
            URL.revokeObjectURL(url);
        }, 10 * 60 * 1000);
    };

    // Executive PDF Download Function - Exact 6-Column Layout Matching GLX Physical Paysheet
    // v100 (Dilum): the Print button prints this same PDF, so Print and Download always look the same.
    const handleDownloadOfficialPdf = async (mode = 'download') => {
        try {
            toast.loading(mode === 'print' ? 'Preparing print...' : 'Generating official PDF...', { id: 'pdf-toast' });
            const doc = new jsPDF({
                orientation: 'portrait',
                unit: 'mm',
                format: 'a4'
            });

            const empName = employeeFullName || 'Employee';

            // Compact top part. All sizes come from PAYSHEET_HEADER.pdf (utils/paysheetColumns.js).
            const H = PAYSHEET_HEADER.pdf;
            let currentY = H.top;

            // No logo on the paysheet (Dilum 2026-12-19). The "EMPLOYEE PAYMENT SHEET" title is always printed;
            // letterhead mode only leaves extra space at the top for the pre-printed letterhead.
            currentY += hideHeaderForLetterhead ? H.letterheadTop : H.titleTop;

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(H.titleSize);
            doc.setTextColor(0, 0, 0);
            doc.text('EMPLOYEE PAYMENT SHEET', 105, currentY, { align: 'center' });
            currentY += H.afterTitle;
            doc.setDrawColor(0, 0, 0);
            doc.setLineWidth(0.25);
            doc.line(PDF_TABLE_LEFT, currentY, PDF_TABLE_LEFT + PDF_TABLE_WIDTH, currentY);
            currentY += H.afterRule;

            // Name / Salary Per Hour / Date From / Date To on the left, Days Worked / Leaves / Total Hours
            // on the right, as plain "label : value" text (no boxes).
            currentY += H.metaTop;
            const metaLabelX = PDF_TABLE_LEFT;
            const metaSepX = PDF_TABLE_LEFT + H.metaSepX;
            const metaValX = metaSepX + 3;
            const rightLabelX = PDF_TABLE_LEFT + H.metaRightX;
            const rightSepX = PDF_TABLE_LEFT + H.metaRightSepX;
            const rightValX = rightSepX + 3;
            const stats = getPrintStatCards();
            const metaRows = [
                ['Name', empName, true],
                ['Salary Per Hour', formatPrintCurrency(effectiveHourlyRate), false],
                ['Date From', formatPrintDate(startDate), false],
                ['Date To', formatPrintDate(endDate), false]
            ];
            doc.setFontSize(H.metaSize);
            doc.setTextColor(0, 0, 0);
            metaRows.forEach(([label, value, boldValue], ri) => {
                doc.setFont('helvetica', 'bold');
                doc.text(label, metaLabelX, currentY);
                doc.text(':', metaSepX, currentY);
                doc.setFont('helvetica', boldValue ? 'bold' : 'normal');
                doc.text(String(value), metaValX, currentY);
                const st = stats[ri];
                if (st) {
                    doc.setFont('helvetica', 'bold');
                    doc.text(st.label, rightLabelX, currentY);
                    doc.text(':', rightSepX, currentY);
                    doc.setFont('helvetica', 'normal');
                    doc.text(String(st.value), rightValX, currentY);
                }
                if (ri < metaRows.length - 1) currentY += H.metaLine;
            });
            currentY += H.afterMeta;

            // 6-Column Data Rows
            const tableBody = printableRows.map(r => paysheetRowCells(r));

            autoTable(doc, {
                startY: currentY,
                margin: { left: PDF_TABLE_LEFT, right: 210 - PDF_TABLE_LEFT - PDF_TABLE_WIDTH },
                theme: 'plain',
                // Header + column alignment both come from PAYSHEET_COLUMNS (utils/paysheetColumns.js)
                head: paysheetPdfHead(),
                body: tableBody,
                // Long sheets continue on new pages with the column header repeated
                showHead: 'everyPage',
                rowPageBreak: 'avoid',
                // Row / font sizes: PAYSHEET_TABLE.pdf (utils/paysheetColumns.js), sized so 31 days fit one A4 page
                styles: {
                    font: 'helvetica',
                    fontSize: PAYSHEET_TABLE.pdf.fontSize,
                    cellPadding: { top: PAYSHEET_TABLE.pdf.rowPadV, bottom: PAYSHEET_TABLE.pdf.rowPadV, left: 1, right: 1 },
                    textColor: [0, 0, 0],
                    lineWidth: 0
                },
                headStyles: {
                    fillColor: [255, 255, 255],
                    textColor: [0, 0, 0],
                    fontStyle: 'bold',
                    cellPadding: { top: PAYSHEET_TABLE.pdf.headPadV, bottom: PAYSHEET_TABLE.pdf.headPadV, left: 1, right: 1 },
                    lineWidth: { top: 0.25, bottom: 0.25 },
                    lineColor: [0, 0, 0]
                },
                columnStyles: paysheetPdfColumnStyles()
            });

            let finalTableY = doc.lastAutoTable.finalY;
            // Totals block height comes from PAYSHEET_TABLE.pdf. Only if it really doesn't fit under the
            // table is it moved to a new page (never drawn off the bottom edge).
            const pageHeight = doc.internal.pageSize.getHeight();
            const summaryBlockHeight = paysheetPdfSummaryHeight(includeEpfEtf && dynamicTotals.epfEmployeeDeduction > 0);
            if (finalTableY + summaryBlockHeight > pageHeight - PAYSHEET_TABLE.pdf.bottomMargin) {
                doc.addPage();
                finalTableY = 15;
            }
            // Horizontal rule below table
            doc.setDrawColor(0, 0, 0);
            doc.setLineWidth(0.25);
            doc.line(15, finalTableY, 195, finalTableY);

            // Right-Aligned Summary Box
            const SL = PAYSHEET_TABLE.pdf.summaryLine;
            let sumY = finalTableY + PAYSHEET_TABLE.pdf.summaryTop;
            // Labels start under the ADVANCE column; amounts end exactly where the table's money columns end.
            const labelX = paysheetPdfColumnX('advance') + 1; // ADVANCE column start (+ cell padding)
            const valX = PDF_TABLE_LEFT + PDF_TABLE_WIDTH - 1; // table right edge (- cell padding)

            // Basic Salary / OT-Commission rows removed from the paysheet: only the total is shown.
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(PAYSHEET_TABLE.pdf.summaryFont);
            doc.text('Total Salary', labelX, sumY);
            doc.setFont('helvetica', 'normal');
            doc.text(formatPrintCurrency(dynamicTotals.totalSalary), valX, sumY, { align: 'right' });

            sumY += SL;
            doc.setFont('helvetica', 'bold');
            doc.text('Total Advances', labelX, sumY);
            doc.setFont('helvetica', 'normal');
            doc.text(formatPrintCurrency(dynamicTotals.totalAdvance), valX, sumY, { align: 'right' });

            // Salary Advance (v91): always shown, 0.00 when none
            sumY += SL;
            doc.setFont('helvetica', 'bold');
            doc.text('Salary Advance', labelX, sumY);
            doc.setFont('helvetica', 'normal');
            doc.text(formatPrintCurrency(dynamicTotals.totalSalaryAdvance || 0), valX, sumY, { align: 'right' });

            // Deductions are always shown (0.00 when there are none)
            sumY += SL;
            doc.setFont('helvetica', 'bold');
            doc.text('Deductions', labelX, sumY);
            doc.setFont('helvetica', 'normal');
            doc.text(formatPrintCurrency(dynamicTotals.totalDeduction), valX, sumY, { align: 'right' });

            // Single underline under Deductions
            doc.setLineWidth(0.25);
            doc.line(labelX, sumY + 1.2, valX, sumY + 1.2);

            if (includeEpfEtf && dynamicTotals.epfEmployeeDeduction > 0) {
                sumY += SL;
                doc.setFont('helvetica', 'bold');
                doc.text(`EPF (${epfRateForEmployee}%)`, labelX, sumY);
                doc.setFont('helvetica', 'normal');
                doc.text(`-${formatPrintCurrency(dynamicTotals.epfEmployeeDeduction)}`, valX, sumY, { align: 'right' });
                doc.line(labelX, sumY + 1.2, valX, sumY + 1.2);
            }

            sumY += SL + 0.5;
            doc.setFont('helvetica', 'bold');
            doc.text('Net Salary', labelX, sumY);
            doc.text(formatPrintCurrency(dynamicTotals.netSalary), valX, sumY, { align: 'right' });

            // Double underline under Net Salary
            doc.setLineWidth(0.25);
            doc.line(labelX, sumY + 1.2, valX, sumY + 1.2);
            doc.line(labelX, sumY + 1.8, valX, sumY + 1.8);

            if (mode === 'print') {
                printPdfDocument(doc, `Payment_Sheet_${empName.replace(/\s+/g, '_')}_${startDate}.pdf`);
                toast.dismiss('pdf-toast');
                return;
            }
            doc.save(`Payment_Sheet_${empName.replace(/\s+/g, '_')}_${startDate}.pdf`);
            toast.dismiss('pdf-toast');
            toast.success('Official Payment Sheet PDF downloaded!');
        } catch (err) {
            console.error('PDF generation error:', err);
            toast.dismiss('pdf-toast');
            toast.error('Failed to export PDF: ' + err.message);
        }
    };

    return (
        <div className="min-h-screen bg-slate-50 p-3 sm:p-6 font-sans text-slate-900 w-full print:bg-white print:p-0">
            
            {/* PRISTINE EXECUTIVE PRINT CSS */}
            <style>{`
                @media print {
                    @page {
                        size: A4 portrait;
                        margin: 5mm 6mm 5mm 6mm;
                    }
                    html, body {
                        background: #ffffff !important;
                        color: #000000 !important;
                        font-family: Arial, "Helvetica Neue", Helvetica, sans-serif !important;
                        -webkit-print-color-adjust: exact !important;
                        print-color-adjust: exact !important;
                        width: 100% !important;
                        height: auto !important;
                        min-height: auto !important;
                        overflow: visible !important;
                        overflow-y: visible !important;
                        margin: 0 !important;
                        padding: 0 !important;
                    }
                    /* Hide App Navigation, Top Bars, Shortcuts */
                    .print\\:hidden, header, nav, .keyboard-shortcuts-bar, aside, #main-header, #tabs-bar {
                        display: none !important;
                    }
                    /* Neutralize App Layout fixed-height scrolling containers */
                    main, #main-content, div.h-screen, div.overflow-hidden, div[class*="overflow-y-auto"], div[class*="overflow-x-auto"] {
                        height: auto !important;
                        min-height: auto !important;
                        max-height: none !important;
                        overflow: visible !important;
                        overflow-y: visible !important;
                        overflow-x: visible !important;
                        padding: 0 !important;
                        margin: 0 !important;
                        border: none !important;
                        box-shadow: none !important;
                    }
                    /* ELIMINATE ALL SCROLLBARS FROM PRINT OUT */
                    ::-webkit-scrollbar {
                        display: none !important;
                        width: 0 !important;
                        height: 0 !important;
                    }
                    * {
                        scrollbar-width: none !important;
                        -ms-overflow-style: none !important;
                    }
                    .sheet-print-container {
                        max-width: 100% !important;
                        width: 100% !important;
                        border: none !important;
                        padding: 0 !important;
                        margin: 0 !important;
                        box-shadow: none !important;
                        overflow: visible !important;
                    }
                    body.payslip-modal-open .sheet-print-container {
                        display: none !important;
                    }
                    .print-hide-input {
                        display: none !important;
                    }
                    .print-show-text {
                        display: block !important;
                    }
                    .print-show-inline {
                        display: inline-block !important;
                    }
                    .bg-\\[\\#BAC8E8\\] {
                        background-color: #BAC8E8 !important;
                    }
                    .bg-\\[\\#D9D9D9\\] {
                        background-color: #D9D9D9 !important;
                    }
                    .bg-\\[\\#FFF2CC\\] {
                        background-color: #FFF2CC !important;
                    }
                    .bg-\\[\\#E2EFDA\\] {
                        background-color: #E2EFDA !important;
                    }
                    .bg-\\[\\#FCE8E6\\] {
                        background-color: #FCE8E6 !important;
                    }
                    .text-\\[\\#C00000\\] {
                        color: #C00000 !important;
                    }
                    .overflow-x-auto, div:has(> table) {
                        overflow: visible !important;
                        overflow-y: visible !important;
                        max-height: none !important;
                        border: none !important;
                    }
                    table {
                        border-collapse: collapse !important;
                        width: 100% !important;
                        margin-bottom: 1.5mm !important;
                    }
                    thead {
                        display: table-header-group !important;
                    }
                    tbody {
                        display: table-row-group !important;
                    }
                    th, td {
                        border: 1px solid #000000 !important;
                        padding: 1px 2px !important;
                        font-size: 8px !important;
                        line-height: 1.15 !important;
                    }
                    tr {
                        page-break-inside: avoid !important;
                        break-inside: avoid !important;
                    }
                    .signature-section {
                        display: block !important;
                        page-break-inside: avoid !important;
                        break-inside: avoid !important;
                        margin-top: 2.5mm !important;
                        padding-top: 2mm !important;
                    }
                }
            `}</style>

            {/* Compact header: index.css forces 16px on all inputs (iOS zoom guard); on desktop the paysheet header uses smaller inputs */}
            <style>{`
                /* Sticky table header: the page scrolls inside #main-content, whose padding (p-3 / sm:p-4 / lg:p-6)
                   made a top:0 sticky header stop that far down, so rows showed above it. Pull it up by the same amount. */
                #paysheet-grid thead,
                #paysheet-grid thead th {
                    top: -12px !important;
                }
                @media (min-width: 640px) {
                    #paysheet-grid thead,
                    #paysheet-grid thead th {
                        top: -16px !important;
                    }
                }
                @media (min-width: 1024px) {
                    #paysheet-grid thead,
                    #paysheet-grid thead th {
                        top: -24px !important;
                    }
                }
                @media (min-width: 768px) {
                    .paysheet-compact input[type="text"],
                    .paysheet-compact input[type="date"] {
                        font-size: 13px !important;
                    }
                    .paysheet-compact .paysheet-emp-search input[type="text"] {
                        font-size: 16px !important;
                    }
                }
            `}</style>

            {/* TOP EXECUTIVE APP BAR (Screen Only - Fills Full Screen Width) */}
            <div className="w-full mb-2 print:hidden">
                <div className="bg-white border border-slate-200/90 rounded-lg px-3 py-1 shadow-xs mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <h1 className="text-sm sm:text-[15px] font-bold text-slate-900 tracking-tight leading-tight">
                        Employee Payment Record Sheet
                    </h1>

                    {/* Keyboard Navigation Shortcuts (Screen Only) */}
                    <div className="hidden lg:flex items-center gap-2 flex-wrap text-[10px] text-slate-600">
                        <span className="font-bold text-slate-800 flex items-center gap-1">
                            <Keyboard size={12} className="text-indigo-600" />
                            Shortcuts:
                        </span>
                        <span><kbd className="bg-white border border-slate-300 px-1 rounded font-mono font-semibold text-[9px]">Enter</kbd> Down</span>
                        <span><kbd className="bg-white border border-slate-300 px-1 rounded font-mono font-semibold text-[9px]">Tab</kbd> Next</span>
                        <span><kbd className="bg-white border border-slate-300 px-1 rounded font-mono font-semibold text-[9px]">Space</kbd> Tick</span>
                        <span><kbd className="bg-white border border-slate-300 px-1 rounded font-mono font-semibold text-[9px]">Ctrl+S</kbd> Save</span>
                        <span><kbd className="bg-white border border-slate-300 px-1 rounded font-mono font-semibold text-[9px]">Ctrl+P</kbd> Print</span>
                    </div>

                </div>

                {/* Streamlined Action Control Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                    {/* Left Workflow Buttons */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        <button
                            onClick={() => navigate('/hr/daily-manual-attendance')}
                            className="px-2.5 py-[3px] text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg shadow-xs hover:bg-slate-50 hover:border-slate-400 flex items-center gap-1.5 transition cursor-pointer"
                        >
                            <ArrowLeft size={13} className="text-slate-500" />
                            Daily Attendance Grid
                        </button>
                        
                        <button
                            onClick={() => setIsPoliciesModalOpen(true)}
                            className="px-2.5 py-[3px] text-xs font-semibold bg-white border border-slate-300 text-slate-800 rounded-lg shadow-xs hover:bg-slate-50 hover:border-slate-400 flex items-center gap-1.5 transition cursor-pointer"
                            title="Configure Late Arrival rules, grace cover hours, absent cuts and EPF/ETF rates"
                        >
                            <Sliders size={13} className="text-slate-600" />
                            Salary Policies
                        </button>

                        <button
                            onClick={handleFillAllDays}
                            disabled={!selectedEmployeeId || !isEmployeeActive}
                            className="px-2.5 py-[3px] text-xs font-semibold bg-white border border-slate-300 text-slate-800 rounded-lg shadow-xs hover:bg-slate-50 hover:border-slate-400 flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            title="Auto-tick all days with default shift hours & apply policies"
                        >
                            <CheckCheck size={13} className="text-slate-600" />
                            Fill Shift Hours
                        </button>

                        <button
                            onClick={() => setIsPayslipModalOpen(true)}
                            className="px-3 py-[3px] text-xs font-semibold bg-[#131943] hover:bg-[#1a2259] text-white rounded-lg shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                            title="View and download modern executive salary slip"
                        >
                            <FileText size={13} className="text-emerald-400" />
                            Salary Slip
                        </button>

                        <button
                            onClick={handleOpenPayModal}
                            disabled={!selectedEmployeeId || !isEmployeeActive || saveMutation.isPending}
                            className="px-3.5 py-[3px] text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg shadow-xs flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            title={isEmployeeActive ? "Pay salary to employee and settle current pay cycle" : "Employee is inactive - Salary payment locked"}
                        >
                            <Wallet size={13} className="text-white" />
                            Pay Salary (වැටුප් ගෙවීම)
                        </button>

                        {/* v105 (Dilum): the old Record Advance button is back as "Leave Day Advance" (a normal daily advance) */}
                        <button
                            onClick={() => setIsAdvanceModalOpen(true)}
                            disabled={!selectedEmployeeId || !isEmployeeActive}
                            className="px-3 py-[3px] text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg shadow-xs flex items-center gap-1.5 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            title={isEmployeeActive ? "Add a normal advance for a day (e.g. a leave day). Saved days are locked." : "Employee is inactive - Advances locked"}
                        >
                            <Plus size={13} className="text-white" />
                            Leave Day Advance
                        </button>
                    </div>

                    {/* Right Output & Print Controls */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        {renderTimeFormatToggle()}
                        {/* v99 (Dilum): Header / Letterhead toggle button removed; print always has the company header */}

                        <button
                            type="button"
                            onClick={() => setIsPrintPreviewOpen(true)}
                            className="px-3 py-[3px] text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800 border border-indigo-200 rounded-lg shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                            title="Open official paper print preview matching GLX physical paysheet"
                        >
                            <Eye size={13} className="text-indigo-600 dark:text-indigo-400" />
                            Print Preview
                        </button>

                        <button
                            type="button"
                            onClick={handleDownloadOfficialPdf}
                            className="px-2.5 py-[3px] text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                        >
                            <Download size={13} className="text-slate-600" />
                            PDF
                        </button>

                        <button
                            type="button"
                            onClick={handlePrint}
                            className="px-3 py-[3px] text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                        >
                            <Printer size={13} />
                            Print
                        </button>

                        <button
                            onClick={() => refetch()}
                            disabled={Boolean(isFetching)}
                            className="p-[3px] text-xs bg-white border border-slate-300 rounded-lg shadow-xs hover:bg-slate-50 text-slate-700 transition cursor-pointer"
                            title="Reload sheet"
                        >
                            <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} />
                        </button>
                    </div>
                </div>
            </div>

            {/* Last Settlement & Reset Banner */}
            {sheetData?.lastSalarySettlementDateString && (
                <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-xl px-4 py-2.5 mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-200 shadow-2xs">
                    <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0 animate-pulse"></span>
                        <span>
                            <strong>Last Paid Date (පසුගිය වැටුප් ගෙවූ දිනය):</strong> {sheetData.lastSalarySettlementDateString}
                        </span>
                        <span className="text-slate-300 dark:text-slate-600 hidden sm:inline">•</span>
                        <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                            ඊළඟ දින සිට නව චක්‍රය 0 සිට ආරම්භ වී ඇත (Current cycle calculates from 0)
                        </span>
                    </div>

                    <div className="flex items-center gap-3">
                        {sheetData.unsettledTotals && (
                            <div className="flex items-center gap-2 font-mono">
                                <span className="text-slate-500 dark:text-slate-400 text-[11px]">Unsettled Net Salary:</span>
                                <span className="text-emerald-700 dark:text-emerald-300 font-bold text-sm">
                                    Rs. {Math.round(sheetData.unsettledTotals.netSalary).toLocaleString()}
                                </span>
                            </div>
                        )}
                        <button
                            type="button"
                            onClick={handleUndoLastPayment}
                            disabled={undoPaymentMutation.isPending || !sheetData?.lastSalaryPaymentId}
                            title="Cancel the last salary payment so those days become unpaid again"
                            className="px-2.5 py-1 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 rounded-lg font-bold text-xs transition shadow-2xs cursor-pointer disabled:opacity-40"
                        >
                            {undoPaymentMutation.isPending ? 'Undoing...' : 'Undo Last Payment'}
                        </button>
                        <button
                            type="button"
                            onClick={handleOpenPayModal}
                            className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs flex items-center gap-1 transition shadow-2xs cursor-pointer"
                        >
                            <Wallet size={12} />
                            Pay Ongoing Salary
                        </button>
                    </div>
                </div>
            )}

            {/* SPREADSHEET PAGE CANVAS (Interactive on-screen spreadsheet - Fills Full Screen Width) */}
            <div ref={sheetPrintRef} className="sheet-print-container w-full bg-white border border-slate-200/90 rounded-xl p-2 sm:p-2.5 shadow-xs print:hidden">
                
                {/* Optional Company Letterhead Banner (Print Only) */}
                {!hideHeaderForLetterhead && (
                    <div className="hidden print:block mb-2 pb-2 border-b-2 border-black">
                        <div className="flex justify-between items-center">
                            <div>
                                <h1 className="text-lg font-black tracking-wider uppercase text-black font-sans leading-tight">
                                    {systemSettings.companyName || 'GLX INDUSTRIES'}
                                </h1>
                                <p className="text-[9px] font-semibold text-gray-700 tracking-wide uppercase mt-0.5">
                                    {systemSettings.companyAddress || 'High-Quality Manufacturing & Vehicle Body Engineering'}
                                </p>
                            </div>
                            <div className="text-right text-[8.5px] font-mono text-gray-800 space-y-0.5">
                                <p>Tel: {systemSettings.companyPhone || '+94 11 234 5678'}</p>
                                <p>Email: {systemSettings.companyEmail || 'info@glx.lk'}</p>
                            </div>
                        </div>
                    </div>
                )}

                {/* DEDICATED EXECUTIVE PRINT SUMMARY BLOCK (Print Only) */}
                <div className="hidden print:block mb-2.5">
                    {/* Title & Payroll No Header */}
                    <div className="flex justify-between items-center bg-gray-100 border border-black px-2.5 py-1 mb-2">
                        <span className="text-[11.5px] font-black uppercase tracking-widest text-black">
                            EMPLOYEE PAYMENT RECORD SHEET
                        </span>
                        <div className="text-[10px] font-mono font-bold text-black flex items-center gap-1.5">
                            <span className="uppercase text-gray-700">Payroll No:</span>
                            <span className="font-extrabold text-[11px] bg-white px-2 py-0.5 border border-black">
                                {currentEmployee.payrollNumber || 'EMP-13'}
                            </span>
                        </div>
                    </div>

                    {/* Structured 2-Column Summary Cards with Clean Corporate Borders */}
                    <div className="grid grid-cols-2 gap-2 text-[9.5px]">
                        {/* Left Column: Employee & Shift Parameters */}
                        <table className="w-full border border-black border-collapse text-[9px]">
                            <tbody>
                                <tr className="border-b border-black">
                                    <td className="bg-[#BAC8E8]/40 font-bold px-2 py-1 w-32 border-r border-black uppercase text-gray-800">Employee Name</td>
                                    <td className="px-2 py-1 font-bold text-black text-[10px]">{employeeFullName}</td>
                                </tr>
                                <tr className="border-b border-black">
                                    <td className="bg-[#BAC8E8]/40 font-bold px-2 py-1 border-r border-black uppercase text-gray-800">Hourly Wage Rate</td>
                                    <td className="px-2 py-1 font-mono font-bold text-black">Rs. {Number(effectiveHourlyRate).toFixed(2)} / Hr</td>
                                </tr>
                                <tr className="border-b border-black">
                                    <td className="bg-[#BAC8E8]/40 font-bold px-2 py-1 border-r border-black uppercase text-gray-800">Pay Period</td>
                                    <td className="px-2 py-1 font-mono font-semibold">{startDate} &nbsp;to&nbsp; {endDate}</td>
                                </tr>
                                <tr>
                                    <td className="bg-[#BAC8E8]/40 font-bold px-2 py-1 border-r border-black uppercase text-gray-800">Standard Shift</td>
                                    <td className="px-2 py-1 font-mono">{onTime} - {offTime}</td>
                                </tr>
                            </tbody>
                        </table>

                        {/* Right Column: Attendance & Compensation Totals */}
                        <table className="w-full border border-black border-collapse text-[9px]">
                            <tbody>
                                <tr className="border-b border-black">
                                    <td className="bg-[#BAC8E8]/40 font-bold px-2 py-1 w-36 border-r border-black uppercase text-gray-800">Days / Hours Worked</td>
                                    <td className="px-2 py-1 font-mono font-bold text-black">
                                        {dynamicTotals.totalDays} Days &nbsp;|&nbsp; {dynamicTotals.totalHoursText}
                                        <span className="text-[8px] font-normal text-gray-600 ml-1">({dynamicTotals.totalLeave} Off)</span>
                                    </td>
                                </tr>
                                <tr className="border-b border-black">
                                    <td className="bg-[#BAC8E8]/40 font-bold px-2 py-1 border-r border-black uppercase text-gray-800">Gross Earnings</td>
                                    <td className="px-2 py-1 font-mono font-bold text-right text-black">Rs. {Number(dynamicTotals.totalSalary).toLocaleString()}</td>
                                </tr>
                                <tr className="border-b border-black">
                                    <td className="bg-[#BAC8E8]/40 font-bold px-2 py-1 border-r border-black uppercase text-gray-800">Advance & Deductions</td>
                                    <td className="px-2 py-1 font-mono text-right font-bold text-black">
                                        - Rs. {(Number(dynamicTotals.totalAdvance) + Number(dynamicTotals.totalSalaryAdvance || 0) + Math.abs(Number(dynamicTotals.totalDeduction) < 0 ? Number(dynamicTotals.totalDeduction) : 0)).toLocaleString()}
                                    </td>
                                </tr>
                                <tr className="bg-[#BAC8E8] font-bold">
                                    <td className="font-extrabold px-2 py-1 border-r border-black uppercase text-black text-[10px]">NET SALARY PAYABLE</td>
                                    <td className="px-2 py-1 font-mono font-black text-right text-black text-[11.5px]">
                                        Rs. {Number(dynamicTotals.netSalary).toLocaleString()}
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Screen Only: Ultra-Modern Executive Parameters Deck */}
                <div className="paysheet-compact print:hidden space-y-1.5 mb-1.5">
                    {/* 1. Employee Selection & Status Card (Clean Modern Light Surface) */}
                    <div className="bg-white border border-slate-200/90 rounded-lg px-2 py-1.5 shadow-2xs text-slate-900">
                        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2">
                            {/* Employee Profile & Autocomplete */}
                            <div className="flex items-center gap-2.5 flex-1 min-w-0">
                                <div className="w-7 h-7 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 flex items-center justify-center font-black text-[11px] shadow-2xs shrink-0">
                                    {employeeFullName ? employeeFullName.slice(0, 2).toUpperCase() : 'EMP'}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                                        <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.2 rounded-full ${
                                            selectedEmployeeId 
                                                ? 'text-indigo-700 bg-indigo-50 border border-indigo-200/80' 
                                                : 'text-amber-700 bg-amber-50 border border-amber-200/80'
                                        }`}>
                                            {selectedEmployeeId ? 'Active Employee Record' : 'Select Employee'}
                                        </span>
                                        {currentEmployee.payrollNumber && (
                                            <span className="text-[9px] font-mono font-bold text-slate-700 bg-slate-100 px-1.5 py-0.2 rounded-full border border-slate-200">
                                                #{currentEmployee.payrollNumber}
                                            </span>
                                        )}
                                        {currentEmployee.designationId?.title && (
                                            <span className="text-[9px] text-slate-500 font-semibold truncate">
                                                · {currentEmployee.designationId.title}
                                            </span>
                                        )}
                                    </div>
                                    {/* Modern Clean Combobox Search */}
                                    <div className="flex items-stretch gap-1.5 flex-wrap">
                                    <div className="paysheet-emp-search flex-1 min-w-[300px] max-w-[640px] bg-white hover:bg-slate-50 focus-within:bg-white border border-slate-300 focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 rounded-lg px-2 py-0.5 transition">
                                        <EmployeeSearchCombobox
                                            employees={employees}
                                            selectedEmployeeId={selectedEmployeeId}
                                            onSelectEmployee={(empId) => { openEmployeeSheet(empId); }}
                                            employeeFullName={employeeFullName}
                                            onToggleStatus={handleToggleEmployeeStatus}
                                        />
                                    </div>
                                    {/* Separate Salary Date Range box (beside the shorter search bar) */}
                                    <div className="flex items-center gap-1.5 bg-emerald-50/70 border border-emerald-200 rounded-md px-1.5 py-0.5 shrink-0 min-h-[46px]">
                                        <div className="leading-tight">
                                            <div className="text-[8.5px] font-black uppercase tracking-wider text-emerald-700">Salary Date Range</div>
                                            <div className="text-[10px] font-bold text-slate-700 whitespace-nowrap">
                                                {!selectedEmployeeId
                                                    ? 'Select an employee'
                                                    : savedCycleDay && salaryCycle?.openCycle
                                                        ? <span className="font-mono">FROM {salaryCycle.openCycle.start} TO {salaryCycle.openCycle.end}</span>
                                                        : 'Not saved (normal month)'}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={openCycleModal}
                                            disabled={!selectedEmployeeId}
                                            className="text-[10px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md px-2 py-1 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
                                            title="Save this employee's salary start and end day. Selecting the employee will then open that range automatically."
                                        >
                                            <Calendar className="w-3 h-3" />
                                            {savedCycleDay ? 'Change Range' : 'Save Salary Date Range'}
                                        </button>
                                    </div>
                                    {/* Month picker, beside the Salary Date Range box: only for employees with a saved range (v89) */}
                                    {selectedEmployeeId && savedCycleDay && (
                                        <div className="flex items-center gap-0.5 bg-emerald-50/70 border border-emerald-200 rounded-md px-1.5 py-1 shrink-0 min-h-[46px]" title="Choose a month: opens this employee's saved salary range for that month (does not change the saved range)">
                                            <span className="text-[8.5px] font-black uppercase tracking-wider text-emerald-700 mr-0.5">Month</span>
                                            <button type="button" onClick={() => shiftRangeMonth(-1)} className="text-emerald-700 hover:bg-emerald-100 rounded px-1 text-sm font-black" aria-label="Previous month">‹</button>
                                            <input
                                                type="month"
                                                value={rangeMonthValue}
                                                onChange={(e) => openRangeMonth(e.target.value)}
                                                className="bg-white border border-emerald-300 rounded px-1 py-0.5 text-[11px] font-mono font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500 cursor-pointer"
                                                aria-label="Salary range month"
                                            />
                                            <button type="button" onClick={() => shiftRangeMonth(1)} className="text-emerald-700 hover:bg-emerald-100 rounded px-1 text-sm font-black" aria-label="Next month">›</button>
                                        </div>
                                    )}
                                    {/* Salary Advance (v91, Dilum): its own clear button right beside the Month box */}
                                    {selectedEmployeeId && savedCycleDay && (
                                        <div className="flex items-center min-h-[46px] shrink-0">
                                        <button
                                            type="button"
                                            onClick={openSalaryAdvanceModal}
                                            disabled={!isEmployeeActive}
                                            className="px-3 py-1 rounded-lg text-[11px] font-black uppercase tracking-wider text-white bg-violet-600 hover:bg-violet-700 shadow-xs transition flex items-center gap-1.5 whitespace-nowrap shrink-0 self-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                            title="Mark a salary advance the employee took for this salary range"
                                            aria-label="Salary Advance"
                                        >
                                            <Wallet size={14} />
                                            Salary Advance
                                        </button>
                                        </div>
                                    )}
                                    </div>
                                </div>
                            </div>

                            {/* Shift Rate Pill & Actions: on wide screens sits on the same line as the
                                Salary Advance button (bottom line of the employee box, 46px tall) so they line up */}
                            <div className="flex flex-wrap items-center gap-2 shrink-0 lg:self-end lg:min-h-[46px]">
                                <div className="bg-slate-50 border border-slate-200/90 rounded-lg px-2 py-0.5 flex items-center gap-1.5">
                                    <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Wage / Hr</span>
                                    <div className="flex items-center justify-center gap-1">
                                        <span className="text-[11px] text-emerald-600 font-bold">Rs.</span>
                                        <input
                                            type="text"
                                            inputMode="numeric"
                                            disabled={!selectedEmployeeId}
                                            value={effectiveHourlyRate}
                                            onChange={(e) => handleHourlyRateChange(e.target.value)}
                                            onFocus={handleCellSelectAll}
                                            className="bg-transparent text-slate-900 font-bold font-mono text-sm w-14 py-0 text-center outline-none focus:bg-white rounded border border-transparent focus:border-slate-300 disabled:opacity-40"
                                        />
                                    </div>
                                </div>

                                {/* v109 (Dilum): "Edit Sheet" unlocks the saved days (was removed in v103) */}
                                {isSheetLocked && closedSheet.closed && rows.some(r => !isPaidLocked(r, closedSheet)) && (
                                <button
                                    type="button"
                                    onClick={() => { setIsSheetLocked(false); toast.success('Saved days unlocked for editing. Click "Save Sheet" when done.'); }}
                                    disabled={!selectedEmployeeId || !isEmployeeActive}
                                    title="Saved days are locked. Click to edit them."
                                    className="px-3 py-1 rounded-lg text-[11px] font-black uppercase tracking-wider text-white bg-amber-500 hover:bg-amber-600 active:scale-98 shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                    <Lock size={14} />
                                    Edit Sheet
                                </button>
                                )}
                                <button
                                    type="button"
                                    onClick={handleSave}
                                    disabled={saveMutation.isPending || isLoading || !selectedEmployeeId || !isEmployeeActive}
                                    className="px-3 py-1 rounded-lg text-[11px] font-black uppercase tracking-wider text-white bg-emerald-600 hover:bg-emerald-700 active:scale-98 shadow-xs transition flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                    <Save size={14} className={saveMutation.isPending ? 'animate-spin' : ''} />
                                    {saveMutation.isPending ? 'Saving...' : 'Save Sheet'}
                                </button>
                            </div>
                        </div>
                    </div>

                    {!selectedEmployeeId ? (
                        <div className="bg-white border border-slate-200/90 rounded-2xl p-8 sm:p-12 text-center shadow-2xs my-3">
                            <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-3 border border-indigo-200/80">
                                <Users size={28} />
                            </div>
                            <h3 className="text-base font-bold text-slate-800 mb-1">
                                කරුණාකර සේවකයෙකු තෝරන්න (Please Select an Employee)
                            </h3>
                            <p className="text-xs text-slate-500 max-w-md mx-auto mb-4">
                                මැනුවල් පේ ෂීට් එක බැලීමට හෝ පැය සටහන් කිරීමට ඉහත ඇති Search කොටුවෙන් සේවකයෙකු තෝරන්න.
                            </p>
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-50 border border-amber-200 text-amber-800 rounded-full text-xs font-semibold">
                                💡 සේවකයෙකු තෝරාගත් පසු දින 31 ක පැමිණීමේ සටහන් පත්‍රිකාව විවෘත වේ.
                            </span>
                        </div>
                    ) : (
                        <>
                    {/* Inactive Employee Warning Banner */}
                    {!isEmployeeActive && (
                        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded-2xl p-4 mb-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0">
                                    <ShieldAlert size={22} />
                                </div>
                                <div>
                                    <h4 className="font-black text-rose-900 dark:text-rose-200 text-sm">
                                        INACTIVE EMPLOYEE — ACCOUNT FULLY LOCKED (අක්‍රිය සේවකයෙකි - ගිණුම සම්පූර්ණයෙන් අක්‍රියයි)
                                    </h4>
                                    <p className="text-xs text-rose-700 dark:text-rose-300 mt-0.5">
                                        මෙම සේවකයා අක්‍රිය (Inactive) කර ඇති බැවින් සියලුම දින, පැය, වැටුප් සහ අත්තිකාරම් ගණනය කිරීම් 0 ලෙස අගුලුලා ඇත. කිසිදු සංස්කරණයක් සිදු කළ නොහැක.
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={(e) => handleToggleEmployeeStatus(currentEmployee.id || selectedEmployeeId, 'inactive', e)}
                                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-xs shrink-0 cursor-pointer"
                            >
                                Activate Employee (සක්‍රීය කරන්න)
                            </button>
                        </div>
                    )}
                    {/* 2. Shift & Date Range Control Deck (Clean 3-tile grid) */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        {/* Tile A: Shift Hours (only changes days that are not locked) */}
                        <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1.5">
                            <div className="flex items-center justify-between gap-1 mb-0.5">
                                <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                    Shift Working Hours
                                </span>
                                {selectedEmployeeId && (
                                    <span className="flex items-center gap-1 text-[9px] font-bold whitespace-nowrap">
                                        {isSavingWorkTime ? (
                                            <span className="text-slate-400">Saving...</span>
                                        ) : workingTimeCustom ? (
                                            <>
                                                <span className="px-1.5 py-px rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300" title="This working time is saved for this employee and used every time">
                                                    Saved for this employee
                                                </span>
                                                {isEmployeeActive && (
                                                    <button
                                                        type="button"
                                                        onClick={resetWorkingTime}
                                                        className="text-indigo-600 dark:text-indigo-400 hover:underline"
                                                        title="Set this employee back to the default working time 08:00 - 18:00"
                                                    >
                                                        Reset to 08:00 - 18:00
                                                    </button>
                                                )}
                                            </>
                                        ) : null /* v99 (Dilum): "Default 08:00 - 18:00" chip removed; the time is on the Apply button */}
                                    </span>
                                )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                                <div className="flex items-center gap-1 flex-1 min-w-[110px]">
                                    <label className="text-[9px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">IN</label>
                                    <input
                                        ref={onTimeInputRef}
                                        type="text"
                                        inputMode="numeric"
                                        value={onTime}
                                        placeholder="08:00"
                                        maxLength={5}
                                        onChange={(e) => {
                                            const formatted = formatTimeAsYouType(e.target.value);
                                            setOnTime(formatted);
                                            if (formatted.length === 5 && /^([01]\d|2[0-3]):[0-5]\d$/.test(formatted)) {
                                                applyShiftWorkingHours(formatted, offTime, true);
                                            }
                                        }}
                                        onBlur={(e) => {
                                            const norm = normalizeTimeString(e.target.value, '08:00');
                                            applyShiftWorkingHours(norm, offTime, true);
                                        }}
                                        onFocus={handleCellSelectAll}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                const norm = normalizeTimeString(e.target.value, '08:00');
                                                applyShiftWorkingHours(norm, offTime, true);
                                                offTimeInputRef.current?.focus();
                                                offTimeInputRef.current?.select();
                                            }
                                        }}
                                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-xs font-mono font-bold text-slate-900 dark:text-white text-center outline-none focus:ring-1 focus:ring-indigo-500"
                                    />
                                </div>
                                <div className="flex items-center gap-1 flex-1 min-w-[110px]">
                                    <label className="text-[9px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">OUT</label>
                                    <input
                                        ref={offTimeInputRef}
                                        type="text"
                                        inputMode="numeric"
                                        value={offTime}
                                        placeholder="18:00"
                                        maxLength={5}
                                        onChange={(e) => {
                                            const formatted = formatTimeAsYouType(e.target.value);
                                            setOffTime(formatted);
                                            if (formatted.length === 5 && /^([01]\d|2[0-3]):[0-5]\d$/.test(formatted)) {
                                                applyShiftWorkingHours(onTime, formatted, true);
                                            }
                                        }}
                                        onBlur={(e) => {
                                            const norm = normalizeTimeString(e.target.value, '18:00');
                                            applyShiftWorkingHours(onTime, norm, true);
                                        }}
                                        onFocus={handleCellSelectAll}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                const norm = normalizeTimeString(e.target.value, '18:00');
                                                applyShiftWorkingHours(onTime, norm, true);
                                                focusGridCell(0, 1, 'next');
                                            }
                                        }}
                                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-xs font-mono font-bold text-slate-900 dark:text-white text-center outline-none focus:ring-1 focus:ring-indigo-500"
                                    />
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        applyShiftWorkingHours(onTime, offTime, true);
                                        toast.success(`Applied ${onTime} - ${offTime} to all rows`);
                                    }}
                                    className="w-full xl:w-auto shrink-0 whitespace-nowrap py-1 px-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-[10px] rounded-md transition-all flex items-center justify-center gap-1 shadow-sm"
                                    title="Set all table rows below to these shift hours"
                                >
                                    ⚡ Apply {onTime || '08:00'} - {offTime || '18:00'} to All Rows
                                </button>
                            </div>
                        </div>

                        {/* Tile B: Pay Period Date Range */}
                        <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1.5">
                            <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500 block mb-0.5">
                                Pay Period Range
                            </span>
                            {selectedEmployeeId && savedCycleDay ? (
                                /* v107 (Dilum): employees with a saved Salary Date Range: the pay period is fixed (cannot be
                                   adjusted here). Pick another month with the Month box beside the employee search. */
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <div className="flex items-center gap-1.5 flex-1 min-w-[200px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-0.5" title="Fixed by this employee's saved Salary Date Range. Use the Month box to see another month.">
                                        <Lock size={11} className="text-slate-400 shrink-0" />
                                        <span className="text-xs font-mono font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                                            FROM {startDate} TO {endDate}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            applyShiftWorkingHours(onTime, offTime);
                                            toast.success(`Applied ${onTime} - ${offTime} to ${startDate} – ${endDate}`);
                                        }}
                                        className="w-full xl:w-auto shrink-0 whitespace-nowrap py-1 px-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-[10px] rounded-md transition-all flex items-center justify-center gap-1 shadow-sm"
                                        title="Set all table rows below to these shift hours"
                                    >
                                        ⚡ Apply {onTime || '08:00'} - {offTime || '18:00'} to {startDate} – {endDate}
                                    </button>
                                    <span className="w-full text-[8.5px] text-slate-400 leading-tight">Set by the saved Salary Date Range · change month with the Month box</span>
                                </div>
                            ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                                <div className="flex items-center gap-1 flex-1 min-w-[130px]">
                                    <label className="text-[9px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">FROM</label>
                                    <input
                                        type="date"
                                        value={startDate}
                                        onChange={(e) => {
                                            const v = e.target.value;
                                            if (!isDateStr(v)) return; // half-typed date: keep the last full date
                                            const newEnd = endDate && v > endDate ? v : endDate; // never start after the end
                                            autoRangeRef.current = false; // picked by hand
                                            setStartDate(v);
                                            if (newEnd !== endDate) setEndDate(newEnd);
                                            setSearchParams({ employeeId: selectedEmployeeId, startDate: v, endDate: newEnd });
                                        }}
                                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-xs font-mono font-bold text-slate-900 dark:text-white outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                                    />
                                </div>
                                <div className="flex items-center gap-1 flex-1 min-w-[130px]">
                                    <label className="text-[9px] font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">TO</label>
                                    <input
                                        type="date"
                                        value={endDate}
                                        onChange={(e) => {
                                            const v = e.target.value;
                                            if (!isDateStr(v)) return; // half-typed date: keep the last full date
                                            const newStart = startDate && v < startDate ? v : startDate; // never end before the start
                                            autoRangeRef.current = false; // picked by hand
                                            setEndDate(v);
                                            if (newStart !== startDate) setStartDate(newStart);
                                            setSearchParams({ employeeId: selectedEmployeeId, startDate: newStart, endDate: v });
                                        }}
                                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-xs font-mono font-bold text-slate-900 dark:text-white outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                                    />
                                </div>
                                <button
                                    type="button"
                                    onClick={() => {
                                        applyShiftWorkingHours(onTime, offTime);
                                        toast.success(`Applied ${onTime} - ${offTime} to ${startDate} – ${endDate}`);
                                    }}
                                    className="w-full xl:w-auto shrink-0 whitespace-nowrap py-1 px-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-[10px] rounded-md transition-all flex items-center justify-center gap-1 shadow-sm"
                                    title="Set all table rows below to these shift hours"
                                >
                                    ⚡ Apply {onTime || '08:00'} - {offTime || '18:00'} to {startDate} – {endDate}
                                </button>
                            </div>
                            )}
                        </div>

                        {/* Tile C: Statutory (EPF / ETF). v102: clean layout, shows the EPF amounts */}
                        <div className={`border rounded-lg px-2 py-1.5 flex flex-col gap-1 transition ${includeEpfEtf ? 'bg-indigo-50/50 border-indigo-200 dark:bg-indigo-950/20 dark:border-indigo-900' : 'bg-slate-50 border-slate-200 dark:bg-slate-900/60 dark:border-slate-800'}`}>
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500">
                                    Statutory · EPF / ETF
                                </span>
                                <label className="flex items-center gap-1.5 cursor-pointer select-none" title="Deduct the employee's EPF from this salary">
                                    <span className={`text-[10px] font-bold ${includeEpfEtf ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-500'}`}>
                                        {includeEpfEtf ? 'EPF deducted' : 'EPF not deducted'}
                                    </span>
                                    <input
                                        type="checkbox"
                                        checked={includeEpfEtf}
                                        onChange={(e) => setIncludeEpfEtf(e.target.checked)}
                                        className="sr-only peer"
                                        aria-label={`EPF / ETF (${epfRateForEmployee}%)`}
                                    />
                                    <span className="relative w-7 h-4 rounded-full bg-slate-300 dark:bg-slate-700 peer-checked:bg-indigo-600 transition after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:w-3 after:h-3 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-3 peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-400" />
                                </label>
                            </div>
                            <div className="grid grid-cols-3 gap-1">
                                {[
                                    { label: `Employee EPF ${epfRateForEmployee}%`, value: dynamicTotals.epfEmployeeDeduction, cut: true },
                                    { label: `Employer EPF ${epfEmployerRate}%`, value: dynamicTotals.epfEmployerContribution },
                                    { label: `ETF ${etfEmployerRate}%`, value: dynamicTotals.etfEmployerContribution }
                                ].map(item => (
                                    <div key={item.label} className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 leading-tight min-w-0">
                                        <span className="block text-[8.5px] font-bold uppercase tracking-wide text-slate-400 truncate">{item.label}</span>
                                        <span className={`block text-[11px] font-black font-mono truncate ${!includeEpfEtf ? 'text-slate-300 dark:text-slate-600' : item.cut ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-200'}`}>
                                            {includeEpfEtf ? `${item.cut ? '-' : ''}Rs. ${Number(item.value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-'}
                                        </span>
                                    </div>
                                ))}
                            </div>
                            <span className="text-[8.5px] text-slate-400 leading-tight">
                                {includeEpfEtf
                                    ? `On Basic Salary Rs. ${Number(dynamicTotals.basicSalary || 0).toLocaleString()} · only Employee EPF is taken off the salary`
                                    : 'Turn on to take EPF off this salary'}
                            </span>
                        </div>
                    </div>

                    {/* 3. Live Financial KPI Metric Strip */}
                    <div className={`grid grid-cols-2 sm:grid-cols-4 ${includeEpfEtf ? 'lg:grid-cols-8' : 'lg:grid-cols-7'} gap-1.5`}>
                        <div className="bg-slate-50 dark:bg-slate-900 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-center leading-tight">
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Days Worked</span>
                            <span className="text-sm font-black font-mono block text-slate-900 dark:text-white">{dynamicTotals.totalDays}</span>
                            <span className="text-[8.5px] text-slate-400 block">({dynamicTotals.totalLeave} Off)</span>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-900 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-center leading-tight">
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Total Hours</span>
                            <span className="text-sm font-black font-mono block text-indigo-600 dark:text-indigo-400">{dynamicTotals.totalHoursText}</span>
                            <span className="text-[8.5px] text-slate-400 block">worked</span>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-900 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-center leading-tight">
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Gross Earnings</span>
                            <span className="text-sm font-black font-mono block text-slate-900 dark:text-white">Rs. {Math.round(dynamicTotals.totalSalary).toLocaleString()}</span>
                            <span className="text-[8.5px] text-slate-400 block">
                                Basic: Rs. {Math.round(dynamicTotals.basicSalary).toLocaleString()} {dynamicTotals.otCommission > 0 ? `| OT: Rs. ${Math.round(dynamicTotals.otCommission).toLocaleString()}` : ''}
                            </span>
                        </div>
                        <div className="bg-slate-50 dark:bg-slate-900 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-center leading-tight">
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Advance Taken</span>
                            <span className="text-sm font-black font-mono block text-amber-600 dark:text-amber-400">Rs. {Math.round(dynamicTotals.totalAdvance).toLocaleString()}</span>
                            <span className="text-[8.5px] text-slate-400 block">deducted</span>
                        </div>
                        {/* Salary Advance (v91): advances saved for this salary range, taken off the net */}
                        <div
                            className="bg-violet-50/70 dark:bg-slate-900 px-2 py-1 rounded-lg border border-violet-200 dark:border-slate-800 text-center leading-tight"
                            title="Salary advances of this salary range (add or view them with the Salary Advance button)"
                        >
                            <span className="text-[9px] font-bold text-violet-500 uppercase tracking-wider block">Salary Advance</span>
                            <span className="text-sm font-black font-mono block text-violet-700 dark:text-violet-300">Rs. {Math.round(dynamicTotals.totalSalaryAdvance || 0).toLocaleString()}</span>
                            <span className="text-[8.5px] text-slate-400 block">
                                {rangeSalaryAdvances.filter(a => !a.isDeducted).length > 0
                                    ? `${rangeSalaryAdvances.filter(a => !a.isDeducted).length} taken · deducted`
                                    : 'none taken'}
                            </span>
                        </div>
                        {/* Deductions: sum of the Deduction column (late / early / absent cuts are negative, manual additions positive) */}
                        <div className="bg-slate-50 dark:bg-slate-900 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-center leading-tight">
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Deductions</span>
                            <span className={`text-sm font-black font-mono block ${
                                Number(dynamicTotals.totalDeduction) < 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : Number(dynamicTotals.totalDeduction) > 0
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-slate-900 dark:text-white'
                            }`}>
                                {Number(dynamicTotals.totalDeduction) < 0 ? '-' : Number(dynamicTotals.totalDeduction) > 0 ? '+' : ''}Rs. {Math.abs(Math.round(Number(dynamicTotals.totalDeduction) || 0)).toLocaleString()}
                            </span>
                            <span className="text-[8.5px] text-slate-400 block">
                                {Number(dynamicTotals.totalDeduction) > 0 ? 'added' : 'late / early / absent'}
                            </span>
                        </div>
                        {includeEpfEtf && (
                            <div className="bg-slate-50 dark:bg-slate-900 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-center leading-tight">
                                <span className="text-[9px] font-bold text-rose-500 uppercase tracking-wider block">EPF ({epfRateForEmployee}%)</span>
                                <span className="text-sm font-black font-mono block text-rose-600">-Rs. {Math.round(dynamicTotals.epfEmployeeDeduction).toLocaleString()}</span>
                                <span className="text-[8.5px] text-slate-400 block">statutory</span>
                            </div>
                        )}
                        <div className={`bg-gradient-to-br from-emerald-500/10 to-teal-500/10 dark:from-emerald-950/40 dark:to-teal-950/40 border border-emerald-300 dark:border-emerald-800 px-2 py-1 rounded-lg text-center leading-tight ${includeEpfEtf ? 'col-span-2 sm:col-span-1' : ''}`}>
                            <span className="text-[9px] font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300 block">Net Payable</span>
                            <span className="text-sm sm:text-base font-black font-mono text-emerald-700 dark:text-emerald-400 block">
                                Rs. {Math.round(dynamicTotals.netSalary).toLocaleString()}
                            </span>
                            <span className="text-[8.5px] text-emerald-700/80 font-bold block">Take home</span>
                        </div>
                    </div>
                    </>
                    )}
                </div>

                {selectedEmployeeId && (
                <>

                {/* 3. Detailed Table Grid (Colors Matching Screenshot Exactly) */}
                {isLoading ? (
                    <div className="py-20 text-center text-gray-500">
                        <RefreshCw size={24} className="animate-spin text-blue-600 mx-auto mb-2" />
                        <p className="font-semibold text-xs">Loading sheet rows...</p>
                    </div>
                ) : (
                    <>
                    {/* No inner vertical scroll: all days show at full height and the page scrolls (header row stays sticky). Sideways scroll only on narrow screens. The table's no-sticky-height class opts out of index.css's global max-height table rule. */}
                    <div className="overflow-x-auto lg:overflow-visible border border-slate-200 rounded-2xl shadow-xs mb-3 relative">
                        <table id="paysheet-grid" className="no-sticky-height w-full border-collapse text-xs font-sans">
                            <thead className="sticky top-0 z-20 bg-slate-100 shadow-xs border-b border-slate-300 select-none">
                                <tr className="border-b border-slate-300 font-black text-slate-800 text-center text-[12px] uppercase tracking-wider">
                                    <th className="sticky top-0 z-20 bg-slate-100 border-r border-slate-200 py-2.5 px-1.5 w-12 text-slate-800">
                                        <button
                                            type="button"
                                            onClick={handleFillAllDays}
                                            className="text-[10px] text-indigo-600 underline font-bold print-hide-input hover:text-indigo-800 cursor-pointer"
                                            title="Click to check all days & apply policies"
                                        >
                                            TICK
                                        </button>
                                        <span className="hidden print:inline font-bold text-black">TICK</span>
                                    </th>
                                    <th className="sticky top-0 z-20 bg-slate-100 border-r border-slate-200 py-2.5 px-2 w-16 text-slate-800">DATE</th>
                                    <th className="sticky top-0 z-20 bg-slate-100 border-r border-slate-200 py-2.5 px-2 w-28 text-slate-800">DAY</th>
                                    <th className="sticky top-0 z-20 bg-slate-100 border-r border-slate-200 py-2.5 px-1 w-24 text-slate-800">IN</th>
                                    <th className="sticky top-0 z-20 bg-slate-100 border-r border-slate-200 py-2.5 px-1 w-24 text-slate-800">OUT</th>
                                    <th className="sticky top-0 z-20 bg-slate-100 border-r border-slate-200 py-2.5 px-2 w-20 text-slate-800">HOURS</th>
                                    <th className="sticky top-0 z-20 bg-slate-100 border-r border-slate-200 py-2.5 px-2 w-28 text-right text-slate-800">DAY SALARY</th>
                                    <th className="sticky top-0 z-20 bg-slate-100 border-r border-slate-200 py-2.5 px-2 w-24 text-right text-slate-800">ADVANCE</th>
                                    <th className="sticky top-0 z-20 bg-slate-100 border-r border-slate-200 py-2.5 px-2 w-24 text-right text-slate-800">DEDUCTION</th>
                                    <th className="sticky top-0 z-20 bg-slate-100 py-2.5 px-2 text-left w-36 text-slate-800">REASON</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((row, idx) => (
                                    <tr 
                                        key={row.date || idx} 
                                        className={`border-b border-slate-100 dark:border-slate-800/80 print:border-black transition-colors ${
                                            !isEmployeeActive 
                                                ? 'bg-slate-100/60 dark:bg-slate-900/60 opacity-60 cursor-not-allowed select-none' 
                                                : lockedFor(row, isSheetLocked, closedSheet)
                                                    ? 'bg-amber-50/50 dark:bg-amber-950/20'
                                                : !row.isTicked 
                                                    ? 'opacity-80' 
                                                    : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
                                        }`}
                                        title={lockedFor(row, isSheetLocked, closedSheet) ? 'Saved day - locked. Click "Edit Sheet" to change it.' : undefined}
                                    >
                                        {/* 1. TICK (Checkbox) */}
                                        <td className="border-r border-slate-200 dark:border-slate-800 print:border-black bg-amber-50/40 dark:bg-amber-950/20 print:bg-[#FFF2CC] text-center p-1">
                                            <input
                                                type="checkbox"
                                                disabled={lockedFor(row, isSheetLocked, closedSheet) || !isEmployeeActive}
                                                checked={isEmployeeActive && Boolean(row.isTicked)}
                                                onChange={(e) => {
                                                    if (!isEmployeeActive) return;
                                                    handleRowChange(idx, 'isTicked', e.target.checked);
                                                    if (e.target.checked && !isRowLocked(row)) focusCellDirect(idx, 1); // ticked -> type IN time
                                                }}
                                                data-grid-cell="true"
                                                data-row={idx}
                                                data-col={0}
                                                onKeyDown={(e) => isEmployeeActive && handleCellKeyDown(e, idx, 0)}
                                                className={`w-4 h-4 rounded transition print-hide-input ${
                                                    isEmployeeActive 
                                                        ? 'cursor-pointer accent-emerald-600 focus:ring-2 focus:ring-emerald-500' 
                                                        : 'cursor-not-allowed bg-slate-200 text-slate-400'
                                                }`}
                                            />
                                            <span className="hidden print:inline font-bold text-black text-xs">
                                                {isEmployeeActive && row.isTicked ? '✓' : ''}
                                            </span>
                                        </td>

                                        {/* 2. DATE */}
                                        <td className={`border-r border-slate-200 dark:border-slate-800 print:border-black px-1.5 py-1 text-center font-bold font-mono text-[16px] print:text-xs ${
                                            row.day === 'SUNDAY' ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 print:bg-[#FCE8E6] print:text-[#C00000]' : 'bg-slate-50/70 dark:bg-slate-800/40 text-slate-800 dark:text-slate-200 print:bg-[#E2EFDA] print:text-black font-bold'
                                        }`}>
                                            <div className="flex items-center justify-center gap-1">
                                                <span>{row.date ? row.date.substring(5) : ''}</span>
                                                {isEmployeeActive && row.isSettled && (
                                                    <span className="text-[9px] px-1 py-0.5 rounded bg-emerald-600 text-white font-sans font-bold leading-none shrink-0" title="Salary already settled up to this date">
                                                        PAID
                                                    </span>
                                                )}
                                            </div>
                                        </td>

                                        {/* 3. DAY */}
                                        <td className={`border-r border-slate-200 dark:border-slate-800 print:border-black px-2 py-1 font-bold font-mono uppercase text-[15px] print:text-xs ${
                                            row.day === 'SUNDAY' ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 print:bg-[#FCE8E6] print:text-[#C00000]' : 'bg-slate-50/70 dark:bg-slate-800/40 text-slate-800 dark:text-slate-200 print:bg-[#E2EFDA] print:text-black'
                                        }`}>
                                            {row.day}
                                        </td>

                                        {/* 4. IN TIME */}
                                        <td className="border-r border-slate-200 dark:border-slate-800 print:border-black bg-emerald-50/30 dark:bg-emerald-950/20 print:bg-[#FFF2CC] p-1 text-center font-mono">
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                disabled={lockedFor(row, isSheetLocked, closedSheet) || !isEmployeeActive || !row.isTicked}
                                                value={isEmployeeActive && row.isTicked ? (row.inTime || onTime) : ''}
                                                placeholder={isEmployeeActive ? (onTime || '08:00') : '—'}
                                                maxLength={5}
                                                onChange={(e) => {
                                                    if (!isEmployeeActive) return;
                                                    const formatted = formatTimeAsYouType(e.target.value);
                                                    handleRowChange(idx, 'inTime', formatted);
                                                    if (isCompleteTime(formatted) && !isRowLocked(row)) focusCellDirect(idx, 2); // IN done -> OUT
                                                }}
                                                onBlur={(e) => {
                                                    if (!isEmployeeActive || !row.isTicked) return;
                                                    const formatted = normalizeTimeString(e.target.value, onTime);
                                                    handleRowChange(idx, 'inTime', formatted);
                                                }}
                                                onFocus={(e) => {
                                                    if (!isEmployeeActive) return;
                                                    if (!row.isTicked) {
                                                        handleRowChange(idx, 'isTicked', true);
                                                    }
                                                    handleCellSelectAll(e);
                                                }}
                                                onMouseUp={handleCellSelectAll}
                                                onClick={handleCellSelectAll}
                                                data-grid-cell="true"
                                                data-row={idx}
                                                data-col={1}
                                                onKeyDown={(e) => isEmployeeActive && handleCellKeyDown(e, idx, 1)}
                                                className={`w-full bg-transparent text-center focus:bg-white dark:focus:bg-slate-900 focus:ring-1 focus:ring-emerald-500 focus:outline-none px-1 py-0.5 rounded text-[16px] font-mono font-bold ${!isEmployeeActive ? 'text-slate-400 cursor-not-allowed' : row.isTicked ? 'text-slate-900 dark:text-white cursor-text' : 'text-slate-400 dark:text-slate-500'} print:text-black print:text-xs print-hide-input`}
                                            />
                                            <span className="hidden print:inline font-mono font-semibold text-black">
                                                {isEmployeeActive && row.isTicked ? (row.inTime || onTime) : ''}
                                            </span>
                                        </td>

                                        {/* 5. OUT TIME */}
                                        <td className="border-r border-slate-200 dark:border-slate-800 print:border-black bg-amber-50/30 dark:bg-amber-950/20 print:bg-[#FFF2CC] p-1 text-center font-mono">
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                disabled={lockedFor(row, isSheetLocked, closedSheet) || !isEmployeeActive || !row.isTicked}
                                                value={isEmployeeActive && row.isTicked ? (row.outTime || offTime) : ''}
                                                placeholder={isEmployeeActive ? (offTime || '18:00') : '—'}
                                                maxLength={5}
                                                onChange={(e) => {
                                                    if (!isEmployeeActive) return;
                                                    const formatted = formatTimeAsYouType(e.target.value);
                                                    handleRowChange(idx, 'outTime', formatted);
                                                    if (isCompleteTime(formatted) && !isRowLocked(row)) focusNextFillableRow(idx); // OUT done -> next day
                                                }}
                                                onBlur={(e) => {
                                                    if (!isEmployeeActive || !row.isTicked) return;
                                                    const formatted = normalizeTimeString(e.target.value, offTime);
                                                    handleRowChange(idx, 'outTime', formatted);
                                                }}
                                                onFocus={(e) => {
                                                    if (!isEmployeeActive) return;
                                                    if (!row.isTicked) {
                                                        handleRowChange(idx, 'isTicked', true);
                                                    }
                                                    handleCellSelectAll(e);
                                                }}
                                                onMouseUp={handleCellSelectAll}
                                                onClick={handleCellSelectAll}
                                                data-grid-cell="true"
                                                data-row={idx}
                                                data-col={2}
                                                onKeyDown={(e) => isEmployeeActive && handleCellKeyDown(e, idx, 2)}
                                                className={`w-full bg-transparent text-center focus:bg-white dark:focus:bg-slate-900 focus:ring-1 focus:ring-amber-500 focus:outline-none px-1 py-0.5 rounded text-[16px] font-mono font-bold ${!isEmployeeActive ? 'text-slate-400 cursor-not-allowed' : row.isTicked ? 'text-slate-900 dark:text-white cursor-text' : 'text-slate-400 dark:text-slate-500'} print:text-black print:text-xs print-hide-input`}
                                            />
                                            <span className="hidden print:inline font-mono font-semibold text-black">
                                                {isEmployeeActive && row.isTicked ? (row.outTime || offTime) : ''}
                                            </span>
                                        </td>

                                        {/* 6. HOURS (Locked / Read-Only Calculated) */}
                                        <td className="border-r border-slate-200 dark:border-slate-800 print:border-black bg-slate-50/50 dark:bg-slate-900/40 print:bg-[#E2EFDA] p-1 text-center font-mono select-none cursor-not-allowed" title="Hours are auto-calculated from IN and OUT times">
                                            <span className="block py-0.5 text-[16px] font-mono font-semibold text-slate-900 dark:text-white print:text-black print:text-xs">
                                                {isEmployeeActive && row.isTicked && row.hours > 0 ? formatHoursHM(row.hours) : ''}
                                            </span>
                                        </td>

                                        {/* 7. DAY SALARY (Locked / Read-Only Calculated) */}
                                        <td className="border-r border-slate-200 dark:border-slate-800 print:border-black bg-slate-50/50 dark:bg-slate-900/40 print:bg-[#E2EFDA] p-1 text-right font-mono select-none cursor-not-allowed" title="Day Salary is auto-calculated from Hours × Wage Rate">
                                            <span className="block py-0.5 px-1 text-[16px] font-mono font-bold text-emerald-700 dark:text-emerald-400 print:text-black print:text-xs">
                                                {isEmployeeActive && row.isTicked && row.daySalary > 0 ? Number(row.daySalary).toLocaleString() : ''}
                                            </span>
                                        </td>

                                        {/* 8. ADVANCE */}
                                        <td className="border-r border-slate-200 dark:border-slate-800 print:border-black bg-white dark:bg-slate-900 print:bg-[#FFF2CC] p-1 text-right font-mono">
                                            <input
                                                type="text"
                                                inputMode="numeric"
                                                disabled={lockedFor(row, isSheetLocked, closedSheet) || !isEmployeeActive}
                                                value={isEmployeeActive && row.advance > 0 ? row.advance : ''}
                                                placeholder=""
                                                onChange={(e) => isEmployeeActive && handleRowChange(idx, 'advance', e.target.value)}
                                                onFocus={handleCellSelectAll}
                                                onMouseUp={handleCellSelectAll}
                                                onClick={handleCellSelectAll}
                                                data-grid-cell="true"
                                                data-row={idx}
                                                data-col={5}
                                                onKeyDown={(e) => isEmployeeActive && handleCellKeyDown(e, idx, 5)}
                                                className={`w-full bg-transparent text-right focus:bg-white dark:focus:bg-slate-900 focus:ring-1 focus:ring-amber-500 focus:outline-none p-0 text-[16px] font-mono font-bold print-hide-input ${!isEmployeeActive ? 'text-slate-400 cursor-not-allowed' : 'text-amber-700 dark:text-amber-400'}`}
                                                title={isEmployeeActive ? "Type advance for this date" : "Locked for inactive employee"}
                                            />
                                            <span className="hidden print:inline font-mono font-bold text-black">
                                                {isEmployeeActive && row.advance > 0 ? Number(row.advance).toLocaleString() : ''}
                                            </span>
                                        </td>

                                        {/* 9. DEDUCTION */}
                                        <td className={`border-r border-slate-200 dark:border-slate-800 print:border-black print:bg-[#E2EFDA] p-1 text-right font-mono font-bold ${
                                            isEmployeeActive && (Number(row.deduction) < 0 || String(row.deduction).startsWith('-'))
                                                ? 'bg-rose-50/60 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                                                : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 print:text-black'
                                        }`}>
                                            <input
                                                type="text"
                                                inputMode="text"
                                                disabled={lockedFor(row, isSheetLocked, closedSheet) || !isEmployeeActive}
                                                value={isEmployeeActive && row.deduction !== undefined && row.deduction !== null && row.deduction !== 0 ? row.deduction : ''}
                                                placeholder=""
                                                onChange={(e) => isEmployeeActive && handleRowChange(idx, 'deduction', e.target.value)}
                                                onFocus={handleCellSelectAll}
                                                onMouseUp={handleCellSelectAll}
                                                onClick={handleCellSelectAll}
                                                onBlur={(e) => {
                                                    if (!isEmployeeActive) return;
                                                    let val = String(e.target.value).trim();
                                                    if (val === '' || val === '-' || val === '0') {
                                                        handleRowChange(idx, 'deduction', 0);
                                                        if (row.reason && (row.reason.startsWith('Late') || row.reason.startsWith('Early'))) {
                                                            handleRowChange(idx, 'reason', '');
                                                        }
                                                    } else {
                                                        const num = Number(val);
                                                        if (!isNaN(num)) {
                                                            handleRowChange(idx, 'deduction', num > 0 ? -num : num);
                                                        }
                                                    }
                                                }}
                                                data-grid-cell="true"
                                                data-row={idx}
                                                data-col={6}
                                                onKeyDown={(e) => isEmployeeActive && handleCellKeyDown(e, idx, 6)}
                                                className={`w-full bg-transparent text-right focus:bg-white dark:focus:bg-slate-900 focus:ring-1 focus:ring-rose-500 focus:outline-none p-0 text-[16px] font-mono font-bold print-hide-input print:text-xs ${
                                                    !isEmployeeActive
                                                        ? 'text-slate-400 cursor-not-allowed'
                                                        : Number(row.deduction) < 0 || String(row.deduction).startsWith('-')
                                                            ? 'text-rose-700 dark:text-rose-300'
                                                            : 'text-slate-800 dark:text-slate-200 print:text-black'
                                                }`}
                                            />
                                            <span className={`hidden print:inline font-mono font-bold ${row.deduction < 0 ? 'text-black' : 'text-black'}`}>
                                                {isEmployeeActive && row.deduction !== 0 ? row.deduction : ''}
                                            </span>
                                        </td>

                                        {/* 10. REASON */}
                                        <td className="bg-white dark:bg-slate-900 print:bg-[#E2EFDA] p-1">
                                            <input
                                                type="text"
                                                disabled={lockedFor(row, isSheetLocked, closedSheet) || !isEmployeeActive}
                                                value={isEmployeeActive ? (row.reason || '') : 'LOCKED'}
                                                placeholder=""
                                                onChange={(e) => isEmployeeActive && handleRowChange(idx, 'reason', e.target.value)}
                                                onFocus={handleCellSelectAll}
                                                onMouseUp={handleCellSelectAll}
                                                onClick={handleCellSelectAll}
                                                data-grid-cell="true"
                                                data-row={idx}
                                                data-col={7}
                                                onKeyDown={(e) => isEmployeeActive && handleCellKeyDown(e, idx, 7)}
                                                className={`w-full bg-transparent px-1.5 focus:bg-white dark:focus:bg-slate-800 focus:ring-1 focus:ring-indigo-500 focus:outline-none text-[15px] font-medium print:text-black print:text-xs print-hide-input ${
                                                    !isEmployeeActive ? 'text-slate-400 cursor-not-allowed font-mono' : 'text-slate-800 dark:text-slate-200'
                                                }`}
                                            />
                                            <span className="hidden print:inline font-semibold text-black px-1">
                                                {isEmployeeActive ? (row.reason || '') : ''}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    </>
                )}

                {/* Executive Official Signatures Section */}
                <div className="signature-section pt-3 pb-1 border-t-2 border-black mt-2">
                    <div className="grid grid-cols-4 gap-4 text-[9px] font-bold text-black">
                        <div className="flex flex-col justify-between h-16">
                            <p className="text-gray-900 uppercase font-bold text-[8.5px]">Prepared By:</p>
                            <div>
                                <div className="border-b border-black w-full mb-0.5"></div>
                                <p className="text-[8px] text-gray-700 uppercase font-semibold">HR / Accounts Officer</p>
                                <p className="text-[7.5px] text-gray-500 font-mono">Date: ___ / ___ / 2026</p>
                            </div>
                        </div>

                        <div className="flex flex-col justify-between h-16">
                            <p className="text-gray-900 uppercase font-bold text-[8.5px]">Checked By:</p>
                            <div>
                                <div className="border-b border-black w-full mb-0.5"></div>
                                <p className="text-[8px] text-gray-700 uppercase font-semibold">Operations Manager</p>
                                <p className="text-[7.5px] text-gray-500 font-mono">Date: ___ / ___ / 2026</p>
                            </div>
                        </div>

                        <div className="flex flex-col justify-between h-16">
                            <p className="text-gray-900 uppercase font-bold text-[8.5px]">Employee Signature:</p>
                            <div>
                                <div className="border-b border-black w-full mb-0.5"></div>
                                <p className="text-[8px] text-gray-900 truncate font-bold">{employeeFullName}</p>
                                <p className="text-[7.5px] text-gray-500 font-mono">Date: ___ / ___ / 2026</p>
                            </div>
                        </div>

                        <div className="flex flex-col justify-between h-16">
                            <p className="text-gray-900 uppercase font-bold text-[8.5px]">Authorized Signature & Seal:</p>
                            <div>
                                <div className="border-b border-black w-full mb-0.5"></div>
                                <p className="text-[8px] text-gray-700 uppercase font-semibold">Managing Director / Partner</p>
                                <p className="text-[7.5px] text-gray-500 font-mono">Date: ___ / ___ / 2026</p>
                            </div>
                        </div>
                    </div>
                </div>
                </>
                )}
            </div>

            {/* DEDICATED OFFICIAL PRINT CONTAINER (Matching GLX Physical Paysheet - Rendered on physical print & used for iframe print) */}
            <div ref={officialPrintRef} className="hidden print:block bg-white text-black font-sans w-full max-w-[800px] mx-auto p-4 print:p-0">
                {/* Top part: logo, title, cards, Name / Salary Per Hour / Dates (sizes: utils/paysheetColumns.js) */}
                {renderPrintHeader()}

                {/* 6-Column Data Table */}
                <table className="psh-table w-full text-xs font-sans border-collapse mb-0">
                    <thead>
                        <tr className="border-t border-b border-black text-[11px] font-bold text-black uppercase">
                            {PAYSHEET_COLUMNS.map(c => (
                                <th key={c.key} className={`py-1.5 px-2 font-bold ${ALIGN_CLASS[c.align]}`} style={{ width: `${c.pct}%` }}>{c.label}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {printableRows.map((r, i) => (
                            <tr key={i} className="text-black">
                                {paysheetRowCells(r).map((v, ci) => (
                                    <td key={PAYSHEET_COLUMNS[ci].key} className={`py-1 px-2 ${ALIGN_CLASS[PAYSHEET_COLUMNS[ci].align]}${PAYSHEET_COLUMNS[ci].key === 'date' ? '' : ' font-mono'}`}>{v}</td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
                <div className="border-b border-black w-full mb-3"></div>

                {/* Bottom Summary Section */}
                <table className="psh-summary w-64 ml-auto text-xs font-sans text-black border-collapse">
                    <tbody>
                        <tr>
                            <td className="font-bold py-0.5">Total Salary</td>
                            <td className="text-right py-0.5 font-mono">{formatPrintCurrency(dynamicTotals.totalSalary)}</td>
                        </tr>
                        <tr>
                            <td className="font-bold py-0.5">Total Advances</td>
                            <td className="text-right py-0.5 font-mono">{formatPrintCurrency(dynamicTotals.totalAdvance)}</td>
                        </tr>
                        <tr>
                            <td className="font-bold py-0.5">Salary Advance</td>
                            <td className="text-right py-0.5 font-mono">{formatPrintCurrency(dynamicTotals.totalSalaryAdvance || 0)}</td>
                        </tr>
                        <tr className="border-b border-black">
                            <td className="font-bold py-0.5 pb-1">Deductions</td>
                            <td className="text-right py-0.5 pb-1 font-mono">{formatPrintCurrency(dynamicTotals.totalDeduction)}</td>
                        </tr>
                        {includeEpfEtf && dynamicTotals.epfEmployeeDeduction > 0 && (
                            <tr className="border-b border-black">
                                <td className="font-bold py-0.5 pb-1">EPF ({epfRateForEmployee}%)</td>
                                <td className="text-right py-0.5 pb-1 font-mono">-{formatPrintCurrency(dynamicTotals.epfEmployeeDeduction)}</td>
                            </tr>
                        )}
                        <tr className="border-b-4 border-double border-black">
                            <td className="font-bold py-1 pt-1.5">Net Salary</td>
                            <td className="font-bold text-right py-1 pt-1.5 font-mono">{formatPrintCurrency(dynamicTotals.netSalary)}</td>
                        </tr>
                    </tbody>
                </table>
            </div>

            {/* OFFICIAL PRINT PREVIEW MODAL */}
            {isPrintPreviewOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto">
                    <div className="bg-slate-100 dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-300 dark:border-slate-800 w-full max-w-4xl max-h-[96vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
                        {/* Modal Header */}
                        <div className="flex items-center justify-between px-5 py-3.5 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 shrink-0">
                            <div className="flex items-center gap-2.5">
                                <div className="p-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl">
                                    <Eye size={18} />
                                </div>
                                <div>
                                    <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                                        Official Payment Sheet Print Preview
                                    </h3>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                        Exact layout matching GLX Industries physical A4 paysheet
                                    </p>
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                {renderTimeFormatToggle()}
                                <button
                                    type="button"
                                    onClick={handleDownloadOfficialPdf}
                                    className="px-3.5 py-1.5 text-xs font-bold bg-white dark:bg-slate-700 hover:bg-slate-50 dark:hover:bg-slate-600 text-slate-800 dark:text-white border border-slate-300 dark:border-slate-600 rounded-lg shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                                >
                                    <Download size={14} className="text-slate-600 dark:text-slate-300" />
                                    Download PDF
                                </button>
                                <button
                                    type="button"
                                    onClick={handlePrint}
                                    className="px-4 py-1.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg shadow-xs flex items-center gap-1.5 transition cursor-pointer"
                                >
                                    <Printer size={14} />
                                    Print Now
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsPrintPreviewOpen(false)}
                                    className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg transition ml-1 text-base font-bold cursor-pointer"
                                >
                                    ✕
                                </button>
                            </div>
                        </div>

                        {/* Modal Scrollable Canvas */}
                        {/* min-h-0 lets this flex child shrink and scroll; without it long sheets overflow the modal and the bottom is cut off */}
                        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-8 bg-slate-300/60 dark:bg-slate-950 flex justify-center items-start">
                            <div className="bg-white text-black shadow-2xl border border-slate-300 w-full max-w-[760px] p-8 sm:p-12 min-h-[950px] h-auto shrink-0 font-sans">
                                {/* Top part: logo, title, cards, Name / Salary Per Hour / Dates (sizes: utils/paysheetColumns.js) */}
                                {renderPrintHeader()}

                                {/* Table */}
                                <table className="psh-table w-full text-xs font-sans border-collapse mb-0">
                                    <thead>
                                        <tr className="border-t border-b border-black text-[11px] font-bold text-black uppercase">
                                            {PAYSHEET_COLUMNS.map(c => (
                                                <th key={c.key} className={`py-2 px-2 font-bold ${ALIGN_CLASS[c.align]}`} style={{ width: `${c.pct}%` }}>{c.label}</th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {printableRows.map((r, i) => (
                                            <tr key={i} className="text-black">
                                                {paysheetRowCells(r).map((v, ci) => (
                                                    <td key={PAYSHEET_COLUMNS[ci].key} className={`py-1 px-2 ${ALIGN_CLASS[PAYSHEET_COLUMNS[ci].align]}${PAYSHEET_COLUMNS[ci].key === 'date' ? '' : ' font-mono'}`}>{v}</td>
                                                ))}
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                                <div className="border-b border-black w-full mb-3"></div>

                                {/* Summary Totals */}
                                <table className="psh-summary w-64 ml-auto text-xs font-sans text-black border-collapse">
                                    <tbody>
                                        <tr>
                                            <td className="font-bold py-0.5">Total Salary</td>
                                            <td className="text-right py-0.5 font-mono">{formatPrintCurrency(dynamicTotals.totalSalary)}</td>
                                        </tr>
                                        <tr>
                                            <td className="font-bold py-0.5">Total Advances</td>
                                            <td className="text-right py-0.5 font-mono">{formatPrintCurrency(dynamicTotals.totalAdvance)}</td>
                                        </tr>
                                        <tr>
                                            <td className="font-bold py-0.5">Salary Advance</td>
                                            <td className="text-right py-0.5 font-mono">{formatPrintCurrency(dynamicTotals.totalSalaryAdvance || 0)}</td>
                                        </tr>
                                        <tr className="border-b border-black">
                                            <td className="font-bold py-0.5 pb-1">Deductions</td>
                                            <td className="text-right py-0.5 pb-1 font-mono">{formatPrintCurrency(dynamicTotals.totalDeduction)}</td>
                                        </tr>
                                        {includeEpfEtf && dynamicTotals.epfEmployeeDeduction > 0 && (
                                            <tr className="border-b border-black">
                                                <td className="font-bold py-0.5 pb-1">EPF (${epfRateForEmployee}%)</td>
                                                <td className="text-right py-0.5 pb-1 font-mono">-{formatPrintCurrency(dynamicTotals.epfEmployeeDeduction)}</td>
                                            </tr>
                                        )}
                                        <tr className="border-b-4 border-double border-black">
                                            <td className="font-bold py-1 pt-1.5">Net Salary</td>
                                            <td className="font-bold text-right py-1 pt-1.5 font-mono">{formatPrintCurrency(dynamicTotals.netSalary)}</td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Normal Payslip Modal */}
            <NormalPayslipModal
                isOpen={isPayslipModalOpen}
                onClose={() => {
                    setIsPayslipModalOpen(false);
                    setPaidPaymentIdForPayslip(null);
                }}
                employeeId={selectedEmployeeId}
                startDate={startDate}
                endDate={endDate}
                includeEpfEtf={includeEpfEtf}
                dynamicTotals={slipPaymentId ? null : dynamicTotals}
                employee={currentEmployee}
                hourlyRate={effectiveHourlyRate}
                paymentId={slipPaymentId}
                onPayClick={() => {
                    setIsPayslipModalOpen(false);
                    handleOpenPayModal();
                }}
            />

            {/* Save Sheet confirm (v62): nothing is saved until "Yes, Save" is clicked */}
            {/* Save Salary Date Range modal */}
            {isCycleModalOpen && (() => {
                const parsed = daysFromDateRange(cycleFrom, cycleTo);
                const nextPreview = !parsed.error ? cycleContaining(parsed.startDay, addDays(cycleTo, 1), parsed.endDay) : null;
                return (
                    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-3 print:hidden" onClick={() => !isSavingCycle && setIsCycleModalOpen(false)}>
                        <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
                            <div>
                                <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                                    <Calendar className="w-4 h-4 text-indigo-600" /> Save Salary Date Range
                                </h3>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    {employeeFullName || 'Employee'}: choose the FROM and TO dates of one salary month.
                                    The same days repeat every month.
                                </p>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                                <label className="block">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">From</span>
                                    <input
                                        type="date"
                                        value={cycleFrom}
                                        onChange={(e) => {
                                            const v = e.target.value;
                                            if (!isDateStr(v)) return;
                                            setCycleFrom(v);
                                            setCycleTo(defaultCycleTo(v)); // suggest the day before the same day next month
                                        }}
                                        className="mt-1 w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-2 py-1.5 font-mono font-bold text-slate-900 dark:text-white"
                                    />
                                </label>
                                <label className="block">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">To</span>
                                    <input
                                        type="date"
                                        value={cycleTo}
                                        min={cycleFrom || undefined}
                                        onChange={(e) => { const v = e.target.value; if (isDateStr(v)) setCycleTo(v); }}
                                        className="mt-1 w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-2 py-1.5 font-mono font-bold text-slate-900 dark:text-white"
                                    />
                                </label>
                            </div>
                            {!cycleFrom || !cycleTo ? (
                                <div className="text-[11px] bg-slate-50 border border-slate-200 rounded-md px-2 py-1.5 text-slate-600">
                                    Choose this employee's salary FROM and TO dates (for example 06 to 05 of next month). The Pay Period Range filter is not changed by this.
                                </div>
                            ) : parsed.error ? (
                                <div className="text-[11px] bg-rose-50 border border-rose-200 rounded-md px-2 py-1.5 text-rose-700">{parsed.error}</div>
                            ) : (
                                <div className="text-[11px] bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-md px-2 py-1.5 text-indigo-900 dark:text-indigo-200">
                                    <div><strong>Every month:</strong> {describeCycle(parsed.startDay, parsed.endDay)}</div>
                                    {nextPreview && <div><strong>Next month:</strong> <span className="font-mono">{nextPreview.start} to {nextPreview.end}</span></div>}
                                    <div className="text-[10px] text-indigo-700/80 dark:text-indigo-300/80 mt-0.5">
                                        When this employee is selected, DATE FROM / TO are set to the unpaid range. Once it is paid, the next month's range opens. Advances use the same range.
                                    </div>
                                </div>
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                {savedCycleDay ? (
                                    <button
                                        type="button"
                                        disabled={isSavingCycle}
                                        onClick={() => saveCycle(true)}
                                        className="text-[11px] font-bold text-rose-600 hover:text-rose-700 disabled:opacity-50"
                                    >
                                        Remove saved range
                                    </button>
                                ) : <span />}
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        disabled={isSavingCycle}
                                        onClick={() => setIsCycleModalOpen(false)}
                                        className="px-3 py-1.5 text-xs font-bold rounded-md border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        disabled={isSavingCycle || Boolean(parsed.error)}
                                        onClick={() => saveCycle(false)}
                                        className="px-3 py-1.5 text-xs font-bold rounded-md bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
                                    >
                                        {isSavingCycle ? 'Saving...' : 'Save Range'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}

            <ConfirmDialog
                isOpen={Boolean(saveConfirm)}
                onClose={() => { if (!saveMutation.isPending) setSaveConfirm(null); }}
                onConfirm={handleConfirmSave}
                title="Save payment sheet?"
                message={saveConfirm ? `Save ${employeeFullName || 'this employee'}'s sheet for ${startDate} to ${endDate}? ${saveConfirm.worked} worked day(s)${saveConfirm.changed ? `, ${saveConfirm.changed} changed day(s)` : ', no changes since the last save'}. Saved days will be locked.` : ''}
                confirmLabel="Yes, Save"
                cancelLabel="Cancel"
                variant="primary"
                loading={saveMutation.isPending}
            />

            {/* Salary Advance window (v91) */}
            <SalaryAdvanceModal
                isOpen={isSalaryAdvanceModalOpen}
                onClose={() => setIsSalaryAdvanceModalOpen(false)}
                employee={currentEmployee}
                employeeId={selectedEmployeeId}
                rangeStart={startDate}
                rangeEnd={endDate}
                cycleStartDay={savedCycleDay}
                cycleEndDay={savedCycleEndDay}
                onChanged={() => refetch()}
            />

            {/* Pay Salary & Settle Cycle Modal */}
            <PaySalaryModal
                isOpen={isPaySalaryModalOpen}
                onClose={() => setIsPaySalaryModalOpen(false)}
                employee={currentEmployee}
                startDate={payStartDate || startDate}
                endDate={payEndDate || endDate}
                dynamicTotals={dynamicTotals}
                includeEpfEtf={includeEpfEtf}
                onPaymentSuccess={(salaryPayment) => {
                    setCustomTotalAdvance(null); // new cycle: advance starts from 0 again
                    queryClient.invalidateQueries({ queryKey: ['employee-salary-cycle'] });
                    setPaidPaymentIdForPayslip(salaryPayment._id);
                    setIsPayslipModalOpen(true);
                    refetch();
                }}
            />

            {/* Record Advance Modal */}
            <RecordAdvanceModal
                isOpen={isAdvanceModalOpen}
                onClose={() => setIsAdvanceModalOpen(false)}
                defaultEmployeeId={selectedEmployeeId}
                defaultEmployeeName={employeeFullName || ''}
                defaultDate={startDate}
                title="Leave Day Advance"
                // Dilum: an unticked day of a saved sheet must still take a Leave Day Advance (a leave day is unticked)
                isDateLocked={(d) => rows.some(r => r.date === d && (r.isSaved || r.isSettled))}
                onSuccess={() => {
                    refetch();
                }}
            />

            {/* Salary Policies Modal */}
            <SalaryPoliciesModal
                isOpen={isPoliciesModalOpen}
                onClose={() => setIsPoliciesModalOpen(false)}
                policies={salaryPolicies}
                employees={employees}
                selectedEmployeeId={selectedEmployeeId}
                epfRates={{
                    employeeRate: epfEmployeeRate,
                    employerRate: epfEmployerRate,
                    etfRate: etfEmployerRate
                }}
                onSavePolicies={handleSavePoliciesFromModal}
                onApplyToSheet={(newPolicies) => handleApplyPoliciesToAllRows(newPolicies)}
            />
        </div>
    );
}
