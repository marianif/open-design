import type { ProjectArtifactGroup, ProjectFile } from '../../types';

/**
 * How many file results the panel renders at once. The panel already renders
 * card grids in batches; this is a separate, hard ceiling so a one-letter
 * query on a huge project cannot create thousands of rows before the user
 * narrows it down.
 */
export const SEARCH_RESULT_LIMIT = 200;

export interface SearchFilesResult {
  /** Ranked matches, already capped to SEARCH_RESULT_LIMIT. */
  files: ProjectFile[];
  /** Every match, before the cap — the count shown in the search bar. */
  total: number;
  /** True when `total` is greater than the number of rendered files. */
  capped: boolean;
}

export function fileBasename(name: string): string {
  const slash = name.lastIndexOf('/');
  return slash === -1 ? name : name.slice(slash + 1);
}

/** Basename without its last extension, so "landing" beats "landing-page". */
function fileStem(name: string): string {
  const base = fileBasename(name);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

export function parentDirectory(name: string): string {
  const slash = name.lastIndexOf('/');
  return slash === -1 ? '' : name.slice(0, slash);
}

/**
 * Fold case and accents, and turn path/name separators into spaces so a
 * multi-word query can match `iphone-widgets.html` or `blog/post.html`.
 */
export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[/_.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchQuery(query: string): string[] {
  const normalized = normalizeSearchText(query);
  return normalized ? normalized.split(' ') : [];
}

/**
 * Every token must appear somewhere in the file's full name (path included).
 * Returns a rank where lower is better, or null when the file does not match:
 *   0 exact basename, 1 basename prefix, 2 basename contains, 3 path match.
 */
export function fileSearchScore(
  file: Pick<ProjectFile, 'name'>,
  tokens: readonly string[],
): number | null {
  if (tokens.length === 0) return null;
  const haystack = normalizeSearchText(file.name);
  if (!tokens.every((token) => haystack.includes(token))) return null;

  const stem = normalizeSearchText(fileStem(file.name));
  const phrase = tokens.join(' ');
  if (stem === phrase) return 0;
  if (stem.startsWith(phrase)) return 1;
  if (stem.includes(phrase)) return 2;
  return 3;
}

/**
 * Rank page matches by name first, then by recency, so the page the user just
 * touched wins ties over an older namesake in another folder.
 */
export function searchProjectFiles(files: readonly ProjectFile[], query: string): SearchFilesResult {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return { files: [], total: 0, capped: false };

  const scored: Array<{ file: ProjectFile; score: number }> = [];
  for (const file of files) {
    const score = fileSearchScore(file, tokens);
    if (score !== null) scored.push({ file, score });
  }
  scored.sort(
    (a, b) =>
      a.score - b.score
      || b.file.mtime - a.file.mtime
      || a.file.name.localeCompare(b.file.name),
  );

  const total = scored.length;
  return {
    files: scored.slice(0, SEARCH_RESULT_LIMIT).map((entry) => entry.file),
    total,
    capped: total > SEARCH_RESULT_LIMIT,
  };
}

/**
 * File name -> the groups that claim it. A file may belong to more than one
 * group (the metadata model allows it), so order is the group document order.
 */
export function collectGroupNamesByFile(
  groups: readonly ProjectArtifactGroup[],
): Map<string, string[]> {
  const names = new Map<string, string[]>();
  for (const group of groups) {
    for (const entry of group.entries) {
      const current = names.get(entry) ?? [];
      if (!current.includes(group.name)) current.push(group.name);
      names.set(entry, current);
    }
  }
  return names;
}
