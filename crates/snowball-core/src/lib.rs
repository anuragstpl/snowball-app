//! Snowball's engine: the debts you owe, the payments you log, and the month-by-month plan
//! that says when each debt is gone.
//!
//! Money is kept in whole cents (`i64`) so totals never drift; interest is worked out each
//! month from the APR and rounded to the cent, the way lenders do it.

pub mod book;
pub mod plan;

pub use book::{Book, Debt, Kind, Payment, Settings};
pub use plan::{compare, simulate, Month, Plan, Strategy};
