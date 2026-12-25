# BloodBridge Server

The REST API behind BloodBridge, a blood donation platform for Bangladesh. People sign up as donors, post blood requests for a patient, and others nearby with the right blood group can say "I'll donate". Volunteers and admins keep the requests moving, and anyone can give a small fund to the organisation through SSLCommerz.

The site itself (Next.js) lives in a separate repository. Login happens there with Better Auth; this server only checks the JWT it issues.

- Demo video: https://youtu.be/vxqs34ngfAM
- Live API: https://bloodbridge-api.vercel.app
- Live site: https://joinbloodbridge.vercel.app
- Client repo: https://github.com/Md-Foisal/bloodbridge-client

The name comes from `SITE_NAME` in `.env` (see `src/app/config`), so it shows up in the root route, the payment page and the chatbot.

## Tech stack

Node.js, Express 5, TypeScript, MongoDB (official driver), JWT verification with jose, Zod, SSLCommerz (sandbox), Google Gemini, Gmail SMTP with Nodemailer. Modular pattern (route, controller, service, validation per module).

## Features

- **Roles**: donor (default on sign up), volunteer and admin. The role and the blocked status are read from the database on every request, never from the token, so a block or a role change works at once.
- **Donation requests**: create, edit, delete, filter by status, pagination. The donor dashboard gets its 3 latest requests, admins and volunteers see everyone's.
- **Status flow**: `pending` → `inprogress` when someone clicks Donate on the details page (their name and email are saved on the request) → `done` or `canceled` by the requester. Volunteers can only change the status. Admins can do everything.
- **Blocked users** can still log in and look around, but every write (new request, donate, profile edit, payment) is refused.
- **Donor search** by blood group, district and upazila. Emails are never shown publicly.
- **All 64 districts and 497 upazilas** of Bangladesh, from [bangladesh-geocode](https://github.com/nuhil/bangladesh-geocode). Locations are checked on the server too (an upazila must belong to the chosen district).
- **Funding with SSLCommerz** (sandbox): the server opens the payment session, and when SSLCommerz posts back it asks SSLCommerz's validation API about the `val_id` and checks the transaction id, amount and currency before marking it paid. A faked success form does nothing.
- **Dashboard stats**: total donors, total funding, total requests, requests per status and blood group, and daily (14 days), weekly (8 weeks) and monthly (6 months) charts, all grouped in Dhaka time with MongoDB aggregation.
- **AI chatbot** with Google Gemini. Answers stream back as plain text. It only talks about blood donation and always tells people to see a doctor for personal medical advice.
- **Next eligible date**: donors can give blood again 90 days after their last donation. The date moves forward by itself when a request they donated to is marked done, and the profile shows how many donations they made. Donor search lists the ones who can donate today first, nobody is hidden.
- **Availability and donation history**: donors can switch "available to donate" off (they move to the end of the search), and the profile lists every donation they made with when they accepted it, for the timeline and badges.
- **Urgency**: every request is critical, urgent or normal. The public list shows critical ones first, then the nearest donation time.
- **Notifications**: the requester hears when someone offers to donate, requester and donor hear when a request is done or canceled, and users hear when an admin changes their role or blocks them.
- **Blood needed now**: for each of the 8 groups, the open requests now and a day ago, how many are critical or urgent, and how many donors are ready to give today (available, and 90 days past their last donation). The site turns this into Short, Tight or Covered.
- **Stats band**: donors, requests, donations and districts reached, with a 7-day, 6-month or all-time series, this month against last month, requests by status, donors by blood group and open requests by group. Cached for 60 seconds.
- **Request timings**: from the status history of the last 180 days, the median time to find a donor and from a donor's yes to done, the share done within a day and the share canceled, each with how many requests it is based on. Nothing personal is returned.
- **Recent activity** for the home page: new requests, finished donations and new donors, shown with blood group and district only, never names or emails.
- **Donor coverage** for the home map: how many donors of a blood group live in each district (counts only), and a few donor photo links for the hero, never names.
- **Cover photo**: users can add their own profile cover (an https link) or remove it.
- **Contact inbox**: messages from the contact form carry a topic (donating, a request, the site, other) and a status. Admins page through them newest first, filter new or handled, mark them handled, and get the number of new ones for the sidebar badge. Older messages without a status count as new.
- **Match emails** (Gmail SMTP with nodemailer): a new request emails up to 20 donors who can give to that blood group, are available and 90 days past their last donation, in the same district first and the rest of the division when there are fewer than 5. The email has the hospital, the date and a link, never the requester's contact. When someone presses Donate the requester gets "A donor is on the way". Emails go out after the response, so they never slow a request down, and without `SMTP_USER` and `SMTP_PASS` they are skipped. Donors can turn them off with `emailNearby` on their profile.
- **Social sign-ups**: an account made with Google or Facebook starts without a blood group, district and upazila. `profileComplete` on `/users/me` tells the site to ask for them, and until then the account is left out of donor search, the map and match emails, and can't post a request or donate.
- **Past dates**: a pending request whose date and time have passed drops out of the public list, the map and the stats. The requester still sees it in their own list with `datePassed: true`, so they can move the date.
- **Donation certificate**: the donor of a done request gets the data for a certificate (certificate number, name, blood group, date, hospital and place). Nobody else can read it.
- **Safer donating**: before confirming, the donor is warned when their 90 days aren't over or their blood group doesn't suit the patient (`warnings` on the request and in the Donate answer). It warns but never blocks. A donor can step back with "I can't make it" and a short reason, and the request opens again. Donors hear when a request they said yes to goes back to pending, moves or is deleted.
- **More than one bag**: a request can need 1 to 4 bags (`unitsNeeded`). The first donor moves it to in progress like always, and more donors can join until it is covered (`donors[]`, `confirmedCount`). `donor` is always the first donor.
- **Requester confirms**: marking a request done confirms the donation, with an optional thank-you note the donor sees in their history and on the certificate. Deleting a done request, or staff moving it out of done, keeps a copy in `requestArchive`: it leaves every list and count, but the donor's history, donation count and certificate keep it.
- **Progress times**: each donor's confirm time, `doneAt`, `thankedAt` and `canceledAt` are saved when they happen, so the details page can show how far a request got. Older requests fall back to the status history.
- **Report a request**: a logged-in user can report someone else's request once (asking for money, looks fake, already filled, other). It lands in the admin's messages inbox with the topic `report`.
- **Stories**: the home page stories are written by users. A donor can write one after a finished donation, a family after one of their requests is done, and volunteers by role. An admin publishes or hides them, and the numbers in each (donations, the request, requests handled) are read live.
- **Phone after a match**: an optional phone on the profile, shown only to the requester and the donors of the same request on its details page. Never in search, lists, cards or emails.
- **Daily job**: a Vercel cron runs once a day (03:00 UTC) when `CRON_SECRET` is set, as it is in production. It emails donors whose 90 days ended, if they have emails on, and moves seeded demo requests forward before their date passes, so the demo always has open requests.
- **No past times**: a request can't be created or moved to a date and time that has already gone (Dhaka time).
- **Privacy**: the public list of open requests only sends the card fields. On a request's details page the donor's name and email are shown only to the requester, the donor, volunteers and admins.
- Validation with zod on every input, the same error shape everywhere, rate limits on chat, contact and checkout, security headers, CORS only for the site.

## API

All routes start with `/api`. Lists come back as `{ data, meta: { page, limit, total, pages } }`, single items as `{ data }`, errors as `{ success: false, message, code, errors? }`. The `message` is plain text you can show as it is (for bad input it is the first field problem, and `errors` lists every field). Text from SSLCommerz or the image host is never passed through.

| Method | Route | Who |
| --- | --- | --- |
| GET | `/geo/districts` | public |
| GET | `/geo/upazilas?districtId=` | public |
| GET | `/requests/pending?page&limit&bloodGroup&districtId&urgency&sort` (sort: urgent, soonest, newest; `meta.counts` has open/critical/urgent). Only requests whose date is still ahead, and only the card fields: no requester name/email, address or message | public |
| GET | `/donors/search?bloodGroup&districtId&upazilaId&includeCompatible&page&limit` (exact group first, then compatible ones with `match: "compatible"`) | public |
| GET | `/stats/public` | public |
| GET | `/stats/need` | public (cached 60 s) |
| GET | `/stats/activity?limit` | public (cached 60 s) |
| GET | `/stats/coverage?bloodGroup` | public (cached 60 s) |
| GET | `/stats/faces?limit` | public (cached 60 s) |
| GET | `/stats/band?range` (7d, 6m, all) | public (cached 60 s) |
| GET | `/stats/matched?hours` (just the district ids of `/stats/helped`, for the map) | public (cached 60 s) |
| GET | `/stats/helped?hours` (hours 1 to 168, default 48). Districts where a request got a donor or was done in that time and still is: `{ data: [{ districtId, count, lastAt }] }`, newest first, no names | public (cached 60 s) |
| GET | `/stats/flow` (last 180 days: median minutes to a donor and to done, share done within 24 h, share canceled, each with its count) | public (cached 60 s) |
| POST | `/contact` (topic: donating, request, site, other) | public |
| POST | `/chat` | public (streamed text) |
| GET / PATCH | `/users/me` (also `profileComplete`, and `emailNearby` to turn match emails on or off) | logged in |
| GET | `/users/me/donations` | logged in |
| POST | `/requests` | logged in, active |
| GET | `/requests/mine?status&urgency&page&limit` (`meta.counts`: all and per status, ignores the status and urgency filters) | logged in |
| GET | `/requests/mine/recent` | logged in |
| GET | `/requests/for-me` (up to 3 open requests my blood suits, my district first, then my division) | logged in |
| GET | `/requests/:id` (phones only between the requester and the donors) | logged in |
| PATCH / DELETE | `/requests/:id` (any status; deleting a done request keeps a copy for the donor's history and certificate) | requester or admin |
| PATCH | `/requests/:id/status` (`note`: the requester's thank-you when marking done) | requester (inprogress → done/canceled/pending), volunteer, admin |
| POST | `/requests/:id/withdraw` (`reason`: not_well, cant_travel, schedule, other) | a donor of the request |
| POST | `/requests/:id/confirm` (`note`, after someone else marked it done) | requester |
| GET | `/cron/donate-again` (daily: "you can donate again" email, and seeded demo requests near their date move 14 to 21 days on) | Vercel cron (`CRON_SECRET`) |
| POST | `/requests/:id/donate` | logged in, active, complete profile, not the requester |
| GET | `/requests/:id/certificate` (certificate data for a done donation) | the donor only |
| POST | `/requests/:id/report` (reason and a short note, goes to the admin's messages) | logged in, not the requester |
| GET | `/stories` (published home page stories, name, photo and numbers read live, no email or phone) | public |
| GET | `/stories/me` (my story, and which kind I can write) | logged in |
| POST | `/stories` (one per person, a new one replaces the old and waits for the admin again) | logged in, eligible |
| GET | `/stories/admin`, PATCH / DELETE `/stories/:id` (publish, hide, delete) | admin |
| GET | `/requests/:id/card` (share card: blood group, hospital, place, date, urgency, status, `datePassed`, `unitsNeeded`, `confirmedCount`; no names or contacts; canceled is a 404) | public (cached 60 s) |
| GET | `/notifications?limit` | logged in (blocked too) |
| PATCH | `/notifications/:id/read`, `/notifications/read-all` | owner (blocked too) |
| GET | `/fundings?page&limit` | logged in |
| POST | `/fundings/checkout` | logged in, active |
| POST | `/fundings/ssl/success`, `/fail`, `/cancel`, `/ipn` | SSLCommerz |
| GET | `/requests?status&urgency&search&bloodGroup&districtId&page&limit` (`meta.counts`: all and per status, keeps search, group and district, ignores status and urgency) | volunteer, admin |
| GET | `/stats/dashboard` | volunteer, admin |
| GET | `/stats/volunteer` (needs a volunteer today, requests I handled, pending queue) | volunteer, admin |
| GET | `/admin/users?status&role&search&page&limit` (`meta.counts`: all, active, blocked, donor, volunteer, admin over every user, no filters) | admin |
| PATCH | `/admin/users/:id/status`, `/admin/users/:id/role` | admin |
| GET | `/contact?page&limit&status` (`meta.newCount`) | admin |
| GET | `/contact/count` | admin |
| PATCH | `/contact/:id` (status: new or handled) | admin |

## How a private request is checked

```
request
  → securityHeaders, cors (CLIENT_URL only), express.json, rate limit
  → auth(...roles)
       1. "Authorization: Bearer <token>" missing            → 401
       2. signature / issuer / audience / expiry checked
          with the site's public keys (CLIENT_URL/api/auth/jwks) → 401 if bad
       3. user loaded from the "user" collection by id       → 401 if gone
       4. role not allowed for this route                    → 403
       5. blocked and the method is not GET                  → 403 BLOCKED
  → validateRequest(zod schema)                              → 400 with field errors
  → controller → service (owner checks: 403 NOT_OWNER)
  → globalErrorHandler turns any error into JSON
```

## Folder structure

```
src/
  app.ts            express app (middlewares + routes)
  server.ts         local server on PORT
  index.ts          export for vercel
  app/
    config/         env, mongodb connection, collections
    middlewares/    auth, validateRequest, rate limits, headers, errors
    routes/         puts every module under /api
    modules/
      geo/ user/ request/ donor/ funding/ stats/ admin/ contact/ chat/ notification/
        <name>.route.ts  .controller.ts  .service.ts  .validation.ts  .interface.ts
    utils/          AppError, pagination, dates, zod helpers
scripts/            make-admin, seed
test/               node:test with an in-memory mongodb
```

## Run it locally

```bash
npm install
cp .env.example .env      # fill MONGODB_URI, CLIENT_URL, the SSLCommerz store and the Gemini key
npm run dev               # http://localhost:5000
```

- `npm test` runs the tests against an in-memory MongoDB (no `.env` needed, outside calls are faked)
- `npm run typecheck`
- `npm run seed` fills the database with demo users, requests, fundings and notifications
- `npm run make-admin -- someone@mail.com` makes an existing account admin

For the daily job add `CRON_SECRET` (Vercel sends it to the cron route; without it the route answers 503 and nothing runs). For the match emails add `SMTP_USER` (the Gmail address) and `SMTP_PASS` (a Gmail App Password, not the normal password); without them they are skipped. Gmail allows about 500 emails a day, and each request emails at most 20 people.

Missing keys don't crash the server: the routes that need them answer with a clear 503 until they are set.

## Deploy

Vercel picks up the Express app from `src/index.ts` (`vercel.json` sets the framework to Express and the daily cron). Add the variables from `.env.example` in the project settings, including `CRON_SECRET`, `SMTP_USER` and `SMTP_PASS`, with `CLIENT_URL` set to the live site and `SERVER_URL` set to the live API (SSLCommerz posts back there).

## npm packages

- express 5, cors, express-rate-limit
- mongodb (official driver)
- jose (verifies the Better Auth JWT with the site's JWKS)
- zod 4 (validation)
- @google/genai (Gemini chatbot)
- nodemailer (match emails through Gmail SMTP)
- @vercel/functions (`waitUntil`, so the emails finish after the response on Vercel)
- dotenv
- dev: typescript, tsx, mongodb-memory-server-core, @types/*
