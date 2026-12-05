export interface FlowLayoutEntry {
  id: string;
  height: number;
}

interface LayoutNode {
  id: string;
  rank: number;
  height: number;
  totalHeight: number;
  count: number;
  avlHeight: number;
  parent: LayoutNode | null;
  left: LayoutNode | null;
  right: LayoutNode | null;
}

export interface PlacedFlowEntry extends FlowLayoutEntry {
  y: number;
}

/**
 * Augmented AVL tree over the flattened flow block order. Height updates are
 * O(log n); structural changes rebuild the balanced tree from the new order.
 */
export class FlowLayoutIndex {
  private root: LayoutNode | null = null;
  private byId = new Map<string, LayoutNode>();
  private ordered: FlowLayoutEntry[] = [];

  constructor(entries: FlowLayoutEntry[] = []) {
    this.rebuild(entries);
  }

  rebuild(entries: FlowLayoutEntry[]): void {
    this.ordered = entries.map((entry) => ({ id: entry.id, height: Math.max(0, entry.height) }));
    this.byId.clear();
    this.root = this.buildBalanced(0, this.ordered.length - 1, null);
  }

  get totalHeight(): number {
    return this.root?.totalHeight ?? 0;
  }

  get count(): number {
    return this.root?.count ?? 0;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  getHeight(id: string): number | undefined {
    return this.byId.get(id)?.height;
  }

  getY(id: string): number | undefined {
    const target = this.byId.get(id);
    if (!target) return undefined;
    let cursor: LayoutNode | null = this.root;
    let offset = 0;
    while (cursor) {
      if (cursor === target) return offset + (cursor.left?.totalHeight ?? 0);
      if (target.rank < cursor.rank) {
        cursor = cursor.left;
      } else {
        offset += (cursor.left?.totalHeight ?? 0) + cursor.height;
        cursor = cursor.right;
      }
    }
    return undefined;
  }

  updateHeight(id: string, height: number): boolean {
    const node = this.byId.get(id);
    if (!node) return false;
    const next = Math.max(0, height);
    if (node.height === next) return false;
    node.height = next;
    this.refresh(node);
    return true;
  }

  placed(): PlacedFlowEntry[] {
    const result: PlacedFlowEntry[] = [];
    this.collect(this.root, 0, result);
    return result;
  }

  /**
   * Collects entries whose vertical span intersects [startY, endY] into
   * `out`, reusing both the array and its entry objects so a scroll frame
   * performs no allocation. The caller owns `out` and must read it before
   * the next call.
   */
  visibleRangeInto(startY: number, endY: number, out: PlacedFlowEntry[]): PlacedFlowEntry[] {
    if (startY > endY) {
      out.length = 0;
      return out;
    }
    let fillIndex = 0;
    const visit = (node: LayoutNode | null, y: number) => {
      if (!node) return;
      const leftHeight = node.left?.totalHeight ?? 0;
      const nodeStart = y + leftHeight;
      const nodeEnd = nodeStart + node.height;
      // The left subtree ends before the viewport: only the right side can
      // still intersect. Without this branch a scroll near the bottom walks
      // every node above it.
      if (nodeEnd < startY) {
        visit(node.right, nodeEnd);
        return;
      }
      if (nodeStart > endY) {
        visit(node.left, y);
        return;
      }
      visit(node.left, y);
      if (nodeEnd >= startY) {
        let entry = out[fillIndex];
        if (!entry) {
          out.push({ id: node.id, height: node.height, y: nodeStart });
        } else {
          entry.id = node.id;
          entry.height = node.height;
          entry.y = nodeStart;
        }
        fillIndex += 1;
      }
      if (nodeEnd <= endY) visit(node.right, nodeEnd);
    };
    visit(this.root, 0);
    out.length = fillIndex;
    return out;
  }

  visibleRange(startY: number, endY: number): PlacedFlowEntry[] {
    const result: PlacedFlowEntry[] = [];
    if (startY > endY) return result;
    const visit = (node: LayoutNode | null, y: number) => {
      if (!node) return;
      const leftHeight = node.left?.totalHeight ?? 0;
      const nodeStart = y + leftHeight;
      const nodeEnd = nodeStart + node.height;
      // The left subtree ends before the viewport: only the right side can
      // still intersect. Without this branch a scroll near the bottom walks
      // every node above it.
      if (nodeEnd < startY) {
        visit(node.right, nodeEnd);
        return;
      }
      if (nodeStart > endY) {
        visit(node.left, y);
        return;
      }
      visit(node.left, y);
      if (nodeEnd >= startY) {
        result.push({ id: node.id, height: node.height, y: nodeStart });
      }
      if (nodeEnd <= endY) visit(node.right, nodeEnd);
    };
    visit(this.root, 0);
    return result;
  }

  entryAt(y: number): PlacedFlowEntry | null {
    let cursor = this.root;
    let offset = 0;
    while (cursor) {
      const leftHeight = cursor.left?.totalHeight ?? 0;
      const start = offset + leftHeight;
      if (y < start) {
        cursor = cursor.left;
        continue;
      }
      const end = start + cursor.height;
      if (y < end) return { id: cursor.id, height: cursor.height, y: start };
      offset = end;
      cursor = cursor.right;
    }
    return null;
  }

  insert(index: number, entry: FlowLayoutEntry): void {
    const next = this.ordered.slice();
    next.splice(Math.max(0, Math.min(index, next.length)), 0, {
      id: entry.id,
      height: Math.max(0, entry.height),
    });
    this.rebuild(next);
  }

  remove(id: string): boolean {
    const next = this.ordered.filter((entry) => entry.id !== id);
    if (next.length === this.ordered.length) return false;
    this.rebuild(next);
    return true;
  }

  move(id: string, toIndex: number): boolean {
    const index = this.ordered.findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    const next = this.ordered.slice();
    const [entry] = next.splice(index, 1);
    next.splice(Math.max(0, Math.min(toIndex, next.length)), 0, entry);
    this.rebuild(next);
    return true;
  }

  private collect(node: LayoutNode | null, y: number, result: PlacedFlowEntry[]): void {
    if (!node) return;
    this.collect(node.left, y, result);
    const leftHeight = node.left?.totalHeight ?? 0;
    result.push({ id: node.id, height: node.height, y: y + leftHeight });
    this.collect(node.right, y + leftHeight + node.height, result);
  }

  private buildBalanced(start: number, end: number, parent: LayoutNode | null): LayoutNode | null {
    if (start > end) return null;
    const mid = Math.floor((start + end) / 2);
    const entry = this.ordered[mid];
    const node: LayoutNode = {
      id: entry.id,
      rank: mid,
      height: entry.height,
      totalHeight: 0,
      count: 0,
      avlHeight: 1,
      parent,
      left: null,
      right: null,
    };
    node.left = this.buildBalanced(start, mid - 1, node);
    node.right = this.buildBalanced(mid + 1, end, node);
    this.updateAggregates(node);
    this.byId.set(node.id, node);
    return node;
  }

  private updateAggregates(node: LayoutNode): void {
    node.totalHeight = (node.left?.totalHeight ?? 0) + node.height + (node.right?.totalHeight ?? 0);
    node.count = (node.left?.count ?? 0) + 1 + (node.right?.count ?? 0);
    node.avlHeight = 1 + Math.max(node.left?.avlHeight ?? 0, node.right?.avlHeight ?? 0);
  }

  private refresh(node: LayoutNode): void {
    let cursor: LayoutNode | null = node;
    while (cursor) {
      this.updateAggregates(cursor);
      cursor = cursor.parent;
    }
  }
}
