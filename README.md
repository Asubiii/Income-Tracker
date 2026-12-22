# Tip Tracker

A phone-friendly website for servers. Take a photo of a "Shift Review Summary" receipt,
check the numbers, and see an estimated paycheck for each pay period.

- Everyone makes their own account with a username and a 4-digit code.
- Receipt photos are read on the phone. They are never uploaded or saved.
- Until a database is connected, the site runs in preview mode and saves only in the
  browser it is opened in.

## How the estimate works

- Shift total = card tips + cash tips − tip-out (% of total net sales) + hours × wage
- Card tips include the gratuity under Total Credit Payments.
- Estimated paycheck = shift totals − cash tips − Social Security (6.2%) − Medicare (1.45%)
- Income tax isn't included.
- Pay periods are two weeks, end on a Sunday, and pay the Friday after. The dates are at
  the top of `js/pay.js`.

Each person enters their own wage and tip-out. A saved shift keeps the rates it was saved
with, so a raise doesn't change old shifts.

## Put it online

1. **Database.** Make a free project at [supabase.com](https://supabase.com). Open the SQL
   editor, paste in all of `database/setup.sql`, and run it.
2. **Connect it.** Copy the project URL and the *publishable* key from the project's Connect
   window into `config.js`. Never put the secret key there.
3. **Website.** Make this repository public, then open Settings > Pages and deploy from the
   `main` branch, root folder. Free GitHub accounts can only publish Pages from public
   repositories.

## Running it

- **Forgotten code:** in the SQL editor, run
  `select app.reset_pin('their_username', '4826');` with a new code, and tell them to change
  it in Settings.
- **Pausing:** Supabase pauses free projects after about a week with little use. Open the
  Supabase dashboard and resume it. Nothing is lost.

## What protects the data

The key in `config.js` is public. It can only call the functions in `setup.sql`, which
check the person's session and return only their own rows. Codes are stored hashed. Five
wrong codes lock an account for 15 minutes, and the wait doubles each time after that, up
to a day.

A 4-digit code is still weaker than a password, and anyone who can open the Supabase
project can see the saved amounts. Keep that login private and turn on two-factor
sign-in for it.

## Tests

- `npm test` checks the pay rules and the receipt reading.
- `sh test/database.sh` checks the sign-in and privacy rules on a local Postgres.

Receipt reading uses [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache 2.0),
included in `vendor/`.
