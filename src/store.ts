import { Nests, Project, Sequence, Track, isLocked, newProject, normalizeProject } from './model';

export type Tool = 'select' | 'razor' | 'ripple' | 'roll' | 'slip';
export type StoreEvent = 'change' | 'selection' | 'tool' | 'project' | 'dirty';

const HISTORY_LIMIT = 200;

class Store {
  project: Project = newProject();
  /** File the project was loaded from or last saved to. */
  path: string | null = null;
  dirty = false;
  selection = new Set<string>();
  tool: Tool = 'select';

  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private pending: string | null = null;
  private listeners = new Map<StoreEvent, Set<() => void>>();

  /** Ids of the nested sequences that are open, outermost first. */
  private opened: string[] = [];

  /** The main sequence. */
  get root(): Sequence {
    return this.project.seq;
  }

  get nests(): Nests {
    return this.root.nests ?? {};
  }

  /** The sequence being edited: the main one, or the nested one that is open. */
  get seq(): Sequence {
    const nests = this.nests;
    while (this.opened.length && !nests[this.opened[this.opened.length - 1]]) this.opened.pop();
    return this.opened.length ? nests[this.opened[this.opened.length - 1]] : this.root;
  }

  /** The open sequence together with the nested ones it may show, for drawing and exporting. */
  get view(): Sequence {
    const seq = this.seq;
    return seq === this.root ? seq : { ...seq, nests: this.root.nests };
  }

  get openNests(): readonly string[] {
    void this.seq;
    return this.opened;
  }

  /** Opens a nested sequence for editing. */
  enter(id: string): boolean {
    if (!this.nests[id] || this.opened.includes(id)) return false;
    this.commit();
    this.opened.push(id);
    this.switched();
    return true;
  }

  /** Goes back to the sequence the open one is nested in. */
  leave(): boolean {
    if (!this.openNests.length) return false;
    this.commit();
    this.opened.pop();
    this.switched();
    return true;
  }

  private switched(): void {
    this.selection.clear();
    this.emit('project');
    this.emit('change');
    this.emit('selection');
  }

  on(event: StoreEvent, fn: () => void): void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
  }

  emit(event: StoreEvent): void {
    this.listeners.get(event)?.forEach((fn) => fn());
  }

  /** Runs one undoable edit. */
  edit(fn: (s: Sequence, root: Sequence) => void): void {
    this.commit();
    const before = JSON.stringify(this.root);
    fn(this.seq, this.root);
    this.finish(before);
  }

  /** Starts a drag: every preview() call re-applies the edit to the state saved here. */
  begin(): void {
    this.pending = JSON.stringify(this.root);
  }

  get previewing(): boolean {
    return this.pending !== null;
  }

  preview(fn: (s: Sequence) => void): void {
    if (this.pending === null) return;
    this.project.seq = JSON.parse(this.pending);
    fn(this.seq);
    this.emit('change');
  }

  commit(): void {
    if (this.pending === null) return;
    const before = this.pending;
    this.pending = null;
    this.finish(before);
  }

  cancel(): void {
    if (this.pending === null) return;
    this.project.seq = JSON.parse(this.pending);
    this.pending = null;
    this.emit('change');
  }

  private finish(before: string): void {
    if (JSON.stringify(this.root) === before) return;
    this.undoStack.push(before);
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.touch();
    this.pruneSelection();
    this.emit('change');
  }

  /** Shows tracks as thin rows, or in full again. Not an undo step. */
  collapse(tracks: Track[], collapsed: boolean): void {
    this.commit();
    for (const t of tracks) t.collapsed = collapsed;
    this.touch();
    this.emit('change');
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    this.step(this.undoStack, this.redoStack);
  }

  redo(): void {
    this.step(this.redoStack, this.undoStack);
  }

  private step(from: string[], to: string[]): void {
    const state = from.pop();
    if (state === undefined) return;
    to.push(JSON.stringify(this.root));
    // Which tracks are collapsed is how the user looks at the project, not an edit to take back.
    const collapsed = new Map([this.root, ...Object.values(this.nests)].flatMap((s) => s.tracks.map((t) => [t.id, t.collapsed])));
    this.project.seq = JSON.parse(state);
    for (const s of [this.root, ...Object.values(this.nests)]) for (const t of s.tracks) if (collapsed.has(t.id)) t.collapsed = collapsed.get(t.id);
    this.touch();
    this.pruneSelection();
    this.emit('change');
  }

  touch(): void {
    if (!this.dirty) {
      this.dirty = true;
      this.emit('dirty');
    }
  }

  markSaved(path: string | null): void {
    this.path = path;
    this.dirty = false;
    this.emit('dirty');
  }

  load(project: Project, path: string | null): void {
    this.project = normalizeProject(project);
    this.opened = [];
    this.path = path;
    this.dirty = false;
    this.undoStack = [];
    this.redoStack = [];
    this.pending = null;
    this.selection.clear();
    this.emit('project');
    this.emit('change');
    this.emit('selection');
    this.emit('dirty');
  }

  select(ids: Iterable<string>, add = false): void {
    if (!add) this.selection.clear();
    for (const id of ids) this.selection.add(id);
    this.emit('selection');
  }

  toggle(ids: Iterable<string>): void {
    const list = [...ids];
    const all = list.every((id) => this.selection.has(id));
    for (const id of list) {
      if (all) this.selection.delete(id);
      else this.selection.add(id);
    }
    this.emit('selection');
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    this.emit('tool');
  }

  private pruneSelection(): void {
    const alive = new Set(this.seq.clips.filter((c) => !isLocked(this.seq, c.track)).map((c) => c.id));
    let changed = false;
    for (const id of [...this.selection]) {
      if (!alive.has(id)) {
        this.selection.delete(id);
        changed = true;
      }
    }
    if (changed) this.emit('selection');
  }
}

export const store = new Store();
