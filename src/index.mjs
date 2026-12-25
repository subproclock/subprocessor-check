#!/usr/bin/env node
/**
 * SubprocLock GitHub Action — Zero-dependency Node 20+ PR Subprocessor & Shadow-AI Gate
 *
 * Inspects pull request manifest diffs and source code patches (.js/.ts/.jsx/.tsx/.py/.go),
 * queries SubprocLock's manifest & call-site scanner (`POST /api/scan/manifest`), writes
 * `$GITHUB_STEP_SUMMARY`, exports `detected-count` and `vendors-json` outputs, and upserts
 * a single sticky pull request comment (`<!-- subproclock-action-comment -->`).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const STICKY_COMMENT_MARKER = '<!-- subproclock-action-comment -->';

function getInput(name, fallback = '') {
  const upper = name.toUpperCase();
  const underscored = upper.replace(/-/g, '_');
  const val = process.env[`INPUT_${underscored}`] ?? process.env[`INPUT_${upper}`] ?? '';
  const trimmed = String(val).trim();
  return trimmed !== '' ? trimmed : fallback;
}

function parseBool(value, defaultValue = false) {
  const norm = String(value ?? '').trim().toLowerCase();
  if (!norm) return defaultValue;
  return norm === 'true' || norm === '1' || norm === 'yes';
}

function setOutput(name, value) {
  const outputPath = process.env.GITHUB_OUTPUT;
  const strVal = String(value ?? '');
  if (!outputPath) return;
  const delimiter = `ghadelim_${crypto.randomBytes(8).toString('hex')}`;
  fs.appendFileSync(outputPath, `${name}<<${delimiter}\n${strVal}\n${delimiter}\n`, 'utf8');
}

function writeStepSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  fs.appendFileSync(summaryPath, `${markdown}\n`, 'utf8');
}

export function isWatchedManifestFile(filename) {
  const normalized = String(filename || '').replace(/\\/g, '/');
  const base = path.posix.basename(normalized).toLowerCase();
  const lower = normalized.toLowerCase();
  return (
    base === 'package.json' ||
    base === 'pyproject.toml' ||
    base === 'requirements.txt' ||
    /^requirements[-_a-z0-9]*\.txt$/.test(base) ||
    base === 'pipfile' ||
    base === 'go.mod' ||
    base === 'cargo.toml' ||
    base === 'gemfile' ||
    base === 'composer.json' ||
    base === '.env.example' ||
    base === '.env.sample' ||
    base === '.env.template' ||
    lower.endsWith('.tf') ||
    base === 'next.config.js' ||
    base === 'next.config.mjs' ||
    base === 'next.config.ts' ||
    base === 'vercel.json' ||
    base === 'netlify.toml' ||
    base === 'index.html' ||
    lower.includes('csp')
  );
}

export function isTestOrFixturePath(filename) {
  const normalized = String(filename || '')
    .replace(/\\/g, '/')
    .toLowerCase();
  if (!normalized) return false;
  if (
    /(?:^|\/)(?:__tests__|__mocks__|__fixtures__|fixtures|mocks|test|tests|spec|specs|e2e)\//.test(normalized)
  ) {
    return true;
  }
  const base = path.posix.basename(normalized);
  return (
    /\.(?:test|spec)\.[a-z0-9]+$/.test(base) ||
    /_test\.(?:go|py)$/.test(base) ||
    /^test_[^/]+\.py$/.test(base)
  );
}

export function isWatchedCodePatchFile(filename) {
  const lower = String(filename || '')
    .replace(/\\/g, '/')
    .toLowerCase();
  if (!lower || isTestOrFixturePath(lower)) return false;
  if (
    lower.includes('node_modules/') ||
    lower.includes('/dist/') ||
    lower.startsWith('dist/') ||
    lower.includes('/build/') ||
    lower.startsWith('build/') ||
    lower.includes('/vendor/') ||
    lower.endsWith('.min.js') ||
    lower.endsWith('.bundle.js') ||
    lower.endsWith('.d.ts')
  ) {
    return false;
  }
  return /\.(?:js|ts|jsx|tsx|mjs|cjs|py|go)$/.test(lower);
}

function loadPullRequestContext() {
  const repo = String(process.env.GITHUB_REPOSITORY || '').trim();
  const eventPath = process.env.GITHUB_EVENT_PATH;
  let prNumber = null;
  let headSha = String(process.env.GITHUB_SHA || '').trim();

  if (eventPath && fs.existsSync(eventPath)) {
    try {
      const payload = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
      if (payload?.pull_request?.number) {
        prNumber = Number(payload.pull_request.number);
        headSha = String(payload.pull_request?.head?.sha || headSha);
      } else if (payload?.issue?.pull_request && payload?.issue?.number) {
        prNumber = Number(payload.issue.number);
      } else if (payload?.number) {
        prNumber = Number(payload.number);
      }
    } catch (err) {
      console.warn(`::warning::Could not parse GITHUB_EVENT_PATH JSON: ${err.message}`);
    }
  }

  if (!prNumber && process.env.INPUT_PR_NUMBER) {
    prNumber = Number(process.env.INPUT_PR_NUMBER) || null;
  }

  return { repo, prNumber, headSha };
}

async function githubApiFetch(url, token, options = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'SubprocLock-GitHub-Action/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(options.headers || {})
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return fetch(url, {
    ...options,
    headers,
    signal: options.signal || AbortSignal.timeout(15000)
  });
}

async function fetchPullRequestChangedFiles({ githubApiBase, repo, prNumber, headSha, token }) {
  const allFiles = [];
  for (let page = 1; page <= 3; page += 1) {
    const url = `${githubApiBase}/repos/${repo}/pulls/${encodeURIComponent(prNumber)}/files?per_page=100&page=${page}`;
    const resp = await githubApiFetch(url, token);
    if (!resp.ok) {
      const bodyText = await resp.text().catch(() => '');
      throw new Error(`GitHub PR files API returned HTTP ${resp.status}: ${bodyText.slice(0, 240)}`);
    }
    const items = await resp.json();
    if (!Array.isArray(items) || items.length === 0) break;
    allFiles.push(...items);
    if (items.length < 100) break;
  }

  const manifestBatch = [];
  const codePatchBatch = [];

  for (const file of allFiles) {
    if (!file || !file.filename || file.status === 'removed') continue;
    const filename = String(file.filename);
    const isManifest = isWatchedManifestFile(filename);
    const isCode = !isManifest && isWatchedCodePatchFile(filename);
    if (!isManifest && !isCode) continue;

    if (typeof file.patch === 'string' && file.patch.trim().length > 0) {
      const entry = {
        filename,
        content: file.patch.slice(0, 120000),
        isDiff: true
      };
      if (isManifest) manifestBatch.push(entry);
      else codePatchBatch.push(entry);
    } else if (isManifest && headSha) {
      // Fallback for large manifest diffs omitted by GitHub's patch payload
      const encodedPath = filename.split('/').map(encodeURIComponent).join('/');
      const rawUrl = `${githubApiBase}/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(headSha)}`;
      try {
        const contentResp = await githubApiFetch(rawUrl, token);
        if (contentResp.ok) {
          const meta = await contentResp.json();
          if (meta?.content && meta.encoding === 'base64') {
            const decoded = Buffer.from(meta.content, 'base64').toString('utf8');
            if (decoded.trim()) {
              manifestBatch.push({
                filename,
                content: decoded.slice(0, 120000),
                isDiff: false
              });
            }
          }
        }
      } catch {
        // Non-fatal fallback
      }
    }
  }

  // Prioritize manifest diffs before code call-site patches within the 25-file API batch cap
  return [...manifestBatch, ...codePatchBatch].slice(0, 25);
}

async function findExistingStickyComment({ githubApiBase, repo, prNumber, token }) {
  const url = `${githubApiBase}/repos/${repo}/issues/${encodeURIComponent(prNumber)}/comments?per_page=100`;
  const resp = await githubApiFetch(url, token);
  if (!resp.ok) return null;
  const comments = await resp.json();
  if (!Array.isArray(comments)) return null;
  return comments.find((c) => typeof c?.body === 'string' && c.body.includes(STICKY_COMMENT_MARKER)) || null;
}

async function upsertStickyPrComment({ githubApiBase, repo, prNumber, token, bodyMarkdown, onlyUpdateExisting = false }) {
  if (!token) {
    console.warn('::warning::Skipping PR comment upsert because github-token was not provided.');
    return { action: 'skipped_no_token' };
  }

  const markedBody = bodyMarkdown.includes(STICKY_COMMENT_MARKER)
    ? bodyMarkdown
    : `${STICKY_COMMENT_MARKER}\n${bodyMarkdown}`;

  const existing = await findExistingStickyComment({ githubApiBase, repo, prNumber, token });

  if (existing?.id) {
    const patchUrl = `${githubApiBase}/repos/${repo}/issues/comments/${encodeURIComponent(existing.id)}`;
    const resp = await githubApiFetch(patchUrl, token, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: markedBody })
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      console.warn(`::warning::Could not update sticky PR comment (HTTP ${resp.status}): ${txt.slice(0, 200)}`);
      return { action: 'failed_update', status: resp.status };
    }
    return { action: 'updated', commentId: existing.id };
  }

  if (onlyUpdateExisting) {
    return { action: 'skipped_clean_pr' };
  }

  const postUrl = `${githubApiBase}/repos/${repo}/issues/${encodeURIComponent(prNumber)}/comments`;
  const resp = await githubApiFetch(postUrl, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: markedBody })
  });
  if (!resp.ok) {
    const txt = await resp.text().catch(() => '');
    console.warn(
      `::warning::Could not create sticky PR comment (HTTP ${resp.status}). Ensure workflow permissions include "pull-requests: write". ${txt.slice(0, 200)}`
    );
    return { action: 'failed_create', status: resp.status };
  }
  const created = await resp.json().catch(() => ({}));
  return { action: 'created', commentId: created?.id || null };
}

function buildFallbackMarkdown({ repo, prNumber, scanResult, registrySlug, apiUrl }) {
  const undeclared = Array.isArray(scanResult?.undeclaredVendors) ? scanResult.undeclaredVendors : [];
  const cleanBase = apiUrl.replace(/\/+$/, '');
  const registryUrl = registrySlug ? `${cleanBase}/s/${encodeURIComponent(registrySlug)}` : `${cleanBase}/#workspace`;

  if (undeclared.length === 0) {
    return [
      `### SubprocLock — No Undeclared Subprocessors Detected`,
      `Scanned **${scanResult?.metrics?.filesScanned || 0}** changed file(s) in \`${repo}\`${prNumber ? ` PR #${prNumber}` : ''}. All detected third-party processors match your declared list.`,
      '',
      `*Verified by [SubprocLock](${cleanBase}) • Registry: ${registryUrl}*`
    ].join('\n');
  }

  const rows = undeclared.map(
    (v) =>
      `| **${v.shortName || v.name}** | ${v.legalEntity || v.name} | ${v.category || 'Third-Party Processor'} | \`${v.timeLockGuard?.envVar || ''}\` |`
  );

  return [
    `### SubprocLock — ${undeclared.length} New Third-Party Subprocessor${undeclared.length === 1 ? '' : 's'} Spotted`,
    `Customer notice window matures on **${scanResult.unlockDateIso || ''}** (${scanResult.noticeWindowDays || 30} days).`,
    '',
    `| Processor | Legal Entity | Category | Time-Lock Env Guard |`,
    `| :--- | :--- | :--- | :--- |`,
    ...rows,
    '',
    `Stage your advance customer notice at **[${registryUrl}](${registryUrl})**.`
  ].join('\n');
}

export async function runAction() {
  const githubToken = getInput('github-token', process.env.GITHUB_TOKEN || '');
  const registrySlug = getInput('registry-slug', '').toLowerCase();
  const rawNoticeDays = getInput('notice-days', '30');
  const dpaClauseText = getInput('dpa-clause-text', '').slice(0, 500);
  const failOnUnregistered = parseBool(getInput('fail-on-unregistered', 'false'), false);
  const postPrComment = parseBool(getInput('post-pr-comment', 'true'), true);
  const apiUrl = getInput('api-url', 'https://subproclock.com').replace(/\/+$/, '');
  const githubApiBase = String(process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');

  const parsedDays = Number.parseInt(rawNoticeDays, 10);
  const noticeDays = Number.isFinite(parsedDays) ? Math.min(365, Math.max(1, parsedDays)) : undefined;

  const { repo, prNumber, headSha } = loadPullRequestContext();
  if (!repo || !prNumber) {
    console.log(
      'SubprocLock Action: No pull_request context detected in GITHUB_EVENT_PATH. Skipping PR diff scan.'
    );
    setOutput('detected-count', '0');
    setOutput('vendors-json', '[]');
    setOutput('unlock-date', '');
    writeStepSummary(
      '### SubprocLock PR Gate\nSkipped: workflow run was not triggered by a `pull_request` event.'
    );
    return { skipped: true, detectedCount: 0 };
  }

  console.log(`SubprocLock: Inspecting changed files for ${repo} PR #${prNumber}...`);
  const watchedFiles = await fetchPullRequestChangedFiles({
    githubApiBase,
    repo,
    prNumber,
    headSha,
    token: githubToken
  });

  if (watchedFiles.length === 0) {
    console.log('SubprocLock: No manifest or watched source files changed in this PR.');
    const cleanSummary = [
      `### SubprocLock — No Subprocessor Changes`,
      `No dependency manifests (\`package.json\`, \`pyproject.toml\`, \`go.mod\`, \`.env.example\`, \`*.tf\`) or watched SDK source patches were modified in \`${repo}\` PR #${prNumber}.`
    ].join('\n');
    setOutput('detected-count', '0');
    setOutput('vendors-json', '[]');
    setOutput('unlock-date', '');
    writeStepSummary(cleanSummary);
    if (postPrComment) {
      await upsertStickyPrComment({
        githubApiBase,
        repo,
        prNumber,
        token: githubToken,
        bodyMarkdown: cleanSummary,
        onlyUpdateExisting: true
      });
    }
    return { skipped: false, detectedCount: 0, vendors: [] };
  }

  console.log(
    `SubprocLock: Scanning ${watchedFiles.length} watched file(s) against ${apiUrl}/api/scan/manifest...`
  );
  const scanPayload = {
    files: watchedFiles,
    repoName: repo,
    prNumber,
    registrySlug,
    dpaClauseText
  };
  if (noticeDays !== undefined) {
    scanPayload.noticeDays = noticeDays;
  }

  const scanResp = await fetch(`${apiUrl}/api/scan/manifest`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'SubprocLock-GitHub-Action/1.0'
    },
    body: JSON.stringify(scanPayload),
    signal: AbortSignal.timeout(25000)
  });

  if (!scanResp.ok) {
    const errText = await scanResp.text().catch(() => '');
    throw new Error(`SubprocLock scan API returned HTTP ${scanResp.status}: ${errText.slice(0, 300)}`);
  }

  const scanResult = await scanResp.json();
  const undeclared = Array.isArray(scanResult.undeclaredVendors) ? scanResult.undeclaredVendors : [];
  const compactVendors = undeclared.map((v) => ({
    vendorId: v.vendorId,
    name: v.name,
    shortName: v.shortName,
    legalEntity: v.legalEntity || v.name,
    category: v.category,
    envVar: v.timeLockGuard?.envVar || '',
    activeAfter: scanResult.unlockDateIso || '',
    callSites: (v.callSites || []).map((cs) => cs.fileLine)
  }));

  const reportMarkdown =
    typeof scanResult.prBotComment === 'string' && scanResult.prBotComment.trim()
      ? scanResult.prBotComment.trim()
      : buildFallbackMarkdown({ repo, prNumber, scanResult, registrySlug, apiUrl });

  setOutput('detected-count', String(undeclared.length));
  setOutput('vendors-json', JSON.stringify(compactVendors));
  setOutput('unlock-date', String(scanResult.unlockDateIso || ''));
  writeStepSummary(reportMarkdown);

  if (postPrComment) {
    const commentOutcome = await upsertStickyPrComment({
      githubApiBase,
      repo,
      prNumber,
      token: githubToken,
      bodyMarkdown: reportMarkdown,
      onlyUpdateExisting: undeclared.length === 0
    });
    console.log(`SubprocLock PR comment status: ${commentOutcome.action}`);
  }

  if (undeclared.length > 0) {
    const names = compactVendors.map((v) => v.shortName || v.name).join(', ');
    console.log(
      `::warning::SubprocLock detected ${undeclared.length} undeclared subprocessor(s): ${names} (unlocks ${scanResult.unlockDateIso}).`
    );
    if (failOnUnregistered) {
      console.error(
        `::error::Failing check because fail-on-unregistered is enabled and ${undeclared.length} undeclared subprocessor(s) were detected.`
      );
      process.exitCode = 1;
    }
  } else {
    console.log('SubprocLock: 0 undeclared subprocessors detected.');
  }

  return {
    skipped: false,
    detectedCount: undeclared.length,
    unlockDate: scanResult.unlockDateIso || '',
    vendors: compactVendors
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectRun) {
  runAction().catch((err) => {
    console.error(`::error::SubprocLock Action failed: ${err.message}`);
    process.exitCode = 1;
  });
}
