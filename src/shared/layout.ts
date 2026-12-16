import type { WorkspaceNode, WorkspacePane, WorkspaceSplit } from './contracts';

export function panes(node: WorkspaceNode): WorkspacePane[] {
  return node.kind === 'pane' ? [node] : [...panes(node.first), ...panes(node.second)];
}

export function changeNode(node: WorkspaceNode, id: string, change: (item: WorkspaceNode) => WorkspaceNode): WorkspaceNode {
  if (node.id === id) return change(node);
  if (node.kind === 'pane') return node;
  const first = changeNode(node.first, id, change);
  const second = changeNode(node.second, id, change);
  return first === node.first && second === node.second ? node : { ...node, first, second };
}

export function removePane(node: WorkspaceNode, id: string): WorkspaceNode | null {
  if (node.kind === 'pane') return node.id === id ? null : node;
  const first = removePane(node.first, id);
  const second = removePane(node.second, id);
  if (!first || !second) return first ?? second;
  return first === node.first && second === node.second ? node : { ...node, first, second };
}

export interface Rect { left: number; top: number; width: number; height: number }
export const whole: Rect = { left: 0, top: 0, width: 100, height: 100 };

export function layOut(node: WorkspaceNode) {
  const tiles: { pane: WorkspacePane; rect: Rect }[] = [];
  const dividers: { split: WorkspaceSplit; rect: Rect; position: number }[] = [];
  function visit(item: WorkspaceNode, rect: Rect) {
    if (item.kind === 'pane') { tiles.push({ pane: item, rect }); return; }
    const { left, top, width, height } = rect;
    const columns = item.axis === 'vertical';
    const offset = (columns ? width : height) * item.ratio;
    dividers.push({ split: item, rect, position: (columns ? left : top) + offset });
    visit(item.first, columns ? { ...rect, width: offset } : { ...rect, height: offset });
    visit(item.second, columns ? { ...rect, left: left + offset, width: width - offset }
      : { ...rect, top: top + offset, height: height - offset });
  }
  visit(node, whole);
  return { tiles, dividers };
}
