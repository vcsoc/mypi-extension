const text = (value) => typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim() : "";

function sourceLabel(value) {
  const source = text(value);
  return source.replace(/([a-z][a-z\d+.-]*:\/\/)[^/\s]*@/i, "$1").replace(/([?#]).*$/, (suffix) => /^https?:\/\//i.test(source) ? "" : suffix);
}

export function formatAbout(manifest, provenance, entryPoint) {
  const author = manifest.author;
  const person = typeof author === "string" ? text(author) : [text(author?.name), text(author?.email) && `<${text(author.email)}>`, sourceLabel(author?.url)].filter(Boolean).join(" ");
  const repository = typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url;
  const installSource = provenance?.origin === "package"
    ? sourceLabel(provenance.source)
    : ({ auto: "Manual (auto-discovered)", local: "Local configuration", cli: "Command-line extension" }[provenance?.source] || "Unknown");
  return [
    "MyPi extension",
    `Author: ${person || "Not declared"}`,
    `Version: ${text(manifest.version) || "Not declared"}`,
    `Source repository: ${sourceLabel(repository) || "Not declared"}`,
    `Installed at: ${text(provenance?.baseDir) && provenance?.origin === "package" ? text(provenance.baseDir) : text(provenance?.path) || text(entryPoint) || "Unknown"}`,
    `Loaded entry point: ${text(provenance?.path) || text(entryPoint) || "Unknown"}`,
    `Install/update source: ${installSource || "Unknown"}`,
  ].join("\n");
}
