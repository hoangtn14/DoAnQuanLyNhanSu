// =============================================================================
// HRFlow - Giao diện phía trình duyệt, chú thích bằng tiếng Việt
// HTML + CSS + JavaScript + API PHP
// =============================================================================

const API_URL = 'api/api.php';
const appRoot = document.querySelector('#app');
const TAB_TOKEN_KEY = 'hrflow.tabSessionToken';

// Mỗi tab có một mã phiên riêng để đăng nhập nhiều tài khoản khi demo.
// Mã phiên không tự cấp quyền; backend vẫn xác thực vai trò từ cơ sở dữ liệu.
function getTabSessionToken() {
  let token = sessionStorage.getItem(TAB_TOKEN_KEY);
  if (!/^[a-f0-9]{64}$/.test(token || '')) {
    const bytes = new Uint8Array(32);
    if (globalThis.crypto?.getRandomValues) {
      globalThis.crypto.getRandomValues(bytes);
      token = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
    } else {
      token = Array.from({ length: 64 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    }
    sessionStorage.setItem(TAB_TOKEN_KEY, token);
  }
  return token;
}

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

class ApiError extends Error {
  constructor(message, status = 0, data = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

async function api(action, options = {}) {
  const [actionName, queryString = ''] = action.split(/&(.*)/s);
  const url = `${API_URL}?action=${encodeURIComponent(actionName)}${queryString ? `&${queryString}` : ''}`;

  const requestOptions = {
    ...options,
    // Dùng mã phiên riêng của tab thay vì cookie PHP dùng chung,
    // tránh xung đột đăng nhập giữa các tab.
    credentials: 'omit',
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
      'X-HRFlow-Tab-Token': getTabSessionToken(),
    },
  };

  let response;
  try {
    response = await fetch(url, requestOptions);
  } catch (error) {
    throw new ApiError('Không thể kết nối tới máy chủ. Kiểm tra Apache/PHP.', 0, {
      cause: error,
    });
  }

  const raw = await response.text();
  let data = {};

  try {
    data = raw ? JSON.parse(raw) : {};
  } catch (error) {
    console.error('[HRFlow] API response không phải JSON:', raw);
    throw new ApiError(
      'Máy chủ không trả về JSON. Kiểm tra PHP, Apache và database.',
      response.status,
      { raw },
    );
  }

  if (!response.ok) {
    throw new ApiError(
      data.error || data.detail || 'Yêu cầu thất bại.',
      response.status,
      data,
    );
  }

  return data;
}

// -----------------------------------------------------------------------------
// ĐỊNH DẠNG VÀ KIỂM TRA DỮ LIỆU
// -----------------------------------------------------------------------------

const numberFormatter = new Intl.NumberFormat('vi-VN');

function money(value) {
  return `${numberFormatter.format(Number(value || 0))} ₫`;
}

function esc(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[char]);
}

function localDate() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function currentMonth() {
  return localDate().slice(0, 7);
}

function daysBetweenInclusive(fromDate, toDate) {
  const from = new Date(`${fromDate}T00:00:00`);
  const to = new Date(`${toDate}T00:00:00`);
  const diff = Math.round((to - from) / 86400000);
  return diff >= 0 ? diff + 1 : 0;
}

/** Kiểm tra kỳ lương có trùng tháng được chọn; để trống nghĩa là tất cả các tháng. */
function filterPayrollByMonth(rows, month) {
  if (!month) return rows;
  return rows.filter((item) => String(item.pay_month || '').slice(0, 7) === month);
}

/** Lọc đơn nghỉ phép có ít nhất một ngày nằm trong tháng được chọn. */
function filterLeavesByMonth(rows, month) {
  if (!month) return rows;

  const [year, monthNumber] = month.split('-').map(Number);
  if (!year || !monthNumber || monthNumber < 1 || monthNumber > 12) return rows;

  const lastDay = new Date(year, monthNumber, 0).getDate();
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(lastDay).padStart(2, '0')}`;

  return rows.filter((item) => {
    const fromDate = String(item.from_date || '').slice(0, 10);
    const toDate = String(item.to_date || '').slice(0, 10);
    return fromDate && toDate && fromDate <= monthEnd && toDate >= monthStart;
  });
}

const STATUS_BADGES = {
  active: ['Đang làm việc', 'green'],
  inactive: ['Ngừng làm', 'red'],
  leave: ['Nghỉ', 'orange'],
  pending: ['Chờ duyệt', 'orange'],
  approved: ['Đã duyệt', 'green'],
  rejected: ['Từ chối', 'red'],
  present: ['Có mặt', 'green'],
  late: ['Đi muộn', 'orange'],
  early: ['Đến sớm', 'blue'],
  ontime: ['Đúng giờ', 'green'],
  not_checked: ['Chưa chấm', 'blue'],
  early_departure: ['Về sớm', 'orange'],
  overtime: ['Tăng ca', 'green'],
  ontime_departure: ['Đúng giờ', 'green'],
  absent: ['Vắng', 'red'],
  draft: ['Nháp', 'orange'],
  pending: ['Chờ duyệt', 'orange'],
  approved: ['Đã duyệt', 'green'],
  paid: ['Đã trả lương', 'green'],
};

function badge(status) {
  const [label, color] = STATUS_BADGES[status] || [status || '-', 'blue'];
  return `<span class="badge ${color}">${esc(label)}</span>`;
}

function employeeInitials(name) {
  return String(name || 'NV')
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

function notify(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = `toast show ${type === 'error' ? 'toast-error' : ''}`;
  toast.textContent = message;
  document.body.appendChild(toast);
  window.setTimeout(() => toast.remove(), 2800);
}

function reportError(error) {
  console.error('[HRFlow]', error);
  alert(error?.message || 'Có lỗi xảy ra.');
}

// -----------------------------------------------------------------------------
// TRẠNG THÁI ỨNG DỤNG
// -----------------------------------------------------------------------------

const state = {
  page: 'dashboard',
  me: null,
  employees: [],
  departments: [],
  attendance: [],
  attendanceEmployeeId: null,
  attendanceMonth: currentMonth(),
  attendanceLoading: false,
  leaves: [],
  payroll: [],
  // Lương cá nhân của HR/Manager tách biệt bảng lương toàn công ty.
  myPayroll: null,
  myPayrollMonthFilter: currentMonth(),
  leaveMonthFilter: currentMonth(),
  payrollMonthFilter: currentMonth(),
  users: [],
  employeeOverview: null,
  attendanceHistory: [],
  shifts: [],
  schedule: [],
  scheduleMonth: currentMonth(),
  scheduleEmployeeId: null,
};

const isEmployee = () => state.me?.role === 'employee';
const isAdmin = () => state.me?.role === 'admin';
const isManager = () => state.me?.role === 'manager';
const canViewPayroll = () => ['admin', 'hr'].includes(state.me?.role);
const canViewOwnPayroll = () => ['hr', 'manager'].includes(state.me?.role);
const canManageHR = () => ['admin', 'hr'].includes(state.me?.role);
const canManageApproval = () => ['admin', 'hr', 'manager'].includes(state.me?.role);
// Chỉ Admin và Manager được sửa bản ghi chấm công đã tạo.
// Backend api/api.php cũng thực hiện kiểm tra quyền tương ứng.
const canEditAttendance = () => ['admin', 'manager'].includes(state.me?.role);

// -----------------------------------------------------------------------------
// TẢI DỮ LIỆU
// -----------------------------------------------------------------------------

async function load() {
  try {
    state.me = await api('me');
  } catch (error) {
    state.me = null;
    renderLogin();
    return;
  }

  if (isEmployee()) {
    if (!['employee-home', 'schedule'].includes(state.page)) state.page = 'employee-home';

    try {
      const [overview, employeeLeaves, employeePayroll, shifts, schedule] = await Promise.all([
        api('employee_overview'),
        api('leaves'),
        api('payroll'),
        api('work-shifts'),
        api(`work-schedule&month=${encodeURIComponent(state.scheduleMonth)}`),
      ]);
      state.employeeOverview = overview;
      state.leaves = Array.isArray(employeeLeaves) ? employeeLeaves : [];
      state.payroll = Array.isArray(employeePayroll) ? employeePayroll : [];
      state.shifts = Array.isArray(shifts) ? shifts : [];
      state.schedule = Array.isArray(schedule) ? schedule : [];
    } catch (error) {
      renderErrorScreen(`Không thể mở cổng nhân viên: ${error.message}`);
      return;
    }
  } else {
    try {
      await loadManagementData();
    } catch (error) {
      renderErrorScreen(error.message);
      return;
    }

    const allowedPages = [
      'dashboard',
      ...(canViewOwnPayroll() ? ['my-payroll'] : []),
      'employees',
      'departments',
      'attendance',
      'leave',
      ...(canViewPayroll() ? ['payroll'] : []),
      'schedule',
      ...(isAdmin() ? ['users'] : []),
    ];

    if (!allowedPages.includes(state.page)) {
      state.page = 'dashboard';
    }

    if (state.page === 'my-payroll') {
      try {
        await loadMyPayrollData();
      } catch (error) {
        renderErrorScreen(`Không thể lấy lương cá nhân: ${error.message}`);
        return;
      }
    }
  }

  render();
}

async function loadManagementData() {
  const results = await Promise.all([
    api('employees'),
    api('departments'),
    api('leaves'),
    canViewPayroll() ? api('payroll') : Promise.resolve([]),
    api('work-shifts'),
    api(`work-schedule&month=${encodeURIComponent(state.scheduleMonth)}`),
  ]);

  [
    state.employees,
    state.departments,
    state.leaves,
    state.payroll,
    state.shifts,
    state.schedule,
  ] = results;

  if (!state.employees.some((employee) => Number(employee.id) === Number(state.attendanceEmployeeId))) {
    state.attendanceEmployeeId = state.employees[0]?.id || null;
  }

  if (state.page === 'attendance' && state.attendanceEmployeeId) {
    await loadAttendanceData(false);
  } else {
    state.attendance = [];
    state.attendanceHistory = [];
  }

  if (isAdmin()) {
    state.users = await api('users');
  } else {
    state.users = [];
  }
}

// API này lấy hồ sơ từ tài khoản đang đăng nhập, tuyệt đối không gửi ID nhân viên từ giao diện.
async function loadMyPayrollData() {
  state.myPayroll = await api('my-payroll');
}

async function refresh() {
  await load();
}

// -----------------------------------------------------------------------------
// BỐ CỤC VÀ ĐIỀU HƯỚNG
// -----------------------------------------------------------------------------

function pageTitle(page) {
  return {
    dashboard: 'Tổng quan nhân sự',
    employees: 'Nhân viên',
    departments: 'Phòng ban',
    attendance: 'Chấm công',
    leave: 'Nghỉ phép',
    payroll: 'Bảng lương',
    'my-payroll': 'Lương của tôi',
    schedule: 'Lịch làm việc & ca làm',
    users: 'Tài khoản',
    'employee-home': 'Cổng nhân viên',
  }[page] || 'HRFlow';
}

function managementNavigation() {
  const items = [
    ['dashboard', '⌂', 'Tổng quan'],
    ['employees', '♙', 'Nhân viên'],
    ['departments', '▦', 'Phòng ban'],
    ['attendance', '◷', 'Chấm công'],
    ['leave', '▣', 'Nghỉ phép'],
    ...(canViewPayroll() ? [['payroll', '₫', 'Bảng lương']] : []),
    ...(canViewOwnPayroll() ? [['my-payroll', '₫', 'Lương của tôi']] : []),
    ['schedule', '▦', 'Lịch & ca làm'],
  ];

  if (isAdmin()) {
    items.push(['users', '⚿', 'Tài khoản']);
  }

  return items;
}

function shell(content) {
  const navigation = isEmployee()
    ? [['employee-home', '♙', 'Trang nhân viên'], ['schedule', '◷', 'Lịch làm việc']]
    : managementNavigation();

  return `
    <div class="app">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-mark">HR</div>
          <div>
            <strong>HRFlow</strong>
            <span>Quản lý nhân sự</span>
          </div>
        </div>

        <nav aria-label="Điều hướng chính">
          ${navigation.map(([page, icon, label]) => `
            <button class="nav-item ${state.page === page ? 'active' : ''}" data-p="${page}">
              <span class="nav-icon">${icon}</span>
              <span>${label}</span>
            </button>
          `).join('')}
        </nav>

        <div class="sidebar-bottom">
          <div class="help-card">
            <b>${isEmployee() ? 'Tài khoản nhân viên' : 'HRFlow'}</b>
            <span>${isEmployee()
              ? 'Theo dõi công, chấm công, lương và xin nghỉ.'
              : 'Quản lý dữ liệu nhân sự tập trung.'}</span>
          </div>

          <button class="nav-item" id="logout">
            <span class="nav-icon">↪</span>
            <span>Đăng xuất</span>
          </button>
        </div>
      </aside>

      <main class="main">
        <header class="topbar">
          <div>
            <div class="breadcrumb">HR Management / <b>${esc(pageTitle(state.page))}</b></div>
            <h1>${esc(pageTitle(state.page))}</h1>
          </div>

          <div class="user">
            <div class="avatar">${employeeInitials(state.me?.full_name)}</div>
            <div>
              <b>${esc(state.me?.full_name)}</b>
              <span>${esc(state.me?.role)}</span>
            </div>
          </div>
        </header>

        <div id="content">${content}</div>
      </main>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// CÁC MÀN HÌNH
// -----------------------------------------------------------------------------

function dashboardView() {
  const activeEmployees = state.employees.filter((employee) => employee.status === 'active').length;
  const pendingLeaves = state.leaves.filter((item) => item.status === 'pending').length;
  const salaryFund = state.employees
    .filter((employee) => employee.status === 'active')
    .reduce((sum, employee) => sum + Number(employee.base_salary || 0), 0);

  return `
    <div class="grid stats">
      ${[
        ['Tổng nhân viên', state.employees.length],
        ['Đang làm việc', activeEmployees],
        ['Đơn nghỉ chờ duyệt', pendingLeaves],
        ...(isManager() ? [] : [['Quỹ lương cơ bản', money(salaryFund)]]),
      ].map(([label, value]) => `
        <div class="stat">
          <div class="stat-top">
            <span class="stat-label">${label}</span>
            <div class="stat-icon">•</div>
          </div>
          <div class="stat-value">${value}</div>
        </div>
      `).join('')}
    </div>

    <div class="card table-card">
      <div class="card-head">
        <h3>Nhân viên mới</h3>
        <button class="btn sm" data-p="employees">Xem danh sách</button>
      </div>

      <div class="responsive-table">
        <table>
          <thead>
            <tr>
              <th>Mã NV</th>
              <th>Nhân viên</th>
              <th>Phòng ban</th>
              <th>Chức vụ</th>
              <th>Trạng thái</th>
            </tr>
          </thead>
          <tbody>
            ${state.employees.slice(0, 8).map((employee) => `
              <tr>
                <td>${esc(employee.code)}</td>
                <td><b>${esc(employee.full_name)}</b><span class="sub">${esc(employee.email || '')}</span></td>
                <td>${esc(employee.dept_name || '-')}</td>
                <td>${esc(employee.position || '-')}</td>
                <td>${badge(employee.status)}</td>
              </tr>
            `).join('') || '<tr><td colspan="5" class="empty">Chưa có nhân viên</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function employeesView() {
  return `
    <div class="page-head">
      <div><p>Hồ sơ nhân sự lưu trong MySQL</p></div>
      ${canManageHR() ? '<button class="btn primary" id="add-employee">＋ Thêm nhân viên</button>' : ''}
    </div>

    <div class="card table-card">
      <div class="toolbar">
        <div class="search">
          <input id="employee-search" placeholder="Tìm tên, mã, email, số điện thoại..." autocomplete="off">
        </div>
      </div>

      <div class="responsive-table">
        <table>
          <thead>
            <tr>
              <th>Mã</th>
              <th>Nhân viên</th>
              <th>Phòng ban</th>
              <th>Chức vụ</th>
              <th>${isManager() ? 'Lương (ẩn)' : 'Lương'}</th>
              <th>Trạng thái</th>
              ${canManageHR() ? '<th>Thao tác</th>' : ''}
            </tr>
          </thead>
          <tbody id="employee-rows"></tbody>
        </table>
      </div>
    </div>
  `;
}

function fillEmployeeRows() {
  const query = ($('#employee-search')?.value || '').trim().toLowerCase();
  const rows = $('#employee-rows');
  if (!rows) return;

  const filtered = state.employees.filter((employee) =>
    [employee.code, employee.full_name, employee.email, employee.phone]
      .join(' ')
      .toLowerCase()
      .includes(query),
  );

  rows.innerHTML = filtered.map((employee) => `
    <tr>
      <td>${esc(employee.code)}</td>
      <td>
        <div class="emp">
          <div class="mini-avatar">${employeeInitials(employee.full_name)}</div>
          <div>
            <b>${esc(employee.full_name)}</b>
            <span class="sub">${esc(employee.email || '')}</span>
          </div>
        </div>
      </td>
      <td>${esc(employee.dept_name || '-')}</td>
      <td>${esc(employee.position || '-')}</td>
      <td>${isManager() ? '—' : money(employee.base_salary)}</td>
      <td>${badge(employee.status)}</td>
      ${canManageHR() ? `
        <td>
          <div class="actions">
            <button class="action edit-employee" data-id="${employee.id}">Sửa</button>
            <button class="action danger del-employee" data-id="${employee.id}">Xóa</button>
          </div>
        </td>
      ` : ''}
    </tr>
  `).join('') || `<tr><td colspan="${canManageHR() ? 7 : 6}" class="empty">Không có dữ liệu</td></tr>`;
}

function departmentsView() {
  return `
    <div class="page-head">
      <div><p>Quản lý cơ cấu tổ chức</p></div>
      ${canManageHR() ? '<button class="btn primary" id="add-department">＋ Thêm phòng ban</button>' : ''}
    </div>

    <div class="grid dept-grid">
      ${state.departments.map((department) => `
        <div class="card dept-card">
          <div class="card-head">
            <h3>${esc(department.name)}</h3>
            <b>${esc(department.code)}</b>
          </div>
          <p>${esc(department.description || '')}</p>
          <div class="dept-count">${esc(department.employee_count)}</div>
          <div class="dept-meta">nhân viên</div>
          ${canManageHR() ? `
            <div class="actions" style="margin-top: 16px">
              <button class="action edit-department" data-id="${department.id}">Sửa</button>
              <button class="action danger del-department" data-id="${department.id}">Xóa</button>
            </div>
          ` : ''}
        </div>
      `).join('') || '<div class="card"><p>Chưa có phòng ban.</p></div>'}
    </div>
  `;
}

function attendanceView() {
  const selectedEmployeeId = Number(state.attendanceEmployeeId || 0);
  const selectedEmployee = state.employees.find(
    (employee) => Number(employee.id) === selectedEmployeeId,
  );
  const month = state.attendanceMonth || currentMonth();
  const attendance = Array.isArray(state.attendance) ? state.attendance : [];

  const daysWorked = attendance.filter((item) => ['present', 'late'].includes(item.status)).length;
  const earlyDays = attendance.filter((item) => item.arrival_status === 'early').length;
  const lateDays = attendance.filter((item) => item.arrival_status === 'late' || item.status === 'late').length;
  const earlyDepartureDays = attendance.filter((item) => item.departure_status === 'early_departure').length;
  const totalLateMinutes = attendance.reduce((sum, item) => sum + Number(item.late_minutes || 0), 0);
  const totalEarlyDepartureMinutes = attendance.reduce((sum, item) => sum + Number(item.early_departure_minutes || 0), 0);
  const absentDays = attendance.filter((item) => item.status === 'absent').length;
  const leaveDays = attendance.filter((item) => item.status === 'leave').length;
  const regularHours = attendance.reduce((sum, item) => sum + Number(item.regular_minutes || 0), 0) / 60;
  const overtimeHours = attendance.reduce((sum, item) => sum + Number(item.overtime_hours || 0), 0);
  const overtimePay = attendance.reduce((sum, item) => sum + Number(item.overtime_pay || 0), 0);

  return `
    <div class="page-head">
      <div>
        <p>Tra cứu chấm công theo từng nhân viên và từng tháng. Giờ công được tính theo ca đã phân; ngày chưa phân ca dùng ca hành chính 08:00–17:00, nghỉ 12:00–13:00.</p>
      </div>
      ${canManageApproval() ? '<button class="btn primary" id="add-attendance">＋ Chấm công</button>' : ''}
    </div>

    <div class="card table-card">
      <div class="toolbar attendance-toolbar">
        <div class="field inline-field">
          <label for="attendance-employee">Nhân viên</label>
          <select id="attendance-employee">
            ${state.employees.map((employee) => `
              <option value="${employee.id}" ${Number(employee.id) === selectedEmployeeId ? 'selected' : ''}>
                ${esc(employee.code)} - ${esc(employee.full_name)}
              </option>
            `).join('') || '<option value="">Chưa có nhân viên</option>'}
          </select>
        </div>

        <div class="field inline-field">
          <label for="attendance-month">Tháng</label>
          <input id="attendance-month" type="month" value="${esc(month)}">
        </div>

        <div class="attendance-filter-actions">
          <button class="btn" id="attendance-refresh" type="button">↻ Xem chấm công</button>
          <button class="btn primary" id="export-attendance" type="button" ${state.attendanceLoading || !selectedEmployee ? 'disabled' : ''}>
            ⇩ Xuất Excel
          </button>
        </div>
      </div>
    </div>

    <div class="attendance-heading">
      <div>
        <h3>${esc(selectedEmployee?.full_name || 'Chưa chọn nhân viên')}</h3>
        <span>
          ${esc(selectedEmployee?.code || '-')} · Tháng ${month ? esc(month.split('-')[1] + '/' + month.split('-')[0]) : '-'}
        </span>
      </div>
      ${state.attendanceLoading ? '<span class="badge blue">Đang tải...</span>' : ''}
    </div>

    <div class="grid stats attendance-summary">
      ${[
        ['Ngày công', daysWorked],
        ['Giờ làm thường', regularHours.toLocaleString('vi-VN', { maximumFractionDigits: 2 })],
        ['Đến sớm', earlyDays],
        ['Đi muộn', lateDays],
        ['Về sớm', earlyDepartureDays],
        ['Tổng phút đi muộn', totalLateMinutes],
        ['Tổng phút về sớm', totalEarlyDepartureMinutes],
        ['Tăng ca (giờ)', overtimeHours.toLocaleString('vi-VN', { maximumFractionDigits: 2 })],
        ...(isManager() ? [] : [['Tiền tăng ca', money(overtimePay)]]),
        ['Vắng', absentDays],
        ['Nghỉ', leaveDays],
      ].map(([label, value]) => `
        <div class="stat">
          <div class="stat-top"><span class="stat-label">${label}</span></div>
          <div class="stat-value">${value}</div>
        </div>
      `).join('')}
    </div>

    <div class="card table-card">
      <div class="card-head">
        <div>
          <h3>Lịch chấm công tháng ${month ? esc(month.split('-')[1] + '/' + month.split('-')[0]) : ''}</h3>
          <span>Chỉ hiển thị dữ liệu của nhân viên đang chọn</span>
        </div>
      </div>

      <div class="responsive-table">
        <table>
          <thead>
            <tr>
              <th>Ngày</th>
              <th>Thứ</th>
              <th>Ca áp dụng</th>
              <th>Giờ vào</th>
              <th>Tình trạng vào</th>
              <th>Giờ ra</th>
              <th>Tình trạng ra</th>
              <th>Giờ làm thường</th>
              <th>Tăng ca (giờ)</th>
              <th>Tiền tăng ca</th>
              <th>Trạng thái ngày</th>
              <th>Ghi chú</th>
              ${canEditAttendance() ? '<th>Thao tác</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${attendance.map((item) => `
              <tr>
                <td><b>${esc(item.work_date)}</b></td>
                <td>${esc(weekdayName(item.work_date))}</td>
                <td><b>${esc(item.shift_name || 'Ca hành chính mặc định')}</b><small>${esc(String(item.shift_start_time || '08:00').slice(0,5))}–${esc(String(item.shift_end_time || '17:00').slice(0,5))}</small></td>
                <td>${esc(item.check_in || '-')}</td>
                <td>${badge(item.arrival_status || 'not_checked')}</td>
                <td>${esc(item.check_out || '-')}</td>
                <td>${badge(item.departure_status || 'not_checked')}</td>
                <td>${item.calculation_status === 'invalid' ? `<span class="badge red" title="${esc(item.calculation_error || 'Cấu hình ca không hợp lệ')}">Cần cấu hình ca</span>` : Number(item.regular_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}</td>
                <td>${Number(item.overtime_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}</td>
                <td><b>${isManager() ? '—' : money(item.overtime_pay)}</b></td>
                <td>${badge(item.status)}</td>
                <td>${esc(item.note || '-')}</td>
                ${canEditAttendance() ? `
                  <td>
                    <button class="action edit-attendance" data-id="${item.id}" type="button">Sửa</button>
                  </td>
                ` : ''}
              </tr>
            `).join('') || `
              <tr>
                <td colspan="${canEditAttendance() ? 13 : 12}" class="empty">
                  Chưa có dữ liệu chấm công của ${esc(selectedEmployee?.full_name || 'nhân viên')} trong tháng này.
                </td>
              </tr>
            `}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card table-card">
      <div class="card-head"><div><h3>Nhật ký chỉnh sửa chấm công</h3>
        <span>Ghi người chỉnh sửa, thời điểm, lý do, trước và sau khi sửa (tối đa 250 bản ghi/tháng).</span></div></div>
      <div class="responsive-table"><table>
        <thead><tr><th>Thời điểm sửa</th><th>Người sửa</th><th>Lý do</th><th>Trước khi sửa</th><th>Sau khi sửa</th></tr></thead>
        <tbody>${(state.attendanceHistory || []).map((log) => {
          let oldData = {}, newData = {};
          try { oldData = JSON.parse(log.old_data || '{}'); } catch (e) {}
          try { newData = JSON.parse(log.new_data || '{}'); } catch (e) {}
          const describe = (r) => `${r.work_date || '-'} · ${r.check_in || '-'} → ${r.check_out || '-'} · ${r.status || '-'}`;
          return `<tr><td>${esc(log.changed_at)}</td><td>${esc(log.changed_by_name || log.changed_by_username || 'Tài khoản đã xóa')}</td>
            <td>${esc(log.reason)}</td><td>${esc(describe(oldData))}</td><td>${esc(describe(newData))}</td></tr>`;
        }).join('') || '<tr><td colspan="5" class="empty">Chưa có lịch sử sửa chấm công trong tháng.</td></tr>'}</tbody>
      </table></div>
    </div>
  `;
}

function weekdayName(dateValue) {
  const date = new Date(`${dateValue}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '-';

  return new Intl.DateTimeFormat('vi-VN', { weekday: 'long' }).format(date);
}

// -----------------------------------------------------------------------------
// XUẤT CHẤM CÔNG RA EXCEL XLSX (KHÔNG CẦN THƯ VIỆN BÊN NGOÀI)
// -----------------------------------------------------------------------------

function xmlEscape(value) {
  return String(value ?? '').replace(/[&<>\"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '\"': '&quot;',
  })[character]);
}

function excelColumnName(index) {
  let name = '';
  let value = index;

  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }

  return name;
}

function excelCell(reference, value, styleId = 0) {
  const style = styleId ? ` s="${styleId}"` : '';
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${reference}"${style} t="n"><v>${value}</v></c>`;
  }

  return `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function excelRow(rowNumber, values, options = {}) {
  const { styleId = 0, height = null, styleByColumn = {} } = options;
  const heightAttribute = height ? ` ht="${height}" customHeight="1"` : '';
  const cells = values.map((value, index) => {
    const reference = `${excelColumnName(index + 1)}${rowNumber}`;
    return excelCell(reference, value, styleByColumn[index] ?? styleId);
  }).join('');

  return `<row r="${rowNumber}"${heightAttribute}>${cells}</row>`;
}

function crc32(bytes) {
  let crc = 0xFFFFFFFF;

  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xEDB88320 : 0);
    }
  }

  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function concatUint8Arrays(arrays) {
  const totalLength = arrays.reduce((total, item) => total + item.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;

  for (const item of arrays) {
    result.set(item, offset);
    offset += item.length;
  }

  return result;
}

function createStoredZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((Math.max(1980, now.getFullYear()) - 1980) << 9)
    | ((now.getMonth() + 1) << 5)
    | now.getDate();
  let localOffset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const checksum = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034B50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true); // UTF-8 filenames
    localView.setUint16(8, 0, true); // Stored, no compression
    localView.setUint16(10, dosTime, true);
    localView.setUint16(12, dosDate, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, dataBytes.length, true);
    localView.setUint32(22, dataBytes.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localView.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);
    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014B50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, dosTime, true);
    centralView.setUint16(14, dosDate, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, dataBytes.length, true);
    centralView.setUint32(24, dataBytes.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, localOffset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    localOffset += localHeader.length + dataBytes.length;
  }

  const centralDirectory = concatUint8Arrays(centralParts);
  const localData = concatUint8Arrays(localParts);
  const endRecord = new Uint8Array(22);
  const endView = new DataView(endRecord.buffer);
  endView.setUint32(0, 0x06054B50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralDirectory.length, true);
  endView.setUint32(16, localData.length, true);
  endView.setUint16(20, 0, true);

  return new Blob([localData, centralDirectory, endRecord], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function buildAttendanceWorkbook(employee, month, attendance) {
  const statusLabels = {
    present: 'Có mặt',
    late: 'Đi muộn',
    absent: 'Vắng',
    leave: 'Nghỉ',
  };
  const rows = [];
  const daysWorked = attendance.filter((item) => ['present', 'late'].includes(item.status)).length;
  const earlyDays = attendance.filter((item) => item.arrival_status === 'early').length;
  const lateDays = attendance.filter((item) => item.arrival_status === 'late' || item.status === 'late').length;
  const earlyDepartureDays = attendance.filter((item) => item.departure_status === 'early_departure').length;
  const absentDays = attendance.filter((item) => item.status === 'absent').length;
  const leaveDays = attendance.filter((item) => item.status === 'leave').length;
  const overtimeMinutes = attendance.reduce((sum, item) => sum + Number(item.overtime_minutes || 0), 0);
  const overtimeHours = overtimeMinutes / 60;
  const overtimePay = attendance.reduce((sum, item) => sum + Number(item.overtime_pay || 0), 0);
  const displayMonth = month ? `${month.slice(5, 7)}/${month.slice(0, 4)}` : '-';
  const exportedAt = new Intl.DateTimeFormat('vi-VN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());

  rows.push(excelRow(1, ['BÁO CÁO CHẤM CÔNG VÀ TĂNG CA'], { styleId: 1, height: 30 }));
  rows.push(excelRow(2, [
    'Mã nhân viên', employee?.code || '-', 'Họ và tên', employee?.full_name || '-', 'Tháng', displayMonth,
  ], { styleByColumn: { 0: 2, 2: 2, 4: 2 }, height: 23 }));
  rows.push(excelRow(3, [
    'Ngày công', daysWorked, 'Đến sớm', earlyDays, 'Đi muộn', lateDays,
  ], { styleByColumn: { 0: 2, 2: 2, 4: 2 }, height: 23 }));
  rows.push(excelRow(4, [
    'Về sớm', earlyDepartureDays, 'Tăng ca (giờ)', Number(overtimeHours.toFixed(2)), 'Tiền tăng ca', isManager() ? 'Theo quyền HR' : Math.round(overtimePay),
  ], { styleByColumn: { 0: 2, 2: 2, 4: 2 }, height: 23 }));
  rows.push(excelRow(5, [
    'Vắng', absentDays, 'Nghỉ', leaveDays, 'Ngày xuất', exportedAt,
  ], { styleByColumn: { 0: 2, 2: 2, 4: 2 }, height: 23 }));
  rows.push(excelRow(6, []));
  rows.push(excelRow(7, [
    'Ngày', 'Thứ', 'Giờ vào', 'Tình trạng vào', 'Giờ ra', 'Tình trạng ra',
    'Tăng ca (giờ)', 'Tiền tăng ca (VND)', 'Trạng thái ngày', 'Ghi chú', 'Giờ thường', 'Ca áp dụng',
  ], { styleId: 3, height: 34 }));

  const orderedAttendance = [...attendance].sort((a, b) => String(a.work_date).localeCompare(String(b.work_date)));
  orderedAttendance.forEach((item, index) => {
    const rowNumber = index + 8;
    const arrivalLabels = {
      early: 'Đến sớm', ontime: 'Đúng giờ', late: 'Đi muộn', not_checked: 'Chưa chấm',
    };
    const departureLabels = {
      early_departure: 'Về sớm', ontime_departure: 'Đúng giờ', overtime: 'Tăng ca', not_checked: 'Chưa chấm',
    };
    rows.push(excelRow(rowNumber, [
      item.work_date || '-',
      weekdayName(item.work_date),
      item.check_in || '-',
      arrivalLabels[item.arrival_status] || '-',
      item.check_out || '-',
      departureLabels[item.departure_status] || '-',
      Number(Number(item.overtime_hours || 0).toFixed(2)),
      isManager() ? '—' : Math.round(Number(item.overtime_pay || 0)),
      statusLabels[item.status] || item.status || '-',
      item.note || '-',
      Number(Number(item.regular_hours || 0).toFixed(2)),
      `${item.shift_name || 'Ca hành chính mặc định'} (${String(item.shift_start_time || '08:00').slice(0,5)}-${String(item.shift_end_time || '17:00').slice(0,5)})`,
    ], { styleId: 4, height: 24 }));
  });

  const lastRow = Math.max(7, orderedAttendance.length + 7);
  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <dimension ref="A1:L${lastRow}"/>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="7" topLeftCell="A8" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A8" sqref="A8"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>
    <col min="1" max="1" width="14" customWidth="1"/>
    <col min="2" max="2" width="14" customWidth="1"/>
    <col min="3" max="3" width="13" customWidth="1"/>
    <col min="4" max="4" width="18" customWidth="1"/>
    <col min="5" max="5" width="13" customWidth="1"/>
    <col min="6" max="6" width="18" customWidth="1"/>
    <col min="7" max="7" width="15" customWidth="1"/>
    <col min="8" max="8" width="22" customWidth="1"/>
    <col min="9" max="9" width="18" customWidth="1"/>
    <col min="10" max="10" width="38" customWidth="1"/>
    <col min="11" max="11" width="17" customWidth="1"/>
    <col min="12" max="12" width="32" customWidth="1"/>
  </cols>
  <sheetData>${rows.join('')}</sheetData>
  <autoFilter ref="A7:L${lastRow}"/>
  <mergeCells count="1"><mergeCell ref="A1:L1"/></mergeCells>
  <pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
  <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="3">
    <font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><color rgb="FFFFFFFF"/><sz val="16"/><name val="Calibri"/><family val="2"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left style="thin"><color rgb="FFD1D5DB"/></left><right style="thin"><color rgb="FFD1D5DB"/></right><top style="thin"><color rgb="FFD1D5DB"/></top><bottom style="thin"><color rgb="FFD1D5DB"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Cham cong va tang ca" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;

  return createStoredZip([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRels },
    { name: 'xl/worksheets/sheet1.xml', content: worksheetXml },
    { name: 'xl/styles.xml', content: stylesXml },
  ]);
}

function buildPayrollWorkbook(month, payrollRows) {
  const displayMonth = month ? `${month.slice(5, 7)}/${month.slice(0, 4)}` : 'Tất cả các tháng';
  const exportedAt = new Intl.DateTimeFormat('vi-VN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  // Dùng lương thực lĩnh đã tính theo giờ trên máy chủ, không tự nhân số ngày công.
  const totalNet = payrollRows.reduce((sum, item) => sum + Number(item.net_salary || 0), 0);
  const totalOvertime = payrollRows.reduce((sum, item) => sum + Number(item.overtime_pay || 0), 0);
  const totalHours = payrollRows.reduce((sum, item) => sum + Number(item.overtime_hours || 0), 0);
  const rows = [];

  rows.push(excelRow(1, ['BÁO CÁO BẢNG LƯƠNG THEO THÁNG'], { styleId: 1, height: 30 }));
  rows.push(excelRow(2, ['Kỳ lương', displayMonth, 'Ngày xuất', exportedAt], {
    styleByColumn: { 0: 2, 2: 2 }, height: 23,
  }));
  rows.push(excelRow(3, [
    'Số bảng lương', payrollRows.length,
    'Tổng giờ tăng ca', Number(totalHours.toFixed(2)),
    'Tổng tiền tăng ca', Math.round(totalOvertime),
    'Tổng thực lĩnh', Math.round(totalNet),
  ], { styleByColumn: { 0: 2, 2: 2, 4: 2, 6: 2, 5: 5, 7: 5 }, height: 24 }));
  rows.push(excelRow(4, []));
  rows.push(excelRow(5, [
    'Tháng lương', 'Mã nhân viên', 'Họ và tên', 'Lương cơ bản', 'Phụ cấp',
    'Thưởng', 'Khấu trừ', 'Tăng ca (giờ)', 'Tiền tăng ca', 'Thực lĩnh', 'Trạng thái',
    'Giờ làm thường', 'Lương theo giờ thực tế',
  ], { styleId: 3, height: 34 }));

  const orderedPayroll = [...payrollRows].sort((a, b) => {
    const monthComparison = String(a.pay_month || '').localeCompare(String(b.pay_month || ''));
    if (monthComparison !== 0) return monthComparison;
    return String(a.code || '').localeCompare(String(b.code || ''), 'vi');
  });

  orderedPayroll.forEach((item, index) => {
    const rowNumber = index + 6;
    rows.push(excelRow(rowNumber, [
      item.pay_month || '-',
      item.code || '-',
      item.full_name || '-',
      Math.round(Number(item.base_salary || 0)),
      Math.round(Number(item.allowance || 0)),
      Math.round(Number(item.bonus || 0)),
      Math.round(Number(item.deduction || 0)),
      Number(Number(item.overtime_hours || 0).toFixed(2)),
      Math.round(Number(item.overtime_pay || 0)),
      Math.round(Number(item.net_salary || 0)),
      payrollStatusLabel(item.status),
      Number(Number(item.regular_hours || 0).toFixed(2)),
      Math.round(Number(item.regular_pay || 0)),
    ], {
      styleId: 4,
      styleByColumn: { 3: 5, 4: 5, 5: 5, 6: 5, 8: 5, 9: 5, 12: 5 },
      height: 24,
    }));
  });

  const lastDataRow = Math.max(5, orderedPayroll.length + 5);
  const totalRow = lastDataRow + 1;
  rows.push(excelRow(totalRow, [
    'TỔNG CỘNG', '', '',
    Math.round(orderedPayroll.reduce((sum, item) => sum + Number(item.base_salary || 0), 0)),
    Math.round(orderedPayroll.reduce((sum, item) => sum + Number(item.allowance || 0), 0)),
    Math.round(orderedPayroll.reduce((sum, item) => sum + Number(item.bonus || 0), 0)),
    Math.round(orderedPayroll.reduce((sum, item) => sum + Number(item.deduction || 0), 0)),
    Number(totalHours.toFixed(2)),
    Math.round(totalOvertime),
    Math.round(totalNet),
    '',
    Number((orderedPayroll.reduce((sum, item) => sum + Number(item.regular_minutes || 0), 0) / 60).toFixed(2)),
    Math.round(orderedPayroll.reduce((sum, item) => sum + Number(item.regular_pay || 0), 0)),
  ], {
    styleId: 3,
    styleByColumn: { 3: 5, 4: 5, 5: 5, 6: 5, 8: 5, 9: 5, 12: 5 },
    height: 26,
  }));

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <dimension ref="A1:M${totalRow}"/>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A6" sqref="A6"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>
    <col min="1" max="1" width="14" customWidth="1"/>
    <col min="2" max="2" width="17" customWidth="1"/>
    <col min="3" max="3" width="30" customWidth="1"/>
    <col min="4" max="7" width="18" customWidth="1"/>
    <col min="8" max="8" width="15" customWidth="1"/>
    <col min="9" max="10" width="20" customWidth="1"/>
    <col min="11" max="11" width="17" customWidth="1"/>
    <col min="12" max="12" width="19" customWidth="1"/>
    <col min="13" max="13" width="23" customWidth="1"/>
  </cols>
  <sheetData>${rows.join('')}</sheetData>
  <autoFilter ref="A5:M${lastDataRow}"/>
  <mergeCells count="1"><mergeCell ref="A1:M1"/></mergeCells>
  <pageMargins left="0.25" right="0.25" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
  <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0;[Red]-#,##0"/></numFmts>
  <fonts count="3">
    <font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><color rgb="FFFFFFFF"/><sz val="16"/><name val="Calibri"/><family val="2"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left style="thin"><color rgb="FFD1D5DB"/></left><right style="thin"><color rgb="FFD1D5DB"/></right><top style="thin"><color rgb="FFD1D5DB"/></top><bottom style="thin"><color rgb="FFD1D5DB"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="6">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Bang luong" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;

  return createStoredZip([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRels },
    { name: 'xl/worksheets/sheet1.xml', content: worksheetXml },
    { name: 'xl/styles.xml', content: stylesXml },
  ]);
}

function payrollStatusLabel(status) {
  const labels = {
    draft: 'Nháp',
    pending: 'Chờ duyệt',
    approved: 'Đã duyệt',
    paid: 'Đã trả lương',
    unpaid: 'Chưa thanh toán',
    cancelled: 'Đã hủy',
  };
  return labels[String(status || '').toLowerCase()] || status || '-';
}

function downloadWorkbook(workbook, filename) {
  const url = URL.createObjectURL(workbook);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function exportPayrollToExcel(employeePortal = false) {
  const monthInput = employeePortal ? $('#employee-payroll-month-filter') : $('#payroll-month-filter');
  const month = monthInput ? monthInput.value : (state.payrollMonthFilter || '');
  state.payrollMonthFilter = month || '';
  const visiblePayroll = filterPayrollByMonth(state.payroll || [], month || '');

  if (!visiblePayroll.length) {
    notify(month ? `Không có bảng lương trong tháng ${month}.` : 'Không có dữ liệu bảng lương để xuất.', 'error');
    return;
  }

  const workbook = buildPayrollWorkbook(month, visiblePayroll);
  const safeMonth = month || 'tat_ca_cac_thang';
  downloadWorkbook(workbook, `Bang_luong_${safeMonth}.xlsx`);
  notify(`Đã xuất ${visiblePayroll.length} bảng lương${month ? ` tháng ${month.split('-').reverse().join('/')}` : ' của tất cả các tháng'}.`);
}

function exportAttendanceToExcel() {
  const employeeId = Number($('#attendance-employee')?.value || state.attendanceEmployeeId || 0);
  const month = $('#attendance-month')?.value || state.attendanceMonth || currentMonth();
  const employee = state.employees.find((item) => Number(item.id) === employeeId);

  if (!employeeId || !employee) {
    notify('Vui lòng chọn nhân viên cần xuất chấm công.', 'error');
    return;
  }

  if (state.attendanceLoading) {
    notify('Đang tải dữ liệu chấm công. Vui lòng thử lại sau.', 'error');
    return;
  }

  if (employeeId !== Number(state.attendanceEmployeeId) || month !== state.attendanceMonth) {
    state.attendanceEmployeeId = employeeId;
    state.attendanceMonth = month;
    loadAttendanceData().catch(reportError);
    notify('Bộ lọc đã thay đổi. Chờ dữ liệu tải xong rồi xuất Excel nhé.', 'error');
    return;
  }

  const workbook = buildAttendanceWorkbook(employee, month, state.attendance || []);
  const url = URL.createObjectURL(workbook);
  const anchor = document.createElement('a');
  const safeEmployeeCode = String(employee.code || employee.id).replace(/[^a-zA-Z0-9_-]/g, '_');
  anchor.href = url;
  anchor.download = `Cham_cong_${safeEmployeeCode}_${month}.xlsx`;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  notify(`Đã xuất chấm công ${employee.full_name} tháng ${month.split('-').reverse().join('/')}.`);
}

async function loadAttendanceData(renderAfter = true) {
  const employeeId = Number(state.attendanceEmployeeId || 0);
  const month = state.attendanceMonth || currentMonth();

  if (!employeeId) {
    state.attendance = [];
    if (renderAfter) render();
    return;
  }

  // Xóa dữ liệu lọc cũ trước khi chọn nhân viên hoặc tháng khác,
  // tránh xuất nhầm dữ liệu cũ nếu yêu cầu mới thất bại.
  state.attendance = [];
  state.attendanceLoading = true;
  if (renderAfter) render();

  try {
    const [data, history] = await Promise.all([
      api(`attendance&employee_id=${encodeURIComponent(employeeId)}&month=${encodeURIComponent(month)}`),
      api(`attendance-history&employee_id=${encodeURIComponent(employeeId)}&month=${encodeURIComponent(month)}`),
    ]);
    state.attendance = Array.isArray(data) ? data : [];
    state.attendanceHistory = Array.isArray(history) ? history : [];
  } finally {
    state.attendanceLoading = false;
  }

  if (renderAfter) render();
}

function leaveView() {
  const visibleLeaves = filterLeavesByMonth(state.leaves, state.leaveMonthFilter);
  const pendingCount = visibleLeaves.filter((item) => item.status === 'pending').length;
  const monthLabel = state.leaveMonthFilter || 'Tất cả các tháng';

  return `
    <div class="page-head">
      <div>
        <p>Quản lý và phê duyệt đơn nghỉ phép</p>
        <p>Đang xem: <b>${esc(monthLabel)}</b> · ${visibleLeaves.length} đơn · ${pendingCount} đơn chờ duyệt</p>
      </div>
      <button class="btn primary" id="add-leave">＋ Tạo đơn</button>
    </div>

    <div class="card month-filter-panel">
      <label class="month-filter" for="leave-month-filter">
        <span>Chọn tháng nghỉ phép</span>
        <input type="month" id="leave-month-filter" value="${esc(state.leaveMonthFilter)}">
      </label>
      <button class="btn sm" id="leave-month-all">Tất cả các tháng</button>
      <span class="sub">Đơn nghỉ được hiển thị nếu khoảng nghỉ có giao với tháng đã chọn.</span>
    </div>

    <div class="card table-card">
      <div class="responsive-table">
        <table>
          <thead>
            <tr>
              <th>Nhân viên</th>
              <th>Loại</th>
              <th>Thời gian</th>
              <th>Số ngày</th>
              <th>Trạng thái</th>
              ${canManageApproval() ? '<th>Thao tác</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${visibleLeaves.map((item) => `
              <tr>
                <td>${esc(item.employee_name)} <span class="sub">${esc(item.code || '')}</span></td>
                <td>${esc(item.type)}</td>
                <td>${esc(item.from_date)} → ${esc(item.to_date)}</td>
                <td>${esc(item.days)}</td>
                <td>${badge(item.status)}</td>
                ${canManageApproval() ? `
                  <td>
                    ${item.status === 'pending' ? `
                      <div class="actions">
                        <button class="action approve-leave" data-id="${item.id}">Duyệt</button>
                        <button class="action danger reject-leave" data-id="${item.id}">Từ chối</button>
                      </div>
                    ` : '<span class="sub">Đã xử lý</span>'}
                  </td>
                ` : ''}
              </tr>
            `).join('') || `<tr><td colspan="${canManageApproval() ? 6 : 5}" class="empty">Không có đơn nghỉ trong tháng đã chọn</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function payrollView() {
  const visiblePayroll = filterPayrollByMonth(state.payroll, state.payrollMonthFilter);
  const total = visiblePayroll.reduce((sum, item) => sum + Number(item.net_salary || 0), 0);
  const editable = isAdmin();
  const approver = canViewPayroll();
  const monthLabel = state.payrollMonthFilter || 'Tất cả các tháng';

  return `
    <div class="page-head">
      <div>
        <p>Tổng thực lĩnh theo giờ của kỳ đang xem (đã cộng tiền tăng ca): <b>${money(total)}</b></p>
        <p>Đang xem: <b>${esc(monthLabel)}</b> · ${visiblePayroll.length} bảng lương</p>
      </div>
      <div class="head-actions">
        <button class="btn" id="reload-payroll">↻ Đồng bộ lại chấm công</button>
        <button class="btn" id="export-payroll">⇩ Xuất Excel</button>
        ${editable ? '<button class="btn primary" id="add-payroll">＋ Lập bổ sung bảng lương</button>' : ''}
      </div>
    </div>

    <div class="card month-filter-panel">
      <label class="month-filter" for="payroll-month-filter">
        <span>Chọn tháng lương</span>
        <input type="month" id="payroll-month-filter" value="${esc(state.payrollMonthFilter)}">
      </label>
      <button class="btn sm" id="payroll-month-all">Tất cả các tháng</button>
      <span class="sub">Xuất Excel sẽ dùng đúng bộ lọc tháng đang chọn.</span>
      <p class="sub full">Tự động tạo bảng lương nháp cho nhân viên đang làm việc khi mở dữ liệu lần đầu trong tháng mới. Bảng lương đã tồn tại không bị ghi đè; lương thường được tính theo giờ thực tế, tiền tăng ca tự cập nhật theo chấm công. Chỉ Admin sửa được bảng lương nháp. Khi duyệt, số tiền được chốt và khóa; chỉ Admin được mở khóa với lý do để sửa, sau đó phải duyệt lại.</p>
    </div>

    <div class="card table-card">
      <div class="responsive-table">
        <table>
          <thead>
            <tr>
              <th>Tháng</th>
              <th>Mã</th>
              <th>Nhân viên</th>
              <th>Lương cơ bản/tháng</th>
              <th>Giờ thường</th>
              <th>Lương giờ thực tế</th>
              <th>Phụ cấp</th>
              <th>Thưởng</th>
              <th>Khấu trừ</th>
              <th>Tăng ca (giờ)</th>
              <th>Tiền tăng ca</th>
              <th>Thực lĩnh</th>
              <th>Trạng thái</th>
              ${approver ? '<th>Thao tác</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${visiblePayroll.map((item) => `
              <tr>
                <td>${esc(item.pay_month)}</td>
                <td>${esc(item.code || '-')}</td>
                <td>${esc(item.full_name)}</td>
                <td>${money(item.base_salary)}</td>
                <td>${item.legacy_snapshot ? '—' : Number(item.regular_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}</td>
                <td>${item.legacy_snapshot ? '—' : money(item.regular_pay)}</td>
                <td>${money(item.allowance)}</td>
                <td>${money(item.bonus)}</td>
                <td>${money(item.deduction)}</td>
                <td>${item.legacy_snapshot ? '—' : Number(item.overtime_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}</td>
                <td>${item.legacy_snapshot ? '—' : money(item.overtime_pay)}</td>
                <td><b>${money(item.net_salary)}</b></td>
                <td>${badge(item.status)} ${item.is_locked ? '<span class="badge blue">🔒 Đã khóa</span>' : ''} ${Number(item.invalid_attendance_records || 0) > 0 ? `<span class="badge red" title="Có bản ghi chấm công chưa thể tính do cấu hình ca/giờ không hợp lệ">Cần kiểm tra công (${Number(item.invalid_attendance_records)})</span>` : ''}</td>
                ${approver ? `
                  <td>
                    <div class="actions">
                      ${['draft', 'pending'].includes(String(item.status || '').toLowerCase())
                        ? `<button class="action approve-payroll" data-id="${item.id}" type="button">Duyệt</button>`
                        : ''}
                      ${String(item.status || '').toLowerCase() === 'approved'
                        ? `<button class="action mark-payroll-paid" data-id="${item.id}" type="button">Đã trả lương</button>`
                        : ''}
                      ${editable && !item.is_locked ? `<button class="action edit-payroll" data-id="${item.id}" type="button">Sửa</button>` : ''}
                      ${editable && item.is_locked ? `<button class="action unlock-payroll" data-id="${item.id}" type="button">🔓 Mở khóa</button>` : ''}
                    </div>
                  </td>
                ` : ''}
              </tr>
            `).join('') || `<tr><td colspan="${approver ? 14 : 13}" class="empty">Không có bảng lương trong tháng đã chọn</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function scheduleView() {
  const personal = isEmployee();
  const month = state.scheduleMonth;
  const employeeList = personal ? [] : state.employees;
  const selectedId = Number(state.scheduleEmployeeId || 0);
  const rows = (state.schedule || []).filter((row) => !selectedId || Number(row.employee_id) === selectedId);
  return `
    <div class="page-head"><div><p>Phân công lịch làm việc theo ngày và ca cho từng nhân viên.</p>
      <p class="sub">Bản tuần 4 đã tính giờ công theo ca được phân và trừ đúng khoảng nghỉ. Ngày chưa phân ca dùng ca hành chính mặc định 08:00–17:00, nghỉ 12:00–13:00. Ca qua đêm là nội dung tuần 5.</p></div>
      <div class="head-actions">
        ${!personal ? '<button class="btn primary" id="assign-shift">＋ Phân ca</button>' : ''}
        ${canManageHR() && !personal ? '<button class="btn" id="add-shift">＋ Tạo ca</button>' : ''}
      </div>
    </div>
    <div class="card month-filter-panel">
      <label class="month-filter"><span>Tháng làm việc</span><input type="month" id="schedule-month" value="${esc(month)}"></label>
      ${personal ? '' : `<label class="month-filter"><span>Nhân viên</span><select id="schedule-employee">
        <option value="">Tất cả nhân viên trong phạm vi</option>
        ${employeeList.map(e => `<option value="${e.id}" ${selectedId === Number(e.id) ? 'selected' : ''}>${esc(e.code)} - ${esc(e.full_name)}</option>`).join('')}
      </select></label>`}
    </div>
    <div class="card table-card"><div class="card-head"><div><h3>Lịch làm việc tháng ${esc(month)}</h3>
      <span>${rows.length} ca đã phân công</span></div></div>
      <div class="responsive-table"><table>
      <thead><tr><th>Ngày</th>${personal ? '' : '<th>Nhân viên</th>'}<th>Ca</th><th>Giờ bắt đầu</th><th>Giờ kết thúc</th><th>Nghỉ giữa ca</th><th>Ghi chú</th>${personal ? '' : '<th>Thao tác</th>'}</tr></thead>
      <tbody>${rows.map(item=>`<tr><td>${esc(item.work_date)}</td>
        ${personal ? '' : `<td>${esc(item.employee_code)} - ${esc(item.employee_name)}</td>`}
        <td>${esc(item.shift_name)}</td><td>${esc(item.start_time)}</td><td>${esc(item.end_time)}</td>
        <td>${item.break_start && item.break_end ? `${esc(String(item.break_start).slice(0,5))}–${esc(String(item.break_end).slice(0,5))} (${esc(item.break_minutes)} phút)` : 'Không nghỉ'}</td><td>${esc(item.note || '-')}</td>
        ${personal ? '' : `<td><div class="actions"><button class="action edit-schedule" data-id="${item.id}">Sửa</button><button class="action danger del-schedule" data-id="${item.id}">Xóa</button></div></td>`}
        </tr>`).join('') || `<tr><td class="empty" colspan="${personal ? 6 : 8}">Chưa phân công ca làm trong tháng này</td></tr>`}</tbody>
      </table></div></div>
    <div class="card table-card"><div class="card-head"><div><h3>Danh mục ca làm</h3><span>Manager được xem; Admin/HR có thể tạo và chỉnh sửa ca.</span></div></div>
      <div class="responsive-table"><table><thead><tr><th>Mã ca</th><th>Tên ca</th><th>Giờ bắt đầu</th><th>Giờ kết thúc</th><th>Khoảng nghỉ</th><th>Trạng thái</th>${canManageHR() && !personal ? '<th>Thao tác</th>' : ''}</tr></thead><tbody>
      ${(state.shifts || []).map(row=>`<tr><td>${esc(row.code)}</td><td>${esc(row.name)}</td><td>${esc(row.start_time)}</td><td>${esc(row.end_time)}</td><td>${row.break_start && row.break_end ? `${esc(String(row.break_start).slice(0,5))}–${esc(String(row.break_end).slice(0,5))} (${esc(row.break_minutes)} phút)` : (Number(row.break_minutes || 0) > 0 ? '<span class="badge red">Cần cấu hình</span>' : 'Không nghỉ')}</td><td>${Number(row.active) ? 'Đang dùng' : 'Tạm ngừng'}</td>
      ${canManageHR() && !personal ? `<td><button class="action edit-shift" data-id="${row.id}">Sửa</button></td>` : ''}</tr>`).join('') || '<tr><td colspan="7" class="empty">Chưa có ca làm</td></tr>'}
      </tbody></table></div></div>`;
}

function openShiftModal(id=null) {
  if (!canManageHR()) return;
  const shift = state.shifts.find(row => Number(row.id) === Number(id)) || {};
  const defaultBreakStart = id ? String(shift.break_start || '').slice(0,5) : '12:00';
  const defaultBreakEnd = id ? String(shift.break_end || '').slice(0,5) : '13:00';
  const defaultBreakMode = id ? ((Number(shift.break_minutes || 0) > 0 || shift.break_start || shift.break_end) ? 1 : 0) : 1;
  const fields = [
    inputField('code','Mã ca',shift.code||''),
    inputField('name','Tên ca',shift.name||''),
    inputField('start_time','Giờ bắt đầu',String(shift.start_time||'08:00').slice(0,5),'time'),
    inputField('end_time','Giờ kết thúc',String(shift.end_time||'17:00').slice(0,5),'time'),
    selectField('break_mode','Nghỉ giữa ca',defaultBreakMode,[[1,'Có khoảng nghỉ'],[0,'Không nghỉ']]),
    inputField('break_start','Bắt đầu nghỉ giữa ca',defaultBreakStart,'time',{required:false}),
    inputField('break_end','Kết thúc nghỉ giữa ca',defaultBreakEnd,'time',{required:false}),
    selectField('active','Trạng thái',shift.active??1,[[1,'Đang dùng'],[0,'Tạm ngừng']]),
    '<div class="field full"><small>Nhập cả hai mốc nghỉ hoặc để trống cả hai nếu ca không có nghỉ. Hệ thống tự tính số phút nghỉ. Tuần 4 hỗ trợ ca trong cùng ngày; ca qua đêm được bổ sung ở tuần 5.</small></div>',
  ].join('');
  modal(id ? 'Sửa ca làm' : 'Tạo ca làm', fields, async el => {
    await api('work-shifts', {method:id?'PUT':'POST',body:JSON.stringify({
      id, code:$('#code',el).value.trim(), name:$('#name',el).value.trim(),
      start_time:$('#start_time',el).value, end_time:$('#end_time',el).value,
      break_mode:Number($('#break_mode',el).value),
      break_start:$('#break_start',el).value || null,
      break_end:$('#break_end',el).value || null,
      active:Number($('#active',el).value),
    })});
  });
}

function openScheduleModal(id=null) {
  if (isEmployee()) return;
  const record = state.schedule.find(row => Number(row.id)===Number(id)) || {};
  const availableShifts=state.shifts.filter(x=>Number(x.active)===1);
  if (!availableShifts.length) return notify('Hãy tạo một ca đang sử dụng trước.', 'error');
  const fields=[
    selectField('employee_id','Nhân viên',record.employee_id||state.employees[0]?.id||'',
      state.employees.map(e=>[e.id,`${e.code} - ${e.full_name}`])),
    inputField('work_date','Từ ngày',record.work_date||localDate(),'date'),
    inputField('to_date','Đến ngày (tối đa 31 ngày)',record.work_date||localDate(),'date'),
    selectField('shift_id','Ca làm',record.shift_id||availableShifts[0].id,
      availableShifts.map(c=>[c.id,`${c.name} (${String(c.start_time).slice(0,5)}–${String(c.end_time).slice(0,5)})`])),
    inputField('note','Ghi chú',record.note||'','text',{required:false,full:true}),
    '<div class="field full"><label><input id="skip_weekends" type="checkbox" style="width:auto"> Bỏ qua thứ Bảy, Chủ nhật</label></div>',
    '<div class="field full"><small>Có thể phân ca tối đa 31 ngày/lần. Mỗi nhân viên có một ca/ngày; phân lại sẽ cập nhật ca.</small></div>',
  ].join('');
  modal(id?'Sửa phân ca':'Phân ca làm việc',fields, async el=>{
    await api('work-schedule',{method:'POST',body:JSON.stringify({
      employee_id:Number($('#employee_id',el).value),work_date:$('#work_date',el).value,
      to_date:$('#to_date',el).value || $('#work_date',el).value,
      skip_weekends:$('#skip_weekends',el).checked,
      shift_id:Number($('#shift_id',el).value),note:$('#note',el).value.trim(),
    })});
    state.scheduleMonth=$('#work_date',el).value.slice(0,7);
  });
}

async function removeSchedule(id) {
  if (!confirm('Xóa phân ca này?')) return;
  try { await api(`work-schedule&id=${encodeURIComponent(id)}`,{method:'DELETE'}); await refresh(); notify('Đã xóa lịch phân ca.'); }
  catch(error){reportError(error);}
}

async function unlockPayroll(id) {
  if (!isAdmin()) return;
  const item=state.payroll.find(x=>Number(x.id)===Number(id));
  const reason=prompt(`Mở khóa bảng lương ${item?.full_name||''} - ${item?.pay_month||''}?\nNhập lý do mở khóa (tối thiểu 8 ký tự):`);
  if (reason===null) return;
  if (reason.trim().length<8) return notify('Lý do phải có ít nhất 8 ký tự.', 'error');
  if (!confirm('Bảng lương sẽ quay về trạng thái Nháp và cần duyệt lại. Tiếp tục?'))return;
  try { const res=await api('payroll-unlock',{method:'POST',body:JSON.stringify({id,reason:reason.trim()})}); await refresh(); notify(res.message); }
  catch(error){reportError(error);}
}

function usersView() {
  if (!isAdmin()) {
    return '<div class="card"><h3>Bạn không có quyền quản lý tài khoản.</h3></div>';
  }

  return `
    <div class="page-head">
      <div><p>Quản lý tài khoản và liên kết tài khoản với hồ sơ nhân viên</p></div>
      <button class="btn primary" id="add-user">＋ Tạo tài khoản</button>
    </div>

    <div class="card table-card">
      <div class="responsive-table">
        <table>
          <thead>
            <tr>
              <th>Tài khoản</th>
              <th>Họ tên</th>
              <th>Vai trò</th>
              <th>Liên kết</th>
              <th>Trạng thái</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            ${state.users.map((user) => `
              <tr>
                <td><b>${esc(user.username)}</b></td>
                <td>${esc(user.full_name)}</td>
                <td>${esc(user.role)}</td>
                <td>
                  ${user.employee_code ? `
                    <div><b>${esc(user.employee_code)}</b></div>
                    <div style="color:var(--muted);font-size:12px;margin-top:3px">${esc(user.employee_full_name || '')}</div>
                  ` : '<span style="color:var(--muted)">Chưa liên kết</span>'}
                </td>
                <td>${user.active ? badge('active') : badge('inactive')}</td>
                <td>
                  <div class="actions">
                    <button class="action edit-user" data-id="${user.id}">Sửa</button>
                    <button class="action danger del-user" data-id="${user.id}" data-username="${esc(user.username)}">Xóa</button>
                  </div>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="6" class="empty">Chưa có tài khoản</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// LƯƠNG CÁ NHÂN CHO HR VÀ MANAGER
// Mọi dữ liệu lấy từ API riêng chỉ tra cứu employee_id của tài khoản hiện tại.
// Không sử dụng state.payroll (danh sách toàn công ty của Admin/HR).
// -----------------------------------------------------------------------------

function myPayrollView() {
  const data = state.myPayroll || {};

  if (!data.linked) {
    return `
      <div class="page-head"><p>Xem lương và tiền tăng ca của chính bạn, tương tự cổng nhân viên.</p></div>
      <div class="card" style="padding:24px">
        <h3>Tài khoản chưa liên kết hồ sơ nhân viên</h3>
        <p class="sub">Vui lòng nhờ Admin vào mục Tài khoản → Sửa → Liên kết nhân viên, chọn đúng hồ sơ và lưu lại.</p>
        <p class="sub">Liên kết chỉ dùng để xác định lương cá nhân, không làm thay đổi quyền HR hoặc Manager.</p>
        <button class="btn" id="reload-my-payroll">↻ Kiểm tra lại liên kết</button>
      </div>
    `;
  }

  const rows = Array.isArray(data.rows) ? data.rows : [];
  const visible = filterPayrollByMonth(rows, state.myPayrollMonthFilter);
  const current = rows.find(item => String(item.pay_month) === currentMonth());
  // Số tạm tính theo công MỚI NHẤT được tách khỏi kỳ lương đã khóa/chốt.
  const projection = data.current_projection || null;
  const currentIsLocked = Boolean(current?.is_locked || projection?.payroll_locked);
  const latest = rows[0];
  const employee = data.employee || {};
  const numberHours = value => Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 });

  return `
    <div class="page-head">
      <div>
        <p>Thông tin lương cá nhân · <b>${esc(employee.code || '')} - ${esc(employee.full_name || state.me?.full_name || '')}</b></p>
        <p class="sub">Chỉ hiển thị bảng lương của hồ sơ liên kết với tài khoản đang đăng nhập.</p>
        <button class="btn sm" id="reload-my-payroll" type="button">↻ Đồng bộ lại giờ công</button>
      </div>
    </div>

    ${currentIsLocked ? `
      <div class="card" style="padding:14px 18px; margin-bottom:14px">
        <b>🔒 Bảng lương tháng ${esc(currentMonth())} đã khóa.</b>
        <p class="sub">Lương tạm tính bên dưới lấy theo chấm công mới nhất, nhưng bảng lương đã duyệt/đã trả vẫn giữ số tiền đã chốt. Chỉ Admin được mở khóa, điều chỉnh và duyệt lại; Manager không thể tự sửa bảng lương.</p>
      </div>
    ` : ''}

    <div class="grid employee-stats">
      <div class="stat">
        <div class="stat-label">Lương tạm tính theo giờ công tháng này</div>
        <div class="stat-value">${projection ? money(projection.net_salary) : (current ? money(current.net_salary) : '—')}</div>
        <div class="stat-note">${projection ? `Giờ thường ${numberHours(projection.regular_hours)} giờ · Tăng ca ${numberHours(projection.overtime_hours)} giờ` : 'Chưa có bảng lương tháng hiện tại'}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Bảng lương gần nhất</div>
        <div class="stat-value">${latest ? money(latest.net_salary) : '—'}</div>
        <div class="stat-note">${latest ? `Kỳ ${esc(latest.pay_month)} · ${payrollStatusLabel(latest.status)}` : 'Chưa có kỳ lương'}</div>
      </div>
    </div>

    <div class="card table-card">
      <div class="card-head">
        <div><h3>Bảng lương cá nhân theo tháng</h3>
          <span>${visible.length} kỳ lương · ${esc(state.myPayrollMonthFilter || 'Tất cả các tháng')}</span>
          <p class="sub">Lương thường tính theo giờ đã chấm công; tăng ca tính theo hệ số 1,5. Kỳ đã duyệt được giữ nguyên số liệu đã chốt.</p>
        </div>
      </div>
      <div class="month-filter-panel compact-filter-panel">
        <label class="month-filter" for="my-payroll-month-filter">
          <span>Chọn tháng lương</span>
          <input type="month" id="my-payroll-month-filter" value="${esc(state.myPayrollMonthFilter)}">
        </label>
        <button class="btn sm" id="my-payroll-month-all">Tất cả các tháng</button>
        <button class="btn sm" id="my-export-payroll">⇩ Xuất Excel cá nhân</button>
      </div>
      <div class="responsive-table">
        <table>
          <thead>
            <tr><th>Tháng</th><th>Lương cơ bản/tháng</th><th>Giờ thường</th><th>Lương giờ thực tế</th><th>Phụ cấp</th><th>Thưởng</th><th>Khấu trừ</th><th>Tăng ca</th><th>Tiền tăng ca</th><th>Thực lĩnh</th><th>Trạng thái</th></tr>
          </thead>
          <tbody>
            ${visible.map(item => `
              <tr>
                <td>${esc(item.pay_month)}</td>
                <td>${money(item.base_salary)}</td>
                <td>${item.legacy_snapshot ? '—' : numberHours(item.regular_hours)}</td>
                <td>${item.legacy_snapshot ? '—' : money(item.regular_pay)}</td>
                <td>${money(item.allowance)}</td>
                <td>${money(item.bonus)}</td>
                <td>${money(item.deduction)}</td>
                <td>${item.legacy_snapshot ? '—' : `${numberHours(item.overtime_hours)} giờ`}</td>
                <td>${money(item.overtime_pay)}</td>
                <td><b>${money(item.net_salary)}</b></td>
                <td>${badge(item.status)} ${item.is_locked ? '<span class="badge blue">🔒 Đã khóa</span>' : ''} ${Number(item.invalid_attendance_records || 0) > 0 ? `<span class="badge red" title="Có bản ghi chấm công chưa thể tính do cấu hình ca/giờ không hợp lệ">Cần kiểm tra công (${Number(item.invalid_attendance_records)})</span>` : ''}</td>
              </tr>
            `).join('') || '<tr><td colspan="11" class="empty">Không có bảng lương trong tháng đã chọn</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function exportMyPayrollToExcel() {
  const month = $('#my-payroll-month-filter')?.value ?? state.myPayrollMonthFilter;
  state.myPayrollMonthFilter = month || '';
  const rows = filterPayrollByMonth(state.myPayroll?.rows || [], state.myPayrollMonthFilter);
  if (!rows.length) {
    notify('Không có bảng lương cá nhân trong tháng đã chọn.', 'error');
    return;
  }
  // Xuất đúng tập dữ liệu do backend trả về cho tài khoản hiện tại.
  const workbook = buildPayrollWorkbook(state.myPayrollMonthFilter, rows);
  const code = String(state.myPayroll?.employee?.code || 'ca_nhan').replace(/[^a-zA-Z0-9_-]/g, '_');
  downloadWorkbook(workbook, `Bang_luong_${code}_${state.myPayrollMonthFilter || 'tat_ca'}.xlsx`);
  notify(`Đã xuất ${rows.length} kỳ lương cá nhân.`);
}

function employeeHomeView() {
  const data = state.employeeOverview || {};
  const employee = data.employee || {};
  const todayRecord = data.today_attendance;
  const latestPayroll = data.latest_payroll;
  const employeeVisibleLeaves = filterLeavesByMonth(state.leaves, state.leaveMonthFilter);
  const employeeVisiblePayroll = filterPayrollByMonth(state.payroll, state.payrollMonthFilter);
  const canCheckIn = !todayRecord?.check_in;
  const canCheckOut = Boolean(todayRecord?.check_in) && !todayRecord?.check_out;

  return `
    <div class="employee-welcome">
      <div>
        <div class="employee-welcome-label">Xin chào</div>
        <h2>${esc(employee.full_name || state.me?.full_name || 'Nhân viên')}</h2>
        <p>${esc(employee.position || 'Nhân viên')} · ${esc(employee.dept_name || 'Chưa phân phòng ban')}</p>
      </div>
      <div class="employee-date">${esc(data.today || localDate())}</div>
    </div>

    <div class="grid employee-stats">
      <div class="stat">
        <div class="stat-label">Số ngày công tháng này</div>
        <div class="stat-value">${Number(data.days_worked || 0)}</div>
        <div class="stat-note">Lương dựa trên số giờ đã hoàn thành chấm công vào/ra</div>
      </div>
      <div class="stat">
        <div class="stat-label">Lương dự kiến</div>
        <div class="stat-value">${money(data.estimated_salary)}</div>
        <div class="stat-note">Giờ thường: ${Number(data.regular_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} giờ (${money(data.regular_pay)}). Tăng ca: ${Number(data.overtime_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} giờ (${money(data.overtime_pay)}). ${Number(data.invalid_attendance_records || 0) > 0 ? `<span class="badge red">Có ${Number(data.invalid_attendance_records)} bản ghi cần kiểm tra</span>` : ''}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Bảng lương gần nhất</div>
        <div class="stat-value">${money(latestPayroll?.net_salary)}</div>
        <div class="stat-note">Kỳ ${esc(latestPayroll?.pay_month || '-')}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Trạng thái hôm nay</div>
        <div class="stat-value employee-status-value">${todayRecord ? badge(todayRecord.arrival_status || todayRecord.status) : '<span class="badge blue">Chưa chấm</span>'}</div>
        <div class="stat-note">${esc(todayRecord?.check_in || 'Chưa vào')} → ${esc(todayRecord?.check_out || 'Chưa ra')} · ${badge(todayRecord?.departure_status || 'not_checked')} · OT ${Number(todayRecord?.overtime_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} giờ</div>
      </div>
    </div>

    <div class="grid two employee-grid">
      <div class="card">
        <div class="card-head">
          <div>
            <h3>Chấm công hôm nay</h3>
            <span>Thao tác trực tiếp trên tài khoản của bạn</span>
          </div>
        </div>
        <div class="employee-checkin-box">
          <div class="check-time-row">
            <div><span>Giờ vào</span><b>${esc(todayRecord?.check_in || '--:--')}</b></div>
            <div><span>Giờ ra</span><b>${esc(todayRecord?.check_out || '--:--')}</b></div>
          </div>
          <div class="actions employee-check-actions">
            ${canCheckIn ? '<button class="btn primary" id="employee-checkin">Chấm công vào</button>' : ''}
            ${canCheckOut ? '<button class="btn" id="employee-checkout">Chấm công ra</button>' : ''}
            ${!canCheckIn && !canCheckOut ? '<span class="badge green">Đã hoàn tất chấm công</span>' : ''}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h3>Thông tin cá nhân</h3>
            <span>Thông tin lấy từ hồ sơ nhân sự</span>
          </div>
        </div>
        <div class="profile-list">
          <div><span>Mã nhân viên</span><b>${esc(employee.code || '-')}</b></div>
          <div><span>Email</span><b>${esc(employee.email || '-')}</b></div>
          <div><span>Điện thoại</span><b>${esc(employee.phone || '-')}</b></div>
          <div><span>Phòng ban</span><b>${esc(employee.dept_name || '-')}</b></div>
          <div><span>Ngày vào làm</span><b>${esc(employee.start_date || '-')}</b></div>
          <div><span>Lương cơ bản</span><b>${money(employee.base_salary)}</b></div>
        </div>
      </div>
    </div>

    <div class="grid two employee-grid">
      <div class="card table-card">
        <div class="card-head">
          <div>
            <h3>Ngày công tháng này</h3>
            <span>Danh sách chấm công gần nhất</span>
          </div>
        </div>
        <div class="responsive-table">
          <table>
            <thead><tr><th>Ngày</th><th>Ca</th><th>Vào</th><th>Tình trạng vào</th><th>Ra</th><th>Tình trạng ra</th><th>Giờ thường</th><th>Tăng ca</th></tr></thead>
            <tbody>
              ${(data.attendance || []).slice(0, 10).map((item) => `
                <tr>
                  <td>${esc(item.work_date)}</td>
                  <td>${esc(item.shift_name || 'Ca hành chính mặc định')}<small>${esc(String(item.shift_start_time || '08:00').slice(0,5))}–${esc(String(item.shift_end_time || '17:00').slice(0,5))}</small></td>
                  <td>${esc(item.check_in || '-')}</td>
                  <td>${badge(item.arrival_status || 'not_checked')}</td>
                  <td>${esc(item.check_out || '-')}</td>
                  <td>${badge(item.departure_status || 'not_checked')}</td>
                  <td>${Number(item.regular_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} h</td>
                  <td>${Number(item.overtime_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} h</td>
                </tr>
              `).join('') || '<tr><td colspan="8" class="empty">Chưa có chấm công</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card table-card">
        <div class="card-head">
          <div>
            <h3>Đơn nghỉ phép</h3>
            <span>${employeeVisibleLeaves.length} đơn · ${esc(state.leaveMonthFilter || 'Tất cả các tháng')}</span>
          </div>
          <button class="btn sm" id="employee-leave">＋ Xin nghỉ</button>
        </div>
        <div class="month-filter-panel compact-filter-panel">
          <label class="month-filter" for="employee-leave-month-filter">
            <span>Tháng nghỉ</span>
            <input type="month" id="employee-leave-month-filter" value="${esc(state.leaveMonthFilter)}">
          </label>
          <button class="btn sm" id="employee-leave-month-all">Tất cả</button>
        </div>
        <div class="responsive-table">
          <table>
            <thead><tr><th>Loại</th><th>Thời gian</th><th>Ngày</th><th>Trạng thái</th></tr></thead>
            <tbody>
              ${employeeVisibleLeaves.map((item) => `
                <tr>
                  <td>${esc(item.type)}</td>
                  <td>${esc(item.from_date)} → ${esc(item.to_date)}</td>
                  <td>${esc(item.days)}</td>
                  <td>${badge(item.status)}</td>
                </tr>
              `).join('') || '<tr><td colspan="4" class="empty">Không có đơn nghỉ trong tháng đã chọn</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="card table-card">
      <div class="card-head">
        <div>
          <h3>Bảng lương theo tháng</h3>
          <span>${employeeVisiblePayroll.length} kỳ lương · ${esc(state.payrollMonthFilter || 'Tất cả các tháng')}</span>
          <p class="sub">Bảng lương nháp tháng hiện tại được tạo tự động; tiền tăng ca được cập nhật theo dữ liệu chấm công.</p>
        </div>
      </div>
      <div class="month-filter-panel compact-filter-panel">
        <label class="month-filter" for="employee-payroll-month-filter">
          <span>Tháng lương</span>
          <input type="month" id="employee-payroll-month-filter" value="${esc(state.payrollMonthFilter)}">
        </label>
        <button class="btn sm" id="employee-payroll-month-all">Tất cả</button>
        <button class="btn sm" id="employee-export-payroll">⇩ Xuất Excel</button>
      </div>
      <div class="responsive-table">
        <table>
          <thead>
            <tr><th>Tháng</th><th>Lương cơ bản/tháng</th><th>Giờ thường</th><th>Lương giờ thực tế</th><th>Phụ cấp</th><th>Thưởng</th><th>Khấu trừ</th><th>Tăng ca</th><th>Tiền tăng ca</th><th>Thực lĩnh</th><th>Trạng thái</th></tr>
          </thead>
          <tbody>
            ${employeeVisiblePayroll.map((item) => `
              <tr>
                <td>${esc(item.pay_month)}</td>
                <td>${money(item.base_salary)}</td>
                <td>${item.legacy_snapshot ? '—' : Number(item.regular_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}</td>
                <td>${item.legacy_snapshot ? '—' : money(item.regular_pay)}</td>
                <td>${money(item.allowance)}</td>
                <td>${money(item.bonus)}</td>
                <td>${money(item.deduction)}</td>
                <td>${Number(item.overtime_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} giờ</td>
                <td>${money(item.overtime_pay)}</td>
                <td><b>${money(item.net_salary)}</b></td>
                <td>${badge(item.status)}</td>
              </tr>
            `).join('') || '<tr><td colspan="11" class="empty">Không có bảng lương trong tháng đã chọn</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// -----------------------------------------------------------------------------
// HỘP THOẠI VÀ BIỂU MẪU
// -----------------------------------------------------------------------------

function closeModal(element) {
  element?.remove();
}

function modal(title, fields, save) {
  $$('.modal-backdrop').forEach((item) => item.remove());

  const html = `
    <div class="modal-backdrop open">
      <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <form id="modal-form">
          <h2>${esc(title)}</h2>
          <div class="form-grid">${fields}</div>
          <div class="modal-actions">
            <button type="button" class="btn" id="modal-cancel">Hủy</button>
            <button type="submit" class="btn primary" id="modal-save">Lưu</button>
          </div>
        </form>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML('beforeend', html);
  const element = document.body.lastElementChild;
  const form = $('#modal-form', element);
  const saveButton = $('#modal-save', element);

  $('#modal-cancel', element).addEventListener('click', () => closeModal(element));
  element.addEventListener('click', (event) => {
    if (event.target === element) closeModal(element);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    saveButton.disabled = true;

    try {
      await save(element);
      closeModal(element);
      await refresh();
      notify('Đã lưu thành công.');
    } catch (error) {
      saveButton.disabled = false;
      reportError(error);
    }
  });

  setTimeout(() => $('input, select, textarea', form)?.focus(), 0);
}

function inputField(id, label, value = '', type = 'text', options = {}) {
  const required = options.required === false ? '' : 'required';
  const min = options.min !== undefined ? `min="${esc(options.min)}"` : '';
  const step = options.step !== undefined ? `step="${esc(options.step)}"` : '';
  const placeholder = options.placeholder ? `placeholder="${esc(options.placeholder)}"` : '';

  return `
    <div class="field ${options.full ? 'full' : ''}">
      <label for="${id}">${esc(label)}</label>
      <input id="${id}" type="${type}" value="${esc(value)}" ${required} ${min} ${step} ${placeholder}>
    </div>
  `;
}

function selectField(id, label, value, options, full = false) {
  return `
    <div class="field ${full ? 'full' : ''}">
      <label for="${id}">${esc(label)}</label>
      <select id="${id}">
        ${options.map(([optionValue, optionLabel]) => `
          <option value="${esc(optionValue)}" ${String(optionValue) === String(value) ? 'selected' : ''}>
            ${esc(optionLabel)}
          </option>
        `).join('')}
      </select>
    </div>
  `;
}

function openEmployeeModal(id = null) {
  const employee = state.employees.find((item) => Number(item.id) === Number(id)) || {};

  const fields = [
    inputField('code', 'Mã NV', employee.code || ''),
    inputField('full_name', 'Họ và tên', employee.full_name || ''),
    inputField('phone', 'Điện thoại', employee.phone || ''),
    inputField('email', 'Email', employee.email || '', 'email', { required: false }),
    inputField('position', 'Chức vụ', employee.position || ''),
    inputField('base_salary', 'Lương cơ bản theo tháng (để quy đổi giờ)', employee.base_salary || 0, 'number', { min: 0, step: 1000 }),
    inputField('dob', 'Ngày sinh', employee.dob || '', 'date', { required: false }),
    inputField('start_date', 'Ngày vào làm', employee.start_date || localDate(), 'date'),
    selectField(
      'department_id',
      'Phòng ban',
      employee.department_id || state.departments[0]?.id || '',
      state.departments.map((item) => [item.id, item.name]),
    ),
    selectField(
      'status',
      'Trạng thái',
      employee.status || 'active',
      [['active', 'Đang làm việc'], ['leave', 'Nghỉ'], ['inactive', 'Ngừng làm']],
    ),
    selectField(
      'gender',
      'Giới tính',
      employee.gender || 'Nam',
      [['Nam', 'Nam'], ['Nữ', 'Nữ'], ['Khác', 'Khác']],
    ),
  ].join('');

  modal(id ? 'Sửa nhân viên' : 'Thêm nhân viên', fields, async (element) => {
    const payload = {
      id,
      code: $('#code', element).value.trim(),
      full_name: $('#full_name', element).value.trim(),
      phone: $('#phone', element).value.trim(),
      email: $('#email', element).value.trim(),
      position: $('#position', element).value.trim(),
      base_salary: Number($('#base_salary', element).value || 0),
      dob: $('#dob', element).value || null,
      start_date: $('#start_date', element).value,
      department_id: Number($('#department_id', element).value || 0),
      status: $('#status', element).value,
      gender: $('#gender', element).value,
    };

    await api('employees', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    });
  });
}

function openDepartmentModal(id = null) {
  const department = state.departments.find((item) => Number(item.id) === Number(id)) || {};
  const fields = [
    inputField('code', 'Mã phòng ban', department.code || ''),
    inputField('name', 'Tên phòng ban', department.name || ''),
    inputField('description', 'Mô tả', department.description || '', 'text', { full: true, required: false }),
  ].join('');

  modal(id ? 'Sửa phòng ban' : 'Thêm phòng ban', fields, async (element) => {
    await api('departments', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify({
        id,
        code: $('#code', element).value.trim(),
        name: $('#name', element).value.trim(),
        description: $('#description', element).value.trim(),
      }),
    });
  });
}

function openAttendanceModal() {
  const fields = [
    selectField(
      'employee_id',
      'Nhân viên',
      state.employees[0]?.id || '',
      state.employees.map((employee) => [employee.id, `${employee.code} - ${employee.full_name}`]),
    ),
    inputField('work_date', 'Ngày', localDate(), 'date'),
    inputField('check_in', 'Giờ vào', '08:00', 'time', { required: false }),
    inputField('check_out', 'Giờ ra', '17:00', 'time', { required: false }),
    selectField(
      'status',
      'Trạng thái ngày công',
      'auto',
      [['auto', 'Tự động theo giờ vào'], ['absent', 'Vắng'], ['leave', 'Nghỉ']],
    ),
    inputField('note', 'Ghi chú', '', 'text', { full: true, required: false }),
    '<div class="field full"><small>Trạng thái đến/về và giờ công được tính theo ca đã phân trong ngày. Nếu chưa phân ca, hệ thống dùng ca hành chính 08:00–17:00, nghỉ 12:00–13:00. Đến sớm không tự cộng vào giờ công thường.</small></div>',
  ].join('');

  modal('Chấm công nhân viên', fields, async (element) => {
    await api('attendance', {
      method: 'POST',
      body: JSON.stringify({
        employee_id: Number($('#employee_id', element).value),
        work_date: $('#work_date', element).value,
        check_in: $('#check_in', element).value || null,
        check_out: $('#check_out', element).value || null,
        // Backend tự xác định trạng thái theo giờ bắt đầu của ca được phân.
        status: $('#status', element).value,
        note: $('#note', element).value.trim(),
      }),
    });
  });
}

/** Sửa một bản ghi chấm công; backend cũng giới hạn quyền Admin/Manager. */
function openAttendanceEditModal(id) {
  if (!canEditAttendance()) {
    notify('Chỉ Admin và Manager được sửa chấm công.', 'error');
    return;
  }

  const record = state.attendance.find((item) => Number(item.id) === Number(id));
  if (!record) {
    notify('Không tìm thấy bản ghi chấm công. Hãy tải lại danh sách.', 'error');
    return;
  }

  const statusValue = ['absent', 'leave'].includes(record.status) ? record.status : 'auto';
  const fields = [
    selectField(
      'employee_id',
      'Nhân viên',
      record.employee_id,
      state.employees.map((employee) => [employee.id, `${employee.code} - ${employee.full_name}`]),
    ),
    inputField('work_date', 'Ngày chấm công', String(record.work_date || '').slice(0, 10), 'date'),
    inputField('check_in', 'Giờ vào', String(record.check_in || '').slice(0, 5), 'time', { required: false }),
    inputField('check_out', 'Giờ ra', String(record.check_out || '').slice(0, 5), 'time', { required: false }),
    selectField(
      'status',
      'Trạng thái ngày công',
      statusValue,
      [['auto', 'Tự động theo giờ vào'], ['absent', 'Vắng'], ['leave', 'Nghỉ']],
    ),
    inputField('note', 'Ghi chú', record.note || '', 'text', { full: true, required: false }),
    inputField('change_reason', 'Lý do sửa chấm công (bắt buộc)', '', 'text', { full: true, placeholder: 'Ví dụ: Điều chỉnh theo xác nhận trưởng bộ phận' }),
    `<div class="field full"><small>Ca áp dụng: ${esc(record.shift_name || 'Ca hành chính mặc định')} (${esc(String(record.shift_start_time || '08:00').slice(0,5))}–${esc(String(record.shift_end_time || '17:00').slice(0,5))}). Khi lưu, hệ thống tính lại giờ thường sau khi trừ khung nghỉ và phân loại đến sớm/đi muộn, về sớm/tăng ca.</small></div>`,
  ].join('');

  modal('Sửa chấm công', fields, async (element) => {
    const payload = {
      id: Number(record.id),
      employee_id: Number($('#employee_id', element).value),
      work_date: $('#work_date', element).value,
      check_in: $('#check_in', element).value || null,
      check_out: $('#check_out', element).value || null,
      status: $('#status', element).value,
      note: $('#note', element).value.trim(),
      change_reason: $('#change_reason', element).value.trim(),
    };

    await api('attendance', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });

    // Giữ bản ghi vừa sửa trong phạm vi hiển thị, kể cả khi đổi nhân viên hoặc ngày.
    state.attendanceEmployeeId = payload.employee_id;
    state.attendanceMonth = payload.work_date.slice(0, 7);
  });
}

function openLeaveModal(employeeOnly = false) {
  const fields = [
    !employeeOnly
      ? selectField(
          'employee_id',
          'Nhân viên',
          state.employees[0]?.id || '',
          state.employees.map((employee) => [employee.id, `${employee.code} - ${employee.full_name}`]),
        )
      : '',
    selectField(
      'type',
      'Loại nghỉ',
      'Nghỉ phép',
      [['Nghỉ phép', 'Nghỉ phép'], ['Nghỉ ốm', 'Nghỉ ốm'], ['Nghỉ việc riêng', 'Nghỉ việc riêng'], ['Khác', 'Khác']],
    ),
    inputField('from_date', 'Từ ngày', localDate(), 'date'),
    inputField('to_date', 'Đến ngày', localDate(), 'date'),
    inputField('days', 'Số ngày', 1, 'number', { min: 0.5, step: 0.5 }),
    inputField('reason', 'Lý do', '', 'text', { full: true, required: false }),
  ].join('');

  modal('Xin nghỉ phép', fields, async (element) => {
    const fromDate = $('#from_date', element).value;
    const toDate = $('#to_date', element).value;
    const enteredDays = Number($('#days', element).value || 0);
    const days = enteredDays > 0 ? enteredDays : daysBetweenInclusive(fromDate, toDate);

    const payload = {
      type: $('#type', element).value,
      from_date: fromDate,
      to_date: toDate,
      days,
      reason: $('#reason', element).value.trim(),
    };

    if (!employeeOnly) {
      payload.employee_id = Number($('#employee_id', element).value);
    }

    await api('leaves', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  });
}

async function updatePayrollStatus(id, nextStatus, button) {
  const payroll = state.payroll.find((item) => Number(item.id) === Number(id));
  if (!payroll) {
    throw new Error('Không tìm thấy bảng lương cần cập nhật. Hãy tải lại danh sách.');
  }

  const isApproval = nextStatus === 'approved';
  const actionLabel = isApproval ? 'duyệt' : 'xác nhận đã trả lương cho';
  const confirmation = isApproval
    ? `Bạn xác nhận duyệt bảng lương tháng ${payroll.pay_month} của ${payroll.full_name}?`
    : `Bạn xác nhận đã thanh toán ${money(payroll.net_salary)} cho ${payroll.full_name} trong tháng ${payroll.pay_month}?`;

  if (!confirm(confirmation)) return;

  const previousText = button?.textContent || '';
  if (button) {
    button.disabled = true;
    button.textContent = isApproval ? 'Đang duyệt…' : 'Đang cập nhật…';
  }

  try {
    const result = await api('payroll-status', {
      method: 'POST',
      body: JSON.stringify({ id: Number(id), status: nextStatus }),
    });
    await refresh();
    notify(result.message || (isApproval ? 'Đã duyệt bảng lương.' : 'Đã cập nhật đã trả lương.'));
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = previousText;
    }
  }
}

function openPayrollModal(id = null) {
  const payroll = state.payroll.find((item) => Number(item.id) === Number(id)) || {};
  if (!isAdmin()) return notify('Chỉ Admin được phép sửa thông tin bảng lương.', 'error');
  if (id && payroll.is_locked) return notify('Hãy mở khóa kỳ lương trước khi sửa.', 'error');
  const employeeOptions = state.employees.map((employee) => [
    employee.id,
    `${employee.code} - ${employee.full_name}`,
  ]);

  const fields = [
    selectField('employee_id', 'Nhân viên', payroll.employee_id || state.employees[0]?.id || '', employeeOptions),
    inputField('pay_month', 'Tháng lương', payroll.pay_month || currentMonth(), 'month'),
    inputField('base_salary', 'Lương cơ bản theo tháng (để quy đổi giờ)', payroll.base_salary || 0, 'number', { min: 0, step: 1000 }),
    inputField('allowance', 'Phụ cấp', payroll.allowance || 0, 'number', { min: 0, step: 1000 }),
    inputField('bonus', 'Thưởng', payroll.bonus || 0, 'number', { min: 0, step: 1000 }),
    inputField('deduction', 'Khấu trừ', payroll.deduction || 0, 'number', { min: 0, step: 1000 }),
    '<div class="field full"><small>Lương thường = lương cơ bản tháng ÷ (26 × 8) × giờ công trong hai ca 08:00–12:00 và 13:00–17:00. Tăng ca sau 17:00 = lương giờ × 1,5 × giờ tăng ca. Thực lĩnh = lương thường + tăng ca + phụ cấp + thưởng − khấu trừ.</small></div>',
    '<div class="field full"><small>Chức năng Sửa chỉ thay đổi dữ liệu nháp. Muốn duyệt hoặc trả lương hãy dùng các nút hành động nhanh trên bảng.</small></div>', 
  ].join('');

  modal(id ? 'Sửa bảng lương' : 'Lập bổ sung bảng lương', fields, async (element) => {
    const employeeId = Number($('#employee_id', element).value);
    const payMonth = $('#pay_month', element).value;

    if (!id && state.payroll.some((item) =>
      Number(item.employee_id) === employeeId && String(item.pay_month).slice(0, 7) === payMonth
    )) {
      throw new Error('Bảng lương của nhân viên trong tháng này đã được tạo. Hãy dùng nút Sửa hoặc chọn tháng khác.');
    }

    await api('payroll', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify({
        id,
        employee_id: employeeId,
        pay_month: payMonth,
        base_salary: Number($('#base_salary', element).value || 0),
        allowance: Number($('#allowance', element).value || 0),
        bonus: Number($('#bonus', element).value || 0),
        deduction: Number($('#deduction', element).value || 0),
        // Trạng thái do API quyết định: form sửa lương chỉ dành cho bản nháp.
        // Không đọc #status vì biểu mẫu không còn trường này.
      }),
    });
  });
}

function openUserModal(id = null) {
  const user = state.users.find((item) => Number(item.id) === Number(id)) || {};
  const fields = [
    inputField('username', 'Tên tài khoản', user.username || '', 'text', {
      required: true,
      placeholder: 'vd: nguyenvana',
    }),
    inputField('full_name', 'Họ tên', user.full_name || ''),
    inputField('password', id ? 'Mật khẩu mới (bỏ trống nếu không đổi)' : 'Mật khẩu', '', 'password', {
      required: !id,
    }),
    selectField('role', 'Vai trò', user.role || 'employee', [
      ['admin', 'Admin'],
      ['hr', 'HR'],
      ['manager', 'Manager'],
      ['employee', 'Employee'],
    ]),
    selectField(
      'employee_id',
      'Liên kết nhân viên (có thể dùng cho Admin/HR/Manager)',
      user.employee_id || '',
      [['', '-- Không liên kết --'], ...state.employees.map((employee) => [employee.id, `${employee.code} - ${employee.full_name}`])],
      true,
    ),
    selectField('active', 'Trạng thái', user.active ?? 1, [['1', 'Đang hoạt động'], ['0', 'Khóa']]),
  ].join('');

  modal(id ? 'Sửa tài khoản' : 'Tạo tài khoản', fields, async (element) => {
    await api('users', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify({
        id,
        username: $('#username', element).value.trim(),
        full_name: $('#full_name', element).value.trim(),
        password: $('#password', element).value,
        role: $('#role', element).value,
        employee_id: Number($('#employee_id', element).value || 0),
        active: Number($('#active', element).value),
      }),
    });
  });
}

// -----------------------------------------------------------------------------
// THAO TÁC NHÂN VIÊN
// -----------------------------------------------------------------------------

async function employeeCheckIn() {
  try {
    const result = await api('employee_checkin', { method: 'POST' });
    await refresh();
    const checkInTime = String(result.check_in || '');
    const classification = checkInTime < '08:00:00'
      ? 'đến sớm'
      : (checkInTime > '08:00:00' ? 'đi muộn' : 'đúng giờ');
    notify(`Đã chấm công vào lúc ${checkInTime}. Bạn ${classification}.`);
  } catch (error) {
    reportError(error);
  }
}

async function employeeCheckOut() {
  try {
    const result = await api('employee_checkout', { method: 'POST' });
    await refresh();
    if (result.departure_status === 'overtime') {
      notify(`Đã chấm công ra lúc ${result.check_out}. Tăng ca ${Number(result.overtime_hours || 0).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} giờ, tiền tăng ca ${money(result.overtime_pay)}.`);
    } else if (result.departure_status === 'early_departure') {
      notify(`Đã chấm công ra lúc ${result.check_out}. Hệ thống ghi nhận về sớm.`);
    } else {
      notify(`Đã chấm công ra lúc ${result.check_out}.`);
    }
  } catch (error) {
    reportError(error);
  }
}

// -----------------------------------------------------------------------------
// XỬ LÝ SỰ KIỆN TẬP TRUNG
// Một listener cho toàn bộ app, tránh mất event sau khi render lại bảng.
// -----------------------------------------------------------------------------

function handleAppClick(event) {
  const navButton = event.target.closest('[data-p]');
  if (navButton) {
    state.page = navButton.dataset.p;
    if (state.page === 'my-payroll' && canViewOwnPayroll()) {
      loadMyPayrollData().then(render).catch(reportError);
      return;
    }
    render();

    if (state.page === 'attendance') {
      loadAttendanceData().catch(reportError);
    }

    return;
  }

  const actionButton = event.target.closest('button');
  if (!actionButton) return;

  if (actionButton.id === 'logout') {
    api('logout')
      .catch(reportError)
      .finally(() => {
        sessionStorage.removeItem(TAB_TOKEN_KEY);
        location.reload();
      });
    return;
  }

  if (actionButton.id === 'add-employee') {
    openEmployeeModal();
    return;
  }
  if (actionButton.id === 'add-department') {
    openDepartmentModal();
    return;
  }
  if (actionButton.id === 'attendance-refresh') {
    state.attendanceMonth = $('#attendance-month')?.value || currentMonth();
    state.attendanceEmployeeId = Number($('#attendance-employee')?.value || 0);
    loadAttendanceData().catch(reportError);
    return;
  }

  if (actionButton.id === 'export-attendance') {
    exportAttendanceToExcel();
    return;
  }
  if (actionButton.id === 'reload-payroll') {
    api('payroll').then((rows) => {
      state.payroll = Array.isArray(rows) ? rows : [];
      render();
      notify('Đã cập nhật bảng lương nháp từ chấm công. Kỳ đã khóa giữ nguyên số đã chốt.');
    }).catch(reportError);
    return;
  }
  if (actionButton.id === 'export-payroll') {
    exportPayrollToExcel(false);
    return;
  }
  if (actionButton.id === 'employee-export-payroll') {
    exportPayrollToExcel(true);
    return;
  }
  if (actionButton.id === 'my-export-payroll') {
    exportMyPayrollToExcel();
    return;
  }
  if (actionButton.id === 'reload-my-payroll') {
    loadMyPayrollData().then(render).catch(reportError);
    return;
  }
  if (actionButton.id === 'my-payroll-month-all') {
    state.myPayrollMonthFilter = '';
    render();
    return;
  }

  if (['leave-month-all', 'employee-leave-month-all'].includes(actionButton.id)) {
    state.leaveMonthFilter = '';
    render();
    return;
  }

  if (['payroll-month-all', 'employee-payroll-month-all'].includes(actionButton.id)) {
    state.payrollMonthFilter = '';
    render();
    return;
  }

  if (actionButton.id === 'add-attendance') {
    openAttendanceModal();
    return;
  }
  if (actionButton.classList.contains('edit-attendance')) {
    openAttendanceEditModal(Number(actionButton.dataset.id || 0));
    return;
  }
  if (actionButton.id === 'add-leave') {
    openLeaveModal(false);
    return;
  }
  if (actionButton.id === 'add-payroll') {
    openPayrollModal();
    return;
  }
  if (actionButton.id === 'add-shift') { openShiftModal(); return; }
  if (actionButton.id === 'assign-shift') { openScheduleModal(); return; }
  if (actionButton.id === 'add-user') {
    openUserModal();
    return;
  }
  if (actionButton.id === 'employee-checkin') {
    employeeCheckIn();
    return;
  }
  if (actionButton.id === 'employee-checkout') {
    employeeCheckOut();
    return;
  }
  if (actionButton.id === 'employee-leave') {
    openLeaveModal(true);
    return;
  }

  const id = Number(actionButton.dataset.id || 0);
  if (!id) return;

  if (actionButton.classList.contains('edit-employee')) {
    openEmployeeModal(id);
    return;
  }

  if (actionButton.classList.contains('del-employee')) {
    deleteEmployee(id, actionButton);
    return;
  }

  if (actionButton.classList.contains('edit-department')) {
    openDepartmentModal(id);
    return;
  }

  if (actionButton.classList.contains('del-department')) {
    deleteDepartment(id);
    return;
  }

  if (actionButton.classList.contains('approve-leave')) {
    updateLeave(id, 'approved');
    return;
  }

  if (actionButton.classList.contains('reject-leave')) {
    updateLeave(id, 'rejected');
    return;
  }

  if (actionButton.classList.contains('approve-payroll')) {
    updatePayrollStatus(id, 'approved', actionButton).catch(reportError);
    return;
  }

  if (actionButton.classList.contains('mark-payroll-paid')) {
    updatePayrollStatus(id, 'paid', actionButton).catch(reportError);
    return;
  }

  if (actionButton.classList.contains('edit-payroll')) {
    openPayrollModal(id);
    return;
  }

  if (actionButton.classList.contains('edit-shift')) { openShiftModal(id); return; }
  if (actionButton.classList.contains('edit-schedule')) { openScheduleModal(id); return; }
  if (actionButton.classList.contains('del-schedule')) { removeSchedule(id); return; }
  if (actionButton.classList.contains('unlock-payroll')) { unlockPayroll(id); return; }
  if (actionButton.classList.contains('edit-user')) {
    openUserModal(id);
    return;
  }

  if (actionButton.classList.contains('del-user')) {
    deleteUser(id, actionButton.dataset.username || 'tài khoản này');
  }
}

async function deleteEmployee(id, button) {
  const employee = state.employees.find((item) => Number(item.id) === id);
  const name = employee?.full_name || 'nhân viên này';

  if (!confirm(`Bạn có chắc muốn xóa ${name}?\n\nDữ liệu chấm công, nghỉ phép và bảng lương liên quan sẽ được xử lý theo quy tắc hệ thống.`)) {
    return;
  }

  button.disabled = true;

  try {
    await api(`employees&id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await refresh();
    notify(`Đã xử lý nhân viên ${name}.`);
  } catch (error) {
    button.disabled = false;
    reportError(error);
  }
}

async function deleteDepartment(id) {
  if (!confirm('Bạn có chắc muốn xóa phòng ban này?')) return;

  try {
    await api(`departments&id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await refresh();
    notify('Đã xóa phòng ban.');
  } catch (error) {
    reportError(error);
  }
}

async function updateLeave(id, status) {
  const label = status === 'approved' ? 'duyệt' : 'từ chối';
  if (!confirm(`Bạn có chắc muốn ${label} đơn nghỉ này?`)) return;

  try {
    await api('leaves', {
      method: 'PUT',
      body: JSON.stringify({ id, status }),
    });
    await refresh();
    notify(status === 'approved' ? 'Đã duyệt đơn nghỉ.' : 'Đã từ chối đơn nghỉ.');
  } catch (error) {
    reportError(error);
  }
}

async function deleteUser(id, username) {
  if (!confirm(`Bạn có chắc muốn xóa tài khoản ${username}?`)) return;

  try {
    await api(`users&id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    await refresh();
    notify(`Đã xóa tài khoản ${username}.`);
  } catch (error) {
    reportError(error);
  }
}

function handleAppInput(event) {
  if (event.target.id === 'employee-search') {
    fillEmployeeRows();
  }
}

function handleAppChange(event) {
  if (event.target.id === 'my-payroll-month-filter') {
    state.myPayrollMonthFilter = event.target.value || '';
    render();
    return;
  }
  if (event.target.id === 'schedule-month') {
    state.scheduleMonth=event.target.value || currentMonth();
    api(`work-schedule&month=${encodeURIComponent(state.scheduleMonth)}`).then(rows=>{state.schedule=rows;render();}).catch(reportError);
    return;
  }
  if (event.target.id === 'schedule-employee') {
    state.scheduleEmployeeId=Number(event.target.value||0);render();return;
  }
  if (['leave-month-filter', 'employee-leave-month-filter'].includes(event.target.id)) {
    state.leaveMonthFilter = event.target.value || '';
    render();
    return;
  }

  if (['payroll-month-filter', 'employee-payroll-month-filter'].includes(event.target.id)) {
    state.payrollMonthFilter = event.target.value || '';
    render();
    return;
  }

  if (state.page !== 'attendance') return;

  if (event.target.id === 'attendance-employee') {
    state.attendanceEmployeeId = Number(event.target.value || 0);
    loadAttendanceData().catch(reportError);
    return;
  }

  if (event.target.id === 'attendance-month') {
    state.attendanceMonth = event.target.value || currentMonth();
    loadAttendanceData().catch(reportError);
  }
}

function handleKeyboard(event) {
  if (event.key === 'Escape') {
    $$('.modal-backdrop').forEach((item) => item.remove());
  }
}

// -----------------------------------------------------------------------------
// HIỂN THỊ GIAO DIỆN
// -----------------------------------------------------------------------------

function render() {
  const views = {
    dashboard: dashboardView,
    employees: employeesView,
    departments: departmentsView,
    attendance: attendanceView,
    leave: leaveView,
    payroll: payrollView,
    'my-payroll': myPayrollView,
    schedule: scheduleView,
    users: usersView,
    'employee-home': employeeHomeView,
  };

  const view = views[state.page] || dashboardView;
  appRoot.innerHTML = shell(view());

  if (state.page === 'employees') {
    fillEmployeeRows();
  }
}

function renderErrorScreen(message) {
  appRoot.innerHTML = `
    <div class="login">
      <div class="card login-card">
        <div class="brand-mark login-mark">HR</div>
        <h1>HRFlow</h1>
        <p>Không thể tải dữ liệu.</p>
        <div class="login-error">${esc(message)}</div>
        <button class="btn primary login-btn" id="retry-load">Thử lại</button>
        <button class="btn login-btn" id="logout-error">Đăng xuất</button>
      </div>
    </div>
  `;

  $('#retry-load')?.addEventListener('click', load);
  $('#logout-error')?.addEventListener('click', async () => {
    try {
      await api('logout');
    } finally {
      sessionStorage.removeItem(TAB_TOKEN_KEY);
      location.reload();
    }
  });
}

// -----------------------------------------------------------------------------
// MÀN HÌNH ĐĂNG NHẬP
// -----------------------------------------------------------------------------

function renderLogin(message = '') {
  appRoot.innerHTML = `
    <div class="login">
      <div class="card login-card">
        <div class="brand-mark login-mark">HR</div>
        <h1>HRFlow</h1>
        <p>Đăng nhập hệ thống quản lý nhân sự</p>

        <form id="login-form">
          <label for="login-username">Tài khoản</label>
          <input id="login-username" placeholder="Nhập tài khoản" value="admin" autocomplete="username" required>

          <label for="login-password">Mật khẩu</label>
          <input id="login-password" type="password" placeholder="Nhập mật khẩu" value="Admin@123" autocomplete="current-password" required>

          <button class="btn primary login-btn" id="login-button" type="submit">Đăng nhập</button>
        </form>

        <small>Admin: admin / Admin@123 (chỉ dùng cho môi trường demo)</small>
        <small>Nhân viên demo: employee / Employee@123</small>
        ${message ? `<div class="login-error">${esc(message)}</div>` : ''}
      </div>
    </div>
  `;

  $('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();

    const loginButton = $('#login-button');
    const usernameInput = $('#login-username');
    const passwordInput = $('#login-password');

    loginButton.disabled = true;

    try {
      await api('login', {
        method: 'POST',
        body: JSON.stringify({
          username: usernameInput.value.trim(),
          password: passwordInput.value,
        }),
      });

      await load();
    } catch (error) {
      loginButton.disabled = false;
      renderLogin(error.message);
    }
  });
}

// -----------------------------------------------------------------------------
// KHỞI TẠO ỨNG DỤNG
// -----------------------------------------------------------------------------

appRoot.addEventListener('click', handleAppClick);
appRoot.addEventListener('input', handleAppInput);
appRoot.addEventListener('change', handleAppChange);
document.addEventListener('keydown', handleKeyboard);

load().catch((error) => {
  console.error('[HRFlow] Bootstrap error:', error);
  renderErrorScreen(error.message || 'Không thể khởi động hệ thống.');
});
