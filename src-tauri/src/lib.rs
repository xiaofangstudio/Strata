//! Strata 内核入口。
//!
//! M0 阶段只提供最小可用的文件读写、文件属性查询与运行环境信息，
//! 供前端打通「打开图片 → 显示 → 导出 PNG」这条链路。
//! 后续 M1+ 会把 image / format / engine / export 拆成独立模块。

use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::{Emitter, Manager};

mod exr;
mod wia;
mod session;
// 数位板枚举：WebView 拿不到板子型号，只有原生层能读 HID 设备表。
mod pen;
// 移植自 ArtCraft PhotoCraft 的纯 Rust RAW 解码与 ICC 色彩管理模块。
// 这两个库自带大量本应用暂未用到的公开 API，抑制移植副本的死代码告警。
#[allow(dead_code, unused_imports)]
mod strata_raw;
#[allow(dead_code, unused_imports)]
mod strata_cms;
// HEIC 解码封装与统一的解码 / 色彩管理命令
mod heif;
mod decode;
// 与 Groma 的单向交接（Strata 成图 → Groma 图片节点）。
mod handoff;

/// 运行环境信息，开始页面的「关于」区块使用。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    name: &'static str,
    version: &'static str,
    platform: &'static str,
    arch: &'static str,
    /// 界面语言，M0 固定为简体中文
    locale: &'static str,
}

/// 取 %LOCALAPPDATA%（Windows）或 $HOME（兜底）。Reelix 联动探测用。
#[tauri::command]
fn local_app_data() -> Result<String, String> {
    std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("HOME"))
        .map(|v| v.to_string_lossy().into_owned())
        .ok_or_else(|| "定位不到本机数据目录".to_string())
}

/// 读取本地文件的原始字节。M0 用于把图片交给前端解码。
#[tauri::command]
fn read_file_bytes(path: String) -> Result<Vec<u8>, String> {
    std::fs::read(&path).map_err(|e| format!("读取文件失败：{e}"))
}

/// 把原始字节写入本地文件。M0 用于导出 PNG。
#[tauri::command]
fn write_file_bytes(path: String, data: Vec<u8>) -> Result<(), String> {
    std::fs::write(&path, data).map_err(|e| format!("写入文件失败：{e}"))
}

/// 原子写用户选择的正式文件：先写同目录 tmp，再 rename 覆盖目标。
///
/// 工程 / 导出都走这里，避免「写到一半崩溃留下一份损坏文件」。
#[tauri::command]
fn write_file_bytes_atomic(path: String, data: Vec<u8>) -> Result<(), String> {
    let target = std::path::Path::new(&path);
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| "目标路径没有父目录".to_string())?;
    std::fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
    let stem = target
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "strata".to_string());
    let ext = target
        .extension()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let tmp = parent.join(format!(
        ".{stem}.tmp-{}-{}.{ext}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or_default()
    ));
    let finish = |result: Result<(), String>| -> Result<(), String> {
        let _ = fs_extra_like_remove(&tmp);
        result
    };
    if let Err(e) = std::fs::write(&tmp, &data) {
        return finish(Err(format!("写入临时文件失败：{e}")));
    }
    if target.exists() {
        if let Err(e) = std::fs::remove_file(target) {
            return finish(Err(format!("移除旧文件失败：{e}")));
        }
    }
    match std::fs::rename(&tmp, target) {
        Ok(()) => Ok(()),
        Err(e) => finish(Err(format!("落盘失败：{e}"))),
    }
}

/// 兼容写法的小 helper：`std::fs::remove_file` 直接用即可，这里只是收拢错误类型。
fn fs_extra_like_remove(path: &std::path::Path) -> std::io::Result<()> {
    std::fs::remove_file(path)
}

/// 单个文件的属性。开始页面「最近文件」用它显示文件真实修改时间与体积。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileStat {
    /// 文件是否存在。最近文件可能已被移动或删除，前端据此提示。
    exists: bool,
    /// 字节数。文件不存在时为 0。
    size: u64,
    /// 最后修改时间（Unix 毫秒）。取不到时为 None。
    modified: Option<u64>,
}

/// 查询单个文件的属性。
///
/// 刻意不返回错误：最近文件列表里出现失效路径是常态，
/// 前端需要的是「存在与否」这个事实，而不是一个异常。
#[tauri::command]
fn files_stat(path: String) -> FileStat {
    let meta = match std::fs::metadata(&path) {
        Ok(m) => m,
        Err(_) => {
            return FileStat {
                exists: false,
                size: 0,
                modified: None,
            }
        }
    };

    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .and_then(|d| u64::try_from(d.as_millis()).ok());

    FileStat {
        exists: true,
        size: if meta.is_file() { meta.len() } else { 0 },
        modified,
    }
}

/// 返回应用与运行环境信息。
#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        name: "Strata",
        version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        locale: "zh-CN",
    }
}

/// 退出应用。开始页面「文件 → 退出 Strata」使用。
///
/// 走内核命令而不是窗口 API：自定义命令在 M0 的权限清单下直接可用，
/// 不必为一次退出再去扩 capabilities。
#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// 窗口磨砂（Windows Acrylic）的真实开关。
///
/// 不用 `Window::setEffects` 的原因（Tauri 2.12 源码实证）：
/// `vibrancy::set_window_effects` 在 Windows 分支调用 `apply_acrylic` 后**丢弃**了
/// Result 并一律返回 `Ok(())`，而且只采用 effects 数组里的第一个效果。前端因此
/// 拿不到「系统其实没采纳 Acrylic」这个事实 —— 会出现开关显示已开、窗口却不磨砂。
/// 这里直接调用并把失败真返回给前端，失败时浮出可见降级提示，不假装成功。
/// macOS 走 `setEffects(UnderWindowBackground)`，Linux 官方明确不支持，均由前端分支处理。
#[tauri::command]
fn window_frost_acrylic(
    window: tauri::WebviewWindow,
    enabled: bool,
    color: Option<(u8, u8, u8)>,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        if enabled {
            let (r, g, b) = color.unwrap_or((232, 237, 245));
            // alpha 传 1：window-vibrancy 对 0 会自行改成 1，显式写更清楚。
            window_vibrancy::apply_acrylic(&window, Some((r, g, b, 1)))
                .map_err(|e| format!("系统 Acrylic 不可用：{e}"))?;
        } else {
            // 关闭时把三种系统背景效果都清干净，避免残留一层模糊。
            window_vibrancy::clear_acrylic(&window)
                .map_err(|e| format!("清除 Acrylic 失败：{e}"))?;
            let _ = window_vibrancy::clear_mica(&window);
            let _ = window_vibrancy::clear_blur(&window);
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, enabled, color);
        Err("当前平台没有 Windows Acrylic（macOS / Linux 由各自分支处理）".to_string())
    }
}

/// 启动意图：这次进程到底是「用户主动打开软件」还是「用 Strata 打开某个文件」。
///
/// 两件事在界面上必须分开：前者进欢迎页，后者直接进编辑器。
/// 之前前端只拿到一串命令行参数自己去猜，猜不到就停在欢迎页，
/// 于是「双击图片用 Strata 打开」看起来像是没生效。判定改在内核做，
/// 前端拿到的就是一个已经判好的结论。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LaunchIntent {
    /// "file" = 带文件启动；"home" = 主动打开软件。
    kind: &'static str,
    /// kind == "file" 时的文件绝对路径。
    path: Option<String>,
    /// 排除了程序自身路径的命令行参数，排错时有用。
    args: Vec<String>,
}

/// 判定本次启动的意图。
///
/// 规则与前端 `core/launch.ts` 的兜底实现保持一致：跳过开关参数，
/// 取第一个指向真实存在文件的参数。带引号的路径（Windows 传参常见）先去引号。
/// 找不到就当作主动打开软件 —— 判定不出错最多是让用户自己点。
#[tauri::command]
fn launch_intent() -> LaunchIntent {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let target = args
        .iter()
        .filter(|a| !a.starts_with('-'))
        .map(|a| a.trim().trim_matches('"'))
        .find(|p| !p.is_empty() && std::path::Path::new(p).exists())
        .map(|p| p.to_string());

    match target {
        Some(path) => LaunchIntent {
            kind: "file",
            path: Some(path),
            args,
        },
        None => LaunchIntent {
            kind: "home",
            path: None,
            args,
        },
    }
}

/// 单个文件夹条目。「浏览」（Bridge 式文件浏览）用。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
    size: u64,
}

/// 列出一个文件夹的直接子项（不递归）。
///
/// 单个子项读失败就跳过而不是整次失败：浏览一个有几万个文件的目录时，
/// 个别文件被占用/无权限是常态，不该让整个面板因此空白。
#[tauri::command]
fn list_dir(path: String) -> Result<Vec<DirEntry>, String> {
    let mut out = Vec::new();
    let rd = std::fs::read_dir(&path).map_err(|e| format!("读不了这个文件夹：{e}"))?;
    for e in rd.flatten() {
        let p = e.path();
        let is_dir = p.is_dir();
        let size = e
            .metadata()
            .map(|m| if m.is_file() { m.len() } else { 0 })
            .unwrap_or(0);
        out.push(DirEntry {
            name: e.file_name().to_string_lossy().into_owned(),
            path: p.to_string_lossy().into_owned(),
            is_dir,
            size,
        });
    }
    Ok(out)
}

/// 把主窗口按当前显示器的逻辑尺寸收紧一次。
///
/// 为什么需要单独一条命令：配置里写死 1440×900，在 1080p + 150% 缩放的机器上
/// 逻辑桌面只有 ~1067×667，窗口比桌面还大，底边状态栏被顶到屏幕外。
/// 放在 setup 里跑过一版不生效（那一刻 current_monitor 还是 None），
/// 所以改成前端加载完再调一次，monitor 这时一定拿得到。
#[tauri::command]
fn fit_window_to_screen(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::{LogicalSize, Manager};
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "找不到主窗口".to_string())?;
    let mon = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten())
        .ok_or_else(|| "拿不到显示器信息".to_string())?;
    let scale = mon.scale_factor();
    let mw = mon.size().width as f64 / scale;
    let mh = mon.size().height as f64 / scale;
    // 给任务栏和标题栏留余量；下限保证界面还能正常排版
    let w = (mw - 24.0).clamp(860.0, 1440.0);
    let h = (mh - 72.0).clamp(520.0, 900.0);
    win.set_min_size(Some(LogicalSize::new(860.0, 520.0)))
        .map_err(|e| e.to_string())?;
    win.set_size(LogicalSize::new(w, h))
        .map_err(|e| e.to_string())?;
    let _ = win.center();
    Ok(())
}

/// 启动 Strata。
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        /*
         * 开窗时按当前显示器的逻辑尺寸收紧一次。
         *
         * 为什么：配置里写死 1440×900，在 1080p + 150% 缩放的机器上，
         * 逻辑可用高度只有 ~660，窗口比桌面还高 —— 底边的状态栏（内存、尺寸）
         * 被顶到屏幕外，用户根本看不到，还以为是数值坏了。
         * 这里按 monitor 的实际尺寸换算成逻辑像素再夹一遍，小屏也能一眼看全。
         */
        .setup(|app| {
            use tauri::{LogicalSize, Manager};
            if let Some(win) = app.get_webview_window("main") {
                if let Ok(Some(m)) = win.current_monitor() {
                    let scale = m.scale_factor();
                    let mw = m.size().width as f64 / scale;
                    let mh = m.size().height as f64 / scale;
                    // 给任务栏和标题栏留出余量
                    let w = (mw - 40.0).clamp(860.0, 1440.0);
                    let h = (mh - 90.0).clamp(540.0, 900.0);
                    let _ = win.set_min_size(Some(LogicalSize::new(860.0, 520.0)));
                    let _ = win.set_size(LogicalSize::new(w, h));
                    let _ = win.center();
                }
            }
            Ok(())
        })
        // 单实例：Strata 已经在跑时再双击一张图，不再新起一个进程，
        // 而是把要打开的文件转给已经在跑的那个窗口。
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let target = argv
                .iter()
                .skip(1)
                .filter(|a| !a.starts_with('-'))
                .map(|a| a.trim().trim_matches('"'))
                .find(|p| !p.is_empty() && std::path::Path::new(p).exists())
                .map(|p| p.to_string());

            if let Some(path) = target {
                let _ = app.emit("strata://launch-open", path);
            }
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_focus();
            }
        }))
        .invoke_handler(tauri::generate_handler![
            fit_window_to_screen,
            read_file_bytes,
            write_file_bytes,
            write_file_bytes_atomic,
            local_app_data,
            files_stat,
            quit_app,
            app_info,
            window_frost_acrylic,
            launch_intent,
            list_dir,
            session::session_write,
            session::session_list,
            session::session_read,
            session::session_delete,
            session::session_clear,
            handoff::send_image_to_groma,
            exr::exr_part_info,
            exr::exr_read_all,
            wia::wia_devices,
            wia::wia_device_count,
            wia::wia_acquire,
            pen::pen_scan,
            pen::wintab_probe,
            decode::decode_heic,
            decode::decode_raw,
            decode::develop_raw_display,
            decode::cms_transform,
            decode::cms_read_profile,
            decode::cms_builtin_profile
        ])
        .run(tauri::generate_context!())
        .expect("Strata 启动失败");
}
