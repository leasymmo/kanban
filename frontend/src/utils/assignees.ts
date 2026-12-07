import { Task, TaskAssignee, User } from '../types';

/**
 * Normalise et déduplique une liste ordonnée d'identifiants d'associés positifs.
 */
export function normalizeAssigneeIds(ids: (number | null | undefined)[] | null | undefined): number[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const raw of ids) {
    const id = typeof raw === 'number' ? raw : Number(raw);
    if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Construit les objets TaskAssignee à partir d'une liste d'IDs et du référentiel users.
 */
export function buildAssigneesFromIds(
  ids: (number | null | undefined)[] | null | undefined,
  users: User[]
): TaskAssignee[] {
  const cleanIds = normalizeAssigneeIds(ids);
  if (cleanIds.length === 0) return [];
  const byId = new Map(users.map((u) => [u.id, u]));
  const result: TaskAssignee[] = [];
  for (const uid of cleanIds) {
    const u = byId.get(uid);
    if (u) {
      result.push({
        id: u.id,
        name: u.name,
        initials: u.initials,
        avatar_color: u.avatar_color,
        avatar_url: u.avatar_url ?? null,
      });
    }
  }
  return result;
}

/**
 * Retourne les identifiants des associés responsables d'une tâche (ordre conservé, rétrocompatible single assigned_to).
 */
export function getTaskAssigneeIds(
  task: Pick<Task, 'assigned_to' | 'assigned_to_ids' | 'assignees'> | null | undefined
): number[] {
  if (!task) return [];
  if (Array.isArray(task.assigned_to_ids)) {
    return normalizeAssigneeIds(task.assigned_to_ids);
  }
  if (Array.isArray(task.assignees)) {
    return normalizeAssigneeIds(task.assignees.map((a) => a.id));
  }
  return task.assigned_to != null && task.assigned_to > 0 ? [task.assigned_to] : [];
}

/**
 * Retourne la liste complète des objets TaskAssignee d'une tâche (avec repli sur users ou champs legacy).
 */
export function getTaskAssignees(
  task: Pick<
    Task,
    | 'assigned_to'
    | 'assigned_to_ids'
    | 'assignees'
    | 'assigned_to_name'
    | 'assigned_to_initials'
    | 'assigned_to_color'
    | 'assigned_to_avatar_url'
  > | null | undefined,
  users: User[] = []
): TaskAssignee[] {
  if (!task) return [];
  if (Array.isArray(task.assignees)) {
    return task.assignees;
  }
  if (Array.isArray(task.assigned_to_ids)) {
    return buildAssigneesFromIds(task.assigned_to_ids, users);
  }
  if (task.assigned_to != null && task.assigned_to > 0) {
    const matched = users.find((u) => u.id === task.assigned_to);
    if (matched) {
      return [
        {
          id: matched.id,
          name: matched.name,
          initials: matched.initials,
          avatar_color: matched.avatar_color,
          avatar_url: matched.avatar_url ?? null,
        },
      ];
    }
    if (task.assigned_to_name) {
      return [
        {
          id: task.assigned_to,
          name: task.assigned_to_name,
          initials: task.assigned_to_initials || task.assigned_to_name.slice(0, 2).toUpperCase(),
          avatar_color: task.assigned_to_color || '#2D6A4F',
          avatar_url: task.assigned_to_avatar_url ?? null,
        },
      ];
    }
  }
  return [];
}

/**
 * Formate un libellé concis pour l'affichage texte des responsables (liste, tooltip, etc.).
 */
export function formatAssigneesSummary(assignees: Pick<TaskAssignee, 'name'>[]): string {
  if (assignees.length === 0) return 'À attribuer';
  if (assignees.length === 1) return assignees[0].name;
  const firstNames = assignees.map((a) => a.name.split(' ')[0]);
  if (firstNames.length === 2) return `${firstNames[0]}, ${firstNames[1]}`;
  return `${firstNames[0]} +${firstNames.length - 1}`;
}
