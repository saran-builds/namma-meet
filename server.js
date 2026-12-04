
require("dotenv").config();

const express = require("express");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { Server } = require("socket.io");

const { pool, initializeDatabase } = require("./database");

const app = express();

app.set("trust proxy", 1);

app.use(express.json({ limit: "10kb" }));
app.use(express.static(path.join(__dirname, "public")));

const server = http.createServer(app);

const io = new Server(server, {
    maxHttpBufferSize: 1_000_000,
    pingInterval: 25000,
    pingTimeout: 20000
});

// =====================================
// SERVER CONFIGURATION
// =====================================

const PORT = process.env.PORT || 3000;

const ANON_COOKIE_NAME = "meeton_anon";
const ANON_COOKIE_SECRET = process.env.ANON_COOKIE_SECRET || "";

const ADMIN_PASSWORD_HASH =
    (process.env.ADMIN_PASSWORD_HASH || "").trim();

const ADMIN_SESSION_COOKIE = "meeton_admin_session";
const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

function isValidBcryptHash(hash) {
    return typeof hash === "string" &&
        /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(hash);
}

const RECENT_MATCH_COOLDOWN_MS = 20000;
const RECENT_MATCH_FALLBACK_MS = 20000;

const ALLOWED_REPORT_REASONS = [
    "Inappropriate behaviour",
    "Harassment or bullying",
    "Nudity or sexual content",
    "Spam or scam",
    "Other"
];

const ALLOWED_REPORT_STATUSES = [
    "pending",
    "reviewed",
    "dismissed",
    "actioned"
];

// =====================================
// DATA STRUCTURES
// =====================================

let waitingUsers = [];

const partners = new Map();
const blockedPairs = new Set();

const recentPartners = new Map();
const queueRetryTimers = new Map();

const messageLimits = new Map();
const reportLimits = new Map();

const adminLoginAttempts = new Map();

// =====================================
// RATE LIMIT HELPER
// =====================================

function allowRateLimit(store, key, maxEvents, windowMs) {

    const now = Date.now();

    let entry = store.get(key);

    if (!entry || now >= entry.resetAt) {
        entry = {
            count: 0,
            resetAt: now + windowMs
        };
    }

    if (entry.count >= maxEvents) {
        store.set(key, entry);
        return false;
    }

    entry.count++;
    store.set(key, entry);

    return true;
}

// =====================================
// ACKNOWLEDGEMENT HELPER
// =====================================

function reply(ack, result) {
    if (typeof ack === "function") {
        ack(result);
    }
}

// =====================================
// COOKIE HELPERS
// =====================================

function getCookieValue(cookieHeader, name) {

    if (!cookieHeader) return null;

    const prefix = `${name}=`;

    const cookie = cookieHeader
        .split(";")
        .map(value => value.trim())
        .find(value => value.startsWith(prefix));

    if (!cookie) return null;

    try {
        return decodeURIComponent(
            cookie.slice(prefix.length)
        );
    } catch {
        return null;
    }
}

function isSecureRequest(req) {

    const forwardedProtocol = String(
        req.headers["x-forwarded-proto"] || ""
    )
        .split(",")[0]
        .trim()
        .toLowerCase();

    return req.secure || forwardedProtocol === "https";
}

// =====================================
// SAME-ORIGIN SECURITY CHECK
// =====================================

function isSameOriginRequest(req) {

    const origin = req.get("origin");
    const host = req.get("host");

    if (!origin || !host) return false;

    try {

        const suppliedOrigin = new URL(origin);

        const expectedOrigin = new URL(
            `${req.protocol}://${host}`
        );

        return suppliedOrigin.origin === expectedOrigin.origin;

    } catch {
        return false;
    }
}

// =====================================
// ANONYMOUS IDENTITY
// =====================================

function signAnonymousId(userId) {

    return crypto
        .createHmac("sha256", ANON_COOKIE_SECRET)
        .update(userId)
        .digest("base64url");
}

function verifyAnonymousCookie(cookieValue) {

    if (!cookieValue || !ANON_COOKIE_SECRET) {
        return null;
    }

    const separator = cookieValue.lastIndexOf(".");

    if (separator === -1) return null;

    const userId = cookieValue.slice(0, separator);
    const signature = cookieValue.slice(separator + 1);

    const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    if (!uuidPattern.test(userId)) return null;

    const expectedSignature = signAnonymousId(userId);

    const expectedBuffer = Buffer.from(expectedSignature);
    const actualBuffer = Buffer.from(signature);

    if (expectedBuffer.length !== actualBuffer.length) {
        return null;
    }

    if (!crypto.timingSafeEqual(
        expectedBuffer,
        actualBuffer
    )) {
        return null;
    }

    return userId;
}

// =====================================
// DATABASE HEALTH CHECK
// =====================================

app.get("/api/db-health", async (req, res) => {

    res.set("Cache-Control", "no-store");

    try {

        await pool.query("SELECT 1");

        res.json({
            ok: true,
            database: "connected"
        });

    } catch (error) {

        console.error(
            "Database health check failed:",
            error.message
        );

        res.status(503).json({
            ok: false,
            database: "unavailable"
        });
    }
});

// =====================================
// CREATE OR RESTORE ANONYMOUS IDENTITY
// =====================================

app.get("/api/identity", async (req, res) => {

    res.set("Cache-Control", "no-store, private");

    try {

        if (!ANON_COOKIE_SECRET) {
            return res.status(503).json({
                ok: false,
                error: "Anonymous identity is not configured."
            });
        }

        const existingCookie = getCookieValue(
            req.headers.cookie,
            ANON_COOKIE_NAME
        );

        let userId = verifyAnonymousCookie(existingCookie);

        if (!userId) {

            userId = crypto.randomUUID();

            const signature = signAnonymousId(userId);

            const cookieValue = `${userId}.${signature}`;

            const attributes = [
                `${ANON_COOKIE_NAME}=${encodeURIComponent(cookieValue)}`,
                "Path=/",
                "HttpOnly",
                "SameSite=Lax",
                "Max-Age=31536000"
            ];

            if (isSecureRequest(req)) {
                attributes.push("Secure");
            }

            res.setHeader(
                "Set-Cookie",
                attributes.join("; ")
            );
        }

        await pool.query(`
            INSERT INTO anonymous_users (user_id)
            VALUES ($1)
            ON CONFLICT (user_id)
            DO UPDATE SET last_seen_at = NOW()
        `, [userId]);

        res.json({
            ok: true
        });

    } catch (error) {

        console.error(
            "Anonymous identity error:",
            error.message
        );

        res.status(500).json({
            ok: false,
            error: "Unable to initialize anonymous identity."
        });
    }
});

// =====================================
// SOCKET.IO IDENTITY VERIFICATION
// =====================================

io.use(async (socket, next) => {

    try {

        const cookieValue = getCookieValue(
            socket.handshake.headers.cookie,
            ANON_COOKIE_NAME
        );

        const userId = verifyAnonymousCookie(cookieValue);

        if (!userId) {
            return next(
                new Error("anonymous_identity_required")
            );
        }

        // Reject identities that have a permanent admin ban.
        const banResult = await pool.query(`
            SELECT 1
            FROM admin_bans
            WHERE user_id = $1
        `, [userId]);

        if (banResult.rowCount > 0) {
            return next(
                new Error("user_permanently_banned")
            );
        }

        const result = await pool.query(`
            UPDATE anonymous_users
            SET last_seen_at = NOW()
            WHERE user_id = $1
            RETURNING user_id
        `, [userId]);

        if (result.rowCount !== 1) {
            return next(
                new Error("anonymous_identity_not_found")
            );
        }

        socket.data.userId = userId;
        socket.data.searching = false;
        socket.data.isFindingMatch = false;

        next();

    } catch (error) {

        console.error(
            "Socket identity verification failed:",
            error.message
        );

        next(
            new Error("anonymous_identity_failed")
        );
    }
});

// =====================================
// ADMIN COOKIE HELPERS
// =====================================

function setAdminCookie(req, res, token, maxAge) {

    const attributes = [
        `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`,
        "Path=/api/admin",
        "HttpOnly",
        "SameSite=Strict",
        `Max-Age=${maxAge}`
    ];

    if (isSecureRequest(req)) {
        attributes.push("Secure");
    }

    res.setHeader(
        "Set-Cookie",
        attributes.join("; ")
    );
}

function clearAdminCookie(req, res) {
    setAdminCookie(req, res, "", 0);
}

// =====================================
// ADMIN AUTHENTICATION MIDDLEWARE
// =====================================

async function requireAdmin(req, res, next) {

    res.set("Cache-Control", "no-store, private");

    const token = getCookieValue(
        req.headers.cookie,
        ADMIN_SESSION_COOKIE
    );

    if (!token || !/^[a-f0-9]{64}$/.test(token)) {

        clearAdminCookie(req, res);

        return res.status(401).json({
            ok: false,
            error: "Admin authentication required."
        });
    }

    const tokenHash = crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");

    try {

        const result = await pool.query(`
            UPDATE admin_sessions
            SET last_used_at = NOW()
            WHERE token_hash = $1
                AND revoked_at IS NULL
                AND expires_at > NOW()
            RETURNING token_hash
        `, [tokenHash]);

        if (result.rowCount !== 1) {

            clearAdminCookie(req, res);

            return res.status(401).json({
                ok: false,
                error: "Admin session expired. Please log in again."
            });
        }

        req.adminSessionTokenHash = tokenHash;

        return next();

    } catch (error) {

        console.error(
            "Admin session verification failed:",
            error.message
        );

        return res.status(500).json({
            ok: false,
            error: "Unable to verify admin session."
        });
    }
}

// =====================================
// ADMIN LOGIN
// =====================================

app.post("/api/admin/login", async (req, res) => {

    if (!isSameOriginRequest(req)) {
        return res.status(403).json({
            ok: false,
            error: "Invalid request origin."
        });
    }

    if (!isValidBcryptHash(ADMIN_PASSWORD_HASH)) {

        console.error(
            "Admin login configuration error: ADMIN_PASSWORD_HASH is missing or invalid."
        );

        return res.status(503).json({
            ok: false,
            error: "Admin login is not configured correctly."
        });
    }

    const ip = req.ip || "unknown";

    if (!allowRateLimit(
        adminLoginAttempts,
        ip,
        5,
        15 * 60 * 1000
    )) {
        return res.status(429).json({
            ok: false,
            error: "Too many login attempts. Try again later."
        });
    }

    const suppliedPassword = req.body?.password;

    if (
        typeof suppliedPassword !== "string" ||
        suppliedPassword.length > 256
    ) {
        return res.status(400).json({
            ok: false,
            error: "Invalid password."
        });
    }

    let passwordMatches = false;

    try {

        passwordMatches = await bcrypt.compare(
            suppliedPassword,
            ADMIN_PASSWORD_HASH
        );

    } catch (error) {

        console.error(
            "Admin password verification failed:",
            error.message
        );

        return res.status(500).json({
            ok: false,
            error: "Unable to verify admin password."
        });
    }

    if (!passwordMatches) {
        return res.status(401).json({
            ok: false,
            error: "Incorrect admin password."
        });
    }

    const token = crypto.randomBytes(32).toString("hex");

    const tokenHash = crypto
        .createHash("sha256")
        .update(token)
        .digest("hex");

    try {

        await pool.query(`
            DELETE FROM admin_sessions
            WHERE expires_at <= NOW()
                OR (
                    revoked_at IS NOT NULL
                    AND revoked_at < NOW() - INTERVAL '30 days'
                )
        `);

        await pool.query(`
            INSERT INTO admin_sessions (
                token_hash,
                expires_at
            )
            VALUES (
                $1,
                NOW() + ($2::bigint * INTERVAL '1 millisecond')
            )
        `, [tokenHash, ADMIN_SESSION_TTL_MS]);

    } catch (error) {

        console.error(
            "Admin session creation failed:",
            error.message
        );

        return res.status(500).json({
            ok: false,
            error: "Unable to create admin session."
        });
    }

    adminLoginAttempts.delete(ip);

    setAdminCookie(
        req,
        res,
        token,
        Math.floor(ADMIN_SESSION_TTL_MS / 1000)
    );

    return res.json({
        ok: true
    });
});

// =====================================
// CHECK ADMIN SESSION
// =====================================

app.get("/api/admin/session", requireAdmin, (req, res) => {

    res.json({
        ok: true,
        authenticated: true
    });
});

// =====================================
// ADMIN VIEW REPORTS
// =====================================

app.get("/api/admin/reports", requireAdmin, async (req, res) => {

    const status = req.query.status || "pending";

    if (!["all", ...ALLOWED_REPORT_STATUSES].includes(status)) {
        return res.status(400).json({
            ok: false,
            error: "Invalid report status."
        });
    }

    try {

        let result;

        const reportColumns = `
            id,
            reporter_id,
            reported_user_id,
            reason,
            status,
            created_at,
            EXISTS (
                SELECT 1
                FROM admin_bans
                WHERE admin_bans.user_id = reports.reported_user_id
            ) AS is_banned
        `;

        if (status === "all") {

            result = await pool.query(`
                SELECT ${reportColumns}
                FROM reports
                ORDER BY created_at DESC
                LIMIT 200
            `);

        } else {

            result = await pool.query(`
                SELECT ${reportColumns}
                FROM reports
                WHERE status = $1
                ORDER BY created_at DESC
                LIMIT 200
            `, [status]);
        }

        res.json({
            ok: true,
            reports: result.rows
        });

    } catch (error) {

        console.error(
            "Admin report retrieval failed:",
            error.message
        );

        res.status(500).json({
            ok: false,
            error: "Unable to load reports."
        });
    }
});

// =====================================
// ADMIN UPDATE REPORT STATUS
// =====================================

app.patch(
    "/api/admin/reports/:id/status",
    requireAdmin,
    async (req, res) => {

        if (!isSameOriginRequest(req)) {
            return res.status(403).json({
                ok: false,
                error: "Invalid request origin."
            });
        }

        const reportId = req.params.id;
        const newStatus = req.body?.status;

        if (!/^\d+$/.test(reportId)) {
            return res.status(400).json({
                ok: false,
                error: "Invalid report ID."
            });
        }

        if (!ALLOWED_REPORT_STATUSES.includes(newStatus)) {
            return res.status(400).json({
                ok: false,
                error: "Invalid report status."
            });
        }

        try {

            const result = await pool.query(`
                UPDATE reports
                SET status = $1
                WHERE id = $2
                RETURNING
                    id,
                    reporter_id,
                    reported_user_id,
                    reason,
                    status,
                    created_at
            `, [newStatus, reportId]);

            if (result.rowCount === 0) {
                return res.status(404).json({
                    ok: false,
                    error: "Report not found."
                });
            }

            res.json({
                ok: true,
                report: result.rows[0]
            });

        } catch (error) {

            console.error(
                "Admin report update failed:",
                error.message
            );

            res.status(500).json({
                ok: false,
                error: "Unable to update report."
            });
        }
    }
);

// =====================================
// ADMIN PERMANENTLY BAN USER
// =====================================

app.post(
    "/api/admin/users/:userId/ban",
    requireAdmin,
    async (req, res) => {

        if (!isSameOriginRequest(req)) {
            return res.status(403).json({
                ok: false,
                error: "Invalid request origin."
            });
        }

        const userId = req.params.userId;
        const reportId = req.body?.reportId;

        const uuidPattern =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        if (!uuidPattern.test(userId)) {
            return res.status(400).json({
                ok: false,
                error: "Invalid user ID."
            });
        }

        if (
            reportId !== undefined &&
            (
                !/^\d+$/.test(String(reportId)) ||
                Number(reportId) <= 0
            )
        ) {
            return res.status(400).json({
                ok: false,
                error: "Invalid report ID."
            });
        }

        let client;

        try {

            client = await pool.connect();

            await client.query("BEGIN");

            const userResult = await client.query(`
                SELECT user_id
                FROM anonymous_users
                WHERE user_id = $1
                FOR UPDATE
            `, [userId]);

            if (userResult.rowCount !== 1) {

                await client.query("ROLLBACK");

                return res.status(404).json({
                    ok: false,
                    error: "The reported user was not found."
                });
            }

            if (reportId !== undefined) {

                const reportResult = await client.query(`
                    SELECT id, reported_user_id
                    FROM reports
                    WHERE id = $1
                    FOR UPDATE
                `, [reportId]);

                if (reportResult.rowCount !== 1) {

                    await client.query("ROLLBACK");

                    return res.status(404).json({
                        ok: false,
                        error: "The report was not found."
                    });
                }

                if (
                    reportResult.rows[0].reported_user_id !== userId
                ) {

                    await client.query("ROLLBACK");

                    return res.status(400).json({
                        ok: false,
                        error: "This report does not belong to the selected user."
                    });
                }
            }

            const banResult = await client.query(`
                INSERT INTO admin_bans (
                    user_id,
                    report_id
                )
                VALUES ($1, $2)
                ON CONFLICT (user_id)
                DO NOTHING
                RETURNING user_id
            `, [userId, reportId ?? null]);

            const alreadyBanned = banResult.rowCount === 0;

            if (reportId !== undefined) {

                await client.query(`
                    UPDATE reports
                    SET status = 'actioned'
                    WHERE id = $1
                `, [reportId]);
            }

            await client.query("COMMIT");

            // Disconnect every active socket belonging to this identity.
            for (const targetSocket of io.sockets.sockets.values()) {

                if (targetSocket.data.userId !== userId) {
                    continue;
                }

                removeFromWaiting(targetSocket.id);

                if (partners.has(targetSocket.id)) {
                    disconnectPartner(targetSocket, true);
                }

                targetSocket.data.searching = false;

                targetSocket.emit("admin-banned");

                targetSocket.disconnect(true);
            }

            console.log(
                "MEETON admin ban saved:",
                userId,
                alreadyBanned ? "(already banned)" : "(new ban)"
            );

            return res.json({
                ok: true,
                alreadyBanned
            });

        } catch (error) {

            if (client) {
                try {
                    await client.query("ROLLBACK");
                } catch (rollbackError) {
                    console.error(
                        "Admin ban rollback failed:",
                        rollbackError.message
                    );
                }
            }

            console.error(
                "Admin permanent ban failed:",
                error.message
            );

            return res.status(500).json({
                ok: false,
                error: "Unable to permanently block this user."
            });

        } finally {

            if (client) {
                client.release();
            }
        }
    }
);

// =====================================
// ADMIN LOGOUT
// =====================================

app.post(
    "/api/admin/logout",
    requireAdmin,
    async (req, res) => {

        if (!isSameOriginRequest(req)) {
            return res.status(403).json({
                ok: false,
                error: "Invalid request origin."
            });
        }

        try {

            await pool.query(`
                UPDATE admin_sessions
                SET revoked_at = NOW()
                WHERE token_hash = $1
                    AND revoked_at IS NULL
            `, [req.adminSessionTokenHash]);

            clearAdminCookie(req, res);

            return res.json({
                ok: true
            });

        } catch (error) {

            console.error(
                "Admin logout failed:",
                error.message
            );

            return res.status(500).json({
                ok: false,
                error: "Unable to complete admin logout."
            });
        }
    }
);

// =====================================
// BLOCK DATABASE HELPERS
// =====================================

function getPairKey(user1, user2) {
    return [user1, user2].sort().join("_");
}

function isBlocked(user1, user2) {
    return blockedPairs.has(getPairKey(user1, user2));
}

async function getBlockedUserIds(userId) {

    const result = await pool.query(`
        SELECT blocked_id AS user_id
        FROM user_blocks
        WHERE blocker_id = $1

        UNION

        SELECT blocker_id AS user_id
        FROM user_blocks
        WHERE blocked_id = $1
    `, [userId]);

    return new Set(
        result.rows.map(row => row.user_id)
    );
}

async function areUsersBlocked(user1, user2) {

    const result = await pool.query(`
        SELECT EXISTS (
            SELECT 1
            FROM user_blocks
            WHERE
                (blocker_id = $1 AND blocked_id = $2)
                OR
                (blocker_id = $2 AND blocked_id = $1)
        ) AS blocked
    `, [user1, user2]);

    return result.rows[0].blocked;
}

// =====================================
// RECENT MATCH HELPERS
// =====================================

function recordRecentMatch(user1, user2) {

    if (!recentPartners.has(user1)) {
        recentPartners.set(user1, new Map());
    }

    if (!recentPartners.has(user2)) {
        recentPartners.set(user2, new Map());
    }

    const now = Date.now();

    recentPartners.get(user1).set(user2, now);
    recentPartners.get(user2).set(user1, now);
}

function isRecentlyMatched(user1, user2) {

    const lastMatch = recentPartners.get(user1)?.get(user2);

    if (!lastMatch) return false;

    return Date.now() - lastMatch < RECENT_MATCH_COOLDOWN_MS;
}

function recentMatchesCleanup() {

    const cutoff = Date.now() - RECENT_MATCH_COOLDOWN_MS;

    for (const [userId, history] of recentPartners.entries()) {

        for (const [partnerId, timestamp] of history.entries()) {

            if (timestamp < cutoff) {
                history.delete(partnerId);
            }
        }

        if (history.size === 0) {
            recentPartners.delete(userId);
        }
    }
}

// =====================================
// WAITING QUEUE HELPERS
// =====================================

function removeFromWaiting(socketId) {

    waitingUsers = waitingUsers.filter(
        id => id !== socketId
    );

    const timer = queueRetryTimers.get(socketId);

    if (timer) {
        clearTimeout(timer);
        queueRetryTimers.delete(socketId);
    }
}

// =====================================
// RECENT MATCH FALLBACK
// =====================================

function scheduleRecentMatchFallback(socket) {

    if (queueRetryTimers.has(socket.id)) return;

    const timer = setTimeout(() => {

        queueRetryTimers.delete(socket.id);

        if (!waitingUsers.includes(socket.id)) return;
        if (!socket.data.searching) return;
        if (partners.has(socket.id)) return;

        const activeSocket = io.sockets.sockets.get(socket.id);

        if (!activeSocket) return;

        findMatch(activeSocket, true);

    }, RECENT_MATCH_FALLBACK_MS);

    queueRetryTimers.set(socket.id, timer);
}

// =====================================
// DISCONNECT PARTNER
// =====================================

function disconnectPartner(socket, notify = true) {

    const partnerId = partners.get(socket.id);

    if (!partnerId) return;

    const partnerSocket = io.sockets.sockets.get(partnerId);

    partners.delete(socket.id);
    partners.delete(partnerId);

    socket.data.isTyping = false;
    socket.data.searching = false;

    if (partnerSocket) {
        partnerSocket.data.isTyping = false;
        partnerSocket.data.searching = false;
    }

    if (notify) {
        io.to(partnerId).emit("partner-stop-typing");
        io.to(partnerId).emit("partner-left");
    }
}

// =====================================
// FIND A STRANGER
// =====================================

async function findMatch(socket, allowRecentMatches = false) {

    if (!io.sockets.sockets.has(socket.id)) return;
    if (!socket.data.searching) return;
    if (partners.has(socket.id)) return;
    if (socket.data.isFindingMatch) return;

    socket.data.isFindingMatch = true;

    removeFromWaiting(socket.id);

    try {

        const blockedUserIds = await getBlockedUserIds(
            socket.data.userId
        );

        if (!io.sockets.sockets.has(socket.id)) return;
        if (!socket.data.searching) return;
        if (partners.has(socket.id)) return;

        const queuedUsers = [...new Set(waitingUsers)];

        const availableUsers = queuedUsers.filter(userId => {

            const candidateSocket = io.sockets.sockets.get(userId);

            if (!candidateSocket) return false;

            const candidateIdentity = candidateSocket.data.userId;

            return (
                userId !== socket.id &&
                candidateSocket.data.searching === true &&
                waitingUsers.includes(userId) &&
                !partners.has(userId) &&
                candidateIdentity !== socket.data.userId &&
                !blockedUserIds.has(candidateIdentity) &&
                !isBlocked(socket.id, userId)
            );
        });

        const freshUsers = availableUsers.filter(userId => {
            return !isRecentlyMatched(socket.id, userId);
        });

        let candidates = freshUsers;

        if (
            candidates.length === 0 &&
            allowRecentMatches
        ) {
            candidates = availableUsers;
        }

        if (candidates.length === 0) {

            if (!waitingUsers.includes(socket.id)) {
                waitingUsers.push(socket.id);
            }

            socket.emit("waiting");

            if (
                availableUsers.length > 0 &&
                freshUsers.length === 0 &&
                !allowRecentMatches
            ) {
                scheduleRecentMatchFallback(socket);
            }

            console.log("User waiting:", socket.id);

            return;
        }

        candidates = [...candidates].sort(
            () => Math.random() - 0.5
        );

        let partnerId = null;
        let partnerSocket = null;

        for (const candidateId of candidates) {

            if (
                !io.sockets.sockets.has(socket.id) ||
                !socket.data.searching ||
                partners.has(socket.id)
            ) {
                return;
            }

            const candidateSocket =
                io.sockets.sockets.get(candidateId);

            if (
                !candidateSocket ||
                !candidateSocket.data.searching ||
                !waitingUsers.includes(candidateId) ||
                partners.has(candidateId)
            ) {
                continue;
            }

            const candidateIdentity = candidateSocket.data.userId;

            if (
                !candidateIdentity ||
                candidateIdentity === socket.data.userId
            ) {
                continue;
            }

            const pairBlocked = await areUsersBlocked(
                socket.data.userId,
                candidateIdentity
            );

            if (pairBlocked) continue;

            if (
                !io.sockets.sockets.has(socket.id) ||
                !socket.data.searching ||
                partners.has(socket.id) ||
                !io.sockets.sockets.has(candidateId) ||
                !candidateSocket.data.searching ||
                partners.has(candidateId)
            ) {
                continue;
            }

            partnerId = candidateId;
            partnerSocket = candidateSocket;

            break;
        }

        if (!partnerId || !partnerSocket) {

            if (!waitingUsers.includes(socket.id)) {
                waitingUsers.push(socket.id);
            }

            socket.emit("waiting");

            return;
        }

        removeFromWaiting(socket.id);
        removeFromWaiting(partnerId);

        socket.data.searching = false;
        partnerSocket.data.searching = false;

        socket.data.isTyping = false;
        partnerSocket.data.isTyping = false;

        partners.set(socket.id, partnerId);
        partners.set(partnerId, socket.id);

        recordRecentMatch(socket.id, partnerId);

        io.to(socket.id).emit("matched", {
            initiator: true
        });

        io.to(partnerId).emit("matched", {
            initiator: false
        });

        console.log(
            "MEETON users matched:",
            socket.id,
            partnerId
        );

    } catch (error) {

        console.error(
            "Database matching error:",
            error.message
        );

        socket.data.searching = false;

        removeFromWaiting(socket.id);

        socket.emit("matching-error");

    } finally {

        socket.data.isFindingMatch = false;
    }
}

// =====================================
// ICE SERVER CONFIGURATION
// =====================================

app.get("/api/ice-servers", (req, res) => {

    res.set({
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "Pragma": "no-cache"
    });

    const iceServers = [
        {
            urls: "stun:stun.l.google.com:19302"
        },
        {
            urls: "stun:stun1.l.google.com:19302"
        }
    ];

    const turnUrls = (process.env.TURN_URLS || "")
        .split(",")
        .map(url => url.trim())
        .filter(Boolean);

    const sharedSecret = process.env.TURN_SHARED_SECRET;

    let turnConfigured = false;

    if (turnUrls.length > 0 && sharedSecret) {

        const requestedTTL = Number(
            process.env.TURN_CREDENTIAL_TTL_SECONDS || 3600
        );

        const ttl = Math.min(
            Math.max(
                Number.isFinite(requestedTTL) ? requestedTTL : 3600,
                300
            ),
            86400
        );

        const expiry = Math.floor(Date.now() / 1000) + ttl;

        const username =
            `${expiry}:${crypto.randomBytes(8).toString("hex")}`;

        const credential = crypto
            .createHmac("sha1", sharedSecret)
            .update(username)
            .digest("base64");

        iceServers.push({
            urls: turnUrls,
            username,
            credential
        });

        turnConfigured = true;
    }

    res.json({
        iceServers,
        turnConfigured
    });
});

// =====================================
// SOCKET CONNECTION
// =====================================

io.on("connection", socket => {

    socket.data.isTyping = false;

    console.log(
        "MEETON user connected:",
        socket.id
    );

    // =================================
    // START SEARCH
    // =================================

    socket.on("start-chat", () => {

        if (partners.has(socket.id)) return;

        if (socket.data.searching) {
            socket.emit("waiting");
            return;
        }

        socket.data.searching = true;

        findMatch(socket);
    });

    // =================================
    // CANCEL SEARCH
    // =================================

    socket.on("cancel-search", () => {

        console.log("Search cancelled:", socket.id);

        socket.data.searching = false;

        removeFromWaiting(socket.id);

        if (partners.has(socket.id)) {
            disconnectPartner(socket);
        }

        socket.emit("search-cancelled");
    });

    // =================================
    // NEXT STRANGER
    // =================================

    socket.on("next-stranger", () => {

        removeFromWaiting(socket.id);

        disconnectPartner(socket);

        socket.data.searching = true;

        findMatch(socket);
    });

    // =================================
    // END CHAT
    // =================================

    socket.on("end-chat", () => {

        socket.data.searching = false;

        removeFromWaiting(socket.id);

        disconnectPartner(socket);

        socket.emit("chat-ended");
    });

    // =================================
    // TEXT MESSAGES
    // =================================

    socket.on("send-message", (message, ack) => {

        const partnerId = partners.get(socket.id);

        if (!partnerId) {
            reply(ack, {
                ok: false,
                reason: "not-matched"
            });
            return;
        }

        if (typeof message !== "string") {
            reply(ack, {
                ok: false,
                reason: "invalid-message"
            });
            return;
        }

        const cleanMessage = message.trim();

        if (!cleanMessage || cleanMessage.length > 2000) {
            reply(ack, {
                ok: false,
                reason: "invalid-message"
            });
            return;
        }

        if (!allowRateLimit(messageLimits, socket.id, 8, 10000)) {

            reply(ack, {
                ok: false,
                reason: "rate-limit"
            });

            socket.emit("message-rate-limited");

            return;
        }

        const payload = {
            text: cleanMessage,
            timestamp: Date.now()
        };

        io.to(partnerId).emit("chat-message", payload);

        if (socket.data.isTyping) {

            socket.data.isTyping = false;

            io.to(partnerId).emit("partner-stop-typing");
        }

        reply(ack, {
            ok: true,
            timestamp: payload.timestamp
        });
    });

    // =================================
    // TYPING INDICATOR
    // =================================

    socket.on("typing", () => {

        const partnerId = partners.get(socket.id);

        if (!partnerId) return;

        if (socket.data.isTyping) return;

        socket.data.isTyping = true;

        io.to(partnerId).emit("partner-typing");
    });

    socket.on("stop-typing", () => {

        const partnerId = partners.get(socket.id);

        socket.data.isTyping = false;

        if (partnerId) {
            io.to(partnerId).emit("partner-stop-typing");
        }
    });

    // =================================
    // CAMERA AND MICROPHONE STATUS
    // =================================

    socket.on("media-state", state => {

        const partnerId = partners.get(socket.id);

        if (!partnerId || !state) return;

        if (
            typeof state.cameraEnabled !== "boolean" ||
            typeof state.microphoneEnabled !== "boolean"
        ) {
            return;
        }

        io.to(partnerId).emit("partner-media-state", {
            cameraEnabled: state.cameraEnabled,
            microphoneEnabled: state.microphoneEnabled
        });
    });

    // =================================
    // VIDEO SIGNALING
    // =================================

    socket.on("video-ready", () => {

        const partnerId = partners.get(socket.id);

        if (partnerId) {
            io.to(partnerId).emit("partner-video-ready");
        }
    });

    socket.on("video-offer", offer => {

        const partnerId = partners.get(socket.id);

        if (
            !partnerId ||
            !offer ||
            offer.type !== "offer" ||
            typeof offer.sdp !== "string" ||
            offer.sdp.length > 200000
        ) {
            return;
        }

        io.to(partnerId).emit("video-offer", offer);
    });

    socket.on("video-answer", answer => {

        const partnerId = partners.get(socket.id);

        if (
            !partnerId ||
            !answer ||
            answer.type !== "answer" ||
            typeof answer.sdp !== "string" ||
            answer.sdp.length > 200000
        ) {
            return;
        }

        io.to(partnerId).emit("video-answer", answer);
    });

    socket.on("video-candidate", candidate => {

        const partnerId = partners.get(socket.id);

        if (
            !partnerId ||
            !candidate ||
            typeof candidate !== "object" ||
            typeof candidate.candidate !== "string" ||
            candidate.candidate.length > 10000
        ) {
            return;
        }

        io.to(partnerId).emit("video-candidate", candidate);
    });

    socket.on("end-video", () => {

        const partnerId = partners.get(socket.id);

        if (partnerId) {
            io.to(partnerId).emit("partner-video-ended");
        }
    });

    // =================================
    // REPORT USER
    // =================================

    socket.on("report-user", async reason => {

        if (!ALLOWED_REPORT_REASONS.includes(reason)) {
            return;
        }

        const partnerId = partners.get(socket.id);

        if (!partnerId) return;

        const partnerSocket =
            io.sockets.sockets.get(partnerId);

        if (!partnerSocket) return;

        const reporterId = socket.data.userId;
        const reportedUserId = partnerSocket.data.userId;

        if (
            !reporterId ||
            !reportedUserId ||
            reporterId === reportedUserId
        ) {
            socket.emit("report-failed");
            return;
        }

        if (!allowRateLimit(reportLimits, socket.id, 3, 600000)) {

            socket.emit("report-rate-limited");

            return;
        }

        try {

            await pool.query(`
                INSERT INTO reports (
                    reporter_id,
                    reported_user_id,
                    reason
                )
                VALUES ($1, $2, $3)
            `, [
                reporterId,
                reportedUserId,
                reason
            ]);

            console.log("MEETON report saved successfully.");

            socket.emit("report-received");

        } catch (error) {

            console.error(
                "Failed to save report:",
                error.message
            );

            socket.emit("report-failed");
        }
    });

    // =================================
    // NORMAL USER BLOCK
    // =================================

    socket.on("block-user", async () => {

        const partnerId = partners.get(socket.id);

        if (!partnerId) return;

        const partnerSocket =
            io.sockets.sockets.get(partnerId);

        if (!partnerSocket) {
            socket.emit("block-failed");
            return;
        }

        const blockerId = socket.data.userId;
        const blockedId = partnerSocket.data.userId;

        if (
            !blockerId ||
            !blockedId ||
            blockerId === blockedId
        ) {
            socket.emit("block-failed");
            return;
        }

        try {

            await pool.query(`
                INSERT INTO user_blocks (
                    blocker_id,
                    blocked_id
                )
                VALUES ($1, $2)
                ON CONFLICT (blocker_id, blocked_id)
                DO NOTHING
            `, [blockerId, blockedId]);

            blockedPairs.add(
                getPairKey(socket.id, partnerId)
            );

            if (
                partners.get(socket.id) === partnerId &&
                partners.get(partnerId) === socket.id
            ) {

                partners.delete(socket.id);
                partners.delete(partnerId);

                removeFromWaiting(socket.id);
                removeFromWaiting(partnerId);

                socket.data.isTyping = false;
                socket.data.searching = false;

                partnerSocket.data.isTyping = false;
                partnerSocket.data.searching = false;

                io.to(partnerId).emit("partner-blocked");
            }

            socket.emit("block-confirmed");

            console.log("MEETON permanent block saved.");

        } catch (error) {

            console.error(
                "Failed to save block:",
                error.message
            );

            socket.emit("block-failed");
        }
    });

    // =================================
    // DISCONNECT
    // =================================

    socket.on("disconnect", () => {

        console.log(
            "MEETON user disconnected:",
            socket.id
        );

        socket.data.searching = false;

        removeFromWaiting(socket.id);

        disconnectPartner(socket);

        recentMatchesCleanup();

        messageLimits.delete(socket.id);
        reportLimits.delete(socket.id);

        socket.data.isTyping = false;
    });

});

// =====================================
// START SERVER
// =====================================

async function startServer() {

    try {

        if (ANON_COOKIE_SECRET.length < 32) {
            throw new Error(
                "ANON_COOKIE_SECRET must contain at least 32 characters."
            );
        }

        if (!isValidBcryptHash(ADMIN_PASSWORD_HASH)) {
            console.error(
                "WARNING: ADMIN_PASSWORD_HASH is missing or invalid. " +
                "MEETON will start, but admin login will remain unavailable until it is corrected."
            );
        }

        await initializeDatabase();

        console.log(
            "MEETON database initialization successful."
        );

        server.listen(PORT, "0.0.0.0", () => {

            console.log(
                `MEETON server running on port ${PORT}`
            );
        });

    } catch (error) {

        console.error(
            "Failed to initialize MEETON:",
            error.message
        );

        process.exit(1);
    }
}

startServer();
