import { invoke } from "@tauri-apps/api/core";

export interface PenDevice {
  name: string;
  vendor: string | null;
  product: string | null;
  instance: string;
  kind: string;
}

export interface PenScanResult {
  /** 是否跑在真正的桌面壳里（浏览器预览里没有原生命令） */
  native: boolean;
  devices: PenDevice[];
  error?: string;
}

/**
 * 扫描系统里的数位板。
 *
 * 走的是 Rust `pen_scan`（Windows 读 HID 注册表；mac / linux 暂时返回空）。
 * 浏览器预览（vite dev 直接开页面）没有 tauri 运行时，这里要明确降级成
 * `native:false`，不能假装「没插板」—— 那会让人以为板子坏了。
 */
export async function scanPenDevices(): Promise<PenScanResult> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return { native: false, devices: [] };
  }
  try {
    const devices = await invoke<PenDevice[]>("pen_scan");
    return { native: true, devices };
  } catch (err) {
    return { native: true, devices: [], error: String(err) };
  }
}

export interface WintabInfo {
  available: boolean;
  device: string | null;
  pressureMax: number | null;
  tilt: boolean;
  error: string | null;
}

/**
 * 问 Wintab 驱动「有没有设备、多少级压力、有没有倾斜」。
 *
 * 这是「适配所有数位板」的第二条腿：HID 列表能说明插了什么，Wintab 才能
 * 说明驱动有没有把它交出来。两者都空，才是真没板。
 */
export async function probeWintab(): Promise<WintabInfo> {
  const empty: WintabInfo = { available: false, device: null, pressureMax: null, tilt: false, error: null };
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return { ...empty, error: "浏览器预览没有原生命令" };
  }
  try {
    return await invoke<WintabInfo>("wintab_probe");
  } catch (err) {
    return { ...empty, error: String(err) };
  }
}
