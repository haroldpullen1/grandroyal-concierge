/* GrandRoyal Hotels — on-platform booking widget for booking.grandroyaltravel.com.
 * Replaces the Booking.com bounce-out: users search, pay and book ON this domain.
 * Served from the grandroyal-concierge Vercel project (same origin as /api/hotels),
 * loaded by a one-line tag in hotels.html. The API key stays server-side.
 *
 * HONESTY: every price comes straight from LiteAPI's live response — never invented.
 *
 * GO-LIVE FLAG: while LIVE=false the widget is SANDBOX (LiteAPI sand_ key, test card,
 * no real room, no money). In sandbox it renders ONLY when the URL has ?preview=1, so
 * the public page is unchanged and no visitor can ever get a fake confirmation. When
 * Harold funds LiteAPI and swaps LITEAPI_KEY to the prod_ key, set LIVE=true (and the
 * Payment SDK publicKey flips to 'live' automatically) — then it renders for everyone.
 */
(function () {
  'use strict';
  if (window.__grtHotelsMounted) return;        // Rocket Loader can run us twice
  window.__grtHotelsMounted = true;

  var LIVE = false;                               // <-- flip to true at go-live (prod key)
  var API = 'https://grandroyal-concierge.vercel.app/api/hotels';
  var PAY_SDK = 'https://payment-wrapper.liteapi.travel/dist/liteAPIPayment.js?v=a1';
  var params = new URLSearchParams(location.search);
  var PREVIEW = params.get('preview') === '1';

  // In sandbox, only show for a preview URL. Live shows for everyone.
  if (!LIVE && !PREVIEW) return;

  function ready(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  // ---- styles (match the site's dark theme tokens) ----
  function injectCss() {
    if (document.getElementById('grt-hotels-css')) return;
    var s = document.createElement('style');
    s.id = 'grt-hotels-css';
    s.textContent = [
      '#grt-hotels{--h-brand:#2E6BFF;--h-cyan:#35D9D0;--h-text:#EAF0FF;--h-dim:#97A4C4;',
      '--h-line:rgba(255,255,255,.09);--h-panel:rgba(255,255,255,.045);--h-gold:#E8B54B;--h-green:#34D399;',
      'font-family:Inter,system-ui,sans-serif;color:var(--h-text);max-width:1180px;margin:0 auto;padding:0 18px}',
      '#grt-hotels *{box-sizing:border-box}',
      '#grt-hotels .gh-wrap{background:linear-gradient(180deg,rgba(46,107,255,.06),transparent),var(--h-panel);',
      'border:1px solid var(--h-line);border-radius:18px;padding:22px;margin:8px 0 28px}',
      '#grt-hotels .gh-eyebrow{font-size:.72rem;letter-spacing:.12em;text-transform:uppercase;color:var(--h-cyan);font-weight:700;margin-bottom:6px}',
      '#grt-hotels h3.gh-h{font-family:"Space Grotesk",system-ui,sans-serif;font-size:1.3rem;margin:0 0 4px}',
      '#grt-hotels .gh-sub{color:var(--h-dim);font-size:.9rem;margin:0 0 16px}',
      '#grt-hotels .gh-grid{display:grid;grid-template-columns:1.4fr .8fr 1fr 1fr .7fr auto;gap:10px;align-items:end}',
      '@media(max-width:820px){#grt-hotels .gh-grid{grid-template-columns:1fr 1fr}}',
      '#grt-hotels label{display:block;font-size:.72rem;font-weight:600;color:var(--h-dim);margin:0 0 5px;letter-spacing:.02em}',
      '#grt-hotels input{width:100%;background:rgba(255,255,255,.03);border:1px solid var(--h-line);border-radius:12px;',
      'padding:12px 13px;font-size:.92rem;color:var(--h-text);font-family:inherit}',
      '#grt-hotels input:focus{outline:none;border-color:var(--h-brand);background:rgba(46,107,255,.07)}',
      '#grt-hotels button.gh-btn{background:linear-gradient(135deg,#2E6BFF,#7C5CFF 60%,#35D9D0);color:#fff;border:0;',
      'border-radius:12px;padding:13px 22px;font-weight:700;font-size:.92rem;cursor:pointer;white-space:nowrap;font-family:inherit}',
      '#grt-hotels button.gh-btn:disabled{opacity:.5;cursor:default}',
      '#grt-hotels button.gh-ghost{background:rgba(255,255,255,.06);color:var(--h-text);border:1px solid var(--h-line);',
      'border-radius:10px;padding:9px 16px;font-weight:600;font-size:.86rem;cursor:pointer;font-family:inherit}',
      '#grt-hotels .gh-msg{font-size:.86rem;color:var(--h-dim);margin-top:12px;min-height:18px}',
      '#grt-hotels .gh-msg.err{color:#ff8da3}',
      '#grt-hotels .gh-banner{display:flex;gap:9px;align-items:center;font-size:.78rem;background:rgba(232,181,75,.12);',
      'border:1px solid rgba(232,181,75,.4);color:var(--h-gold);border-radius:11px;padding:9px 13px;margin-bottom:16px}',
      '#grt-hotels .gh-card{display:flex;flex-wrap:wrap;gap:12px;align-items:center;background:var(--h-panel);border:1px solid var(--h-line);',
      'border-radius:15px;padding:13px;margin-bottom:11px}',
      '#grt-hotels .gh-card img{width:76px;height:76px;object-fit:cover;border-radius:11px;background:rgba(255,255,255,.05);flex:none}',
      '#grt-hotels .gh-meta{flex:1 1 150px;min-width:0}',
      '#grt-hotels .gh-name{font-weight:700;font-size:.98rem;line-height:1.25}',
      '#grt-hotels .gh-stars{color:var(--h-gold);font-size:.82rem;white-space:nowrap}',
      '#grt-hotels .gh-room{font-size:.8rem;color:var(--h-dim);margin-top:2px}',
      '#grt-hotels .gh-pricecol{flex:0 0 auto;margin-left:auto;display:flex;flex-direction:column;align-items:flex-end;gap:7px}',
      '#grt-hotels .gh-price{font-family:"Space Grotesk",system-ui,sans-serif;font-weight:700;font-size:1.15rem;text-align:right;white-space:nowrap}',
      '#grt-hotels .gh-pnight{font-size:.68rem;color:#6A7797;font-weight:400;white-space:nowrap}',
      '@media(max-width:560px){#grt-hotels .gh-pricecol{flex:1 1 100%;flex-direction:row;justify-content:space-between;',
      'align-items:center;margin-left:0;margin-top:2px;padding-top:11px;border-top:1px solid var(--h-line)}',
      '#grt-hotels .gh-price{text-align:left}}',
      '#grt-hotels .gh-pill{display:inline-block;font-size:.66rem;font-weight:700;padding:2px 8px;border-radius:999px;margin-left:6px}',
      '#grt-hotels .gh-pill.ref{background:rgba(52,211,153,.14);color:var(--h-green)}',
      '#grt-hotels .gh-confirm{background:linear-gradient(180deg,rgba(52,211,153,.08),transparent),var(--h-panel);',
      'border:1px solid rgba(52,211,153,.35);border-radius:16px;padding:22px}',
      '#grt-hotels .gh-ok{color:var(--h-green);font-family:"Space Grotesk",system-ui,sans-serif}',
      '#grt-hotels .gh-row2{display:grid;grid-template-columns:1fr 1fr;gap:12px}',
      '#grt-hotels #gh-pay{margin-top:14px}'
    ].join('');
    document.head.appendChild(s);
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function iso(d) { return d.toISOString().slice(0, 10); }

  function api(action, payload) {
    return fetch(API, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ action: action }, payload))
    }).then(function (r) { return r.json(); });
  }

  function loadPaySdk() {
    return new Promise(function (resolve, reject) {
      if (window.LiteAPIPayment) return resolve();
      var sc = document.createElement('script');
      sc.src = PAY_SDK; sc.setAttribute('data-cfasync', 'false');
      sc.onload = function () { resolve(); };
      sc.onerror = function () { reject(new Error('payment module failed to load')); };
      document.head.appendChild(sc);
    });
  }

  function build(root) {
    var ci = new Date(); ci.setDate(ci.getDate() + 14);
    var co = new Date(ci); co.setDate(co.getDate() + 2);
    root.innerHTML =
      '<div class="gh-wrap" id="gh-search">' +
        (LIVE ? '' : '<div class="gh-banner">🧪 <span>Preview — LiteAPI sandbox. Real prices, but bookings are test-only (no room is held, no card is charged). Goes live once the production key is funded.</span></div>') +
        '<div class="gh-eyebrow">Book on GrandRoyal · no bounce to Booking.com</div>' +
        '<h3 class="gh-h">Find & book your stay</h3>' +
        '<p class="gh-sub">Live hotel prices, booked right here — never leave the platform.</p>' +
        '<div class="gh-grid">' +
          '<div><label>City</label><input id="gh-city" value="Berlin" placeholder="e.g. Barcelona"></div>' +
          '<div><label>Country (ISO-2)</label><input id="gh-country" maxlength="2" value="DE"></div>' +
          '<div><label>Check-in</label><input id="gh-ci" type="date" value="' + iso(ci) + '"></div>' +
          '<div><label>Check-out</label><input id="gh-co" type="date" value="' + iso(co) + '"></div>' +
          '<div><label>Adults</label><input id="gh-ad" type="number" min="1" max="8" value="2"></div>' +
          '<div><button class="gh-btn" id="gh-go">Search</button></div>' +
        '</div>' +
        '<div class="gh-msg" id="gh-msg"></div>' +
      '</div>' +
      '<div id="gh-results"></div>' +
      '<div class="gh-wrap" id="gh-book" style="display:none"></div>' +
      '<div id="gh-confirm"></div>';

    var $ = function (id) { return document.getElementById(id); };
    var current = null;

    function msg(t, err) { $('gh-msg').textContent = t || ''; $('gh-msg').className = 'gh-msg' + (err ? ' err' : ''); }

    function search() {
      var btn = $('gh-go'); btn.disabled = true; msg('Searching…');
      $('gh-results').innerHTML = ''; $('gh-book').style.display = 'none';
      api('search', { cityName: $('gh-city').value, countryCode: $('gh-country').value, limit: 20 })
        .then(function (s) {
          if (!s.ok) throw new Error(s.error || 'Search failed');
          if (!s.hotels.length) { msg('No hotels found for that city.'); return null; }
          msg('Found ' + s.hotels.length + ' hotels — checking live prices…');
          var ids = s.hotels.slice(0, 15).map(function (h) { return h.id; });
          var byId = {}; s.hotels.forEach(function (h) { byId[h.id] = h; });
          return api('rates', {
            hotelIds: ids, checkin: $('gh-ci').value, checkout: $('gh-co').value,
            adults: +$('gh-ad').value, currency: 'EUR', guestNationality: $('gh-country').value || 'DE'
          }).then(function (r) {
            if (!r.ok) throw new Error(r.error || 'No live rates available');
            render(r.offers, byId); msg('');
          });
        })
        .catch(function (e) { msg(e.message, true); })
        .then(function () { btn.disabled = false; });
    }

    function nights() {
      var a = new Date($('gh-ci').value), b = new Date($('gh-co').value);
      return Math.max(1, Math.round((b - a) / 86400000));
    }

    function render(offers, byId) {
      var box = $('gh-results'); box.innerHTML = '';
      if (!offers.length) { box.innerHTML = '<div class="gh-wrap">No rooms available for these dates.</div>'; return; }
      var n = nights();
      offers.forEach(function (o) {
        var h = byId[o.hotelId] || {};
        var per = Math.round(o.price / n);
        var el = document.createElement('div'); el.className = 'gh-card';
        el.innerHTML =
          (h.thumbnail ? '<img src="' + esc(h.thumbnail) + '" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">' : '<img alt="">') +
          '<div class="gh-meta"><div class="gh-name">' + esc(h.name || 'Hotel') +
          (h.stars ? ' <span class="gh-stars">' + '★'.repeat(Math.min(5, h.stars)) + '</span>' : '') + '</div>' +
          '<div class="gh-room">' + esc(o.roomName || '') + (o.board ? ' · ' + esc(o.board) : '') +
          (o.refundable ? '<span class="gh-pill ref">Refundable</span>' : '') + '</div>' +
          '<div class="gh-room">' + esc(h.city || '') + '</div></div>' +
          '<div class="gh-pricecol"><div class="gh-price">' + esc(o.currency) + ' ' + o.price +
          '<div class="gh-pnight">' + esc(o.currency) + ' ' + per + ' / night · ' + n + ' nights</div></div>' +
          '<button class="gh-ghost">Book</button></div>';
        el.querySelector('button').addEventListener('click', function () { startBook(o, h); });
        box.appendChild(el);
      });
    }

    function startBook(offer, hotel) {
      current = { offer: offer, hotel: hotel };
      $('gh-book').style.display = 'block';
      $('gh-book').innerHTML =
        '<div class="gh-eyebrow">Guest details</div>' +
        '<h3 class="gh-h">' + esc(hotel.name || 'Hotel') + '</h3>' +
        '<p class="gh-sub">' + esc(offer.roomName || '') + ' · ' + esc(offer.currency) + ' ' + offer.price +
        ' · ' + esc($('gh-ci').value) + ' → ' + esc($('gh-co').value) + '</p>' +
        '<div class="gh-row2"><div><label>First name</label><input id="gh-fn" value=""></div>' +
        '<div><label>Last name</label><input id="gh-ln" value=""></div></div>' +
        '<div style="margin-top:12px"><label>Email</label><input id="gh-em" type="email" value=""></div>' +
        (LIVE ? '' : '<div class="gh-banner" style="margin:14px 0 0">🧪 <span>Sandbox test card: <b>4242 4242 4242 4242</b>, any future expiry, any CVC. Nothing is charged.</span></div>') +
        '<div style="margin-top:14px"><button class="gh-btn" id="gh-reserve">Reserve & pay</button> ' +
        '<button class="gh-ghost" id="gh-back">Back</button></div>' +
        '<div id="gh-pay"></div><div class="gh-msg" id="gh-bmsg"></div>';
      $('gh-back').addEventListener('click', function () { $('gh-book').style.display = 'none'; });
      $('gh-reserve').addEventListener('click', reserve);
      $('gh-book').scrollIntoView({ behavior: 'smooth' });
    }

    function bmsg(t, err) { var e = $('gh-bmsg'); if (e) { e.textContent = t || ''; e.className = 'gh-msg' + (err ? ' err' : ''); } }

    function reserve() {
      var btn = $('gh-reserve'); btn.disabled = true; bmsg('Locking the rate…');
      var holder = { firstName: $('gh-fn').value.trim(), lastName: $('gh-ln').value.trim(), email: $('gh-em').value.trim() };
      if (!holder.firstName || !holder.lastName || !holder.email) { bmsg('Please fill in your name and email.', true); btn.disabled = false; return; }
      api('prebook', { offerId: current.offer.offerId }).then(function (pb) {
        if (!pb.ok) {
          // real LiteAPI staleness (sandbox) — guide the user honestly, never fake it
          bmsg('That rate just updated. Please search again for the latest price.', true);
          btn.disabled = false; return;
        }
        try {
          sessionStorage.setItem('grt_hotel_booking', JSON.stringify({
            prebookId: pb.prebookId, transactionId: pb.transactionId, holder: holder,
            hotelName: current.hotel.name, checkin: $('gh-ci').value, checkout: $('gh-co').value,
            price: pb.price, currency: pb.currency
          }));
        } catch (e) {}
        bmsg('Enter your payment details below.');
        var ret = location.origin + location.pathname + '?step=confirm' + (PREVIEW ? '&preview=1' : '');
        loadPaySdk().then(function () {
          var pay = new window.LiteAPIPayment({
            publicKey: LIVE ? 'live' : 'sandbox',
            secretKey: pb.secretKey,
            appearance: { theme: 'flat', variables: { colorPrimary: '#2E6BFF' } },
            options: { business: { name: 'GrandRoyal Travel' } },
            targetElement: '#gh-pay',
            returnUrl: ret
          });
          pay.handlePayment();
        }).catch(function (e) { bmsg(e.message, true); btn.disabled = false; });
      }).catch(function (e) { bmsg(e.message, true); btn.disabled = false; });
    }

    // after the payment redirect, confirm the booking
    (function maybeConfirm() {
      if (params.get('step') !== 'confirm') return;
      var raw; try { raw = sessionStorage.getItem('grt_hotel_booking'); } catch (e) {}
      if (!raw) return;
      var d = JSON.parse(raw);
      $('gh-search').style.display = 'none'; $('gh-results').innerHTML = '';
      var c = $('gh-confirm');
      c.innerHTML = '<div class="gh-confirm"><div class="gh-sub">Confirming your booking…</div></div>';
      api('book', { prebookId: d.prebookId, transactionId: d.transactionId, holder: d.holder, clientReference: 'grt-' + d.prebookId })
        .then(function (bk) {
          if (!bk.ok) throw new Error(bk.error || 'Booking could not be confirmed');
          try { sessionStorage.removeItem('grt_hotel_booking'); } catch (e) {}
          c.innerHTML =
            '<div class="gh-confirm"><div class="gh-eyebrow">Confirmed</div>' +
            '<h3 class="gh-h gh-ok">Booking confirmed ✓</h3>' +
            '<p class="gh-sub" style="color:var(--h-text)"><b>' + esc(d.hotelName || 'Hotel') + '</b><br>' +
            esc(d.checkin) + ' → ' + esc(d.checkout) + '</p>' +
            '<p class="gh-sub">Booking ID: <b style="color:var(--h-text)">' + esc(bk.bookingId || '—') + '</b><br>' +
            'Confirmation: <b style="color:var(--h-text)">' + esc(bk.confirmationCode || '—') + '</b><br>' +
            'Status: <b style="color:var(--h-text)">' + esc(bk.status || '—') + '</b><br>' +
            'Total: <b style="color:var(--h-text)">' + esc(d.currency || '') + ' ' + esc(d.price || '') + '</b></p>' +
            (LIVE ? '' : '<div class="gh-banner">🧪 <span>Sandbox booking — no room reserved, no money moved.</span></div>') +
            '<button class="gh-ghost" onclick="location.href=location.pathname' + (PREVIEW ? "+'?preview=1'" : '') + '">New search</button></div>';
        })
        .catch(function (e) {
          c.innerHTML = '<div class="gh-confirm"><h3 class="gh-h" style="color:#ff8da3">Booking not completed</h3><p class="gh-sub">' + esc(e.message) + '</p>' +
            '<button class="gh-ghost" onclick="location.href=location.pathname' + (PREVIEW ? "+'?preview=1'" : '') + '">Try again</button></div>';
        });
    })();

    $('gh-go').addEventListener('click', search);
  }

  ready(function () {
    var root = document.getElementById('grt-hotels');
    if (!root) return;          // no mount point on this page
    injectCss();
    build(root);
  });
})();
