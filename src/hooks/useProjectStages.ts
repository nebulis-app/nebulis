import { useQuery } from '@tanstack/react-query';
import { getBoard, type BoardProject } from '../lib/api/board';
import { PROJECTS_QUERY_KEY } from '../lib/api/projects';

/**
 * Each project's place on the board, by id. The board is the project's state: the Projects list and a project's
 * page show the same column the Board tab does, from the same query.
 */
export function useProjectStages(): Map<string, BoardProject> | undefined {
  const board = useQuery({ queryKey: [...PROJECTS_QUERY_KEY, 'board'], queryFn: getBoard });
  if (!board.data) return undefined;
  return new Map(board.data.projects.map(p => [p.id, p]));
}
