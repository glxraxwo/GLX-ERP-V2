import api from '../../api/axios';
import { getApiUrl } from '../../api/config';

export const departmentsApi = {
    list: async (params = {}) => (await api.get('/hr/departments', { params })).data,
    create: async (data) => (await api.post('/hr/departments', data)).data,
    update: async (id, data) => (await api.put(`/hr/departments/${id}`, data)).data,
    delete: async (id) => (await api.delete(`/hr/departments/${id}`)).data,
};

export const designationsApi = {
    list: async (params = {}) => (await api.get('/hr/designations', { params })).data,
    create: async (data) => (await api.post('/hr/designations', data)).data,
    update: async (id, data) => (await api.put(`/hr/designations/${id}`, data)).data,
    delete: async (id) => (await api.delete(`/hr/designations/${id}`)).data,
};

export const employeesApi = {
    list: async (params = {}) => (await api.get('/hr/employees', { params })).data,
    getById: async (id) => (await api.get(`/hr/employees/${id}`)).data,
    getMyProfile: async () => (await api.get('/hr/employees/me')).data,
    create: async (data) => (await api.post('/hr/employees', data)).data,
    update: async (id, data) => (await api.put(`/hr/employees/${id}`, data)).data,
    delete: async (id, params = {}) => (await api.delete(`/hr/employees/${id}`, { params })).data,
    getDocuments: async (id) => (await api.get(`/hr/employees/${id}/documents`)).data,
    uploadDocument: async (id, formData) => (await api.post(`/hr/employees/${id}/documents`, formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
    })).data,
    deleteDocument: async (id, data) => (await api.delete(`/hr/employees/${id}/documents`, { data })).data,
};

export const shiftsApi = {
    list: async () => (await api.get('/hr/shifts')).data,
    create: async (data) => (await api.post('/hr/shifts', data)).data,
    update: async (id, data) => (await api.put(`/hr/shifts/${id}`, data)).data,
    delete: async (id) => (await api.delete(`/hr/shifts/${id}`)).data,
};

export const attendanceApi = {
    list: async (params = {}) => (await api.get('/hr/attendance', { params })).data,
    mark: async (data) => (await api.post('/hr/attendance', data)).data,
    bulkMark: async (data) => (await api.post('/hr/attendance/bulk', data)).data,
};

export const leavesApi = {
    list: async (params = {}) => (await api.get('/hr/leaves', { params })).data,
    create: async (data) => (await api.post('/hr/leaves', data)).data,
    approve: async (id) => (await api.patch(`/hr/leaves/${id}/approve`)).data,
    reject: async (id, reason) => (await api.patch(`/hr/leaves/${id}/reject`, { reason })).data,
    cancel: async (id) => (await api.patch(`/hr/leaves/${id}/cancel`)).data,
};

export const leaveStructuresApi = {
    list: async (params = {}) => (await api.get('/hr/leave-structures', { params })).data,
    create: async (data) => (await api.post('/hr/leave-structures', data)).data,
    update: async (id, data) => (await api.put(`/hr/leave-structures/${id}`, data)).data,
    delete: async (id) => (await api.delete(`/hr/leave-structures/${id}`)).data,
};

export const holidaysApi = {
    list: async (params = {}) => (await api.get('/hr/holidays', { params })).data,
    create: async (data) => (await api.post('/hr/holidays', data)).data,
    update: async (id, data) => (await api.put(`/hr/holidays/${id}`, data)).data,
    delete: async (id) => (await api.delete(`/hr/holidays/${id}`)).data,
};

export const salaryStructuresApi = {
    list: async (params = {}) => (await api.get('/hr/salary-structures', { params })).data,
    create: async (data) => (await api.post('/hr/salary-structures', data)).data,
    update: async (id, data) => (await api.put(`/hr/salary-structures/${id}`, data)).data,
    delete: async (id) => (await api.delete(`/hr/salary-structures/${id}`)).data,
};

export const payrollApi = {
    list: async (params = {}) => (await api.get('/payroll', { params })).data,
    getById: async (id) => (await api.get(`/payroll/${id}`)).data,
    process: async (data) => (await api.post('/payroll/process', data)).data,
    preview: async (data) => (await api.post('/payroll/preview', data)).data,
    approve: async (id) => (await api.patch(`/payroll/${id}/approve`)).data,
    markPaid: async (id) => (await api.patch(`/payroll/${id}/mark-paid`)).data,
    getPayslip: async (payrollId, employeeId) => (await api.get(`/payroll/${payrollId}/payslip/${employeeId}`)).data,
    getMyPayslips: async () => (await api.get('/payroll/my-payslips')).data,
    getPublicPayslip: async (token) => (await api.get(`/payroll/payslips/share/${token}`)).data,
};

export const advancesApi = {
    list: async (params = {}) => (await api.get('/hr/advances', { params })).data,
    getEarnedWageOverview: async (params = {}) => (await api.get('/hr/advances/earned-wage-overview', { params })).data,
    getByEmployee: async (employeeId) => (await api.get(`/hr/employees/${employeeId}/advances`)).data,
    getMyLedger: async (params = {}) => (await api.get('/hr/advances/my-ledger', { params })).data,
    getOngoingPeriod: async (params = {}) => (await api.get('/hr/advances/ongoing-period', { params })).data,
    create: async (data) => (await api.post('/hr/advances', data)).data,
    approve: async (id, data = {}) => (await api.patch(`/hr/advances/${id}/approve`, data)).data,
    decline: async (id, data = {}) => (await api.patch(`/hr/advances/${id}/decline`, data)).data,
    pay: async (id, data = {}) => (await api.post(`/hr/advances/${id}/pay`, data)).data,
    delete: async (id) => (await api.delete(`/hr/advances/${id}`)).data,
};
export const manualAttendanceApi = {
    getDaily: async (date) => (await api.get('/hr/manual-attendance/daily', { params: { date } })).data,
    saveDaily: async (data) => (await api.post('/hr/manual-attendance/daily', data)).data,
    getEmployeeSheet: async (params) => (await api.get('/hr/manual-attendance/employee-sheet', { params })).data,
    saveEmployeeSheet: async (data) => (await api.post('/hr/manual-attendance/employee-sheet', data)).data,
    getNormalPayslip: async (params) => (await api.get('/hr/manual-attendance/normal-payslip', { params })).data,
    getPolicies: async () => (await api.get('/hr/manual-attendance/policies')).data,
    savePolicies: async (data) => (await api.post('/hr/manual-attendance/policies', data)).data,
    paySalary: async (data) => (await api.post('/hr/manual-attendance/pay-salary', data)).data,
    getSalaryPayments: async (employeeId) => (await api.get(`/hr/manual-attendance/salary-payments/${employeeId}`)).data,
    getSalaryPaymentVoucher: async (id) => (await api.get(`/hr/manual-attendance/salary-payment/${id}`)).data,
    undoSalaryPayment: async (id) => (await api.delete(`/hr/manual-attendance/salary-payment/${id}`)).data,
    listAllSalaryPayments: async (params = {}) => (await api.get('/hr/manual-attendance/salary-payments', { params })).data,
    updateSalaryPayment: async (id, data) => (await api.put(`/hr/manual-attendance/salary-payment/${id}`, data)).data,
    deleteSalaryPayment: async (id, reason = '') => (await api.delete(`/hr/manual-attendance/salary-payment/${id}`, { params: { anyPayment: 'true', reason } })).data,
    // Saved salary date range per employee (start day of month). data.openCycle = range to open now.
    getSalaryCycle: async (employeeId) => (await api.get('/hr/manual-attendance/salary-cycle', { params: { employeeId } })).data,
    saveWorkingTime: async (employeeId, onTime, offTime) => (await api.put('/hr/manual-attendance/working-time', { employeeId, onTime, offTime })).data,
    resetWorkingTime: async (employeeId) => (await api.put('/hr/manual-attendance/working-time', { employeeId, reset: true })).data,
    saveSalaryCycle: async (employeeId, startDay, endDay = null) => (await api.put('/hr/manual-attendance/salary-cycle', { employeeId, startDay, endDay })).data,
    // Unsaved typed paysheet days kept in the database (v79). days = [{ date, local, base }]; [] clears.
    getSheetDraft: async (params) => (await api.get('/hr/manual-attendance/sheet-draft', { params })).data,
    saveSheetDraft: async (data) => (await api.put('/hr/manual-attendance/sheet-draft', data)).data,
    // Same save while the page is closing / refreshing (v112): keepalive lets the browser finish it afterwards
    saveSheetDraftOnLeave: (data) => fetch(`${getApiUrl()}/hr/manual-attendance/sheet-draft`, {
        method: 'PUT',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token') || ''}` },
        body: JSON.stringify(data),
    }),
};

// Salary Advance records (v91): advance of a salary range, taken off that range's salary
export const salaryAdvanceRecordsApi = {
    list: async (params = {}) => (await api.get('/hr/salary-advance-records', { params })).data,
    summary: async () => (await api.get('/hr/salary-advance-records/summary')).data,
    forEmployeeRange: async (employeeId, from, to) => (await api.get('/hr/salary-advance-records/employee', { params: { employeeId, from, to } })).data,
    get: async (id) => (await api.get(`/hr/salary-advance-records/${id}`)).data,
    create: async (data) => (await api.post('/hr/salary-advance-records', data)).data,
    update: async (id, data) => (await api.put(`/hr/salary-advance-records/${id}`, data)).data,
    remove: async (id, reason = '') => (await api.delete(`/hr/salary-advance-records/${id}`, { params: { reason } })).data,
};
