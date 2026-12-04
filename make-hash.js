const bcrypt = require("bcryptjs");

if (
    !process.stdin.isTTY ||
    typeof process.stdin.setRawMode !== "function"
) {
    console.error("Run this script in the VS Code terminal.");
    process.exit(1);
}

let password = "";

process.stdout.write(
    "Enter your current LIVE admin password (input hidden): "
);

process.stdin.setRawMode(true);
process.stdin.resume();
process.stdin.setEncoding("utf8");

process.stdin.on("data", async (data) => {
    for (const char of data) {

        if (char === "\u0003") {
            process.exit();
        }

        if (char === "\r" || char === "\n") {

            process.stdin.setRawMode(false);
            process.stdin.pause();

            if (!password) {
                console.log("Password cannot be empty.");
                process.exit(1);
            }

            try {
                const hash = await bcrypt.hash(password, 12);

                console.log("\nYour new bcrypt hash:");
                console.log("ADMIN_PASSWORD_HASH=" + hash);

                password = "";
                process.exit(0);

            } catch (error) {
                console.error("Hash generation failed:", error.message);
                process.exit(1);
            }

            return;
        }

        if (char === "\u007f" || char === "\b") {
            password = password.slice(0, -1);
        } else {
            password += char;
        }
    }
});