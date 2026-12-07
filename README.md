# MyPi

Read-only `/mypi` extension that compares project `extensions/` and `skills/` with the global Pi harness (`~/.pi/agent`).

## Install

```sh
pi install https://github.com/vcsoc/mypi-extension.git
```

Restart Pi or run `/reload` after installation. Remove any manually installed
`~/.pi/agent/extensions/mypi` copy from the discovery directory first to avoid
registering `/mypi` twice. Keep a backup outside `extensions/` if needed.

To pin this release instead of following the repository's default branch:

```sh
pi install git:github.com/vcsoc/mypi-extension@v1.0.1
```

Pi supplies the coding-agent and TUI peer dependencies. This package does not
bundle the larger `vcsoc/mypi` configuration repository or any private settings.

## Usage

In `/mypi`, highlight an extension or skill and press Enter. Its details show the version, author, local path, declared repository, and Pi's configured install/update source when available. Missing metadata is labeled rather than guessed. Managed resources reported by Pi's command and tool registries also appear in the inventory.

Run `/mypi about` to see MyPi's declared author, version, source repository, local installation and entry-point paths, and Pi's actual install/update source. The upstream repository and configured package source can differ (for example, when installed from a fork).

```text
/mypi
/mypi extensions
/mypi skills
/mypi all --md
/mypi --html
/mypi name
/mypi name --md
/mypi skills name --html
```

Reports are written to `.pi-reports/mypi/`. The scanner lists every discovered instance and shows its 12-character SHA-256 tree fingerprint in the TUI, text, Markdown, and HTML tables. Matching hashes provide evidence that same-named instances are identical; differing hashes show their source trees differ. Hashing uses sorted relative paths and file contents while excluding dependency, VCS, cache, coverage, and build-output directories. The report analyzes same-named instances and marks the strongest candidate `KEEP` (green in the TUI/HTML), while marking lower-scoring duplicates `REMOVE` (dim grey). This is a recommendation only; the extension never changes files.

The capability-benefit score considers:

- semantic version metadata, when present;
- extension registrations such as commands, tools, shortcuts, providers, renderers, UI hooks, and events;
- skill sections, instruction richness, scripts, and references;
- source size (counted once) and supporting files;
- tests and documentation;
- most recently modified instance, which contributes only 0.1 points as a weak tie-breaker.

Markdown, HTML, and text reports include the score, detected feature count, version, and recommendation reason. Use `/mypi name` to compare every same-named skill or extension side by side; `extensions`, `skills`, and `all` remain reserved inventory selectors. The `@name` form is not supported. The named report creates one column per discovered instance, one row per detected registration, skill section, or quality feature, and shows the per-row score; the best score is suffixed with `✓`, while missing features are shown as `---`. The `TOTAL SCORE` sums capability and quality feature contributions, including exactly 0.1 points for the most recently modified instance. Newest-version remains an informational tie-breaker. Comparison columns are labeled `global`, `project:1`, `project:2`, and so on; the highest-scoring column is highlighted in the TUI, paths use the same labels, and long descriptions wrap to the available width. `--md` and `--html` export the named comparison as well as the inventory. In the interactive TUI, `/mypi`, `/mypi extensions`, `/mypi skills`, and `/mypi all` open a keyboard-navigable inventory. Use ↑/↓ (or PgUp/PgDn, Home/End) to select an extension or skill; press Enter to open the equivalent `/mypi <selected>` feature comparison. Press Esc from that comparison to return to the main inventory, or press Esc from the inventory to close it and return to Pi. The extension never imports or executes candidate resources.

## Development And Releases

```sh
npm run check
```

No dependency installation is needed for the Node-only tests. Integration testing
requires Pi with the declared host peers. Releases follow semantic versioning:
patches for compatible fixes/packaging, minors for compatible features, and majors
for breaking changes. Update `package.json` and `CHANGELOG.md`, run the checks,
and tag the corresponding commit `v<version>`. Version `1.0.1` is the first
standalone Git-package release, preserving the original `1.0.0` runtime behavior.
