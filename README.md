# Tip Tracker

A phone-friendly website for servers. Take a photo of a "Shift Review Summary" receipt,
check the numbers, and see an estimated paycheck for each pay period.

- Everyone makes their own account with a username and a 4-digit code.
- Take the photo in the phone's Camera app and pick it from the photo library. On iPhones,
  "Take Photo" inside a website gives a softer picture that often can't be read.
- Receipt photos are read on the phone. They are never uploaded or saved.
- Shifts are saved only in the browser they were entered in. There is no server, and
  nobody else gets a copy.

## How the estimate works

- Shift total = card tips + cash tips − tip-out (% of total net sales) + hours × hourly wage
- The hourly wage is $4.00 and the tip-out is 6%, the same for everyone. Both are at the top
  of `js/pay.js`. Training shifts use the hourly pay typed in for them.
- Card tips include the gratuity under Total Credit Payments.
- Estimated paycheck = shift totals − cash tips − Social Security (6.2%) − Medicare (1.45%)
- Income tax isn't included.
- Pay periods are two weeks, end on a Sunday, and pay the Friday after. The dates are at
  the top of `js/pay.js`.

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
