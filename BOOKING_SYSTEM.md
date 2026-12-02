# Artelix bookings

## Entry points

- Customers: **My bookings** (`/user/bookings`). Start from **Request a service** on an approved artisan's profile.
- Artisans: **Bookings & requests** (`/artisan/jobs`). The dashboard now shows real recent bookings.
- Administrators: **Bookings & disputes** (`/admin/bookings`). Open a disputed booking, inspect its discussion/history and resolve it as completed or cancelled, with a reason.

## Workflow

Requested → quoted → awaiting payment → confirmed → in progress → awaiting customer confirmation → completed.

- Artisans propose a price in NGN, scope and appointment. Customers explicitly accept the quote, then pay (see Payments). The booking is confirmed only when the payment is verified, and work can't start before then.
- After confirmation, either participant can propose a different scope or appointment. The price is fixed once paid. The original agreement remains until the other participant accepts. Pending changes must be accepted or rejected before work starts or finishes.
- Either participant can cancel before work starts, with a reason. A paid booking is refunded in full. Once work starts, use a dispute for an unresolved problem.
- Completion notes are required. Customers confirm completion or report an issue.
- Requests and unaccepted quotes expire seven days after creation/the latest quote. An accepted quote that isn't paid expires after 48 hours, or at the appointment if that is sooner. Expiry is evaluated when booking APIs are read or acted upon; no background scheduler is required.
- Each completed booking accepts one immutable customer review. The existing profile/search rating summary remains compatible and represents the customer's latest rating of that artisan; each booking retains its individual review. The legacy direct-rating endpoint directs clients to review a completed booking instead.
- Appointment inputs and displays use Africa/Lagos (WAT, UTC+1); the API stores dates in UTC.

## Payments (escrow)

Customers pay through Paystack. Artelix holds the money until the work is done.

1. The customer accepts the quote (`awaiting_payment`) and chooses **Pay securely**. Customers without an email on their account give one for the Paystack receipt.
2. Paystack returns the customer to `/user/bookings?booking=…&reference=…`. The client sends the reference to `/payment/verify`, and the server re-checks the charge with Paystack (amount and currency must match). The `charge.success` webhook does the same check, so the booking is confirmed even if the customer closes the tab.
3. Customer confirms completion, or an admin resolves a dispute as completed: the artisan's share (price minus `PLATFORM_FEE_PERCENT`) is sent by Paystack transfer to their verified payout account.
4. Cancellation before work starts, or a dispute resolved as cancelled: the full amount is refunded.

Each checkout attempt is a `Payment` record (`server/src/models/payment.js`) with its own status: pending → held → releasing → released, or held → refunding → refunded. Failures go to `payout_failed` or `refund_failed`, notify admins, and show a retry button on the admin booking page. Safety rules:

- A charge that succeeds after the booking stopped waiting for it (expired, cancelled, or paid twice from two tabs) is refunded automatically.
- Every state change is a conditional update on the payment's current status, so the return redirect, webhooks and admin retries can overlap without paying twice.
- A payout whose result is unknown (network failure) stays `releasing`. Retrying it asks Paystack for that transfer's status; it never starts a second transfer. Only a definite failure allows a new transfer, with a new reference.
- Payout or refund problems never undo the booking change that triggered them.

Bookings confirmed before payments were introduced have no payment. They can't be started; cancel and rebook them.

### Configuration (`server/.env`)

| Variable | Purpose |
| --- | --- |
| `PAYMENT_PROVIDER` | `paystack`, or `mock` for local development (checkout returns as paid; payouts/refunds succeed without moving money; refused when `NODE_ENV=production`). Unset means payments are unavailable (503). |
| `PAYSTACK_SECRET_KEY` | Paystack secret key. Use `sk_test_…` until the flow is verified. |
| `PLATFORM_FEE_PERCENT` | Artelix's commission, 0–100. Unset means 0. Paystack's own charge and transfer fees come out of Artelix's balance, not the artisan's share. |
| `CLIENT_URL` | Where Paystack sends the customer back after checkout. |

### Paystack dashboard setup

- Webhook URL: `https://<api-host>/api/payments/paystack/webhook`. It verifies the `x-paystack-signature` HMAC-SHA512 of the raw body with the secret key.
- Disable the OTP requirement for transfers. Otherwise payouts stop at `payout_failed` with an explanation.
- Payouts are sent from the Paystack balance. Keep enough of the held money in that balance (check the settlement settings) or transfers fail with an insufficient balance.
- Before going live, run one booking end to end in test mode: pay, complete (payout), and a second one cancelled after payment (refund). Confirm the webhook events arrive and that refunds move from refunding to refunded. The webhook payload fields were written against Paystack's published API and haven't been exercised against a live account yet.

## API

All routes require the existing Bearer token. Controllers reload the account so new suspension decisions do not depend on the authentication middleware's user cache.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/bookings?status=&page=` | Participant-scoped list; administrators can see all. Twenty records per page. |
| POST | `/api/bookings` | Customer request: artisanId, title, description, location, preferredAt, optional budget and photos. |
| GET | `/api/bookings/:id` | Full authorized booking, discussion and history. |
| POST | `/api/bookings/:id/actions/:action` | Quote, confirm, decline, cancel, start, finish, complete, dispute, resolve, propose_change, accept_change or reject_change. |
| POST | `/api/bookings/:id/messages` | Participant message with `body`. |
| POST | `/api/bookings/:id/review` | Completed-booking customer review with rating (1–5) and optional comment. |
| GET | `/api/bookings/payment-config` | `{ platformFeePercent }`, used to show artisans their payout when quoting. |
| POST | `/api/bookings/:id/payment` | Customer starts checkout for an `awaiting_payment` booking. Optional `email` when the account has none. Returns `authorizationUrl`. |
| POST | `/api/bookings/:id/payment/verify` | Customer (or admin) confirms a checkout by `reference`. Returns `outcome` (`confirmed`, `unpaid`, `refunded`, …) and the booking. |
| POST | `/api/bookings/:id/payment/retry` | Admin retries a failed payout or refund, or checks on a payout with an unknown outcome. |
| POST | `/api/payments/paystack/webhook` | Paystack events (signed; no Bearer token). |
| GET | `/api/bookings/:id/photos/:name` | Authorized photo response; never served by the public uploads directory. |

State-changing actions require the current `version` (the booking's `__v`). Stale changes return 409. Quote/change actions also require price, scope and scheduledAt. Decline/cancel/dispute/finish/resolve require a note. Resolve also requires outcome (`completed` or `cancelled`). Multipart forms support up to four PNG/JPEG/WebP attachments of up to 5 MB each for requests and work completion.

Booking history records actor, time, action, status, notes and proposed/accepted terms. Booking actions/messages create in-app notifications for the other participant; admin resolutions notify both. Notification delivery failure is logged without undoing an already saved booking.

Suspended accounts cannot create requests or take new work. A listing and its owner must be active for quoting, confirming, starting, finishing or agreeing to changes. Participants can still resolve existing obligations through cancellation, disputes and customer completion confirmation.

## Deployment and verification

- Uses the existing Express/Mongoose/MongoDB architecture. Mongoose creates the Booking collection and indexes; no dependency installation or destructive migration is required.
- Review submission and rating-summary updates use a MongoDB transaction. Use MongoDB Atlas or another replica-set deployment (standalone MongoDB does not support transactions).
- Private attachments are stored at `server/storage/booking-photos/`, independent of the working directory. Persist and back up that directory alongside the database; multi-instance deployments need shared durable storage.
- Run `npm run test:bookings --prefix server` and `npm run build --prefix client`. Payment tests stub Paystack's HTTP API; they don't contact Paystack.
- Automated tests exercise the actual Express router, JWT middleware, multipart processing, private photo responses, controller logic, workflow, ownership checks, notifications, review rules, disputes and stale writes with isolated in-memory database adapters. They do not verify a live MongoDB deployment or transaction behavior on that deployment.
- Before release, smoke-test the flow using customer, artisan and admin accounts against the deployment database and visually check both themes on desktop/mobile.
