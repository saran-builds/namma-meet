require("dotenv").config();

const bcrypt = require("bcryptjs");

const hash = (process.env.ADMIN_PASSWORD_HASH || "").trim();

if (!/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(hash)) {
    console.log("ERROR: ADMIN_PASSWORD_HASH is missing or invalid.");
    process.exit(1);
}

const stdin = process.stdin;

if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    console.log("Please run this in the VS Code terminal.");
    process.exit(1);
}

let password = "";
let checking = false;

console.log("Enter your original admin password (input hidden):");

stdin.setRawMode(true);
stdin.resume();
stdin.setEncoding("utf8");

stdin.on("data", async (data) => {

    for (const char of data) {

        if (char === "\u0003") {
            stdin.setRawMode(false);
            process.exit();
        }

        if (char === "\r" || char === "\n") {

            if (checking) return;
            checking = true;

            stdin.setRawMode(false);
            stdin.pause();

            console.log("");

            try {

                const matches = await bcrypt.compare(
                    password,
                    hash
                );

                password = "";

                if (matches) {
                    console.log("SUCCESS: PASSWORD AND HASH MATCH.");
                } else {
                    console.log("FAILED: PASSWORD AND HASH DO NOT MATCH.");
                }

            } catch (error) {
                password = "";
                console.log("Verification error:", error.message);
            }

            process.exit(0);
        }

        if (char === "\u007f" || char === "\b") {
            password = password.slice(0, -1);
        } else {
            password += char;
        }
    }
});