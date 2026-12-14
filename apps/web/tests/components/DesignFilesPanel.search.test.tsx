// @vitest-environment jsdom
//
// Coverage for page search in the Design Files panel. Only HTML pages take
// part: folders, images, stylesheets and every other kind stay out of the
// results. The matched pages keep their normal cards, and a rename from a
// result keeps the file in its own folder even when it lives outside
// currentDir.

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';

import { DesignFilesPanel } from '../../src/components/DesignFilesPanel';
import type { ProjectArtifactGroup, ProjectFile } from '../../src/types';

const lsStore = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => lsStore.get(key) ?? null,
  setItem: (key: string, value: string) => {
    lsStore.set(key, value);
  },
  removeItem: (key: string) => {
    lsStore.delete(key);
  },
  clear: () => {
    lsStore.clear();
  },
});

beforeEach(() => {
  lsStore.clear();
});

function file(overrides: Partial<ProjectFile> & Pick<ProjectFile, 'name'>): ProjectFile {
  const extension = overrides.name.split('.').pop()?.toLowerCase() ?? '';
  const isImage = extension === 'png' || extension === 'jpg';
  const isHtml = extension === 'html';
  return {
    path: overrides.name,
    type: 'file',
    size: 1024,
    mtime: Date.now(),
    kind: isImage ? 'image' : isHtml ? 'html' : 'code',
    mime: isImage ? 'image/png' : isHtml ? 'text/html' : 'text/plain',
    ...overrides,
  };
}

const FILES: ProjectFile[] = [
  file({ name: 'landing.html' }),
  file({ name: 'blog/post.html' }),
  file({ name: 'Città.html' }),
  file({ name: 'components/iphone-widgets.html' }),
  file({ name: 'app.png' }),
  file({ name: 'assets/salmon-wide.jpg' }),
  file({ name: 'styles.css' }),
  file({ name: 'notes.md' }),
];

const GROUPS: ProjectArtifactGroup[] = [
  { id: 'g1', name: 'Landing', entries: ['landing.html'] },
  { id: 'g2', name: 'Marketing', entries: ['landing.html', 'blog/post.html'] },
];

function renderPanel(overrides: Partial<ComponentProps<typeof DesignFilesPanel>> = {}) {
  return render(
    <DesignFilesPanel
      projectId="test-project"
      projectKind="prototype"
      files={FILES}
      liveArtifacts={[]}
      onRefreshFiles={vi.fn()}
      onOpenFile={vi.fn()}
      onOpenLiveArtifact={vi.fn()}
      onRenameFile={vi.fn()}
      onDeleteFile={vi.fn()}
      onDeleteFiles={vi.fn()}
      onUpload={vi.fn()}
      onUploadFiles={vi.fn()}
      onPaste={vi.fn()}
      onNewSketch={vi.fn()}
      {...overrides}
    />,
  );
}

function typeQuery(value: string) {
  fireEvent.change(screen.getByTestId('design-files-search-input'), {
    target: { value },
  });
}

describe('DesignFilesPanel page search', () => {
  afterEach(() => {
    cleanup();
  });

  it('searches pages only, never folders or other file kinds', () => {
    renderPanel();

    expect(screen.getByTestId('design-files-search')).toBeTruthy();
    expect(
      (screen.getByTestId('design-files-search-input') as HTMLInputElement).placeholder,
    ).toContain('Search pages');

    typeQuery('landing');
    expect(screen.getByTestId('design-file-row-landing.html')).toBeTruthy();
    expect(screen.queryByTestId('design-file-row-app.png')).toBeNull();
    expect(screen.getByTestId('design-files-search-count').textContent).toBe('1 page');
    expect(screen.getByTestId('design-files-search-pages')).toBeTruthy();

    typeQuery('blog');
    expect(screen.getByTestId('design-file-row-blog/post.html')).toBeTruthy();
    expect(screen.queryByTestId('design-files-search-folders')).toBeNull();

    for (const nonPage of ['app', 'salmon', 'styles', 'notes']) {
      typeQuery(nonPage);
      expect(screen.queryByTestId('design-files-search-pages')).toBeNull();
      expect(screen.getByTestId('design-files-search-empty')).toBeTruthy();
    }
  });

  it('matches accents and separator-separated words', () => {
    renderPanel();

    typeQuery('citta');
    expect(screen.getByTestId('design-file-row-Città.html')).toBeTruthy();

    typeQuery('iphone widgets');
    expect(screen.getByTestId('design-file-row-components/iphone-widgets.html')).toBeTruthy();

    typeQuery('blog post');
    expect(screen.getByTestId('design-file-row-blog/post.html')).toBeTruthy();
  });

  it('clears the query from the bar and with Escape', () => {
    renderPanel();

    typeQuery('landing');
    expect(screen.getByTestId('design-files-search-count')).toBeTruthy();
    fireEvent.click(screen.getByTestId('design-files-search-clear'));
    expect((screen.getByTestId('design-files-search-input') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('design-files-search-count')).toBeNull();

    typeQuery('landing');
    fireEvent.keyDown(screen.getByTestId('design-files-search-input'), { key: 'Escape' });
    expect((screen.getByTestId('design-files-search-input') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('design-files-search-count')).toBeNull();
  });

  it('shows an empty state for a query with no page matches', () => {
    renderPanel();

    typeQuery('zzz');
    const empty = screen.getByTestId('design-files-search-empty');
    expect(empty.textContent).toContain('No pages match');
    expect(empty.textContent).toContain('zzz');

    fireEvent.click(within(empty).getByText('Clear search'));
    expect((screen.getByTestId('design-files-search-input') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('design-files-search-empty')).toBeNull();
  });

  it('shows every group a page belongs to', () => {
    renderPanel({ groups: GROUPS, onSaveGroups: vi.fn(async () => true) });

    typeQuery('landing');
    const badges = screen.getByTestId('design-file-groups-landing.html');
    expect(badges.textContent).toContain('Landing');
    expect(badges.textContent).toContain('Marketing');

    typeQuery('post');
    expect(screen.getByTestId('design-file-groups-blog/post.html').textContent).toContain(
      'Marketing',
    );
  });

  it('searches outside the active group instead of filtering inside it', () => {
    renderPanel({ groups: GROUPS, onSaveGroups: vi.fn(async () => true) });

    fireEvent.click(screen.getByTestId('design-files-mode-group'));
    fireEvent.click(screen.getByTestId('design-files-tab-group-g1'));
    expect(screen.queryByTestId('design-file-row-blog/post.html')).toBeNull();

    typeQuery('post');
    expect(screen.getByTestId('design-file-row-blog/post.html')).toBeTruthy();
    // The chip bar yields to the results, which span every group.
    expect(screen.queryByTestId('design-files-mode-group')).toBeNull();
  });

  it('renames a result in its own folder, not in currentDir', async () => {
    const renamed = file({ name: 'blog/post-2.html' });
    const onRenameFile = vi.fn(async () => renamed);
    const { container } = renderPanel({
      files: [file({ name: 'blog/post.html' })],
      onRenameFile,
    });

    typeQuery('post');
    fireEvent.click(screen.getByTestId('design-file-menu-blog/post.html'));

    const popover = screen.getByTestId('design-file-menu-popover');
    fireEvent.click(within(popover).getByRole('button', { name: 'Rename' }));

    const input = container.querySelector('.df-rename-input') as HTMLInputElement;
    expect(input.value).toBe('post.html');
    fireEvent.change(input, { target: { value: 'post-2.html' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() =>
      expect(onRenameFile).toHaveBeenCalledWith('blog/post.html', 'blog/post-2.html'),
    );
  });

  it('stays usable in a read-only viewer without selection controls', () => {
    renderPanel({ viewerOnly: true });

    typeQuery('landing');
    const card = screen.getByTestId('design-file-row-landing.html');
    expect(card).toBeTruthy();
    expect(within(card).queryByRole('checkbox')).toBeNull();
  });

  it('hides the bar when the project has no pages', () => {
    renderPanel({
      files: [file({ name: 'app.png' }), file({ name: 'styles.css' })],
    });
    expect(screen.queryByTestId('design-files-search')).toBeNull();
  });
});
