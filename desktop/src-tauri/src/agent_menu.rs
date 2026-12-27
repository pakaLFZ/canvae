//! The item "Copy a line for your agent" in the app's own menu, for macOS's menu bar (agent_door.rs has the line).

use tauri::menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem};
use tauri::AppHandle;

const ITEM: &str = "agent-line";

/// Puts the item at this place of the first menu, below About and what follows it.
pub fn add(app: &AppHandle, name: &'static str, place: usize) -> tauri::Result<()> {
    let menu = match app.menu() {
        Some(menu) => menu,
        None => Menu::default(app)?,
    };
    if let Some(MenuItemKind::Submenu(first)) = menu.items()?.into_iter().next() {
        first.insert(&MenuItem::with_id(app, ITEM, "Copy a line for your agent", true, None::<&str>)?, place)?;
        if !matches!(first.items()?.get(place + 1), Some(MenuItemKind::Predefined(next)) if next.text()?.is_empty()) {
            first.insert(&PredefinedMenuItem::separator(app)?, place + 1)?;
        }
    }
    app.set_menu(menu)?;
    app.on_menu_event(move |_, event| {
        if event.id().as_ref() == ITEM {
            std::thread::spawn(move || crate::agent_door::copy(name));
        }
    });
    Ok(())
}
