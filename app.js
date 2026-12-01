// =====================================================================
//  Le contenu des cases est sur le serveur (Supabase) : il n'est envoyé
//  qu'après le bon code, et chaque case seulement à partir de sa date.
// =====================================================================
const CODE_LENGTH = 4;
const DAYS = 24;
const YEAR = 2026;
const MONTH = 11; // décembre (janvier = 0)

const CFG = window.CAL_CONFIG;
const params = new URLSearchParams(location.search);
// Aperçu réservé à toi : ?apercu=<clé secrète> ouvre toutes les cases, sans rien enregistrer
const PREVIEW_KEY = params.get('apercu');

const state = { opened: [], answers: {}, santa: 0, connections: 0 };
let token = null;
let input = '';
let step = 'loading'; // 'create' -> 'confirm' -> connecté, ou 'login'
let firstCode = '';
let busy = false;
const contentCache = {};

const $ = (id) => document.getElementById(id);
const dots = $('dots').children;

async function rpc(name, args = {}) {
  const res = await fetch(`${CFG.url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: CFG.key, Authorization: `Bearer ${CFG.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${name} : ${res.status}`);
  return res.json();
}

// Si la connexion saute (métro, wifi…), on réessaie quelques fois en silence
async function rpcRetry(name, args, tries = 4) {
  for (let i = 0; ; i++) {
    try { return await rpc(name, args); } catch (e) {
      if (i >= tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
}

function render() {
  const texts = {
    loading: ['Bienvenue Josselin', 'Un instant…'],
    create: ['Bienvenue Josselin', 'Choisis un code secret à 4 chiffres'],
    confirm: ['Encore une fois', 'Confirme ton code secret'],
    login: ['Re-coucou Josselin', 'Entre ton code secret'],
  };
  const [title, subtitle] = texts[step];
  $('title').textContent = title;
  $('subtitle').textContent = subtitle;
  $('hint').classList.toggle('hidden', step !== 'create');
  Array.from(dots).forEach((d, i) => d.classList.toggle('filled', i < input.length));
}

function showMessage(text, isError = false) {
  const msg = $('message');
  msg.textContent = text;
  msg.classList.toggle('error', isError);
}

function fail(text) {
  showMessage(text, true);
  $('dots').classList.add('shake');
  setTimeout(() => {
    $('dots').classList.remove('shake');
    input = '';
    render();
  }, 400);
}

async function start() {
  render();
  if (PREVIEW_KEY) return startPreview();
  try {
    const s = await rpcRetry('cal_status');
    step = s.has_code ? 'login' : 'create';
  } catch {
    step = 'login';
    showMessage('Petit souci de connexion… vérifie ton réseau et recharge la page 💭', true);
  }
  render();
}

async function submit() {
  if (step === 'create') {
    firstCode = input;
    input = '';
    step = 'confirm';
    showMessage('');
    render();
    return;
  }

  if (busy) return;
  busy = true;
  try {
    if (step === 'confirm') {
      if (input !== firstCode) {
        step = 'create';
        firstCode = '';
        return fail('Les deux codes ne correspondent pas, on recommence 🙂');
      }
      const r = await rpcRetry('cal_create', { p_code: input });
      if (r.error === 'exists') {
        step = 'login';
        return fail('Un code existe déjà : entre ton code secret 🙂');
      }
      if (!r.token) return fail('Oups, ça n\'a pas marché… réessaie 💭');
      token = r.token;
      return success();
    }

    if (step === 'login') {
      const r = await rpcRetry('cal_login', { p_code: input });
      if (r.error === 'wait') {
        const min = Math.ceil(r.seconds / 60);
        return fail(`Trop d'essais… reviens dans ${min} min 🙈`);
      }
      if (r.error === 'nocode') {
        step = 'create';
        return fail('Choisis d\'abord ton code secret 🙂');
      }
      if (!r.token) {
        return fail(r.left > 0
          ? `Mauvais code… essaie encore 💭 (${r.left} essai${r.left > 1 ? 's' : ''} avant une petite pause)`
          : 'Mauvais code… petite pause de 10 min 🙈');
      }
      token = r.token;
      return success();
    }
  } catch {
    fail('Petit souci de connexion… réessaie dans un instant 💭');
  } finally {
    busy = false;
  }
}

async function success() {
  $('dots').classList.add('success');
  showMessage('');
  try {
    await loadState();
  } catch {
    $('dots').classList.remove('success');
    return fail('Petit souci de connexion… réessaie dans un instant 💭');
  }
  setTimeout(openCalendar, 400);
}

async function loadState() {
  const r = await rpcRetry('cal_load', { p_token: token });
  if (r.error) throw new Error(r.error);
  state.opened = r.opened || [];
  state.answers = r.answers || {};
  state.santa = r.santa || 0;
  state.connections = r.connections || 1;
  state.today = r.today;
}

function openCalendar() {
  $('login').classList.add('hidden');
  $('calendar').classList.remove('hidden');
  const n = state.connections;
  $('welcome').textContent = PREVIEW_KEY ? 'Mode aperçu : rien n\'est enregistré 👀'
    : n === 1 ? "C'est ta toute première visite ✨"
    : `C'est ta ${n}e visite ici 🤍`;
  renderDoors();
}

async function startPreview() {
  try {
    const r = await rpc('cal_admin', { p_key: PREVIEW_KEY, p_action: 'list_days' });
    if (r.error) throw new Error(r.error);
    state.ready = r.days;
    state.connections = 0;
    openCalendar();
  } catch {
    step = 'login';
    render();
    showMessage('Aperçu impossible (clé incorrecte ?)', true);
  }
}

// Si la session a expiré (onglet resté ouvert longtemps), on redemande le code
function sessionExpired() {
  closeModal();
  token = null;
  input = '';
  step = 'login';
  $('dots').classList.remove('success');
  $('calendar').classList.add('hidden');
  $('login').classList.remove('hidden');
  render();
  showMessage('Ça fait un moment… redonne-moi ton code 🙂');
}

// ---------- Cases ----------
const dayDate = (day) => new Date(YEAR, MONTH, day);
// Date du jour à Paris (AAAA-MM-JJ), comme le serveur
const parisToday = () => {
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  return state.today && state.today > local ? state.today : local;
};
const dayKey = (day) => `${YEAR}-12-${String(day).padStart(2, '0')}`;
const isUnlocked = (day) => Boolean(PREVIEW_KEY) || parisToday() >= dayKey(day);
const isToday = (day) => parisToday() === dayKey(day);

// Comme un vrai calendrier : les numéros sont mélangés, il faut chercher la case du jour
const ORDER = [7, 15, 2, 21, 11, 4, 18, 9, 23, 1, 13, 6, 16, 24, 10, 3, 20, 5, 12, 22, 8, 17, 14, 19];
// Le décor de chaque porte, ligne par ligne (4 portes par ligne)
const VARIANTS = [
  'gloss', 'holly', 'snow', 'gloss',
  'holly', 'gloss', 'burgundy', 'snow',
  'gloss', 'snow', 'holly', 'burgundy',
  'gold', 'gloss', 'snow', 'holly',
  'burgundy', 'holly', 'gloss', 'snow',
  'snow', 'gloss', 'gold', 'burgundy',
];

function renderDoors() {
  const opened = state.opened || [];
  $('doors').innerHTML = '';
  ORDER.forEach((day, i) => {
    const door = document.createElement('button');
    door.className = 'door';
    door.dataset.day = day;
    door.setAttribute('aria-label', `Case ${day}`);
    if (!isUnlocked(day)) door.classList.add('locked');
    if (isToday(day)) door.classList.add('today');
    if (opened.includes(day)) door.classList.add('opened');
    door.innerHTML = `
      <span class="door-inside"><span class="inside-star">✦</span></span>
      <span class="door-front ${VARIANTS[i]}"><span class="num">${day}</span></span>`;
    $('doors').appendChild(door);
  });
}

$('doors').addEventListener('click', (e) => {
  const door = e.target.closest('.door');
  if (!door) return;
  const day = Number(door.dataset.day);

  if (!isUnlocked(day)) {
    door.classList.remove('nope');
    void door.offsetWidth; // relance l'animation
    door.classList.add('nope');
    const date = dayDate(day).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
    return toast(`Patience mon cœur… celle-ci s'ouvre le ${date} 💫`);
  }

  if (door.classList.contains('opened')) return showDay(day);

  door.classList.add('opened');
  if (!PREVIEW_KEY) state.opened = [...new Set([...state.opened, day])];
  const loading = fetchDay(day).catch(() => null);
  setTimeout(() => showDay(day, loading), 700);
});

// ---------- Contenu d'une case ----------
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// Les passages entre [crochets] sont mis en évidence : ce sont les textes encore à écrire
const fmt = (s) => escapeHtml(s).replace(/\[([^\]]+)\]/g, '<span class="todo">[$1]</span>');
const paragraphs = (body = []) => body.map((p) => `<p>${fmt(p)}</p>`).join('');

const answers = () => state.answers;

// La réponse est gardée tout de suite à l'écran, puis envoyée au serveur
function saveAnswer(day, value) {
  state.answers[day] = value;
  if (PREVIEW_KEY) return;
  rpcRetry('cal_answer', { p_token: token, p_day: day, p_data: value })
    .then((r) => { if (r.error === 'session') sessionExpired(); })
    .catch(() => toast('Petit souci de connexion, ta réponse n\'est pas partie 😕 Réessaie plus tard'));
}

async function fetchDay(day) {
  if (contentCache[day]) return contentCache[day];
  const r = PREVIEW_KEY
    ? await rpc('cal_admin', { p_key: PREVIEW_KEY, p_action: 'preview', p_day: day })
    : await rpcRetry('cal_day', { p_token: token, p_day: day });
  if (r.error === 'session') { sessionExpired(); return null; }
  if (r.error) return null;
  const c = r.content || PENDING_CONTENT;
  if (r.content) contentCache[day] = c;
  return c;
}

// Case pas encore prête sur le serveur : un message doux plutôt qu'une case vide
const PENDING_CONTENT = {
  type: 'texte',
  title: 'Encore un peu de patience…',
  body: ["Cette case se prépare encore… reviens un peu plus tard dans la journée 🤍"],
  pending: true,
};

let countdownTimer;

const templates = {
  texte: (c) => `
    <h2>${fmt(c.title)}</h2>
    <div class="prose">${paragraphs(c.body)}</div>
    ${(c.images || []).map((src) => `<img class="screenshot" src="${escapeHtml(src)}" alt="Un de tes messages">`).join('')}`,

  lettre: (c) => `
    <h2>${fmt(c.title)}</h2>
    <div class="letter">
      ${paragraphs(c.body)}
      <p class="signature">${fmt(c.signature || '')}</p>
    </div>`,

  question: (c, day) => {
    const saved = answers()[day] || {};
    const months = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet',
      'août', 'septembre', 'octobre', 'novembre', 'décembre'];
    const dayOptions = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
    const monthOptions = months.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
    return `
      <h2>${fmt(c.title)}</h2>
      <div class="prose">${paragraphs(c.body)}</div>
      <form class="answer" data-kind="question">
        <label>${fmt(c.question)}</label>
        <div class="date-pick ${saved.found ? 'hidden' : ''}">
          <select aria-label="Jour" required><option value="">Jour</option>${dayOptions}</select>
          <select aria-label="Mois" required><option value="">Mois</option>${monthOptions}</select>
        </div>
        <button class="btn btn-outline ${saved.found ? 'hidden' : ''}" type="submit">Valider</button>
        <p class="feedback"></p>
        <div class="success ${saved.found ? '' : 'hidden'}">
          <p class="success-date">${c.answer.day} ${months[c.answer.month - 1]} 🤍</p>
          <p>${fmt(c.success)}</p>
        </div>
      </form>`;
  },

  quiz: (c) => `
    <h2>${fmt(c.title)}</h2>
    <div class="prose">${paragraphs(c.body)}</div>
    ${c.link
      ? `<a class="btn btn-outline" href="${escapeHtml(c.link)}" target="_blank" rel="noopener">${fmt(c.button)}</a>`
      : '<p class="todo">[Lien du quiz à ajouter]</p>'}`,

  colis: (c) => `
    <h2>${fmt(c.title)}</h2>
    <div class="parcel">
      <span class="parcel-icon" aria-hidden="true">🎁</span>
      <p>Va chercher ${fmt(c.parcel)} et ouvre-le.</p>
    </div>
    <div class="prose">${paragraphs(c.body)}</div>`,

  date: (c, day) => {
    const chosen = answers()[day];
    return `
      <h2>${fmt(c.title)}</h2>
      <div class="prose">${paragraphs(c.body)}</div>
      <form class="answer" data-kind="date">
        <label for="answer-date">${fmt(c.question)}</label>
        <input type="date" id="answer-date" required value="${escapeHtml(chosen || '')}">
        <button class="btn btn-outline" type="submit">${chosen ? 'Changer la date' : 'Valider'}</button>
        <p class="saved ${chosen ? '' : 'hidden'}">C'est noté 🤍</p>
      </form>`;
  },

  bon: (c) => `
    <h2 class="sr-only">${fmt(c.title)}</h2>
    <div class="prose">${paragraphs(c.body)}</div>
    <div class="ticket">
      <p class="ticket-kicker">Bon pour</p>
      <p class="ticket-title">${fmt(c.title)}</p>
      <p class="ticket-validity">${fmt(c.validity)}</p>
    </div>`,

  raisons: (c, day) => {
    const saved = answers()[day] || [];
    const fields = [0, 1, 2, 3, 4].map((i) => `
      <label class="reason">
        <span>${i + 1}.</span>
        <input type="text" maxlength="200" required value="${escapeHtml(saved[i] || '')}">
      </label>`).join('');
    return `
      <h2>${fmt(c.title)}</h2>
      <div class="prose">${paragraphs(c.body)}</div>
      <form class="answer" data-kind="raisons">
        ${fields}
        <button class="btn btn-outline" type="submit">${saved.length ? 'Mettre à jour' : 'Envoyer mes raisons'}</button>
        <p class="saved ${saved.length ? '' : 'hidden'}">Reçu 🤍</p>
      </form>`;
  },

  mot: (c, day) => {
    const saved = answers()[day];
    return `
      <h2>${fmt(c.title)}</h2>
      <div class="prose">${paragraphs(c.body)}</div>
      <form class="answer" data-kind="mot">
        <label for="answer-mot">${fmt(c.question)}</label>
        <textarea id="answer-mot" rows="3" maxlength="500" required>${escapeHtml(saved || '')}</textarea>
        <button class="btn btn-outline" type="submit">${saved ? 'Mettre à jour' : 'Envoyer'}</button>
        <p class="saved ${saved ? '' : 'hidden'}">Reçu 🤍</p>
      </form>`;
  },

  preferes: (c, day) => {
    const saved = answers()[day];
    const head = `<h2>${fmt(c.title)}</h2>`;
    if (saved) {
      const answered = c.questions.filter((q) => q.mine);
      const same = c.questions.filter((q, i) => q.mine === 'ab' || (q.mine && q.mine === saved[i])).length;
      const score = answered.length ? Math.round((same / answered.length) * 100) : null;
      const rows = c.questions.map((q, i) => `
        <li>
          <span class="compare-q">Toi : ${fmt(q[saved[i]])}</span>
          <span class="compare-a">Moi : ${fmt(q.mineLabel || q[q.mine] || '[Ta réponse]')}</span>
        </li>`).join('');
      return `${head}
        <p class="score">${score === null ? fmt('[Tes réponses à remplir]') : `${score} %`}</p>
        <p class="score-label">de compatibilité</p>
        <ul class="compare">${rows}</ul>`;
    }
    const rows = c.questions.map((q, i) => `
      <div class="choice">
        <label><input type="radio" name="q${i}" value="a" required><span>${fmt(q.a)}</span></label>
        <label><input type="radio" name="q${i}" value="b" required><span>${fmt(q.b)}</span></label>
      </div>`).join('');
    return `${head}
      <div class="prose">${paragraphs(c.body)}</div>
      <form class="answer" data-kind="preferes">
        ${rows}
        <button class="btn btn-outline" type="submit">Voir le résultat</button>
      </form>`;
  },

  mots: (c, day) => {
    const saved = answers()[day];
    const head = `<h2>${fmt(c.title)}</h2>`;
    if (saved) {
      const rows = c.questions.map((q, i) => `
        <li>
          <strong>${fmt(q.q)}</strong>
          <span class="compare-q">Toi : ${escapeHtml(saved[i])}</span>
          <span class="compare-a">Moi : ${fmt(q.mine)}</span>
        </li>`).join('');
      return `${head}<ul class="compare">${rows}</ul>`;
    }
    const rows = c.questions.map((q, i) => `
      <label for="mot-${i}">${fmt(q.q)}</label>
      <input type="text" id="mot-${i}" maxlength="40" required>`).join('');
    return `${head}
      <div class="prose">${paragraphs(c.body)}</div>
      <form class="answer" data-kind="mots">
        ${rows}
        <button class="btn btn-outline" type="submit">Voir mes réponses</button>
      </form>`;
  },

  qcm: (c, day) => {
    const saved = answers()[day];
    const head = `<h2>${fmt(c.title)}</h2>`;
    if (saved) return head + qcmResult(c, saved.score);
    return `${head}
      <div class="prose">${paragraphs(c.body)}</div>
      <div class="qcm"></div>`;
  },

  enigme: (c) => `
    <h2>${fmt(c.title)}</h2>
    <div class="prose">${paragraphs(c.body)}</div>
    <blockquote class="riddle">${fmt(c.riddle)}</blockquote>`,

  final: (c) => `
    <h2>${fmt(c.title)}</h2>
    ${c.video ? videoHtml(c.video) : ''}
    <div class="letter">${paragraphs(c.body)}</div>
    <div class="parcel">
      <span class="parcel-icon" aria-hidden="true">🎁</span>
      <p>Tu peux ouvrir ${fmt(c.parcel)}.</p>
    </div>
    ${c.voucher ? `
    <div class="ticket">
      <p class="ticket-kicker">Bon pour</p>
      <p class="ticket-title">${fmt(c.voucher)}</p>
    </div>` : ''}
    <div class="countdown">
      ${c.countdownTo
        ? `<p class="countdown-value" data-to="${escapeHtml(c.countdownTo)}"></p>`
        : '<p class="todo">[Date du compte à rebours à ajouter]</p>'}
      <p class="countdown-label">${fmt(c.countdownLabel)}</p>
    </div>`,
};

function videoHtml(url) {
  const yt = url.match(/(?:youtu\.be\/|v=)([\w-]{11})/);
  if (yt) {
    return `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${yt[1]}" allowfullscreen title="Vidéo"></iframe></div>`;
  }
  return `<div class="video"><video src="${escapeHtml(url)}" controls playsinline></video></div>`;
}

function updateCountdown() {
  const el = document.querySelector('.countdown-value');
  if (!el) return clearInterval(countdownTimer);
  const ms = new Date(el.dataset.to + 'T00:00:00') - new Date();
  if (ms <= 0) {
    el.textContent = "C'est aujourd'hui ✨";
    return;
  }
  const d = Math.floor(ms / 86400000);
  const h = Math.floor(ms / 3600000) % 24;
  const m = Math.floor(ms / 60000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  el.textContent = `${d} j  ${h} h  ${m} min  ${s} s`;
}

function qcmResult(c, score) {
  const n = c.questions.length;
  const ratio = score / n;
  const msg = ratio >= 0.8 ? c.endings.high : ratio >= 0.5 ? c.endings.mid : c.endings.low;
  return `
    <p class="score">${score} / ${n}</p>
    <p class="score-label">bonnes réponses</p>
    <div class="prose"><p>${fmt(msg)}</p></div>`;
}

// Une question à la fois : il clique, on montre la bonne réponse, puis on passe à la suivante
function runQcm(c, day) {
  const box = document.querySelector('#modal-content .qcm');
  if (!box) return;
  let i = 0;
  let score = 0;
  const picks = [];
  let locked = false;

  const render = () => {
    const q = c.questions[i];
    box.innerHTML = `
      <p class="qcm-progress">Question ${i + 1} / ${c.questions.length}</p>
      <p class="qcm-q">${fmt(q.q)}</p>
      <div class="qcm-options">
        ${q.options.map((o, k) => `<button type="button" data-k="${k}">${fmt(o)}</button>`).join('')}
      </div>`;
  };

  box.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-k]');
    if (!btn || locked) return;
    locked = true;
    const q = c.questions[i];
    const k = Number(btn.dataset.k);
    picks.push(k);
    if (k === q.answer) {
      score += 1;
      btn.classList.add('right');
    } else {
      btn.classList.add('wrong');
      box.querySelector(`[data-k="${q.answer}"]`).classList.add('right');
    }
    setTimeout(() => {
      locked = false;
      i += 1;
      if (i < c.questions.length) return render();
      saveAnswer(day, { picks, score });
      box.outerHTML = qcmResult(c, score);
    }, 1200);
  });

  render();
}

let showToken = 0;
async function showDay(day, loading) {
  const ticket = ++showToken;
  const card = document.querySelector('.modal-card');
  card.dataset.day = day;
  $('modal-day').textContent = day;
  if (!contentCache[day]) {
    card.dataset.type = 'loading';
    $('modal-content').innerHTML = '<p class="loading">Ouverture de la case…</p>';
    $('react').classList.add('hidden');
    $('modal').classList.remove('hidden');
  }
  const c = await (loading || fetchDay(day).catch(() => null));
  if (ticket !== showToken || !document.body.contains(card)) return;
  if (!c) {
    if (!token && !PREVIEW_KEY) return;
    $('modal-content').innerHTML = '<h2>Oups…</h2><div class="prose"><p>La case n\'a pas voulu s\'ouvrir, vérifie ta connexion et réessaie 💭</p></div>';
    $('react').classList.add('hidden');
    return;
  }
  card.dataset.type = c.type;
  $('modal-content').innerHTML = (templates[c.type] || templates.texte)(c, day);
  $('react-text').value = '';
  $('react').classList.toggle('hidden', Boolean(c.pending));
  $('modal').classList.remove('hidden');
  card.scrollTop = 0;
  if (c.type === 'qcm') runQcm(c, day);

  clearInterval(countdownTimer);
  if (document.querySelector('.countdown-value')) {
    updateCountdown();
    countdownTimer = setInterval(updateCountdown, 1000);
  }
}

$('modal-content').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  const day = Number(document.querySelector('.modal-card').dataset.day);
  if (form.dataset.kind === 'date') {
    saveAnswer(day, form.querySelector('input').value);
  } else if (form.dataset.kind === 'preferes') {
    saveAnswer(day, Array.from(form.querySelectorAll('input:checked'), (i) => i.value));
    return showDay(day);
  } else if (form.dataset.kind === 'mots') {
    saveAnswer(day, Array.from(form.querySelectorAll('input'), (i) => i.value.trim()));
    return showDay(day);
  } else if (form.dataset.kind === 'mot') {
    saveAnswer(day, form.querySelector('textarea').value.trim());
  } else if (form.dataset.kind === 'raisons') {
    saveAnswer(day, Array.from(form.querySelectorAll('input'), (i) => i.value.trim()));
  } else if (form.dataset.kind === 'question') {
    return checkQuestion(form, day);
  }
  form.querySelector('.saved').classList.remove('hidden');
});

// On garde le nombre d'essais : tu pourras savoir combien de fois il s'est trompé 😏
function checkQuestion(form, day) {
  const c = contentCache[day];
  const [d, m] = Array.from(form.querySelectorAll('select'), (s) => Number(s.value));
  const saved = answers()[day] || { attempts: 0, found: false };
  saved.attempts += 1;
  saved.found = d === c.answer.day && m === c.answer.month;
  saveAnswer(day, saved);

  const feedback = form.querySelector('.feedback');
  if (saved.found) {
    feedback.textContent = '';
    form.querySelector('.date-pick').classList.add('hidden');
    form.querySelector('button').classList.add('hidden');
    form.querySelector('.success').classList.remove('hidden');
  } else {
    feedback.textContent = c.wrong[Math.min(saved.attempts, c.wrong.length) - 1];
    feedback.classList.remove('nope');
    void feedback.offsetWidth;
    feedback.classList.add('nope');
  }
}

function closeModal() {
  showToken++;
  $('modal').classList.add('hidden');
  clearInterval(countdownTimer);
}
$('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

// ---------- Boîte aux lettres du Père Noël ----------
// Les lettres sont gardées et te seront envoyées toutes ensemble le 24 au soir
function renderMailboxCount() {
  const n = state.santa;
  $('mailbox-count').textContent = n === 0 ? ''
    : n === 1 ? 'Tu as déjà posté 1 lettre 🎅'
    : `Tu as déjà posté ${n} lettres 🎅`;
}

$('santa').addEventListener('click', () => {
  renderMailboxCount();
  $('mailbox').classList.remove('hidden');
});
$('mailbox-close').addEventListener('click', () => $('mailbox').classList.add('hidden'));
$('mailbox').addEventListener('click', (e) => { if (e.target.id === 'mailbox') $('mailbox').classList.add('hidden'); });

$('mailbox-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('mailbox-text').value.trim();
  if (!text) return;
  const btn = e.target.querySelector('button');
  btn.disabled = true;
  try {
    if (!PREVIEW_KEY) {
      const r = await rpcRetry('cal_post_santa', { p_token: token, p_text: text });
      if (r.error === 'session') return sessionExpired();
      if (!r.ok) throw new Error(r.error);
      state.santa = r.count;
    }
    $('mailbox-text').value = '';
    renderMailboxCount();
    toast('Lettre bien reçue par le Père Noël ✉️');
  } catch {
    toast('Le Père Noël n\'a pas reçu ta lettre 😕 Vérifie ta connexion et réessaie');
  } finally {
    btn.disabled = false;
  }
});

// ---------- Fin de case : un petit mot, puis un des 3 boutons (tous ferment la case) ----------
const REACT_TOASTS = {
  message: 'Elle attend ton message 😏',
  coeur: 'Ton ❤️ est bien parti',
  fermer: 'À demain 🤍',
};
$('react').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-choice]');
  if (!btn) return;
  const day = Number(document.querySelector('.modal-card').dataset.day);
  const choice = btn.dataset.choice;
  const comment = $('react-text').value.trim();
  if (!PREVIEW_KEY) {
    rpcRetry('cal_react', { p_token: token, p_day: day, p_comment: comment, p_choice: choice })
      .catch(() => {});
  }
  closeModal();
  toast(REACT_TOASTS[choice]);
});

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2800);
}

function press(key) {
  if (key === 'back') {
    input = input.slice(0, -1);
  } else if (input.length < CODE_LENGTH) {
    input += key;
  }
  render();
  if (input.length === CODE_LENGTH) setTimeout(submit, 150);
}

$('keypad').addEventListener('click', (e) => {
  const key = e.target.closest('button')?.dataset.key;
  if (key) press(key);
});

document.addEventListener('keydown', (e) => {
  if ($('login').classList.contains('hidden')) return;
  if (/^[0-9]$/.test(e.key)) press(e.key);
  if (e.key === 'Backspace') press('back');
});

$('logout').addEventListener('click', () => {
  token = null;
  input = '';
  step = 'login';
  $('dots').classList.remove('success');
  $('calendar').classList.add('hidden');
  $('login').classList.remove('hidden');
  render();
});

// ---------- Guirlandes de sapin ----------
// Petit générateur pseudo-aléatoire : la guirlande est identique à chaque visite
function seeded(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

const SVG_DEFS = `
  <defs>
    <radialGradient id="ball-red" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#ff8a8a"/><stop offset="35%" stop-color="#d4202c"/><stop offset="100%" stop-color="#5c0610"/>
    </radialGradient>
    <radialGradient id="ball-gold" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#fff4c2"/><stop offset="40%" stop-color="#d9a441"/><stop offset="100%" stop-color="#6e4a12"/>
    </radialGradient>
    <radialGradient id="berry" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#ff9a9a"/><stop offset="50%" stop-color="#c3121e"/><stop offset="100%" stop-color="#5a0008"/>
    </radialGradient>
    <radialGradient id="bulb" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#fffbe6"/><stop offset="35%" stop-color="#ffd27a" stop-opacity="0.9"/><stop offset="100%" stop-color="#ffb347" stop-opacity="0"/>
    </radialGradient>
    <pattern id="glitter" width="6" height="6" patternUnits="userSpaceOnUse">
      <circle cx="1" cy="1" r="0.7" fill="#fff6d0" opacity="0.8"/><circle cx="4" cy="3.5" r="0.5" fill="#8a5a10" opacity="0.6"/>
    </pattern>
  </defs>`;

function pine(rand, x0, x1, yAt, density) {
  const greens = ['#0f3d1e', '#174d27', '#1f5e2f', '#2b6e38', '#0b2e16'];
  let out = '';
  for (let k = 0; k < density; k++) {
    const x = x0 + rand() * (x1 - x0);
    const y = yAt(x) + (rand() - 0.5) * 28;
    const a = rand() * Math.PI * 2;
    const len = 6 + rand() * 9;
    out += `<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + Math.cos(a) * len).toFixed(1)}" y2="${(y + Math.sin(a) * len).toFixed(1)}" stroke="${greens[k % greens.length]}" stroke-width="${(1.2 + rand() * 1.3).toFixed(1)}" stroke-linecap="round"/>`;
  }
  return out;
}

const ball = (x, y, r, fill, glitter) => `
  <line x1="${x}" y1="${y - r - 6}" x2="${x}" y2="${y - r}" stroke="#c9a24a" stroke-width="1"/>
  <rect x="${x - r * 0.25}" y="${y - r - 3}" width="${r * 0.5}" height="4" rx="1" fill="#c9a24a"/>
  <circle cx="${x}" cy="${y}" r="${r}" fill="url(#${fill})"/>
  ${glitter ? `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#glitter)"/>` : ''}
  <ellipse cx="${x - r * 0.35}" cy="${y - r * 0.4}" rx="${r * 0.28}" ry="${r * 0.16}" fill="#fff" opacity="0.55" transform="rotate(-30 ${x - r * 0.35} ${y - r * 0.4})"/>`;

const berries = (x, y) => [[0, 0], [7, -3], [3, 6], [-6, 4], [10, 5]]
  .map(([dx, dy]) => `<circle cx="${x + dx}" cy="${y + dy}" r="4.2" fill="url(#berry)"/><circle cx="${x + dx - 1.3}" cy="${y + dy - 1.4}" r="1" fill="#fff" opacity="0.7"/>`).join('');

const holly = (x, y, rot) => `
  <path transform="translate(${x} ${y}) rotate(${rot})" d="M0 0 C6 -6 10 -4 14 -9 C14 -4 18 -2 22 -4 C20 0 22 4 26 5 C20 7 18 10 14 9 C12 6 6 6 0 0 Z" fill="#1d6b33" stroke="#0e3d1c" stroke-width="0.8"/>`;

const lights = (rand, x0, x1, yAt) => {
  let wire = '';
  let bulbs = '';
  for (let x = x0; x <= x1; x += 4) wire += `${x === x0 ? 'M' : 'L'}${x} ${(yAt(x) + Math.sin(x / 18) * 4).toFixed(1)} `;
  for (let x = x0 + 12; x < x1; x += 26 + rand() * 10) {
    const y = yAt(x) + Math.sin(x / 18) * 4;
    bulbs += `<circle class="bulb" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="url(#bulb)" style="animation-delay:${(-rand() * 3).toFixed(2)}s"/>
      <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.8" fill="#fffbe6"/>`;
  }
  return `<path d="${wire}" fill="none" stroke="#3a2a12" stroke-width="0.8" opacity="0.8"/>${bulbs}`;
};

function drawGarlands() {
  const r1 = seeded(42);
  const topY = (x) => 72 - Math.sin((x / 400) * Math.PI) * 10;
  $('garland-top').innerHTML = SVG_DEFS
    + pine(r1, -6, 406, topY, 1300)
    + lights(r1, 0, 400, (x) => topY(x) + 4)
    + holly(150, 60, -20) + holly(176, 58, 200) + holly(255, 62, -10)
    + berries(160, 52) + berries(268, 56) + berries(40, 70)
    + ball(92, 46, 22, 'ball-gold', true)
    + ball(330, 44, 24, 'ball-red', false)
    + ball(212, 50, 13, 'ball-red', false)
    + ball(375, 66, 11, 'ball-gold', false);

  const r2 = seeded(7);
  const botY = () => 30;
  $('garland-bottom').innerHTML = SVG_DEFS
    + pine(r2, -6, 406, botY, 1000)
    + lights(r2, 0, 400, () => 34)
    + berries(120, 28) + berries(300, 24)
    + ball(40, 38, 18, 'ball-red', false)
    + ball(250, 40, 12, 'ball-gold', true)
    + ball(362, 36, 16, 'ball-red', false);
}
drawGarlands();

// ---------- Lumières floues en arrière-plan (bokeh) ----------
const canvas = $('bokeh');
const ctx = canvas.getContext('2d');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let lightsBg = [];

function resizeBokeh() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function makeLight() {
  const warm = ['255, 200, 110', '255, 170, 80', '255, 225, 160', '230, 60, 50'];
  return {
    x: Math.random() * innerWidth,
    y: Math.random() * innerHeight * 0.85,
    r: 8 + Math.random() * 28,
    color: warm[Math.floor(Math.random() * (Math.random() < 0.85 ? 3 : 4))],
    phase: Math.random() * Math.PI * 2,
    speed: 0.004 + Math.random() * 0.01,
    vy: -0.05 - Math.random() * 0.1,
  };
}

function drawBokeh() {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  for (const l of lightsBg) {
    l.phase += l.speed;
    l.y += l.vy;
    if (l.y < -40) Object.assign(l, makeLight(), { y: innerHeight * 0.85 });
    const alpha = 0.18 + (Math.sin(l.phase) + 1) * 0.16;
    const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r);
    g.addColorStop(0, `rgba(${l.color}, ${alpha})`);
    g.addColorStop(0.7, `rgba(${l.color}, ${alpha * 0.6})`);
    g.addColorStop(1, `rgba(${l.color}, 0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(l.x, l.y, l.r, 0, Math.PI * 2);
    ctx.fill();
  }
  if (!reduceMotion) requestAnimationFrame(drawBokeh);
}

resizeBokeh();
addEventListener('resize', resizeBokeh);
lightsBg = Array.from({ length: 34 }, makeLight);
drawBokeh();

start();
