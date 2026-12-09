import { useCallback, useState } from 'react';
import { Subtask } from '../types';
import { buildSubtaskTree, HierarchicalSubtask } from '../utils/subtasks';

export interface ModalSubtaskNode {
  id?: number;
  tempId: string;
  title: string;
  description: string;
  is_done: boolean;
  children: ModalSubtaskNode[];
}

export interface SubtaskTreeStats {
  total: number;
  done: number;
}

const EMPTY_STATS: SubtaskTreeStats = { total: 0, done: 0 };

function updateTreeNodes(
  nodes: ModalSubtaskNode[],
  updater: (node: ModalSubtaskNode) => ModalSubtaskNode | null
): ModalSubtaskNode[] {
  let changed = false;
  const result: ModalSubtaskNode[] = [];

  for (const node of nodes) {
    const nextChildren =
      node.children.length > 0 ? updateTreeNodes(node.children, updater) : node.children;
    const candidate = nextChildren === node.children ? node : { ...node, children: nextChildren };
    const updated = updater(candidate);

    if (updated !== node) {
      changed = true;
    }
    if (updated) {
      result.push(updated);
    }
  }

  return changed ? result : nodes;
}

function countSubtasksRecursive(nodes: ModalSubtaskNode[]): SubtaskTreeStats {
  let total = 0;
  let done = 0;
  for (const n of nodes) {
    total += 1;
    if (n.is_done) done += 1;
    if (n.children.length > 0) {
      const sub = countSubtasksRecursive(n.children);
      total += sub.total;
      done += sub.done;
    }
  }
  return { total, done };
}

function resolveStats(prevStats: SubtaskTreeStats, nextTree: ModalSubtaskNode[]): SubtaskTreeStats {
  if (nextTree.length === 0) return EMPTY_STATS;
  const next = countSubtasksRecursive(nextTree);
  if (prevStats.total === next.total && prevStats.done === next.done) {
    return prevStats;
  }
  return next;
}

function mapFromHierarchical(nodes: HierarchicalSubtask[], depth = 0): ModalSubtaskNode[] {
  return nodes.map((n, idx) => ({
    id: n.id,
    tempId: `loaded-${n.id}-${idx}-${depth}`,
    title: n.title,
    description: n.description || '',
    is_done: !!n.is_done,
    children: depth < 3 && n.children ? mapFromHierarchical(n.children, depth + 1) : [],
  }));
}

function reorderSiblingsInTree(
  nodes: ModalSubtaskNode[],
  parentKey: string,
  draggedTempId: string,
  targetTempId: string,
  position: 'before' | 'after'
): ModalSubtaskNode[] {
  if (parentKey === 'root') {
    const fromIdx = nodes.findIndex((n) => n.tempId === draggedTempId);
    const toIdx = nodes.findIndex((n) => n.tempId === targetTempId);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return nodes;

    const copy = [...nodes];
    const [moved] = copy.splice(fromIdx, 1);
    const adjustedTargetIdx = copy.findIndex((n) => n.tempId === targetTempId);
    const insertIdx = position === 'after' ? adjustedTargetIdx + 1 : adjustedTargetIdx;
    copy.splice(insertIdx, 0, moved);
    return copy;
  }

  let changed = false;
  const nextNodes = nodes.map((node) => {
    if (node.tempId === parentKey) {
      const fromIdx = node.children.findIndex((c) => c.tempId === draggedTempId);
      const toIdx = node.children.findIndex((c) => c.tempId === targetTempId);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return node;

      const copy = [...node.children];
      const [moved] = copy.splice(fromIdx, 1);
      const adjustedTargetIdx = copy.findIndex((c) => c.tempId === targetTempId);
      const insertIdx = position === 'after' ? adjustedTargetIdx + 1 : adjustedTargetIdx;
      copy.splice(insertIdx, 0, moved);
      changed = true;
      return { ...node, children: copy };
    }

    if (node.children.length > 0) {
      const nextChildren = reorderSiblingsInTree(
        node.children,
        parentKey,
        draggedTempId,
        targetTempId,
        position
      );
      if (nextChildren !== node.children) {
        changed = true;
        return { ...node, children: nextChildren };
      }
    }
    return node;
  });

  return changed ? nextNodes : nodes;
}

export function useSubtaskTreeEditor() {
  const [state, setState] = useState<{
    tree: ModalSubtaskNode[];
    stats: SubtaskTreeStats;
  }>({
    tree: [],
    stats: EMPTY_STATS,
  });

  const initFromSubtasks = useCallback((rawSubtasks: Subtask[]) => {
    const tree = mapFromHierarchical(buildSubtaskTree(rawSubtasks || []));
    setState({
      tree,
      stats: resolveStats(EMPTY_STATS, tree),
    });
  }, []);

  const initDraftSubtasks = useCallback((titles: string[]) => {
    const now = Date.now();
    const nodes: ModalSubtaskNode[] = [];
    titles.forEach((rawTitle, idx) => {
      const clean = rawTitle.trim();
      if (!clean) return;
      nodes.push({
        tempId: `voice-${now}-${idx}`,
        title: clean,
        description: '',
        is_done: false,
        children: [],
      });
    });
    setState({
      tree: nodes,
      stats: resolveStats(EMPTY_STATS, nodes),
    });
  }, []);

  const resetTree = useCallback(() => {
    setState((prev) =>
      prev.tree.length === 0 && prev.stats === EMPTY_STATS
        ? prev
        : { tree: [], stats: EMPTY_STATS }
    );
  }, []);

  const addRootSubtask = useCallback((rawTitle: string): boolean => {
    const clean = rawTitle.trim();
    if (!clean) return false;
    setState((prev) => {
      const nextTree: ModalSubtaskNode[] = [
        ...prev.tree,
        {
          tempId: `temp-${Date.now()}-${Math.random()}`,
          title: clean,
          description: '',
          is_done: false,
          children: [],
        },
      ];
      return {
        tree: nextTree,
        stats: resolveStats(prev.stats, nextTree),
      };
    });
    return true;
  }, []);

  const addChildSubtask = useCallback((parentTempId: string, rawTitle: string): boolean => {
    const clean = rawTitle.trim();
    if (!clean) return false;
    const newChild: ModalSubtaskNode = {
      tempId: `temp-${Date.now()}-${Math.random()}`,
      title: clean,
      description: '',
      is_done: false,
      children: [],
    };
    setState((prev) => {
      const nextTree = updateTreeNodes(prev.tree, (node) =>
        node.tempId === parentTempId ? { ...node, children: [...node.children, newChild] } : node
      );
      if (nextTree === prev.tree) return prev;
      return {
        tree: nextTree,
        stats: resolveStats(prev.stats, nextTree),
      };
    });
    return true;
  }, []);

  const removeSubtask = useCallback((tempId: string) => {
    setState((prev) => {
      const nextTree = updateTreeNodes(prev.tree, (node) =>
        node.tempId === tempId ? null : node
      );
      if (nextTree === prev.tree) return prev;
      return {
        tree: nextTree,
        stats: resolveStats(prev.stats, nextTree),
      };
    });
  }, []);

  const toggleSubtask = useCallback((tempId: string) => {
    setState((prev) => {
      const nextTree = updateTreeNodes(prev.tree, (node) =>
        node.tempId === tempId ? { ...node, is_done: !node.is_done } : node
      );
      if (nextTree === prev.tree) return prev;
      return {
        tree: nextTree,
        stats: resolveStats(prev.stats, nextTree),
      };
    });
  }, []);

  const updateSubtaskTitle = useCallback((tempId: string, title: string) => {
    setState((prev) => {
      const nextTree = updateTreeNodes(prev.tree, (node) =>
        node.tempId === tempId && node.title !== title ? { ...node, title } : node
      );
      if (nextTree === prev.tree) return prev;
      return {
        tree: nextTree,
        stats: prev.stats,
      };
    });
  }, []);

  const updateSubtaskDescription = useCallback((tempId: string, description: string) => {
    setState((prev) => {
      const nextTree = updateTreeNodes(prev.tree, (node) =>
        node.tempId === tempId && node.description !== description
          ? { ...node, description }
          : node
      );
      if (nextTree === prev.tree) return prev;
      return {
        tree: nextTree,
        stats: prev.stats,
      };
    });
  }, []);

  const reorderSiblings = useCallback(
    (
      parentKey: string,
      draggedTempId: string,
      targetTempId: string,
      position: 'before' | 'after'
    ) => {
      setState((prev) => {
        const nextTree = reorderSiblingsInTree(
          prev.tree,
          parentKey,
          draggedTempId,
          targetTempId,
          position
        );
        if (nextTree === prev.tree) return prev;
        return {
          tree: nextTree,
          stats: prev.stats,
        };
      });
    },
    []
  );

  const flattenForSubmit = useCallback(() => {
    const formattedSubtasks: any[] = [];
    let pos = 1;
    const flatten = (
      nodes: ModalSubtaskNode[],
      parentDbId: number | null,
      parentTempId: string | null
    ) => {
      for (const node of nodes) {
        if (!node.title.trim()) continue;
        formattedSubtasks.push({
          id: node.id,
          temp_id: node.tempId,
          parent_id: parentDbId,
          parent_temp_id: parentDbId ? null : parentTempId,
          title: node.title.trim(),
          description: node.description.trim() || null,
          is_done: node.is_done ? 1 : 0,
          position: pos++,
        });
        if (node.children.length > 0) {
          flatten(node.children, node.id || null, node.id ? null : node.tempId);
        }
      }
    };
    flatten(state.tree, null, null);
    return formattedSubtasks;
  }, [state.tree]);

  return {
    subtaskTree: state.tree,
    stats: state.stats,
    initFromSubtasks,
    initDraftSubtasks,
    resetTree,
    addRootSubtask,
    addChildSubtask,
    removeSubtask,
    toggleSubtask,
    updateSubtaskTitle,
    updateSubtaskDescription,
    reorderSiblings,
    flattenForSubmit,
  };
}
