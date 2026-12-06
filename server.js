const express = require('express');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path');

const db = new Database(path.join(__dirname, 'spicestack.db'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT, email TEXT UNIQUE, hash TEXT, role TEXT DEFAULT 'customer');
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER);
CREATE TABLE IF NOT EXISTS dining_tables(id INTEGER PRIMARY KEY, label TEXT, seats INTEGER);
CREATE TABLE IF NOT EXISTS menu(id INTEGER PRIMARY KEY, name TEXT, category TEXT, price INTEGER, veg INTEGER, blurb TEXT);
CREATE TABLE IF NOT EXISTS reservations(id INTEGER PRIMARY KEY, user_id INTEGER, table_id INTEGER, date TEXT, time TEXT, guests INTEGER, status TEXT DEFAULT 'booked');
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, reservation_id INTEGER, user_id INTEGER, items TEXT, total INTEGER, status TEXT DEFAULT 'new', created TEXT DEFAULT CURRENT_TIMESTAMP);
`);

function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
}
function checkPw(pw, stored) {
  const [salt] = stored.split(':');
  return hashPw(pw, salt) === stored;
}

if (!db.prepare('SELECT COUNT(*) c FROM dining_tables').get().c) {
  const t = db.prepare('INSERT INTO dining_tables(label,seats) VALUES (?,?)');
  [['T1', 2], ['T2', 2], ['T3', 4], ['T4', 4], ['T5', 4], ['T6', 6], ['T7', 6], ['T8', 8]].forEach(r => t.run(...r));
  const m = db.prepare('INSERT INTO menu(name,category,price,veg,blurb) VALUES (?,?,?,?,?)');
  [
    ['Paneer Tikka', 'Starters', 240, 1, 'Charred in the tandoor with mint chutney'],
    ['Chicken 65', 'Starters', 260, 0, 'Crisp, curry-leaf fried, Hyderabad style'],
    ['Veg Manchow Soup', 'Starters', 150, 1, 'Peppery broth topped with fried noodles'],
    ['Hyderabadi Chicken Dum Biryani', 'Mains', 340, 0, 'Sealed in the pot and slow-cooked'],
    ['Veg Dum Biryani', 'Mains', 280, 1, 'Seasonal vegetables, saffron rice'],
    ['Butter Chicken', 'Mains', 320, 0, 'Creamy tomato gravy, best with naan'],
    ['Dal Tadka', 'Mains', 190, 1, 'Yellow lentils with a garlic-chilli tempering'],
    ['Butter Naan', 'Breads', 50, 1, 'Soft, blistered, brushed with butter'],
    ['Gulab Jamun', 'Desserts', 90, 1, 'Two warm dumplings in cardamom syrup'],
    ['Masala Chai', 'Drinks', 60, 1, 'Strong, sweet and gingery'],
    ['Fresh Lime Soda', 'Drinks', 80, 1, 'Sweet, salted or mixed']
  ].forEach(r => m.run(...r));
}
if (!db.prepare("SELECT 1 FROM users WHERE role='staff'").get()) {
  db.prepare('INSERT INTO users(name,email,hash,role) VALUES (?,?,?,?)')
    .run('Kitchen Staff', 'kitchen@spicestack.in', hashPw('kitchen123'), 'staff');
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  const row = db.prepare('SELECT u.id,u.name,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?').get(token);
  if (!row) return res.status(401).json({ error: 'Please log in again.' });
  req.user = row;
  next();
}
const staffOnly = (req, res, next) =>
  req.user.role === 'staff' ? next() : res.status(403).json({ error: 'Kitchen staff only.' });

function startSession(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sessions(token,user_id) VALUES (?,?)').run(token, userId);
  return token;
}

app.post('/api/register', (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password || password.length < 6)
    return res.status(400).json({ error: 'Enter your name, email and a password of at least 6 characters.' });
  try {
    const r = db.prepare('INSERT INTO users(name,email,hash) VALUES (?,?,?)').run(name.trim(), email.trim().toLowerCase(), hashPw(password));
    res.json({ token: startSession(r.lastInsertRowid) });
  } catch {
    res.status(409).json({ error: 'This email is already registered. Try logging in.' });
  }
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body;
  const u = db.prepare('SELECT * FROM users WHERE email=?').get((email || '').trim().toLowerCase());
  if (!u || !checkPw(password || '', u.hash))
    return res.status(401).json({ error: 'Email or password is wrong.' });
  res.json({ token: startSession(u.id) });
});

app.get('/api/me', auth, (req, res) => res.json(req.user));
app.get('/api/menu', auth, (req, res) => res.json(db.prepare('SELECT * FROM menu').all()));

app.get('/api/tables', auth, (req, res) => {
  const { date, time } = req.query;
  const taken = db.prepare("SELECT table_id FROM reservations WHERE date=? AND time=? AND status='booked'").all(date, time).map(r => r.table_id);
  res.json(db.prepare('SELECT * FROM dining_tables').all().map(t => ({ ...t, taken: taken.includes(t.id) })));
});

app.post('/api/reservations', auth, (req, res) => {
  const { table_id, date, time, guests } = req.body;
  const t = db.prepare('SELECT * FROM dining_tables WHERE id=?').get(table_id);
  if (!t || !date || !time || !guests) return res.status(400).json({ error: 'Pick a date, time, guests and a table.' });
  if (guests > t.seats) return res.status(400).json({ error: `Table ${t.label} seats only ${t.seats}.` });
  if (db.prepare("SELECT 1 FROM reservations WHERE table_id=? AND date=? AND time=? AND status='booked'").get(table_id, date, time))
    return res.status(409).json({ error: 'That table was just booked. Pick another.' });
  const r = db.prepare('INSERT INTO reservations(user_id,table_id,date,time,guests) VALUES (?,?,?,?,?)').run(req.user.id, table_id, date, time, guests);
  res.json({ id: r.lastInsertRowid });
});

app.get('/api/reservations', auth, (req, res) => {
  res.json(db.prepare(`SELECT r.*, t.label FROM reservations r JOIN dining_tables t ON t.id=r.table_id
    WHERE r.user_id=? ORDER BY r.date DESC, r.time DESC`).all(req.user.id));
});

app.delete('/api/reservations/:id', auth, (req, res) => {
  db.prepare("UPDATE reservations SET status='cancelled' WHERE id=? AND user_id=?").run(req.params.id, req.user.id);
  res.json({ ok: true });
});

app.post('/api/orders', auth, (req, res) => {
  const { reservation_id, items } = req.body;
  const r = db.prepare("SELECT 1 FROM reservations WHERE id=? AND user_id=? AND status='booked'").get(reservation_id, req.user.id);
  if (!r) return res.status(400).json({ error: 'Choose one of your active bookings.' });
  let total = 0;
  const lines = [];
  for (const it of items || []) {
    const m = db.prepare('SELECT * FROM menu WHERE id=?').get(it.id);
    if (m && it.qty > 0) { total += m.price * it.qty; lines.push({ name: m.name, qty: it.qty }); }
  }
  if (!lines.length) return res.status(400).json({ error: 'Add at least one dish.' });
  db.prepare('INSERT INTO orders(reservation_id,user_id,items,total) VALUES (?,?,?,?)').run(reservation_id, req.user.id, JSON.stringify(lines), total);
  res.json({ total });
});

app.get('/api/orders', auth, (req, res) => {
  res.json(db.prepare(`SELECT o.*, t.label FROM orders o JOIN reservations r ON r.id=o.reservation_id
    JOIN dining_tables t ON t.id=r.table_id WHERE o.user_id=? ORDER BY o.id DESC`).all(req.user.id)
    .map(o => ({ ...o, items: JSON.parse(o.items) })));
});

app.get('/api/kitchen', auth, staffOnly, (req, res) => {
  res.json(db.prepare(`SELECT o.*, t.label, r.date, r.time FROM orders o JOIN reservations r ON r.id=o.reservation_id
    JOIN dining_tables t ON t.id=r.table_id WHERE o.status!='served' ORDER BY o.id`).all()
    .map(o => ({ ...o, items: JSON.parse(o.items) })));
});

app.patch('/api/kitchen/:id', auth, staffOnly, (req, res) => {
  if (!['new', 'preparing', 'ready', 'served'].includes(req.body.status)) return res.status(400).json({ error: 'Bad status.' });
  db.prepare('UPDATE orders SET status=? WHERE id=?').run(req.body.status, req.params.id);
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`SpiceStack running at http://localhost:${PORT}`));
