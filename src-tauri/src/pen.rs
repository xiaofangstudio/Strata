//! 数位板设备枚举（Windows）。
//!
//! 为什么需要在原生层做这件事：
//! WebView 只能告诉我们「这根事件带不带 pressure」，拿不到「机器上到底插了
//! 几块什么牌子的板」。PS / Krita 的做法都是先按设备识别、再挑对应驱动
//! （Wintab / Windows Ink），所以 Strata 的输入栈第一步也必须是「看见板子」。
//!
//! 这里读注册表 `HKLM\SYSTEM\CurrentControlSet\Enum\HID\VID_xxxx\PID_xxxx\实例`
//! 下的 DeviceDesc / FriendlyName。HID 是免驱板子的统一入口（Wacom / 绘王 /
//! XP-Pen / 高漫 / 友基 都在这里出现），既不需要加载厂商 DLL，也不会在
//! 没装驱动的机器上崩 —— 最多是列表为空。
//!
//! macOS / Linux 直接返回空：那边要走 IOKit / udev，等对应平台的分支接上再填。

use serde::Serialize;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PenDevice {
    /// 展示名（FriendlyName 优先，其次 DeviceDesc 清洗后的文本）
    pub name: String,
    /// VID（十六进制大写，如 "056A"）
    pub vendor: Option<String>,
    /// PID
    pub product: Option<String>,
    /// 实例路径，DRM 里看到的是同一段
    pub instance: String,
    /// 判定依据：vendor / digitizer / generic
    pub kind: String,
}

/// 扫描系统里的数位板 / 数字化仪。
///
/// 刻意返回 `Vec` 而不是 `Result`：调用方是诊断面板，没板就是空数组，
/// 这是正常状态而不是错误。
#[tauri::command]
pub fn pen_scan() -> Vec<PenDevice> {
    platform_scan()
}

#[cfg(windows)]
fn platform_scan() -> Vec<PenDevice> {
    use winreg::enums::*;
    use winreg::RegKey;

    let mut out = Vec::new();
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let root = match hklm.open_subkey_with_flags(
        r"SYSTEM\CurrentControlSet\Enum\HID",
        KEY_READ,
    ) {
        Ok(k) => k,
        Err(_) => return out,
    };

    for vid_res in root.enum_keys() {
        let vid = match vid_res {
            Ok(v) => v,
            Err(_) => continue,
        };
        let vid_key = match root.open_subkey_with_flags(&vid, KEY_READ) {
            Ok(k) => k,
            Err(_) => continue,
        };
        for pid_res in vid_key.enum_keys() {
            let pid = match pid_res {
                Ok(v) => v,
                Err(_) => continue,
            };
            let pid_key = match vid_key.open_subkey_with_flags(&pid, KEY_READ) {
                Ok(k) => k,
                Err(_) => continue,
            };
            for inst_res in pid_key.enum_keys() {
                let inst = match inst_res {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                let inst_key = match pid_key.open_subkey_with_flags(&inst, KEY_READ) {
                    Ok(k) => k,
                    Err(_) => continue,
                };
                let desc: String = inst_key.get_value("DeviceDesc").unwrap_or_default();
                let friendly: String = inst_key.get_value("FriendlyName").unwrap_or_default();
                let hardware: String = inst_key.get_value("HardwareID").unwrap_or_default();
                if let Some(dev) = classify(&vid, &pid, &inst, &desc, &friendly, &hardware) {
                    out.push(dev);
                }
            }
        }
    }
    // 同一块板会在多个集合（Col01 / Col02 …）里重复出现，按 VID+PID+描述去重
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out.dedup_by(|a, b| a.name == b.name && a.vendor == b.vendor && a.product == b.product);
    out
}

#[cfg(windows)]
fn classify(
    vid: &str,
    pid: &str,
    inst: &str,
    desc: &str,
    friendly: &str,
    hardware: &str,
) -> Option<PenDevice> {
    // DeviceDesc 常是 "@hid.dll,-123" 这类资源引用，展示前只保留人话部分
    let clean_desc = if desc.starts_with('@') && !friendly.is_empty() {
        friendly.to_string()
    } else {
        desc.to_string()
    };
    let hay = format!("{} {} {}", desc, friendly, hardware).to_lowercase();

    let known_vendor = [
        "wacom", "huion", "xp-pen", "xppen", "ugee", "veikk", "gaomon", "parblo",
        "xencelabs", "artist", "bosto",
    ]
    .iter()
    .find(|v| hay.contains(**v))
    .copied();

    let is_digitizer = hay.contains("digitizer")
        || hay.contains("stylus")
        || hay.contains("pen")
        || hay.contains("tablet")
        || hay.contains("触控笔")
        || hay.contains("数位");

    // 键盘 / 鼠标 / 触摸板会带 "pen" 的假阳性极少，但触摸板会带 tablet，排除掉
    let is_pointer_noise = hay.contains("touch pad")
        || hay.contains("touchpad")
        || hay.contains("mouse")
        || hay.contains("keyboard");

    if known_vendor.is_none() && (!is_digitizer || is_pointer_noise) {
        return None;
    }
    if known_vendor.is_none() && is_pointer_noise {
        return None;
    }

    Some(PenDevice {
        name: if clean_desc.is_empty() {
            format!("{} / {}", vid, pid)
        } else {
            clean_desc
        },
        vendor: vid.strip_prefix("VID_").map(|s| s.to_string()),
        product: pid.strip_prefix("PID_").map(|s| s.to_string()),
        instance: inst.to_string(),
        kind: match known_vendor {
            Some(v) => format!("vendor:{v}"),
            None => "digitizer".to_string(),
        },
    })
}

/// 名字里出现这些词就认定是笔 / 数位板（各平台共用一张表，避免三处各写一套还越写越偏）。
///
/// 只认「笔」相关的词：`touchpad` / `mouse` 一律不算 —— 笔记本触控板也报 HID，
/// 列进数位板列表只会让人以为识别错了。
fn looks_like_pen(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    const HINTS: [&str; 12] = [
        "pen",
        "stylus",
        "digitizer",
        "tablet",
        "wacom",
        "huion",
        "xp-pen",
        "xppen",
        "gaomon",
        "ugee",
        "veikk",
        "n-trig",
    ];
    HINTS.iter().any(|h| n.contains(h))
}

/// 已知厂商名 → 判定依据。用于 name 里没写「数位板」但 VID 认得出的情况。
fn vendor_kind(name: &str, vendor: Option<&str>) -> &'static str {
    if let Some(v) = vendor {
        match v.to_ascii_uppercase().as_str() {
            // 056A Wacom、256C 绘王、28BD XP-Pen、256C/2FEB 高漫、08F0 友基…
            "056A" => return "vendor",
            "256C" | "28BD" | "2FEB" | "08F0" | "1B96" | "2239" => return "vendor",
            _ => {}
        }
    }
    if looks_like_pen(name) {
        "digitizer"
    } else {
        "generic"
    }
}

#[cfg(target_os = "macos")]
fn platform_scan() -> Vec<PenDevice> {
    /**
     * macOS 走 `ioreg`（系统自带，不需要给 Tauri 加 objc / IOKit 依赖）。
     *
     * `ioreg -c IOHIDDevice -r -d 1` 把每个 HID 设备打成一段 plist 风格文本，
     * 其中有 `"Product" = "Wacom Intuos Pro M"`、`"VendorID" = 1386`、
     * `"ProductID" = 890`。按 `+-o` 分块解析即可，和 Windows 那边读注册表
     * 得到的信息量是同一档（名字 + VID/PID + 实例）。
     */
    use std::process::Command;

    let mut out = Vec::new();
    let res = Command::new("/usr/sbin/ioreg")
        .args(["-c", "IOHIDDevice", "-r", "-d", "1"])
        .output();
    let text = match res {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).to_string(),
        _ => return out,
    };

    let mut name = String::new();
    let mut vendor: Option<String> = None;
    let mut product: Option<String> = None;
    let mut instance = String::new();

    /** 一段结束：够像数位板就收。 */
    fn flush(
        out: &mut Vec<PenDevice>,
        name: &mut String,
        vendor: &mut Option<String>,
        product: &mut Option<String>,
        instance: &mut String,
    ) {
        if !name.is_empty() {
            if looks_like_pen(name) {
                let v = vendor.clone();
                let kind = vendor_kind(name, v.as_deref()).to_string();
                out.push(PenDevice {
                    name: name.clone(),
                    vendor: v,
                    product: product.clone(),
                    instance: instance.clone(),
                    kind,
                });
            }
        }
        name.clear();
        *vendor = None;
        *product = None;
        instance.clear();
    }

    for line in text.lines() {
        let l = line.trim();
        if l.starts_with("+-o ") {
            flush(&mut out, &mut name, &mut vendor, &mut product, &mut instance);
            instance = l.trim_start_matches("+-o ").trim().to_string();
            continue;
        }
        if let Some(rest) = l.strip_prefix("\"Product\" = ") {
            name = rest.trim().trim_matches('"').to_string();
            continue;
        }
        if let Some(rest) = l.strip_prefix("\"VendorID\" = ") {
            // ioreg 打的是十进制，人看的是十六进制 —— 与 Windows 那边保持 "056A" 同格式
            if let Ok(dec) = rest.trim().parse::<u32>() {
                vendor = Some(format!("{:04X}", dec));
            }
            continue;
        }
        if let Some(rest) = l.strip_prefix("\"ProductID\" = ") {
            if let Ok(dec) = rest.trim().parse::<u32>() {
                product = Some(format!("{:04X}", dec));
            }
            continue;
        }
    }
    flush(&mut out, &mut name, &mut vendor, &mut product, &mut instance);
    out
}

#[cfg(target_os = "linux")]
fn platform_scan() -> Vec<PenDevice> {
    /**
     * Linux 读 `/proc/bus/input/devices`（kernel 自己维护，不需要 udev 库）。
     *
     * 每个设备一块，关键三行：
     *   `I: Bus=0003 Vendor=056a Product=0374 Version=0110`
     *   `N: Name="Wacom Intuos Pro M Pen"`
     *   `H: Handlers=mouse0 event5`
     * 判定顺序：先看名字像不像笔，再退回 VID 白名单；两者都不沾就不列。
     */
    use std::fs;

    let text = match fs::read_to_string("/proc/bus/input/devices") {
        Ok(t) => t,
        Err(_) => return Vec::new(),
    };

    let mut out = Vec::new();
    let mut name = String::new();
    let mut vendor: Option<String> = None;
    let mut product: Option<String> = None;
    let mut handlers = String::new();

    fn flush(
        out: &mut Vec<PenDevice>,
        name: &mut String,
        vendor: &mut Option<String>,
        product: &mut Option<String>,
        handlers: &mut String,
    ) {
        if !name.is_empty() && looks_like_pen(name) {
            let v = vendor.clone();
            let kind = vendor_kind(name, v.as_deref()).to_string();
            out.push(PenDevice {
                name: name.clone(),
                vendor: v,
                product: product.clone(),
                instance: handlers.clone(),
                kind,
            });
        }
        name.clear();
        *vendor = None;
        *product = None;
        handlers.clear();
    }

    for line in text.lines() {
        if line.trim().is_empty() {
            flush(&mut out, &mut name, &mut vendor, &mut product, &mut handlers);
            continue;
        }
        if let Some(rest) = line.strip_prefix("N: Name=") {
            name = rest.trim().trim_matches('"').to_string();
            continue;
        }
        if let Some(rest) = line.strip_prefix("H: Handlers=") {
            handlers = rest.trim().to_string();
            continue;
        }
        if let Some(rest) = line.strip_prefix("I: Bus=") {
            // "0003 Vendor=056a Product=0374 Version=0110"
            for part in rest.split_whitespace() {
                if let Some(v) = part.strip_prefix("Vendor=") {
                    vendor = Some(v.to_ascii_uppercase());
                } else if let Some(p) = part.strip_prefix("Product=") {
                    product = Some(p.to_ascii_uppercase());
                }
            }
        }
    }
    flush(&mut out, &mut name, &mut vendor, &mut product, &mut handlers);
    out
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn platform_scan() -> Vec<PenDevice> {
    // 其它平台（理论上只有 BSD 系）没有接设备枚举：给空列表，诊断面板照样能开。
    Vec::new()
}

/* ------------------------------------------------------------------ *
 * Wintab 探测
 *
 * PS 级「所有数位板都能用」的关键不是读 HID 列表，而是走 Wintab 驱动接口：
 * Wacom / 绘王 / XP-Pen / 高漫 的驱动都会注册一张 Wintab 设备表，哪怕
 * 浏览器那边拿不到笔事件，Wintab 也能给出压力轴量程、倾斜/自转能力。
 *
 * 这里先做「探测 + 能力枚举」：动态加载 wintab32.dll，问它有没有设备、
 * 设备名是什么、压力轴多少级、有没有倾斜轴。事件流（WTOpen / WTPacket）
 * 需要窗口消息循环，属于下一步，不在这里硬塞半成品。
 * ------------------------------------------------------------------ */

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WintabInfo {
    /// 驱动 DLL 是否加载成功（装了 Wintab 驱动的机器才会有）
    pub available: bool,
    /// 设备名（DVC_NAME）
    pub device: Option<String>,
    /// 压力轴最大级数（DVC_NPRESSURE.axMax）
    pub pressure_max: Option<u32>,
    /// 是否有倾斜轴（DVC_ORIENTATION 存在即认为有）
    pub tilt: bool,
    /// 加载失败时的原因，方便诊断面板直接显示
    pub error: Option<String>,
}

#[tauri::command]
pub fn wintab_probe() -> WintabInfo {
    platform_wintab_probe()
}

#[cfg(windows)]
fn platform_wintab_probe() -> WintabInfo {
    use std::ffi::c_void;

    // Wintab 头文件里的常量（wintab.h / pktdef.h）
    const WTI_DEVICES: u16 = 100;
    const DVC_NAME: u16 = 1;
    const DVC_NPRESSURE: u16 = 15;
    const DVC_ORIENTATION: u16 = 17;

    type WtInfoA = unsafe extern "system" fn(u16, u16, *mut c_void) -> u32;

    let mut info = WintabInfo {
        available: false,
        device: None,
        pressure_max: None,
        tilt: false,
        error: None,
    };

    unsafe {
        let lib = match libloading::Library::new("wintab32.dll") {
            Ok(l) => l,
            Err(err) => {
                info.error = Some(format!("wintab32.dll 未加载：{err}"));
                return info;
            }
        };

        let wt_info: libloading::Symbol<WtInfoA> = match lib.get(b"WTInfoA\0") {
            Ok(s) => s,
            Err(err) => {
                info.error = Some(format!("WTInfoA 缺失：{err}"));
                return info;
            }
        };

        // 先问设备名；返回 0 表示没有设备
        let mut buf = [0u8; 256];
        let n = wt_info(WTI_DEVICES, DVC_NAME, buf.as_mut_ptr() as *mut c_void);
        if n == 0 {
            info.error = Some("Wintab 驱动已加载，但没有注册设备".to_string());
            return info;
        }
        let name = String::from_utf8_lossy(&buf[..n as usize])
            .trim_end_matches('\0')
            .trim()
            .to_string();
        info.device = Some(name);

        // AXIS { axMin: i32, axMax: i32, axUnits: u32, axResolution: u32 }
        let mut axis = [0i32; 4];
        let n = wt_info(
            WTI_DEVICES,
            DVC_NPRESSURE,
            axis.as_mut_ptr() as *mut c_void,
        );
        if n as usize >= std::mem::size_of::<[i32; 2]>() && axis[1] > 0 {
            info.pressure_max = Some(axis[1] as u32);
        }

        // 倾斜：DVC_ORIENTATION 返回 3 个轴（ORIENTATION 结构），能取到就算有
        let mut orient = [0i32; 12];
        let n = wt_info(
            WTI_DEVICES,
            DVC_ORIENTATION,
            orient.as_mut_ptr() as *mut c_void,
        );
        info.tilt = n > 0;

        info.available = true;
        info
    }
}

#[cfg(target_os = "linux")]
fn platform_wintab_probe() -> WintabInfo {
    WintabInfo {
        available: false,
        // 笔事件走 XInput2 / libinput，压力值由 WebView 的 PointerEvent 带过来；
        // 这里如实说明「没有 Wintab」，而不是假装探测失败。
        device: None,
        pressure_max: None,
        tilt: false,
        error: Some("Wintab 是 Windows 专有接口；Linux 上走 XInput2 / libinput 的压力轴".to_string()),
    }
}

#[cfg(target_os = "macos")]
fn platform_wintab_probe() -> WintabInfo {
    WintabInfo {
        available: false,
        device: None,
        pressure_max: None,
        tilt: false,
        error: Some(
            "Wintab 是 Windows 专有接口；macOS 上走 NSEvent 的 tabletPoint / tabletProximity 通道"
                .to_string(),
        ),
    }
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn platform_wintab_probe() -> WintabInfo {
    WintabInfo {
        available: false,
        device: None,
        pressure_max: None,
        tilt: false,
        error: Some("当前平台没有接入笔输入后端".to_string()),
    }
}
