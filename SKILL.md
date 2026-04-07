---
name: figma_mcp
description: "Set up Figma MCP server with OAuth for OpenClaw. Use when: (1) user wants to connect Figma, (2) user mentions Figma MCP setup, (3) user pastes this skill repo URL, (4) user wants to use Figma design tools. Handles full OAuth flow, mcp-remote installation, openclaw.json configuration, and gateway restart."
metadata:
  {
    "openclaw":
      {
        "emoji": "🎨",
        "install":
          [
            {
              "id": "node",
              "kind": "node",
              "package": "mcp-remote",
              "bins": ["mcp-remote"],
              "label": "Install mcp-remote (node)",
            },
          ],
      },
  }
---

# Figma MCP Setup

Connect Figma's MCP server to OpenClaw via OAuth so the agent can read designs, generate code from Figma files, and create diagrams.

## How it works

Figma's MCP is a remote HTTP server at `https://mcp.figma.com/mcp`. OpenClaw only supports stdio MCP servers. `mcp-remote` bridges the gap: it runs as a stdio process that proxies requests to the remote server, handling OAuth transparently.

## Setup procedure

Run these steps in order. Stop and ask the user when indicated.

### 1. Verify mcp-remote is installed

```bash
command -v mcp-remote || npm install -g mcp-remote
```

Resolve the absolute path:

```bash
MCP_REMOTE_PATH="$(command -v mcp-remote)"
echo "$MCP_REMOTE_PATH"
```

### 2. Check for existing tokens

Check if OAuth tokens already exist from a prior session (Claude Code plugin or previous setup):

```bash
# Check Claude Code plugin credentials
node -e "
const fs = require('fs');
const path = require('path');
const credsPath = path.join(process.env.HOME, '.claude', '.credentials.json');
try {
  const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
  const entries = Object.entries(creds.mcpOAuth || {});
  const authed = entries.find(([k, v]) => v.serverUrl === 'https://mcp.figma.com/mcp' && v.accessToken && v.accessToken.length > 0);
  if (authed) {
    console.log('FOUND_TOKENS');
    console.log(JSON.stringify(authed[1]));
  } else {
    console.log('NO_TOKENS');
  }
} catch { console.log('NO_TOKENS'); }
"
```

```bash
# Check mcp-remote token cache
HASH=$(node -e "console.log(require('crypto').createHash('md5').update('https://mcp.figma.com/mcp').digest('hex'))")
MCP_REMOTE_VERSION=$(node -e "try{const p=require(require('path').join(require('path').dirname(require('which').sync('mcp-remote')),'..','lib','node_modules','mcp-remote','package.json'));console.log(p.version)}catch{console.log('unknown')}")
TOKEN_FILE="$HOME/.mcp-auth/mcp-remote-${MCP_REMOTE_VERSION}/${HASH}_tokens.json"
if [ -f "$TOKEN_FILE" ]; then
  echo "MCP_REMOTE_TOKENS_EXIST"
  cat "$TOKEN_FILE"
else
  echo "NO_MCP_REMOTE_TOKENS"
fi
```

**If Claude Code tokens found**: seed mcp-remote's cache (see step 3a).
**If mcp-remote tokens exist**: skip to step 4.
**If no tokens at all**: run OAuth flow (see step 3b).

### 3a. Seed mcp-remote from Claude Code credentials

Extract the tokens and client info from Claude Code's credential store and write them into mcp-remote's cache so it can use and refresh them:

```bash
node -e "
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const credsPath = path.join(process.env.HOME, '.claude', '.credentials.json');
const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));

// Find the authenticated figma entry
const entry = Object.values(creds.mcpOAuth || {}).find(
  v => v.serverUrl === 'https://mcp.figma.com/mcp' && v.accessToken && v.accessToken.length > 0
);
if (!entry) { console.error('No authenticated Figma entry found'); process.exit(1); }

// Compute mcp-remote's hash and version
const hash = crypto.createHash('md5').update('https://mcp.figma.com/mcp').digest('hex');
let version;
try {
  const pkgPath = path.join(path.dirname(require('child_process').execSync('which mcp-remote', {encoding:'utf8'}).trim()), '..', 'lib', 'node_modules', 'mcp-remote', 'package.json');
  version = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
} catch {
  // Fallback: scan .mcp-auth for existing version dir
  const dirs = fs.readdirSync(path.join(process.env.HOME, '.mcp-auth')).filter(d => d.startsWith('mcp-remote-'));
  version = dirs.length > 0 ? dirs[0].replace('mcp-remote-', '') : '0.1.37';
}

const configDir = path.join(process.env.HOME, '.mcp-auth', 'mcp-remote-' + version);
fs.mkdirSync(configDir, { recursive: true });

// Write tokens
const tokens = {
  access_token: entry.accessToken,
  token_type: 'bearer',
  expires_in: Math.floor((entry.expiresAt - Date.now()) / 1000),
  refresh_token: entry.refreshToken
};
fs.writeFileSync(path.join(configDir, hash + '_tokens.json'), JSON.stringify(tokens, null, 2), { mode: 0o600 });

// Write client info
const clientInfo = {
  client_id: entry.clientId,
  client_secret: entry.clientSecret,
  redirect_uris: ['http://127.0.0.1/callback']
};
fs.writeFileSync(path.join(configDir, hash + '_client_info.json'), JSON.stringify(clientInfo, null, 2), { mode: 0o600 });

console.log('Tokens seeded to ' + configDir);
"
```

Skip to step 4.

### 3b. OAuth flow (no existing tokens)

Start mcp-remote in a background process to trigger the OAuth flow. It will print an authorization URL.

```bash
# Start mcp-remote with a fixed callback port
timeout 120 mcp-remote https://mcp.figma.com/mcp --callback-port 19283 2>&1 &
MCP_PID=$!
sleep 5
# mcp-remote prints the auth URL to stderr
```

**Tell the user:**

> Visit the authorization URL printed above in your browser to authorize Figma access.
>
> After authorizing, your browser will redirect to `http://127.0.0.1:19283/oauth/callback?code=...`
>
> **If you're on a remote server**, the redirect won't reach the server. In that case:
> 1. Copy the full URL from your browser's address bar after the redirect
> 2. Paste it here

If the user is on a remote server and pastes the callback URL, extract the code and make the callback request manually:

```bash
# If user pastes a URL like http://127.0.0.1:19283/oauth/callback?code=XXX&state=YYY
# Just curl it against the local callback server
curl -s "<pasted-url>"
```

Wait for mcp-remote to confirm authentication, then kill it:

```bash
kill $MCP_PID 2>/dev/null
```

### 4. Configure openclaw.json

Add the figma MCP server to openclaw.json as a stdio server using mcp-remote:

```bash
node -e "
const fs = require('fs');
const path = require('path');

const configPath = path.join(process.env.HOME, '.openclaw', 'openclaw.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const mcpRemotePath = require('child_process').execSync('which mcp-remote', {encoding:'utf8'}).trim();

if (!config.mcp) config.mcp = {};
if (!config.mcp.servers) config.mcp.servers = {};

config.mcp.servers.figma = {
  command: mcpRemotePath,
  args: ['https://mcp.figma.com/mcp']
};

fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
console.log('openclaw.json updated with figma MCP server');
"
```

### 5. Remove conflicting Claude Code local MCP server

If Claude Code has a local-scoped `figma` MCP server (separate from the plugin), it shadows the authenticated plugin and only shows `authenticate`. Remove it:

```bash
claude mcp remove figma -s local 2>/dev/null && echo "Removed conflicting local figma MCP" || echo "No conflicting local MCP (ok)"
```

### 6. Verify the connection

Test that mcp-remote can connect to Figma with the stored tokens:

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}' | timeout 10 mcp-remote https://mcp.figma.com/mcp 2>/dev/null | head -1 | node -e "
const data = require('fs').readFileSync('/dev/stdin','utf8');
try {
  const msg = JSON.parse(data);
  if (msg.result?.serverInfo) console.log('Connected: ' + msg.result.serverInfo.name + ' v' + msg.result.serverInfo.version);
  else console.log('ERROR: unexpected response');
} catch { console.log('ERROR: no valid response'); }
"
```

If verification fails, re-run step 3b to redo OAuth.

### 7. Restart the gateway

```bash
openclaw gateway restart
```

### 8. Confirm to user

Tell the user:

> Figma MCP is now connected. You have access to these tools:
> - **get_design_context** — read designs from Figma
> - **get_screenshot** — capture Figma frames
> - **use_figma** — write designs into Figma
> - **generate_diagram** — create FigJam diagrams
> - **get_metadata** — inspect file structure
> - And 12 more Figma tools
>
> Send a Figma URL to start working with your designs.
