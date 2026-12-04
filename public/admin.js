
const loginView = document.getElementById("loginView");
const dashboardView = document.getElementById("dashboardView");

const loginForm = document.getElementById("loginForm");
const adminPassword = document.getElementById("adminPassword");
const loginButton = document.getElementById("loginButton");
const loginMessage = document.getElementById("loginMessage");
const togglePassword = document.getElementById("togglePassword");

const logoutButton = document.getElementById("logoutButton");
const statusFilter = document.getElementById("statusFilter");
const refreshButton = document.getElementById("refreshButton");

const reportsBody = document.getElementById("reportsBody");
const reportCount = document.getElementById("reportCount");
const pendingCount = document.getElementById("pendingCount");

const emptyState = document.getElementById("emptyState");
const dashboardMessage = document.getElementById("dashboardMessage");

// =====================================
// API HELPER
// =====================================

async function adminApi(url, options = {}) {

    const headers = {
        Accept: "application/json",
        ...(options.headers || {})
    };

    if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";
    }

    const response = await fetch(url, {
        ...options,
        headers,
        credentials: "same-origin",
        cache: "no-store"
    });

    let data = {};

    try {
        data = await response.json();
    } catch {
        data = {};
    }

    return { response, data };
}

// =====================================
// VIEW HELPERS
// =====================================

function showLogin() {
    dashboardView.hidden = true;
    loginView.hidden = false;
    adminPassword.value = "";
}

function showDashboard() {
    loginView.hidden = true;
    dashboardView.hidden = false;
}

function showLoginMessage(message = "", type = "error") {
    loginMessage.textContent = message;
    loginMessage.className = "message";

    if (message) {
        loginMessage.classList.add(type);
    }
}

function showDashboardMessage(message = "", type = "") {
    dashboardMessage.textContent = message;
    dashboardMessage.className = "message";

    if (type) {
        dashboardMessage.classList.add(type);
    }
}

function handleUnauthorized() {
    showLogin();

    showLoginMessage(
        "Your admin session expired. Please sign in again."
    );
}

// =====================================
// PASSWORD VISIBILITY
// =====================================

togglePassword.addEventListener("click", () => {

    const isHidden = adminPassword.type === "password";

    adminPassword.type = isHidden ? "text" : "password";
    togglePassword.textContent = isHidden ? "Hide" : "Show";
});

// =====================================
// ADMIN LOGIN
// =====================================

loginForm.addEventListener("submit", async event => {

    event.preventDefault();

    const password = adminPassword.value;

    if (!password) {
        showLoginMessage("Please enter your admin password.");
        return;
    }

    loginButton.disabled = true;
    loginButton.textContent = "Signing in...";

    showLoginMessage("");

    try {

        const { response, data } = await adminApi(
            "/api/admin/login",
            {
                method: "POST",
                body: JSON.stringify({ password })
            }
        );

        if (!response.ok || !data.ok) {
            throw new Error(
                data.error || `Login failed (HTTP ${response.status}).`
            );
        }

        adminPassword.value = "";

        showDashboard();

        await loadReports();

    } catch (error) {

        console.error("Admin login error:", error);

        showLoginMessage(
            error.message || "Login failed. Please try again."
        );

    } finally {

        loginButton.disabled = false;
        loginButton.textContent = "Sign In";
    }
});

// =====================================
// DATE FORMATTER
// =====================================

function formatReportDate(value) {

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "Unknown";
    }

    return date.toLocaleString("en-IN", {
        dateStyle: "medium",
        timeStyle: "short"
    });
}

// =====================================
// SAFE TABLE CELLS
// =====================================

function createCell(value, className = "") {

    const cell = document.createElement("td");

    cell.textContent = value ?? "";

    if (className) {
        cell.className = className;
    }

    return cell;
}

function createUserCell(userId) {

    const cell = createCell("");

    const userLabel = document.createElement("span");

    userLabel.className = "user-id";
    userLabel.textContent = userId || "Unknown";

    cell.appendChild(userLabel);

    return cell;
}

function createActionButton(label, className, onClick) {

    const button = document.createElement("button");

    button.type = "button";
    button.textContent = label;
    button.className = className;

    button.addEventListener("click", onClick);

    return button;
}

// =====================================
// RENDER REPORTS
// =====================================

function renderReports(reports) {

    reportsBody.replaceChildren();

    reportCount.textContent = String(reports.length);

    const pending = reports.filter(
        report => report.status === "pending"
    ).length;

    pendingCount.textContent = String(pending);

    emptyState.hidden = reports.length !== 0;

    for (const report of reports) {

        const row = document.createElement("tr");

        row.appendChild(createCell(`#${report.id}`));
        row.appendChild(createUserCell(report.reporter_id));
        row.appendChild(createUserCell(report.reported_user_id));
        row.appendChild(createCell(report.reason));
        row.appendChild(createCell(formatReportDate(report.created_at)));

        // Status.
        const statusCell = createCell("");

        const statusLabel = document.createElement("span");

        statusLabel.className =
            `status-pill status-${report.status}`;

        statusLabel.textContent = report.status;

        statusCell.appendChild(statusLabel);
        row.appendChild(statusCell);

        // Actions.
        const actionCell = createCell("");

        const controls = document.createElement("div");
        controls.className = "report-update";

        const select = document.createElement("select");

        select.setAttribute(
            "aria-label",
            `New status for report ${report.id}`
        );

        const allowedStatuses = [
            "pending",
            "reviewed",
            "dismissed",
            "actioned"
        ];

        for (const status of allowedStatuses) {

            const option = document.createElement("option");

            option.value = status;

            option.textContent =
                status.charAt(0).toUpperCase() + status.slice(1);

            select.appendChild(option);
        }

        select.value = report.status;

        const saveButton = createActionButton(
            "Save",
            "report-action-button",
            () => updateReportStatus(
                report.id,
                select.value,
                saveButton
            )
        );

        controls.appendChild(select);
        controls.appendChild(saveButton);

        // Permanent block action.
        if (report.is_banned) {

            const bannedLabel = document.createElement("span");

            bannedLabel.className = "ban-label";
            bannedLabel.textContent = "Blocked";

            controls.appendChild(bannedLabel);

        } else {

            const blockButton = createActionButton(
                "Block User",
                "report-action-button danger-button",
                () => blockReportedUser(
                    report.reported_user_id,
                    report.id,
                    blockButton
                )
            );

            controls.appendChild(blockButton);
        }

        actionCell.appendChild(controls);
        row.appendChild(actionCell);

        reportsBody.appendChild(row);
    }
}

// =====================================
// LOAD REPORTS
// =====================================

async function loadReports() {

    reportsBody.replaceChildren();
    emptyState.hidden = true;

    showDashboardMessage("Loading reports...");

    refreshButton.disabled = true;

    try {

        const status = encodeURIComponent(statusFilter.value);

        const { response, data } = await adminApi(
            `/api/admin/reports?status=${status}`
        );

        if (response.status === 401) {
            handleUnauthorized();
            return;
        }

        if (!response.ok || !data.ok) {
            throw new Error(data.error || "Unable to load reports.");
        }

        const reports = Array.isArray(data.reports)
            ? data.reports
            : [];

        renderReports(reports);

        showDashboardMessage(
            reports.length
                ? "Reports loaded successfully."
                : "No reports found for this filter.",
            reports.length ? "success" : ""
        );

    } catch (error) {

        console.error("Report loading error:", error);

        showDashboardMessage(error.message, "error");

    } finally {

        refreshButton.disabled = false;
    }
}

// =====================================
// UPDATE REPORT STATUS
// =====================================

async function updateReportStatus(reportId, status, button) {

    button.disabled = true;
    button.textContent = "Saving...";

    try {

        const { response, data } = await adminApi(
            `/api/admin/reports/${encodeURIComponent(reportId)}/status`,
            {
                method: "PATCH",
                body: JSON.stringify({ status })
            }
        );

        if (response.status === 401) {
            handleUnauthorized();
            return;
        }

        if (!response.ok || !data.ok) {
            throw new Error(data.error || "Unable to update report.");
        }

        showDashboardMessage(
            `Report #${reportId} updated to ${status}.`,
            "success"
        );

        await loadReports();

    } catch (error) {

        console.error("Report update error:", error);

        showDashboardMessage(error.message, "error");

    } finally {

        button.disabled = false;
        button.textContent = "Save";
    }
}

// =====================================
// PERMANENT ADMIN BLOCK
// =====================================

async function blockReportedUser(userId, reportId, button) {

    const confirmed = window.confirm(
        "Permanently block this anonymous MEETON user ID? " +
        "They will no longer be able to connect using this ID."
    );

    if (!confirmed) return;

    button.disabled = true;
    button.textContent = "Blocking...";

    try {

        const { response, data } = await adminApi(
            `/api/admin/users/${encodeURIComponent(userId)}/ban`,
            {
                method: "POST",
                body: JSON.stringify({ reportId })
            }
        );

        if (response.status === 401) {
            handleUnauthorized();
            return;
        }

        if (!response.ok || !data.ok) {
            throw new Error(data.error || "Unable to block this user.");
        }

        showDashboardMessage(
            data.alreadyBanned
                ? "This user was already blocked."
                : "User permanently blocked successfully.",
            "success"
        );

        await loadReports();

    } catch (error) {

        console.error("Admin block error:", error);

        showDashboardMessage(error.message, "error");

    } finally {

        button.disabled = false;
        button.textContent = "Block User";
    }
}

// =====================================
// FILTER AND REFRESH
// =====================================

statusFilter.addEventListener("change", loadReports);
refreshButton.addEventListener("click", loadReports);

// =====================================
// ADMIN LOGOUT
// =====================================

logoutButton.addEventListener("click", async () => {

    logoutButton.disabled = true;
    logoutButton.textContent = "Logging out...";

    try {

        const { response, data } = await adminApi(
            "/api/admin/logout",
            {
                method: "POST",
                body: JSON.stringify({})
            }
        );

        if (!response.ok || !data.ok) {
            throw new Error(data.error || "Unable to log out.");
        }

        reportsBody.replaceChildren();

        showLogin();

        showLoginMessage(
            "You have been logged out.",
            "success"
        );

    } catch (error) {

        console.error("Admin logout error:", error);

        showDashboardMessage(error.message, "error");

    } finally {

        logoutButton.disabled = false;
        logoutButton.textContent = "Log Out";
    }
});

// =====================================
// RESTORE ADMIN SESSION
// =====================================

async function initializeAdminDashboard() {

    try {

        const { response, data } = await adminApi(
            "/api/admin/session"
        );

        if (!response.ok || !data.authenticated) {
            showLogin();
            return;
        }

        showDashboard();

        await loadReports();

    } catch (error) {

        console.error("Admin session check failed:", error);

        showLogin();

        showLoginMessage(
            "Unable to contact the server. Please refresh."
        );
    }
}

// =====================================
// INITIALIZE
// =====================================

showLogin();
initializeAdminDashboard();
