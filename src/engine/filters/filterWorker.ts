/**
 * 滤镜 CPU 活的后台线程。
 *
 * 4K 图层一次滤镜要扫几千万像素；放在主线程里点「确定」会把界面钉死一两秒。
 * 这里只接收像素与参数，跑完把结果 buffer 转移回来；选区混合、落画布仍由
 * 主线程完成（那两步是内存拷贝，不是算法热点）。
 */
import { filterDef } from "./defs";

interface Job {
  id: number;
  filter: string;
  params: Record<string, number>;
  data: ArrayBuffer;
  width: number;
  height: number;
}

/** TS 的 DOM lib 把 self 当 Window；Worker 里实际是 DedicatedWorkerGlobalScope。 */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<Job>) => void) | null;
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
};

scope.onmessage = (e: MessageEvent<Job>) => {
  const { id, filter, params, data, width, height } = e.data;
  try {
    const def = filterDef(filter);
    if (!def) {
      scope.postMessage({ id, ok: false, error: "unknown-filter" });
      return;
    }
    const src = { data: new Uint8ClampedArray(data), width, height };
    const out = def.apply(src, params);
    scope.postMessage(
      { id, ok: true, data: out.data.buffer, width: out.width, height: out.height },
      [out.data.buffer],
    );
  } catch (err) {
    scope.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
