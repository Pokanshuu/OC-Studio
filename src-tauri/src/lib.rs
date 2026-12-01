// `OnceLock` 只服务 Windows 11 版本探测；macOS 上这个 import 必须跟着一起关掉，
// 否则 `cargo check` 会报 unused import（Windows 上照旧）。
#[cfg(target_os = "windows")]
use std::sync::OnceLock;

mod agent;
mod files;
mod journal;
mod open;
mod update;
mod vault;

#[cfg(target_os = "windows")]
static IS_WIN11: OnceLock<bool> = OnceLock::new();

#[cfg(target_os = "windows")]
fn is_windows_11() -> bool {
    *IS_WIN11.get_or_init(|| {
        let v = windows_version::OsVersion::current();
        v.major >= 10 && v.build >= 22000
    })
}

/// 只回答「这台机器能不能用模糊」，**不去动窗口**。
///
/// 以前前端拿 `init_blur(enabled: false)` 当探针用，于是每次打开设置都会
/// 把已经生效的 Mica 关掉（`clear_mica` + 把背景刷成不透明纸色）。
#[tauri::command]
fn blur_supported() -> bool {
    #[cfg(target_os = "windows")]
    {
        return is_windows_11();
    }

    #[cfg(target_os = "macos")]
    {
        return true;
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        false
    }
}

#[tauri::command]
fn init_blur(window: tauri::WebviewWindow, enabled: bool, is_dark: bool) -> bool {
    use tauri::webview::Color;

    #[cfg(target_os = "windows")]
    {
        if !is_windows_11() { return false; }
        if enabled {
            let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
            window_vibrancy::apply_mica(&window, None).ok();
        } else {
            window_vibrancy::clear_mica(&window).ok();
            window_vibrancy::clear_acrylic(&window).ok();
            window_vibrancy::clear_blur(&window).ok();
            let color = if is_dark { Color(28, 27, 26, 255) } else { Color(254, 252, 248, 255) };
            let _ = window.set_background_color(Some(color));
        }
        return true;
    }

    #[cfg(target_os = "macos")]
    {
        if enabled {
            let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
            window_vibrancy::apply_vibrancy(
                &window,
                window_vibrancy::NSVisualEffectMaterial::UnderWindowBackground,
                None,
                None,
            )
            .ok();
        } else {
            window_vibrancy::clear_vibrancy(&window).ok();
            let color = if is_dark { Color(28, 27, 26, 255) } else { Color(254, 252, 248, 255) };
            let _ = window.set_background_color(Some(color));
        }
        return true;
    }

    #[cfg(target_os = "linux")]
    return false;
}

#[tauri::command]
fn update_blur_effect(window: tauri::WebviewWindow, enabled: bool, is_dark: bool) -> bool {
    use tauri::webview::Color;

    #[cfg(target_os = "windows")]
    {
        if enabled {
            let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
            if is_windows_11() {
                window_vibrancy::apply_mica(&window, Some(is_dark)).ok();
                return true;
            } else {
                let accent = if is_dark { (28, 27, 26, 200u8) } else { (254, 252, 248, 200u8) };
                window_vibrancy::apply_acrylic(&window, Some(accent)).ok();
                return true;
            }
        } else {
            window_vibrancy::clear_mica(&window).ok();
            window_vibrancy::clear_acrylic(&window).ok();
            window_vibrancy::clear_blur(&window).ok();
            let color = if is_dark { Color(28, 27, 26, 255) } else { Color(254, 252, 248, 255) };
            let _ = window.set_background_color(Some(color));
            return false;
        }
    }

    #[cfg(target_os = "macos")]
    {
        if enabled {
            let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
            window_vibrancy::apply_vibrancy(
                &window,
                window_vibrancy::NSVisualEffectMaterial::UnderWindowBackground,
                None,
                None,
            )
            .ok();
            return true;
        } else {
            window_vibrancy::clear_vibrancy(&window).ok();
            let color = if is_dark { Color(28, 27, 26, 255) } else { Color(254, 252, 248, 255) };
            let _ = window.set_background_color(Some(color));
            return false;
        }
    }

    #[cfg(target_os = "linux")]
    return false;
}

/// 上次退出时是不是暗色主题 —— 存在 `app_config_dir()/theme` 里的一个字节。
///
/// 为什么要有这个东西：窗口底色得在**前端起来之前**定下来，否则暗色用户每次启动都会
/// 先看到一块米白再变黑（启动白闪）。Rust 读不到 localStorage，所以前端在主题变化时
/// 调 `remember_theme` 写一个字节，`setup` 里读它决定 `set_background_color`。
const THEME_FILE: &str = "theme";

#[tauri::command]
fn remember_theme(app: tauri::AppHandle, is_dark: bool) -> Result<(), String> {
    use std::fs;

    use tauri::Manager;
    let dir = app.path().app_config_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    fs::write(dir.join(THEME_FILE), [u8::from(is_dark)]).map_err(|error| error.to_string())
}

fn remembered_dark_theme(app: &tauri::AppHandle) -> bool {
    use std::fs;

    use tauri::Manager;
    app.path()
        .app_config_dir()
        .ok()
        .and_then(|dir| fs::read(dir.join(THEME_FILE)).ok())
        .and_then(|bytes| bytes.first().copied())
        .map(|byte| byte == 1)
        .unwrap_or(false)
}

/// 前端排干净写入队列后再退出应用（macOS 的 ⌘Q）。
///
/// 为什么要有这个命令：AppKit 的 terminate 不经过窗口的 `CloseRequested`，
/// 前端那套「先等草稿与落盘队列、全绿才关」的关窗协调器（`close-coordinator`）拦不到它。
/// 系统菜单里的「退出」因此改成前端调用：先跑同一条保存屏障，成功了再回来调这里。
#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// 关掉 WebView2 的浏览器加速键（只 Windows）。
///
/// 前端 `BrowserKeyBlocker` 已经在 keydown 里兜底，但 WebView2 自己还会处理一部分
/// （比如 Ctrl+P 的打印预览在渲染进程里就发起了）。`ICoreWebView2Settings3` 是官方开关。
/// macOS 的 WKWebView 没有对应设置项，那边只靠前端拦截。
#[cfg(target_os = "windows")]
fn disable_browser_accelerator_keys(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use windows_core::Interface;

    let _ = window.with_webview(|webview| {
        // SAFETY: WebView2 的 COM 方法都是 unsafe；这里只读设置、不搬所有权。
        unsafe {
            let Ok(core) = webview.controller().CoreWebView2() else {
                return;
            };
            let Ok(settings) = core.Settings() else { return };
            let Ok(settings3) = settings.cast::<ICoreWebView2Settings3>() else {
                return;
            };
            let _ = settings3.SetAreBrowserAcceleratorKeysEnabled(false);
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_clipboard_manager::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_opener::init())
    // 窗口位置 / 尺寸 / 最大化状态：**不包含可见性** —— 窗口由 `ShowWindow.tsx`
    // 在首帧后自己 show，插件要是把 `VISIBLE` 也存下来，启动时可能直接显示空白帧。
    .plugin(
      tauri_plugin_window_state::Builder::default()
        .with_state_flags(
          tauri_plugin_window_state::StateFlags::all()
            - tauri_plugin_window_state::StateFlags::VISIBLE,
        )
        .build(),
    )
    .setup(|app| {
      if cfg!(debug_assertions) {
        // 开发期只往 stdout 打日志。
        //
        // 默认 targets 还包含 `LogDir`（`%LOCALAPPDATA%\<identifier>\logs`），而 `cargo run`
        // 出来的 app.exe 是没有签名的：在这台机器上会被拦截成 `拒绝访问 (os error 5)`，
        // 整个 setup hook 直接 panic（"failed to initialize plugin `log`"），
        // 表现就是 `tauri dev` 编译完成却起不了窗口。
        // 开发期的日志本来就该在 `tauri dev` 的终端里看，不需要落盘；
        // 发布版（--release）保持默认，落盘 + 轮转。
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .clear_targets()
            .target(tauri_plugin_log::Target::new(
              tauri_plugin_log::TargetKind::Stdout,
            ))
            .build(),
        )?;
      }

      use tauri::Manager;
      let window = app.get_webview_window("main").expect("主窗口未找到");
      use tauri::webview::Color;
      // 底色按**上次的主题**给，别再无条件刷亮色：暗色用户启动时不会先闪一块米白。
      let background = if remembered_dark_theme(app.handle()) {
        Color(28, 27, 26, 255)
      } else {
        Color(254, 252, 248, 255)
      };
      let _ = window.set_background_color(Some(background));

      // 兜底显示：窗口配置是 `visible: false`，由前端的 `ShowWindow` 在首帧后 show。
      // 前端一旦报错（脚本挂了、资源 404、白屏），窗口就永远不出现 —— 那比白闪糟得多。
      // 所以 3 秒后还没可见就自己 show 一次（前端正常时这一步什么都不做）。
      {
        let handle = app.handle().clone();
        let fallback_window = window.clone();
        std::thread::spawn(move || {
          std::thread::sleep(std::time::Duration::from_secs(3));
          let target = fallback_window.clone();
          let _ = handle.run_on_main_thread(move || {
            if matches!(target.is_visible(), Ok(false)) {
              let _ = target.show();
            }
          });
        });
      }

      // 浏览器加速键（只 Windows）：F5 / Ctrl+R / Ctrl+P 这类不该由 WebView 处理
      #[cfg(target_os = "windows")]
      disable_browser_accelerator_keys(&window);

      // macOS：应用一启动就必须有菜单栏（⌘Q / ⌘H 这些由系统项转发给 AppKit）。
      // 这里**只放系统项**，不重复任何业务动作 —— 「文件 / 编辑 / 视图」由前端的
      // `NativeMacMenu` 在界面就绪后接管（同一批 handler，只有一份实现）。
      // 不用 `Menu::default()`：它给的是一套英文菜单（File/Edit/View/Window/Help），
      // 在还没打开笔记库的启动页会明显和中文界面打架。
      #[cfg(target_os = "macos")]
      {
        use tauri::menu::{IsMenuItem, Menu, PredefinedMenuItem, Submenu};
        let handle = app.handle();
        let hide = PredefinedMenuItem::hide(handle, Some("隐藏 OC Studio"))?;
        let hide_others = PredefinedMenuItem::hide_others(handle, Some("隐藏其他"))?;
        let show_all = PredefinedMenuItem::show_all(handle, Some("显示全部"))?;
        let separator = PredefinedMenuItem::separator(handle)?;
        let quit = PredefinedMenuItem::quit(handle, Some("退出 OC Studio"))?;
        let items: Vec<&dyn IsMenuItem<_>> = vec![&hide, &hide_others, &show_all, &separator, &quit];
        let app_menu = Submenu::with_items(handle, "OC Studio", true, &items)?;
        let menu = Menu::with_items(handle, &[&app_menu])?;
        handle.set_menu(menu)?;
      }

      // 助手插件自己的库与网络客户端（原样搬自 Simple-Agent）。
      app.manage(agent::init(app.handle())?);

      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      update_blur_effect,
      init_blur,
      blur_supported,
      remember_theme,
      quit_app,
      update::github_latest_release,
      open::open_external,
      vault::vault_probe,
      vault::vault_scan,
      vault::vault_write_texts,
      vault::vault_write_bytes,
      vault::vault_download_image,
      vault::vault_import_file,
      vault::vault_read_bytes,
      vault::vault_move,
      vault::vault_remove,
      vault::vault_mkdir,
      vault::vault_exists,
      vault::vault_trash_batches,
      vault::vault_trash_purge,
      vault::vault_list_assets,
      journal::journal_append,
      journal::journal_tail,
      files::save_text,
      files::save_bytes,
      // ── 助手插件（原样搬自 Simple-Agent）────────────────────────────────
      agent::commands::list_conversations,
      agent::commands::find_conversation,
      agent::commands::create_conversation,
      agent::commands::update_conversation,
      agent::commands::delete_conversation,
      agent::commands::touch_conversation,
      agent::commands::fork_conversation,
      agent::commands::load_messages,
      agent::commands::append_message,
      agent::commands::update_message,
      agent::commands::set_active_variant,
      agent::commands::delete_subtree,
      agent::commands::get_draft,
      agent::commands::save_draft,
      agent::commands::clear_draft_title,
      agent::commands::list_drafts,
      agent::commands::list_presets,
      agent::commands::save_preset,
      agent::commands::delete_preset,
      agent::commands::get_conversation_presets,
      agent::commands::set_conversation_presets,
      agent::commands::get_compaction,
      agent::commands::save_compaction,
      agent::commands::delete_compaction,
      agent::commands::get_settings,
      agent::commands::save_settings,
      agent::commands::search_conversations,
      agent::commands::export_backup_to,
      agent::commands::import_backup_from,
      agent::commands::import_chatbox_from,
      agent::commands::run_tool,
      agent::commands::audit_tool_call,
      agent::tools::workspace_info,
      agent::commands::read_text_file,
      agent::commands::read_image_file,
      agent::commands::write_text_file,
      agent::commands::app_info,
      agent::net::chat_stream,
      agent::net::cancel_stream,
      agent::net::http_get,
      agent::secrets::save_api_key,
      agent::secrets::load_api_key,
      agent::secrets::clear_api_key,
      agent::secrets::api_key_hint
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
