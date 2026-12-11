/**
 * 「选取主体」后台线程：把整张图的 RGBA 拷进来，算完把 0/1 命中表传回去。
 *
 * 放在 Worker 里跑的原因：显著性 + 图割是纯 CPU 的像素运算，低配机上在主线跑
 * 会把界面冻住几十秒；丢进 Worker 后窗口照常能拖能点，算完再落选区。
 */
import { subjectSaliencyHit } from "./subject";

const post = (self as unknown as { postMessage: (msg: unknown, transfer?: Transferable[]) => void }).postMessage.bind(self);

self.addEventListener("message", (ev: Event) => {
  const { data, w, h } = (ev as MessageEvent).data as { data: Uint8ClampedArray; w: number; h: number };
  let hit: Uint8Array | null = null;
  try {
    hit = subjectSaliencyHit(data, w, h);
  } catch {
    hit = null;
  }
  if (hit) post({ hit }, [hit.buffer]);
  else post({ hit: null });
});
