import RBush from "rbush";
import type { Bounds, Matrix2D } from "./geometry.js";

export interface CanvasIndexEntry extends Bounds {
  id: string;
  z: number;
  parentId: string | null;
  world: Matrix2D;
  width: number;
  height: number;
  transformId: string;
}

export class CanvasSceneIndex {
  private readonly tree = new RBush<CanvasIndexEntry>();
  private readonly byId = new Map<string, CanvasIndexEntry>();

  clear(): void {
    this.tree.clear();
    this.byId.clear();
  }

  insert(entry: CanvasIndexEntry): void {
    this.remove(entry.id);
    this.tree.insert(entry);
    this.byId.set(entry.id, entry);
  }

  update(entry: CanvasIndexEntry): void {
    this.insert(entry);
  }

  remove(id: string): boolean {
    const existing = this.byId.get(id);
    if (!existing) return false;
    this.tree.remove(existing);
    this.byId.delete(id);
    return true;
  }

  get(id: string): CanvasIndexEntry | undefined {
    return this.byId.get(id);
  }

  search(bounds: Bounds): CanvasIndexEntry[] {
    const entries = this.tree.search({
      minX: bounds.minX,
      minY: bounds.minY,
      maxX: bounds.maxX,
      maxY: bounds.maxY,
    });
    return entries.sort((left, right) => right.z - left.z);
  }
}
