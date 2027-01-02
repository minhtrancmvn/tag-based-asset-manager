mod app_data_file;
mod app_updates;
mod backend;
mod card_views;
mod catalog_cache;
mod document_preview;
mod drop_in;
mod favorite_folders;
mod file_id;
mod folder_pictures;
mod group_columns;
mod last_folders;
mod layout_prefs;
mod legacy_office;
mod manifest;
mod media_stream;
mod mkv_index;
mod mkv_subtitles;
mod model_facts;
mod model_mesh;
mod mp4_boxes;
mod mp4_subtitles;
mod player_prefs;
mod print_facts;
mod program_prefs;
mod reconcile;
mod reconcile_apply;
mod shown_path;
mod sightings;
mod single_groups;
mod sound_tracks;
mod step_helper;
mod step_mesh;
mod subtitles;
mod tag_colors;
mod tag_keys;
mod thumbnail_cache;
mod tiff_picture;
mod trash_place;
mod usage;
mod watch;
mod watch_places;
mod web_link;
mod window_place;

use tauri::Manager;

/// Runs the STEP preview helper instead of the app when the executable was started as one (see `step_helper.rs`).
/// Returns the exit code then; `None` means start the app.
pub fn run_helper_if_requested() -> Option<i32> {
    let first = std::env::args_os().nth(1)?;
    (first == step_helper::HELPER_FLAG).then(step_helper::helper_main)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Release builds only, so `pnpm tauri dev` can run beside an installed copy.
    // Must be the first plugin: a second launch focuses the running window and
    // exits before anything else starts.
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(app_updates::UpdateState::default())
        .manage(watch::WatchState::default())
        .manage(drop_in::DropState::default())
        .on_window_event(|window, event| {
            if let Some(place) = window.try_state::<window_place::WindowPlace>() {
                place.on_event(window, event);
            }
            if let tauri::WindowEvent::DragDrop(event) = event {
                let scale = window.scale_factor().unwrap_or(1.0);
                let height = window
                    .inner_size()
                    .map_or(0.0, |size| f64::from(size.height) / scale);
                let dropped = window
                    .state::<drop_in::DropState>()
                    .on_event(event, scale, height);
                // The other program stays in front after a drop, and the first click in the dialog would only change that.
                if dropped {
                    let _ = window.set_focus();
                }
            }
        })
        .manage(media_stream::MediaRegistry::default())
        // Plays a video the webview was given a token for, in byte ranges; see `media_stream`.
        .register_asynchronous_uri_scheme_protocol(
            media_stream::SCHEME,
            |context, request, responder| {
                let app = context.app_handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let state = app.state::<backend::BackendState>();
                    let registry = app.state::<media_stream::MediaRegistry>();
                    responder.respond(backend::serve_media_request(&state, &registry, &request));
                });
            },
        )
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let mut backend = backend::BackendState::load(data_dir.join("settings.json"))?;
            backend.sweep_sightings();
            backend.sweep_watch_places();
            backend.sweep_move_work();
            // Without a cache folder the pictures stay beside the settings.
            backend.keep_thumbnails_in(&app.path().app_cache_dir().unwrap_or(data_dir.clone()));
            let usage = usage::UsageState::for_app(backend.usage_stop_flag());
            let (consent, client_id) = backend.usage_settings();
            app.manage(backend);
            app.manage(backend::ImportState::default());
            app.manage(layout_prefs::LayoutStore::new(&data_dir));
            app.manage(player_prefs::PlayerStore::new(&data_dir));
            app.manage(last_folders::FolderStore::new(&data_dir));
            app.manage(favorite_folders::FavoriteStore::new(&data_dir));
            app.manage(tag_colors::TagColorStore::new(&data_dir));
            app.manage(single_groups::SingleGroupStore::new(&data_dir));
            app.manage(folder_pictures::FolderPictureStore::new(&data_dir));
            app.manage(card_views::CardViewStore::new(&data_dir));
            app.manage(group_columns::GroupColumnStore::new(&data_dir));
            app.manage(tag_keys::TagKeyStore::new(&data_dir));
            app.manage(program_prefs::ProgramStore::new(&data_dir));
            app.manage(backend::ListedPrograms::default());
            // A stored opt-in resumes sending and records `app_open`.
            usage.restore(consent, client_id);
            app.manage(usage);
            let place = window_place::WindowPlace::new(&data_dir);
            if let Some(window) = app.get_webview_window("main") {
                place.restore(&window.as_ref().window());
            }
            app.manage(place);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_updates::check_for_updates,
            app_updates::install_update,
            backend::library_state,
            backend::set_app_theme,
            layout_prefs::load_layout,
            layout_prefs::save_layout,
            player_prefs::load_player_prefs,
            player_prefs::save_player_prefs,
            last_folders::load_last_folders,
            last_folders::save_last_folders,
            favorite_folders::load_favorite_folders,
            favorite_folders::save_favorite_folders,
            single_groups::load_single_groups,
            single_groups::save_single_groups,
            folder_pictures::load_folder_pictures,
            folder_pictures::save_folder_pictures,
            card_views::load_card_views,
            card_views::save_card_views,
            group_columns::load_group_columns,
            group_columns::save_group_columns,
            tag_keys::load_tag_keys,
            tag_keys::save_tag_keys,
            tag_colors::load_tag_colors,
            tag_colors::save_tag_colors,
            backend::choose_library,
            backend::activate_library,
            backend::remove_library,
            backend::scan_library,
            backend::load_saved_catalog,
            backend::load_saved_thumbnail,
            backend::save_thumbnail,
            backend::load_watch_place,
            backend::save_watch_place,
            backend::cancel_scan,
            backend::refresh_library,
            reconcile_apply::reconcile_missing,
            watch::watch_library,
            watch::unwatch_library,
            backend::choose_files,
            backend::wait_for_unpacking,
            drop_in::watch_drops,
            drop_in::forget_drop,
            backend::preview_drop,
            backend::add_dropped,
            web_link::open_web_link,
            backend::find_duplicates,
            backend::delete_assets,
            backend::undo_delete,
            backend::rename_assets,
            backend::move_assets,
            backend::create_folder,
            backend::list_move_folders,
            backend::create_move_folder,
            backend::move_to_library,
            backend::undo_library_move,
            backend::preview_asset,
            backend::preview_model,
            backend::preview_model_thumbnail,
            backend::preview_document,
            backend::preview_zip,
            backend::preview_model_facts,
            backend::preview_print,
            backend::zip_names,
            backend::preview_zip_item,
            backend::preview_zip_model,
            backend::preview_pdf,
            backend::prepare_video,
            backend::prepare_video_thumbnail,
            backend::load_subtitles,
            backend::load_inside_subtitles,
            backend::edit_tags,
            backend::edit_notes,
            backend::bulk_edit_tags,
            backend::change_tags,
            backend::change_notes,
            backend::upsert_saved_search,
            backend::delete_saved_search,
            backend::set_category_pinned,
            backend::rename_pinned_category,
            backend::asset_action,
            backend::list_programs,
            backend::open_with,
            backend::drag_out,
            backend::copy_files,
            backend::file_source,
            backend::paste_files,
            backend::choose_program,
            backend::validate_metadata,
            backend::reconnect_targets,
            backend::reconnect_asset,
            backend::remove_missing_entry,
            backend::export_metadata,
            backend::preview_backup_import,
            backend::apply_backup_import,
            backend::undo_backup_import,
            backend::preview_tag_rename,
            backend::apply_tag_rename,
            usage::track_usage,
            usage::set_usage_consent,
        ])
        .build(tauri::generate_context!())
        .expect("error while running the asset manager")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<window_place::WindowPlace>().save();
            }
        });
}
