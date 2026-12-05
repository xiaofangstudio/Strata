/**
 * 更新检查（GitHub Releases）。
 *
 * 进入应用时扫一次仓库：有新版本就告诉用户，没有就安静。
 * 检查逻辑是纯函数（版本比较 / 载荷解析），网络请求单独抽出来方便单测；
 * 任何失败都返回 null —— 更新检查绝不能挡住应用本身，也不能弹报错打断用户。
 *
 * 频控：自动检查每 24 小时最多一次（时间戳落 localStorage）；菜单里的
 * 「检查更新…」是手动触发，不受频控。
 */

/** GitHub Releases API 的 latest 端点（与「帮助」菜单里的仓库地址同源）。 */
export const UPDATE_API_URL =
  "https://api.github.com/repos/xiaofangstudio/starta/releases/latest";

const LAST_CHECK_KEY = "strata.update.lastCheck";
/** 自动检查频控：24 小时。 */
const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface UpdateInfo {
  /** 最新版本号（去掉 tag 前缀 v / V 后的纯版本） */
  version: string;
  /** 发布页链接 */
  url: string;
  /** 发布说明（可为空串） */
  notes: string;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storageOr(storage: StorageLike | null | undefined): StorageLike | null {
  if (storage) return storage;
  return typeof localStorage !== "undefined" ? localStorage : null;
}

/** 把 "v2.8.0-beta.1" 这类 tag 清成纯数字段。 */
function parseVersionParts(v: string): number[] | null {
  const m = /^\s*v?(\d+(?:\.\d+)*)(?:[-+].*)?\s*$/i.exec(v.trim());
  if (!m) return null;
  return m[1].split(".").map((s) => parseInt(s, 10));
}

/** 语义化比较：latest 是否比 current 新。补零对齐（2.8 == 2.8.0）。 */
export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersionParts(latest);
  const b = parseVersionParts(current);
  if (!a || !b) return false;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

/** 解析 GitHub Releases 载荷；草稿 / 缺 tag / 缺链接一律不认。 */
export function parseRelease(payload: unknown): UpdateInfo | null {
  if (!payload || typeof payload !== "object") return null;
  const src = payload as Record<string, unknown>;
  if (src.draft === true) return null;
  const tag = typeof src.tag_name === "string" ? src.tag_name.trim() : "";
  const url = typeof src.html_url === "string" ? src.html_url : "";
  if (!tag || !/^https?:\/\//i.test(url)) return null;
  const version = tag.replace(/^[vV]/, "");
  if (!parseVersionParts(version)) return null;
  return {
    version,
    url,
    notes: typeof src.body === "string" ? src.body : "",
  };
}

/** 拉取最新发布；失败 / 超时 / 非新版本都返回 null，静默不打扰。 */
export async function fetchLatestRelease(
  fetchFn: typeof fetch = fetch,
): Promise<UpdateInfo | null> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetchFn(UPDATE_API_URL, {
      signal: ctrl.signal,
      headers: { Accept: "application/vnd.github+json" },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return parseRelease(await res.json());
  } catch {
    return null;
  }
}

/** 距上次自动检查是否满 24 小时（首次启动视为该查）。 */
export function shouldAutoCheck(storage?: StorageLike | null): boolean {
  const s = storageOr(storage);
  if (!s) return true;
  try {
    const raw = s.getItem(LAST_CHECK_KEY);
    if (!raw) return true;
    const t = parseInt(raw, 10);
    if (!Number.isFinite(t)) return true;
    return Date.now() - t >= AUTO_CHECK_INTERVAL_MS;
  } catch {
    return true;
  }
}

/** 记一次检查时间；隐私模式写不进去就算了。 */
export function markChecked(storage?: StorageLike | null): void {
  const s = storageOr(storage);
  if (!s) return;
  try {
    s.setItem(LAST_CHECK_KEY, String(Date.now()));
  } catch {
    /* 隐私模式 / 配额满：放弃频控，不影响功能 */
  }
}
