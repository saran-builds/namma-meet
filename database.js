
const { Pool } = require("pg");

// Check that the Neon connection string exists.
if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is missing from .env");
}

// Connect to Neon PostgreSQL.
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
});

pool.on("error", (error) => {
    console.error("Unexpected PostgreSQL error:", error.message);
});

// =====================================
// INITIALIZE MEETON DATABASE TABLES
// =====================================

async function initializeDatabase() {

    await pool.query("SELECT 1");

    console.log("Connected to Neon PostgreSQL!");

    // =================================
    // ANONYMOUS USERS
    // =================================

    await pool.query(`
        CREATE TABLE IF NOT EXISTS anonymous_users (
            user_id UUID PRIMARY KEY,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);

    // =================================
    // USER BLOCKS
    // =================================

    await pool.query(`
        CREATE TABLE IF NOT EXISTS user_blocks (
            blocker_id UUID NOT NULL
                REFERENCES anonymous_users(user_id),
            blocked_id UUID NOT NULL
                REFERENCES anonymous_users(user_id),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (blocker_id, blocked_id),
            CHECK (blocker_id <> blocked_id)
        );
    `);

    // =================================
    // USER REPORTS
    // =================================

    await pool.query(`
        CREATE TABLE IF NOT EXISTS reports (
            id BIGSERIAL PRIMARY KEY,
            reporter_id UUID NOT NULL
                REFERENCES anonymous_users(user_id),
            reported_user_id UUID NOT NULL
                REFERENCES anonymous_users(user_id),
            reason TEXT NOT NULL CHECK (
                reason IN (
                    'Inappropriate behaviour',
                    'Harassment or bullying',
                    'Nudity or sexual content',
                    'Spam or scam',
                    'Other'
                )
            ),
            status TEXT NOT NULL DEFAULT 'pending' CHECK (
                status IN (
                    'pending',
                    'reviewed',
                    'dismissed',
                    'actioned'
                )
            ),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CHECK (reporter_id <> reported_user_id)
        );
    `);

    // =================================
    // ADMIN SESSIONS
    // =================================

    await pool.query(`
        CREATE TABLE IF NOT EXISTS admin_sessions (
            token_hash TEXT PRIMARY KEY
                CHECK (
                    token_hash ~ '^[0-9a-f]{64}$'
                ),

            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

            expires_at TIMESTAMPTZ NOT NULL,

            revoked_at TIMESTAMPTZ,

            CHECK (expires_at > created_at)
        );
    `);

    // =================================
    // DATABASE INDEXES
    // =================================

    await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked_id
        ON user_blocks(blocked_id);
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_reports_created_at
        ON reports(created_at DESC);
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_reports_status_created_at
        ON reports(status, created_at DESC);
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_admin_sessions_active_expiry
        ON admin_sessions(expires_at)
        WHERE revoked_at IS NULL;
    `);

    console.log("MEETON database tables are ready!");
}

// =====================================
// EXPORT DATABASE FUNCTIONS
// =====================================

module.exports = {
    pool,
    initializeDatabase
};
