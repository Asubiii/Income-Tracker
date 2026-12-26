# Tip Tracker

A phone-friendly website for servers. Take a photo of a "Shift Review Summary" receipt,
check the numbers, and see an estimated paycheck for each pay period.

- Everyone makes their own account with a username and a 4-digit code.
- Take the photo in the phone's Camera app and pick it from the photo library. On iPhones,
  "Take Photo" inside a website gives a softer picture that often can't be read.
- Pick several receipt photos at once to add many shifts together.
- Receipt photos are read on the phone. They are never uploaded or saved.
- Shifts are saved only in the browser they were entered in. There is no server, and
  nobody else gets a copy.

## How the estimate works

- Shift total = card tips + cash tips − tip-out (% of total net sales) + hours × hourly wage
- The hourly wage is $4.00 and the tip-out is 6%, the same for everyone. Training shifts
  are $16.00 an hour with no tips. All of these are at the top of `js/pay.js`.
- Card tips include the gratuity under Total Credit Payments.
- Estimated paycheck = everything earned, minus what KPOT takes out: tip-out, Social Security (6.2%),
  Medicare (1.45%), Maryland tax, federal tax (to the whole dollar) and cash tips already
  received. Maryland tax has no exemptions and no county tax.
- Tax rates are in `js/pay.js`, by the year of the payday. They need a check every January.
  Sources: IRS Publication 15-T, the Comptroller of Maryland and Montgomery County Resolution 20-1121.
- Tax refund, in the ⋮ menu, compares what the year's checks withheld with the tax owed on a
  federal and a Maryland return, including county tax and the federal deduction for tips. The
  rules are in `js/refund.js` and also need a check every January.
- Pay periods are two weeks, end on a Sunday, and pay the Friday after. The dates are at
  the top of `js/pay.js`.

## Google Calendar

Connecting Google Calendar reads the 7shifts calendar in it, so only missed work days are
marked red, and a new shift starts with its scheduled times. Access is view-only, lasts an
hour, and goes straight from the browser to Google. Only the work days and times are kept,
on the phone. To take access away, use https://myaccount.google.com/permissions.

It needs a Google Cloud project with the Google Calendar API turned on and an OAuth client of
type "Web application". Its redirect URI is the site's exact address, with the last slash.
The client ID is in `js/calendar.js`. Without one, the calendar option is hidden.

## Keeping your shifts

- **iPhone:** open the site in Safari, tap Share, then Add to Home Screen, and use it from
  there *before* making an account. Safari can erase a website's saved data after a week
  without a visit, and the Home Screen version keeps its data separately.
- **Backups:** Settings > Save a backup makes a file. Load it on another phone to move
  everything over. The file isn't encrypted, so share it with care.
- **Forgotten code:** nobody can reset it. Make a new account from a backup.
- The code stops a casual look. It doesn't encrypt anything, so keep the phone locked.

## Hosting

GitHub Pages: Settings > Pages > Deploy from a branch, `main`, `/ (root)`. There is nothing
to build.

`npm test` checks the pay rules, the receipt reading and the saved accounts.

Receipt reading uses [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache 2.0),
included in `vendor/`.
