import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

export const containsPath = (root, file) => {
  if (!isAbsolute(root) || !isAbsolute(file)) return false;
  const path = relative(root, file);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
};
const clean = (value) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').trim() : '';
const url = (value) => clean(value).replace(/(\/\/)[^/\s]*@/, '$1').replace(/^(.*https?:\/\/[^?#]*)(?:[?#].*)$/i, '$1');
const read = (path) => readFile(path, 'utf8').catch(() => '');
async function manifest(root) {
  try { return JSON.parse(await read(join(root, 'package.json'))) || {}; } catch { return {}; }
}

export async function resourceDetails(kind, root, version, info) {
  const own = await manifest(root);
  const parent = info?.origin === 'package' && info.baseDir && info.baseDir !== root ? await manifest(info.baseDir) : {};
  const skill = kind === 'skill' ? await read(join(root, 'SKILL.md')) : '';
  const front = skill.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] || '';
  const field = (key) => clean(front.match(new RegExp(`^ *${key}: *([^\\r\\n]+)`, 'im'))?.[1]).replace(/^(['"])(.*)\1$/, '$2');
  const author = own.author || field('author') || parent.author;
  const person = typeof author === 'string' ? clean(author) : [clean(author?.name), clean(author?.email) && `<${clean(author.email)}>`, url(author?.url)].filter(Boolean).join(' ');
  const repository = own.repository || field('repository') || parent.repository;
  return {
    author: person || 'Not declared',
    version: clean(own.version) || field('version') || clean(version) || clean(parent.version) || 'Not declared',
    repository: url(typeof repository === 'string' ? repository : repository?.url) || 'Not declared',
    installedAt: clean(info?.path || root),
    source: info?.origin === 'package' ? url(info.source) || 'Unknown' : info?.source === 'cli' ? 'Command-line extension' : info?.source === 'local' ? 'Local configuration' : 'Local file (no managed update source known)',
  };
}

export function detailLines(details) {
  if (!details) return [];
  return [`Version: ${details.version}`, `Author: ${details.author}`, `Install/update source: ${details.source}`, `Installed at: ${details.installedAt}`, `Source repository: ${details.repository}`];
}
