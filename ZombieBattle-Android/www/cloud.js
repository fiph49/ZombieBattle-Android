(function () {
  'use strict';
  const cfg = window.ZB_SUPABASE_CONFIG || {};
  const bridge = window.ZombieBattleBridge;
  const valid = typeof cfg.url === 'string' &&
    /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(cfg.url) &&
    typeof cfg.publishableKey === 'string' && cfg.publishableKey.startsWith('sb_publishable_');
  if (!valid || !bridge) { console.warn('Zombie Battle cloud is not configured.'); return; }

  const endpoint = cfg.url + '/functions/v1/zombie-auth';
  const SESSION_KEY = 'zombie_battle_cloud_session_v1';
  const el = id => document.getElementById(id);
  let session = null;
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { session = null; }

  const box = document.createElement('div');
  box.id = 'cloudAccountModal';
  box.className = 'modal-overlay';
  box.innerHTML = '<div class="modal-card center-banner">' +
    '<div class="modal-header"><div class="modal-title">☁️ Облачный аккаунт</div><button class="close-btn" id="cloudClose">✕</button></div>' +
    '<p id="cloudDesc" style="color:#cbd5e1">Создай аккаунт по игровому нику и паролю.</p>' +
    '<input id="cloudNick" class="nick-input" type="text" placeholder="Игровой ник" autocomplete="username" maxlength="20" style="user-select:text">' +
    '<input id="cloudPassword" class="nick-input" type="password" placeholder="Пароль (10–64 символа)" autocomplete="current-password" maxlength="64" style="user-select:text">' +
    '<button class="primary-btn" id="cloudCreate">ЗАРЕГИСТРИРОВАТЬСЯ</button>' +
    '<button class="buy-btn" id="cloudLink" style="width:100%;margin-top:8px">ВОЙТИ И ПРИВЯЗАТЬ ТЕКУЩЕЕ СОХРАНЕНИЕ</button>' +
    '<button class="buy-btn" id="cloudRestore" style="width:100%;margin-top:8px;background:#2563eb">ВОЙТИ И ЗАГРУЗИТЬ СОХРАНЕНИЕ</button>' +
    '<p id="cloudStatus" role="status" style="color:#93c5fd;margin-top:12px;min-height:32px"></p>' +
    '<p style="font-size:11px;color:#94a3b8">Используй отдельный пароль для игры, не пароль от других аккаунтов.</p></div>';
  document.body.appendChild(box);
  const say = value => { el('cloudStatus').textContent = value; };
  const saveSession = value => {
    session = value;
    localStorage.setItem(SESSION_KEY, JSON.stringify(value));
  };
  const clearSession = () => { session = null; localStorage.removeItem(SESSION_KEY); };
  const credentials = (requireCurrent = false) => {
    const nickname = el('cloudNick').value.trim();
    const password = el('cloudPassword').value;
    if (!/^[a-zA-Zа-яА-ЯёЁ0-9_]{3,20}$/.test(nickname)) throw new Error('Ник: 3–20 символов, буквы, цифры и _.');
    if (password.length < 10 || password.length > 64) throw new Error('Пароль должен содержать от 10 до 64 символов.');
    if (requireCurrent) {
      const current = bridge.getCurrentProfile();
      if (!current?.nick || current.nick.toLocaleLowerCase() !== nickname.toLocaleLowerCase()) {
        throw new Error('Ник должен совпадать с текущим игровым ником.');
      }
      if (!current.profile) throw new Error('Сначала создай игровой профиль.');
      return { nickname, password, current };
    }
    return { nickname, password };
  };
  async function api(action, data = {}, authenticated = false) {
    const headers = { 'Content-Type': 'application/json', apikey: cfg.publishableKey };
    if (authenticated && session?.token) headers.Authorization = 'Bearer ' + session.token;
    const response = await fetch(endpoint, {
      method: 'POST', headers, body: JSON.stringify({ action, ...data }),
    });
    let result = {};
    try { result = await response.json(); } catch { /* invalid response */ }
    if (!response.ok) {
      if (response.status === 401 && authenticated) clearSession();
      throw new Error(result.error || 'Не удалось связаться с облаком.');
    }
    return result;
  }
  const run = async fn => {
    ['cloudCreate', 'cloudLink', 'cloudRestore'].forEach(id => { el(id).disabled = true; });
    try { await fn(); } catch (error) { say('Ошибка: ' + (error.message || 'не удалось выполнить действие')); }
    finally { ['cloudCreate', 'cloudLink', 'cloudRestore'].forEach(id => { el(id).disabled = false; }); }
  };
  const show = () => { say(''); box.classList.add('active'); };
  el('cloudClose').onclick = () => box.classList.remove('active');

  async function uploadCurrent() {
    const current = bridge.getCurrentProfile();
    if (!current?.nick || !current.profile) throw new Error('Сначала войди в игровой аккаунт.');
    await api('save', { game_data: current.profile }, true);
    return current.nick;
  }
  async function restoreCloud() {
    const data = await api('restore', {}, true);
    bridge.applyCloudProfile(data.nickname, data.game_data);
    return data.nickname;
  }

  async function authenticate(mode, nickname, password) {
    const action = mode === 'register' ? 'register' : 'login';
    const result = await api(action, { nickname, password });
    saveSession(result);
    if (action === 'register') {
      // Existing local progress for this nickname is loaded and uploaded, not overwritten.
      bridge.enterLocalProfile(result.nickname);
      await uploadCurrent();
      return { message: 'Аккаунт создан! Старое локальное сохранение перенесено в облако.' };
    }
    try {
      const restoredNick = await restoreCloud();
      return { message: 'Вход выполнен! Облачное сохранение загружено.' };
    } catch (error) {
      if (!String(error.message || '').includes('пока пуст')) throw error;
      // First login after a legacy/local-only account: preserve its local save and seed cloud storage.
      bridge.enterLocalProfile(result.nickname);
      await uploadCurrent();
      return { message: 'Вход выполнен! Локальное сохранение сохранено в облако.' };
    }
  }

  el('cloudCreate').onclick = () => run(async () => {
    const c = credentials(true);
    const result = await api('register', { nickname: c.nickname, password: c.password });
    saveSession(result);
    await uploadCurrent();
    say('Готово! Облачный аккаунт ' + result.nickname + ' создан, сохранение загружено.');
  });
  el('cloudLink').onclick = () => run(async () => {
    const c = credentials(true);
    const result = await api('login', { nickname: c.nickname, password: c.password });
    saveSession(result);
    await uploadCurrent();
    say('Вход выполнен. Текущее сохранение привязано к облаку.');
  });
  el('cloudRestore').onclick = () => run(async () => {
    const c = credentials(false);
    const result = await api('login', { nickname: c.nickname, password: c.password });
    saveSession(result);
    const nick = await restoreCloud();
    say('Сохранение игрока ' + nick + ' загружено.');
    setTimeout(() => box.classList.remove('active'), 900);
  });

  const menu = document.querySelector('.lobby-menu');
  if (menu) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '☁️ ОБЛАЧНЫЙ АККАУНТ';
    button.style.background = 'linear-gradient(135deg,#0369a1,#1e40af)';
    button.onclick = show;
    menu.appendChild(button);
  }

  async function submitLeaderboard(wave) {
    const n = Math.floor(Number(wave));
    if (!Number.isFinite(n) || n < 1 || n > 100 || !session?.token) return;
    await api('leaderboard_submit', { wave: n }, true);
  }
  async function getLeaderboard() {
    const result = await api('leaderboard_get');
    return result.rows || [];
  }
  window.ZombieBattleCloud = { submitLeaderboard, getLeaderboard, authenticate };

  async function autosave() {
    try {
      if (!session?.token) return;
      const current = bridge.getCurrentProfile();
      if (!current?.nick || !current.profile || session.nickname?.toLowerCase() !== current.nick.toLowerCase()) return;
      await api('save', { game_data: current.profile }, true);
    } catch (error) { console.warn('Cloud autosave skipped', error); }
  }
  setInterval(autosave, 15000);
  window.addEventListener('pagehide', autosave);
})();
