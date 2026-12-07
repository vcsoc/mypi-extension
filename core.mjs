import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { containsPath, detailLines, resourceDetails } from "./resource-details.mjs";

const HASH_LENGTH = 12;
const HASH_EXCLUDES = new Set([".git", "node_modules", "__pycache__", "dist", "coverage"]);
const SCORE_PRECISION = 10;
const score = (value) => Math.round(Number(value || 0) * SCORE_PRECISION) / SCORE_PRECISION;
const safeRead = async (path) => { try { return await readFile(path); } catch { return null; } };

async function treeFiles(root) {
  const files = [];
  async function visit(directory) {
    let entries; try { entries = await readdir(directory, { withFileTypes: true }); } catch { return; }
    for (const item of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (HASH_EXCLUDES.has(item.name) || item.name.endsWith(".pyc")) continue;
      const fullPath = join(directory, item.name);
      if (item.isDirectory()) await visit(fullPath);
      else if (item.isFile()) files.push(fullPath);
    }
  }
  await visit(root); return files;
}

async function digestTree(root) {
  const hash = createHash("sha256"), files = await treeFiles(root);
  for (const file of files) {
    const data = await safeRead(file); if (!data) continue;
    hash.update(relative(root, file).replaceAll("\\", "/")); hash.update("\0"); hash.update(data); hash.update("\0");
  }
  return files.length ? hash.digest("hex").slice(0, HASH_LENGTH) : null;
}

async function directories(path) {
  try { return (await readdir(path, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch { return []; }
}
const textFile = (file) => /\.(?:ts|js|mjs|cjs|md|json|ya?ml|py|sh)$/i.test(file);
const sourceFile = (file) => /\.(?:ts|js|mjs|cjs)$/i.test(file) && !/(?:^|\/)(?:test|tests|dist)(?:\/|$)/.test(file.replaceAll("\\", "/"));
const semverParts = (version) => { const match = String(version || "").match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/); return match ? match.slice(1).map(Number) : null; };
const compareSemver = (left, right) => { const a = semverParts(left), b = semverParts(right); if (!a && !b) return 0; if (!a) return -1; if (!b) return 1; for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] - b[index]; return 0; };

async function versionMetadata(kind, source, contents) {
  if (kind === "extension") {
    try { const value = JSON.parse(String(await safeRead(join(source, "package.json")) || "{}")); if (typeof value.version === "string") return value.version; } catch {}
  }
  const target = kind === "skill" ? String(contents.get("SKILL.md") || "") : [...contents.values()].map(String).join("\n");
  return target.match(/^(?:version|\*\*Version:\*\*)\s*:?\s*([0-9]+\.[0-9]+\.[0-9]+(?:[-+][^\s]+)?)/im)?.[1] || null;
}

const extensionFeatureInfo = {
  registerCommand: { noun: "command", description: "Registers a slash command", weight: 12 },
  registerTool: { noun: "tool", description: "Registers an agent tool", weight: 12 },
  registerShortcut: { noun: "shortcut", description: "Registers a keyboard shortcut", weight: 12 },
  registerFlag: { noun: "flag", description: "Registers a command-line flag", weight: 12 },
  registerProvider: { noun: "provider", description: "Registers a model provider", weight: 12 },
  registerMessageRenderer: { noun: "message renderer", description: "Registers a message renderer", weight: 12 },
  registerEntryRenderer: { noun: "entry renderer", description: "Registers an entry renderer", weight: 12 },
  setEditorComponent: { noun: "editor component", description: "Installs an editor component", weight: 12 },
  addAutocompleteProvider: { noun: "autocomplete provider", description: "Adds an autocomplete provider", weight: 12 },
};

const cleanText = (value) => String(value || "")
  .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
  .replace(/[`*_~]/g, "")
  .replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, "")
  .replace(/\s+/g, " ")
  .trim();
const shortText = (value, fallback, limit = 120) => {
  const text = cleanText(value);
  if (!text) return fallback;
  const sentence = text.match(/^(.+?[.!?])(?:\s|$)/)?.[1] || text;
  return sentence.length > limit ? `${sentence.slice(0, limit - 1).trimEnd()}…` : sentence;
};
const makeFeature = (key, label, description, itemScore, value = null, category = "feature") => ({ key, label, description, category, score: score(itemScore), value: value === null || value === undefined ? null : String(value) });
const featureTotal = (features) => score((features || []).reduce((total, item) => total + (item?.category === "selection" ? 0 : (Number.isFinite(Number(item?.score)) ? Number(item.score) : 0)), 0));

function addFeature(features, seen, item) {
  if (!item || !item.key || seen.has(item.key)) return;
  seen.add(item.key); features.push(item);
}

function extensionFeatures(sourceText) {
  const features = [], seen = new Set(), registrations = /\b(?:pi\.)?(registerCommand|registerTool|registerShortcut|registerFlag|registerProvider|registerMessageRenderer|registerEntryRenderer|setEditorComponent|addAutocompleteProvider)\s*\(\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`)?/g;
  for (const match of sourceText.matchAll(registrations)) {
    const kind = match[1], name = (match[2] || match[3] || match[4] || "").trim(), info = extensionFeatureInfo[kind];
    const key = name ? `${kind}:${name}` : kind;
    const label = name ? `${info.noun}: ${name}` : info.noun;
    const context = sourceText.slice(match.index, match.index + 600), declaredDescription = context.match(/\bdescription\s*:\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`)/)?.slice(1).find(Boolean);
    const description = declaredDescription || (name && kind === "registerCommand" ? `${info.description} /${name.replace(/^\//, "")}` : info.description);
    const item = makeFeature(key, label, shortText(description, info.description), info.weight, name || kind);
    if (declaredDescription) item.descriptionSource = "declared";
    addFeature(features, seen, item);
  }
  for (const match of sourceText.matchAll(/\bpi\.on\s*\(\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`)?/g)) {
    const name = (match[1] || match[2] || match[3] || "").trim(), key = name ? `event:${name}` : "event";
    addFeature(features, seen, makeFeature(key, name ? `event: ${name}` : "event listener", name ? `Handles ${name} events` : "Handles a lifecycle event", 12, name || "event"));
  }
  return features;
}

function markdownSectionFeatures(contents) {
  const features = [], seen = new Set();
  for (const [file, text] of contents) {
    if (!/\.md$/i.test(file)) continue;
    const lines = String(text).split(/\r?\n/); let fenced = false;
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
      if (fenced) continue;
      const heading = line.match(/^\s*(#{1,3})\s+(.+?)\s*#*\s*$/);
      if (!heading) continue;
      const title = cleanText(heading[2]); if (!title) continue;
      let description = "";
      for (let next = index + 1; next < lines.length; next++) {
        if (/^\s*#{1,3}\s+/.test(lines[next])) break;
        const candidate = cleanText(lines[next]);
        if (candidate) { description = candidate; break; }
      }
      const key = `section:${title.toLowerCase()}`;
      addFeature(features, seen, makeFeature(key, `section: ${title}`, shortText(description, `Provides the ${title.toLowerCase()} instructions`), 2, title));
    }
  }
  return features;
}

function qualityFeatures({ kind, version, sourceLines, files, tests, docs, scripts, supportFiles, richness }) {
  const features = [], seen = new Set();
  if (version) addFeature(features, seen, makeFeature("metadata:version", "version metadata", "Declares a semantic version", 25, version));
  if (sourceLines > 0) addFeature(features, seen, makeFeature("measure:source-lines", "source lines", "Readable implementation or instruction lines", Math.min(50, Math.max(0.1, sourceLines / 100)), `${sourceLines} lines`));
  if (files > 0) addFeature(features, seen, makeFeature("measure:files", "resource files", "Files included in the resource", Math.min(10, files * 0.5), `${files} files`));
  if (tests > 0) addFeature(features, seen, makeFeature("measure:tests", "tests", "Dedicated test files", Math.min(16, tests * 4), `${tests} test file${tests === 1 ? "" : "s"}`));
  if (docs > 0) addFeature(features, seen, makeFeature("measure:docs", "documentation", "README, reference, or Markdown documentation", Math.min(8, docs * 2), `${docs} document${docs === 1 ? "" : "s"}`));
  if (kind === "skill" && scripts > 0) addFeature(features, seen, makeFeature("measure:scripts", "scripts", "Helper scripts supplied by the skill", Math.min(12, scripts * 3), `${scripts} script${scripts === 1 ? "" : "s"}`));
  if (supportFiles > 0) addFeature(features, seen, makeFeature("measure:support-files", "supporting files", "Non-source supporting files", Math.min(5, supportFiles * 0.25), `${supportFiles} files`));
  if (kind === "skill" && richness > 0) addFeature(features, seen, makeFeature("measure:richness", "instruction richness", "Instruction volume and depth", Math.max(0.1, richness), `${score(richness)} points`));
  return features;
}

async function evidence(kind, source) {
  const files = await treeFiles(source), contents = new Map(), relativeFiles = files.map((file) => relative(source, file).replaceAll("\\", "/"));
  for (let index = 0; index < files.length; index++) if (textFile(files[index])) {
    const data = await safeRead(files[index]); if (data && data.length <= 1024 * 1024) contents.set(relativeFiles[index], data.toString("utf8"));
  }
  const sourceTexts = [...contents].filter(([file]) => sourceFile(file)).map(([, text]) => text), sourceText = sourceTexts.join("\n"), allText = [...contents.values()].join("\n");
  const sourceLines = sourceTexts.reduce((total, text) => total + text.split(/\r?\n/).length, 0);
  const capabilityFeatures = kind === "extension" ? extensionFeatures(sourceText) : markdownSectionFeatures(contents);
  const capabilities = capabilityFeatures.length;
  const tests = relativeFiles.filter((file) => /(?:^|\/)(?:test|tests)(?:\/|$)|\.(?:test|spec)\./i.test(file)).length;
  const docs = relativeFiles.filter((file) => /(?:^|\/)(?:README|references?\/|docs?\/)|\.md$/i.test(file)).length;
  const scripts = kind === "skill" ? relativeFiles.filter((file) => /(?:^|\/)scripts?\//i.test(file)).length : 0;
  const supportFiles = Math.max(0, files.length - sourceTexts.length);
  const richness = kind === "extension" ? Math.min(50, sourceLines / 100) : Math.min(50, allText.trim().split(/\s+/).filter(Boolean).length / 100);
  const version = await versionMetadata(kind, source, contents);
  const features = [...capabilityFeatures, ...qualityFeatures({ kind, version, sourceLines, files: files.length, tests, docs, scripts, supportFiles, richness })];
  const featureScore = featureTotal(features);
  return { version, capabilities, sourceLines, files: files.length, tests, docs, scripts, supportFiles, richness: score(richness), featureScore, features };
}

async function entry(kind, name, source, scope, origin = scope) {
  const primaryFiles = kind === "extension" ? [join(source, "index.ts"), join(source, "index.js"), join(source, "package.json")] : [join(source, "SKILL.md")];
  const present = (await Promise.all(primaryFiles.map(safeRead))).some(Boolean), hash = present ? await digestTree(source) : null;
  let modified = null;
  for (const file of primaryFiles) { try { modified = Math.max(modified || 0, (await stat(file)).mtimeMs); } catch {} }
  return { kind, name, source, scope, origin, present, hash, modified, evidence: present ? await evidence(kind, source) : null };
}

async function scanExtensions(root, scope) {
  const base = join(root, "extensions"), result = [];
  for (const name of await directories(base)) { const item = await entry("extension", name, join(base, name), scope); if (item.present) result.push(item); }
  return result;
}

async function scanSkills(root, scope, includePackages = false) {
  const result = [], base = join(root, "skills");
  for (const name of await directories(base)) { const item = await entry("skill", name, join(base, name), scope, "skills"); if (item.present) result.push(item); }
  if (includePackages) for (const pack of await directories(join(root, "packages"))) for (const name of await directories(join(root, "packages", pack, "skills"))) {
    const item = await entry("skill", name, join(root, "packages", pack, "skills", name), scope, `package:${pack}`); if (item.present) result.push(item);
  }
  return result;
}

function selectionFeatures(item, newestVersion, newestModified) {
  const features = [], seen = new Set();
  if (newestVersion && item.evidence.version === newestVersion) addFeature(features, seen, makeFeature("selection:newest-version", "newest version (tie-break)", "Matches the highest semantic version among compared instances; informational only and not included in the capability score", 0, item.evidence.version, "selection"));
  if (newestModified > 0 && item.modified === newestModified) addFeature(features, seen, makeFeature("selection:recent", "most recently modified", "0.1 points added to the most recently modified instance", 0.1, "yes"));
  return features;
}

function buildRows(kind, project, global) {
  const groups = new Map();
  for (const item of [...project, ...global]) { if (!groups.has(item.name)) groups.set(item.name, []); groups.get(item.name).push(item); }
  const rows = [];
  for (const [name, instances] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const newestVersion = instances.map((item) => item.evidence?.version).filter(Boolean).sort(compareSemver).at(-1) || null, newestModified = Math.max(...instances.map((item) => item.modified || 0));
    for (const item of instances) {
      const tieBreakers = selectionFeatures(item, newestVersion, newestModified);
      item.features = [...(item.evidence.features || []), ...tieBreakers.filter((feature) => feature.category !== "selection")];
      item.selectionFeatures = tieBreakers.filter((feature) => feature.category === "selection");
      item.featureScore = featureTotal(item.features);
      item.benefitScore = item.featureScore;
    }
    const winner = [...instances].sort((a, b) => b.benefitScore - a.benefitScore || compareSemver(b.evidence.version, a.evidence.version) || (b.modified || 0) - (a.modified || 0) || (a.scope === "global" ? -1 : 1) || a.source.localeCompare(b.source))[0];
    const scopes = new Set(instances.map((item) => item.scope)), hashes = new Set(instances.map((item) => item.hash));
    const status = scopes.size === 1 ? `${instances[0].scope}-only` : hashes.size === 1 ? "identical" : "different";
    const basis = `score ${winner.benefitScore.toFixed(1)}; ${winner.evidence.capabilities} capabilities; ${winner.evidence.files} files${winner.evidence.version ? `; v${winner.evidence.version}` : ""}`;
    for (const item of instances) rows.push({
      kind, name, scope: item.scope, origin: item.origin, path: item.source, hash: item.hash || "—", modified: item.modified, status,
      action: item === winner ? "keep" : "remove", keepPath: winner.source, score: item.benefitScore, featureScore: item.featureScore,
      version: item.evidence.version || "—", capabilities: item.evidence.capabilities, files: item.evidence.files, tests: item.evidence.tests,
      docs: item.evidence.docs, scripts: item.evidence.scripts, supportFiles: item.evidence.supportFiles, richness: item.evidence.richness,
      features: item.features || [], selectionFeatures: item.selectionFeatures || [], reason: item === winner ? (instances.length === 1 ? "only instance" : `highest capability-benefit score (${basis})`) : `lower capability-benefit score than ${winner.scope} (${item.benefitScore.toFixed(1)} vs ${winner.benefitScore.toFixed(1)}; winner: ${basis})`
    });
  }
  return rows.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name) || (a.action === "keep" ? -1 : 1) || a.path.localeCompare(b.path));
}

export async function scanConfig(projectRoot, globalRoot, discovered = []) {
  const [projectExtensions, globalExtensions, projectSkills, globalSkills] = await Promise.all([scanExtensions(projectRoot, "project"), scanExtensions(globalRoot, "global"), scanSkills(projectRoot, "project"), scanSkills(globalRoot, "global", true)]);
  const resources = [...projectExtensions, ...globalExtensions, ...projectSkills, ...globalSkills];
  for (const { kind, info } of discovered) {
    if (!info?.path || !["user", "project"].includes(info.scope)) continue;
    const scope = info.scope === "user" ? "global" : "project";
    const existing = resources.find((item) => item.kind === kind && item.scope === scope && containsPath(item.source, info.path));
    if (existing) { existing.sourceInfo ??= info; continue; }
    if (info.origin !== "package" || !info.baseDir || !containsPath(info.baseDir, info.path)) continue;
    const root = kind === "skill" ? dirname(info.path) : info.baseDir;
    const item = await entry(kind, basename(root), root, scope, "package");
    if (!item.present) {
      if (kind !== "extension") continue;
      item.evidence = await evidence(kind, root);
      item.hash = await digestTree(root);
    }
    item.sourceInfo = info;
    resources.push(item);
  }
  const rows = ["extension", "skill"].flatMap((kind) => {
    const items = resources.filter((item) => item.kind === kind);
    return buildRows(kind, items.filter((item) => item.scope === "project"), items.filter((item) => item.scope === "global"));
  });
  const byPath = new Map(resources.map((item) => [`${item.kind}:${item.scope}:${item.source}`, item.sourceInfo]));
  await Promise.all(rows.map(async (row) => {
    row.details = await resourceDetails(row.kind, row.path, row.version === "—" ? null : row.version, byPath.get(`${row.kind}:${row.scope}:${row.path}`));
    row.version = row.details.version === "Not declared" ? "—" : row.details.version;
  }));
  return { generatedAt: Date.now(), projectRoot: resolve(projectRoot), globalRoot: resolve(globalRoot), rows };
}

export function summary(report) {
  return {
    total: report.rows.length,
    kept: report.rows.filter((r) => r.action === "keep").length,
    removed: report.rows.filter((r) => r.action === "remove").length,
    identical: report.rows.filter((r) => r.status === "identical").length,
    different: report.rows.filter((r) => r.status === "different").length,
    projectOnly: report.rows.filter((r) => r.status === "project-only").length,
    globalOnly: report.rows.filter((r) => r.status === "global-only").length,
  };
}

const md = (v) => String(v).replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
const html = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function formatMarkdown(report) {
  const s = summary(report), lines = [`# Pi Configuration Inventory`, ``, `- **Project:** \`${md(report.projectRoot)}\``, `- **Harness:** \`${md(report.globalRoot)}\``, `- **Generated:** ${new Date(report.generatedAt).toLocaleString()}`, `- **Summary:** ${s.total} instances; **${s.kept} keep**, **${s.removed} remove**; ${s.identical} identical, ${s.different} different.`, ``, `| Kind | Name | Scope | Action | Version | Score | Features | Files | Hash | Comparison | Recommendation evidence | Path |`, `|---|---|---|---|---:|---:|---:|---:|---|---|---|---|`];
  for (const r of report.rows) lines.push(`| ${r.kind} | ${md(r.name)} | ${r.scope} | **${r.action.toUpperCase()}** | ${md(r.version)} | ${r.score.toFixed(1)} | ${r.capabilities} | ${r.files} | \`${md(r.hash)}\` | ${r.status} | ${md(r.reason)} | \`${md(r.path)}\` |`);
  return lines.join("\n") + "\n";
}

export function formatHtml(report) {
  const s = summary(report), body = report.rows.map((r) => `<tr class="${r.action === "keep" ? "keep" : "remove"}"><td>${r.kind}</td><td>${html(r.name)}</td><td>${r.scope}</td><td><b>${r.action.toUpperCase()}</b></td><td>${html(r.origin)}</td><td>${html(r.version)}</td><td>${r.score.toFixed(1)}</td><td>${r.capabilities}</td><td>${r.files}</td><td><code>${html(r.hash)}</code></td><td>${r.status}</td><td>${html(r.reason)}</td><td><code>${html(r.path)}</code></td></tr>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pi Configuration Inventory</title><style>body{font:14px system-ui;margin:2rem;background:#111;color:#eee}table{border-collapse:collapse;width:100%;background:#181818}th,td{padding:8px;border:1px solid #444;text-align:left;vertical-align:top}th{color:#9fb5ff}.keep{color:#79e28a}.remove{color:#777}code{overflow-wrap:anywhere}</style></head><body><h1>Pi Configuration Inventory</h1><p>${html(report.projectRoot)} ↔ ${html(report.globalRoot)} · ${s.total} instances · <strong>${s.kept} keep</strong> · ${s.removed} remove.</p><table><thead><tr><th>Kind</th><th>Name</th><th>Scope</th><th>Action</th><th>Origin</th><th>Version</th><th>Score</th><th>Features</th><th>Files</th><th>Hash</th><th>Comparison</th><th>Recommendation evidence</th><th>Path</th></tr></thead><tbody>${body}</tbody></table></body></html>`;
}

const wrapText = (value, width) => {
  const limit = Math.max(1, Number(width) || 1), result = [];
  for (const source of String(value ?? "").split(/\r?\n/)) {
    const words = source.trim().split(/\s+/).filter(Boolean);
    if (!words.length) { result.push(""); continue; }
    let line = "";
    for (const word of words) {
      if (word.length > limit) {
        if (line) { result.push(line); line = ""; }
        const chunks = [];
        for (let index = 0; index < word.length; index += limit) chunks.push(word.slice(index, index + limit));
        result.push(...chunks.slice(0, -1)); line = chunks.at(-1) || "";
      } else if (!line) line = word;
      else if (line.length + 1 + word.length <= limit) line += ` ${word}`;
      else { result.push(line); line = word; }
    }
    if (line) result.push(line);
  }
  return result.length ? result : [""];
};

const tableRows = (rows, options = {}) => {
  const widths = rows[0].map((header, index) => Math.max(String(header).length, ...rows.slice(1).map((row) => String(row[index] ?? "").length)));
  const wrapColumn = Number.isInteger(options.wrapColumn) ? options.wrapColumn : 1;
  const maxWidth = Number(options.maxWidth);
  let gap = 2;
  if (Number.isFinite(maxWidth) && maxWidth > 0 && widths.length > 1) gap = Math.max(1, Math.min(2, Math.floor((maxWidth - widths.length) / (widths.length - 1))));
  if (Number.isFinite(maxWidth) && maxWidth > 0 && widths.length && wrapColumn >= 0 && wrapColumn < widths.length) {
    const minimums = widths.map((_, index) => index === wrapColumn ? 8 : index === 0 ? 10 : 6), separators = gap * Math.max(0, widths.length - 1), sumOther = widths.reduce((total, width, index) => total + (index === wrapColumn ? 0 : width), 0);
    widths[wrapColumn] = Math.max(1, maxWidth - separators - sumOther);
    let total = separators + widths.reduce((sum, width) => sum + width, 0);
    const shrinkOrder = [wrapColumn, 0, ...widths.map((_, index) => index).filter((index) => index !== wrapColumn && index !== 0)];
    for (const index of shrinkOrder) {
      if (total <= maxWidth) break;
      const minimum = index === wrapColumn ? 1 : minimums[index];
      const reduction = Math.min(Math.max(0, widths[index] - minimum), total - maxWidth);
      widths[index] -= reduction; total -= reduction;
    }
  }
  const separator = " ".repeat(gap), line = (row, header = false) => row.map((value, index) => {
    const padded = String(value ?? "").padEnd(widths[index]);
    return header && typeof options.headerStyle === "function" ? options.headerStyle(padded, index >= 2 ? index - 2 : -1) : padded;
  }).join(separator);
  const renderedRows = rows.slice(1).flatMap((row) => {
    if (!Number.isFinite(maxWidth) || maxWidth <= 0 || wrapColumn < 0 || wrapColumn >= row.length) return [line(row)];
    const wrapped = wrapText(row[wrapColumn], widths[wrapColumn]);
    return wrapped.map((value, index) => line(row.map((cell, cellIndex) => cellIndex === wrapColumn ? value : index === 0 ? cell : "")));
  });
  return [line(rows[0], true), widths.map((width) => "-".repeat(width)).join(separator), ...renderedRows];
};

export const formatTable = (report) => {
  const headers = ["KIND", "NAME", "SCOPE", "ACTION", "VERSION", "SCORE", "FEATURES", "HASH", "REASON", "PATH"], rows = report.rows.map((r) => [r.kind, r.name, r.scope, r.action, r.version, r.score.toFixed(1), String(r.capabilities), r.hash, r.reason, r.path]);
  return tableRows([headers, ...rows]).join("\n");
};

function comparisonColumnLabel(column) {
  if (column.displayLabel) return column.displayLabel;
  return column.scope === "global" ? "global" : `${column.scope}:1`;
}
const comparisonCell = (value) => value ? `${Number(value.score).toFixed(1)}${value.best ? " ✓" : ""}` : "---";
const selectionCell = (value) => value ? `${String(value.value ?? "yes")}${value.best ? " ✓" : ""}` : "---";

function bestComparisonColumn(comparison) {
  if (!comparison?.columns?.length) return null;
  const bestIndices = (comparison.totals || []).map((value, index) => value?.best ? index : -1).filter((index) => index >= 0);
  const keptIndex = bestIndices.find((index) => comparison.columns[index]?.row?.action === "keep");
  return comparison.columns[keptIndex ?? bestIndices[0] ?? 0];
}

function comparisonTotals(columns, features, markBest = true) {
  const totals = columns.map((column, index) => {
    const values = features.map((feature) => feature.values[index]).filter(Boolean);
    const total = featureTotal(values);
    return { score: total, value: total, best: false };
  });
  if (markBest) {
    const bestTotal = totals.length ? Math.max(...totals.map((value) => value.score)) : null;
    if (bestTotal !== null) for (const value of totals) value.best = value.score === bestTotal;
  }
  return totals;
}

export function buildFeatureComparison(report, resourceName, kind = null) {
  const name = String(resourceName || "").trim(), wanted = name.toLowerCase();
  const rows = (report?.rows || []).filter((row) => row.name?.toLowerCase() === wanted && (!kind || row.kind === kind)).sort((left, right) => left.kind.localeCompare(right.kind) || (left.scope === right.scope ? 0 : left.scope === "global" ? -1 : 1) || String(left.origin || "").localeCompare(String(right.origin || "")) || left.path.localeCompare(right.path));
  const labelCounts = new Map();
  const columns = rows.map((row) => {
    const base = `${row.kind}/${row.scope}${row.origin && row.origin !== row.scope ? `:${row.origin}` : ""}`;
    const duplicateIndex = (labelCounts.set(base, (labelCounts.get(base) || 0) + 1), labelCounts.get(base));
    return { id: `${row.kind}:${row.path}`, kind: row.kind, name: row.name, scope: row.scope, origin: row.origin, path: row.path, label: base, duplicateIndex, row };
  });
  const scopeCounts = new Map();
  for (const column of columns) {
    const scopeIndex = (scopeCounts.set(column.scope, (scopeCounts.get(column.scope) || 0) + 1), scopeCounts.get(column.scope));
    column.displayLabel = column.scope === "global" && scopeIndex === 1 ? "global" : `${column.scope}:${scopeIndex}`;
  }
  const featureMap = new Map();
  for (const column of columns) for (const item of Array.isArray(column.row.features) ? column.row.features : []) {
    if (!item?.key) continue;
    let target = featureMap.get(item.key);
    if (!target) { target = { key: item.key, label: String(item.label || item.key), description: String(item.description || ""), descriptionSource: item.descriptionSource || null, values: columns.map(() => null) }; featureMap.set(item.key, target); }
    const index = columns.indexOf(column), candidate = { score: score(item.score), value: item.value ?? null, best: false };
    const previous = target.values[index]; if (!previous || candidate.score > previous.score) target.values[index] = candidate;
    if (item.description && (!target.description || (item.descriptionSource === "declared" && target.descriptionSource !== "declared"))) { target.description = String(item.description); target.descriptionSource = item.descriptionSource || null; }
  }
  const features = [...featureMap.values()].sort((left, right) => left.label.localeCompare(right.label));
  for (const item of features) {
    const present = item.values.filter(Boolean), best = present.length ? Math.max(...present.map((value) => value.score)) : null;
    if (best !== null) for (const value of present) value.best = value.score === best;
  }
  const selectionMap = new Map();
  for (const column of columns) for (const item of Array.isArray(column.row.selectionFeatures) ? column.row.selectionFeatures : []) {
    if (!item?.key) continue;
    let target = selectionMap.get(item.key);
    if (!target) { target = { key: item.key, label: String(item.label || item.key), description: String(item.description || ""), values: columns.map(() => null) }; selectionMap.set(item.key, target); }
    const index = columns.indexOf(column), candidate = { score: score(item.score), value: item.value ?? null, best: true, category: "selection" };
    const previous = target.values[index]; if (!previous) target.values[index] = candidate;
    if (item.description && !target.description) target.description = String(item.description);
  }
  const selection = [...selectionMap.values()].sort((left, right) => left.label.localeCompare(right.label));
  const totals = comparisonTotals(columns, features);
  return { name, kind, columns, resources: columns, features, selectionFeatures: selection, totals, rows: features, empty: columns.length === 0 };
}
export const compareConfig = buildFeatureComparison;
export const buildComparison = buildFeatureComparison;

export function formatComparisonTable(comparison, options = {}) {
  if (!comparison?.columns?.length) return `No extension or skill named ${comparison?.name || ""} found.`;
  const headers = ["FEATURE", "DESCRIPTION", ...comparison.columns.map(comparisonColumnLabel)];
  const rows = comparison.features.map((item) => [item.label, item.description, ...item.values.map(comparisonCell)]);
  const selection = Array.isArray(comparison.selectionFeatures) ? comparison.selectionFeatures : [];
  if (selection.length && !options.hideSelection) {
    rows.push(["SELECTION TIE-BREAKERS", "Newest-version tie-breaker is informational; recency contributes 0.1 points", ...comparison.columns.map(() => "")]);
    for (const item of selection) rows.push([item.label, item.description, ...item.values.map(selectionCell)]);
  }
  rows.push([options.totalLabel || "TOTAL SCORE", options.totalDescription || "Capability-benefit score (feature rows only)", ...comparison.totals.map(comparisonCell)]);
  const table = tableRows([headers, ...rows], { maxWidth: options.maxWidth, wrapColumn: 1, headerStyle: options.headerStyle });
  const pathEntries = comparison.columns.map((column) => `${comparisonColumnLabel(column)}=${column.path}`), paths = Number.isFinite(Number(options.maxWidth)) && Number(options.maxWidth) > 0
    ? ["Paths:", ...pathEntries.flatMap((entry) => wrapText(`  ${entry}`, Number(options.maxWidth)))]
    : [`Paths: ${pathEntries.join("  ")}`];
  const best = options.includeRecommendation === false ? null : bestComparisonColumn(comparison);
  const columns = options.selectedPath ? comparison.columns.filter((column) => column.path === options.selectedPath) : comparison.columns;
  const details = columns.flatMap((column) => column.row.details ? [`${comparisonColumnLabel(column)} details:`, ...detailLines(column.row.details), ""] : []);
  const detailsLines = options.maxWidth ? details.flatMap((line) => wrapText(line, options.maxWidth)) : details;
  return [`Feature comparison: ${comparison.name}`, "", ...detailsLines, ...table, "", ...paths, ...(best ? ["", `Best instance to use: ${best.name} (${best.scope})`] : [])].join("\n");
}
export const formatFeatureComparisonTable = formatComparisonTable;

export function formatComparisonMarkdown(comparison) {
  const heading = `# Pi Configuration Comparison: ${md(comparison?.name || "")}`;
  if (!comparison?.columns?.length) return `${heading}\n\n_No matching skill or extension found._\n`;
  const headers = ["Feature", "Description", ...comparison.columns.map(comparisonColumnLabel)];
  const lines = [heading, "", `Each capability/quality cell is the feature score; the best score in a row is marked **✓**. The most recently modified instance contributes 0.1 points; newest-version tie-breakers are informational. Missing features are shown as **---**.`, "", `| ${headers.map(md).join(" | ")} |`, `| ${headers.map((_, index) => index < 2 ? "---" : "---:").join(" | ")} |`];
  for (const item of comparison.features) lines.push(`| ${md(item.label)} | ${md(item.description)} | ${item.values.map((value) => md(comparisonCell(value))).join(" | ")} |`);
  const selection = Array.isArray(comparison.selectionFeatures) ? comparison.selectionFeatures : [];
  if (selection.length) {
    lines.push(`| **SELECTION TIE-BREAKERS** | ${md("Newest-version tie-breaker is informational; recency contributes 0.1 points")} | ${comparison.columns.map(() => "").join(" | ")} |`);
    for (const item of selection) lines.push(`| ${md(item.label)} | ${md(item.description)} | ${item.values.map((value) => md(selectionCell(value))).join(" | ")} |`);
  }
  lines.push(`| **TOTAL SCORE** | ${md("Capability-benefit score (feature rows only)")} | ${comparison.totals.map((value) => `**${md(comparisonCell(value))}**`).join(" | ")} |`, "", "## Compared resources", ...comparison.columns.map((column) => `- **${md(comparisonColumnLabel(column))}:** \`${md(column.path)}\``));
  const best = bestComparisonColumn(comparison);
  if (best) lines.push("", `Best instance to use: ${md(best.name)} (${md(best.scope)})`);
  lines.push("");
  return lines.join("\n");
}
export const formatFeatureComparisonMarkdown = formatComparisonMarkdown;

export function formatComparisonHtml(comparison) {
  const title = `Pi Configuration Comparison: ${html(comparison?.name || "")}`;
  if (!comparison?.columns?.length) return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><p>No matching skill or extension found.</p></body></html>`;
  const headers = ["Feature", "Description", ...comparison.columns.map(comparisonColumnLabel)];
  const head = headers.map((header, index) => `<th class="${index > 1 && comparison.totals[index - 2]?.best ? "best" : ""}">${html(header)}${index > 1 ? `<small>${html(comparison.columns[index - 2].path)}</small>` : ""}</th>`).join("");
  const body = comparison.features.map((item) => `<tr><th scope="row">${html(item.label)}</th><td>${html(item.description)}</td>${item.values.map((value) => `<td class="${value?.best ? "best" : ""}">${html(comparisonCell(value))}</td>`).join("")}</tr>`).join("");
  const selection = (Array.isArray(comparison.selectionFeatures) ? comparison.selectionFeatures : []).length ? `<tr class="selection-heading"><th scope="row">SELECTION TIE-BREAKERS</th><td>Newest-version tie-breaker is informational; recency contributes 0.1 points</td>${comparison.columns.map(() => "<td></td>").join("")}</tr>${comparison.selectionFeatures.map((item) => `<tr class="selection"><th scope="row">${html(item.label)}</th><td>${html(item.description)}</td>${item.values.map((value) => `<td>${html(selectionCell(value))}</td>`).join("")}</tr>`).join("")}` : "";
  const totals = `<tr class="total"><th scope="row">TOTAL SCORE</th><td>Capability-benefit score (feature rows only)</td>${comparison.totals.map((value) => `<td class="${value.best ? "best" : ""}">${html(comparisonCell(value))}</td>`).join("")}</tr>`;
  const best = bestComparisonColumn(comparison), recommendation = best ? `<p>Best instance to use: ${html(best.name)} (${html(best.scope)})</p>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:14px system-ui;margin:2rem;background:#111;color:#eee} .card{overflow:auto}table{border-collapse:collapse;background:#181818;min-width:760px}th,td{padding:8px;border:1px solid #444;text-align:left;vertical-align:top}thead th{color:#9fb5ff;position:sticky;top:0;background:#181818}thead small{display:block;color:#888;font-weight:400;margin-top:4px;max-width:260px;overflow-wrap:anywhere}.best{font-weight:800;color:#79e28a}.selection,.selection-heading{color:#aaa;font-style:italic}.total{font-weight:800;background:#222}code{overflow-wrap:anywhere}</style></head><body><h1>${title}</h1><p>Capability/quality cells contribute to TOTAL SCORE. The most recently modified instance contributes 0.1 points; newest-version tie-breakers are informational. The best score in a row is marked ✓. Missing features are shown as ---.</p><div class="card"><table><thead><tr>${head}</tr></thead><tbody>${body}${selection}${totals}</tbody></table></div>${recommendation}</body></html>`;
}
export const formatFeatureComparisonHtml = formatComparisonHtml;

export function parseConfigArgs(raw) {
  const tokens = String(raw || "").trim() ? String(raw).trim().split(/\s+/) : [];
  let exportType = null;
  if (["--md", "--html"].includes(tokens.at(-1)?.toLowerCase())) exportType = tokens.pop().slice(2).toLowerCase();
  if (tokens.some((token) => ["--md", "--html"].includes(token.toLowerCase()))) throw new Error("--md or --html must be the final argument.");
  const usage = "Usage: /mypi [extensions|skills|all] [name] [--md|--html]";
  let name = null, kind = "all";
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (token.startsWith("@")) {
      throw new Error("The /mypi @<name> syntax was removed. Use /mypi <name> instead.");
    } else if (["extensions", "skills", "all"].includes(lower)) {
      if (kind !== "all" && kind !== lower) throw new Error("Choose only one of extensions or skills.");
      kind = lower;
    } else if (name === null && !token.startsWith("-")) name = token;
    else throw new Error(usage);
  }
  return { name, kind: kind === "extensions" ? "extension" : kind === "skills" ? "skill" : null, exportType };
}

export const recommendedPath = (row) => row.keepPath;
