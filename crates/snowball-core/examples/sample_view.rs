//! Prints a sample view (four debts, a few payments) for the browser preview of the screens:
//!   cargo run --example sample_view > ../../src/sample-view.json
use snowball_core::plan::compare;
use snowball_core::{Book, Debt, Kind, Month, Payment};

fn main() {
    let mut b = Book::default();
    let add = |b: &mut Book, id: &str, name: &str, kind: Kind, bal: i64, apr: f64, min: i64| {
        b.upsert_debt(Debt { id: id.into(), name: name.into(), kind, balance: bal, apr, min_payment: min, ..Default::default() });
    };
    add(&mut b, "store", "Store card", Kind::StoreCard, 125_000, 24.9, 3_500);
    add(&mut b, "student", "Student loan", Kind::StudentLoan, 450_000, 4.5, 6_000);
    add(&mut b, "card", "Credit card", Kind::CreditCard, 520_000, 21.5, 11_000);
    add(&mut b, "car", "Car loan", Kind::CarLoan, 1_120_000, 6.9, 28_500);
    b.settings.budget = 65_000;
    b.settings.currency = "USD".into();
    let day = 86_400_000i64;
    let base = 1_798_000_000_000i64;
    for (i, (id, amt)) in [("store", 30_500), ("store", 30_500), ("card", 82_000), ("student", 60_000), ("car", 160_000), ("card", 85_000), ("car", 170_000), ("student", 80_000)].iter().enumerate() {
        b.add_payment(Payment { id: format!("p{i}"), debt_id: id.to_string(), amount: *amt, date_ms: base - (i as i64) * 9 * day, note: String::new() }).unwrap();
    }
    let first = Month::new(2027, 1);
    let v = serde_json::json!({
        "book": b,
        "owed": b.owed(),
        "paid": b.paid(),
        "minTotal": b.min_total(),
        "firstMonth": first,
        "plans": compare(&b, first),
    });
    println!("{}", serde_json::to_string_pretty(&v).unwrap());
}
