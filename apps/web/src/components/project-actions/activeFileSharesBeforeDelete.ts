import type { WorkspaceCollabContext } from '@open-design/contracts';
import { currentWorkspaceAccountGeneration, workspaceProjectHeaders } from '../../collab/workspace-identity';
import { isProjectShareHistory } from '../share/useProjectShareHistory';

/** Read only the exact HTML files targeted by a destructive file operation.
 * With a workspace identity, unknown/unauthorized responses must never be
 * presented as zero active links. A local-only install has no identity and the
 * daemon answers 409 workspaceIdentityRequired for /share-state; publishing
 * requires that identity, so no cloud share can exist on these files. Read them
 * as zero active shares instead of blocking the delete forever. The daemon
 * still owns the final stop-before-delete authorization. */
export async function activeFileSharesBeforeDelete(
  projectId: string,
  filePaths: readonly string[],
  context: WorkspaceCollabContext | null | undefined,
): Promise<number | null> {
  const htmlPaths = new Set(filePaths.filter(path => /\.html?$/i.test(path)));
  if (htmlPaths.size === 0) return null;
  if (!context) return 0;
  const generation = currentWorkspaceAccountGeneration();
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/share-state`, {
    cache: 'no-store', headers: workspaceProjectHeaders(context),
  });
  const history: unknown = response.ok ? await response.json() : null;
  if (generation !== currentWorkspaceAccountGeneration() || !isProjectShareHistory(history, projectId)) {
    throw new Error('share-state unavailable or account changed');
  }
  return history.publications.filter(row => row.status === 'active' && htmlPaths.has(row.sourceFilePath)).length;
}
