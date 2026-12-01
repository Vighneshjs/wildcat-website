import { dateInIndia, request, rupees } from './api.mjs';

const form = document.querySelector('#booking');
const { date, minutes } = form.elements;
const get = id => document.getElementById(id);
const times = get('times');
const pay = get('pay');
const status = get('status');
let coupon = '';
const clock = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const calendar = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
function formatRange(day, time, length) {
  const start = new Date(day + 'T' + time + ':00+05:30');
  return clock.formatRange(start, new Date(start.getTime() + Number(length) * 60000));
}
const describe = ({ date: day, time, minutes: length }) =>
  calendar.format(new Date(day + 'T12:00:00+05:30')) + ' · ' + formatRange(day, time, length) + ' IST · ' + length + ' min';

let busy = false;
let locked = false;
let sequence = 0;
let result;
let visibleTimes = '';
const today = dateInIndia();
date.value = date.min = today < '2026-12-02' ? '2026-12-02' : today;
date.max = new Date(Date.parse(today) + 14 * 86400000).toISOString().slice(0, 10);

function updateSummary() {
  const time = form.elements.time?.value;
  if (!locked) get('selection').textContent = time ? describe({ date: date.value, time, minutes: minutes.value }) : 'Choose a start time';
  const offer = result?.offer;
  const free = Boolean(coupon && offer?.code === coupon && minutes.value === '60');
  get('launch-offer').hidden = !offer || locked;
  get('offer-count').textContent = offer ? offer.remaining + ' of 5 free one-hour bookings left' : '';
  get('claim-coupon').textContent = free ? 'Remove ' + coupon : 'Claim your free coupon';
  get('claim-coupon').disabled = busy;
  get('amount').textContent = free ? rupees(0) : result?.amount > 0 ? rupees(result.amount) : '—';
  pay.disabled = busy || locked || !result?.online || !time;
  pay.textContent = free ? 'Confirm free booking' : result?.online ? 'Pay ' + rupees(result.amount) : 'Online booking unavailable';
  get('payment-note').textContent = free ? 'WILDCATFREE applied. Your slot is reserved when you confirm.' : result?.online ? 'Secure checkout with Razorpay' : 'Request a slot on WhatsApp or call the gaming café.';
}

async function refresh() {
  const requestNumber = ++sequence;
  const day = date.value;
  const length = minutes.value;
  const params = new URLSearchParams({ date: day, minutes: length });
  try {
    const latest = await request('/availability?' + params);
    if (requestNumber !== sequence) return;
    const slots = latest.slots;
    const signature = JSON.stringify([day, length, ...slots]);
    if (signature !== visibleTimes) {
      const selected = form.elements.time?.value;
      times.replaceChildren(...slots.map(({ time, remaining, status: slotStatus }) => {
        const label = document.createElement('label');
        const radio = document.createElement('input');
        const caption = document.createElement('span');
        radio.type = 'radio';
        radio.name = 'time';
        radio.value = time;
        radio.required = true;
        radio.disabled = !remaining;
        radio.checked = Boolean(remaining) && time === selected;
        caption.textContent = formatRange(day, time, length);
        if (!remaining) {
          const state = document.createElement('small');
          if (slotStatus === 'held') state.textContent = 'On hold';
          else state.textContent = Number(length) > 60 ? 'Overlaps a booking' : 'Booked';
          caption.append(state);
        }
        label.append(radio, caption);
        return label;
      }));
      visibleTimes = signature;
    }
    const message = slots.some(slot => slot.remaining) ? '' : 'No times available. Try another date or a shorter session.';
    if (get('availability').textContent !== message) get('availability').textContent = message;
    if (coupon && !latest.offer) {
      coupon = '';
      if (!locked) status.textContent = 'All five free sessions have been claimed. Review the price before paying.';
    }
    result = latest;
  } catch {
    if (requestNumber !== sequence) return;
    result = undefined;
    get('availability').textContent = 'Could not load times. Try again or call the gaming café.';
  }
  updateSummary();
}

form.addEventListener('change', event => {
  if (event.target === date || event.target === minutes) {
    if (event.target === minutes) coupon = '';
    result = undefined;
    visibleTimes = '';
    times.replaceChildren();
    get('availability').textContent = 'Checking available times…';
    updateSummary();
    refresh();
  } else if (event.target.name === 'time') updateSummary();
});

get('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(get('reference').textContent);
    get('copy').textContent = 'Reference copied';
  } catch {
    status.textContent = 'Select the booking reference to copy it.';
  }
});

get('claim-coupon').addEventListener('click', () => {
  if (!result?.offer || busy || locked) return;
  coupon = result.offer.code;
  if (minutes.value !== '60') {
    minutes.value = '60';
    minutes.dispatchEvent(new Event('change', { bubbles: true }));
    coupon = 'WILDCATFREE';
  }
  updateSummary();
});

function showConfirmation(booking, details, message) {
  locked = true;
  status.textContent = message;
  get('confirmed-slot').textContent = describe(details);
  get('reference').textContent = booking.id;
  get('confirmation').hidden = false;
  get('copy').focus();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (pay.disabled) return;
  const details = Object.fromEntries(new FormData(form));
  details.minutes = Number(details.minutes);
  if (coupon) details.coupon = coupon;
  details.phone = details.phone.replace(/[\s()-]/g, '');
  if (!/^\+?\d{10,15}$/.test(details.phone)) {
    status.textContent = 'Enter a valid mobile number.';
    form.elements.phone.focus();
    return;
  }
  busy = true;
  updateSummary();
  status.textContent = 'Reserving your time…';
  const unlock = () => { busy = false; updateSummary(); refresh(); };
  try {
    if (!details.coupon && !window.Razorpay) throw new Error('Checkout could not load. Refresh the page and try again.');
    const booking = await request('/bookings', details);
    if (booking.status === 'confirmed' && booking.coupon) {
      showConfirmation(booking, details, 'Free one-hour booking confirmed.');
      unlock();
      return;
    }
    status.textContent = 'Your time is held until ' + clock.format(booking.expires * 1000) + ' IST.';
    new window.Razorpay({
      key: booking.key, order_id: booking.orderId, amount: booking.amount, currency: 'INR',
      name: 'Wildcat IT Solutions', description: 'Gaming session',
      prefill: { name: details.name, contact: details.phone },
      modal: { ondismiss() {
        if (locked) return;
        status.textContent = 'Checkout closed. If you paid, contact the shop with reference ' + booking.id + '.';
        unlock();
      } },
      async handler(payment) {
        locked = true;
        status.textContent = 'Verifying payment…';
        try {
          const verified = await request('/verify', { id: booking.id,
            paymentId: payment.razorpay_payment_id, signature: payment.razorpay_signature });
          if (verified.status === 'confirmed') {
            showConfirmation(booking, details, 'Payment verified.');
          } else {
            status.textContent = 'Payment arrived after the hold expired. Call the shop with reference ' + booking.id + '.';
          }
        } catch {
          status.textContent = 'Payment confirmation is pending. Call the shop with reference ' + booking.id + ' before paying again.';
        } finally { unlock(); }
      },
    }).open();
  } catch (error) {
    status.textContent = error.message;
    unlock();
  }
});
refresh();
setInterval(() => { if (!document.hidden && !busy && !locked) refresh(); }, 5000);
