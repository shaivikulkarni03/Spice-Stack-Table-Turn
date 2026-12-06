const $ = id => document.getElementById(id);
const token = localStorage.getItem('token');
if (!token) location.href = 'index.html';

let me, menu = [], cart = {}, pickedTable = null, kitchenTimer = null;

async function api(path, method = 'GET', body) {
  const res = await fetch('/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 401) { localStorage.removeItem('token'); location.href = 'index.html'; }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}

function showTab(name) {
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('on', p.id === name));
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
  clearInterval(kitchenTimer);
  if (name === 'reserve') loadTables();
  if (name === 'menu') loadMenuPage();
  if (name === 'mine') loadMine();
  if (name === 'kitchen') { loadKitchen(); kitchenTimer = setInterval(loadKitchen, 5000); }
}

async function loadTables() {
  const date = $('r-date').value, time = $('r-time').value;
  if (!date) { $('floor').innerHTML = '<p>Choose a date to see free tables.</p>'; return; }
  const tables = await api(`/tables?date=${date}&time=${time}`);
  $('floor').innerHTML = '';
  tables.forEach(t => {
    const d = document.createElement('div');
    d.className = 'tbl' + (t.seats <= 2 ? ' small' : '') + (t.taken ? ' taken' : '') + (pickedTable === t.id ? ' pick' : '');
    d.innerHTML = `${t.label}<small>${t.seats} seats</small>`;
    if (!t.taken) d.onclick = () => { pickedTable = t.id; loadTables(); };
    $('floor').appendChild(d);
  });
}

async function book() {
  $('r-msg').className = 'msg';
  try {
    await api('/reservations', 'POST', {
      table_id: pickedTable, date: $('r-date').value, time: $('r-time').value, guests: +$('r-guests').value
    });
    pickedTable = null;
    $('r-msg').textContent = '';
    toast('Table booked');
    showTab('menu');
  } catch (e) { $('r-msg').textContent = e.message; }
}

async function loadMenuPage() {
  const res = await api('/reservations');
  const active = res.filter(r => r.status === 'booked');
  $('o-res').innerHTML = active.length
    ? active.map(r => `<option value="${r.id}">${r.date} ${r.time} – table ${r.label}</option>`).join('')
    : '<option value="">Book a table first</option>';
  if (!menu.length) menu = await api('/menu');
  const cats = [...new Set(menu.map(m => m.category))];
  $('menu-list').innerHTML = cats.map(c => `<div class="cat">${c}</div>` + menu.filter(m => m.category === c).map(m => `
    <div class="dish">
      <div><b><span class="dot ${m.veg ? '' : 'nv'}" title="${m.veg ? 'Veg' : 'Non-veg'}"></span>${m.name}</b><p>${m.blurb}</p></div>
      <div class="qty"><span>₹${m.price}</span>
        <button aria-label="Remove one ${m.name}" data-d="${m.id}" data-v="-1">−</button>
        <span id="q${m.id}">${cart[m.id] || 0}</span>
        <button aria-label="Add one ${m.name}" data-d="${m.id}" data-v="1">+</button>
      </div>
    </div>`).join('')).join('');
  updateTotal();
}

function updateTotal() {
  const total = menu.reduce((s, m) => s + (cart[m.id] || 0) * m.price, 0);
  $('cart-total').textContent = 'Total ₹' + total;
}

async function sendOrder() {
  $('o-msg').className = 'msg';
  const items = Object.entries(cart).filter(([, q]) => q > 0).map(([id, qty]) => ({ id: +id, qty }));
  try {
    const r = await api('/orders', 'POST', { reservation_id: +$('o-res').value, items });
    cart = {};
    $('o-msg').textContent = '';
    toast(`Order sent. Total ₹${r.total}`);
    showTab('mine');
  } catch (e) { $('o-msg').textContent = e.message; }
}

async function loadMine() {
  const [res, ords] = await Promise.all([api('/reservations'), api('/orders')]);
  $('my-res').innerHTML = res.length ? res.map(r => `
    <div class="card"><span><b>Table ${r.label}</b> · ${r.date} at ${r.time} · ${r.guests} guests</span>
    <span><span class="tag">${r.status}</span> ${r.status === 'booked' ? `<button class="link" style="color:var(--chilli)" data-cancel="${r.id}">Cancel</button>` : ''}</span></div>`).join('')
    : '<p>No bookings yet. Reserve a table to get started.</p>';
  $('my-orders').innerHTML = ords.length ? ords.map(o => `
    <div class="card"><span><b>Table ${o.label}</b> · ${o.items.map(i => `${i.qty}× ${i.name}`).join(', ')}</span>
    <span>₹${o.total} <span class="tag ${o.status}">${o.status}</span></span></div>`).join('')
    : '<p>No orders yet. Pick dishes from the menu.</p>';
}

async function loadKitchen() {
  const orders = await api('/kitchen');
  const next = { new: 'preparing', preparing: 'ready', ready: 'served' };
  const label = { new: 'Start cooking', preparing: 'Mark ready', ready: 'Mark served' };
  $('k-board').innerHTML = orders.length ? orders.map(o => `
    <div class="ticket ${o.status}">
      <b>Table ${o.label} · ${o.date} ${o.time}</b>
      <ul>${o.items.map(i => `<li>${i.qty}× ${i.name}</li>`).join('')}</ul>
      <span class="tag ${o.status}" style="justify-self:start">${o.status}</span>
      <button class="btn" data-k="${o.id}" data-next="${next[o.status]}">${label[o.status]}</button>
    </div>`).join('') : '<p>No open orders. New pre-orders appear here automatically.</p>';
}

// Events
document.addEventListener('click', async e => {
  const t = e.target;
  if (t.dataset.tab) showTab(t.dataset.tab);
  if (t.dataset.go) showTab(t.dataset.go);
  if (t.dataset.d) {
    const id = t.dataset.d;
    cart[id] = Math.max(0, (cart[id] || 0) + +t.dataset.v);
    $('q' + id).textContent = cart[id];
    updateTotal();
  }
  if (t.dataset.cancel) { await api('/reservations/' + t.dataset.cancel, 'DELETE'); loadMine(); }
  if (t.dataset.k) { await api('/kitchen/' + t.dataset.k, 'PATCH', { status: t.dataset.next }); loadKitchen(); }
});
$('r-date').onchange = $('r-time').onchange = loadTables;
$('r-book').onclick = book;
$('o-send').onclick = sendOrder;
$('logout').onclick = () => { localStorage.removeItem('token'); location.href = 'index.html'; };

(async () => {
  me = await api('/me');
  $('hello').textContent = 'Welcome, ' + me.name.split(' ')[0];
  if (me.role === 'staff') $('kitchen-tab').hidden = false;
  const today = new Date().toISOString().slice(0, 10);
  $('r-date').min = $('r-date').value = today;
})();
