/**
 * 笔杆按键 / 橡皮端的动作映射。
 *
 * 数位板在 WebView 里报事件时，笔杆侧键一般是 `button = 5`（部分驱动报 2），
 * 橡皮端有的驱动报 `button = 5` + `buttonType = "eraser"`，有的干脆报成普通笔。
 * PS / Krita / CSP 都允许用户自己指定「侧键 = 橡皮 / 吸管 / 右键菜单」，
 * 因为不同牌子的板子驱动行为差别很大，写死一定有人用不了。
 *
 * 这里只做「读设置 + 判定动作」，真正的动作由 EditorShell 执行。
 */

export type PenBarrelAction = "eraser" | "eyedropper" | "menu" | "none";

export interface PenButtonConfig {
  /** 笔杆下键（离笔尖近的那个） */
  barrel: PenBarrelAction;
  /** 笔杆上键 */
  barrel2: PenBarrelAction;
  /** 笔尾橡皮端 */
  eraserTip: PenBarrelAction;
}

export const PEN_BUTTONS_KEY = "strata.pen.buttons";

export const PEN_BUTTON_DEFAULTS: PenButtonConfig = {
  barrel: "eraser",
  barrel2: "eyedropper",
  eraserTip: "eraser",
};

export const PEN_ACTION_LABELS: { value: PenBarrelAction; label: string }[] = [
  { value: "eraser", label: "切橡皮" },
  { value: "eyedropper", label: "吸管取色" },
  { value: "menu", label: "右键菜单" },
  { value: "none", label: "不响应" },
];

let cached: PenButtonConfig | null = null;

export function readPenButtons(): PenButtonConfig {
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(PEN_BUTTONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PenButtonConfig>;
      cached = {
        barrel: parsed.barrel ?? PEN_BUTTON_DEFAULTS.barrel,
        barrel2: parsed.barrel2 ?? PEN_BUTTON_DEFAULTS.barrel2,
        eraserTip: parsed.eraserTip ?? PEN_BUTTON_DEFAULTS.eraserTip,
      };
      return cached;
    }
  } catch {
    /* 坏数据回落默认 */
  }
  cached = { ...PEN_BUTTON_DEFAULTS };
  return cached;
}

export function writePenButtons(next: PenButtonConfig): PenButtonConfig {
  cached = { ...next };
  try {
    localStorage.setItem(PEN_BUTTONS_KEY, JSON.stringify(cached));
  } catch {
    /* 忽略 */
  }
  return cached;
}

/**
 * 判定这次 pointerdown 是不是「笔杆按键」触发的，以及要做哪个动作。
 *
 * 顺序上先看橡皮端（`buttonType === "eraser"` 或 `buttons === 32`），再看侧键：
 *  - 侧键在 Chromium 里通常是 button 5；
 *  - 个别驱动把两个侧键分别报成 5 / 6（或 2 / 5），所以 6 也算第二个键。
 */
export function penActionFor(ev: PointerEvent | React.PointerEvent): PenBarrelAction | null {
  if (ev.pointerType !== "pen") return null;
  const cfg = readPenButtons();
  const anyEv = ev as unknown as { buttonType?: string; buttons?: number };
  if (anyEv.buttonType === "eraser" || (anyEv.buttons != null && (anyEv.buttons & 32) !== 0)) {
    return cfg.eraserTip;
  }
  if (ev.button === 5 || ev.button === 6) {
    return ev.button === 6 ? cfg.barrel2 : cfg.barrel;
  }
  return null;
}
