
const express = require("express");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
    maxHttpBufferSize: 1_000_000,
    pingInterval: 25000,
    pingTimeout: 20000
});

app.use(express.static(path.join(__dirname, "public")));

// =====================================
// SERVER CONFIGURATION
// =====================================

const PORT = process.env.PORT || 3000;

const RECENT_MATCH_COOLDOWN_MS = 20000;
const RECENT_MATCH_FALLBACK_MS = 20000;

const ALLOWED_REPORT_REASONS = [
    "Inappropriate behaviour",
    "Harassment or bullying",
    "Nudity or sexual content",
    "Spam or scam",
    "Other"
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


// =====================================
// RATE LIMIT HELPER
// =====================================

function allowRateLimit(store, socketId, maxEvents, windowMs) {
    const now = Date.now();

    let entry = store.get(socketId);

    if (!entry || now >= entry.resetAt) {
        entry = {
            count: 0,
            resetAt: now + windowMs
        };
    }

    if (entry.count >= maxEvents) {
        store.set(socketId, entry);
        return false;
    }

    entry.count++;
    store.set(socketId, entry);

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
// BLOCK HELPERS
// =====================================

function getPairKey(user1, user2) {
    return [user1, user2].sort().join("_");
}

function isBlocked(user1, user2) {
    return blockedPairs.has(getPairKey(user1, user2));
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

function removeRecentMatchesForUser(socketId) {
    recentPartners.delete(socketId);

    for (const history of recentPartners.values()) {
        history.delete(socketId);
    }
}


// =====================================
// WAITING QUEUE HELPERS
// =====================================

function removeFromWaiting(socketId) {
    waitingUsers = waitingUsers.filter(id => id !== socketId);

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
        if (partners.has(socket.id)) return;

        const activeSocket = io.sockets.sockets.get(socket.id);

        if (!activeSocket) return;

        // After waiting, allow a recent match if no alternative exists.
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

    partners.delete(socket.id);
    partners.delete(partnerId);

    socket.data.isTyping = false;

    if (notify) {
        io.to(partnerId).emit("partner-stop-typing");
        io.to(partnerId).emit("partner-left");
    }
}


// =====================================
// FIND A STRANGER
// =====================================

function findMatch(socket, allowRecentMatches = false) {

    if (!io.sockets.sockets.has(socket.id)) return;

    if (partners.has(socket.id)) return;

    // Remove duplicate entries and any old retry timer.
    removeFromWaiting(socket.id);

    const queuedUsers = [...new Set(waitingUsers)];

    const availableUsers = queuedUsers.filter(userId => {
        return (
            userId !== socket.id &&
            io.sockets.sockets.has(userId) &&
            !isBlocked(socket.id, userId) &&
            !partners.has(userId)
        );
    });

    // Prefer strangers the user has not recently met.
    const freshUsers = availableUsers.filter(userId => {
        return !isRecentlyMatched(socket.id, userId);
    });

    let candidates = freshUsers;

    // If no alternative exists after the waiting period,
    // allow a recent match instead of keeping users waiting forever.
    if (candidates.length === 0 && allowRecentMatches) {
        candidates = availableUsers;
    }

    // No eligible stranger available.
    if (candidates.length === 0) {

        if (!waitingUsers.includes(socket.id)) {
            waitingUsers.push(socket.id);
        }

        socket.emit("waiting");

        // Retry later if available users are only recent matches.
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

    // Select a random stranger.
    const randomIndex = Math.floor(
        Math.random() * candidates.length
    );

    const partnerId = candidates[randomIndex];

    // Remove both users from the queue.
    removeFromWaiting(socket.id);
    removeFromWaiting(partnerId);

    // Create a pair.
    partners.set(socket.id, partnerId);
    partners.set(partnerId, socket.id);

    socket.data.isTyping = false;

    const partnerSocket = io.sockets.sockets.get(partnerId);

    if (partnerSocket) {
        partnerSocket.data.isTyping = false;
    }

    recordRecentMatch(socket.id, partnerId);

    // Notify both users.
    io.to(socket.id).emit("matched", {
        initiator: true
    });

    io.to(partnerId).emit("matched", {
        initiator: false
    });

    console.log("MEETON users matched:", socket.id, partnerId);
}


// =====================================
// TEMPORARY TURN CREDENTIAL ENDPOINT
// =====================================

// This follows the TURN REST shared-secret convention.
// Your TURN provider must support this credential format.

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

    console.log("MEETON user connected:", socket.id);


    // =================================
    // START SEARCH
    // =================================

    socket.on("start-chat", () => {

        if (partners.has(socket.id)) return;

        if (waitingUsers.includes(socket.id)) {
            socket.emit("waiting");
            return;
        }

        findMatch(socket);
    });


    // =================================
    // CANCEL SEARCH
    // =================================

    socket.on("cancel-search", () => {

        console.log("Search cancelled:", socket.id);

        removeFromWaiting(socket.id);

        // Handle a match created just before cancellation.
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

        findMatch(socket);
    });


    // =================================
    // END CHAT
    // =================================

    socket.on("end-chat", () => {

        removeFromWaiting(socket.id);

        disconnectPartner(socket);

        socket.emit("chat-ended");
    });


    // =================================
    // TEXT MESSAGES WITH RATE LIMITING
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

        // Limit to 8 messages per 10 seconds.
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

        // Stop the typing indicator after sending.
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

    socket.on("report-user", reason => {

        if (!ALLOWED_REPORT_REASONS.includes(reason)) return;

        const partnerId = partners.get(socket.id);

        if (!partnerId) return;

        // Limit report submissions per session.
        if (!allowRateLimit(reportLimits, socket.id, 3, 600000)) {
            socket.emit("report-rate-limited");
            return;
        }

        console.log("MEETON USER REPORT:", {
            reporter: socket.id,
            reportedUser: partnerId,
            reason,
            time: new Date().toISOString()
        });

        // Reports are logged, not permanently stored yet.
        socket.emit("report-received");
    });


    // =================================
    // BLOCK USER
    // =================================

    socket.on("block-user", () => {

        const partnerId = partners.get(socket.id);

        if (!partnerId) return;

        blockedPairs.add(
            getPairKey(socket.id, partnerId)
        );

        partners.delete(socket.id);
        partners.delete(partnerId);

        removeFromWaiting(socket.id);
        removeFromWaiting(partnerId);

        socket.data.isTyping = false;

        io.to(partnerId).emit("partner-blocked");

        socket.emit("block-confirmed");

        console.log("MEETON user blocked:", socket.id, partnerId);
    });


    // =================================
    // DISCONNECT
    // =================================

    socket.on("disconnect", () => {

        console.log("MEETON user disconnected:", socket.id);

        removeFromWaiting(socket.id);

        disconnectPartner(socket);

        recentMatchesCleanup();

        messageLimits.delete(socket.id);
        reportLimits.delete(socket.id);

        socket.data.isTyping = false;
    });

});


// =====================================
// REMOVE EXPIRED MATCH HISTORY
// =====================================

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
// START SERVER
// =====================================

server.listen(PORT, "0.0.0.0", () => {
    console.log(`MEETON server running on port ${PORT}`);
});
