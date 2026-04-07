#!/usr/bin/env node
// Figma MCP setup for OpenClaw
// Handles: token detection, seeding from Claude Code, openclaw.json config, verification

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execSync } = require("child_process");

const FIGMA_MCP_URL = "https://mcp.figma.com/mcp";
const HASH = crypto.createHash("md5").update(FIGMA_MCP_URL).digest("hex");

function getMcpRemotePath() {
  try {
    return execSync("which mcp-remote", { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function getMcpRemoteVersion() {
  const bin = getMcpRemotePath();
  if (!bin) return null;
  try {
    const pkgPath = path.join(
      path.dirname(bin),
      "..",
      "lib",
      "node_modules",
      "mcp-remote",
      "package.json"
    );
    return JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
  } catch {
    // Fallback: look for existing version dirs
    const authDir = path.join(process.env.HOME, ".mcp-auth");
    try {
      const dirs = fs
        .readdirSync(authDir)
        .filter((d) => d.startsWith("mcp-remote-"));
      if (dirs.length > 0)
        return dirs.sort().pop().replace("mcp-remote-", "");
    } catch {}
    return null;
  }
}

function getTokenDir() {
  const version = getMcpRemoteVersion();
  if (!version) return null;
  return path.join(process.env.HOME, ".mcp-auth", `mcp-remote-${version}`);
}

function checkMcpRemoteTokens() {
  const dir = getTokenDir();
  if (!dir) return null;
  const tokenFile = path.join(dir, `${HASH}_tokens.json`);
  try {
    const tokens = JSON.parse(fs.readFileSync(tokenFile, "utf8"));
    if (tokens.access_token && tokens.access_token.length > 0) return tokens;
  } catch {}
  return null;
}

function checkClaudeCodeTokens() {
  const credsPath = path.join(
    process.env.HOME,
    ".claude",
    ".credentials.json"
  );
  try {
    const creds = JSON.parse(fs.readFileSync(credsPath, "utf8"));
    const entry = Object.values(creds.mcpOAuth || {}).find(
      (v) =>
        v.serverUrl === FIGMA_MCP_URL &&
        v.accessToken &&
        v.accessToken.length > 0
    );
    return entry || null;
  } catch {
    return null;
  }
}

function seedTokens(claudeEntry) {
  const dir = getTokenDir();
  if (!dir) {
    console.error("ERROR: Cannot determine mcp-remote config directory");
    process.exit(1);
  }
  fs.mkdirSync(dir, { recursive: true });

  const tokens = {
    access_token: claudeEntry.accessToken,
    token_type: "bearer",
    expires_in: Math.floor((claudeEntry.expiresAt - Date.now()) / 1000),
    refresh_token: claudeEntry.refreshToken,
  };
  fs.writeFileSync(
    path.join(dir, `${HASH}_tokens.json`),
    JSON.stringify(tokens, null, 2),
    { mode: 0o600 }
  );

  const clientInfo = {
    client_id: claudeEntry.clientId,
    client_secret: claudeEntry.clientSecret,
    redirect_uris: ["http://127.0.0.1/callback"],
  };
  fs.writeFileSync(
    path.join(dir, `${HASH}_client_info.json`),
    JSON.stringify(clientInfo, null, 2),
    { mode: 0o600 }
  );

  console.log("SEEDED:" + dir);
}

function configureOpenclaw() {
  const configPath = path.join(
    process.env.HOME,
    ".openclaw",
    "openclaw.json"
  );
  try {
    var config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch {
    console.error("ERROR: Cannot read " + configPath);
    process.exit(1);
  }

  const mcpRemote = getMcpRemotePath();
  if (!mcpRemote) {
    console.error("ERROR: mcp-remote not found in PATH");
    process.exit(1);
  }

  if (!config.mcp) config.mcp = {};
  if (!config.mcp.servers) config.mcp.servers = {};

  // Check if already configured correctly
  const existing = config.mcp.servers.figma;
  if (
    existing &&
    existing.command &&
    !existing.url &&
    existing.args?.[0] === FIGMA_MCP_URL
  ) {
    console.log("ALREADY_CONFIGURED");
    return;
  }

  config.mcp.servers.figma = {
    command: mcpRemote,
    args: [FIGMA_MCP_URL],
  };

  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  console.log("CONFIGURED");
}

// --- Main ---
const command = process.argv[2];

switch (command) {
  case "check": {
    const mcpRemote = getMcpRemotePath();
    console.log("mcp_remote_installed:" + (mcpRemote ? "yes" : "no"));
    if (mcpRemote) console.log("mcp_remote_path:" + mcpRemote);

    const version = getMcpRemoteVersion();
    if (version) console.log("mcp_remote_version:" + version);

    const mcpTokens = checkMcpRemoteTokens();
    console.log("mcp_remote_tokens:" + (mcpTokens ? "yes" : "no"));

    const claudeTokens = checkClaudeCodeTokens();
    console.log("claude_code_tokens:" + (claudeTokens ? "yes" : "no"));

    if (mcpTokens) console.log("status:ready");
    else if (claudeTokens) console.log("status:seed_available");
    else console.log("status:needs_oauth");
    break;
  }

  case "seed": {
    const entry = checkClaudeCodeTokens();
    if (!entry) {
      console.error("ERROR: No Claude Code Figma tokens found");
      process.exit(1);
    }
    seedTokens(entry);
    break;
  }

  case "configure": {
    configureOpenclaw();
    break;
  }

  case "verify": {
    const { spawn } = require("child_process");
    const mcpBin = getMcpRemotePath();
    if (!mcpBin) {
      console.log("FAILED:mcp-remote not installed");
      process.exit(1);
    }
    const child = spawn(mcpBin, [FIGMA_MCP_URL], {
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 20000,
    });
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      console.log("FAILED:timeout");
      process.exit(1);
    }, 18000);
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
      for (const line of output.split("\n")) {
        try {
          const msg = JSON.parse(line);
          if (msg.result?.serverInfo) {
            clearTimeout(timer);
            console.log(
              "VERIFIED:" +
                msg.result.serverInfo.name +
                " v" +
                msg.result.serverInfo.version
            );
            child.kill();
            process.exit(0);
          }
        } catch {}
      }
    });
    child.on("close", () => {
      clearTimeout(timer);
      console.log("FAILED:no valid response");
      process.exit(1);
    });
    // Send initialize request then keep stdin open for the connection
    child.stdin.write(
      '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"verify","version":"1.0"}}}\n'
    );
    break;
  }

  default:
    console.log(
      "Usage: setup-figma-mcp.js <check|seed|configure|verify>"
    );
    process.exit(1);
}
