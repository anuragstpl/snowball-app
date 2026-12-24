//! Snowball: the app's commands. The book (debts, payments, settings) lives here and is
//! saved after every change; each command answers with a fresh view: the book plus every
//! strategy's plan, so the screens never do money arithmetic themselves.

use serde::{Deserialize, Serialize};
use snowball_core::plan::{compare, Comparison};
use snowball_core::{simulate, Book, Debt, Month, Payment, Strategy};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, State};

struct App {
    book: Mutex<Book>,
    data: PathBuf,
    cache: PathBuf,
}

type Res<T> = Result<T, String>;

impl App {
    fn path(&self) -> PathBuf {
        self.data.join("book.json")
    }

    fn save(&self, b: &Book) -> Res<()> {
        b.save(&self.path()).map_err(|e| format!("Could not save: {e}"))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct View {
    book: Book,
    owed: i64,
    paid: i64,
    min_total: i64,
    first_month: Month,
    plans: Comparison,
}

fn view(b: &Book, first: Month) -> View {
    View {
        owed: b.owed(),
        paid: b.paid(),
        min_total: b.min_total(),
        first_month: first,
        plans: compare(b, first),
        book: b.clone(),
    }
}

/// The screens send the first month a payment will be made (next month, in the phone's
/// own time zone).
#[derive(Deserialize, Clone, Copy)]
struct First {
    year: i32,
    month: u32,
}

impl From<First> for Month {
    fn from(f: First) -> Month {
        Month::new(f.year, f.month)
    }
}

fn change(state: &State<App>, first: First, f: impl FnOnce(&mut Book) -> Res<()>) -> Res<View> {
    let mut b = state.book.lock().unwrap();
    let mut next = b.clone();
    f(&mut next)?;
    state.save(&next)?;
    *b = next;
    Ok(view(&b, first.into()))
}

fn safe_id(id: &str) -> Res<()> {
    if !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        Ok(())
    } else {
        Err("bad id".into())
    }
}

#[tauri::command]
fn state(state: State<App>, first: First) -> View {
    let b = state.book.lock().unwrap();
    view(&b, first.into())
}

#[tauri::command]
fn save_debt(state: State<App>, first: First, debt: Debt) -> Res<View> {
    safe_id(&debt.id)?;
    change(&state, first, |b| {
        b.upsert_debt(debt);
        Ok(())
    })
}

#[tauri::command]
fn delete_debt(state: State<App>, first: First, id: String) -> Res<View> {
    change(&state, first, |b| {
        b.remove_debt(&id);
        Ok(())
    })
}

#[tauri::command]
fn move_debt(state: State<App>, first: First, id: String, by: i32) -> Res<View> {
    change(&state, first, |b| {
        b.move_custom(&id, by.signum());
        Ok(())
    })
}

#[tauri::command]
fn log_payment(state: State<App>, first: First, payment: Payment) -> Res<View> {
    safe_id(&payment.id)?;
    change(&state, first, |b| b.add_payment(payment))
}

#[tauri::command]
fn delete_payment(state: State<App>, first: First, id: String) -> Res<View> {
    change(&state, first, |b| {
        b.remove_payment(&id);
        Ok(())
    })
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct SettingsPatch {
    budget: Option<i64>,
    strategy: Option<Strategy>,
    currency: Option<String>,
}

#[tauri::command]
fn set_settings(state: State<App>, first: First, patch: SettingsPatch) -> Res<View> {
    change(&state, first, |b| {
        if let Some(v) = patch.budget {
            b.settings.budget = v.clamp(0, 1_000_000_000_00);
        }
        if let Some(s) = patch.strategy {
            b.settings.strategy = s;
        }
        if let Some(c) = patch.currency {
            if c.len() == 3 && c.chars().all(|c| c.is_ascii_uppercase()) {
                b.settings.currency = c;
            }
        }
        Ok(())
    })
}

#[tauri::command]
fn reset(state: State<App>, first: First) -> Res<View> {
    change(&state, first, |b| {
        let currency = b.settings.currency.clone();
        *b = Book::default();
        b.settings.currency = currency;
        Ok(())
    })
}

/// Writes the month-by-month schedule of the chosen plan as a CSV file for the share sheet.
/// Amounts are plain numbers (major units) so any spreadsheet can read them.
#[tauri::command]
fn export_csv(state: State<App>, first: First) -> Res<String> {
    let b = state.book.lock().unwrap();
    let plan = simulate(&b, b.settings.strategy, b.settings.budget, first.into(), true);
    let mut out = String::from("Month,Debt,Payment,Interest,Balance\n");
    let money = |c: i64| format!("{}.{:02}", c / 100, (c % 100).abs());
    for r in &plan.schedule {
        let name = b.debt(&r.debt_id).map(|d| d.name.replace('"', "\"\"")).unwrap_or_default();
        out.push_str(&format!(
            "{}-{:02},\"{}\",{},{},{}\n",
            r.month.year,
            r.month.month,
            name,
            money(r.payment),
            money(r.interest),
            money(r.balance)
        ));
    }
    let dir = state.cache.join("share");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("snowball-payoff-plan.csv");
    std::fs::write(&path, out).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

fn app_dirs(app: &tauri::App) -> (PathBuf, PathBuf) {
    let p = app.path();
    let data = p.app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("snowball"));
    let cache = p.app_cache_dir().unwrap_or_else(|_| data.join("cache"));
    (data, cache)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_mobilekit::init())
        .setup(|app| {
            let (data, cache) = app_dirs(app);
            let _ = std::fs::create_dir_all(&data);
            let _ = std::fs::create_dir_all(&cache);
            let book = Book::load(&data.join("book.json"));
            app.manage(App { book: Mutex::new(book), data, cache });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            state,
            save_debt,
            delete_debt,
            move_debt,
            log_payment,
            delete_payment,
            set_settings,
            reset,
            export_csv,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Snowball");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids() {
        assert!(safe_id("d-1a_2").is_ok());
        assert!(safe_id("../x").is_err());
        assert!(safe_id("").is_err());
    }
}
