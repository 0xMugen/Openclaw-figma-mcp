---
name: figma_mcp
description: "Set up Figma MCP server with OAuth for OpenClaw. Use when: (1) user wants to connect Figma, (2) user mentions Figma MCP setup, (3) user pastes this skill's repo URL, (4) user wants to use Figma design tools from OpenClaw. Handles mcp-remote installation, OAuth authentication, openclaw.json configuration, and gateway restart."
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

Connect Figma's MCP server to OpenClaw so the agent can read designs, generate code, and create diagrams.

Figma's MCP is a remote HTTP server. OpenClaw only supports stdio MCP servers. `mcp-remote` bridges the gap as a stdio-to-HTTP proxy with built-in OAuth.

## Setup

All setup logic is in `scripts/setup-figma-mcp.js`. Run steps in order.

### 1. Install mcp-remote

```bash
command -v mcp-remote || npm install -g mcp-remote
```

### 2. Check current state

```bash
node <skill_dir>/scripts/setup-figma-mcp.js check
```

Output tells you what to do next:

| `status` value    | Action                |
| ----------------- | --------------------- |
| `ready`           | Skip to step 4        |
| `seed_available`  | Run step 3a           |
| `needs_oauth`     | Run step 3b           |

### 3a. Seed from Claude Code (if `seed_available`)

Copies existing OAuth tokens from Claude Code's credential store into mcp-remote's cache:

```bash
node <skill_dir>/scripts/setup-figma-mcp.js seed
```

Skip to step 4.

### 3b. OAuth flow (if `needs_oauth`)

Start mcp-remote to trigger the browser-based OAuth flow:

```bash
mcp-remote https://mcp.figma.com/mcp 2>&1 &
MCP_PID=$!
sleep 5
```

It prints an authorization URL. **Tell the user:**

> Open the authorization URL above in your browser and approve access.
>
> **On a remote/headless server:** after approving, your browser redirects to `http://127.0.0.1:<port>/oauth/callback?code=...` which will fail. Copy that full URL from the browser address bar and paste it here.

If the user pastes a callback URL, forward it to the local callback server:

```bash
curl -s "<pasted_callback_url>"
```

Once mcp-remote confirms auth:

```bash
kill $MCP_PID 2>/dev/null
```

### 4. Configure openclaw.json

```bash
node <skill_dir>/scripts/setup-figma-mcp.js configure
```

### 5. Clean up conflicts

Remove any local-scoped `figma` MCP in Claude Code that would shadow the plugin:

```bash
claude mcp remove figma -s local 2>/dev/null || true
```

### 6. Verify

```bash
node <skill_dir>/scripts/setup-figma-mcp.js verify
```

Expected output: `VERIFIED:Figma MCP Server v1.0.0`. If it fails, re-run step 3b.

### 7. Restart gateway

```bash
openclaw gateway restart
```

Tell the user Figma MCP is connected and they can send a Figma URL to start.
