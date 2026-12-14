import { describe, expect, it } from 'vitest';

import type { ProjectArtifactGroup, ProjectFile } from '../../src/types';
import {
  SEARCH_RESULT_LIMIT,
  collectGroupNamesByFile,
  fileBasename,
  fileSearchScore,
  normalizeSearchText,
  parentDirectory,
  searchProjectFiles,
  tokenizeSearchQuery,
} from '../../src/components/design-files/search';

function file(name: string, mtime = 1_000): ProjectFile {
  return {
    name,
    path: name,
    type: 'file',
    size: 1024,
    mtime,
    kind: name.endsWith('.png') ? 'image' : 'html',
    mime: name.endsWith('.png') ? 'image/png' : 'text/html',
  };
}

describe('design-files search utilities', () => {
  it('normalizes case, accents and separators', () => {
    expect(normalizeSearchText('  Città  Caffè ')).toBe('citta caffe');
    expect(normalizeSearchText('iphone-widgets.html')).toBe('iphone widgets html');
    expect(normalizeSearchText('blog/post.html')).toBe('blog post html');
    expect(tokenizeSearchQuery('  IPHONE   widgets ')).toEqual(['iphone', 'widgets']);
  });

  it('ranks exact and prefix basenames ahead of path matches', () => {
    const tokens = tokenizeSearchQuery('landing');
    expect(fileSearchScore(file('landing.html'), tokens)).toBe(0);
    expect(fileSearchScore(file('landing-page.html'), tokens)).toBe(1);
    expect(fileSearchScore(file('my-landing.html'), tokens)).toBe(2);
    expect(fileSearchScore(file('blog/landing.html'), tokens)).toBe(0);
    expect(fileSearchScore(file('blog/post.html'), tokens)).toBeNull();
    expect(fileSearchScore(file('blog/post.html'), tokenizeSearchQuery('blog'))).toBe(3);
  });

  it('requires every token and understands separator-separated names', () => {
    const files = [
      file('iphone-widgets.html', 10),
      file('widgets.html', 20),
      file('iphone.html', 30),
    ];
    const result = searchProjectFiles(files, 'iphone widgets');
    expect(result.files.map((entry) => entry.name)).toEqual(['iphone-widgets.html']);
  });

  it('sorts ties by recency and caps the rendered list', () => {
    const files = Array.from({ length: SEARCH_RESULT_LIMIT + 5 }, (_, index) =>
      file(`landing-${index}.html`, index),
    );
    const result = searchProjectFiles(files, 'landing');
    expect(result.total).toBe(SEARCH_RESULT_LIMIT + 5);
    expect(result.capped).toBe(true);
    expect(result.files).toHaveLength(SEARCH_RESULT_LIMIT);
    expect(result.files[0]!.name).toBe(`landing-${SEARCH_RESULT_LIMIT + 4}.html`);
  });

  it('maps a file to every group that claims it', () => {
    const groups: ProjectArtifactGroup[] = [
      { id: 'g1', name: 'Landing', entries: ['landing.html', 'shared.html'] },
      { id: 'g2', name: 'Marketing', entries: ['landing.html'] },
    ];
    const map = collectGroupNamesByFile(groups);
    expect(map.get('landing.html')).toEqual(['Landing', 'Marketing']);
    expect(map.get('shared.html')).toEqual(['Landing']);
    expect(map.get('blog.html')).toBeUndefined();
  });

  it('exposes the same parent/basename split the panel uses for renames', () => {
    expect(parentDirectory('blog/post.html')).toBe('blog');
    expect(parentDirectory('post.html')).toBe('');
    expect(fileBasename('blog/post.html')).toBe('post.html');
  });
});
