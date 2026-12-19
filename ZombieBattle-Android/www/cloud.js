(function(){
 'use strict';
 const cfg=window.ZB_SUPABASE_CONFIG||{};
 const bridge=window.ZombieBattleBridge;
 const valid=typeof cfg.url==='string' && /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(cfg.url) && typeof cfg.publishableKey==='string' && cfg.publishableKey.startsWith('sb_publishable_');
 if(!valid || !window.supabase?.createClient || !bridge){console.warn('Supabase cloud is not configured.');return;}
 const db=window.supabase.createClient(cfg.url,cfg.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 const el=id=>document.getElementById(id);
 const box=document.createElement('div');box.id='cloudAccountModal';box.className='modal-overlay';
 box.innerHTML='<div class="modal-card center-banner"><div class="modal-header"><div class="modal-title">☁️ Облачный аккаунт</div><button class="close-btn" id="cloudClose">✕</button></div><p id="cloudDesc" style="color:#cbd5e1">Создай облачный аккаунт или войди по игровому нику.</p><input id="cloudNick" class="nick-input" type="text" placeholder="Игровой ник" autocomplete="username" maxlength="20" style="user-select:text"><input id="cloudPassword" class="nick-input" type="password" placeholder="Пароль (от 8 символов)" autocomplete="current-password" style="user-select:text"><button class="primary-btn" id="cloudCreate">СОЗДАТЬ И ПРИВЯЗАТЬ</button><button class="buy-btn" id="cloudLink" style="width:100%;margin-top:8px">Уже есть аккаунт? Войти и привязать</button><button class="buy-btn" id="cloudRestore" style="width:100%;margin-top:8px;background:#2563eb">Войти и загрузить облачное сохранение</button><p id="cloudStatus" role="status" style="color:#93c5fd;margin-top:12px;min-height:32px"></p><p style="font-size:11px;color:#94a3b8">Вводи игровой ник и отдельный пароль облачного аккаунта.</p></div>';
 document.body.appendChild(box);
 const say=s=>el('cloudStatus').textContent=s;
 const creds=()=>{const nick=el('cloudNick').value.trim(),password=el('cloudPassword').value;if(!/^[a-zA-Zа-яА-ЯёЁ0-9_]{3,20}$/.test(nick))throw Error('Ник: 3–20 символов, только буквы, цифры и _.');if(password.length<8)throw Error('Пароль должен содержать минимум 8 символов.');return {nick,email:nick.toLocaleLowerCase('en-US')+'@accounts.zombiebattle.com',password};};
 const run=async fn=>{['cloudCreate','cloudLink','cloudRestore'].forEach(id=>el(id).disabled=true);try{await fn();}catch(e){say('Ошибка: '+(e.message||'не удалось выполнить действие'));}finally{['cloudCreate','cloudLink','cloudRestore'].forEach(id=>el(id).disabled=false);}};
 const show=mode=>{el('cloudDesc').textContent=mode==='restore'?'Войди, чтобы загрузить своё сохранение на это устройство.':'Привяжи текущий ник к облаку или восстанови сохранение.';el('cloudCreate').style.display=mode==='link'?'block':'none';el('cloudLink').style.display=mode==='link'?'block':'none';el('cloudRestore').style.display='block';say('');box.classList.add('active');};
 el('cloudClose').onclick=()=>box.classList.remove('active');
 async function upload(user){const cur=bridge.getCurrentProfile();if(!cur?.nick||!cur.profile)throw Error('Сначала войди в локальный игровой аккаунт.');let q=await db.from('profiles').upsert({id:user.id,nickname:cur.nick},{onConflict:'id'});if(q.error)throw q.error;q=await db.from('player_saves').upsert({user_id:user.id,game_data:cur.profile,updated_at:new Date().toISOString()},{onConflict:'user_id'});if(q.error)throw q.error;return cur.nick;}
 async function restore(user){const p=await db.from('profiles').select('nickname').eq('id',user.id).maybeSingle();if(p.error)throw p.error;if(!p.data?.nickname)throw Error('К облаку ещё не привязан игровой ник. Сначала привяжи его на устройстве со старым сохранением.');const s=await db.from('player_saves').select('game_data').eq('user_id',user.id).maybeSingle();if(s.error)throw s.error;if(!s.data?.game_data)throw Error('Облачное сохранение пока пустое.');bridge.applyCloudProfile(p.data.nickname,s.data.game_data);return p.data.nickname;}
 el('cloudCreate').onclick=()=>run(async()=>{const c=creds(),cur=bridge.getCurrentProfile();if(!cur?.nick)throw Error('Сначала войди в игровой аккаунт.');if(cur.nick.toLocaleLowerCase()!==c.nick.toLocaleLowerCase())throw Error('Ник должен совпадать с текущим игровым ником.');const r=await db.auth.signUp({email:c.email,password:c.password,options:{data:{game_nickname:c.nick}}});if(r.error)throw r.error;if(!r.data.session){say('Проверь почту и подтверди регистрацию. Затем открой облако и выбери «Войти и привязать».');return;}const nick=await upload(r.data.user);say('Готово! Ник '+nick+' привязан, сохранение загружено.');});
 el('cloudLink').onclick=()=>run(async()=>{const c=creds(),cur=bridge.getCurrentProfile();if(!cur?.nick)throw Error('Сначала войди в игровой аккаунт.');if(cur.nick.toLocaleLowerCase()!==c.nick.toLocaleLowerCase())throw Error('Ник должен совпадать с текущим игровым ником.');const r=await db.auth.signInWithPassword({email:c.email,password:c.password});if(r.error)throw r.error;const nick=await upload(r.data.user);say('Готово! Ник '+nick+' привязан к облаку.');});
 el('cloudRestore').onclick=()=>run(async()=>{const c=creds(),r=await db.auth.signInWithPassword({email:c.email,password:c.password});if(r.error)throw r.error;const nick=await restore(r.data.user);say('Сохранение игрока '+nick+' загружено.');setTimeout(()=>box.classList.remove('active'),1000);});
 const menu=document.querySelector('.lobby-menu');if(menu){const b=document.createElement('button');b.type='button';b.textContent='☁️ ОБЛАЧНЫЙ АККАУНТ';b.style.background='linear-gradient(135deg,#0369a1,#1e40af)';b.onclick=()=>show('link');menu.appendChild(b);}
 async function submitLeaderboard(wave){
  const n=Math.floor(Number(wave));
  if(!Number.isFinite(n)||n<1||n>100)return;
  const session=await db.auth.getSession(),user=session.data?.session?.user;
  if(!user)return;
  const cur=bridge.getCurrentProfile();
  if(!cur?.nick)return;
  const profile=await db.from('profiles').select('nickname').eq('id',user.id).maybeSingle();
  if(profile.error)throw profile.error;
  if(!profile.data?.nickname||profile.data.nickname.toLocaleLowerCase()!==cur.nick.toLocaleLowerCase())return;
  const result=await db.rpc('submit_leaderboard_result',{p_wave:n});
  if(result.error)throw result.error;
 }
 async function getLeaderboard(){
  const session=await db.auth.getSession();
  if(!session.data?.session?.user)return [];
  const result=await db.from('leaderboard').select('nickname,wave,score,updated_at').order('wave',{ascending:false}).order('score',{ascending:false}).order('updated_at',{ascending:true}).limit(50);
  if(result.error)throw result.error;
  return result.data||[];
 }
 window.ZombieBattleCloud={submitLeaderboard,getLeaderboard};
 async function autosave(){try{const s=await db.auth.getSession(),user=s.data?.session?.user;if(!user)return;const cur=bridge.getCurrentProfile();if(!cur?.nick||!cur.profile)return;const p=await db.from('profiles').select('nickname').eq('id',user.id).maybeSingle();if(p.error||!p.data?.nickname||p.data.nickname.toLowerCase()!==cur.nick.toLowerCase())return;await db.from('player_saves').upsert({user_id:user.id,game_data:cur.profile,updated_at:new Date().toISOString()},{onConflict:'user_id'});}catch(e){console.warn('Cloud autosave skipped',e);}}
 setInterval(autosave,15000);window.addEventListener('pagehide',autosave);
})();
