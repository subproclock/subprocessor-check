# SubprocLock — Subprocessor & DPA PR Check (+ Read-Only MCP Server)

[![Subprocessors Verified by SubprocLock](https://subproclock.com/api/badge/subproclock.svg)](https://subproclock.com/subprocessors) [![subproclock/subprocessor-check MCP server](https://glama.ai/mcp/servers/subproclock/subprocessor-check/badges/score.svg)](https://glama.ai/mcp/servers/subproclock/subprocessor-check)

Catch new SaaS, cloud, and Shadow-AI data processors (`@anthropic-ai/sdk`, `openai`, `openrouter`, `@posthog/node`, `@pinecone-database/pinecone`, `@sentry/node`, etc.) in GitHub pull requests **before** live customer data flows to an undeclared vendor — and query live subprocessor registries and 30-provider 4th-party chains over MCP.

- **3,705+ SDK & Infrastructure Signals**: Scans manifest diffs (`package.json`, `pyproject.toml`, `requirements.txt`, `go.mod`, `.env.example`, `*.tf`) and `.js/.ts/.jsx/.tsx/.py/.go` source patches (`file:line` call-site & nearby user-data token citations, ignoring comments and test files).
- **Non-Blocking Time-Lock Guards**: Generates `SUBPROC_<VENDOR>_ACTIVE_AFTER="YYYY-MM-DD"` environment guards and a **Copy Coding-Agent Fix Prompt** (Cursor / Claude Code / Antigravity) so engineers can merge today while live customer routing waits until your GDPR Art. 28(2) customer notice window (`1–365` days) matures.
- **Zero Dependencies**: Pure Node 20 ESM using native `fetch` — runs in `<1s` with zero supply-chain bloat.
- **Single Sticky Comment**: Upserts one clean PR comment (`<!-- subproclock-action-comment -->`) and writes a full Markdown report to `$GITHUB_STEP_SUMMARY`.

---

## GitHub Action Quickstart (`.github/workflows/subproclock.yml`)

Create `.github/workflows/subproclock.yml` in your repository:

```yaml
name: SubprocLock Subprocessor Gate

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: write

jobs:
  subprocessor-check:
    name: Check PR for New Data Subprocessors
    runs-on: ubuntu-latest
    steps:
      - name: Run SubprocLock PR Gate
        id: subproclock
        uses: subproclock/subprocessor-check@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          # Optional: diff against your hosted https://subproclock.com/s/<slug> registry
          registry-slug: 'acme-cloud'
          # Configurable 1–365 day customer DPA advance-notice window
          notice-days: '30'
          # Optional: quote your customer DPA clause verbatim inside PR comments
          dpa-clause-text: 'DPA §6.2: Customer shall receive thirty (30) days prior written notice before any new Subprocessor processes Customer Data.'
          # Default false (non-blocking warning + time-lock env guard); set true for hard CI gate
          fail-on-unregistered: 'false'
```

> **Prefer zero YAML?** Install the 1-click **[SubprocLock GitHub App](https://github.com/apps/subproclock)** instead to watch repositories automatically without adding workflow files.

---

## Inputs

| Input | Required | Default | Description |
| :--- | :---: | :---: | :--- |
| `github-token` | No | `${{ github.token }}` | Token with `contents: read` and `pull-requests: write` permissions. |
| `registry-slug` | No | `''` | Your hosted SubprocLock slug (`https://subproclock.com/s/<slug>`). Active and pending vendors on your registry are automatically treated as declared. |
| `notice-days` | No | `'30'` | Customer advance-notice window (`1–365` days) used to calculate `SUBPROC_<VENDOR>_ACTIVE_AFTER`. |
| `dpa-clause-text` | No | `''` | Optional verbatim DPA clause (up to 500 chars) quoted inside the PR comment. |
| `fail-on-unregistered` | No | `'false'` | Set `'true'` to exit non-zero when undeclared subprocessors are spotted. |
| `post-pr-comment` | No | `'true'` | Upsert a single sticky PR comment (`<!-- subproclock-action-comment -->`). |
| `api-url` | No | `'https://subproclock.com'` | SubprocLock API endpoint. |

---

## Outputs

| Output | Description |
| :--- | :--- |
| `detected-count` | Count of undeclared third-party subprocessors detected in the PR (`"0"`, `"1"`, etc.). |
| `vendors-json` | JSON array of detected undeclared vendors (`vendorId`, `shortName`, `legalEntity`, `category`, `envVar`, `activeAfter`, `callSites`). |
| `unlock-date` | ISO-8601 date (`YYYY-MM-DD`) when the configured notice window matures. |

---

## Zero-Auth Read-Only MCP Server (`com.subproclock/mcp`)

SubprocLock exposes 3 keyless, read-only Model Context Protocol (MCP) tools (`get_subprocessor_registry`, `get_upstream_chain`, and `check_domain_drift`) for vendor security due diligence, GDPR Art. 28(2) verification, and EU DORA Register of Information lookups. Full documentation: **[https://subproclock.com/docs/mcp](https://subproclock.com/docs/mcp)** • Security & Data Handling: **[https://subproclock.com/security](https://subproclock.com/security)**.

### Option A — Hosted Streamable HTTP (No Install)

```json
{
  "mcpServers": {
    "subproclock": {
      "type": "http",
      "url": "https://subproclock.com/mcp"
    }
  }
}
```

### Option B — Local Stdio Bridge (`npx`)

```json
{
  "mcpServers": {
    "subproclock": {
      "command": "npx",
      "args": ["-y", "github:subproclock/subprocessor-check"]
    }
  }
}
```

### Glama MCP Directory & Online Inspector

Browse SubprocLock's MCP server listing on **[Glama (`subproclock/subprocessor-check`)](https://glama.ai/mcp/servers/subproclock/subprocessor-check)** to:
- Browse the server's read-only tool schemas (`get_subprocessor_registry`, `get_upstream_chain`, `check_domain_drift`) and check its quality score.
- Test the server online before installing using the **[Glama MCP Inspector](https://glama.ai/mcp/inspector)**.

---

## Add a Live Verified Badge to Your `README.md`

Once your registry is published at `https://subproclock.com/s/<your-slug>`, embed a live auto-updating SVG shield in your repository `README.md`:

```markdown
[![Subprocessors Verified by SubprocLock](https://subproclock.com/api/badge/<your-slug>.svg)](https://subproclock.com/s/<your-slug>)
```

---

## License

[MIT](./LICENSE)
