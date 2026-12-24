# Snowball

A debt payoff planner for Android and iOS. Add your debts (balance, interest rate, minimum
payment), set what you can pay each month, and Snowball shows the month you will be
debt-free, when each debt is gone and how much interest you will pay. Compare the
snowball method (smallest balance first) with the avalanche method (highest interest
first), or use your own order. Log payments as you make them and watch the date move.
Free, with one banner ad: no subscription, no account, no bank login.

Built with [Tauri 2](https://tauri.app): a Rust core shared by Android and iOS, and an
HTML/TypeScript interface.

## What it fixes

The 1- and 2-star reviews of popular paid debt planners keep coming back to the same
things, so:

- **"Avalanche and custom order are behind a paywall"**: every method is free.
- **"It wants my bank login"**: it never connects to a bank; everything stays on the phone.
- **"The numbers don't match my statements"**: interest is worked out monthly from the APR
  and rounded to the cent, the way lenders do, and balances update with every payment
  you log.
- **"I can't get my plan out"**: share the month-by-month schedule as a CSV file.

## Layout

| Path | What |
| --- | --- |
| `crates/snowball-core` | Debts, payments, payoff orders and the month-by-month plan (with tests) |
| `src-tauri` | App commands: the book, plans for every strategy, CSV export |
| `plugins/mobilekit` | Native bits: AdMob banner, insets, share sheet, rating prompt (Kotlin + Swift) |
| `src` | Screens: plan, debts, payments, sheets |
| `branding` | Icon and store graphics |

## Build

```
npm ci
npm run tauri android build -- --aab
```

Tests: `cargo test --manifest-path crates/snowball-core/Cargo.toml`.
Browser preview of the screens with a sample plan: `npm run dev`.

Privacy policy: [PRIVACY.md](PRIVACY.md).
