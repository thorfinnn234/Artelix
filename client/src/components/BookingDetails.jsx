import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import api from "../services/api";
import { bookingAction, sendBookingMessage, reviewBooking, bookingDate, bookingMoney, bookingLabel, bookingInputDate, bookingISO, paymentMoney, getPaymentConfig, startBookingPayment, retryBookingPayment } from "../services/bookingService";

function BookingPhoto({ bookingId, name }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true, objectURL;
    api.get(`/bookings/${bookingId}/photos/${name}`, { responseType: "blob" }).then(({ data }) => {
      if (!active) return;
      objectURL = URL.createObjectURL(data); setUrl(objectURL);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; if (objectURL) URL.revokeObjectURL(objectURL); };
  }, [bookingId, name]);
  return url ? <a href={url} target="_blank" rel="noreferrer"><img className="booking-photo" src={url} alt="Booking attachment"/></a> : <span className="booking-muted">{failed ? "Photo unavailable" : "Loading photo…"}</span>;
}
// The artisan's share, computed the same way as the server (kobo, fee rounded).
const payoutFor = (price, feePercent) => { const kobo = Math.round(Number(price) * 100); return (kobo - Math.round(kobo * feePercent / 100)) / 100; };

function QuotePrice({ defaultValue, locked, showPayout }) {
  const [price, setPrice] = useState(defaultValue ?? "");
  const [feePercent, setFeePercent] = useState(null);
  useEffect(() => {
    if (!showPayout) return;
    let active = true;
    getPaymentConfig().then(config => { if (active) setFeePercent(config.platformFeePercent); }).catch(() => {});
    return () => { active = false; };
  }, [showPayout]);
  const valid = price !== "" && Number.isFinite(Number(price)) && Number(price) >= 0;
  return <label>Total price (NGN)<input className="input" name="price" type="number" min="0" max="100000000" step="0.01" required readOnly={locked} value={price} onChange={event => setPrice(event.target.value)}/>
    {locked && <span className="booking-muted">The price is fixed because the customer has paid. You can still change the scope or appointment.</span>}
    {!locked && showPayout && feePercent != null && valid && <span className="booking-muted">{feePercent > 0 ? `Artelix's fee is ${feePercent}%. You'll receive ${bookingMoney(payoutFor(price, feePercent))} when the customer confirms the work is complete.` : "You'll receive the full amount when the customer confirms the work is complete."}</span>}
  </label>;
}

// Statuses reachable only through payment, so a booking in one without a payment predates payments.
const paidStates = ["confirmed", "in_progress", "awaiting_confirmation", "completed", "disputed"];
function PaymentPanel({ booking: b, role, onUpdated }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const p = b.paymentId && typeof b.paymentId === "object" ? b.paymentId : null;
  async function pay(event) {
    event.preventDefault(); if (busy) return;
    const email = new FormData(event.currentTarget).get("email");
    setBusy(true); setError("");
    try {
      const { authorizationUrl } = await startBookingPayment(b._id, email ? { email } : {});
      window.location.assign(authorizationUrl);
    } catch (err) { setError(err.response?.data?.message || "Unable to start the payment."); setBusy(false); }
  }
  async function retry() {
    if (busy) return;
    setBusy(true); setError("");
    try { onUpdated((await retryBookingPayment(b._id)).booking); }
    catch (err) { setError(err.response?.data?.message || "Unable to retry this payment."); }
    finally { setBusy(false); }
  }
  let content = null, label = "";
  if (b.status === "awaiting_payment" && b.quote) {
    const price = bookingMoney(b.quote.price);
    label = "Awaiting payment";
    content = role === "customer" ? <form className="booking-form" onSubmit={pay}>
      <p className="booking-prose">Pay <strong>{price}</strong> to confirm this booking. Artelix holds your payment and releases it to the artisan only after you confirm the work is complete. If the booking is cancelled before the work is done, you get a full refund.</p>
      {!user.email && <label>Email for your payment receipt<input className="input" type="email" name="email" required maxLength={254} autoComplete="email"/></label>}
      <button className="btn-primary" disabled={busy}>{busy ? "Opening secure checkout…" : `Pay ${price} securely`}</button>
      <p className="booking-muted">Pay by {bookingDate(b.expiresAt)} WAT or this booking expires. Payments are processed by Paystack.</p>
    </form> : <p className="booking-prose">{role === "artisan" ? `Waiting for the customer to pay ${price}. Don't start work until this booking shows as confirmed.` : `Waiting for the customer to pay ${price}.`}</p>;
  } else if (p) {
    const amount = paymentMoney(p.amount), payout = paymentMoney(p.payoutAmount), fee = paymentMoney(p.platformFee);
    const feeNote = p.platformFee > 0 ? ` (after the ${fee} platform fee)` : "";
    const text = {
      held: { label: "Held by Artelix",
        customer: `You paid ${amount} on ${bookingDate(p.paidAt)} WAT. Artelix is holding it and releases it to the artisan only after you confirm the work is complete.`,
        artisan: `The customer paid ${amount}. Artelix holds it until they confirm the work is complete, then sends you ${payout}${feeNote}.`,
        admin: `${amount} held. Artisan payout ${payout}, platform fee ${fee}.` },
      releasing: { label: "Paying out",
        customer: "Your payment is being released to the artisan.",
        artisan: `Your payout of ${payout} is on its way to your bank account.`,
        admin: `Payout of ${payout} to the artisan is in progress.` },
      released: { label: "Paid out",
        customer: `Your payment was released to the artisan on ${bookingDate(p.releasedAt)} WAT.`,
        artisan: `${payout} was sent to your bank account on ${bookingDate(p.releasedAt)} WAT${feeNote}.`,
        admin: `Paid ${payout} to the artisan on ${bookingDate(p.releasedAt)} WAT. Platform fee ${fee}.` },
      payout_failed: { label: "Payout delayed",
        customer: "Your payment is being released to the artisan.",
        artisan: /payout bank account/.test(p.failureReason) ? `Your payout of ${payout} is waiting because you have no verified payout bank account. Add one, then contact support.` : `Your payout of ${payout} is delayed. Artelix support is looking into it.`,
        admin: `Payout of ${payout} failed: ${p.failureReason || "unknown reason"}` },
      refunding: { label: "Refunding",
        customer: `Your refund of ${amount} is being processed.`,
        artisan: `The customer's payment of ${amount} is being refunded.`,
        admin: `Refund of ${amount} to the customer is in progress.` },
      refunded: { label: "Refunded",
        customer: `${amount} was refunded to your original payment method on ${bookingDate(p.refundedAt)} WAT. Your bank may take a few days to show it.`,
        artisan: `The customer's payment of ${amount} was refunded.`,
        admin: `${amount} refunded to the customer on ${bookingDate(p.refundedAt)} WAT.` },
      refund_failed: { label: "Refund delayed",
        customer: `Your refund of ${amount} is delayed. Artelix support is following up.`,
        artisan: `The customer's payment of ${amount} is being refunded.`,
        admin: `Refund of ${amount} failed: ${p.failureReason || "unknown reason"}` },
    }[p.status];
    if (text) {
      label = text.label;
      const canRetry = role === "admin" && (["payout_failed", "refund_failed", "releasing"].includes(p.status) || (p.status === "held" && ["completed", "cancelled"].includes(b.status)));
      content = <><p className="booking-prose">{text[role]}</p>
        {canRetry && <div className="booking-actions mt-3"><button type="button" className="btn-outline" disabled={busy} onClick={retry}>{busy ? "Working…" : p.status === "payout_failed" ? "Retry payout" : p.status === "refund_failed" ? "Retry refund" : p.status === "releasing" ? "Check payout status" : b.status === "completed" ? "Release payment" : "Refund payment"}</button></div>}</>;
    }
  } else if (paidStates.includes(b.status) && b.quote) {
    content = <p className="booking-muted">No payment is recorded for this booking. It was confirmed before online payments were introduced.</p>;
  }
  if (!content) return null;
  return <div className="booking-terms booking-payment"><div className="booking-section-heading"><span className="site-eyebrow">PAYMENT</span>{label && <span className="booking-status">{label}</span>}</div>
    {error && <p className="booking-error" role="alert">{error}</p>}
    {content}
  </div>;
}

const actionNames = { quote: "Send quote", confirm: "Accept quote", decline: "Decline", cancel: "Cancel booking", start: "Start work", finish: "Mark work finished", complete: "Confirm completion", dispute: "Report an issue", resolve: "Resolve dispute", propose_change: "Propose a change", accept_change: "Accept change", reject_change: "Reject change" };

export default function BookingDetails({ booking: b, onUpdated, onBack, onRefresh, refreshing }) {
  const { user } = useAuth();
  const role = user.role === "admin" ? "admin" : user.role === "artisan" ? "artisan" : "customer";
  const [action, setAction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const active = ["confirmed", "in_progress", "awaiting_confirmation"].includes(b.status);
  const availableActions = [];
  if (role === "artisan" && ["requested", "quoted"].includes(b.status)) availableActions.push("quote", "decline");
  if (role === "customer" && b.status === "quoted") availableActions.push("confirm", "decline");
  if (role !== "admin" && ["requested", "quoted", "awaiting_payment", "confirmed"].includes(b.status)) availableActions.push("cancel");
  if (role === "artisan" && b.status === "confirmed" && b.paymentId && !b.pendingChange) availableActions.push("start");
  if (role === "artisan" && b.status === "in_progress" && !b.pendingChange) availableActions.push("finish");
  if (role === "customer" && b.status === "awaiting_confirmation") availableActions.push("complete");
  if (role !== "admin" && active) availableActions.push("dispute");
  if (role !== "admin" && ["confirmed", "in_progress"].includes(b.status)) {
    if (!b.pendingChange) availableActions.push("propose_change");
    else if (String(b.pendingChange.proposedBy) !== String(user._id || user.id)) availableActions.push("accept_change", "reject_change");
  }
  if (role === "admin" && b.status === "disputed") availableActions.push("resolve");
  const termsAction = ["quote", "propose_change"].includes(action);
  const reasonRequired = ["cancel", "decline", "dispute", "finish", "resolve"].includes(action);

  async function submitAction(event) {
    event.preventDefault(); if (busy) return;
    const form = new FormData(event.currentTarget);
    form.set("version", String(b.__v));
    if (termsAction) form.set("scheduledAt", bookingISO(form.get("scheduledAt")));
    const photos = form.getAll("photos").filter(file => file.size);
    if (photos.length > 4) return setError("Choose up to four completion photos.");
    form.delete("photos"); photos.forEach(file => form.append("photos", file));
    setBusy(true); setError("");
    try { const data = await bookingAction(b._id, action, form); setAction(""); onUpdated(data.booking); }
    catch (err) { setError(err.response?.data?.message || "Unable to update this booking."); }
    finally { setBusy(false); }
  }
  async function sendMessage(event) {
    event.preventDefault(); if (busy || !draft.trim()) return;
    setBusy(true); setError("");
    try { const data = await sendBookingMessage(b._id, draft); onUpdated(data.booking); setDraft(""); }
    catch (err) { setError(err.response?.data?.message || "Unable to send message."); }
    finally { setBusy(false); }
  }
  async function review(event) {
    event.preventDefault(); if (busy) return;
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true); setError("");
    try { const data = await reviewBooking(b._id, form); onUpdated(data.booking); }
    catch (err) { setError(err.response?.data?.message || "Unable to submit review."); }
    finally { setBusy(false); }
  }
  return <div className="booking-detail">
    <div className="booking-section-heading"><button className="btn-outline" onClick={onBack}>← All bookings</button><button className="btn-ghost" disabled={refreshing || busy} onClick={onRefresh}>{refreshing ? "Refreshing…" : "Refresh booking"}</button></div>
    {error && <p className="booking-error" role="alert">{error} <button onClick={onRefresh} className="underline">Refresh</button></p>}
    <section className="card"><div className="booking-section-heading"><div><span className="site-eyebrow">BOOKING #{b._id.slice(-8).toUpperCase()}</span><h2>{b.title}</h2></div><span className={`booking-status status-${b.status}`}>{bookingLabel(b.status)}</span></div>
      <div className="booking-facts"><div><span>Customer</span><strong>{b.customerId?.fullName || "Customer unavailable"}</strong></div><div><span>Artisan</span><strong>{b.artisanId?.name || b.artisanOwnerId?.fullName || "Artisan unavailable"}</strong></div><div><span>Preferred appointment (WAT)</span><strong>{bookingDate(b.preferredAt)}</strong></div><div><span>Customer's budget</span><strong>{bookingMoney(b.budget)}</strong></div></div>
      <p className="booking-prose">{b.description}</p><p className="booking-muted mt-3">Service address: {b.location}</p>
      {b.photos?.length > 0 && <div className="booking-photos">{b.photos.map(name => <BookingPhoto key={name} bookingId={b._id} name={name}/>)}</div>}
      {b.quote && <div className="booking-terms"><span className="site-eyebrow">{b.status === "quoted" ? "PROPOSED QUOTE" : "BOOKING TERMS"}</span><div className="booking-section-heading"><strong>{bookingMoney(b.quote.price)}</strong><span>{bookingDate(b.quote.scheduledAt)} WAT</span></div><p className="booking-prose">{b.quote.scope}</p></div>}
      {b.pendingChange && <div className="booking-terms"><span className="site-eyebrow">CHANGE AWAITING THE OTHER PARTY'S ACCEPTANCE</span><strong>{bookingMoney(b.pendingChange.price)} · {bookingDate(b.pendingChange.scheduledAt)} WAT</strong><p className="booking-prose mt-2">{b.pendingChange.scope}</p><p className="booking-muted mt-2">Your existing agreement stays in place until this change is accepted.</p></div>}
      {["requested", "quoted"].includes(b.status) && <p className="booking-muted mt-4">This {b.status === "quoted" ? "quote" : "request"} expires {bookingDate(b.expiresAt)} WAT.</p>}
      <PaymentPanel booking={b} role={role} onUpdated={onUpdated}/>
      {b.completionNotes && <div className="booking-terms"><h3>Completion notes</h3><p className="booking-prose mt-2">{b.completionNotes}</p><div className="booking-photos">{b.completionPhotos?.map(name => <BookingPhoto key={name} bookingId={b._id} name={name}/>)}</div></div>}
      {availableActions.length > 0 && <div className="booking-actions">{availableActions.map(item => <button type="button" key={item} disabled={busy} className={item === "quote" || item === "confirm" || item === "complete" ? "btn-primary" : "btn-outline"} onClick={() => { setAction(item); setError(""); }}>{actionNames[item]}</button>)}</div>}
      {action && <form key={`${b._id}-${action}`} onSubmit={submitAction} className="booking-form booking-action-form"><h3>{actionNames[action]}</h3>
        {termsAction && <><QuotePrice defaultValue={b.quote?.price} locked={action === "propose_change" && Boolean(b.paymentId)} showPayout={role === "artisan"}/><label>Scope of work<textarea name="scope" className="input" rows={3} minLength={10} maxLength={4000} required defaultValue={b.quote?.scope || b.description}/></label><label>Appointment date and time (WAT)<input className="input" name="scheduledAt" type="datetime-local" min={bookingInputDate(Date.now() + 60000)} required defaultValue={bookingInputDate(b.quote?.scheduledAt || b.preferredAt)}/></label></>}
        {action === "resolve" && <label>Resolution<select className="input" name="outcome" required><option value="">Choose an outcome</option><option value="completed">{b.paymentId ? "Mark completed and pay the artisan" : "Mark completed"}</option><option value="cancelled">{b.paymentId ? "Cancel booking and refund the customer" : "Cancel booking"}</option></select></label>}
        {reasonRequired && <label>{action === "finish" ? "Completion notes" : "Reason / details"}<textarea className="input" name="note" required minLength={5} maxLength={4000} rows={3}/></label>}
        {action === "finish" && <label>Completion photos (optional, up to 4)<input className="input" type="file" name="photos" multiple accept="image/png,image/jpeg,image/webp"/><span className="booking-muted">Maximum 5 MB per photo.</span></label>}
        {!termsAction && !reasonRequired && <p className="booking-muted">{action === "confirm" ? "Accept the price, scope and appointment shown above. You'll then pay through Artelix to confirm the booking. Your payment is held until you confirm the work is complete." : action === "complete" ? `Confirm that the agreed work is complete.${b.paymentId ? " This releases your payment to the artisan." : ""} You can then leave a verified review.` : `Confirm: ${actionNames[action].toLowerCase()}?`}</p>}
        <div className="booking-actions"><button disabled={busy} className="btn-primary">{busy ? "Saving…" : actionNames[action]}</button><button type="button" disabled={busy} className="btn-outline" onClick={() => setAction("")}>Back</button></div>
      </form>}
    </section>
    {(b.review || (role === "customer" && b.status === "completed")) && <section className="card"><h3>Verified booking review</h3>{b.review ? <><p className="mt-3">{"★".repeat(b.review.rating)} · {b.review.rating}/5</p><p className="booking-prose mt-2">{b.review.comment}</p></> : <form className="booking-form mt-4" onSubmit={review}><label>Rating<select className="input" name="rating" required><option value="">Choose a rating</option>{[5,4,3,2,1].map(n => <option key={n} value={n}>{n} star{n > 1 ? "s" : ""}</option>)}</select></label><label>Your review (optional)<textarea className="input" name="comment" rows={3} maxLength={2000}/></label><button className="btn-primary" disabled={busy}>Submit review</button><p className="booking-muted">One review per completed booking. Reviews cannot be edited after submission.</p></form>}</section>}
    <div className="booking-detail-columns"><section className="card"><h3>Booking conversation</h3><p className="booking-muted mt-2">Keep project discussions and inspection arrangements with this booking.</p><div className="booking-message-list">{b.messages?.length ? b.messages.map(message => <article key={message._id} className="booking-message"><strong>{message.senderName}</strong><time>{bookingDate(message.at)} WAT</time><p className="booking-prose">{message.body}</p></article>) : <p className="booking-muted">No messages yet.</p>}</div>{role !== "admin" && <form className="booking-form" onSubmit={sendMessage}><label>Your message<textarea className="input" value={draft} onChange={event => setDraft(event.target.value)} rows={3} maxLength={2000} required/></label><button className="btn-primary" disabled={busy || !draft.trim()}>Send message</button></form>}</section>
    <section className="card"><h3>Booking history</h3><ol className="booking-history">{[...(b.history || [])].reverse().map(entry => <li key={entry._id}><strong>{bookingLabel(entry.action)}</strong><time>{bookingDate(entry.at)} WAT</time><span className="booking-muted">{entry.actorId ? String(entry.actorId) === String(b.customerId?._id) ? "Customer" : String(entry.actorId) === String(b.artisanOwnerId?._id) ? "Artisan" : "Administrator" : "System"} · {bookingLabel(entry.status)}</span>{entry.note && <p className="booking-prose">{entry.note}</p>}{entry.terms && <p className="booking-muted">{bookingMoney(entry.terms.price)} · {bookingDate(entry.terms.scheduledAt)} WAT<br/>{entry.terms.scope}</p>}</li>)}</ol></section></div>
  </div>;
}
