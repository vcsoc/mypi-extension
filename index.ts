import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatAbout } from "./about.mjs";

const entryPoint = fileURLToPath(import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8"));
import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { buildFeatureComparison, formatComparisonHtml, formatComparisonMarkdown, formatComparisonTable, formatHtml, formatMarkdown, formatTable, parseConfigArgs, scanConfig, summary } from "./core.mjs";

type Report = Awaited<ReturnType<typeof scanConfig>>;
type Comparison = ReturnType<typeof buildFeatureComparison>;
type ComparisonExit = "close" | "back";
const VIEW_ROWS = 18;
const pad = (value: string, width: number) => { const text = truncateToWidth(value, width, "…"); return text + " ".repeat(Math.max(0, width - visibleWidth(text))); };

class ConfigTable {
  private offset = 0;
  private selected = 0;
  constructor(private readonly theme: Theme, private readonly report: Report, private readonly keys: any, private readonly redraw: () => void, private readonly done: (selection: Report["rows"][number] | null) => void, initialSelection = 0) {
    const maxIndex = Math.max(0, report.rows.length - 1), maxOffset = Math.max(0, report.rows.length - VIEW_ROWS);
    this.selected = Math.max(0, Math.min(maxIndex, initialSelection));
    this.offset = Math.min(maxOffset, Math.floor(this.selected / VIEW_ROWS) * VIEW_ROWS);
  }
  handleInput(data: string) {
    if (this.keys.matches(data, "tui.select.cancel")) return this.done(null);
    if (this.keys.matches(data, "tui.select.confirm")) return this.done(this.report.rows[this.selected] || null);
    const maxIndex = Math.max(0, this.report.rows.length - 1), maxOffset = Math.max(0, this.report.rows.length - VIEW_ROWS), beforeOffset = this.offset, beforeSelected = this.selected;
    if (this.keys.matches(data, "tui.select.up")) this.selected--;
    else if (this.keys.matches(data, "tui.select.down")) this.selected++;
    else if (this.keys.matches(data, "tui.select.pageUp")) { this.offset = Math.max(0, this.offset - VIEW_ROWS); this.selected = this.offset; }
    else if (this.keys.matches(data, "tui.select.pageDown")) { this.offset = Math.min(maxOffset, this.offset + VIEW_ROWS); this.selected = Math.min(maxIndex, this.offset); }
    else if (matchesKey(data, Key.home)) this.selected = 0;
    else if (matchesKey(data, Key.end)) this.selected = maxIndex;
    this.selected = Math.max(0, Math.min(maxIndex, this.selected));
    if (this.selected < this.offset) this.offset = this.selected;
    else if (this.selected >= this.offset + VIEW_ROWS) this.offset = this.selected - VIEW_ROWS + 1;
    this.offset = Math.max(0, Math.min(maxOffset, this.offset));
    if (beforeOffset !== this.offset || beforeSelected !== this.selected) this.redraw();
  }
  invalidate() {}
  render(width: number) {
    const available = Math.max(40, width - 2), visible = this.report.rows.slice(this.offset, this.offset + VIEW_ROWS);
    const naturalName = Math.max(18, ...this.report.rows.map((item) => visibleWidth(item.name))), naturalPath = Math.max(18, ...this.report.rows.map((item) => visibleWidth(item.path)));
    let nameWidth = naturalName, pathWidth = naturalPath;
    const fixed = 2 + 10 + 8 + 8 + 10 + 7 + 8 + 12 + 8;
    if (fixed + nameWidth + pathWidth > available) pathWidth = Math.max(18, available - fixed - nameWidth);
    if (fixed + nameWidth + pathWidth > available) nameWidth = Math.max(18, available - fixed - pathWidth);
    if (fixed + nameWidth + pathWidth > available) { pathWidth = Math.max(10, available - fixed - 18); nameWidth = Math.max(10, available - fixed - pathWidth); }
    const tableWidth = fixed + nameWidth + pathWidth;
    const row = (prefix: string, kind: string, name: string, scope: string, action: string, version: string, score: string, features: string, hash: string, location: string) => `${prefix}${pad(kind, 10)} ${pad(name, nameWidth)} ${pad(scope, 8)} ${pad(action, 8)} ${pad(version, 10)} ${pad(score, 7)} ${pad(features, 8)} ${pad(hash, 12)} ${pad(location, pathWidth)}`;
    const s = summary(this.report), lines = [this.theme.fg("accent", this.theme.bold("Pi configuration inventory")), this.theme.fg("muted", `${s.total} instances · ${s.kept} keep · ${s.removed} remove`), this.theme.fg("dim", row("  ", "TYPE", "NAME", "SCOPE", "ACTION", "VERSION", "SCORE", "FEATURES", "HASH", "PATH")), this.theme.fg("border", "─".repeat(tableWidth))];
    for (const [index, item] of visible.entries()) {
      const rowIndex = this.offset + index, rendered = row(rowIndex === this.selected ? "▸ " : "  ", item.kind, item.name, item.scope, item.action, item.version, item.score.toFixed(1), String(item.capabilities), item.hash, item.path);
      const colored = item.action === "keep" ? this.theme.fg("success", rendered) : this.theme.fg("dim", rendered);
      lines.push(rowIndex === this.selected ? this.theme.bg("selectedBg", colored) : colored);
    }
    if (!visible.length) lines.push(this.theme.fg("warning", "No extensions or skills found."));
    lines.push("", this.theme.fg("dim", `${this.report.rows.length ? `${this.offset + 1}–${Math.min(this.report.rows.length, this.offset + VIEW_ROWS)} of ${this.report.rows.length} · ` : ""}↑/↓ select · PgUp/PgDn page · Enter /mypi <selected> · Esc close`));
    return lines.map((line) => truncateToWidth(line, width));
  }
}

class ComparisonTable {
  private offset = 0;
  constructor(private readonly theme: Theme, private readonly comparison: Comparison, private readonly keys: any, private readonly redraw: () => void, private readonly done: (exit: ComparisonExit) => void, private readonly selectedPath?: string) {}
  handleInput(data: string) {
    if (this.keys.matches(data, "tui.select.cancel")) return this.done("back");
    if (this.keys.matches(data, "tui.select.confirm")) return this.done("close");
    const max = Math.max(0, this.comparison.features.length - VIEW_ROWS), before = this.offset;
    if (this.keys.matches(data, "tui.select.up")) this.offset--; else if (this.keys.matches(data, "tui.select.down")) this.offset++; else if (this.keys.matches(data, "tui.select.pageUp")) this.offset -= VIEW_ROWS; else if (this.keys.matches(data, "tui.select.pageDown")) this.offset += VIEW_ROWS; else if (matchesKey(data, Key.home)) this.offset = 0; else if (matchesKey(data, Key.end)) this.offset = max;
    this.offset = Math.max(0, Math.min(max, this.offset)); if (before !== this.offset) this.redraw();
  }
  invalidate() {}
  render(width: number) {
    const visible = this.comparison.features.slice(this.offset, this.offset + VIEW_ROWS), paged = this.comparison.features.length > VIEW_ROWS;
    const pageTotals = this.comparison.columns.map((_, index) => {
      const total = Math.round(visible.reduce((sum, feature) => sum + (feature.values[index]?.score || 0), 0) * 10) / 10;
      return { score: total, value: total, best: false };
    });
    const view = (paged
      ? { ...this.comparison, features: visible, selectionFeatures: [], totals: pageTotals, totalLabel: "PAGE SCORE", totalDescription: "Visible feature rows only" }
      : { ...this.comparison, features: visible }) as Comparison;
    const lines = this.comparison.columns.length ? formatComparisonTable(view, {
      includeRecommendation: !paged,
      selectedPath: this.selectedPath,
      hideSelection: paged,
      maxWidth: width,
      headerStyle: (text: string, index: number) => this.comparison.totals[index]?.best ? this.theme.fg("success", text) : text,
    }).split("\n") : [this.theme.fg("warning", `No extension or skill named ${this.comparison.name} found.`)];
    if (this.comparison.columns.length) {
      const end = Math.min(this.comparison.features.length, this.offset + VIEW_ROWS);
      lines.push("", this.theme.fg("dim", `${this.comparison.features.length ? `${this.offset + 1}–${end} of ${this.comparison.features.length} feature rows · ` : ""}↑/↓ scroll · PgUp/PgDn page · Home/End · Enter close · Esc back · ✓ best`));
    } else lines.push("", this.theme.fg("dim", "Enter close · Esc back"));
    return lines.map((line) => truncateToWidth(line, width));
  }
}

function slug(value: string) { return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "resource"; }
function exportReport(ctx: any, report: Report, type: "md" | "html", comparison: Comparison | null = null) {
  const dir = path.resolve(ctx.cwd, ".pi-reports", "mypi"); fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date(report.generatedAt).toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, comparison ? `mypi-${slug(comparison.name)}-${stamp}.${type}` : `mypi-${stamp}.${type}`);
  const temp = `${file}.${process.pid}.tmp`;
  const content = comparison ? (type === "md" ? formatComparisonMarkdown(comparison) : formatComparisonHtml(comparison)) : (type === "md" ? formatMarkdown(report) : formatHtml(report));
  fs.writeFileSync(temp, content, "utf8"); fs.renameSync(temp, file); return file;
}

export default function configExtension(pi: ExtensionAPI) {
  pi.registerCommand("mypi", {
    description: "Compare project extensions/skills with the Pi harness, or compare one named resource feature by feature.",
    getArgumentCompletions: (prefix) => ["about", "extensions", "skills", "all", "--md", "--html"].filter((x) => x.startsWith(prefix.trim().toLowerCase())).map((value) => ({ value, label: value })),
    handler: async (args, ctx) => {
      if (args.trim().toLowerCase() === "about") {
        const sourceInfo = pi.getCommands().find((command) => command.source === "extension" && command.sourceInfo.path === entryPoint)?.sourceInfo;
        const content = formatAbout(manifest, sourceInfo, entryPoint);
        if (ctx.mode === "print") console.log(content);
        else pi.sendMessage({ customType: "mypi-about", content, display: true }, { triggerTurn: false });
        return;
      }
      let query: ReturnType<typeof parseConfigArgs>;
      try { query = parseConfigArgs(args); }
      catch (error) { ctx.ui.notify(error instanceof Error ? error.message : String(error), "error"); return; }
      try {
        const discovered = [
          ...pi.getCommands().filter((command) => command.source === "extension" || command.source === "skill")
            .map((command) => ({ kind: command.source, info: command.sourceInfo })),
          ...pi.getAllTools().map((tool) => ({ kind: "extension", info: tool.sourceInfo })),
        ];
        const report = await scanConfig(ctx.cwd, getAgentDir(), discovered);
        const displayReport = !query.name && query.kind ? { ...report, rows: report.rows.filter((row) => row.kind === query.kind) } : report;
        const comparison = query.name ? buildFeatureComparison(report, query.name, query.kind) : null;
        const output = query.exportType ? exportReport(ctx, displayReport, query.exportType as "md" | "html", comparison) : null;
        let selection: Report["rows"][number] | null = null;
        let selectedComparison: Comparison | null = null;
        if (ctx.mode === "tui") {
          if (comparison) await ctx.ui.custom<ComparisonExit>((tui: any, theme: Theme, keys: any, done: (exit: ComparisonExit) => void) => new ComparisonTable(theme, comparison, keys, () => tui.requestRender(), done));
          else {
            let selectedIndex = 0;
            while (true) {
              selection = await ctx.ui.custom<Report["rows"][number] | null>((tui: any, theme: Theme, keys: any, done: (value: Report["rows"][number] | null) => void) => new ConfigTable(theme, displayReport, keys, () => tui.requestRender(), done, selectedIndex));
              if (!selection) {
                selectedComparison = null;
                break;
              }
              selectedIndex = Math.max(0, displayReport.rows.indexOf(selection));
              selectedComparison = buildFeatureComparison(report, selection.name);
              if (!selectedComparison.columns.length) {
                ctx.ui.notify(`No extension or skill named ${selection.name} found.`, "warning");
                selectedComparison = null;
                continue;
              }
              const currentComparison = selectedComparison;
              const exit = await ctx.ui.custom<ComparisonExit>((tui: any, theme: Theme, keys: any, done: (value: ComparisonExit) => void) => new ComparisonTable(theme, currentComparison, keys, () => tui.requestRender(), done, selection?.path));
              if (exit === "back") continue;
              ctx.ui.notify(`/mypi ${selection.name}: ${currentComparison.columns.length} matching resource${currentComparison.columns.length === 1 ? "" : "s"} compared.`, "info");
              break;
            }
          }
        }
        if (selectedComparison) {
          if (output) ctx.ui.notify(`Exported report to ${output}`, "info");
          return;
        }
        if (comparison) {
          const table = formatComparisonTable(comparison), content = `\`\`\`text\n${table}\n\`\`\``;
          if (ctx.mode !== "tui") {
            pi.sendMessage({ customType: "config-comparison", content, display: true }, { triggerTurn: false });
            if (ctx.mode === "print") console.log(table);
          } else ctx.ui.notify(`${comparison.name}: ${comparison.columns.length} matching resource${comparison.columns.length === 1 ? "" : "s"} compared.`, "info");
        } else {
          const s = summary(displayReport);
          if (ctx.mode !== "tui") {
            const content = `\`\`\`text\n${formatTable(displayReport)}\n\`\`\`\n\nSummary: ${s.total} instances · ${s.kept} keep · ${s.removed} remove`;
            pi.sendMessage({ customType: "config-report", content, display: true }, { triggerTurn: false });
            if (ctx.mode === "print") console.log(`${formatTable(displayReport)}\n\nSummary: ${s.total} instances · ${s.kept} keep · ${s.removed} remove`);
          } else ctx.ui.notify(`${s.total} config resources scanned.`, "info");
        }
        if (output) ctx.ui.notify(`Exported report to ${output}`, "info");
      } catch (error) { ctx.ui.notify(`Unable to scan configuration: ${error instanceof Error ? error.message : String(error)}`, "error"); }
    }
  });
}
