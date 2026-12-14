#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod automation;
mod commands;
mod companion;
mod effect_engine;
mod live;
mod media;
mod mixer;
mod motion;
mod platform;
mod profiles;
mod render;
mod screen;
mod sound;
mod spectrum;
mod state;
mod transport;
mod updates;
mod voice;
mod voice_dsp;

use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconEvent},
    AppHandle, Manager,
};

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn main() {
    companion::dispatch_cli();
    let Ok(Some(instance)) = companion::Instance::claim() else {
        return;
    };
    tauri::Builder::default()
        .manage(state::AppState::default())
        .manage(updates::Pending::default())
        .manage(sound::Board::default())
        .manage(companion::Deck::default())
        .manage(companion::Compact::default())
        .manage(media::Jobs::default())
        .manage(mixer::Mixer::spawn())
        .manage(voice::Voice::default())
        .setup(move |app| {
            instance.listen(app.handle().clone());
            use tauri::menu::{MenuBuilder, MenuItem};
            use tauri::tray::TrayIconBuilder;

            platform::watch_audio(app.state::<state::AppState>().audio.clone());
            let mixer = MenuItem::with_id(app, "mixer", "Main Mixer", true, None::<&str>)?;
            let lights = MenuItem::with_id(app, "lights", "Light Control", true, None::<&str>)?;
            let live = MenuItem::with_id(app, "live", "Live Sync", true, None::<&str>)?;
            let profiles =
                MenuItem::with_id(app, "profiles", "Studio profiles", true, None::<&str>)?;
            let actions = tauri::menu::Submenu::new(app, "Quick actions", true)?;
            let automations =
                MenuItem::with_id(app, "automation", "Automation", true, None::<&str>)?;
            let pause =
                MenuItem::with_id(app, "pause-auto", "Pause automation", true, None::<&str>)?;
            let diagnostics =
                MenuItem::with_id(app, "diagnostics", "Diagnostics", true, None::<&str>)?;
            let sound = MenuItem::with_id(app, "sound", "Soundboard", true, None::<&str>)?;
            let mini = MenuItem::with_id(app, "mini", "Mini mode", true, None::<&str>)?;
            let silence = MenuItem::with_id(app, "silence", "Stop sounds", true, None::<&str>)?;
            let stop_live =
                MenuItem::with_id(app, "stop-live", "Stop Live Sync", true, None::<&str>)?;
            let stop = MenuItem::with_id(app, "stop", "Stop all effects", true, None::<&str>)?;
            let open = MenuItem::with_id(app, "open", "Open FIFINE Studio", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Exit", true, None::<&str>)?;
            app.manage(automation::Automation::new(
                app.handle().clone(),
                actions.clone(),
                pause.clone(),
                vec![
                    (open.clone(), "Open FIFINE Studio", "Открыть FIFINE Studio"),
                    (mixer.clone(), "Main Mixer", "Микшер"),
                    (lights.clone(), "Light Control", "Подсветка"),
                    (live.clone(), "Live Sync", "Синхронизация"),
                    (profiles.clone(), "Studio profiles", "Профили"),
                    (automations.clone(), "Automation", "Автоматизация"),
                    (diagnostics.clone(), "Diagnostics", "Диагностика"),
                    (sound.clone(), "Soundboard", "Саундборд"),
                    (mini.clone(), "Mini mode", "Мини-режим"),
                    (silence.clone(), "Stop sounds", "Остановить звуки"),
                    (
                        stop_live.clone(),
                        "Stop Live Sync",
                        "Остановить синхронизацию",
                    ),
                    (stop.clone(), "Stop all effects", "Остановить все эффекты"),
                    (quit.clone(), "Exit", "Выход"),
                ],
            ));
            let menu = MenuBuilder::new(app)
                .items(&[
                    &open,
                    &mixer,
                    &lights,
                    &live,
                    &sound,
                    &mini,
                    &silence,
                    &profiles,
                    &actions,
                    &automations,
                    &pause,
                    &diagnostics,
                    &stop_live,
                    &stop,
                    &quit,
                ])
                .build()?;
            let icon = app.default_window_icon().cloned();
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("FIFINE Studio")
                .show_menu_on_left_click(false);
            if let Some(icon) = icon {
                tray = tray.icon(icon);
            }
            tray.on_menu_event(|app, event| match event.id().as_ref() {
                "open" => show_main_window(app),
                id if id.starts_with("quick:") || id == "pause-auto" => {
                    use tauri::Emitter;
                    let _ = app.emit("studio-action", id);
                }
                "silence" => app.state::<sound::Board>().stop(app),
                "sound" | "mini" | "mixer" | "lights" | "live" | "automation" | "profiles"
                | "diagnostics" => {
                    use tauri::Emitter;
                    show_main_window(app);
                    let _ = app.emit(
                        "studio-view",
                        if event.id.as_ref() == "lights" {
                            "studio"
                        } else {
                            event.id.as_ref()
                        },
                    );
                }
                "stop-live" => {
                    live::stop_current(app.state::<state::AppState>(), false);
                }
                "stop" => {
                    let _ = commands::stop_effect(None, app.state::<state::AppState>());
                }
                "quit" => {
                    app.state::<sound::Board>().stop(app);
                    app.exit(0)
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if matches!(
                    event,
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    }
                ) {
                    show_main_window(tray.app_handle());
                }
            })
            .build(app)?;
            if !std::env::args_os().any(|arg| arg == "--tray") {
                show_main_window(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                window.state::<voice::Voice>().stop();
                live::stop_current(window.state::<state::AppState>(), true);
                let _ = window.hide();
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            updates::installed_build,
            updates::check_release,
            updates::install_release,
            companion::compact_window,
            companion::sound_deck,
            companion::sound_shortcuts,
            sound::sound_load,
            sound::sound_setup,
            sound::sound_stop,
            sound::sound_play,
            sound::sound_obs,
            automation::automation_configure,
            automation::automation_show,
            live::live_detach,
            live::live_start,
            live::live_read,
            live::live_stop,
            live::live_tune,
            screen::live_displays,
            voice::voice_start,
            voice::voice_stop,
            voice::voice_meter,
            voice::voice_update,
            voice::voice_output,
            voice::voice_sample,
            voice::voice_record,
            motion::generate_motion,
            commands::export_library,
            commands::list_devices,
            commands::list_profiles,
            commands::set_effect,
            commands::stop_effect,
            commands::playback_metrics,
            commands::read_mic,
            platform::audio_levels,
            mixer::mixer_snapshot,
            mixer::mixer_change,
            platform::startup,
            commands::send_config,
            commands::send_eq,
            commands::preview_frame,
            commands::import_effect,
            media::media_begin,
            media::media_cancel,
            media::media_upload,
            media::media_decode,
            media::play_media,
        ])
        .run(tauri::generate_context!())
        .expect("failed to run FIFINE Studio");
}
