//! The book: your debts, the payments you have logged, and your settings. Saved as one JSON
//! file; a damaged or missing file starts an empty book instead of failing.

use crate::plan::Strategy;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    CreditCard,
    StoreCard,
    CarLoan,
    StudentLoan,
    Mortgage,
    PersonalLoan,
    Medical,
    #[default]
    Other,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Debt {
    pub id: String,
    pub name: String,
    pub kind: Kind,
    /// What is owed now, in cents.
    pub balance: i64,
    /// What was owed when the debt was added (for its progress bar), in cents.
    pub start_balance: i64,
    /// Annual percentage rate, e.g. 21.5 for 21.5 %.
    pub apr: f64,
    /// Minimum monthly payment, in cents.
    pub min_payment: i64,
    pub created_ms: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Payment {
    pub id: String,
    pub debt_id: String,
    /// Cents.
    pub amount: i64,
    pub date_ms: i64,
    pub note: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// What you can put towards your debts each month, in cents.
    pub budget: i64,
    pub strategy: Strategy,
    /// ISO 4217 code, chosen by the screens from the phone's region.
    pub currency: String,
    /// Debt ids in your own payoff order (used by `Strategy::Custom`).
    pub custom_order: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { budget: 0, strategy: Strategy::Snowball, currency: String::new(), custom_order: Vec::new() }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Book {
    pub debts: Vec<Debt>,
    pub payments: Vec<Payment>,
    pub settings: Settings,
}

impl Book {
    pub fn load(path: &Path) -> Book {
        std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    /// Writes to a temporary file first, so a crash mid-save never loses the book.
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec(self)?)?;
        std::fs::rename(&tmp, path)
    }

    pub fn debt(&self, id: &str) -> Option<&Debt> {
        self.debts.iter().find(|d| d.id == id)
    }

    /// Adds a debt, or updates the one with the same id. A new debt gets the budget raised
    /// to at least the sum of all minimums.
    pub fn upsert_debt(&mut self, mut d: Debt) {
        d.balance = d.balance.max(0);
        d.min_payment = d.min_payment.max(0);
        d.apr = if d.apr.is_finite() { d.apr.clamp(0.0, 200.0) } else { 0.0 };
        d.name = d.name.trim().chars().take(60).collect();
        if d.name.is_empty() {
            d.name = "Debt".into();
        }
        match self.debts.iter_mut().find(|x| x.id == d.id) {
            Some(x) => {
                // Editing the balance up past the starting balance moves the start too.
                d.start_balance = x.start_balance.max(d.balance);
                d.created_ms = x.created_ms;
                *x = d;
            }
            None => {
                d.start_balance = d.balance;
                if !self.settings.custom_order.contains(&d.id) {
                    self.settings.custom_order.push(d.id.clone());
                }
                self.debts.push(d);
            }
        }
        let mins = self.min_total();
        if self.settings.budget < mins {
            self.settings.budget = mins;
        }
    }

    pub fn remove_debt(&mut self, id: &str) {
        self.debts.retain(|d| d.id != id);
        self.payments.retain(|p| p.debt_id != id);
        self.settings.custom_order.retain(|x| x != id);
    }

    /// Logs a payment and takes it off the debt's balance.
    pub fn add_payment(&mut self, p: Payment) -> Result<(), String> {
        if p.amount <= 0 {
            return Err("The amount must be more than zero".into());
        }
        let d = self.debts.iter_mut().find(|d| d.id == p.debt_id).ok_or("That debt is gone")?;
        d.balance = (d.balance - p.amount).max(0);
        self.payments.push(p);
        Ok(())
    }

    /// Removes a logged payment and puts its amount back on the debt.
    pub fn remove_payment(&mut self, id: &str) {
        if let Some(i) = self.payments.iter().position(|p| p.id == id) {
            let p = self.payments.remove(i);
            if let Some(d) = self.debts.iter_mut().find(|d| d.id == p.debt_id) {
                d.balance += p.amount;
                d.start_balance = d.start_balance.max(d.balance);
            }
        }
    }

    pub fn min_total(&self) -> i64 {
        self.debts.iter().filter(|d| d.balance > 0).map(|d| d.min_payment).sum()
    }

    pub fn owed(&self) -> i64 {
        self.debts.iter().map(|d| d.balance).sum()
    }

    pub fn paid(&self) -> i64 {
        self.payments.iter().map(|p| p.amount).sum()
    }

    /// The payoff order for a strategy, decided once from today's balances.
    pub fn order(&self, s: Strategy) -> Vec<String> {
        let mut ds: Vec<&Debt> = self.debts.iter().filter(|d| d.balance > 0).collect();
        match s {
            Strategy::Snowball => ds.sort_by(|a, b| {
                a.balance.cmp(&b.balance).then(b.apr.partial_cmp(&a.apr).unwrap_or(std::cmp::Ordering::Equal))
            }),
            Strategy::Avalanche => ds.sort_by(|a, b| {
                b.apr.partial_cmp(&a.apr).unwrap_or(std::cmp::Ordering::Equal).then(a.balance.cmp(&b.balance))
            }),
            Strategy::Custom => {
                let pos = |id: &str| self.settings.custom_order.iter().position(|x| x == id).unwrap_or(usize::MAX);
                ds.sort_by_key(|d| (pos(&d.id), d.created_ms));
            }
        }
        ds.into_iter().map(|d| d.id.clone()).collect()
    }

    /// Moves a debt one place up (-1) or down (+1) in your own order.
    pub fn move_custom(&mut self, id: &str, by: i32) {
        // Start from the order currently shown, so moving always matches the screen.
        let mut order = self.order(Strategy::Custom);
        for d in &self.debts {
            if !order.contains(&d.id) {
                order.push(d.id.clone());
            }
        }
        if let Some(i) = order.iter().position(|x| x == id) {
            let j = i as i64 + by as i64;
            if j >= 0 && (j as usize) < order.len() {
                order.swap(i, j as usize);
            }
        }
        self.settings.custom_order = order;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn debt(id: &str, bal: i64, apr: f64, min: i64) -> Debt {
        Debt { id: id.into(), name: id.into(), balance: bal, apr, min_payment: min, ..Default::default() }
    }

    #[test]
    fn payments_move_balances_and_undo() {
        let mut b = Book::default();
        b.upsert_debt(debt("card", 64_000, 24.9, 3_500));
        assert_eq!(b.settings.budget, 3_500, "budget raised to the minimums");
        b.add_payment(Payment { id: "p1".into(), debt_id: "card".into(), amount: 10_000, ..Default::default() }).unwrap();
        assert_eq!(b.debt("card").unwrap().balance, 54_000);
        assert_eq!(b.paid(), 10_000);
        b.remove_payment("p1");
        assert_eq!(b.debt("card").unwrap().balance, 64_000);
        assert!(b.add_payment(Payment { debt_id: "card".into(), amount: 0, ..Default::default() }).is_err());
        assert!(b.add_payment(Payment { debt_id: "nope".into(), amount: 5, ..Default::default() }).is_err());
    }

    #[test]
    fn orders() {
        let mut b = Book::default();
        b.upsert_debt(debt("car", 960_000, 6.9, 28_500));
        b.upsert_debt(debt("store", 64_000, 24.9, 3_500));
        b.upsert_debt(debt("card", 428_000, 21.5, 11_000));
        b.upsert_debt(debt("student", 390_000, 4.5, 6_000));
        assert_eq!(b.order(Strategy::Snowball), ["store", "student", "card", "car"]);
        assert_eq!(b.order(Strategy::Avalanche), ["store", "card", "car", "student"]);
        assert_eq!(b.order(Strategy::Custom), ["car", "store", "card", "student"]);
        b.move_custom("student", -1);
        assert_eq!(b.order(Strategy::Custom), ["car", "store", "student", "card"]);
        b.move_custom("car", -1);
        assert_eq!(b.order(Strategy::Custom)[0], "car");
    }

    #[test]
    fn save_and_load() {
        let dir = std::env::temp_dir().join(format!("snowball-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("book.json");
        let mut b = Book::default();
        b.upsert_debt(debt("a", 100, 1.0, 10));
        b.save(&p).unwrap();
        assert_eq!(Book::load(&p), b);
        std::fs::write(&p, b"not json").unwrap();
        assert_eq!(Book::load(&p), Book::default());
        let _ = std::fs::remove_dir_all(dir);
    }
}
