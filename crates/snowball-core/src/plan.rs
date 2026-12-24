//! The payoff plan. Each month: interest is added to every balance, every debt gets its
//! minimum, and whatever is left of the monthly budget goes to the first debt in the payoff
//! order. When a debt is gone its minimum is freed up and rolls into the next one: the
//! snowball.

use crate::book::Book;
use serde::{Deserialize, Serialize};

/// Plans stop after 50 years: past that the payments do not keep up with the interest.
const MAX_MONTHS: u32 = 600;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Strategy {
    /// Smallest balance first: quick wins.
    #[default]
    Snowball,
    /// Highest interest first: the least interest paid.
    Avalanche,
    /// Your own order.
    Custom,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Month {
    pub year: i32,
    /// 1 to 12.
    pub month: u32,
}

impl Month {
    pub fn new(year: i32, month: u32) -> Month {
        Month { year, month: month.clamp(1, 12) }
    }

    pub fn add(self, n: u32) -> Month {
        let i = self.year as i64 * 12 + (self.month as i64 - 1) + n as i64;
        Month { year: (i.div_euclid(12)) as i32, month: (i.rem_euclid(12) + 1) as u32 }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Payoff {
    pub debt_id: String,
    /// The month the last payment is made; `None` if it is never paid off.
    pub month: Option<Month>,
    /// How many months from now.
    pub months: Option<u32>,
    /// Interest this debt will still cost, in cents.
    pub interest: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct YearPoint {
    /// `None` for today's balance.
    pub year: Option<i32>,
    pub balance: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub month: Month,
    pub debt_id: String,
    pub payment: i64,
    pub interest: i64,
    pub balance: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub strategy: Strategy,
    pub budget: i64,
    pub first_month: Month,
    /// Months of payments until everything is paid (0 with nothing owed).
    pub months: u32,
    /// The month of the very last payment; `None` if the plan never finishes.
    pub debt_free: Option<Month>,
    pub total_interest: i64,
    pub total_paid: i64,
    /// The budget does not cover every minimum payment.
    pub short_budget: bool,
    pub order: Vec<String>,
    pub payoffs: Vec<Payoff>,
    pub yearly: Vec<YearPoint>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub schedule: Vec<Row>,
}

impl Plan {
    pub fn payoff(&self, id: &str) -> Option<&Payoff> {
        self.payoffs.iter().find(|p| p.debt_id == id)
    }
}

/// Runs the plan from `first_month` (the first month a payment is made). With `rows`, the
/// month-by-month schedule is kept too (for the CSV export).
pub fn simulate(book: &Book, strategy: Strategy, budget: i64, first_month: Month, rows: bool) -> Plan {
    let order = book.order(strategy);
    let debts: Vec<_> = book.debts.iter().filter(|d| d.balance > 0).collect();
    let mut bal: Vec<i64> = debts.iter().map(|d| d.balance).collect();
    let mut interest = vec![0i64; debts.len()];
    let mut done: Vec<Option<u32>> = vec![None; debts.len()];
    let rank: Vec<usize> = order.iter().filter_map(|id| debts.iter().position(|d| &d.id == id)).collect();
    let budget = budget.max(0);
    let mins: i64 = debts.iter().map(|d| d.min_payment).sum();

    let mut plan = Plan {
        strategy,
        budget,
        first_month,
        months: 0,
        debt_free: None,
        total_interest: 0,
        total_paid: 0,
        short_budget: budget < mins,
        order,
        payoffs: Vec::new(),
        yearly: vec![YearPoint { year: None, balance: bal.iter().sum() }],
        schedule: Vec::new(),
    };

    let mut m = 0u32;
    while bal.iter().any(|&b| b > 0) && m < MAX_MONTHS {
        let month = first_month.add(m);
        let mut paid = vec![0i64; debts.len()];
        let mut int_now = vec![0i64; debts.len()];
        for (i, d) in debts.iter().enumerate() {
            if bal[i] > 0 {
                let int = (bal[i] as f64 * d.apr / 1200.0).round() as i64;
                bal[i] += int;
                int_now[i] = int;
                interest[i] += int;
                plan.total_interest += int;
            }
        }
        let mut left = budget;
        // Minimums first, in payoff order so a short budget still favours the target.
        for &i in &rank {
            if bal[i] > 0 && left > 0 {
                let p = debts[i].min_payment.min(bal[i]).min(left);
                bal[i] -= p;
                paid[i] += p;
                left -= p;
            }
        }
        // Everything left goes down the order: the snowball.
        for &i in &rank {
            if left == 0 {
                break;
            }
            if bal[i] > 0 {
                let p = bal[i].min(left);
                bal[i] -= p;
                paid[i] += p;
                left -= p;
            }
        }
        plan.total_paid += budget - left;
        for i in 0..debts.len() {
            if bal[i] == 0 && done[i].is_none() {
                done[i] = Some(m + 1);
            }
            if rows && (paid[i] > 0 || int_now[i] > 0) {
                plan.schedule.push(Row {
                    month,
                    debt_id: debts[i].id.clone(),
                    payment: paid[i],
                    interest: int_now[i],
                    balance: bal[i],
                });
            }
        }
        m += 1;
        let total: i64 = bal.iter().sum();
        if month.month == 12 || total == 0 {
            plan.yearly.push(YearPoint { year: Some(month.year), balance: total });
        }
        if budget == 0 {
            break;
        }
    }

    if bal.iter().all(|&b| b == 0) {
        plan.months = m;
        plan.debt_free = if m == 0 { None } else { Some(first_month.add(m - 1)) };
    } else {
        plan.months = MAX_MONTHS;
    }
    for (i, d) in debts.iter().enumerate() {
        plan.payoffs.push(Payoff {
            debt_id: d.id.clone(),
            months: done[i],
            month: done[i].map(|n| first_month.add(n - 1)),
            interest: interest[i],
        });
    }
    plan
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub snowball: Plan,
    pub avalanche: Plan,
    pub custom: Plan,
    /// A round extra amount to suggest, in cents (about 8 % of the budget).
    pub bump: i64,
    /// The debt-free month with `bump` more each month, on the chosen strategy.
    pub bumped: Option<Month>,
}

/// Every strategy side by side, plus what a little more each month would do.
pub fn compare(book: &Book, first_month: Month) -> Comparison {
    let b = book.settings.budget;
    let bump = nice_bump(b);
    let bumped = simulate(book, book.settings.strategy, b + bump, first_month, false).debt_free;
    Comparison {
        snowball: simulate(book, Strategy::Snowball, b, first_month, false),
        avalanche: simulate(book, Strategy::Avalanche, b, first_month, false),
        custom: simulate(book, Strategy::Custom, b, first_month, false),
        bump,
        bumped,
    }
}

/// About 8 % of the budget, rounded to a friendly step (5, 10, 20, 25, 50, 100, …).
pub fn nice_bump(budget: i64) -> i64 {
    let target = (budget as f64 * 0.08 / 100.0).max(5.0);
    let mut best = 5.0f64;
    let mut scale = 1.0f64;
    'outer: loop {
        for step in [5.0, 10.0, 20.0, 25.0, 50.0] {
            let v = step * scale;
            if v > target * 1.3 {
                break 'outer;
            }
            best = v;
        }
        scale *= 10.0;
    }
    (best * 100.0) as i64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::book::Debt;

    fn debt(id: &str, bal: i64, apr: f64, min: i64) -> Debt {
        Debt { id: id.into(), name: id.into(), balance: bal, apr, min_payment: min, ..Default::default() }
    }

    fn sample() -> Book {
        let mut b = Book::default();
        b.upsert_debt(debt("store", 64_000, 24.9, 3_500));
        b.upsert_debt(debt("student", 390_000, 4.5, 6_000));
        b.upsert_debt(debt("card", 428_000, 21.5, 11_000));
        b.upsert_debt(debt("car", 960_000, 6.9, 28_500));
        b.settings.budget = 65_000;
        b
    }

    #[test]
    fn months_add() {
        assert_eq!(Month::new(2026, 12).add(1), Month::new(2027, 1));
        assert_eq!(Month::new(2027, 1).add(0), Month::new(2027, 1));
        assert_eq!(Month::new(2027, 1).add(35), Month::new(2029, 12));
    }

    #[test]
    fn single_debt_no_interest() {
        let mut b = Book::default();
        b.upsert_debt(debt("a", 100_000, 0.0, 10_000));
        let p = simulate(&b, Strategy::Snowball, 25_000, Month::new(2027, 1), true);
        assert_eq!(p.months, 4); // 250 + 250 + 250 + 250
        assert_eq!(p.debt_free, Some(Month::new(2027, 4)));
        assert_eq!(p.total_interest, 0);
        assert_eq!(p.total_paid, 100_000);
        assert_eq!(p.schedule.len(), 4);
        assert_eq!(p.schedule[3].balance, 0);
    }

    #[test]
    fn interest_is_monthly_apr() {
        let mut b = Book::default();
        b.upsert_debt(debt("a", 120_000, 12.0, 0));
        // 1 % a month: 1 200.00 → first interest 12.00
        let p = simulate(&b, Strategy::Snowball, 60_000, Month::new(2027, 1), true);
        assert_eq!(p.schedule[0].interest, 1_200);
        assert_eq!(p.months, 3);
        assert!(p.total_interest > 1_200 && p.total_interest < 2_500);
    }

    #[test]
    fn avalanche_never_costs_more_interest() {
        let b = sample();
        let s = simulate(&b, Strategy::Snowball, 65_000, Month::new(2027, 1), false);
        let a = simulate(&b, Strategy::Avalanche, 65_000, Month::new(2027, 1), false);
        assert!(a.total_interest <= s.total_interest, "{} vs {}", a.total_interest, s.total_interest);
        assert!(s.debt_free.is_some() && a.debt_free.is_some());
        // The store card is cleared first in both.
        let store = s.payoff("store").unwrap().months.unwrap();
        assert!(store <= 4, "store card in {store} months");
        // Everything is paid; the plan ends with the last debt.
        let last = s.payoffs.iter().filter_map(|p| p.months).max().unwrap();
        assert_eq!(last, s.months);
        assert_eq!(s.yearly.last().unwrap().balance, 0);
        assert_eq!(s.yearly[0].balance, b.owed());
    }

    #[test]
    fn short_budget_never_finishes() {
        let mut b = Book::default();
        b.upsert_debt(debt("a", 1_000_000, 30.0, 1_000));
        let p = simulate(&b, Strategy::Snowball, 1_000, Month::new(2027, 1), false);
        assert_eq!(p.debt_free, None);
        assert_eq!(p.months, MAX_MONTHS);
        let p = simulate(&b, Strategy::Snowball, 0, Month::new(2027, 1), false);
        assert_eq!(p.debt_free, None);
        assert!(p.short_budget);
    }

    #[test]
    fn nothing_owed() {
        let p = simulate(&Book::default(), Strategy::Snowball, 10_000, Month::new(2027, 1), false);
        assert_eq!(p.months, 0);
        assert_eq!(p.debt_free, None);
    }

    #[test]
    fn more_money_is_never_slower() {
        let b = sample();
        let c = compare(&b, Month::new(2027, 1));
        assert_eq!(c.bump, 5_000);
        assert!(c.bumped.unwrap() <= c.snowball.debt_free.unwrap());
    }

    #[test]
    fn bumps() {
        assert_eq!(nice_bump(65_000), 5_000);
        assert_eq!(nice_bump(10_000), 1_000);
        assert_eq!(nice_bump(300_000), 25_000);
        assert_eq!(nice_bump(0), 500);
    }
}
