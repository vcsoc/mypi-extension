# Changelog

## [1.2.0]

- Show the selected extension or skill's version, author, repository, installed path, and Pi install/update source in the Enter details view.
- Include managed packages reported by Pi's command and tool registries in the inventory.

## [1.1.0]

- Add `/mypi about` with author, version, upstream repository, local installation paths, and the package source Pi uses for updates.

## [1.0.1] - 2026-12-07

### Fixed
- Package MyPi as a standalone Git-installable Pi extension with an explicit entry point.
- Declare both host-provided coding-agent and TUI peer dependencies.
- Document direct Git installation, migration from a manual copy, and semantic releases.

### Preserved
- Existing 1.0.0 inventory, fingerprints, recommendations, comparisons, and exports.
- Runtime source and seven Node tests extracted unchanged from `vcsoc/mypi`.
