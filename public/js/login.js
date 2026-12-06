let mode = 'login';
const $ = id => document.getElementById(id);

if (localStorage.getItem('token')) location.href = 'app.html';

function setMode(m) {
  mode = m;
  $('tab-login').classList.toggle('on', m === 'login');
  $('tab-register').classList.toggle('on', m === 'register');
  $('name-wrap').hidden = m === 'login';
  $('submit').textContent = m === 'login' ? 'Log in' : 'Create account';
  $('msg').textContent = '';
}

async function submit() {
  const body = { email: $('email').value, password: $('password').value };
  if (mode === 'register') body.name = $('name').value;
  try {
    const res = await fetch('/api/' + mode, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) { $('msg').textContent = data.error; return; }
    localStorage.setItem('token', data.token);
    location.href = 'app.html';
  } catch {
    $('msg').textContent = 'Cannot reach the server. Is it running?';
  }
}

$('tab-login').onclick = () => setMode('login');
$('tab-register').onclick = () => setMode('register');
$('submit').onclick = submit;
$('password').addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
