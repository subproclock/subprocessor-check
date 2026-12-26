#!/usr/bin/env node
/**
 * SubprocLock Zero-Dependency MCP Stdio Server (`subproclock-mcp` v1.0.1)
 *
 * Handles MCP lifecycle and discovery methods (`initialize`, `notifications/initialized`,
 * `ping`, `tools/list`, `resources/list`, `resources/templates/list`, `prompts/list`)
 * 100% locally in-process with zero network calls for instant, deterministic offline
 * introspection (including air-gapped Docker / Firecracker sandboxes).
 *
 * Forwards live `tools/call` invocations over HTTPS to `POST https://subproclock.com/mcp`.
 */

import fs from 'node:fs';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const MCP_ENDPOINT = String(process.env.SUBPROCLOCK_MCP_URL || 'https://subproclock.com/mcp').trim();
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';
const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);

export const MCP_SERVER_INFO = {
  name: 'subproclock-mcp',
  title: 'SubprocLock Subprocessor & 4th-Party Supply-Chain Monitor',
  version: '1.0.1'
};

export const MCP_INSTRUCTIONS =
  'Keyless, read-only SubprocLock MCP server for B2B SaaS vendor security review, GDPR Art. 28(2) subprocessor verification, and EU DORA Register of Information due diligence. Use get_subprocessor_registry to fetch a company\'s hosted SubprocLock registry by slug, get_upstream_chain to inspect 4th-party downstream schedules across 30 cloud/AI providers, and check_domain_drift to audit a public SaaS website domain against its /subprocessors disclosure.';

export const MCP_TOOLS = [
  {
    name: 'get_subprocessor_registry',
    title: 'Fetch Published Company Subprocessor Registry',
    description:
      'Retrieve a published B2B SaaS company\'s code-verified first-party subprocessor registry hosted on SubprocLock (https://subproclock.com/s/<slug>), returning active third-party data processors, time-locked pending vendors inside their GDPR Art. 28(2) customer objection window, contractual notice-window days, DPA privacy contact, and recent SHA-256 audit events. Use this tool when reviewing a vendor\'s declared third-party subprocessors, EU DORA ICT service providers, or upcoming time-locked processor additions by SubprocLock slug. Do not use this tool to inspect 4th-party downstream schedules of infrastructure providers like Stripe or OpenAI (call get_upstream_chain instead), or to audit undeclared client-side scripts on an external website domain (call check_domain_drift instead). Requires zero authentication (keyless public read), enforces a 60 requests/minute IP rate limit over a 5-minute server cache, and returns a structured non-mutating error message if the slug is unpublished or unknown.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: {
          type: 'string',
          description:
            'Lowercase URL slug of the published SubprocLock registry (3–64 lowercase letters, digits, and hyphens matching https://subproclock.com/s/<slug>; use "subproclock" for SubprocLock\'s own first-party registry or "acme-cloud" for the reference sample).',
          pattern: '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$',
          minLength: 3,
          maxLength: 64,
          examples: ['subproclock', 'acme-cloud']
        }
      },
      required: ['slug'],
      additionalProperties: false
    },
    outputSchema: {
      type: 'object',
      description: 'Published SubprocLock company subprocessor registry snapshot and recent verification audit trail.',
      properties: {
        registry: {
          type: 'object',
          description: 'Company metadata including slug, companyName, dpaContactEmail, noticeWindowDays (1–365), activeVendorCount, and updatedAt.'
        },
        publicUrl: {
          type: 'string',
          description: 'Canonical human-readable web URL of the hosted subprocessor registry.'
        },
        jsonFeedUrl: {
          type: 'string',
          description: 'Machine-readable public JSON feed URL for automated GRC polling.'
        },
        activeSubprocessors: {
          type: 'array',
          description: 'Currently active third-party data processors with legal entity, purpose/category, hosting jurisdiction, DPA link, and attached 4th-party chain metadata.'
        },
        pendingSubprocessors: {
          type: 'array',
          description: 'Time-locked upcoming subprocessors currently inside their contractual customer advance-notice window (including activeAfter ISO date and envGuardVar).'
        },
        upstreamChainMonitoredCount: {
          type: 'integer',
          description: 'Count of active vendors in this registry whose 4th-party downstream schedules are tracked daily.'
        },
        recentAuditEvents: {
          type: 'array',
          description: 'Up to 10 most recent immutable SHA-256 verification and notice broadcast events.'
        }
      }
    },
    annotations: {
      title: 'Fetch Published Company Subprocessor Registry',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  },
  {
    name: 'get_upstream_chain',
    title: 'Inspect 4th-Party Upstream Subprocessor Supply Chain',
    description:
      'Inspect daily SHA-256 monitored 4th-party downstream subprocessor schedules across 30 major cloud, AI, billing, and observability providers (including AWS, Google Cloud, Stripe, OpenAI, Anthropic, Vercel, Cloudflare, Supabase, Sentry, PostHog, and Resend). Use this tool for GDPR Art. 28(2) or EU DORA supply-chain due diligence to verify which downstream infrastructure entities an upstream vendor relies on. Do not use this tool to retrieve a company\'s full 3rd-party DPA registry and pending time-lock notices (call get_subprocessor_registry instead), or to check a public website domain for undeclared browser SDKs (call check_domain_drift instead). Operates in three read-only modes: pass vendorId alone to fetch one upstream provider\'s full downstream entity list, official schedule URL, and SHA-256 snapshot hash; pass slug alone to aggregate 4th-party chains for every active vendor in that published SubprocLock registry (vendorId takes precedence if both are supplied); or omit both parameters to list all 30 monitored upstream providers with downstream counts. Keyless public read (60 requests/minute IP limit, 5-minute server cache).',
    inputSchema: {
      type: 'object',
      properties: {
        vendorId: {
          type: 'string',
          description:
            'Identifier of one of the 30 daily-monitored upstream SaaS, cloud, or AI providers (for example "stripe", "openai", "anthropic", "aws", "gcp", "vercel", "cloudflare", "supabase", "sentry", "posthog", or "resend"). Takes precedence over slug when provided.',
          pattern: '^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$',
          minLength: 2,
          maxLength: 64,
          examples: ['stripe', 'openai', 'anthropic', 'gcp', 'aws', 'resend']
        },
        slug: {
          type: 'string',
          description:
            'Optional published SubprocLock registry slug (3–64 lowercase alphanumeric/hyphen characters) used when vendorId is omitted to resolve 4th-party downstream chains across all active vendors in that company registry.',
          pattern: '^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$',
          minLength: 3,
          maxLength: 64,
          examples: ['subproclock', 'acme-cloud']
        }
      },
      required: [],
      additionalProperties: false
    },
    outputSchema: {
      type: 'object',
      description: 'Downstream 4th-party subprocessor schedule for a single provider, an entire company registry, or the 30-provider catalog summary.',
      properties: {
        vendorId: {
          type: 'string',
          description: 'Monitored upstream provider identifier (present in single-provider mode).'
        },
        providerName: {
          type: 'string',
          description: 'Human-readable upstream product/brand name (present in single-provider mode).'
        },
        legalEntity: {
          type: 'string',
          description: 'Corporate legal entity name of the upstream provider (present in single-provider mode).'
        },
        subprocessorsUrl: {
          type: 'string',
          description: 'Official public subprocessor schedule URL monitored daily by SubprocLock.'
        },
        downstreamEntities: {
          type: 'array',
          description: 'List of 4th-party downstream corporate entities disclosed on the upstream provider\'s schedule.'
        },
        downstreamCount: {
          type: 'integer',
          description: 'Total count of disclosed 4th-party downstream entities.'
        },
        contentHash: {
          type: 'string',
          description: 'SHA-256 content digest of the normalized upstream subprocessor schedule snapshot.'
        },
        lastCheckedAt: {
          type: ['string', 'null'],
          description: 'ISO-8601 UTC timestamp of the most recent automated daily schedule verification.'
        },
        monitoredUpstreamProviders: {
          type: 'array',
          description: 'Resolved 4th-party chains for active vendors in a company registry (present in registry slug mode).'
        },
        providers: {
          type: 'array',
          description: 'Summary directory of all 30 monitored upstream providers (present when both vendorId and slug are omitted).'
        }
      }
    },
    annotations: {
      title: 'Inspect 4th-Party Upstream Subprocessor Supply Chain',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  },
  {
    name: 'check_domain_drift',
    title: 'Audit Public Domain Client-Side Subprocessor Drift',
    description:
      'Look up SubprocLock\'s cached public subprocessor drift audit for an external B2B SaaS website domain, comparing observed client-side product and infrastructure SDKs (script hosts and CSP headers) against the company\'s detected public /subprocessors disclosure and customer advance-notice subscribe mechanism. Use this tool during buyer vendor security triage to verify whether a SaaS web app loads third-party analytics, session-replay, authentication, support, or AI scripts absent from its public subprocessor list (automatically separating DPA-relevant product tools from cookie-policy marketing tags). Do not use this tool to retrieve a SubprocLock-hosted code-verified registry by slug (call get_subprocessor_registry instead), or to query 4th-party downstream schedules of cloud and AI providers (call get_upstream_chain instead). Accepts a bare hostname ("glean.com") or full URL (protocol and path are stripped automatically) and reads strictly from SubprocLock\'s cached 330+ B2B SaaS directory without triggering live browser crawls. Keyless public read (60 requests/minute IP limit, 5-minute cache TTL); returns a non-mutating lookup notice with an on-demand report URL if the domain is not yet cached.',
    inputSchema: {
      type: 'object',
      properties: {
        domain: {
          type: 'string',
          description:
            'Public B2B SaaS root domain or URL to inspect in SubprocLock\'s cached drift audit directory (for example "subproclock.com", "glean.com", "linear.app", or "replit.com"; leading https:// and trailing paths are normalized automatically).',
          pattern: '^(?:https?://)?[a-zA-Z0-9][a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}(?:/.*)?$',
          minLength: 4,
          maxLength: 253,
          examples: ['subproclock.com', 'glean.com', 'linear.app', 'replit.com']
        }
      },
      required: ['domain'],
      additionalProperties: false
    },
    outputSchema: {
      type: 'object',
      description: 'Cached client-side network signal vs. public subprocessor disclosure comparison for a B2B SaaS domain.',
      properties: {
        domain: {
          type: 'string',
          description: 'Normalized lowercase root domain audited.'
        },
        companyName: {
          type: 'string',
          description: 'Detected company or product name for the audited domain.'
        },
        auditedAt: {
          type: 'string',
          description: 'ISO-8601 UTC timestamp when the domain snapshot was captured.'
        },
        verdict: {
          type: 'string',
          description: 'Two-state factual verdict badge summarizing listed vs. spotted DPA-relevant tools or public page availability.'
        },
        summary: {
          type: 'string',
          description: 'Plain-English summary comparing observed client-side product signals against the detected public registry snapshot.'
        },
        hasPublicSubprocessorPage: {
          type: 'boolean',
          description: 'Whether a public /subprocessors or legal vendor schedule URL was detected at standard paths or footer links.'
        },
        subprocessorPageUrl: {
          type: ['string', 'null'],
          description: 'Detected public subprocessor schedule URL, or null when not found at standard URLs.'
        },
        hasSubscribeMechanism: {
          type: 'boolean',
          description: 'Whether an email, RSS, or webhook customer advance-notice subscription mechanism was detected on the public page.'
        },
        dpaRelevantToolsSpotted: {
          type: 'array',
          description: 'Observed DPA-relevant product/infrastructure tools with vendorId, productName, legalEntity, category, observedHost, and declaredOnPublicPage match status.'
        },
        marketingTagsCount: {
          type: 'integer',
          description: 'Count of ad/attribution pixels excluded from DPA subprocessor counts (typically governed by cookie notices).'
        },
        reportUrl: {
          type: 'string',
          description: 'Canonical SubprocLock web report URL for full signal evidence.'
        }
      }
    },
    annotations: {
      title: 'Audit Public Domain Client-Side Subprocessor Drift',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    }
  }
];

const KNOWN_TOOL_NAMES = new Set(MCP_TOOLS.map((t) => t.name));

function writeJsonRpc(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

/**
 * Handle a single JSON-RPC 2.0 message. Discovery and lifecycle methods execute
 * 100% locally in-process with zero network I/O; only `tools/call` invokes HTTPS.
 */
export async function handleStdioJsonRpcMessage(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return jsonRpcError(null, -32600, 'Invalid JSON-RPC 2.0 request object.');
  }
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return jsonRpcError(msg.id ?? null, -32600, 'Request must specify jsonrpc "2.0" and string method.');
  }

  const isNotification = msg.id === undefined;
  const { method, params = {} } = msg;

  // 1. Notifications (e.g. notifications/initialized, notifications/cancelled) — local no-op, zero stdout
  if (method === 'notifications/initialized' || method.startsWith('notifications/') || isNotification) {
    return null;
  }

  // 2. Local offline lifecycle & capability handshake
  if (method === 'initialize') {
    const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : DEFAULT_PROTOCOL_VERSION;
    const negotiated = SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : DEFAULT_PROTOCOL_VERSION;
    return jsonRpcResult(msg.id, {
      protocolVersion: negotiated,
      capabilities: {
        tools: { listChanged: false },
        resources: { subscribe: false, listChanged: false },
        prompts: { listChanged: false }
      },
      serverInfo: MCP_SERVER_INFO,
      instructions: MCP_INSTRUCTIONS
    });
  }

  if (method === 'ping') {
    return jsonRpcResult(msg.id, {});
  }

  // 3. Local offline introspection endpoints (zero network calls in isolated sandboxes)
  if (method === 'tools/list') {
    return jsonRpcResult(msg.id, { tools: MCP_TOOLS });
  }

  if (method === 'resources/list') {
    return jsonRpcResult(msg.id, { resources: [] });
  }

  if (method === 'resources/templates/list') {
    return jsonRpcResult(msg.id, { resourceTemplates: [] });
  }

  if (method === 'prompts/list') {
    return jsonRpcResult(msg.id, { prompts: [] });
  }

  // 4. Live tool execution (`tools/call` only) -> stateless Streamable HTTP endpoint
  if (method === 'tools/call') {
    const toolName = String(params?.name || '').trim();
    if (!KNOWN_TOOL_NAMES.has(toolName)) {
      return jsonRpcError(
        msg.id,
        -32602,
        `Unknown SubprocLock MCP tool "${toolName}". Available tools: ${Array.from(KNOWN_TOOL_NAMES).join(', ')}.`
      );
    }

    try {
      const resp = await fetch(MCP_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'SubprocLock-MCP-Stdio/1.0.1'
        },
        body: JSON.stringify(msg),
        signal: AbortSignal.timeout(20000)
      });

      const text = await resp.text();
      if (!text.trim()) {
        return jsonRpcError(msg.id, -32603, `Empty response from SubprocLock MCP endpoint (HTTP ${resp.status}).`);
      }
      return JSON.parse(text);
    } catch (err) {
      return jsonRpcError(
        msg.id,
        -32603,
        `SubprocLock remote MCP call failed (${MCP_ENDPOINT}): ${err.message}`
      );
    }
  }

  return jsonRpcError(msg.id, -32601, `Unsupported MCP method: "${method}".`);
}

async function processRawLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return;

  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    writeJsonRpc(jsonRpcError(null, -32700, 'Parse error: invalid JSON on stdin.'));
    return;
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      writeJsonRpc(jsonRpcError(null, -32600, 'Invalid empty JSON-RPC batch.'));
      return;
    }
    const replies = [];
    for (const item of parsed) {
      const reply = await handleStdioJsonRpcMessage(item);
      if (reply !== null) replies.push(reply);
    }
    if (replies.length > 0) writeJsonRpc(replies);
    return;
  }

  const reply = await handleStdioJsonRpcMessage(parsed);
  if (reply !== null) {
    writeJsonRpc(reply);
  }
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return true;
  }
}

if (isExecutedDirectly()) {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
    terminal: false
  });

  let queue = Promise.resolve();
  rl.on('line', (line) => {
    queue = queue.then(() => processRawLine(line)).catch((err) => {
      process.stderr.write(`subproclock-mcp internal error: ${err.message}\n`);
    });
  });
}
