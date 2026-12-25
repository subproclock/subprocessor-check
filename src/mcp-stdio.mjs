#!/usr/bin/env node
/**
 * SubprocLock Zero-Dependency MCP Stdio Bridge (`subproclock-mcp`)
 *
 * Allows stdio-only MCP clients (`npx -y github:<owner>/subprocessor-check`) to invoke
 * SubprocLock's read-only GDPR Art. 28(2) / EU DORA subprocessor registry, 30-provider
 * 4th-party upstream chain, and domain drift tools (`POST https://subproclock.com/mcp`).
 */

import readline from 'node:readline';

const MCP_ENDPOINT = String(process.env.SUBPROCLOCK_MCP_URL || 'https://subproclock.com/mcp').trim();

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
  terminal: false
});

let chain = Promise.resolve();

async function forwardJsonRpcLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return;

  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON on stdin.' }
      }) + '\n'
    );
    return;
  }

  try {
    const resp = await fetch(MCP_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'SubprocLock-MCP-Stdio/1.0.0'
      },
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(20000)
    });

    if (resp.status === 202 || msg.id === undefined) {
      return;
    }

    const text = await resp.text();
    if (!text.trim()) return;

    const parsed = JSON.parse(text);
    process.stdout.write(JSON.stringify(parsed) + '\n');
  } catch (err) {
    if (msg && msg.id !== undefined) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: msg.id,
          error: {
            code: -32603,
            message: `SubprocLock MCP upstream request failed: ${err.message}`
          }
        }) + '\n'
      );
    }
  }
}

rl.on('line', (line) => {
  chain = chain.then(() => forwardJsonRpcLine(line));
});
