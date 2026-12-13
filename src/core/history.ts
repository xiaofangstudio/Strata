/**
 * 历史栈（撤销 / 重做）。
 *
 * M1 用整体快照：实现直白、绝不会出现「状态漂移」。代价是每步都要拷一份
 * 画布内存，所以步数按文档体量折算上限，并且笔画这类连续操作在抬笔时才
 * 提交一步（拖拽过程中不压栈）。
 *
 * 立项规划书 §6.3 提到的「大操作走引用 + 差异」属于 M2 的分块渲染改造，
 * 届时换成瓦片级差异快照，上层调用方式不变。
 */
import { dupLayer, type StrataLayer } from "./layer";
import type { StrataDoc } from "./document";
import { cloneSelection } from "./selection";

export interface HistoryEntry {
  /** 这一步做了什么，给撤销提示用 */
  label: string;
  /**
   * 图层快照。
   *
   * `null` = 这一步只改了选区 / 参考线 / 切片等非像素状态，像素原封不动。
   * 回填时保留当前图层，不去拷贝一份 4K 画布 —— 选区、标尺、切片的撤销
   * 不再为整份文档复制几十 MB 像素，低配机也不会因为一次选区改动画布而卡。
   */
  layers: StrataLayer[] | null;
  activeLayerId: string;
  width: number;
  height: number;
  /**
   * 当时的选区（无选区为 null）。
   *
   * 选区也进撤销栈：PS 里撤销会连选区一起还原，否则「取消选区」之后
   * 再撤销上一步填充，就会出现「填充回来了但没框」的错位感。
   */
  selection: HTMLCanvasElement | null;
}

/** 快照当前文档状态。`layersUnchanged` 时只存选区/元信息，不复制图层像素。 */
export function captureDoc(doc: StrataDoc, label: string, layersUnchanged = false): HistoryEntry {
  return {
    label,
    layers: layersUnchanged ? null : doc.layers.map(dupLayer),
    activeLayerId: doc.activeLayerId,
    width: doc.width,
    height: doc.height,
    selection: doc.selection ? cloneSelection(doc.selection) : null,
  };
}

/**
 * 把快照回填成一份新文档。
 *
 * 回填时会再拷一次像素：否则后续编辑会就地改到快照里的画布，
 * 历史步之间互相污染。
 */
export function applyEntry(doc: StrataDoc, entry: HistoryEntry): StrataDoc {
  // layers === null：这一步没动像素，保留当前图层，只还原选区等状态。
  const layers = entry.layers ? entry.layers.map(dupLayer) : doc.layers;
  const alive = layers.some((l) => l.id === entry.activeLayerId);
  return {
    ...doc,
    width: entry.width,
    height: entry.height,
    layers,
    activeLayerId: alive ? entry.activeLayerId : (layers[layers.length - 1]?.id ?? ""),
    selection: entry.selection ? cloneSelection(entry.selection) : null,
    dirty: true,
  };
}

/**
 * 历史快照的内存预算按机器内存自动收：
 * 4GB 机器给 192MB、8GB 给 384MB，再高才给 640MB。
 * 快照是全量像素，低配机如果按 640MB 存，浏览器一换页整机就假死。
 */
function defaultHistoryBudget(): number {
  const mem =
    typeof navigator === "undefined"
      ? 8
      : (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  if (mem <= 4) return 192 * 1024 * 1024;
  if (mem <= 8) return 384 * 1024 * 1024;
  return 640 * 1024 * 1024;
}

export class History {
  private entries: HistoryEntry[] = [];
  private cursor = -1;

  /**
   * @param limit       最多保留多少步（用户偏好）
   * @param budgetBytes 这些快照合计最多占多少内存
   *
   * 为什么要有内存预算：快照是整份文件的全量像素拷贝，一张 24MP 的文档
   * 光一层就 96MB，几十步轻松吃掉几个 GB —— 浏览器一旦开始换页，
   * 表现出来不是"慢"，而是"整台机器像卡死了"，连拖动都不跟手。
   * 所以按体量把老快照挤掉，宁可少几步撤销，也不能把内存撑爆。
   */
  constructor(
    private readonly limit = 40,
    private readonly budgetBytes = defaultHistoryBudget(),
  ) {}

  /** 用文档的初始状态开栈。 */
  reset(entry: HistoryEntry): void {
    this.entries = [entry];
    this.cursor = 0;
  }

  /** 提交一步。会丢弃当前位置之后的重做分支。 */
  commit(entry: HistoryEntry): void {
    this.entries.splice(this.cursor + 1);
    this.entries.push(entry);
    this.cursor = this.entries.length - 1;
    this.trim();
  }

  /** 一步快照大约占多少字节（画布像素 + 蒙版 + 选区）。 */
  private entryBytes(e: HistoryEntry): number {
    let n = 0;
    for (const l of e.layers ?? []) {
      if (l.surface) n += l.surface.width * l.surface.height * 4;
      if (l.mask) n += l.mask.width * l.mask.height * 4;
    }
    if (e.selection) n += e.selection.width * e.selection.height * 4;
    return n;
  }

  /** 超步数或超内存都从最老的一步开始丢。 */
  private trim(): void {
    while (this.entries.length > this.limit) {
      this.entries.shift();
      this.cursor -= 1;
    }
    let total = 0;
    for (const e of this.entries) total += this.entryBytes(e);
    // 至少留两步（当前 + 上一步），否则等于没有撤销
    while (total > this.budgetBytes && this.entries.length > 2) {
      const gone = this.entries.shift();
      if (!gone) break;
      total -= this.entryBytes(gone);
      this.cursor -= 1;
    }
    if (this.cursor < 0) this.cursor = 0;
  }

  undo(): HistoryEntry | null {
    if (this.cursor <= 0) return null;
    this.cursor -= 1;
    return this.entries[this.cursor];
  }

  redo(): HistoryEntry | null {
    if (this.cursor >= this.entries.length - 1) return null;
    this.cursor += 1;
    return this.entries[this.cursor];
  }

  get canUndo(): boolean {
    return this.cursor > 0;
  }

  get canRedo(): boolean {
    return this.cursor < this.entries.length - 1;
  }

  /** 当前所处步骤名，用于状态栏与提示。 */
  get currentLabel(): string {
    return this.entries[this.cursor]?.label ?? "";
  }

  /** 一共压了多少步（含最开始那一步「打开」）。 */
  get size(): number {
    return this.entries.length;
  }

  /** 当前停在第几步（下标从 0 起，等于 size - 1 表示在最新一步）。 */
  get index(): number {
    return this.cursor;
  }

  /** 全部步骤名，从最早到最新 —— 历史面板照着它列。 */
  labels(): string[] {
    return this.entries.map((e) => e.label);
  }

  /**
   * 直接跳到某一步（历史面板点击用）。
   *
   * 越界、或者点的就是当前这一步，都返回 null，调用方据此跳过重绘 ——
   * 与 undo/redo 不同，这个方法不认方向，只认落点。
   */
  jumpTo(index: number): HistoryEntry | null {
    if (index < 0 || index >= this.entries.length) return null;
    if (index === this.cursor) return null;
    this.cursor = index;
    return this.entries[index];
  }

  /**
   * 只读地看一眼某一步的快照，**不移动游标**。
   * 「编辑 > 渐隐」要拿上一步当作混合底图，用 jumpTo 会把历史游标挪走。
   */
  peek(index: number): HistoryEntry | null {
    if (index < 0 || index >= this.entries.length) return null;
    return this.entries[index];
  }

  /** 清空（关闭文档时释放画布内存）。 */
  clear(): void {
    this.entries = [];
    this.cursor = -1;
  }

  /**
   * 当前栈里所有快照合计占多少字节（状态栏「内存」要用真实值）。
   *
   * 只在被问到的时候算一遍 —— 步数最多几十步，遍历成本可以忽略，
   * 比在 commit/trim 里维护一个累计数省心，也不会因为漏改一处就长期算错。
   */
  get bytes(): number {
    let n = 0;
    for (const e of this.entries) n += this.entryBytes(e);
    return n;
  }
}
