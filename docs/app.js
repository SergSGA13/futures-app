// ===== TELEGRAM WEB APP INIT =====
const tg = window.Telegram?.WebApp;
const FP_BG = '#05060E';   // подложка бренда FUTURES PREDICTION
if (tg) {
  tg.ready();
  tg.expand();
  // Цвета Telegram - под подложку бренда. Тему Telegram (themeParams) не
  // наследуем: приложение всегда тёмное.
  try { tg.setHeaderColor(FP_BG); } catch (e) {}
  try { tg.setBackgroundColor(FP_BG); } catch (e) {}
  // setBottomBarColor - с Bot API 7.10. На старых клиентах метод в библиотеке
  // есть, но только пишет предупреждение в консоль, поэтому проверяем версию.
  try { if (tg.isVersionAtLeast && tg.isVersionAtLeast('7.10')) tg.setBottomBarColor(FP_BG); } catch (e) {}
}

// В полноэкранном режиме сверху лежит панель Telegram, и к безопасному
// отступу добавляются его переменные - это делает класс tg-fs в styles.css.
function fpSyncFullscreen_() {
  document.documentElement.classList.toggle('tg-fs', !!(tg && tg.isFullscreen));
}
fpSyncFullscreen_();
if (tg && tg.onEvent) tg.onEvent('fullscreenChanged', fpSyncFullscreen_);

// ===== ФОН-СЦЕНА: ВЫСОТА НЕ ПРЫГАЕТ =====
// Фон растянут cover по высоте слоя. Если слой следует за высотой окна,
// при открытии клавиатуры окно сжимается, картинка перемасштабируется и фон
// «прыгает» (на Android WebView сжимается целиком, на iOS - видимая часть).
// Поэтому высоту замораживаем: растёт она, когда окно стало выше (expand
// Telegram), а сбрасывается только при смене ширины - то есть при повороте.
(function fpSceneHeight_() {
  const root = document.documentElement;
  let lastW = 0, maxH = 0;
  function apply() {
    const w = window.innerWidth;
    const h = Math.max(window.innerHeight, (tg && tg.viewportStableHeight) || 0);
    if (w !== lastW) { lastW = w; maxH = 0; }
    if (h > maxH) { maxH = h; root.style.setProperty('--fp-scene-h', maxH + 'px'); }
  }
  apply();
  window.addEventListener('resize', apply, { passive: true });
  if (tg && tg.onEvent) tg.onEvent('viewportChanged', apply);
})();

// ===== LANGUAGE =====
let currentLang = localStorage.getItem('fp_lang') || 'ru';

function t(key) {
  return (i18n && i18n[currentLang] && i18n[currentLang][key]) || key;
}

function applyTranslations() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const v = t(el.getAttribute('data-i18n'));
    el.textContent = v;
  });
  document.querySelectorAll('[data-i18n-html]').forEach(el => {
    const v = t(el.getAttribute('data-i18n-html'));
    el.innerHTML = v;
  });
  document.querySelectorAll('.lang-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-lang') === currentLang);
  });
  const headerTitle = document.getElementById('headerTitle');
  if (headerTitle) headerTitle.textContent = t(pageTitleKeys[currentPage] || 'title.fp');
  fitHeaderTitle_();
  profileRenderChips_();
  profileRenderNotes_();
  calcAdvSummary_();
  calcCmpRender_();
  tzRenderLabels_();
  tzRenderSelect_();
  devRenderUpdatedAt();
}

// Заголовок в шапке - Orbitron 17 px с разрядкой 2 px. Длинные названия
// («Доступ к каналам», «Last 30 Days · DEV») на 360 px не влезают, а
// обрезка многоточием прятала бы смысл. Кегль уменьшаем ровно настолько,
// чтобы строка поместилась, но не мельче 12 px; дальше - многоточие из CSS.
function fitHeaderTitle_() {
  const el = document.getElementById('headerTitle');
  if (!el) return;
  el.style.fontSize = '';
  if (!el.offsetParent) return;                 // шапка скрыта - на главной
  let fs = 17;
  while (el.scrollWidth > el.clientWidth + 1 && fs > 12) {
    fs -= 1;
    el.style.fontSize = fs + 'px';
  }
}
// Пока Orbitron не догрузился, ширина считается по запасному шрифту.
if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitHeaderTitle_);
window.addEventListener('resize', () => fitHeaderTitle_(), { passive: true });

// SVG-анимации (SMIL) не подчиняются animation-play-state, которым CSS
// ставит на паузу скрытые страницы. Неактивные страницы не удаляются из DOM,
// поэтому иллюстрации статей перерисовывали экран 60 раз в секунду, даже
// когда статьи закрыты. Паузим их вручную при каждом переходе.
function syncPageAnimations_() {
  document.querySelectorAll('animate, animateTransform, animateMotion').forEach(a => {
    let svg = a.ownerSVGElement;
    while (svg && svg.ownerSVGElement) svg = svg.ownerSVGElement;
    if (!svg || typeof svg.pauseAnimations !== 'function') return;
    const pg = svg.closest('.page');
    if (!pg) return;
    if (pg.classList.contains('active')) svg.unpauseAnimations(); else svg.pauseAnimations();
  });
}

function setLanguage(lang) {
  currentLang = lang;
  localStorage.setItem('fp_lang', lang);
  applyTranslations();
  // Названия каналов приходят с сервера уже на нужном языке, поэтому один
  // applyTranslations экран доступа не переведёт - нужен повторный запрос.
  if (currentPage === 'channels') renderChannels(true);
  // Журнал и сводка ByBit собираются в JS - их переводит только перерисовка.
  if (currentPage === 'stats-bybit') renderBybitStats();
}

// ===== ПРОФИЛЬ: ДЕПОЗИТ И СТАВКА =====
// Перед первым входом в «Статистику» спрашиваем депозит и ставку, и денежные
// разделы считаются под них: PNL, проценты, просадка, итоги.
//
// Ставка одна на все пары, но не выше боевой ставки пары - больше на бирже не
// поставить. «Максимальная» (stake: null) - это ровно боевые ставки.
// DEV-раздел профиль не слушает: там анализ системы на реальных ставках.
//
// Хранение - облако Telegram (CloudStorage): привязано к аккаунту и видно с
// любого устройства. Копия в localStorage - чтобы не ждать сети при запуске;
// в её ключе id пользователя, потому что на одном телефоне бывает два аккаунта.
const PROFILE_KEY = 'fp_profile_v1';
const PROFILE_PRESETS = {
  p500:  { deposit: 500,  stake: 15 },
  p1000: { deposit: 1000, stake: 30 },
  pmax:  { deposit: 5000, stake: null },
};
const PROFILE_DEFAULT = { preset: 'pmax', deposit: 5000, stake: null };
// Боевые ставки PRO-ветки - потолок для ставки из профиля.
const PRO_STAKE_MAX = { ETH: 125, BTC: 250 };
const PROFILE = { data: null, ready: null, asked: false };

function profileLocalKey_() {
  const uid = tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.id;
  return PROFILE_KEY + (uid ? ':' + uid : '');
}
function profileValid_(p) {
  if (!p || typeof p !== 'object') return false;
  const d = +p.deposit;
  if (!isFinite(d) || d <= 0) return false;
  if (p.stake !== null && !(isFinite(+p.stake) && +p.stake > 0)) return false;
  return true;
}
function profileCloud_() {
  return (tg && tg.CloudStorage && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9')) ? tg.CloudStorage : null;
}

function profileGet() { return PROFILE.data || PROFILE_DEFAULT; }
function profileDeposit() { return +profileGet().deposit; }
// Ставка на пару: своя, но не выше боевой для этой пары.
function profileStake(maxForPair) {
  const s = profileGet().stake;
  return s == null ? maxForPair : Math.min(+s, maxForPair);
}
// Для итогов без разбивки по парам (все пары одной строкой). Точно такие
// итоги не посчитать - берём ставку ETH, как прежняя плоская модель.
function profileFlatStake() { return profileStake(PRO_STAKE_MAX.ETH); }

// Деньги сигнала PRO-ветки по профилю. Пары вне ETH/BTC считаем по ETH.
function proStake(pair) { return profileStake(PRO_STAKE_MAX[pair] || PRO_STAKE_MAX.ETH); }
function proPnlOutcome_(pair, res) {
  const st = proStake(pair);
  return res === 'WIN' ? st * WR_PAYOUT : res === 'LOSE' ? -st : 0;
}
function proPnlSig(s) { return proPnlOutcome_(s.pair, s.res); }

// Главная профиль не слушает: вопрос и пересчёт касаются только раздела
// «Статистика». Там остаётся прежняя модель - 125 на обе пары, выплата 0.8,
// проценты от 5000.
function homePnlRow_(r) {
  const v = r[COL_RESULT];
  return v === 'WIN' ? 100 : v === 'LOSE' ? -125 : 0;
}
const HOME_DEPOSIT = 5000;
function loadHomePnl_() {
  return loadPnlAllFromSignals('pnlChartHome', 'home', true, null, homePnlRow_, HOME_DEPOSIT);
}
function proPnlRow(r) { return proPnlOutcome_(sigPairBase(r[1]), (r[COL_RESULT] || '').trim()); }

function profileFmtNum_(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}
// Как назвать ставку словами: «15 USDT», «максимальная (ETH 125 / BTC 250)»,
// «200 USDT (ETH до 125)» - если ставка упирается в потолок одной из пар.
function profileStakeLabel_() {
  const s = profileGet().stake;
  if (s == null || +s >= PRO_STAKE_MAX.BTC) return t('pf.stake.max');
  if (+s > PRO_STAKE_MAX.ETH) return t('pf.stake.capped').replace('{s}', profileFmtNum_(s));
  return profileFmtNum_(s) + ' USDT';
}
// Короткая форма для плашки: «ставка 30 USDT» или «макс. ставка».
function profileChipStake_() {
  const s = profileGet().stake;
  if (s == null || +s >= PRO_STAKE_MAX.BTC) return t('pf.stake.maxShort');
  return t('pf.stake.word') + ' ' + profileFmtNum_(s) + ' USDT';
}
// То же для MEXC: там свои потолки - BTC 250, остальные пары и акции 150.
function profileStakeLabelMexc_() {
  const s = profileGet().stake;
  if (s == null || +s >= 250) return t('pf.stake.maxMexc');
  if (+s > 150) return t('pf.stake.cappedMexc').replace('{s}', profileFmtNum_(s));
  return profileFmtNum_(s) + ' USDT';
}
function profileDepLabel_() {
  const p = profileGet();
  return profileFmtNum_(p.deposit) + (p.preset === 'pmax' ? '+' : '') + ' USDT';
}

// Чтение: локальная копия сразу, облако - следом. Облако выигрывает, если там
// запись свежее: выбор, сделанный на другом устройстве, должен доехать сюда.
function profileLoad_() {
  try {
    const raw = localStorage.getItem(profileLocalKey_());
    if (raw) { const p = JSON.parse(raw); if (profileValid_(p)) PROFILE.data = p; }
  } catch (e) {}
  PROFILE.ready = new Promise(resolve => {
    const cs = profileCloud_();
    if (!cs) { resolve(); return; }
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    setTimeout(finish, 1500);     // облако молчит - не держим пользователя
    try {
      cs.getItem(PROFILE_KEY, (err, val) => {
        try {
          if (!err && val) {
            const p = JSON.parse(val);
            const cur = PROFILE.data;
            if (profileValid_(p) && (!cur || (+p.at || 0) > (+cur.at || 0))) {
              PROFILE.data = p;
              try { localStorage.setItem(profileLocalKey_(), val); } catch (e) {}
              profileApply_();
            }
          }
        } catch (e) {}
        finish();
      });
    } catch (e) { finish(); }
  });
}

function profileSet(p) {
  const rec = {
    preset: p.preset,
    deposit: Math.round(+p.deposit),
    stake: p.stake == null ? null : Math.round(+p.stake),
    at: Date.now(),
  };
  if (!profileValid_(rec)) return;
  PROFILE.data = rec;
  const raw = JSON.stringify(rec);
  try { localStorage.setItem(profileLocalKey_(), raw); } catch (e) {}
  try { const cs = profileCloud_(); if (cs) cs.setItem(PROFILE_KEY, raw, () => {}); } catch (e) {}
  profileApply_();
}

// После смены профиля пересчитываем то, что уже на экране. Остальные
// страницы пересчитаются сами при входе - они строятся заново каждый раз.
function profileApply_() {
  if (document.readyState === 'loading') return;
  profileRenderChips_();
  profileRenderNotes_();
  calcSyncProfile_();
  if (document.getElementById('calcResults')?.innerHTML.trim()) runCalculator();
  if (currentPage === 'statistics') renderAnalTables();
  if (currentPage === 'stats-all') renderAllPeriods();
  if (currentPage === 'stats-era') renderEraStats();
  if (currentPage === 'stats-mexc') renderMexcStats();
  if (currentPage === 'stats-bybit') renderBybitStats();
}

// Плашка «Депозит · ставка ✎» на страницах, которые считают по профилю.
function profileRenderChips_() {
  const txt = t('pf.chip').replace('{dep}', profileDepLabel_()).replace('{stake}', profileChipStake_());
  // Пояс - отдельной кнопкой рядом с режимом: в конце плашки на узком
  // экране он уходил под многоточие.
  const tzTitle = chanEsc_(t('pf.tz') + ': ' + tzLabel_(tzUser()));
  const tzBtn = '<button class="pf-tz-chip" type="button" onclick="profileOpen()" title="' + tzTitle + '" aria-label="' + tzTitle + '">' +
    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><polyline points="12 7 12 12 15.5 14"/></svg>' +
    '<span>' + chanEsc_(tzName_(tzUser())) + '</span></button>';
  // Ставка выше 4% депозита - плашка жёлтая, чтобы предупреждение не
  // исчезало после сохранения. Подробности - в шторке по нажатию.
  const risky = profileIsRisky_();
  const label = risky ? t('pf.risk.chip') : t('pf.edit');
  document.querySelectorAll('.pf-chip-slot').forEach(slot => {
    slot.innerHTML =
      '<button class="pf-chip' + (risky ? ' risky' : '') + '" type="button" onclick="profileOpen()" title="' + chanEsc_(label) + '" aria-label="' + chanEsc_(label) + '">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="14" rx="2.5"/><path d="M16 13h2"/><path d="M2 10h20"/></svg>' +
      '<span class="pf-chip-txt">' + chanEsc_(txt) + '</span>' +
      '<svg class="pf-chip-pen" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/></svg>' +
      '</button>' + modeSegHtml_() + tzBtn;
  });
}

// Подписи «расчёт на депозите…»: элемент с data-pf-note="ключ", в тексте
// перевода {dep} и {stake}. Зовётся из applyTranslations и при смене профиля.
function profileRenderNotes_() {
  document.querySelectorAll('[data-pf-note]').forEach(el => {
    const key = STATS_CMP.on && el.dataset.pfNoteCmp ? el.dataset.pfNoteCmp : el.getAttribute('data-pf-note');
    el.textContent = t(key)
      .replace('{p}', calcFmtPct_(calcProfilePct_()))
      .replace('{dep}', profileFmtNum_(profileDeposit()))
      .replace('{stakeMexc}', profileStakeLabelMexc_())
      .replace('{stake}', profileStakeLabel_());
  });
}

// ---- Шторка с вопросом ----
// Не блокирует: страница статистики уже открыта и строится под шторкой.
// Любой ответ запоминается, включая «пропустить», - второй раз не спросим.
// Спрашиваем, пока не выбраны депозит или часовой пояс: у тех, кто
// заполнил профиль до появления пояса, шторка откроется один раз.
async function profileMaybeAsk_() {
  const known = () => PROFILE.data && TZ_PREF.v;
  if (known() || PROFILE.asked) return;
  await Promise.all([PROFILE.ready, TZ_PREF.ready]);   // облако могло помнить выбор
  if (known() || PROFILE.asked) return;
  if (!/^stat/.test(currentPage)) return;          // пока ждали, ушёл со статистики
  PROFILE.asked = true;
  profileOpen();
}

function profileOpen() {
  const ov = document.getElementById('pfSheet');
  if (!ov) return;
  const p = profileGet();
  ov.querySelectorAll('.pf-preset').forEach(b => {
    b.classList.toggle('active', !!PROFILE.data && b.dataset.preset === p.preset);
  });
  const custom = document.getElementById('pfCustom');
  const isCustom = !!PROFILE.data && p.preset === 'custom';
  if (custom) custom.hidden = !isCustom;
  document.getElementById('pfCustomToggle')?.classList.toggle('open', isCustom);
  const dep = document.getElementById('pfDep'), st = document.getElementById('pfStake');
  if (dep) dep.value = isCustom ? p.deposit : '';
  if (st) st.value = isCustom ? p.stake : '';
  profileValidateCustom_();
  tzRenderSelect_();
  // Профиль уже есть - «пропустить» его не меняет, это просто «готово».
  const skip = document.getElementById('pfSkip');
  if (skip) { const k = PROFILE.data ? 'pf.done' : 'pf.skip'; skip.setAttribute('data-i18n', k); skip.textContent = t(k); }
  // История для предупреждения о риске - догружаем и обновляем подсказку.
  profileHistLoad_().then(() => profileValidateCustom_());
  ov.hidden = false;
  requestAnimationFrame(() => ov.classList.add('open'));
  if (tg) tg.HapticFeedback?.impactOccurred('light');
}

function profileClose_() {
  const ov = document.getElementById('pfSheet');
  if (!ov || ov.hidden) return;
  ov.classList.remove('open');
  ov.style.removeProperty('--pf-kb');
  if (document.activeElement && ov.contains(document.activeElement)) document.activeElement.blur();
  setTimeout(() => { ov.hidden = true; }, 220);
}

function profilePick(preset) {
  const pr = PROFILE_PRESETS[preset];
  if (!pr) return;
  tzCommit_();
  profileSet({ preset, deposit: pr.deposit, stake: pr.stake });
  if (tg) tg.HapticFeedback?.selectionChanged();
  profileClose_();
}

// Закрыли, не выбрав (кнопка или тап мимо шторки) - считаем на максимальной
// ставке и запоминаем: спрашивать при каждом входе было бы навязчиво.
// Профиль уже был (спросили только про пояс) - его не трогаем.
function profileSkip() {
  tzCommit_();
  if (!PROFILE.data) profileSet(Object.assign({ preset: 'pmax' }, PROFILE_PRESETS.pmax));
  profileClose_();
}

function profileToggleCustom() {
  const box = document.getElementById('pfCustom');
  if (!box) return;
  box.hidden = !box.hidden;
  document.getElementById('pfCustomToggle')?.classList.toggle('open', !box.hidden);
  if (!box.hidden) setTimeout(() => document.getElementById('pfDep')?.focus(), 60);
}

function profileReadCustom_() {
  const dep = parseFloat(String(document.getElementById('pfDep')?.value || '').replace(',', '.'));
  const st = parseFloat(String(document.getElementById('pfStake')?.value || '').replace(',', '.'));
  return { dep, st };
}

// ---- Риск ставки ----
// Больше 4% депозита на сделку - предупреждаем и советуем 1-3%: в неудачные
// периоды такая ставка может обнулить депозит. Чтобы это было не просто
// словами, рядом показываем худшую просадку из истории сигналов PRO,
// пересчитанную на введённую ставку.
const PROFILE_RISK_PCT = 4;
const PROFILE_SAFE_PCT = [1, 3];

function profileIsRisky_(p) {
  p = p || profileGet();
  return p.stake != null && p.stake / p.deposit * 100 > PROFILE_RISK_PCT;
}

// История PRO-сигналов по порядку сделок - грузится один раз, при открытии
// шторки. Лист тот же, что у статистики, и обычно уже лежит в кеше.
function profileHistLoad_() {
  if (PROFILE.histP) return PROFILE.histP;
  PROFILE.histP = (async () => {
    try {
      const rows = await fetchAllSignals();
      const sigs = (rows || []).slice(1).map(devParseSignal)
        .filter(s => s && (s.res === 'WIN' || s.res === 'LOSE'));
      const m = s => (s.hour ?? 0) * 60 + (s.minute ?? 0);
      sigs.sort((a, b) => a.dk < b.dk ? -1 : a.dk > b.dk ? 1 : m(a) - m(b));
      PROFILE.hist = sigs.map(s => ({ pair: s.pair, win: s.res === 'WIN' }));
    } catch (e) {
      PROFILE.hist = [];
    }
    return PROFILE.hist;
  })();
  return PROFILE.histP;
}

// Худшая просадка по сделкам при ставке s - с теми же потолками пар, что и в
// расчётах статистики. null - история ещё не загружена или пуста.
function profileHistDd_(s) {
  const h = PROFILE.hist;
  if (!h || !h.length) return null;
  let cum = 0, peak = 0, dd = 0;
  for (const x of h) {
    const st = Math.min(s, PRO_STAKE_MAX[x.pair] || PRO_STAKE_MAX.ETH);
    cum += x.win ? st * WR_PAYOUT : -st;
    if (cum > peak) peak = cum;
    if (peak - cum > dd) dd = peak - cum;
  }
  return dd;
}

// Подсказка под полями: доля депозита на сделку, потолок по парам и, если
// ставка выше 4%, предупреждение о риске.
function profileValidateCustom_() {
  const { dep, st } = profileReadCustom_();
  const hint = document.getElementById('pfHint');
  const risk = document.getElementById('pfRisk');
  const btn = document.getElementById('pfSave');
  const ok = isFinite(dep) && dep >= 10 && isFinite(st) && st >= 1 && st <= dep;
  if (btn) btn.disabled = !ok;
  if (risk) risk.hidden = true;
  if (!hint) return;
  hint.className = 'pf-hint';
  if (!ok) { hint.textContent = (isFinite(dep) && isFinite(st) && st > dep) ? t('pf.err.big') : ''; return; }
  const pct = st / dep * 100;
  let txt = t('pf.pct').replace('{p}', pct < 10 ? pct.toFixed(1) : Math.round(pct));
  if (st > PRO_STAKE_MAX.ETH) txt += ' ' + t('pf.cap');
  hint.textContent = txt;
  if (pct <= PROFILE_RISK_PCT || !risk) return;

  hint.classList.add('warn');
  let msg = t('pf.risk.high')
    .replace('{lo}', profileFmtNum_(dep * PROFILE_SAFE_PCT[0] / 100))
    .replace('{hi}', profileFmtNum_(dep * PROFILE_SAFE_PCT[1] / 100));
  const dd = profileHistDd_(st);
  if (dd != null && dd > 0) {
    const x = dd / dep * 100;
    msg += ' ' + (x >= 100 ? t('pf.risk.histAll') : t('pf.risk.hist'))
      .replace('{dd}', profileFmtNum_(dd))
      .replace('{x}', Math.round(x));
  }
  risk.textContent = msg;
  risk.hidden = false;
}

function profileSaveCustom() {
  const { dep, st } = profileReadCustom_();
  if (!(isFinite(dep) && dep >= 10 && isFinite(st) && st >= 1 && st <= dep)) return;
  // Совпало с готовым вариантом - помечаем им, чтобы плашка и шторка
  // показывали понятное «500 / 15», а не «свой вариант».
  let preset = 'custom';
  for (const [id, pr] of Object.entries(PROFILE_PRESETS)) {
    if (pr.stake != null && pr.deposit === Math.round(dep) && pr.stake === Math.round(st)) preset = id;
  }
  tzCommit_();
  profileSet({ preset, deposit: dep, stake: st });
  profileClose_();
}

// Клавиатура на iOS не сжимает окно, а наезжает поверх: поднимаем шторку на
// её высоту, чтобы поля ввода оставались видны.
function profileKbFix_() {
  const vv = window.visualViewport;
  const ov = document.getElementById('pfSheet');
  if (!vv || !ov || ov.hidden) return;
  const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
  ov.style.setProperty('--pf-kb', kb + 'px');
}
if (window.visualViewport) window.visualViewport.addEventListener('resize', profileKbFix_);
document.addEventListener('keydown', e => {
  const ov = document.getElementById('pfSheet');
  if (e.key === 'Escape' && ov && !ov.hidden) profileSkip();
});

profileLoad_();

// ===== РЕЖИМ «НОВИЧОК / ПРО» =====
// Новичку статистика показывает только главное: итог, кривую PNL, просадку и
// калькулятор с настройками под одной строкой. «Про» - всё, что есть.
// Режим - это класс mode-beginner на <html>: CSS прячет блоки с классом
// pro-only, поэтому страницы строятся одинаково в обоих режимах, и переключение
// ничего не теряет. Фильтры, спрятанные от новичка, в расчёте не участвуют -
// иначе цифры менялись бы от настроек, которых он не видит (см. mexcFilters_,
// eraSrc_). Выбор в «Про» при этом не сбрасывается.
//
// Хранение - как у профиля: облако Telegram и локальная копия с id в ключе.
// По умолчанию новичок; владелец - «Про», ему нужны все разрезы.
const MODE_KEY = 'fp_mode_v1';
const MODE = { v: null };

function modeLocalKey_() {
  const uid = tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.id;
  return MODE_KEY + (uid ? ':' + uid : '');
}
function modeValid_(r) { return !!r && (r.mode === 'beginner' || r.mode === 'pro'); }
// Умолчание считаем при первом обращении, а не при загрузке: id владельца
// объявлен ниже по файлу.
function modeGet() { return MODE.v ? MODE.v.mode : (isDevAdmin() ? 'pro' : 'beginner'); }
function modeIsBeginner() { return modeGet() === 'beginner'; }

function modeLoad_() {
  try {
    const raw = localStorage.getItem(modeLocalKey_());
    if (raw) { const r = JSON.parse(raw); if (modeValid_(r)) MODE.v = r; }
  } catch (e) {}
  const cs = profileCloud_();
  if (!cs) return;
  try {
    cs.getItem(MODE_KEY, (err, val) => {
      try {
        if (err || !val) return;
        const r = JSON.parse(val);
        if (!modeValid_(r) || (MODE.v && (+r.at || 0) <= (+MODE.v.at || 0))) return;
        const was = modeGet();
        MODE.v = r;
        try { localStorage.setItem(modeLocalKey_(), val); } catch (e) {}
        if (modeGet() !== was) modeApply_();
      } catch (e) {}
    });
  } catch (e) {}
}

function modeSet(mode) {
  if (mode === modeGet() && MODE.v) return;
  const rec = { mode, at: Date.now() };
  if (!modeValid_(rec)) return;
  const was = modeGet();
  MODE.v = rec;
  const raw = JSON.stringify(rec);
  try { localStorage.setItem(modeLocalKey_(), raw); } catch (e) {}
  try { const cs = profileCloud_(); if (cs) cs.setItem(MODE_KEY, raw, () => {}); } catch (e) {}
  if (tg) tg.HapticFeedback?.selectionChanged();
  if (mode !== was) modeApply_(); else profileRenderChips_();
}

function modeSyncClass_() {
  document.documentElement.classList.toggle('mode-beginner', modeIsBeginner());
}

// Смена режима пересобирает открытую страницу: у новичка другие фильтры, а
// графики, построенные в спрятанных карточках, должны получить размер.
function modeApply_() {
  modeSyncClass_();
  if (document.readyState === 'loading') return;
  profileRenderChips_();
  calcAdvSummary_();
  if (document.getElementById('calcResults')?.innerHTML.trim()) runCalculator();
  if (currentPage === 'stats-all') renderAllPeriods();
  if (currentPage === 'stats-era') renderEraStats();
  if (currentPage === 'stats-mexc') renderMexcStats();
  if (currentPage === 'stats-bybit') renderBybitStats();
}

function modeSegHtml_() {
  const m = modeGet();
  const b = (v, key) => '<button type="button" class="' + (m === v ? 'active' : '') + '" data-mode="' + v + '" aria-pressed="' + (m === v) + '" onclick="modeSet(\'' + v + '\')">' + chanEsc_(t(key)) + '</button>';
  return '<div class="fs-seg compact mode-seg" role="group" aria-label="' + chanEsc_(t('mode.aria')) + '">' +
    b('beginner', 'mode.beginner') + b('pro', 'mode.pro') + '</div>';
}

modeLoad_();

// ===== ЧАСОВОЙ ПОЯС ПОЛЬЗОВАТЕЛЯ =====
// Часы и дни в разделе «Статистика» показываем по времени пользователя:
// трейдер из Киева видит свои 16:00, а не варшавские 15:00. Пояс выбирают
// в той же шторке, что депозит и ставку; пока не выбран - пояс телефона.
// Хранение - как у профиля: облако Telegram и локальная копия с id в ключе.
const TZ_KEY = 'fp_tz_v1';
const TZ_PREF = { v: null, ready: null };
// Город и его имя на ru / uk / en. Порядок в списке - по текущему смещению.
const TZ_LIST = [
  ['America/Los_Angeles', 'Лос-Анджелес', 'Лос-Анджелес', 'Los Angeles'],
  ['America/Chicago', 'Чикаго', 'Чикаго', 'Chicago'],
  ['America/New_York', 'Нью-Йорк', 'Нью-Йорк', 'New York'],
  ['America/Sao_Paulo', 'Сан-Паулу', 'Сан-Паулу', 'São Paulo'],
  ['UTC', 'UTC', 'UTC', 'UTC'],
  ['Europe/London', 'Лондон', 'Лондон', 'London'],
  ['Europe/Lisbon', 'Лиссабон', 'Лісабон', 'Lisbon'],
  ['Europe/Warsaw', 'Варшава', 'Варшава', 'Warsaw'],
  ['Europe/Berlin', 'Берлин', 'Берлін', 'Berlin'],
  ['Europe/Paris', 'Париж', 'Париж', 'Paris'],
  ['Europe/Prague', 'Прага', 'Прага', 'Prague'],
  ['Europe/Kyiv', 'Киев', 'Київ', 'Kyiv'],
  ['Europe/Vilnius', 'Вильнюс', 'Вільнюс', 'Vilnius'],
  ['Europe/Riga', 'Рига', 'Рига', 'Riga'],
  ['Europe/Chisinau', 'Кишинёв', 'Кишинів', 'Chisinau'],
  ['Europe/Bucharest', 'Бухарест', 'Бухарест', 'Bucharest'],
  ['Europe/Istanbul', 'Стамбул', 'Стамбул', 'Istanbul'],
  ['Europe/Minsk', 'Минск', 'Мінськ', 'Minsk'],
  ['Europe/Moscow', 'Москва', 'Москва', 'Moscow'],
  ['Asia/Tbilisi', 'Тбилиси', 'Тбілісі', 'Tbilisi'],
  ['Asia/Yerevan', 'Ереван', 'Єреван', 'Yerevan'],
  ['Asia/Baku', 'Баку', 'Баку', 'Baku'],
  ['Asia/Dubai', 'Дубай', 'Дубай', 'Dubai'],
  ['Asia/Tashkent', 'Ташкент', 'Ташкент', 'Tashkent'],
  ['Asia/Almaty', 'Алматы', 'Алмати', 'Almaty'],
  ['Asia/Yekaterinburg', 'Екатеринбург', 'Єкатеринбург', 'Yekaterinburg'],
  ['Asia/Kolkata', 'Индия', 'Індія', 'India'],
  ['Asia/Bangkok', 'Бангкок', 'Бангкок', 'Bangkok'],
  ['Asia/Novosibirsk', 'Новосибирск', 'Новосибірськ', 'Novosibirsk'],
  ['Asia/Singapore', 'Сингапур', 'Сінгапур', 'Singapore'],
  ['Asia/Shanghai', 'Китай', 'Китай', 'China'],
  ['Asia/Tokyo', 'Токио', 'Токіо', 'Tokyo'],
  ['Asia/Vladivostok', 'Владивосток', 'Владивосток', 'Vladivostok'],
  ['Australia/Sydney', 'Сидней', 'Сідней', 'Sydney'],
];
// Старые имена поясов, которые ещё отдают некоторые телефоны.
const TZ_ALIAS = { 'Europe/Kiev': 'Europe/Kyiv', 'Asia/Calcutta': 'Asia/Kolkata', 'Etc/UTC': 'UTC', 'GMT': 'UTC', 'Etc/GMT': 'UTC' };

function tzCanon_(tz) {
  tz = TZ_ALIAS[tz] || tz;
  // Если движок не знает «Kyiv» (старые iOS), берём прежнее имя.
  if (tz === 'Europe/Kyiv' && !tzValid_(tz)) return 'Europe/Kiev';
  return tz;
}
function tzDevice_() {
  try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone; return z && tzValid_(z) ? tzCanon_(z) : null; } catch (e) { return null; }
}
function tzUser() {
  const v = TZ_PREF.v && TZ_PREF.v.tz;
  if (v && tzValid_(v)) return v;
  return tzDevice_() || TZ_HOME;
}
function tzName_(tz) {
  const li = currentLang === 'uk' ? 2 : currentLang === 'en' ? 3 : 1;
  const row = TZ_LIST.find(x => tzCanon_(x[0]) === tz);
  if (row) return row[li];
  return String(tz).split('/').pop().replace(/_/g, ' ');
}
// «UTC+1», «UTC−5», «UTC+5:30», «UTC» - на текущий момент.
function tzOffsetLabel_(tz, ms) {
  const off = tzOffsetMin_(tz, ms == null ? Date.now() : ms);
  if (!off) return 'UTC';
  const a = Math.abs(off);
  return 'UTC' + (off > 0 ? '+' : '−') + Math.floor(a / 60) + (a % 60 ? ':' + tzPad_(a % 60) : '');
}
function tzLabel_(tz) { return tzName_(tz) + ', ' + tzOffsetLabel_(tz); }

function tzLocalKey_() {
  const uid = tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.id;
  return TZ_KEY + (uid ? ':' + uid : '');
}
function tzRecValid_(r) { return !!r && typeof r.tz === 'string' && tzValid_(r.tz); }

function tzLoad_() {
  try {
    const raw = localStorage.getItem(tzLocalKey_());
    if (raw) { const r = JSON.parse(raw); if (tzRecValid_(r)) TZ_PREF.v = r; }
  } catch (e) {}
  TZ_PREF.ready = new Promise(resolve => {
    const cs = profileCloud_();
    if (!cs) { resolve(); return; }
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    setTimeout(finish, 1500);
    try {
      cs.getItem(TZ_KEY, (err, val) => {
        try {
          if (!err && val) {
            const r = JSON.parse(val);
            if (tzRecValid_(r) && (!TZ_PREF.v || (+r.at || 0) > (+TZ_PREF.v.at || 0))) {
              const was = tzUser();
              TZ_PREF.v = r;
              try { localStorage.setItem(tzLocalKey_(), val); } catch (e) {}
              if (tzUser() !== was) tzApply_();
            }
          }
        } catch (e) {}
        finish();
      });
    } catch (e) { finish(); }
  });
}

function tzSet(tz) {
  tz = tzCanon_(tz);
  if (!tzValid_(tz)) return;
  const was = tzUser();
  const rec = { tz, at: Date.now() };
  TZ_PREF.v = rec;
  const raw = JSON.stringify(rec);
  try { localStorage.setItem(tzLocalKey_(), raw); } catch (e) {}
  try { const cs = profileCloud_(); if (cs) cs.setItem(TZ_KEY, raw, () => {}); } catch (e) {}
  if (tzUser() !== was) tzApply_(); else profileRenderChips_();
}
// Выбор в шторке сохраняется сразу, без кнопки.
function tzPick(tz) {
  if (tg) tg.HapticFeedback?.selectionChanged();
  tzSet(tz);
}
// Закрыли шторку, не трогая список: запоминаем показанный пояс, чтобы
// больше о нём не спрашивать.
function tzCommit_() {
  if (TZ_PREF.v) return;
  const sel = document.getElementById('pfTz');
  tzSet(sel && sel.value ? sel.value : tzUser());
}

// Пересчёт после смены пояса: подписи, калькулятор и открытая страница.
function tzApply_() {
  if (document.readyState === 'loading') return;
  profileRenderChips_();
  tzRenderLabels_();
  tzRenderSelect_();
  CALC_REC.key = null;
  if (document.getElementById('calcResults')?.innerHTML.trim()) runCalculator();
  if (currentPage === 'statistics') {
    wrDailyChartInstance?.destroy();
    wrDailyChartInstance = null;
    renderWrDailyChart('wrDailyChart', 30);
  }
  if (currentPage === 'stats-all') renderAllPeriods();
  if (currentPage === 'stats-era') renderEraStats();
  if (currentPage === 'stats-mexc') renderMexcStats();
  if (currentPage === 'stats-bybit') renderBybitStats();
}

// Подписи пояса: data-tz="user" - пояс пользователя (статистика),
// data-tz="home" - варшавский (DEV и фильтры вебхука).
function tzRenderLabels_() {
  document.querySelectorAll('[data-tz]').forEach(el => {
    const tz = el.dataset.tz === 'home' ? TZ_HOME : tzUser();
    el.textContent = el.dataset.tzWrap === '0' ? tzLabel_(tz) : '(' + tzLabel_(tz) + ')';
  });
}

// Выпадающий список в шторке: города по текущему смещению, пояс телефона
// добавляем, если его нет в списке.
function tzRenderSelect_() {
  const sel = document.getElementById('pfTz');
  if (!sel) return;
  const cur = tzUser();
  const ids = TZ_LIST.map(x => tzCanon_(x[0])).filter(tzValid_);
  const dev = tzDevice_();
  if (dev && !ids.includes(dev)) ids.push(dev);
  if (!ids.includes(cur)) ids.push(cur);
  const now = Date.now();
  const opts = ids.map(id => ({ id, off: tzOffsetMin_(id, now), name: tzName_(id) }))
    .sort((a, b) => a.off - b.off || a.name.localeCompare(b.name));
  sel.innerHTML = opts.map(o =>
    `<option value="${chanEsc_(o.id)}"${o.id === cur ? ' selected' : ''}>${chanEsc_(tzOffsetLabel_(o.id, now) + ' · ' + o.name)}</option>`).join('');
}

tzLoad_();

// ===== NAVIGATION =====
const history = [];
const navMap = {
  'home': 'nav-home',
  'futures-prediction': 'nav-futures-prediction',
  'statistics': 'nav-statistics',
  'stats-l30d-dev': 'nav-statistics',
  'stats-weekly': 'nav-statistics',
  'stats-all': 'nav-statistics',
  'stats-era': 'nav-statistics',
  'stats-mexc': 'nav-statistics',
  'stats-bybit': 'nav-statistics',
  'zones': 'nav-home',
  'channels': 'nav-home',
  'articles': 'nav-articles',
};
const pageTitleKeys = {
  'home': 'title.fp',
  'futures-prediction': 'title.fp',
  'futures-strategy': 'title.fs',
  'articles': 'title.art',
  'statistics': 'title.stats',
  'stats-l30d-dev': 'title.stats.l30d.dev',
  'stats-weekly': 'title.weekly',
  'stats-all': 'title.stats.all',
  'stats-era': 'title.stats.era',
  'stats-mexc': 'title.stats.mexc',
  'stats-bybit': 'title.stats.bybit',
  'zones': 'title.zones',
  'channels': 'title.chan',
  'article-tilt': 'title.art',
  'article-paradigm': 'title.art',
  'article-what-is': 'title.art',
  'article-focus': 'title.art',
};

let currentPage = 'home';

function navigate(pageId) {
  if (pageId === currentPage) return;
  const currentEl = document.getElementById('page-' + currentPage);
  const nextEl = document.getElementById('page-' + pageId);
  if (!nextEl) return;

  history.push(currentPage);

  currentEl.classList.remove('active');
  nextEl.classList.add('active');
  nextEl.scrollTop = 0;
  currentPage = pageId;

  updateHeader(pageId);
  updateNav(pageId);
  syncPageAnimations_();
  // DEV и недельный отчёт профиль не слушают - там боевые ставки.
  if (/^stat/.test(pageId) && pageId !== 'stats-l30d-dev' && pageId !== 'stats-weekly') profileMaybeAsk_();

  if (pageId === 'statistics') { devGateApply(); devGateTapHook(document.getElementById('statsTitleTap')); renderWrDailyChart('wrDailyChart', 30); renderPeriodComparison(); renderAnalTables(); }
  if (pageId === 'stats-l30d-dev') {
    // Прямой переход (из консоли, по старой ссылке) тоже должен упираться в замок.
    if (!devGateUnlocked()) { goBack(); devGateOpen(); return; }
    devBuildTabs_();
    renderDevL30d(); devRenderUpdatedAt();
  }
  if (pageId === 'stats-weekly') {
    // Как и DEV - только за замком.
    if (!devGateUnlocked()) { goBack(); devGateOpen(); return; }
    wkOpen_();
  }
  if (pageId === 'stats-all')  { initAllPeriodsUI(); renderAllPeriods(); }
  if (pageId === 'stats-era')  { initEraUI(); renderEraStats(); }
  if (pageId === 'stats-mexc') { initMexcStatsUI(); renderMexcStats(); }
  if (pageId === 'stats-bybit') { initBybitUI(); renderBybitStats(); }
  if (pageId === 'zones') { renderZones(); }
  if (pageId === 'channels') { renderChannels(); }
  if (pageId === 'futures-strategy') { window.FutStrat && FutStrat.mount('futStrat'); }
  if (pageId === 'futures-prediction') { ensureSignalChart(); }

  if (tg) tg.HapticFeedback?.impactOccurred('light');
}

function goBack() {
  if (history.length === 0) return;
  const prev = history.pop();
  const currentEl = document.getElementById('page-' + currentPage);
  const prevEl = document.getElementById('page-' + prev);
  if (!prevEl) return;

  currentEl.classList.remove('active');
  prevEl.classList.add('active');
  prevEl.scrollTop = 0;
  currentPage = prev;

  updateHeader(prev);
  updateNav(prev);
  syncPageAnimations_();

  if (tg) tg.HapticFeedback?.impactOccurred('light');
}

function updateHeader(pageId) {
  const header = document.querySelector('.app-header');
  const backBtn = document.getElementById('backBtn');
  const headerTitle = document.getElementById('headerTitle');
  const appMain = document.querySelector('.app-main');

  const isHome = pageId === 'home';
  header.style.display = isHome ? 'none' : '';
  // На главной шапки нет, но безопасный отступ сверху (вырез, панель
  // Telegram в полноэкранном режиме) остаётся.
  appMain.style.top = isHome ? 'var(--safe-top)' : 'calc(var(--header-height) + var(--safe-top))';
  backBtn.style.display = isHome ? 'none' : 'flex';
  headerTitle.textContent = t(pageTitleKeys[pageId] || 'title.fp');
  fitHeaderTitle_();
}

function updateNav(pageId) {
  document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
  const navId = navMap[pageId];
  if (navId) {
    document.getElementById(navId)?.classList.add('active');
  }
}

// ===== CHECKLIST RESET =====
function resetChecklist() {
  document.querySelectorAll('.check-input').forEach(cb => cb.checked = false);
}

// ===== STATISTICS PREVIEW =====
function parseCSV(text) {
  const rows = [];
  let cols = [];
  let cell = '';
  let inQuote = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuote) {
      if (ch === '"') {
        // Check for escaped quote ""
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else inQuote = false;
      } else {
        cell += ch; // includes newlines inside quoted field
      }
    } else {
      if (ch === '"') {
        inQuote = true;
      } else if (ch === ',') {
        cols.push(cell.trim());
        cell = '';
      } else if (ch === '\n') {
        cols.push(cell.trim());
        cell = '';
        if (cols.length > 1 || cols[0] !== '') rows.push(cols);
        cols = [];
      } else if (ch === '\r') {
        // skip
      } else {
        cell += ch;
      }
    }
  }
  // last cell/row
  cols.push(cell.trim());
  if (cols.length > 1 || cols[0] !== '') rows.push(cols);

  return rows;
}

let analL7dRows = null;
let allSignalRows = null;
let blockedSignalRows = null;
let mexcSignalRows = null;
let mexc30SignalRows = null;
const monthlyWrChartInstances = {};

// Индексы колонок ALLsignal (0-based). Лист уже минимум дважды правили руками
// (вставляли колонки), из-за чего результат/время/дата/индикатор уезжали
// вправо - держим индексы в одном месте, чтобы очередной сдвиг чинился
// правкой этих 4 строк, а не поиском по всему файлу.
// Текущая раскладка (проверено на скриншоте 31.07.2026): результат K(10),
// время M(12), дата N(13), индикатор W(22).
const COL_RESULT = 10;
const COL_TIME = 12;
const COL_DATE = 13;
const COL_INDICATOR = 22;

// ===== ВРЕМЯ СИГНАЛА: UTC → ВАРШАВА → ПОЯС ПОЛЬЗОВАТЕЛЯ =====
// Источник правды - колонка A (timestamp): момент прихода сигнала. Колонки
// «Время/Дата (Варшава)» - производные, и их формула в таблице могла не
// знать о переходе на зимнее время. Поэтому время каждой строки считаем
// сами: из A в UTC, из UTC - в нужный пояс по правилу его даты (летом
// Варшава UTC+2, зимой UTC+1).
// Колонку A gviz отдаёт либо ISO с «Z» (UTC), либо «dd.mm.yyyy HH:mm:ss» в
// поясе самой таблицы. Какой у таблицы пояс, узнаём по летним строкам: если
// A совпадает с «Время (Варшава)» - таблица в Варшаве, если отстаёт на 1-2
// часа - в UTC (см. sheetDetectTz_).
const TZ_HOME = 'Europe/Warsaw';
const SHEET_TZ = { mode: null };          // 'warsaw' | 'utc' | 'cols' (только колонки M/N)
const TZ_FMT = {};
const TZ_OFF = {};

function tzValid_(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; }
}
// Смещение пояса от UTC в минутах в момент ms. Внутри часа оно постоянно,
// поэтому кэшируем по часу: тысячи строк - сотни обращений к Intl.
function tzOffsetMin_(tz, ms) {
  const h = Math.floor(ms / 36e5);
  const key = tz + '|' + h;
  if (TZ_OFF[key] != null) return TZ_OFF[key];
  const f = TZ_FMT[tz] || (TZ_FMT[tz] = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }));
  const p = {};
  for (const x of f.formatToParts(new Date(h * 36e5))) p[x.type] = x.value;
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return (TZ_OFF[key] = Math.round((asUtc - h * 36e5) / 6e4));
}
function tzParts_(ms, tz) {
  const d = new Date(ms + tzOffsetMin_(tz, ms) * 6e4);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds() };
}
const tzPad_ = n => String(n).padStart(2, '0');
function tzDk_(p) { return `${p.y}-${tzPad_(p.mo)}-${tzPad_(p.d)}`; }
// Варшавское «стенное» время → UTC. В ночь перехода на зимнее час 02:00-03:00
// бывает дважды - берём первый, летний.
function warsawToUtc_(y, mo, d, h, mi, s) {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s || 0);
  for (const off of [120, 60]) {
    const ms = wall - off * 6e4;
    if (tzOffsetMin_(TZ_HOME, ms) === off) return ms;
  }
  return wall - 60 * 6e4;                 // весенний скачок: такого времени не было
}
// «dd.mm.yyyy HH:mm[:ss]» или «yyyy-mm-dd[ T]HH:mm[:ss]» без пояса.
function sheetLocalParts_(s) {
  s = String(s || '').trim();
  let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) return { y: +m[3], mo: +m[2], d: +m[1], h: +m[4], mi: +m[5], s: +(m[6] || 0) };
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/);
  if (m) return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) };
  return null;
}
function sheetColsParts_(r) {
  const dm = String(r[COL_DATE] || '').trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  const tm = String(r[COL_TIME] || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!dm || !tm) return null;
  return { y: +dm[3], mo: +dm[2], d: +dm[1], h: +tm[1], mi: +tm[2], s: +(tm[3] || 0) };
}
const sheetIsoUtc_ = a => /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/.test(a);

// Пояс таблицы: сравниваем A и «Время (Варшава)» на строках, где у обеих
// есть время. Совпадают - 'warsaw'; M/N впереди на 1-2 часа - A в UTC.
// Ни то ни другое - A не трогаем, верим колонкам M/N ('cols').
function sheetDetectTz_(rows) {
  if (SHEET_TZ.mode) return;
  const cnt = { warsaw: 0, utc: 0, other: 0 };
  for (let i = rows.length - 1; i >= 1 && cnt.warsaw + cnt.utc + cnt.other < 400; i--) {
    const r = rows[i];
    const a = String(r[0] || '').trim();
    if (sheetIsoUtc_(a)) { SHEET_TZ.mode = 'warsaw'; return; }   // A уже в UTC - пояс таблицы не важен
    const pa = sheetLocalParts_(a), pc = sheetColsParts_(r);
    if (!pa || !pc) continue;
    const diff = Math.round((Date.UTC(pc.y, pc.mo - 1, pc.d, pc.h, pc.mi) - Date.UTC(pa.y, pa.mo - 1, pa.d, pa.h, pa.mi)) / 6e4);
    // ±1 минута: секунды в колонках отбрасываются, и на стыке минут бывает разница.
    if (Math.abs(diff) <= 1) cnt.warsaw++;
    else if (Math.abs(diff - 60) <= 1 || Math.abs(diff - 120) <= 1) cnt.utc++;
    else cnt.other++;
  }
  const n = cnt.warsaw + cnt.utc + cnt.other;
  SHEET_TZ.mode = !n ? 'cols' : cnt.warsaw >= n * 0.8 ? 'warsaw' : cnt.utc >= n * 0.8 ? 'utc' : 'cols';
}

// Момент сигнала в UTC (мс); null - время не разобрать. Кэш - в самой строке.
function rowUtcMs_(r) {
  if (!r) return null;
  if (r._ts !== undefined) return r._ts;
  let ts = null;
  const a = String(r[0] || '').trim();
  if (sheetIsoUtc_(a)) ts = Date.parse(a);
  else {
    const pa = SHEET_TZ.mode === 'warsaw' || SHEET_TZ.mode === 'utc' ? sheetLocalParts_(a) : null;
    if (pa) ts = SHEET_TZ.mode === 'utc' ? Date.UTC(pa.y, pa.mo - 1, pa.d, pa.h, pa.mi, pa.s) : warsawToUtc_(pa.y, pa.mo, pa.d, pa.h, pa.mi, pa.s);
    else {
      // Пояс таблицы не определён - верим «Время/Дата (Варшава)», а у листов
      // без этих колонок (MEXC) считаем варшавским само A.
      const pc = sheetColsParts_(r) || sheetLocalParts_(a);
      if (pc) ts = warsawToUtc_(pc.y, pc.mo, pc.d, pc.h, pc.mi, pc.s);
    }
  }
  r._ts = ts != null && isFinite(ts) ? ts : null;
  return r._ts;
}
// Переписывает «Время/Дату» строки в поясе tz (формат листа: HH:mm:ss и
// dd.mm.yyyy). Строки без времени не трогаем.
function rowSetTz_(r, tz) {
  const ts = rowUtcMs_(r);
  if (ts == null) return r;
  const p = tzParts_(ts, tz);
  r[COL_TIME] = `${tzPad_(p.h)}:${tzPad_(p.mi)}:${tzPad_(p.s)}`;
  r[COL_DATE] = `${tzPad_(p.d)}.${tzPad_(p.mo)}.${p.y}`;
  return r;
}

// Строки листа в поясе пользователя - для страниц статистики. DEV, «Зоны»,
// лента сигналов и главная остаются на варшавском времени: по нему работают
// фильтры вебхука и исполнитель. Копии кэшируем на набор строк и пояс.
const TZ_VIEW = new WeakMap();
function rowsInUserTz_(rows) {
  const tz = tzUser();
  if (!rows || tz === TZ_HOME) return rows;
  const memo = TZ_VIEW.get(rows);
  if (memo && memo.tz === tz) return memo.out;
  const out = rows.map((r, i) => {
    if (i === 0 || rowUtcMs_(r) == null) return r;
    const c = r.slice();
    c._ts = r._ts;
    return rowSetTz_(c, tz);
  });
  TZ_VIEW.set(rows, { tz, out });
  return out;
}
// То же для разобранных сигналов MEXC (у них время - в полях, а не в колонках).
function sigToUserTz_(s) {
  const tz = tzUser();
  if (!s || s.ts == null || tz === TZ_HOME) return s;
  const p = tzParts_(s.ts, tz);
  return Object.assign({}, s, { dk: tzDk_(p), hour: p.h, minute: p.mi, second: p.s });
}

async function fetchAllSignals() {
  if (allSignalRows) return allSignalRows;
  const sheetId = '1PCFuUAColEZgV7Be3gXsNhJoFrv34Ni79yR-_3zuJ5o';
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=ALLsignal`;
  const res = await fetch(url);
  const text = await res.text();
  const rows = parseCSV(text);
  // Пояс таблицы - по этому листу; затем «Время/Дата (Варшава)» каждой
  // строки пересчитываем из момента сигнала с учётом перехода на зимнее.
  sheetDetectTz_(rows);
  for (let i = 1; i < rows.length; i++) rowSetTz_(rows[i], TZ_HOME);
  allSignalRows = rows;
  return allSignalRows;
}
// Остальные листы той же таблицы ждут определения её пояса.
function sheetTzReady_() { return SHEET_TZ.mode ? Promise.resolve() : fetchAllSignals().catch(() => null); }

// Заблокированные сигналы (не попали в отработку из-за лимита 5 окон и других фильтров).
// Структура колонок идентична ALLsignal.
async function fetchBlockedSignals() {
  if (blockedSignalRows) return blockedSignalRows;
  await sheetTzReady_();
  const sheetId = '1PCFuUAColEZgV7Be3gXsNhJoFrv34Ni79yR-_3zuJ5o';
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=BLOCKEDsignal`;
  const res = await fetch(url);
  const text = await res.text();
  blockedSignalRows = parseCSV(text);
  return blockedSignalRows;
}

// Сигналы ветки MEXC с экспирацией 10 минут (30-минутные - в MEXC30signal
// ниже). Колонки: A Time ("dd.mm.yyyy HH:mm:ss"),
// B Ticker, C Direction, ... M(12) Result (WIN/LOSE) - добавлена вручную в листе,
// в исходном наборе колонок хука её нет.
async function fetchMexcSignals() {
  if (mexcSignalRows) return mexcSignalRows;
  await sheetTzReady_();
  const sheetId = '1PCFuUAColEZgV7Be3gXsNhJoFrv34Ni79yR-_3zuJ5o';
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=MEXCsignal`;
  const res = await fetch(url);
  const text = await res.text();
  mexcSignalRows = parseCSV(text);
  return mexcSignalRows;
}

// Сигналы MEXC с экспирацией 30 минут - отдельный лист MEXC30signal.
// Раскладка колонок та же, что у MEXCsignal (пишет тот же хук), поэтому
// разбираются они общим mexcParseSignal, который ищет результат якорем по
// WIN/LOSE, а не по фиксированному индексу.
// Лист может ещё не существовать или быть закрыт - тогда gviz отдаёт не CSV,
// а страницу ошибки. Такой ответ не должен ронять раздел: кэшируем пустой
// набор и показываем только то, что реально удалось прочитать.
async function fetchMexc30Signals() {
  if (mexc30SignalRows) return mexc30SignalRows;
  await sheetTzReady_();
  const sheetId = '1PCFuUAColEZgV7Be3gXsNhJoFrv34Ni79yR-_3zuJ5o';
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=MEXC30signal`;
  try {
    const res = await fetch(url);
    if (!res.ok) { mexc30SignalRows = []; return mexc30SignalRows; }
    const text = await res.text();
    // gviz на несуществующий лист отвечает 200 + HTML-страницей с ошибкой
    if (/^\s*</.test(text)) { mexc30SignalRows = []; return mexc30SignalRows; }
    mexc30SignalRows = parseCSV(text);
  } catch (e) {
    console.log('MEXC30signal fetch error:', e);
    mexc30SignalRows = [];
  }
  return mexc30SignalRows;
}

// Ветка ByBit 5m - лист 5Msignal: сигналы индикатора с 5-минутного графика
// ByBit, экспирация 5 минут. Результат и цена через 5 минут дописываются в
// лист позже, так что свежие строки бывают ещё без них. Лист читается так же
// бережно, как MEXC30signal: нет листа - пустой набор, а не упавшая страница.
//
// Лист целиком не скачиваем: в нём есть закрытые служебные колонки, и на
// устройство они попадать не должны - даже невидимо, в ответе сети. Сначала
// берём одну строку заголовков, по ней - буквы нужных колонок, и запрашиваем
// только их (запрос gviz «select»). Нет заголовков - берём буквы нынешней
// раскладки листа; запроса всех колонок нет ни в одной ветке.
//
// Индикатор одной строкой (v.5000, v.6000, v.8000, v.7) лежит в колонке S,
// у неё нет своего заголовка (сейчас там «Столбец 1»). Берём колонку с
// заголовком «Indicator»/«Code»/«Индикатор», если такая появится, иначе - S,
// но только если в её заголовке нет ничего про исполнителей.
const BB_SHEET_ID = '1PCFuUAColEZgV7Be3gXsNhJoFrv34Ni79yR-_3zuJ5o';
const BB_WANT = [/^time$/, /^ticker$/, /^direction$/, /^price$/, /^settings$/, /^direction1$/, /^tg$/, /^receivedat$/, /^close/, /^result$/];
const BB_GRP_RE = /^(indicator|индикатор|code|код|group|группа)$/;
const BB_GRP_COL = 18;                                  // S
const BB_PRIVATE_RE = /exec|исполн|^ex\d/;
const BB_SELECT_DEFAULT = 'A,B,C,D,G,H,K,M,O,P,S';
const BB_SELECT_SAFE = 'A,B,C,D,G,H,K,M,O,P';           // если S в листе нет
let bybitSignalRows = null;

function bbColLetter_(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}
// Буквы нужных колонок по строке заголовков. A - всегда первой: время
// сигнала в ней, и rowUtcMs_ читает именно первую ячейку строки.
function bbSelectFromHead_(head) {
  const idx = [0];
  const hs = (head || []).map(h => String(h || '').trim().toLowerCase());
  hs.forEach((v, i) => {
    if (i > 0 && BB_WANT.some(re => re.test(v))) idx.push(i);
  });
  if (idx.length <= 3) return null;
  // Индикатор - последним: в ответе он будет единственной колонкой не из BB_WANT.
  let g = hs.findIndex((v, i) => i > 0 && BB_GRP_RE.test(v));
  if (g < 0 && hs.length > BB_GRP_COL && !BB_PRIVATE_RE.test(hs[BB_GRP_COL])) g = BB_GRP_COL;
  if (g > 0 && !idx.includes(g)) idx.push(g);
  return idx.map(bbColLetter_).join(',');
}
async function bbGviz_(tq) {
  const url = `https://docs.google.com/spreadsheets/d/${BB_SHEET_ID}/gviz/tq?tqx=out:csv&headers=1&sheet=5Msignal&tq=${encodeURIComponent(tq)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const text = await res.text();
  return /^\s*</.test(text) ? null : parseCSV(text);
}
async function fetchBybitSignals() {
  if (bybitSignalRows) return bybitSignalRows;
  await sheetTzReady_();
  try {
    let select = null;
    try { select = bbSelectFromHead_(((await bbGviz_('select * limit 0')) || [])[0]); }
    catch (e) { console.log('5Msignal header error:', e); }
    bybitSignalRows = await bbGviz_('select ' + (select || BB_SELECT_DEFAULT));
    // Запасной набор просит S вслепую; если колонки нет, gviz отвечает ошибкой
    // на весь запрос - тогда без неё, индикатор выведем из кода конфигурации.
    if (!bybitSignalRows && !select) bybitSignalRows = await bbGviz_('select ' + BB_SELECT_SAFE);
    bybitSignalRows = bybitSignalRows || [];
  } catch (e) {
    console.log('5Msignal fetch error:', e);
    bybitSignalRows = [];
  }
  return bybitSignalRows;
}

async function fetchAnalL7d() {
  if (analL7dRows) return analL7dRows;
  const sheetId = '1PCFuUAColEZgV7Be3gXsNhJoFrv34Ni79yR-_3zuJ5o';
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=ANAL%20L7D`;
  const res = await fetch(url);
  const text = await res.text();
  analL7dRows = parseCSV(text);
  return analL7dRows;
}

async function loadStatsPreview() {
  try {
    const rows = await fetchAnalL7d();
    if (!rows || rows.length < 18) return;

    // K/V stats are at sheet rows 17-18 = parsed rows[16] and rows[17]
    // rows[17]: col[10]=WinRate L7D, col[21]=WinRate Total
    // rows[16]: col[10]=Signals L7D,  col[21]=Signals Total
    const winrate7d  = rows[18]?.[10] || '-';
    const signals7d  = rows[17]?.[10] || '-';
    const winrateAll = rows[18]?.[21] || '-';
    const totalAll   = rows[17]?.[21] || '-';

    const fmtWR = v => { const n = parseFloat(String(v).replace('%','')); return isNaN(n) ? '-' : n.toFixed(1) + '%'; };
    document.getElementById('statWinrate7d').textContent  = fmtWR(winrate7d);
    document.getElementById('statSignals7d').textContent  = signals7d;
    document.getElementById('statWinrate').textContent    = fmtWR(winrateAll);
    document.getElementById('statTotal').textContent      = totalAll;
  } catch(e) {
    console.log('Stats not available', e);
  }
}

// ===== PNL CHART =====
const pnlChartInstances = {};

async function loadPnlChartInto(canvasId, sheetTabName, key, daysFilter = null) {
  if (pnlChartInstances[key]) return;
  try {
    const sheetId = '1PCFuUAColEZgV7Be3gXsNhJoFrv34Ni79yR-_3zuJ5o';
    const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetTabName)}`;
    const res = await fetch(url);
    const text = await res.text();
    const rows = parseCSV(text);

    // Parse all rows into dated entries, then split into monotone series
    const entries = [];
    for (let i = 1; i < rows.length; i++) {
      const dateStr = rows[i][0], pnlStr = rows[i][1];
      if (!dateStr || !pnlStr) continue;
      const parts = dateStr.split('.');
      if (parts.length < 3) continue;
      const date = new Date(parts[2], parts[1] - 1, parts[0]);
      if (isNaN(date.getTime())) continue;
      const numVal = parseFloat(pnlStr.replace(/[\s]/g, '').replace(',', '.'));
      if (isNaN(numVal)) continue;
      entries.push({ label: `${parts[0]}.${parts[1]}`, value: numVal, date });
    }
    if (!entries.length) return;

    // Split into monotone series
    const series = [];
    let cur = [], prev = null;
    for (const e of entries) {
      if (prev && e.date < prev) { if (cur.length) series.push(cur); cur = []; }
      cur.push(e); prev = e.date;
    }
    if (cur.length) series.push(cur);
    if (!series.length) return;

    let target;
    if (daysFilter) {
      // L30D: use the last series (most recent continuous period)
      const lastSeries = series[series.length - 1];
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - daysFilter);
      cutoff.setHours(0, 0, 0, 0);
      target = lastSeries.filter(e => e.date >= cutoff);
      // If last series has no data in range, use all of it
      if (!target.length) target = lastSeries;
    } else {
      target = series[0];
    }
    if (!target.length) return;

    // For L30D: normalize to start of window so chart shows change over period (not absolute)
    const baseVal = daysFilter ? target[0].value : 0;
    const labels  = target.map(e => e.label);
    const pctData = target.map(e => parseFloat(((e.value - baseVal) / 5000 * 100).toFixed(2)));
    const ctx = document.getElementById(canvasId)?.getContext('2d');
    if (!ctx) return;
    const gradient = ctx.createLinearGradient(0, 0, 0, 200);
    gradient.addColorStop(0, 'rgba(157, 80, 255, 0.35)');
    gradient.addColorStop(1, 'rgba(157, 80, 255, 0.0)');

    pnlChartInstances[key] = new Chart(ctx, {
      type: 'line',
      data: { labels, datasets: [{ data: pctData, borderColor: '#9D50FF', backgroundColor: gradient, borderWidth: 2, pointRadius: 0, fill: true, tension: 0.35 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${c.parsed.y}% от 5 000 USDT` } } },
        scales: {
          x: { ticks: { color: '#7B84B0', maxTicksLimit: 6, maxRotation: 0, font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
          y: { ...(daysFilter ? {} : { min: 0 }), grace: '8%', ticks: { color: '#7B84B0', font: { size: 11 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } }
        }
      }
    });
  } catch(e) {
    console.log('PNL chart not available', e);
  }
}

// Total PNL за всё время — кумулятивная кривая из ALLsignal (модель +100 / −125)
// rowsOverride - уже отобранные строки листа (с заголовком). Нужен срезу
// «Новая система»: там выборка режется и по дате, и по составу листов,
// повторять этот отбор внутри графика незачем. pnlOfRow - денежная модель.
async function loadPnlAllFromSignals(canvasId, key, mini = false, rowsOverride = null, pnlOfRow = null, deposit = null) {
  if (pnlChartInstances[key]) return;
  try {
    const rows = rowsOverride || await fetchAllSignals();
    if (!rows || rows.length < 2) return;

    // Денежная модель по умолчанию - профиль пользователя (депозит и ставка,
    // не выше боевой по паре): так считают ALL Periods и «Новая система».
    // Главная передаёт свою, прежнюю модель; DEV свои графики строит сам.
    const pnlOf = pnlOfRow || proPnlRow;
    const dailyMap = {};
    for (let i = 1; i < rows.length; i++) {
      const dateStr = (rows[i][COL_DATE] || '').trim();
      if (!dateStr) continue;
      const parts = dateStr.split('.');
      if (parts.length < 3) continue;
      const d = parts[0].padStart(2,'0');
      const m = parts[1].padStart(2,'0');
      const y = parts[2].substring(0, 4);
      if (y.length < 4 || isNaN(parseInt(y))) continue;
      const dk = `${y}-${m}-${d}`;
      if (!dailyMap[dk]) dailyMap[dk] = { label: `${d}.${m}`, pnl: 0 };
      dailyMap[dk].pnl += pnlOf(rows[i]);
    }

    const sortedDays = Object.keys(dailyMap).sort();
    if (!sortedDays.length) return;

    let cumPnl = 0;
    const labels = [];
    const pctData = [];
    for (const dk of sortedDays) {
      const { label, pnl } = dailyMap[dk];
      cumPnl += pnl;
      labels.push(label);
      pctData.push(Math.round((cumPnl / (deposit || profileDeposit())) * 100));
    }

    const ctx = document.getElementById(canvasId)?.getContext('2d');
    if (!ctx) return;
    const gradient = ctx.createLinearGradient(0, 0, 0, mini ? 120 : 200);   // высота заливки под .stats-pnl-mini-wrap
    gradient.addColorStop(0, 'rgba(157, 80, 255, 0.35)');
    gradient.addColorStop(1, 'rgba(157, 80, 255, 0.0)');

    if (mini) {
      const lastEl = document.getElementById(canvasId + 'Value');
      if (lastEl) {
        const last = pctData[pctData.length - 1];
        lastEl.textContent = `${last >= 0 ? '+' : ''}${last}%`;
        lastEl.classList.toggle('neg', last < 0);
      }
    }

    const refLinesHundreds = {
      id: 'refLinesHundreds',
      afterDraw(chart) {
        const { ctx: c, chartArea, scales: { y } } = chart;
        if (!chartArea) return;
        const maxMark = Math.floor(y.max / 100) * 100;
        if (maxMark < 100) return;
        // После восьми линий сетка редеет вдвое: десять подписей по 9px в
        // мини-графике сливаются в столбик. На подходе к 1000% это даёт ряд
        // 100/300/500/700/900 - верхняя линия при этом должна быть видна,
        // ради неё график и подрос по высоте.
        let step = 100;
        const lineCount = maxMark / 100;
        if (lineCount > 8) step = Math.ceil(lineCount / 8) * 100;
        // Подпись рисуется НАД линией, поэтому линии у самого верха нужно
        // место. Меряем его до края канваса, а не до края области графика:
        // сверху специально оставлена полоса padding под эту подпись. Раньше
        // мерили до chartArea.top, и верхняя линия («900%» на главной)
        // отбрасывалась, хотя место под неё было.
        const LABEL_H = 11;
        for (let v = 100; v <= maxMark; v += step) {
          if (v < y.min) continue;
          const py = y.getPixelForValue(v);
          if (py - LABEL_H < 0 || py > chartArea.bottom) continue;
          c.save();
          c.setLineDash([3, 3]);
          c.strokeStyle = 'rgba(123, 132, 176, 0.4)';
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(chartArea.left, py);
          c.lineTo(chartArea.right, py);
          c.stroke();
          c.setLineDash([]);
          c.fillStyle = '#7B84B0';
          c.font = '9px sans-serif';
          c.textBaseline = 'bottom';
          c.fillText(`${v}%`, chartArea.left + 2, py - 2);
          c.restore();
        }
      }
    };

    pnlChartInstances[key] = new Chart(ctx, {
      type: 'line',
      data: { labels, datasets: [{ data: pctData, borderColor: '#9D50FF', backgroundColor: gradient, borderWidth: mini ? 1.6 : 2, pointRadius: 0, fill: true, tension: 0.35 }] },
      plugins: mini ? [refLinesHundreds] : [],
      options: {
        responsive: true, maintainAspectRatio: false,
        // Полоса над областью графика - место для подписи самой верхней линии
        // сетки. Без неё «900%» упиралось в край канваса и не рисовалось.
        layout: mini ? { padding: { top: 12 } } : {},   // 12 = высота подписи 11px + 1px запаса
        plugins: { legend: { display: false }, tooltip: { enabled: !mini, callbacks: { label: c => `${c.parsed.y}% от 5 000 USDT` } } },
        scales: mini ? {
          x: {
            afterBuildTicks: scale => {
              const n = labels.length;
              const cnt = Math.min(4, n);
              const idxs = new Set();
              for (let k = 0; k < cnt; k++) idxs.add(Math.round((n - 1) * k / (cnt - 1 || 1)));
              scale.ticks = [...idxs].map(i => ({ value: i }));
            },
            ticks: { color: '#7B84B0', maxRotation: 0, font: { size: 9 } },
            grid: { display: false }
          },
          y: { min: 0, grace: '10%', display: false }
        } : {
          x: { ticks: { color: '#7B84B0', maxTicksLimit: 6, maxRotation: 0, font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
          y: { min: 0, grace: '8%', ticks: { color: '#7B84B0', font: { size: 11 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } }
        }
      }
    });
  } catch(e) {
    console.log('ALL PNL from signals error:', e);
  }
}

// ===== ЕДИНОЕ ПРАВИЛО ЦВЕТА ВИНРЕЙТА (для всех данных в приложении) =====
// Точка безубытка при выплате +100 / −125 = 125/225 ≈ 55.6%.
//   < 55.6%        → красный  (убыточно)
//   55.6% – 61.9%  → жёлтый   (безубыток / тонкий плюс)
//   ≥ 62%          → зелёный  (уверенный плюс)
const WR_BREAKEVEN = 55.6;
const WR_GREEN = 62;
function wrClass(pct) {
  const n = parseFloat(String(pct).replace('%', ''));
  if (isNaN(n)) return '';
  return n >= WR_GREEN ? 'wr-green' : n >= WR_BREAKEVEN ? 'wr-yellow' : 'wr-red';
}
function wrHex(pct) {
  const n = parseFloat(pct);
  return n >= WR_GREEN ? '#4EFFA0' : n >= WR_BREAKEVEN ? '#FFD166' : '#FF5272';
}
function wrRgba(pct) {
  const n = parseFloat(pct);
  return n >= WR_GREEN ? 'rgba(78,255,160,0.65)' : n >= WR_BREAKEVEN ? 'rgba(255,209,102,0.65)' : 'rgba(255,82,114,0.65)';
}
// То же при своём безубытке ветки - пороги как у wrClassAt_ (be и be + 6).
function wrRgbaAt_(wr, be) {
  return wr >= be + 6 ? 'rgba(78,255,160,0.65)' : wr >= be ? 'rgba(255,209,102,0.65)' : 'rgba(255,82,114,0.65)';
}

// ===== БЕЗУБЫТОК: единая опора для всех WR-графиков и таблиц =====
// При выплате 0.8 сделка окупается на WR = 1/(1+0.8) = 55.6%. Ниже этой
// черты положительный винрейт всё ещё означает убыток - без явной отметки
// цифру 52% не отличить от 58% на глаз.
const WR_PAYOUT = 0.8;

// Плагин Chart.js: горизонтальная черта безубытка с подписью.
// Подпись уходит под линию, если сверху не хватает места (иначе её
// обрезает верхний край канваса).
function breakevenLinePlugin(be) {
  const b = be == null ? WR_BREAKEVEN : be;
  return {
    id: 'breakevenLine',
    afterDatasetsDraw(chart) {
      const { ctx: c, chartArea, scales: { y } } = chart;
      if (!chartArea || !y) return;
      if (b < y.min || b > y.max) return;
      const py = y.getPixelForValue(b);
      c.save();
      c.setLineDash([4, 4]);
      c.strokeStyle = 'rgba(255,209,102,0.75)';
      c.lineWidth = 1.2;
      c.beginPath();
      c.moveTo(chartArea.left, py);
      c.lineTo(chartArea.right, py);
      c.stroke();
      c.setLineDash([]);
      // Подпись ложится поверх столбцов, поэтому под неё нужна подложка -
      // жёлтый текст на зелёной заливке иначе не читается.
      const label = `${t('wr.be.short')} ${Math.round(b * 100) / 100}%`;
      c.font = '600 9px sans-serif';
      const w = c.measureText(label).width;
      const above = (py - 3) > (chartArea.top + 11);
      const ty = above ? py - 3 : py + 3;
      c.fillStyle = 'rgba(10,12,24,0.78)';
      c.fillRect(chartArea.right - w - 7, above ? ty - 11 : ty - 1, w + 6, 12);
      c.fillStyle = '#FFD166';
      c.textAlign = 'right';
      c.textBaseline = above ? 'bottom' : 'top';
      c.fillText(label, chartArea.right - 4, ty);
      c.restore();
    }
  };
}

// Диапазон оси Y для WR-графика, гарантированно включающий безубыток:
// без этого черта просто не попадёт в область рисования.
function wrAxisRange(values, padLow = 8, padHigh = 6, be) {
  const b = be == null ? WR_BREAKEVEN : be;
  const vals = values.filter(v => typeof v === 'number' && !isNaN(v));
  const lo = Math.min(b, ...(vals.length ? vals : [b]));
  const hi = Math.max(b, ...(vals.length ? vals : [b]));
  return {
    min: Math.max(0, Math.floor(lo - padLow)),
    max: Math.min(100, Math.ceil(hi + padHigh)),
  };
}

// ===== WINRATE ПО ДНЯМ (верх страницы «Статистика») =====
// Раньше здесь стоял тот же график Total PNL, что и на главной. Кривая
// накопленной прибыли отвечает на вопрос «сколько заработано всего», но
// не на вопрос «в каком состоянии система сейчас» - а открывают статистику
// именно с ним. Дневной WR с чертой безубытка отвечает на второй.
let wrDailyChartInstance = null;

// Отрисовка дневного WR по уже разобранным сигналам. Вынесена отдельно,
// чтобы страница «Статистика» и DEV-блок рисовали один и тот же график,
// различаясь только источником сигналов.
// be - безубыток ветки; не передан - общий 55.6%.
function drawDailyWrChart(canvasId, sigs, days, be) {
  const cutoff = devDailyDateRange(days)[0];

  const map = {};
  for (const s of sigs) {
    if (s.res !== 'WIN' && s.res !== 'LOSE') continue;
    if (!s.dk || s.dk < cutoff) continue;
    if (!map[s.dk]) map[s.dk] = { label: `${s.dk.slice(8, 10)}.${s.dk.slice(5, 7)}`, w: 0, l: 0 };
    if (s.res === 'WIN') map[s.dk].w++; else map[s.dk].l++;
  }

  const keys = Object.keys(map).sort();
  if (keys.length < 3) return null;

  const labels = [], data = [], counts = [], colors = [];
  for (const k of keys) {
    const { label, w, l } = map[k];
    const tot = w + l;
    const wr = tot ? (w / tot * 100) : 0;
    labels.push(label);
    data.push(parseFloat(wr.toFixed(1)));
    counts.push(tot);
    // День с 1-2 сигналами даёт 0% или 100% и сбивает чтение графика,
    // поэтому малую выборку гасим серым, а не красим по WR.
    colors.push(tot < MIN_SAMPLE ? 'rgba(123,132,176,0.4)' : be == null ? wrRgba(wr) : wrRgbaAt_(wr, be));
  }

  const ctx = document.getElementById(canvasId)?.getContext('2d');
  if (!ctx) return null;
  const range = wrAxisRange(data, 8, 6, be);

  return new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets: [{ data, backgroundColor: colors, borderRadius: 3, barPercentage: 0.9, categoryPercentage: 0.9 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: c => `WR ${c.parsed.y}% · ${counts[c.dataIndex]}` } }
      },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 6, maxRotation: 0, font: { size: 9 } }, grid: { display: false } },
        y: { min: range.min, max: range.max, ticks: { color: '#7B84B0', font: { size: 10 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    },
    plugins: [breakevenLinePlugin(be)]
  });
}

async function renderWrDailyChart(canvasId, days = 30) {
  if (wrDailyChartInstance) return;
  try {
    const rows = rowsInUserTz_(await fetchAllSignals());
    if (!rows || rows.length < 2) return;
    const sigs = rows.slice(1).map(devParseSignal).filter(Boolean);
    wrDailyChartInstance = drawDailyWrChart(canvasId, sigs, days);
  } catch (e) {
    console.log('WR daily chart error:', e);
  }
}

// Легенда под таблицами WR: объясняет раскраску и называет безубыток.
// data-i18n оставляем, чтобы переключение языка подхватывало текст.
// be - свой безубыток ветки (ByBit): цифры в подписях - её, пороги как у
// wrClassAt_. Такую легенду перерисовывает сама страница при смене языка.
function wrLegendHtml(be) {
  if (be != null) {
    const f = v => String(Math.round(v * 100) / 100);
    const tx = k => t(k).replace('{be}', f(be)).replace('{g}', f(be + 6));
    return `<div class="wr-legend">
    <span class="wr-legend-item"><i class="wr-dot wr-dot-red"></i><span>${tx('wr.legend.red.at')}</span></span>
    <span class="wr-legend-item"><i class="wr-dot wr-dot-yellow"></i><span>${tx('wr.legend.yellow.at')}</span></span>
    <span class="wr-legend-item"><i class="wr-dot wr-dot-green"></i><span>${tx('wr.legend.green.at')}</span></span>
  </div>`;
  }
  return `<div class="wr-legend">
    <span class="wr-legend-item"><i class="wr-dot wr-dot-red"></i><span data-i18n="wr.legend.red">${t('wr.legend.red')}</span></span>
    <span class="wr-legend-item"><i class="wr-dot wr-dot-yellow"></i><span data-i18n="wr.legend.yellow">${t('wr.legend.yellow')}</span></span>
    <span class="wr-legend-item"><i class="wr-dot wr-dot-green"></i><span data-i18n="wr.legend.green">${t('wr.legend.green')}</span></span>
  </div>`;
}

// ===== ANAL TABLES (generalized) =====
// dataColStart=1 for L7D (cols B-H), =12 for ALL (cols M-S), =25 for L30D (cols Z-AF)
function buildAnalTableCols(configs, dataColStart) {
  const headers = ['', '↑ Total', '↑ Win', '↑ WR%', '↓ Total', '↓ Win', '↓ WR%', 'Total'];
  let html = '<table class="anal-table"><thead><tr>';
  headers.forEach(h => { html += `<th>${h}</th>`; });
  html += '</tr></thead><tbody>';

  for (const {label, row} of configs) {
    if (!row) continue;
    const isTotal = label === 'TOTAL';
    html += `<tr class="${isTotal ? 'anal-total' : ''}">`;
    const vals = [label];
    for (let c = dataColStart; c <= dataColStart + 6; c++) {
      vals.push((row[c] !== undefined && row[c] !== '') ? row[c] : '-');
    }
    vals.forEach((v, ci) => {
      let cls = '';
      if ((ci === 3 || ci === 6) && String(v).includes('%')) {
        const num = parseInt(v);
        cls = wrClass(num);
      }
      html += `<td class="${cls}">${v}</td>`;
    });
    html += '</tr>';
  }
  html += '</tbody></table>';
  return `<div class="stats-table-wrap">${html}</div>` + wrLegendHtml();
}

// hourCol=11 for ALL (col L), =24 for L30D (col Y); dataColStart = hourCol+1
function buildHourTableCols(rows, hourCol, dataColStart) {
  const headers = ['Hour', '↑ Total', '↑ Win', '↑ WR%', '↓ Total', '↓ Win', '↓ WR%', 'Total'];
  let html = '<table class="anal-table"><thead><tr>';
  headers.forEach(h => { html += `<th>${h}</th>`; });
  html += '</tr></thead><tbody>';

  let totalRow = null;
  let dataFound = false;

  for (let i = 0; i < rows.length; i++) {
    const hour = rows[i][hourCol];

    // ✅ пустое или NaN → проверяем на TOTAL
    if (hour === '' || hour === undefined || hour === null || String(hour).trim().toLowerCase() === 'nan') {
      if (rows[i][dataColStart] && rows[i][dataColStart] !== '') totalRow = rows[i];
      continue;
    }

    // явный TOTAL в ячейке
    if (String(hour).trim().toUpperCase() === 'TOTAL') {
      totalRow = rows[i];
      continue;
    }

    const hourStr = String(hour).trim();
    if (!/^\d+(\.\d+)?$/.test(hourStr)) continue;
    const h = parseInt(hourStr, 10);
    if (isNaN(h) || h < 0 || h > 23) continue;

    dataFound = true;
    const d = dataColStart;
    const vals = [`${h}:00`, rows[i][d]||'-', rows[i][d+1]||'-', rows[i][d+2]||'-',
                  rows[i][d+3]||'-', rows[i][d+4]||'-', rows[i][d+5]||'-', rows[i][d+6]||'-'];
    html += '<tr>';
    vals.forEach((v, ci) => {
      let cls = '';
      if ((ci === 3 || ci === 6) && String(v).includes('%')) {
        const num = parseInt(v);
        cls = wrClass(num);
      }
      html += `<td class="${cls}">${v}</td>`;
    });
    html += '</tr>';
  }

  if (totalRow) {
    const d = dataColStart;
    const vals = ['Total', totalRow[d]||'-', totalRow[d+1]||'-', totalRow[d+2]||'-',
                  totalRow[d+3]||'-', totalRow[d+4]||'-', totalRow[d+5]||'-', totalRow[d+6]||'-'];
    html += '<tr class="anal-total">';
    vals.forEach((v, ci) => {
      let cls = '';
      if ((ci === 3 || ci === 6) && String(v).includes('%')) {
        const num = parseInt(v);
        cls = wrClass(num);
      }
      html += `<td class="${cls}">${v}</td>`;
    });
    html += '</tr>';
  }

  html += '</tbody></table>';
  return dataFound ? `<div class="stats-table-wrap">${html}</div>` + wrLegendHtml() : '';
}

// ===== CROSS TABLE (Indicator × Timeframe) =====
// Минимальная выборка для доверия к винрейту (решённых сигналов WIN+LOSE)
const MIN_SAMPLE = 5;

// Колонки ALLsignal: C(2)=направление, остальные - см. COL_RESULT/COL_DATE/COL_INDICATOR
// Группировка только по коду индикатора (таймфрейм в данных почти везде пуст).
// pairFilter: 'ETH' | 'BTC' | null (без фильтра — все пары)
function aggregateByIndicator(rows, indCol, daysFilter, pairFilter) {
  let cutoff = null;
  if (daysFilter) {
    const n = new Date();
    const c = new Date(n.getFullYear(), n.getMonth(), n.getDate() - daysFilter);
    cutoff = `${c.getFullYear()}-${String(c.getMonth()+1).padStart(2,'0')}-${String(c.getDate()).padStart(2,'0')}`;
  }
  const g = {};
  for (let i = 1; i < rows.length; i++) {
    const res = (rows[i][COL_RESULT] || '').trim();
    const dir = (rows[i][2] || '').trim();
    // WIN & LOSE не учитываем в подсчёте — чтобы Total совпадал с 5293
    if (res === 'WIN & LOSE') continue;
    if (pairFilter && sigPairBase(rows[i][1]) !== pairFilter) continue;
    // Фильтр окна только для L30D; в ALL дату не трогаем, чтобы не терять сигналы
    if (cutoff) {
      const p = (rows[i][COL_DATE] || '').split('.');
      if (p.length < 3) continue; // без корректной даты нельзя отнести к окну 30 дней
      const dk = `${p[2].substring(0,4)}-${p[1].padStart(2,'0')}-${p[0].padStart(2,'0')}`;
      if (dk < cutoff) continue;
    }
    // Пустой код индикатора не выкидываем, а собираем в строку «—»
    const ind = (rows[i][indCol] || '').trim() || '-';
    if (!g[ind]) g[ind] = { ind, upW:0, upL:0, upT:0, dnW:0, dnL:0, dnT:0 };
    const o = g[ind], up = dir === 'UP';
    if (up) o.upT++; else o.dnT++;
    if (res === 'WIN')  { up ? o.upW++ : o.dnW++; }
    if (res === 'LOSE') { up ? o.upL++ : o.dnL++; }
  }
  return Object.values(g);
}

// Винрейт-ячейка с учётом порога малой выборки
function wrCell(w, l, minSample) {
  const decided = w + l;
  if (decided === 0) return { v: '–', cls: '' };
  const pct = Math.round(w / decided * 100);
  if (decided < minSample) return { v: `~${pct}%`, cls: 'wr-low' };
  const cls = wrClass(pct);
  return { v: `${pct}%`, cls };
}

function buildIndicatorTable(combos, minSample) {
  if (!combos.length) return '';
  combos.sort((a, b) => (b.upT + b.dnT) - (a.upT + a.dnT)); // по объёму вниз

  const headers = ['', '↑ Total', '↑ Win', '↑ WR%', '↓ Total', '↓ Win', '↓ WR%', 'Total'];
  let html = '<table class="anal-table cross-table"><thead><tr>';
  headers.forEach(h => { html += `<th>${h}</th>`; });
  html += '</tr></thead><tbody>';

  const tot = { upW:0, upL:0, upT:0, dnW:0, dnL:0, dnT:0 };
  for (const o of combos) {
    tot.upW += o.upW; tot.upL += o.upL; tot.upT += o.upT;
    tot.dnW += o.dnW; tot.dnL += o.dnL; tot.dnT += o.dnT;
    const up = wrCell(o.upW, o.upL, minSample);
    const dn = wrCell(o.dnW, o.dnL, minSample);
    html += `<tr>
      <td>${o.ind}</td>
      <td>${o.upT}</td><td>${o.upW}</td><td class="${up.cls}">${up.v}</td>
      <td>${o.dnT}</td><td>${o.dnW}</td><td class="${dn.cls}">${dn.v}</td>
      <td>${o.upT + o.dnT}</td></tr>`;
  }

  const upT = wrCell(tot.upW, tot.upL, minSample);
  const dnT = wrCell(tot.dnW, tot.dnL, minSample);
  html += `<tr class="anal-total">
    <td>TOTAL</td>
    <td>${tot.upT}</td><td>${tot.upW}</td><td class="${upT.cls}">${upT.v}</td>
    <td>${tot.dnT}</td><td>${tot.dnW}</td><td class="${dnT.cls}">${dnT.v}</td>
    <td>${tot.upT + tot.dnT}</td></tr>`;
  html += '</tbody></table>';
  return `<div class="stats-table-wrap">${html}</div>` + wrLegendHtml();
}

// ===== ВЫВОД ПО НАПРАВЛЕНИЯМ (над таблицей пар) =====
// Расхождение UP/DOWN — самое дорогое, что бывает в недельной статистике,
// но в таблице оно разложено на шесть чисел и на глаз не читается.
// Минимальная выборка на сторону: ниже неё вывод не делаем - на 5 сигналах
// разница направлений неотличима от случайности.
const DIR_INSIGHT_MIN = 15;
// Ставка - из профиля. Строка листа сводная по всем парам, разбивки нет,
// поэтому берётся ставка ETH (при максимальной - 125, как раньше).
function dirPnl(wins, total) {
  const st = profileFlatStake();
  return wins * st * WR_PAYOUT - (total - wins) * st;
}

function fillTpl(tpl, vars) {
  return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}

function buildDirectionInsight(row, dataColStart) {
  if (!row) return '';
  const num = v => {
    const n = parseFloat(String(v == null ? '' : v).replace('%', '').replace(/\s/g, ''));
    return isNaN(n) ? null : n;
  };
  const upT = num(row[dataColStart]),     upW = num(row[dataColStart + 1]);
  const dnT = num(row[dataColStart + 3]), dnW = num(row[dataColStart + 4]);
  if ([upT, upW, dnT, dnW].some(v => v == null)) return '';
  if (upT < DIR_INSIGHT_MIN || dnT < DIR_INSIGHT_MIN) return '';

  const upWr = upT ? (upW / upT * 100) : 0;
  const dnWr = dnT ? (dnW / dnT * 100) : 0;
  const upBad = upWr < WR_BREAKEVEN, dnBad = dnWr < WR_BREAKEVEN;

  let key, cls;
  if (upBad && dnBad)        { key = 'wr.ins.bad';   cls = 'bad'; }
  else if (upBad !== dnBad)  { key = 'wr.ins.split'; cls = 'warn'; }
  else                       { key = 'wr.ins.good';  cls = 'good'; }

  const text = fillTpl(t(key), {
    upWr: upWr.toFixed(0) + '%',
    dnWr: dnWr.toFixed(0) + '%',
    upPnl: devFmtUsdt(dirPnl(upW, upT)),
    dnPnl: devFmtUsdt(dirPnl(dnW, dnT)),
    be: WR_BREAKEVEN + '%',
    stake: profileFlatStake(),
  });
  return `<div class="dir-insight ${cls}">${devEscapeHtml(text)}</div>`;
}

async function renderAnalTables() {
  try {
    const rows = await fetchAnalL7d();
    if (!rows || !rows.length) return;

    // By Trading Pair L7D — cols B-H (dataColStart=1), rows[15-17]
    const pairsHtml = buildAnalTableCols([
      { label: 'ETH',   row: rows[16] },
      { label: 'BTC',   row: rows[17] },
      { label: 'TOTAL', row: rows[18] },
    ], 1);
    document.getElementById('analPairsTable').innerHTML =
      buildDirectionInsight(rows[18], 1) + pairsHtml;
    document.getElementById('analPairsCard').style.display = 'block';

  } catch(e) {
    console.log('Anal tables error:', e);
  }
}

// ===== DEV: LAST 30 DAYS (ALLsignal + BLOCKEDsignal) =====
// Раздел «для разработчика»: те же разрезы, что и Last 30 Days, но данные =
// ALLsignal + BLOCKEDsignal (сигналы, не попавшие в отработку из-за лимита
// 5 окон и других фильтров), и все таблицы считаются из сырых строк листов,
// а не из готовых агрегатов ANAL L7D.
// Правила подсчёта: Total = WIN + LOSE + «WIN & LOSE»; WR% = WIN / (WIN + LOSE);
// PNL-модель: WIN +100, LOSE −125, «WIN & LOSE» 0.
let devL30dRendered = false;
let devLastUpdatedAt = null;

// Конфигурации индикатор×направление, отключённые владельцем навсегда (сняты
// на TradingView из-за нестабильности) - их сигналы продолжают литься в
// исходные таблицы как есть, но аналитические разделы (тренд/стрики/blocked/
// urgent/opportunity/Итог) больше не должны их упоминать - индикатор уже не
// сработает, обсуждать его дальше нет смысла. pair не задан = любая пара.
const DEV_DISABLED_CONFIGS = [
  { ind: 'v.8000', dir: 'DOWN' },
];
function devIsDisabledConfig(pair, ind, dir) {
  return DEV_DISABLED_CONFIGS.some(c => (c.pair == null || c.pair === pair) && c.ind === ind && c.dir === dir);
}

function devRenderUpdatedAt() {
  const el = document.getElementById('devUpdatedAt');
  if (!el) return;
  if (!devLastUpdatedAt) { el.textContent = ''; return; }
  const hh = String(devLastUpdatedAt.getHours()).padStart(2, '0');
  const mm = String(devLastUpdatedAt.getMinutes()).padStart(2, '0');
  el.textContent = `${t('stats.dev.updatedPrefix')} ${hh}:${mm}`;
}

const DEV_RESOLVED = new Set(['WIN', 'LOSE', 'WIN & LOSE']);

function devDateKey(dateStr) {
  const p = String(dateStr || '').trim().split('.');
  if (p.length < 3) return null;
  const y = p[2].substring(0, 4);
  if (y.length < 4 || isNaN(parseInt(y))) return null;
  return `${y}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`;
}

// Заявленная уверенность модели в момент сигнала — встроена в текст сообщения
// (колонка со свободным текстом вида "ETHUSDT Signal 68% v.3/10: UP ..."), а не в
// отдельную фиксированную колонку, поэтому ищем ячейку с "Signal" и вытаскиваем NN%.
function devExtractConfidence(r) {
  for (const cell of r) {
    if (typeof cell === 'string' && cell.includes('Signal')) {
      const m = cell.match(/(\d{1,3})%/);
      if (m) {
        const v = parseInt(m[1], 10);
        if (v >= 1 && v <= 100) return v;
      }
    }
  }
  return null;
}

// Разбор строки листа в сигнал; null — строка без результата или без корректной даты
function devParseSignal(r) {
  if (!r) return null;
  const res = (r[COL_RESULT] || '').trim();
  if (!DEV_RESOLVED.has(res)) return null;
  const dk = devDateKey(r[COL_DATE]);
  if (!dk) return null;
  const tp = String(r[COL_TIME] || '').trim().match(/^(\d{1,2}):(\d{1,2})/);
  const hour = tp ? parseInt(tp[1], 10) : NaN;
  const minute = tp ? parseInt(tp[2], 10) : NaN;
  const dir = (r[2] || '').trim().toUpperCase();
  return {
    res, dk,
    dir: dir === 'UP' ? 'UP' : 'DOWN',
    pair: sigPairBase(r[1]),
    ind: (r[COL_INDICATOR] || '').trim() || '-',
    conf: devExtractConfidence(r),
    hour: (hour >= 0 && hour <= 23) ? hour : null,
    minute: (minute >= 0 && minute <= 59) ? minute : null,
    ts: rowUtcMs_(r),
  };
}

// MEXCsignal: колонка результата добавлена вручную поверх исходных колонок
// хука и минимум раз уже уезжала вправо из-за новых вставленных колонок -
// как и в BLOCKEDsignal, якоримся на ячейку со значением WIN/LOSE, а не на
// фиксированный индекс. Дата - единая строка "dd.mm.yyyy HH:mm:ss" в A(0).
// Индекс колонки результата в строке листа MEXC*/. Ищем якорем по значению,
// а не по фиксированному номеру: у MEXCsignal и MEXC30signal результат стоит
// в разных колонках и уже переезжал при вставке новых.
// Принимаем и «WIN & LOSE» (ничья, PNL 0) - такие строки в листах реально
// есть, а раньше они молча выпадали из ветки MEXC, хотя из ALLsignal
// учитывались (см. DEV_RESOLVED).
// Поиск начинаем с 9, чтобы не зацепить ранние текстовые колонки.
function mexcResultIdx_(r) {
  for (let i = 9; i < r.length; i++) {
    if (DEV_RESOLVED.has(String(r[i] || '').trim())) return i;
  }
  return -1;
}

function mexcParseSignal(r) {
  if (!r) return null;
  const resIdx = mexcResultIdx_(r);
  if (resIdx < 0) return null;
  const res = String(r[resIdx]).trim();
  const [datePart, timePart] = String(r[0] || '').trim().split(' ');
  const dk = devDateKey(datePart);
  if (!dk) return null;
  const dir = String(r[2] || '').trim().toUpperCase();
  // Время лежит во второй половине той же ячейки A ("dd.mm.yyyy HH:mm:ss").
  // Раньше оно отбрасывалось, но для разбивок по часам/минутам на странице
  // ветки MEXC оно нужно - разбираем так же, как devParseSignal. Секунды
  // отдельно нужны для симуляции лимита слотов (см. mexcApplySlotLimit_) -
  // сигналы по разным парам иногда приходят в одну минуту, и без секунд
  // порядок их обработки было бы не восстановить.
  const tp = String(timePart || '').match(/^(\d{1,2}):(\d{1,2}):(\d{1,2})/);
  const hour = tp ? parseInt(tp[1], 10) : NaN;
  const minute = tp ? parseInt(tp[2], 10) : NaN;
  const second = tp ? parseInt(tp[3], 10) : 0;
  const s = {
    res, dk, dir: dir === 'UP' ? 'UP' : 'DOWN', pair: sigPairBase(r[1]),
    hour: (hour >= 0 && hour <= 23) ? hour : null,
    minute: (minute >= 0 && minute <= 59) ? minute : null,
    second: (second >= 0 && second <= 59) ? second : 0,
    ts: tp ? rowUtcMs_(r) : null,
  };
  // A показана в поясе таблицы; дату и часы берём варшавские - из момента.
  if (s.ts != null) {
    const p = tzParts_(s.ts, TZ_HOME);
    Object.assign(s, { dk: tzDk_(p), hour: p.h, minute: p.mi, second: p.s });
  }
  return s;
}

// BLOCKEDsignal отличается от ALLsignal раскладкой: блок [результат,
// время, дата, индикатор] идёт четырьмя колонками подряд, а его начало
// «съезжает» при добавлении колонок слева (напр. "after 10min").
// Поэтому не хардкодим индексы, а ЯКОРИМСЯ на колонку результата
// (WIN/LOSE) и берём время/дату/индикатор сразу за ней. Приводим к
// раскладке ALLsignal, которую читает devParseSignal: см. COL_RESULT/
// COL_TIME/COL_DATE/COL_INDICATOR.
function devNormalizeBlockedRow(r) {
  if (!r) return r;
  const c = r.slice();
  let ri = -1;
  for (let i = 9; i < c.length; i++) {
    if (DEV_RESOLVED.has(String(c[i] || '').trim())) { ri = i; break; }
  }
  if (ri < 0) return c;          // результат не найден — оставляем как есть
  c[COL_RESULT]    = r[ri];
  c[COL_TIME]      = r[ri + 1];
  c[COL_DATE]      = r[ri + 2];
  c[COL_INDICATOR] = r[ri + 3];
  // Время - из момента сигнала (колонка A), как и у ALLsignal.
  return rowSetTz_(c, TZ_HOME);
}

// Сигналы за 30 дней из обоих листов + объединённые сырые строки (для DOW и Indicator)
async function devFetchSignals30d() {
  const [allRows, blockedRows] = await Promise.all([fetchAllSignals(), fetchBlockedSignals()]);
  const cutoff = cutoffDk(30);

  const blockedNorm = (blockedRows && blockedRows.length > 1)
    ? blockedRows.slice(1).map(devNormalizeBlockedRow)
    : [];

  const sigs = [];
  let cntAll = 0, cntBlocked = 0;
  const take = (dataRows, isBlocked) => {
    for (const r of dataRows) {
      const s = devParseSignal(r);
      if (!s || s.dk < cutoff) continue;
      s.isBlocked = isBlocked;
      sigs.push(s);
      if (isBlocked) cntBlocked++; else cntAll++;
    }
  };
  take(allRows && allRows.length > 1 ? allRows.slice(1) : [], false);
  take(blockedNorm, true);

  const combinedRaw = (allRows && allRows.length ? allRows : [[]]).concat(blockedNorm);

  return { sigs, cntAll, cntBlocked, combinedRaw };
}

// ===== СТАВКИ DEV-БЛОКА (30 дней) =====
// Ставка зависит и от актива, и от ветки, поэтому плоская модель
// «+100 / −125» здесь больше не применяется. Все денежные расчёты
// DEV-раздела идут через devPnl* ниже.
// Пользовательские страницы (главная, ALL Periods) остаются на прежней
// фиксированной модели 125 USDT - там своя аудитория и свой смысл.
const DEV_PAYOUT = 0.8;
const DEV_STAKES = {
  PRO:    { ETH: 125, BTC: 250 },
  MEXC:   { ETH: 150, BTC: 250 },
  ALT10m: { ETH: 125, BTC: 250 },
};

function devStake(pair, branch) {
  const tbl = DEV_STAKES[branch] || DEV_STAKES.PRO;
  return tbl[pair] != null ? tbl[pair] : tbl.ETH;
}

// Итог по агрегату (w побед, l поражений) для конкретного актива
function devPnlOf(w, l, pair, branch) {
  const st = devStake(pair, branch);
  return w * st * DEV_PAYOUT - l * st;
}

// Итог по одному сигналу - для накопительных кривых и просадки
function devPnlSig(s, branch) {
  if (s.res === 'WIN')  return devStake(s.pair, branch) * DEV_PAYOUT;
  if (s.res === 'LOSE') return -devStake(s.pair, branch);
  return 0;   // «WIN & LOSE» - ничья
}

// Прежняя модель пользовательских разделов: фиксированные 125 USDT
function pnlSigFlat(s) {
  if (s.res === 'WIN')  return 100;
  if (s.res === 'LOSE') return -125;
  return 0;
}

// Итоговая строка под таблицей ветки: сколько это в деньгах и какой WR
function devBranchSummaryHtml(groups, branch) {
  let w = 0, l = 0, pnl = 0;
  for (const pair of ['ETH', 'BTC']) {
    const o = groups[pair];
    if (!o) continue;
    const pw = o.upW + o.dnW, pl = o.upL + o.dnL;
    w += pw; l += pl;
    pnl += devPnlOf(pw, pl, pair, branch);
  }
  const dec = w + l;
  if (!dec) return '';
  const wr = w / dec * 100;
  const st = DEV_STAKES[branch] || DEV_STAKES.PRO;
  return `<div class="dev-branch-total">
    <span>PNL <b class="${pnl >= 0 ? 'wr-green' : 'wr-red'}">${devFmtUsdt(pnl)}</b></span>
    <span>WR <b class="${wrClass(wr)}">${wr.toFixed(1)}%</b></span>
    <span class="dev-branch-stake">ETH ${st.ETH} · BTC ${st.BTC} USDT</span>
  </div>`;
}

function devAggregate(sigs, keyFn) {
  const g = {};
  for (const s of sigs) {
    const k = keyFn(s);
    if (k == null) continue;
    if (!g[k]) g[k] = { upT: 0, upW: 0, upL: 0, dnT: 0, dnW: 0, dnL: 0 };
    const o = g[k], up = s.dir === 'UP';
    if (up) o.upT++; else o.dnT++;
    if (s.res === 'WIN')  { up ? o.upW++ : o.dnW++; }
    if (s.res === 'LOSE') { up ? o.upL++ : o.dnL++; }
  }
  return g;
}

// be - точка безубытка. Не передана => прежняя общая раскраска (DEV-страницы
// считают по выплате 0.8 и не должны измениться от этой правки).
function devWrTd(w, l, be) {
  const dec = w + l;
  if (!dec) return '<td>-</td>';
  const pct = Math.round(w / dec * 100);
  return `<td class="${be == null ? wrClass(pct) : wrClassAt_(pct, be)}">${pct}%</td>`;
}

// Ячейка «Win». WR считается только по решённым сигналам (ничьи «WIN & LOSE»
// исключаются), а колонка Total показывает ВСЕ сигналы - поэтому там, где
// ничьи есть, "Win" и "Total" не сходятся с процентом: например 2 победы,
// 1 поражение и 5 ничьих дают Total 8, Win 2 и WR 67% (=2/3), что читается
// как ошибка. Показываем базу расчёта прямо в ячейке - "2/3".
// Если ничьих нет, база равна Win и ячейка выглядит как раньше.
function devWinTd(w, l, t) {
  const dec = w + l;
  return (t > dec && dec > 0) ? `<td>${w}/${dec}</td>` : `<td>${w}</td>`;
}

function devBuildTable(order, groups, be) {
  const headers = ['', '↑ Total', '↑ Win', '↑ WR%', '↓ Total', '↓ Win', '↓ WR%', 'Total'];
  let html = '<table class="anal-table"><thead><tr>';
  headers.forEach(h => { html += `<th>${h}</th>`; });
  html += '</tr></thead><tbody>';

  const tot = { upT: 0, upW: 0, upL: 0, dnT: 0, dnW: 0, dnL: 0 };
  let hasData = false;
  let hasDraws = false;
  for (const label of order) {
    const o = groups[label];
    if (!o) continue;
    hasData = true;
    if (o.upT > o.upW + o.upL || o.dnT > o.dnW + o.dnL) hasDraws = true;
    for (const k in tot) tot[k] += o[k];
    html += `<tr><td>${label}</td><td>${o.upT}</td>${devWinTd(o.upW, o.upL, o.upT)}${devWrTd(o.upW, o.upL, be)}` +
            `<td>${o.dnT}</td>${devWinTd(o.dnW, o.dnL, o.dnT)}${devWrTd(o.dnW, o.dnL, be)}<td>${o.upT + o.dnT}</td></tr>`;
  }
  if (!hasData) return '';
  html += `<tr class="anal-total"><td>TOTAL</td><td>${tot.upT}</td>${devWinTd(tot.upW, tot.upL, tot.upT)}${devWrTd(tot.upW, tot.upL, be)}` +
          `<td>${tot.dnT}</td>${devWinTd(tot.dnW, tot.dnL, tot.dnT)}${devWrTd(tot.dnW, tot.dnL, be)}<td>${tot.upT + tot.dnT}</td></tr>`;
  html += '</tbody></table>';

  // Сноску показываем только когда ничьи реально есть - иначе она лишний шум.
  const note = hasDraws
    ? '<div class="anal-draw-note">Total включает ничьи «50/50». В WR они не входят, поэтому Win показан как «побед/решённых».</div>'
    : '';
  return `<div class="stats-table-wrap">${html}</div>${note}`;
}

function devShowTable(tableId, cardId, html) {
  if (!html) return;
  const el = document.getElementById(tableId);
  const card = document.getElementById(cardId);
  if (!el || !card) return;
  el.innerHTML = html;
  card.style.display = 'block';
}


function devBranchEmptyHtml_() {
  return '<div class="stats-table-wrap"><div class="dev-urgent-empty">Нет сигналов за последние 7 дней.</div></div>';
}

// ===== СРАВНЕНИЕ PNL ПО ВЕТКАМ (одна картинка, три линии) =====
// Таблицы рядом дают итог за 7 дней, но не показывают, КАК ветки шли к
// этому итогу: кто рос ровно, кто отыгрался в последний день. Три
// накопленные кривые на общей оси отвечают на это сразу.
// Цвета совпадают с точками у таблиц веток (см. dev-branch-dot).
const DEV_BRANCH_COLORS = { PRO: '#66A3FF', MEXC: '#F7931A', ALT10m: '#9D50FF' };

// #RRGGBB → rgba(): нужен для градиентных заливок в цвет ветки
function hexA(hex, a) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

// Неоновое свечение линий: Chart.js рисует каждый датасет своим вызовом,
// поэтому тень ставим перед ним и снимаем после - иначе размытие уедет
// на сетку и подписи осей.
//
// globalCompositeOperation = 'lighter' - аддитивное наложение: там, где
// заливки веток перекрываются, цвета СКЛАДЫВАЮТСЯ и дают свечение, а не
// смешиваются в мутный серо-бежевый, как при обычной прозрачности.
// Работает только на тёмном фоне - на светлом всё уходит в белый.
// Заливки и линии разведены по разным слоям (флаги fillOnly / neon):
//   - заливки рисуются обычным наложением. Аддитивное здесь не годится:
//     синий и оранжевый складываются в белёсое пятно там, где ветки
//     перекрываются, и обе теряются;
//   - линии рисуются аддитивно и со свечением - на тёмном фоне это и
//     даёт неон, а пересечения линий вспыхивают ярче.
const neonGlowPlugin = {
  id: 'neonGlow',
  beforeDatasetDraw(chart, args) {
    const ds = chart.data.datasets[args.index];
    const c = chart.ctx;
    c.save();
    if (ds.neon) {
      c.globalCompositeOperation = 'lighter';
      c.shadowColor = ds.borderColor;
      c.shadowBlur = 18;
    }
  },
  afterDatasetDraw(chart) {
    chart.ctx.restore();
  },
};
const DEV_BRANCH_PNL_DAYS = 30;
let devBranchPnlChartInstance = null;

// Накопленный PNL по общей оси дат: дни без сигналов держат прежний
// уровень, иначе ветки с редкими сигналами рвали бы линию.
function devBranchPnlSeries(sigs, dateKeys, branch) {
  const daily = {};
  for (const s of sigs) {
    if (s.res !== 'WIN' && s.res !== 'LOSE') continue;
    daily[s.dk] = (daily[s.dk] || 0) + devPnlSig(s, branch);
  }
  let cum = 0;
  return dateKeys.map(dk => { cum += (daily[dk] || 0); return cum; });
}

async function devRenderBranchPnlChart() {
  if (devBranchPnlChartInstance) return;
  const dateKeys = devDailyDateRange(DEV_BRANCH_PNL_DAYS);
  const cutoff = dateKeys[0];

  const series = {};
  for (const name of Object.keys(DEV_BRANCH_COLORS)) {
    try {
      series[name] = await devBranchSignalsCached(name, cutoff);
    } catch (e) {
      console.log('DEV branch PNL: ' + name + ' error', e);
      series[name] = [];
    }
  }

  const names = Object.keys(DEV_BRANCH_COLORS).filter(n => series[n] && series[n].length);
  if (!names.length) return;

  const labels = dateKeys.map(dk => `${dk.slice(8, 10)}.${dk.slice(5, 7)}`);
  const seriesData = {};
  for (const name of names) seriesData[name] = devBranchPnlSeries(series[name], dateKeys, name);

  // Градиент привязан к НУЛЮ, а не к краям холста: заливка наливается
  // цветом у экстремума и гаснет к нулевой линии. Симметрично вниз, чтобы
  // ветка в минусе выглядела так же плотно, как растущая.
  const fillGradient = (color) => (c) => {
    const { ctx: cc, chartArea, scales } = c.chart;
    if (!chartArea || !scales || !scales.y) return 'transparent';
    const h = chartArea.bottom - chartArea.top;
    if (h <= 0) return 'transparent';
    const zero = (scales.y.getPixelForValue(0) - chartArea.top) / h;
    const stop = Math.min(0.999, Math.max(0.001, zero));
    const g = cc.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    g.addColorStop(0, hexA(color, 0.42));
    g.addColorStop(stop, hexA(color, 0.0));
    g.addColorStop(1, hexA(color, 0.42));
    return g;
  };

  // Сначала все заливки, следом все линии: так линия ветки не оказывается
  // придавлена заливкой соседней.
  const fills = names.map(name => ({
    label: name + ' fill',
    data: seriesData[name],
    fillOnly: true,
    borderWidth: 0,
    pointRadius: 0,
    pointHitRadius: 0,
    fill: 'origin',
    tension: 0.25,
    backgroundColor: fillGradient(DEV_BRANCH_COLORS[name]),
  }));

  const lines = names.map(name => ({
    label: name,
    data: seriesData[name],
    neon: true,
    borderColor: DEV_BRANCH_COLORS[name],
    borderWidth: 2.6,
    pointRadius: 0,
    pointHoverRadius: 4,
    pointHoverBackgroundColor: DEV_BRANCH_COLORS[name],
    pointHoverBorderColor: '#0A0B14',
    pointHoverBorderWidth: 2,
    fill: false,
    tension: 0.25,
  }));

  const datasets = [...fills, ...lines];

  const ctx = document.getElementById('devBranchPnlChart')?.getContext('2d');
  if (!ctx) return;

  devBranchPnlChartInstance = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          // слои-заливки в легенду и подсказку не пускаем - иначе каждая
          // ветка двоится
          labels: {
            color: '#C9CEEB', boxWidth: 10, boxHeight: 10,
            usePointStyle: true, pointStyle: 'circle', font: { size: 11 },
            filter: (item, data) => !data.datasets[item.datasetIndex].fillOnly,
          },
        },
        tooltip: {
          filter: (item) => !item.dataset.fillOnly,
          callbacks: { label: c => `${c.dataset.label}: ${devFmtUsdt(c.parsed.y)}` },
        },
      },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 6, maxRotation: 0, font: { size: 9 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { ticks: { color: '#7B84B0', font: { size: 10 }, callback: v => `${v}` }, grid: { color: 'rgba(255,255,255,0.04)' } },
      },
    },
    // нулевая линия: без неё не видно, где ветка ушла в минус
    plugins: [neonGlowPlugin, {
      id: 'devZeroLine',
      afterDatasetsDraw(chart) {
        const { ctx: c, chartArea, scales: { y } } = chart;
        if (!chartArea || y.min > 0 || y.max < 0) return;
        const py = y.getPixelForValue(0);
        c.save();
        c.setLineDash([3, 3]);
        c.strokeStyle = 'rgba(232,234,255,0.35)';
        c.lineWidth = 1;
        c.beginPath(); c.moveTo(chartArea.left, py); c.lineTo(chartArea.right, py); c.stroke();
        c.restore();
      }
    }],
  });

  const card = document.getElementById('devBranchPnlCard');
  if (card) card.style.display = 'block';

  // Итоги ветки под графиком - чтобы не наводиться на линию ради числа
  const sumEl = document.getElementById('devBranchPnlSummary');
  if (sumEl) {
    sumEl.innerHTML = lines.map(d => {
      const last = d.data[d.data.length - 1];
      const cls = last >= 0 ? 'wr-green' : 'wr-red';
      return `<span class="dev-branch-sum"><i class="dev-branch-dot" style="background:${d.borderColor}"></i>` +
             `${d.label} <b class="${cls}">${devFmtUsdt(last)}</b></span>`;
    }).join('');
  }
}

// Все три ветки считаются одинаково - из сырых листов за одно и то же окно.
// Раньше PRO бралась из готового листа ANAL L7D, поэтому её нельзя было
// перевести на 30 дней и посчитать по ней PNL с нужными ставками.
async function devBranchSignals(branch, cutoff) {
  const okPair = s => s && (s.pair === 'ETH' || s.pair === 'BTC');
  if (branch === 'PRO') {
    const rows = await fetchAllSignals();
    return (rows && rows.length > 1)
      ? rows.slice(1).map(devParseSignal).filter(s => okPair(s) && s.dk >= cutoff) : [];
  }
  if (branch === 'MEXC') {
    const rows = await fetchMexcSignals();
    return (rows && rows.length > 1)
      ? rows.slice(1).map(mexcParseSignal).filter(s => okPair(s) && s.dk >= cutoff) : [];
  }
  // ALT10m - строки BLOCKEDsignal с меткой "ALT10m" в любой колонке:
  // её позиция зависит от того, как сейчас разложены колонки листа.
  const rows = await fetchBlockedSignals();
  const raw = (rows && rows.length > 1)
    ? rows.slice(1).filter(r => r.some(c => String(c).trim() === 'ALT10m')) : [];
  return raw.map(devNormalizeBlockedRow).map(devParseSignal)
    .filter(s => okPair(s) && s.dk >= cutoff);
}

// Разбор сигналов ветки нужен трижды за отрисовку страницы (итоги, таблицы,
// график). Сырые листы кэшируются на уровне fetch*, но парсинг тысяч строк
// повторять незачем - держим разобранное до обновления анализа.
const devBranchSigCache = {};

async function devBranchSignalsCached(branch, cutoff) {
  const key = branch + '|' + cutoff;
  if (!devBranchSigCache[key]) devBranchSigCache[key] = devBranchSignals(branch, cutoff);
  return devBranchSigCache[key];
}

// ===== WINRATE ПО ДНЯМ, СУММАРНО ПО ВЕТКАМ (DEV) =====
// Тот же график, что на странице «Статистика», но по сигналам ВСЕХ веток
// вместе. Там он считается только по PRO (лист ALLsignal), здесь - по PRO,
// MEXC и ALT10m разом, поэтому дни выглядят иначе.
// Ветки частично пересекаются: сигнал, исполненный и в PRO, и в MEXC,
// входит в день дважды. Для WR это допустимо - веса ветвей и так разные
// по объёму, а картина дня от этого не искажается.
let devWrDailyChartInstance = null;

async function devRenderWrDaily() {
  if (devWrDailyChartInstance) return;
  const cutoff = devDailyDateRange(DEV_BRANCH_PNL_DAYS)[0];
  try {
    let all = [];
    for (const branch of Object.keys(DEV_BRANCH_COLORS)) {
      const sigs = await devBranchSignalsCached(branch, cutoff);
      all = all.concat(sigs);
    }
    if (!all.length) return;
    devWrDailyChartInstance = drawDailyWrChart('devWrDailyChart', all, DEV_BRANCH_PNL_DAYS);
    if (devWrDailyChartInstance) {
      const card = document.getElementById('devWrDailyCard');
      if (card) card.style.display = 'block';
    }
  } catch (e) {
    console.log('DEV WR daily error:', e);
  }
}

async function devRenderBranchesTables() {
  const cutoff = devDailyDateRange(DEV_BRANCH_PNL_DAYS)[0];
  const card = document.getElementById('devBranchesCard');
  if (card) card.style.display = 'block';

  for (const [branch, elId] of [['PRO', 'devBranchProTable'], ['MEXC', 'devBranchMexcTable'], ['ALT10m', 'devBranchAltTable']]) {
    try {
      const el = document.getElementById(elId);
      if (!el) continue;
      const sigs = await devBranchSignalsCached(branch, cutoff);
      const groups = devAggregate(sigs, s => s.pair);
      const table = devBuildTable(['ETH', 'BTC'], groups);
      el.innerHTML = table ? table + devBranchSummaryHtml(groups, branch) : devBranchEmptyHtml_();
    } catch (e) {
      console.log('DEV branches ' + branch + ' error:', e);
    }
  }

  // Легенда раскраски WR - одна на карточку: повторять её под каждой из
  // трёх таблиц было бы шумом.
  const legend = document.getElementById('devBranchLegend');
  if (legend) legend.innerHTML = wrLegendHtml();
}

function devRenderPnlChart(sigs) {
  if (pnlChartInstances['l30dDev']) return;
  const dailyMap = {};
  for (const s of sigs) {
    if (!dailyMap[s.dk]) dailyMap[s.dk] = { pnl: 0 };
    dailyMap[s.dk].pnl += devPnlSig(s, 'PRO');
  }
  const sortedDays = Object.keys(dailyMap).sort();
  if (!sortedDays.length) return;

  let cumPnl = 0;
  const labels = [], pctData = [];
  for (const dk of sortedDays) {
    cumPnl += dailyMap[dk].pnl;
    labels.push(`${dk.slice(8, 10)}.${dk.slice(5, 7)}`);
    pctData.push(Math.round((cumPnl / 5000) * 100));
  }

  const ctx = document.getElementById('pnlChartL30dDev')?.getContext('2d');
  if (!ctx) return;
  const gradient = ctx.createLinearGradient(0, 0, 0, 200);
  gradient.addColorStop(0, 'rgba(157, 80, 255, 0.35)');
  gradient.addColorStop(1, 'rgba(157, 80, 255, 0.0)');

  pnlChartInstances['l30dDev'] = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets: [{ data: pctData, borderColor: '#9D50FF', backgroundColor: gradient, borderWidth: 2, pointRadius: 0, fill: true, tension: 0.35 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${c.parsed.y}% от 5 000 USDT` } } },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 6, maxRotation: 0, font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { ticks: { color: '#7B84B0', font: { size: 11 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    }
  });
}

// ===== DEV: PNL vs Цена (ETH / BTC), Last 30 Days =====
// Полный календарный ряд дат (кумулятивный PNL переносится на дни без сигналов),
// чтобы ось X точно совпадала с рядом дневных цен закрытия.
// Окно "последние N дней" = N календарных дней ВКЛЮЧАЯ сегодня.
// Раньше цикл шёл от days до 0 включительно и давал days+1 ключей: подпись
// говорила "30 дней", а данные покрывали 31. Из-за этого график и таблица
// сравнения периодов на одной странице считали разные объёмы.
function dkOf(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function cutoffDk(days) {
  const n = new Date();
  return dkOf(new Date(n.getFullYear(), n.getMonth(), n.getDate() - (days - 1)));
}

function devDailyDateRange(days) {
  const out = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    out.push(dkOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
  }
  return out;
}

function devCumulativePnlPct(sigs, dateKeys) {
  const dailyMap = {};
  for (const s of sigs) {
    if (!dailyMap[s.dk]) dailyMap[s.dk] = { pnl: 0 };
    dailyMap[s.dk].pnl += devPnlSig(s, 'PRO');
  }
  let cum = 0;
  return dateKeys.map(dk => {
    const d = dailyMap[dk];
    if (d) cum += d.pnl;
    return Math.round((cum / 5000) * 100);
  });
}

// Дневные цены закрытия (Binance fapi -> Bybit фолбэк, как и в графике «Сигналы сегодня»).
// Возвращает { 'YYYY-MM-DD': closePrice }; при ошибке сети — пустой объект (график PNL всё равно рендерится).
async function devFetchDailyCloses(sym, days) {
  try {
    const start = Date.now() - (days + 3) * 864e5;
    const u = `https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=1d&limit=${days + 5}&startTime=${start}`;
    const r = await sigFetch(u, 9000);
    if (r.ok) {
      const arr = await r.json();
      if (arr.length) {
        const map = {};
        arr.forEach(k => {
          const dt = new Date(k[0]);
          const dk = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
          map[dk] = +k[4];
        });
        return map;
      }
    }
  } catch (e) { /* фолбэк ниже */ }
  try {
    const u = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${sym}&interval=D&limit=${days + 5}`;
    const r = await sigFetch(u, 9000);
    if (r.ok) {
      const j = await r.json();
      const list = (j.result && j.result.list) || [];
      if (list.length) {
        const map = {};
        list.forEach(k => {
          const dt = new Date(+k[0]);
          const dk = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
          map[dk] = +k[4];
        });
        return map;
      }
    }
  } catch (e) {}
  return {};
}

// PNL (левая ось, %) + цена актива (правая ось) на одном графике — чтобы сопоставить траекторию.
function devRenderPnlPriceChart(canvasId, key, labels, pnlPctData, priceData, priceColor) {
  if (pnlChartInstances[key]) return;
  const ctx = document.getElementById(canvasId)?.getContext('2d');
  if (!ctx) return;
  const gradient = ctx.createLinearGradient(0, 0, 0, 200);
  gradient.addColorStop(0, 'rgba(157, 80, 255, 0.30)');
  gradient.addColorStop(1, 'rgba(157, 80, 255, 0.0)');

  const hasPrice = priceData.some(v => v != null);
  const datasets = [{
    label: 'PNL',
    data: pnlPctData,
    borderColor: '#9D50FF',
    backgroundColor: gradient,
    borderWidth: 2,
    pointRadius: 0,
    fill: true,
    tension: 0.35,
    yAxisID: 'y',
  }];
  if (hasPrice) {
    datasets.push({
      label: 'Price',
      data: priceData,
      borderColor: priceColor,
      backgroundColor: 'transparent',
      borderWidth: 1.5,
      borderDash: [4, 3],
      pointRadius: 0,
      fill: false,
      tension: 0.25,
      yAxisID: 'y1',
      spanGaps: true,
    });
  }

  pnlChartInstances[key] = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: hasPrice, position: 'top', align: 'end', labels: { color: '#7B84B0', boxWidth: 10, font: { size: 10 }, usePointStyle: true } },
        tooltip: { callbacks: { label: c => c.dataset.label === 'PNL' ? `PNL: ${c.parsed.y}%` : `Price: ${c.parsed.y}` } }
      },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 10, maxRotation: 0, font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { position: 'left', ticks: { color: '#9D50FF', font: { size: 10 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y1: { position: 'right', display: hasPrice, ticks: { color: priceColor, font: { size: 10 } }, grid: { display: false } }
      }
    }
  });
}

// ===== DEV: AUTO INSIGHTS (Last 30 Days) =====
// Автоматический разбор среза DEV L30D. Ключевой принцип: индикаторы сканируются
// НЕЗАВИСИМО от того, выглядит ли их родительское направление (пара×направление)
// прибыльным — гнилой индикатор с большим объёмом может прятаться внутри агрегата,
// который в среднем выглядит хорошо (другие коды перекрывают его своим WR).
// Плоский взгляд "пара×направление = 68%, всё ок" эту проблему не видит.
//
// Пороги:
//   DEV_INSIGHT_MIN_SAMPLE  — минимум решённых сигналов, чтобы вывод вообще считался
//                             основанием для рекомендации (выше MIN_SAMPLE=5 у таблиц —
//                             там это просто маркер "мало данных", здесь нужна уверенность).
//   DEV_INSIGHT_CRITICAL_WR — ниже этого WR индикатор не просто "слабый", а систематически
//                             убыточный ("гниёт") — рекомендация жёстче, чем "пересмотреть".
const DEV_INSIGHT_MIN_SAMPLE = 15;
const DEV_INSIGHT_CRITICAL_WR = 45;

function devWrOf(w, l) {
  const dec = w + l;
  return dec > 0 ? (w / dec * 100) : null;
}

// Ожидаемый результат ОДНОГО сигнала при данном WR% (в USDT, модель WIN +100 / LOSE -125).
// Используется, чтобы перевести любую находку (тренд, калибровка, волатильность, BLOCKED)
// в одну и ту же валюту — "сколько это стоит в деньгах за месяц" — и ранжировать по этому.
function devEvPerSignal(wrPct, pair, branch) {
  const p = wrPct / 100;
  const st = devStake(pair, branch);
  return p * st * DEV_PAYOUT - (1 - p) * st;
}

// [{label:'ETH ↑ UP', pair, dir, w, l, decided, wr}, ...] по всем 4 комбинациям пара×направление
function devInsightPairDir(sigs) {
  const g = { ETH: { upW: 0, upL: 0, dnW: 0, dnL: 0 }, BTC: { upW: 0, upL: 0, dnW: 0, dnL: 0 } };
  for (const s of sigs) {
    if (s.pair !== 'ETH' && s.pair !== 'BTC') continue;
    const o = g[s.pair], up = s.dir === 'UP';
    if (s.res === 'WIN')  { up ? o.upW++ : o.dnW++; }
    if (s.res === 'LOSE') { up ? o.upL++ : o.dnL++; }
  }
  const out = [];
  for (const pair of ['ETH', 'BTC']) {
    for (const dir of ['UP', 'DOWN']) {
      const w = dir === 'UP' ? g[pair].upW : g[pair].dnW;
      const l = dir === 'UP' ? g[pair].upL : g[pair].dnL;
      const decided = w + l;
      out.push({ label: `${pair} ${dir === 'UP' ? '↑ UP' : '↓ DOWN'}`, pair, dir, w, l, decided, wr: devWrOf(w, l) });
    }
  }
  return out;
}

// Плоский список [{pair, ind, dir, label, w, l, decided, wr}, ...] по ВСЕМ ячейкам
// индикатор×направление для ETH и BTC отдельно — сканируется целиком, без привязки
// к тому, слабое или сильное у него родительское направление.
function devInsightIndicatorCells(combinedRaw) {
  const out = [];
  for (const pair of ['ETH', 'BTC']) {
    const combos = aggregateByIndicator(combinedRaw, COL_INDICATOR, 30, pair);
    for (const o of combos) {
      if (o.ind === '-') continue; // сигналы без кода индикатора отключать не предлагаем
      if (!devIsDisabledConfig(pair, o.ind, 'UP')) out.push({ pair, ind: o.ind, dir: 'UP',   label: `${pair} ${o.ind} ↑ UP`,   w: o.upW, l: o.upL, decided: o.upW + o.upL, wr: devWrOf(o.upW, o.upL) });
      if (!devIsDisabledConfig(pair, o.ind, 'DOWN')) out.push({ pair, ind: o.ind, dir: 'DOWN', label: `${pair} ${o.ind} ↓ DOWN`, w: o.dnW, l: o.dnL, decided: o.dnW + o.dnL, wr: devWrOf(o.dnW, o.dnL) });
    }
  }
  return out;
}

// Русское склонение: 1 индикатор, 2-4 индикатора, 5+/11-14 индикаторов
function devPluralRu(n, one, few, many) {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return few;
  return many;
}

function devInsightBlock(cls, title, bodyLines) {
  const body = bodyLines.map(l => `<div class="dev-insight-body">${l}</div>`).join('');
  return `<div class="dev-insight-item ${cls}"><div class="dev-insight-title">${title}</div>${body}</div>`;
}

// Сколько наберёт WR пары×направления, если исключить один конкретный индикатор —
// конкретная цифра "что будет, если отключить", а не абстрактная рекомендация.
function devWrWithout(pairDirRow, cell) {
  const w = pairDirRow.w - cell.w, l = pairDirRow.l - cell.l;
  return devWrOf(w, l);
}

// ===== 1. НЕДЕЛЬНЫЙ ТРЕНД: ловим деградацию индикатора раньше, чем она утянет месячный агрегат =====
const DEV_TREND_MIN_HALF = 8; // минимум решённых сигналов в каждой половине месяца для сравнения

// 30-дневное окно, разбитое на 4 подряд идущих отрезка (не строго по 7 дней —
// длина окна не всегда делится на 4 без остатка, поэтому распределяем поровну).
function devWeekBuckets(days) {
  const dateKeys = devDailyDateRange(days);
  const n = dateKeys.length;
  const size = Math.ceil(n / 4);
  const buckets = [];
  for (let i = 0; i < 4; i++) {
    const slice = dateKeys.slice(i * size, Math.min((i + 1) * size, n));
    if (slice.length) buckets.push(slice);
  }
  return buckets;
}

function devTrendCells(sigs) {
  const buckets = devWeekBuckets(30);
  const bucketOf = {};
  buckets.forEach((b, i) => b.forEach(dk => { bucketOf[dk] = i; }));

  const groups = {};
  for (const s of sigs) {
    if (s.ind === '-' || (s.pair !== 'ETH' && s.pair !== 'BTC') || (s.res !== 'WIN' && s.res !== 'LOSE')) continue;
    if (devIsDisabledConfig(s.pair, s.ind, s.dir)) continue;
    const key = `${s.pair}|${s.ind}|${s.dir}`;
    if (!groups[key]) groups[key] = { pair: s.pair, ind: s.ind, dir: s.dir, buckets: buckets.map(() => ({ w: 0, l: 0 })) };
    const bi = bucketOf[s.dk];
    if (bi == null) continue;
    if (s.res === 'WIN') groups[key].buckets[bi].w++; else groups[key].buckets[bi].l++;
  }

  const out = [];
  for (const key in groups) {
    const g = groups[key];
    const half = Math.ceil(g.buckets.length / 2);
    const sum = arr => arr.reduce((a, b) => ({ w: a.w + b.w, l: a.l + b.l }), { w: 0, l: 0 });
    const first = sum(g.buckets.slice(0, half));
    const second = sum(g.buckets.slice(half));
    const firstDec = first.w + first.l, secondDec = second.w + second.l;
    if (firstDec < DEV_TREND_MIN_HALF || secondDec < DEV_TREND_MIN_HALF) continue;
    const firstWr = devWrOf(first.w, first.l), secondWr = devWrOf(second.w, second.l);
    out.push({ pair: g.pair, ind: g.ind, dir: g.dir, firstWr, secondWr, firstDec, secondDec, delta: secondWr - firstWr });
  }
  return out;
}

function devBuildTrendSection(sigs) {
  const DELTA_THRESHOLD = 15; // сдвиг WR в п.п. между первой и второй половиной месяца, чтобы считать это трендом
  const cells = devTrendCells(sigs);
  const degrading = cells.filter(x => x.delta <= -DELTA_THRESHOLD).sort((a, b) => a.delta - b.delta);
  const improving = cells.filter(x => x.delta >= DELTA_THRESHOLD).sort((a, b) => b.delta - a.delta);

  const blocks = [];
  degrading.slice(0, 5).forEach(x => {
    blocks.push(devInsightBlock('dev-insight-bad', `📉 ${x.pair} ${x.ind} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'} слабеет`,
      [`Было <b>${x.firstWr.toFixed(0)}%</b> (первая половина месяца, n=${x.firstDec}) → стало <b>${x.secondWr.toFixed(0)}%</b> (вторая половина, n=${x.secondDec}) - просадка на ${Math.abs(x.delta).toFixed(0)} п.п. Деградация свежая, месячный агрегат её ещё маскирует.`]));
  });
  improving.slice(0, 5).forEach(x => {
    blocks.push(devInsightBlock('dev-insight-good', `📈 ${x.pair} ${x.ind} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'} набирает силу`,
      [`Было <b>${x.firstWr.toFixed(0)}%</b> (n=${x.firstDec}) → стало <b>${x.secondWr.toFixed(0)}%</b> (n=${x.secondDec}) - рост на ${x.delta.toFixed(0)} п.п.`]));
  });
  if (!blocks.length) {
    blocks.push(devInsightBlock('', 'Трендов не найдено', ['За месяц ни один индикатор не сдвинул WR больше чем на 15 п.п. между первой и второй половинами периода - динамика стабильна.']));
  }
  return blocks.join('');
}

// ===== АДМИН-ГЕЙТ: кнопку "Исправлено" видит только владелец мини-аппа =====
// initDataUnsafe — данные со стороны клиента, без криптографической проверки подписи
// (для этого нужен бэкенд с токеном бота, которого у статического приложения нет).
// Для угрозы "случайный пользователь потыкал чек-лист" достаточно и этого — кнопку
// просто не увидит никто, кроме владельца с этим Telegram ID.
const DEV_ADMIN_TG_ID = 431358856;
const DEV_ADMIN_TG_USERNAME = 'serhiihumeniuk';   // @SerhiiHumeniuk
function isDevAdmin() {
  const u = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
  if (!u) return false;
  if (u.id === DEV_ADMIN_TG_ID) return true;
  return String(u.username || '').toLowerCase() === DEV_ADMIN_TG_USERNAME;
}

// ===== УСПЕШНОСТЬ ФИЛЬТРОВ БЛОКИРОВКИ =====
// В BLOCKEDsignal лежат сигналы, которые фильтр не пропустил, и у каждого есть
// причина блокировки. Вопрос: фильтр работает или мешает? Ответ даёт результат
// самих заблокированных: если они в большинстве проигрышные - фильтр сэкономил
// деньги, если выигрышные - он их отнял.
//
// Колонку причины ищем ПО ЗАГОЛОВКУ: раскладка листа менялась уже дважды, а
// фиксированный индекс молча начал бы группировать по соседней колонке. Если
// заголовок не опознан, блок честно говорит об этом и показывает кандидатов,
// а не выдаёт правдоподобную чушь.
const DEV_BLK_HEADS = ['reason', 'block', 'blocked', 'filter', 'причина', 'фильтр', 'блок', 'blockreason', 'why'];
const DEV_BLK_WINDOWS = [7, 14, 30, 0];       // 0 = всё время
const DEV_BLK_MIN = 10;                       // правило с меньшим числом сигналов не показываем вовсе
const DEV_BLK_STATE = { days: 30, level: 'rule' };

// Причина приходит строкой вида «F7: Mon 00:05 (окно 00:00-00:09)» - это
// КОНКРЕТНЫЙ случай срабатывания, а не правило. Если фильтр режет первые
// десять минут каждого часа, то 00:00-00:09, 10:00-10:09 и 20:00-20:09 - одно
// и то же правило, и разносить их по строкам значит дробить статистику там,
// где её надо складывать. Поэтому группировать можно на трёх уровнях:
//   filter - только код (F4, F7, F8);
//   rule   - код плюс форма окна: окно внутри одного часа сводится к минутам
//            (:00-:09), счётчики слотов «(1/1)» отбрасываются;
//   raw    - строка как есть, без склейки.
function devBlkCode_(reason) {
  const m = String(reason).match(/^\s*([A-Za-zА-Яа-я]{1,2}\d{1,3})\s*[:\-]/);
  return m ? m[1].toUpperCase() : null;
}

function devBlkKey_(reason, level) {
  const raw = String(reason || '').trim();
  if (level === 'raw') return raw;
  const code = devBlkCode_(raw);
  if (level === 'filter') return code || raw;

  const win = raw.match(/(\d{1,2}):(\d{2})\s*[-\u2013\u2014]\s*(\d{1,2}):(\d{2})/);
  if (win) {
    const h1 = +win[1], h2 = +win[3];
    // Окно внутри одного часа - правило задаётся минутами, час к делу не
    // относится. Окно, перешагивающее час, оставляем как есть.
    return h1 === h2
      ? `${code || '?'}: :${win[2]}-:${win[4]}`
      : `${code || '?'}: ${win[0]}`;
  }
  // Не окно: убираем хвостовой счётчик слотов «(1/1)», он различает попытки,
  // а не правила.
  return raw.replace(/\s*\(\d+\s*\/\s*\d+\)\s*$/, '').trim();
}

function devBlkFindReasonCol_(rows) {
  const head = (rows && rows[0]) || [];
  const norm = v => String(v || '').trim().toLowerCase();
  // 1) точное попадание в известные названия
  for (let i = 0; i < head.length; i++) {
    const h = norm(head[i]);
    if (h && DEV_BLK_HEADS.some(k => h === k || h.includes(k))) return { idx: i, head: String(head[i]).trim(), how: 'head' };
  }
  return { idx: -1, head: null, how: 'none' };
}

// Колонки-кандидаты для подсказки: небольшой набор повторяющихся коротких
// значений - именно так выглядит столбец с кодом фильтра.
function devBlkCandidates_(rows) {
  const head = (rows && rows[0]) || [];
  const body = rows.slice(1, 400);
  const out = [];
  for (let i = 0; i < head.length; i++) {
    const vals = body.map(r => String((r || [])[i] || '').trim()).filter(Boolean);
    if (vals.length < Math.min(20, body.length * 0.3)) continue;
    const uniq = [...new Set(vals)];
    if (uniq.length < 2 || uniq.length > 40) continue;
    if (uniq.some(v => v.length > 40)) continue;
    if (uniq.every(v => DEV_RESOLVED.has(v))) continue;          // это колонка результата
    out.push({ i, head: String(head[i] || '').trim() || `#${i}`, uniq: uniq.slice(0, 4) });
  }
  return out.slice(0, 6);
}

function devBlkAgg_(rows, idx, days, level) {
  const cutoff = days ? cutoffDk(days) : null;
  const by = {};
  let total = 0;
  for (let i = 1; i < rows.length; i++) {
    const raw = rows[i];
    const s = devParseSignal(devNormalizeBlockedRow(raw));
    if (!s) continue;
    if (cutoff && s.dk < cutoff) continue;
    const reason = String(raw[idx] || '').trim() || '-';
    const key = devBlkKey_(reason, level);
    const o = (by[key] = by[key] || { reason: key, n: 0, w: 0, l: 0, pnl: 0, variants: new Set() });
    o.n++;
    o.variants.add(reason);
    if (s.res === 'WIN') o.w++; else if (s.res === 'LOSE') o.l++;
    o.pnl += devPnlSig(s, 'PRO');
    total++;
  }
  return { list: Object.values(by).sort((a, b) => b.n - a.n), total };
}

function devBuildBlockedFilterSection(rows) {
  if (!rows || rows.length < 2) return '';
  const found = devBlkFindReasonCol_(rows);

  if (found.idx < 0) {
    // Не угадали - показываем, из чего выбирать, вместо выдуманной сводки.
    const cand = devBlkCandidates_(rows);
    const list = cand.length
      ? `<ul class="dev-blk-cand">${cand.map(c => `<li><b>${devEscapeHtml(c.head)}</b> (колонка ${c.i}): ${devEscapeHtml(c.uniq.join(', '))}…</li>`).join('')}</ul>`
      : '';
    return `<div class="dev-blk-nocol">${t('blk.nocol')}${list}</div>`;
  }

  const days = DEV_BLK_STATE.days, level = DEV_BLK_STATE.level;
  const agg = devBlkAgg_(rows, found.idx, days, level);
  if (!agg.total) return `<div class="dev-blk-nocol">${t('blk.empty')}</div>`;

  const seg = `<div class="sig-head2 dev-blk-row">
    <span class="mexc-src-lbl">${t('blk.period')}</span>
    <span class="sig-div"></span>
    <div class="fs-seg compact dev-blk-seg" id="devBlkSeg">
      ${DEV_BLK_WINDOWS.map(d => `<button class="${d === days ? 'active' : ''}" data-blkdays="${d}">${d ? d + 'Д' : t('blk.all')}</button>`).join('')}
    </div>
  </div>
  <div class="sig-head2 dev-blk-row">
    <span class="mexc-src-lbl">${t('blk.group')}</span>
    <span class="sig-div"></span>
    <div class="fs-seg compact dev-blk-seg" id="devBlkLvl">
      ${[['filter', t('blk.lvl.filter')], ['rule', t('blk.lvl.rule')], ['raw', t('blk.lvl.raw')]]
        .map(([k, lbl]) => `<button class="${k === level ? 'active' : ''}" data-blklvl="${k}">${lbl}</button>`).join('')}
    </div>
  </div>`;

  const fmt = v => (v >= 0 ? '+' : '') + Math.round(v).toLocaleString('ru-RU');
  // Правила с мелкой выборкой не показываем вовсе: на горстке сигналов вердикт
  // ничего не значит, а список они забивают. Скрытое не исчезает из итога
  // сверху - иначе сумма строк не сходилась бы с ним и это читалось бы как
  // ошибка счёта, поэтому пишем, сколько и чего спрятано.
  const shown = agg.list.filter(o => o.n >= DEV_BLK_MIN);
  const hiddenRules = agg.list.length - shown.length;
  const hiddenSigs = agg.list.reduce((a, o) => a + (o.n >= DEV_BLK_MIN ? 0 : o.n), 0);

  const items = shown.map(o => {
    const dec = o.w + o.l;
    const wr = dec ? o.w / dec * 100 : null;
    // Фильтр сэкономил ровно то, что заблокированные сигналы потеряли бы.
    const saved = -o.pnl;
    // Вердикт идёт по ДЕНЬГАМ, а не по винрейту. Ставки у пар разные (ETH 125,
    // BTC 250), поэтому фильтр, отсеявший проигрышные ETH и выигрышные BTC,
    // показывает винрейт ниже безубытка и при этом отнимает прибыль. Деньги
    // разницу в ставках уже учитывают, винрейт - нет.
    const cls = saved > 0 ? 'good' : 'bad';
    const verdict = saved > 0 ? t('blk.good') : t('blk.bad');
    // Сколько разных исходных формулировок попало в эту строку: при склейке
    // важно видеть, что сложено несколько случаев, а не один.
    const vn = o.variants.size;
    const merged = vn > 1 ? ` · <span class="dev-blk-merged">${t('blk.merged')} ${vn}</span>` : '';
    return `<div class="dev-blk-item ${cls}">
      <div class="dev-blk-head"><b>${devEscapeHtml(o.reason)}</b><span class="dev-blk-verdict">${verdict}</span></div>
      <div class="dev-blk-nums">${t('blk.cut')} <b>${o.n}</b> · WR <b>${wr == null ? '-' : Math.round(wr) + '%'}</b> · ${t('blk.saved')} <b>${fmt(saved)} USDT</b>${merged}</div>
    </div>`;
  }).join('');

  const savedAll = agg.list.reduce((a, o) => a - o.pnl, 0);
  const hiddenTxt = hiddenRules
    ? ` · <span class="dev-blk-hidden">${t('blk.hidden')} ${hiddenRules} (${hiddenSigs} ${t('blk.sig')}, ${t('blk.under')} ${DEV_BLK_MIN})</span>`
    : '';
  const head = `<div class="dev-blk-sum">${t('blk.total')}: <b>${agg.total}</b> · ${t('blk.saved')} <b style="color:${savedAll >= 0 ? '#4EFFA0' : '#FF5272'}">${fmt(savedAll)} USDT</b>${hiddenTxt} · ${t('blk.col')} «${devEscapeHtml(found.head)}»</div>`;

  const body = items || `<div class="dev-blk-nocol">${t('blk.allthin')} ${DEV_BLK_MIN}.</div>`;
  return seg + head + `<div class="dev-blk-list">${body}</div>`;
}

async function devRenderBlockedFilters() {
  try {
    const rows = await fetchBlockedSignals();
    devShowTable('devBlkBlock', 'devBlkCard', devBuildBlockedFilterSection(rows));
    // График живёт на тех же строках и той же колонке причины.
    try {
      const col = devBlkFindReasonCol_(rows);
      mexcShow_('devBchCard', col.idx >= 0 && devRenderBlockedChart(rows, col.idx, DEV_BLK_STATE.days));
      const chips = document.getElementById('devBchChips');
      if (chips && !chips.dataset.wired) {
        chips.dataset.wired = '1';
        chips.addEventListener('click', e => {
          const b = e.target.closest('button[data-bch]');
          if (!b || b.dataset.bch === DEV_BCH.code) return;
          DEV_BCH.code = b.dataset.bch;
          if (tg) tg.HapticFeedback?.selectionChanged();
          devRenderBlockedFilters();
        });
      }
    } catch (e) { console.log('DEV blocked chart error:', e); }
    // Разметка блока пересоздаётся на каждый рендер, поэтому обработчики
    // вешаем заново - флага «уже подключено» здесь быть не должно.
    const seg = document.getElementById('devBlkSeg');
    if (seg) seg.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const d = parseInt(btn.dataset.blkdays, 10);
      if (!Number.isFinite(d) || d === DEV_BLK_STATE.days) return;
      DEV_BLK_STATE.days = d;
      if (tg) tg.HapticFeedback?.selectionChanged();
      devRenderBlockedFilters();
    });
    const lvl = document.getElementById('devBlkLvl');
    if (lvl) lvl.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const k = btn.dataset.blklvl;
      if (!k || k === DEV_BLK_STATE.level) return;
      DEV_BLK_STATE.level = k;
      if (tg) tg.HapticFeedback?.selectionChanged();
      devRenderBlockedFilters();
    });
  } catch (e) { console.log('DEV blocked filters error:', e); }
}

// ===== DEV: ПОДЫТОГ · РЕАЛЬНЫЕ СДЕЛКИ =====
// Короткая сводка над ресерчами раздела: как идут ветки на аккаунт, что режут
// фильтры исполнителя, что с 30 минутами. Числа считаются здесь же из листов
// (ALLsignal, MEXCsignal, MEXC30signal, 5Msignal, BLOCKEDsignal) при каждом
// открытии раздела и по «Обновить анализ», поэтому не устаревают. Выводы,
// которые сами не пересчитываются, подписаны датой замера DEV_SUM_MEASURED.
//
// Счёт тот же, что у платформы (сверено на её данных 15.11):
//  - «WIN & LOSE» (на одном аккаунте плюс, на другом минус, реже цена закрытия
//    равна цене открытия) - половина плюса и половина минуса: в WR идёт 0.5,
//    итог (выплата - 1) / 2 ставки, а не 0, как пишет лист. Поэтому WR здесь
//    может чуть отличаться от таблиц веток ниже, где такие строки вне WR;
//  - окно - скользящие N суток по моменту сигнала (колонка A), все пары ветки;
//  - LB - нижняя граница Wilson 95%; безубыток - по средней выплате ветки
//    (колонка Payout, без неё - выплата ветки по умолчанию);
//  - EV - средний итог сделки в процентах ставки.
const DEV_SUM_MEASURED = '15.11';
const DEV_SUM_BRANCHES = [
  { key: 'pro',    label: 'Binance 10m · 10 мин', payout: 0.8,   fetch: () => fetchAllSignals() },
  { key: 'mexc10', label: 'MEXC · 10 мин',        payout: 0.8,   fetch: () => fetchMexcSignals() },
  { key: 'mexc30', label: 'MEXC · 30 мин',        payout: 0.85,  fetch: () => fetchMexc30Signals() },
  { key: 'bybit5', label: 'ByBit · 5 мин',        payout: 0.754, fetch: () => fetchBybitSignals() },
];
const DEV_SUM_BLK_PAYOUT = 0.8;
const DEV_SUM_BLK_MIN = 10;                   // код фильтра с меньшим числом сигналов за 30 дн. не показываем
const DEV_SUM_DAY = 864e5;
const DEV_SUM_BLK_TEXT = {
  F1: 'блок по часу', F2: 'блок по минуте (UP)', F2B: 'блок по минуте (UP)', F3: 'блок по минуте (DOWN)',
  F4: 'лимит окна по активу', F4P: 'слот конфига', F4BD: 'лимит ставок одного направления',
  F5: 'лимит цены', F6: 'авто-карантин DEV_BADLIST (WR за 4 дня)', F7: 'окна времени (день недели и час)',
  F8: 'кап 5 ставок за 11 мин', FC: 'конфликт направлений по активу', FD: 'дубликат сигнала',
  SES: 'вне торговой сессии',
};
// Выводы замера по кодам: сами не пересчитываются, поэтому с датой.
const DEV_SUM_BLK_NOTE = {
  F7: `Рекомендация (замер ${DEV_SUM_MEASURED}): пересмотреть или выключить F7. Та же идея «плохих часов» на платформе не прошла проверку половинами (08.11): часы, выбранные на одной половине истории, на другой теряли ставки.`,
  F4: 'Режет сигналы сильного хода: это цена лимита экспозиции, а не ошибка фильтра.',
  F4P: 'Режет сигналы сильного хода: это цена лимита экспозиции, а не ошибка фильтра.',
  F8: 'Режет сигналы сильного хода: это цена лимита экспозиции, а не ошибка фильтра.',
};

function devSumHead_(rows) {
  const m = {};
  ((rows && rows[0]) || []).forEach((h, i) => {
    const k = String(h || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (k && m[k] == null) m[k] = i;
  });
  return m;
}
function devSumCell_(r, hm, name) {
  const i = hm[name];
  return i != null && i < r.length ? String(r[i] || '').trim() : '';
}
// Результат: по заголовку, иначе якорем по значению, как везде в приложении.
function devSumRes_(r, hm) {
  for (const n of ['rez', 'result', 'results']) {
    const v = devSumCell_(r, hm, n);
    if (DEV_RESOLVED.has(v)) return v;
  }
  for (let i = 9; i < r.length; i++) {
    const v = String(r[i] || '').trim();
    if (DEV_RESOLVED.has(v)) return v;
  }
  return null;
}
// Строки листа -> [{ts, dir, res, pay, why}]. Без момента сигнала или
// направления строка пропускается; без результата - остаётся (ждёт исхода).
function devSumParse_(rows, payout, withReason) {
  if (!rows || rows.length < 2) return [];
  const hm = devSumHead_(rows);
  let ri = hm.reason;
  if (withReason && ri == null) ri = devBlkFindReasonCol_(rows).idx;
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !String(r[0] || '').trim()) continue;
    const ts = rowUtcMs_(r);
    const dir = (devSumCell_(r, hm, 'direction') || String(r[2] || '').trim()).toUpperCase();
    if (ts == null || (dir !== 'UP' && dir !== 'DOWN')) continue;
    const pv = parseFloat(devSumCell_(r, hm, 'payout').replace(',', '.'));
    out.push({
      ts, dir, res: devSumRes_(r, hm),
      pay: pv >= 50 && pv <= 100 ? Math.round(pv * 10) / 1000 : payout,
      why: withReason && ri != null && ri >= 0 ? String(r[ri] || '').trim() : '',
    });
  }
  return out;
}
function devSumWilson_(w, n) {
  if (!n) return null;
  const z = 1.96, z2 = z * z, p = w / n;
  return 100 * (p + z2 / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / (1 + z2 / n);
}
// Счёт на аккаунт: WIN = +выплата, LOSE = -1, «WIN & LOSE» = половина того и другого.
function devSumAgg_(xs) {
  let w = 0, n = 0, d = 0, gain = 0, pays = 0, first = null;
  for (const x of xs) {
    if (!x.res) continue;
    n++;
    pays += x.pay;
    if (x.res === 'WIN') { w += 1; gain += x.pay; }
    else if (x.res === 'LOSE') gain -= 1;
    else { w += 0.5; d++; gain += (x.pay - 1) / 2; }
    if (first == null || x.ts < first) first = x.ts;
  }
  if (!n) return { n: 0, w: 0, d: 0, wr: null, lb: null, be: null, ev: null, pnl: 0, first: null };
  return { n, w, d, wr: 100 * w / n, lb: devSumWilson_(w, n), be: 100 / (1 + pays / n), ev: 100 * gain / n, pnl: gain, first };
}
const devSumSince_ = (xs, days) => { const t0 = Date.now() - days * DEV_SUM_DAY; return xs.filter(x => x.ts >= t0); };
const devSumW_ = w => (w % 1 ? w.toFixed(1) : String(w));
const devSumP_ = v => (v == null ? '-' : v.toFixed(1));
const devSumSigned_ = v => (v >= 0 ? '+' : '') + v.toFixed(1);
const devSumDate_ = ts => { const p = tzParts_(ts, TZ_HOME); return `${tzPad_(p.d)}.${tzPad_(p.mo)}.${p.y}`; };
// WR синим, если выше безубытка, красным - если ниже. LB синим, только когда и
// нижняя граница выше безубытка (край доказан), иначе приглушённо: это ещё не минус.
const devSumWrB_ = (a, be) => `<b class="${a.wr >= be ? 'dev-sum-up' : 'dev-sum-down'}">${devSumP_(a.wr)}%</b>`;
const devSumLbB_ = (a, be) => `<b class="${a.lb >= be ? 'dev-sum-up' : 'dev-sum-muted'}">${devSumP_(a.lb)}</b>`;
const devSumSub_ = txt => `<div class="dev-sum-sub">${txt}</div>`;

function devSumBranchBlock_(b, xs) {
  const a30 = devSumAgg_(devSumSince_(xs, 30)), a14 = devSumAgg_(devSumSince_(xs, 14)), all = devSumAgg_(xs);
  if (!all.n) return { html: devInsightBlock('', b.label, ['Сделок с исходом в листе нет.']), a30, all };
  const be = (a30.n ? a30.be : all.be);
  const lines = [];
  lines.push(a30.n
    ? `30 дн.: ${devSumWrB_(a30, be)} (${devSumW_(a30.w)} из ${a30.n}) · LB ${devSumLbB_(a30, be)} · EV <b>${devSumSigned_(a30.ev)}%</b>` +
      (a14.n ? ` · 14 дн.: ${devSumWrB_(a14, be)} (${devSumW_(a14.w)} из ${a14.n})` : '')
    : '30 дн.: сделок нет.');
  // История короче окна (ветка новая) - отдельной строкой «всё время» не повторяем.
  if (all.first < Date.now() - 31 * DEV_SUM_DAY && all.n > a30.n) {
    lines.push(`Всё время с ${devSumDate_(all.first)}: ${devSumWrB_(all, all.be)} (${devSumW_(all.w)} из ${all.n}) · LB ${devSumLbB_(all, all.be)} · EV <b>${devSumSigned_(all.ev)}%</b>`);
  } else {
    lines.push(`Ветка с ${devSumDate_(all.first)}: вся её история и есть эти 30 дн.`);
  }
  if (a30.d) lines.push(`«WIN & LOSE» за 30 дн.: ${a30.d}.`);
  const weak = (a30.n && a30.wr < be) || (a14.n >= 10 && a14.wr < be);
  const cls = weak ? 'dev-insight-bad' : (a30.lb != null && a30.lb >= be ? 'dev-insight-info' : '');
  const title = `${b.label} <span class="dev-sum-be">безубыток ${be.toFixed(2)}%</span>`;
  return { html: devInsightBlock(cls, title, lines), a30, a14, all, be };
}

function devSumBlkCode_(why) {
  const m = String(why).match(/^\s*([A-Za-z]{1,3}\d{0,3}[a-z]{0,3})\s*:/);
  return (m ? m[1] : (String(why).split(':')[0].trim() || '?')).toUpperCase();
}

function devSumBlockedHtml_(blk, placed30) {
  const blk30 = devSumSince_(blk, 30), blk60 = devSumSince_(blk, 60);
  const by = (xs) => {
    const g = {};
    for (const x of xs) (g[devSumBlkCode_(x.why)] = g[devSumBlkCode_(x.why)] || []).push(x);
    return g;
  };
  const g30 = by(blk30), g60 = by(blk60);
  const out = [];
  const pl = placed30.n
    ? `Поставлено за те же 30 дн. (Binance 10m + MEXC 10 мин): <b>${devSumP_(placed30.wr)}%</b> (${devSumW_(placed30.w)} из ${placed30.n}).`
    : 'Поставленных за 30 дн. нет.';
  out.push(devInsightBlock('', `Не поставлено исполнителем за 30 дн.: ${devSumAgg_(blk30).n}`, [pl,
    'Ставки ниже - в единицах ставки на аккаунт при выплате 0.8: плюс значит, что фильтр отсеял выигрыш (не взято), минус - что уберёг.']));
  const codes = Object.keys(g30).filter(c => c !== 'F6' && devSumAgg_(g30[c]).n >= DEV_SUM_BLK_MIN)
    .sort((a, b) => devSumAgg_(g30[b]).n - devSumAgg_(g30[a]).n);
  for (const c of codes) {
    const a = devSumAgg_(g30[c]);
    const a60 = devSumAgg_(g60[c] || []);
    const be = a.be;
    const lines = [`Отсеял <b>${a.n}</b>: WR ${devSumWrB_(a, be)} (${devSumW_(a.w)} из ${a.n}) · LB ${devSumLbB_(a, be)}` +
      (placed30.n ? ` против ${devSumP_(placed30.wr)}% у поставленных` : '') + '.',
      `${a.pnl >= 0 ? 'Не взято' : 'Уберёг'} <b>${Math.abs(a.pnl).toFixed(1)}</b> ставки за 30 дн.` +
      (a60.n > a.n ? `, за 60 дн. ${a60.pnl >= 0 ? 'не взято' : 'уберёг'} ${Math.abs(a60.pnl).toFixed(1)}.` : '')];
    if (DEV_SUM_BLK_NOTE[c]) lines.push(DEV_SUM_BLK_NOTE[c]);
    // Красный - фильтр с отсеянными выше безубытка (стоит денег) и с выводом
    // «пересмотреть»; фиолетовый - объяснимая цена лимита; без цвета - прочее.
    const cls = c === 'F7' && a.wr >= be ? 'dev-insight-bad' : DEV_SUM_BLK_NOTE[c] ? 'dev-insight-note' : '';
    out.push(devInsightBlock(cls, `${c}: ${DEV_SUM_BLK_TEXT[c] || 'фильтр исполнителя'}`, lines));
  }
  // F6 показываем всегда: его вывод важен и тогда, когда за месяц он не сработал.
  const f6 = devSumAgg_(g30.F6 || []);
  out.push(devInsightBlock('dev-insight-note', `F6: ${DEV_SUM_BLK_TEXT.F6}`, [
    `За 30 дн. отсеял ${f6.n}${f6.n ? `: WR ${devSumP_(f6.wr)}%` : ''}.`,
    `Замер ${DEV_SUM_MEASURED}: на платформе удаление и пауза по итогам 4 дней трижды теряли ставки (04.11, 09.11, 11.11): плохие 4 дня не предсказывают следующие.`]));
  return out.join('');
}

function devSum30Html_(m30) {
  const xs = devSumSince_(m30, 30);
  const up = xs.filter(x => x.dir === 'UP').length, dn = xs.length - up;
  // Край за всё время - живым числом: решение 15.11 опиралось на то, что LB
  // ниже безубытка; если это изменится, блок покажет новое соотношение.
  const all = devSumAgg_(m30);
  const edge = all.n
    ? `Край не доказан: за всё время ${devSumP_(all.wr)}% (${devSumW_(all.w)} из ${all.n}), LB <b class="${all.lb >= all.be ? 'dev-sum-up' : 'dev-sum-down'}">${devSumP_(all.lb)}</b> ${all.lb >= all.be ? 'выше' : 'ниже'} безубытка ${all.be.toFixed(2)}%.`
    : 'Сделок 30 мин с исходом в листе нет.';
  return [
    devInsightBlock('', `MEXC30signal за 30 дн.: UP ${up}, DOWN ${dn}`, [
      'Считается из листа: сколько 30-минутных сигналов каждого направления дошли до ставки на MEXC.']),
    devInsightBlock('dev-insight-bad', `Замер ${DEV_SUM_MEASURED}: DOWN 30 мин не доходили до ставки`, [
      'Из 28 срабатываний 30-минутных алертов DOWN в TradingView за 30 дн. ни одно не попало в MEXC30signal (и ни в какой лист со строкой exp=30). У UP дошли все 10 срабатываний журнала TV.',
      'В журнале TV DOWN 30 мин 18 из 28 в плюс, но реальных ставок по ним нет.']),
    devInsightBlock('dev-insight-note', `Решение ${DEV_SUM_MEASURED}: поиск под 30 мин снят`, [
      edge,
      'Поиск 30-минутных снят (его время ушло на 10 и 5 мин), 6 алертов ETH DOWN 30 мин удалены: их сигналы не доходили до MEXC30signal, реальных ставок не было. Автоцикл платформы 30-минутные больше не переносит.',
      'Остался один 30-минутный алерт: ETH UP v.5.1/5 (12/2/-1.9), реальные 7 из 10.',
      'Для хука: если 30-минутные DOWN когда-то вернутся, сначала выяснить, почему они не пишутся в MEXC30signal.']),
  ].join('');
}

async function devRenderSummary() {
  const el = document.getElementById('devSummaryBlock');
  const card = document.getElementById('devSummaryCard');
  if (!el || !card) return;
  try {
    const [rowsB, blkRows] = await Promise.all([
      Promise.all(DEV_SUM_BRANCHES.map(b => b.fetch().catch(() => null))),
      fetchBlockedSignals().catch(() => null),
    ]);
    const parsed = {};
    DEV_SUM_BRANCHES.forEach((b, i) => { parsed[b.key] = devSumParse_(rowsB[i], b.payout, false); });
    const blk = devSumParse_(blkRows, DEV_SUM_BLK_PAYOUT, true);

    const html = [];
    html.push(devSumSub_('1. Ветки: WR на аккаунт'));
    const res = DEV_SUM_BRANCHES.map(b => Object.assign({ b }, devSumBranchBlock_(b, parsed[b.key])));
    res.forEach(r => html.push(r.html));
    // Месяц против истории: только у веток, где история заметно длиннее месяца.
    const cmp = res.filter(r => r.all && r.a30 && r.a30.n && r.all.first < Date.now() - 60 * DEV_SUM_DAY);
    if (cmp.length) {
      const diffs = cmp.map(r => ({ r, d: r.a30.wr - r.all.wr }));
      const hot = diffs.filter(x => x.d >= 3);
      const txt = diffs.map(x => `${x.r.b.label}: ${devSumP_(x.r.a30.wr)}% против ${devSumP_(x.r.all.wr)}% (${devSumSigned_(x.d)} пп)`).join('; ');
      html.push(hot.length
        ? devInsightBlock('dev-insight-note', 'Последний месяц выше всей истории', [txt + '.',
            'Месячный WR не ожидание: ориентир - история и LB. Ставку по удачному месяцу не поднимать.'])
        : devInsightBlock('', 'Месяц близок к истории', [txt + '.']));
    }

    html.push(devSumSub_('2. Фильтры исполнителя (BLOCKEDsignal)'));
    const placed = devSumAgg_(devSumSince_(parsed.pro.concat(parsed.mexc10), 30));
    html.push(blk.length ? devSumBlockedHtml_(blk, placed) : devInsightBlock('', 'BLOCKEDsignal не прочитан', ['Лист пуст или недоступен.']));

    html.push(devSumSub_('3. 30 минут'));
    html.push(devSum30Html_(parsed.mexc30));

    el.innerHTML = html.join('');
    card.style.display = 'block';
  } catch (e) {
    console.log('DEV summary error:', e);
  }
}

// ===== ВКЛАДКИ DEV-РАЗДЕЛА =====
// Карточек в разделе за три десятка, одной лентой это не читается. Разносим их
// по смысловым группам, НЕ трогая порядок в разметке: контейнеры создаются на
// лету и карточки переезжают в них при первом открытии страницы. Так не нужно
// переставлять сотни строк HTML, а каждая карточка продолжает сама управлять
// своей видимостью (devShowTable ставит ей display) - группа прячет только
// обёртку.
const DEV_TABS = [
  { key: 'now',   lbl: 'dev.tab.now',   cards: ['devSummaryCard', 'devWrDailyCard', 'devBranchesCard', 'devBranchPnlCard', 'devPnlCard', 'devUrgentCard', 'devInsightsCard'] },
  { key: 'time',  lbl: 'dev.tab.time',  cards: ['devStopCard', 'devGoodCard', 'devDowCard', 'devHourCard', 'devTFCard', 'dev5minCard', 'devHeatmapCard', 'devQHeatmapCard', 'devQHeatmapWdCard'] },
  { key: 'ind',   lbl: 'dev.tab.ind',   cards: ['devBadlistCard', 'devToplistCard', 'devOpportunityCard', 'devCrossCard', 'devCrossEthCard', 'devCrossBtcCard', 'devShareCard', 'devTrendCard', 'devConfidenceCard'] },
  { key: 'money', lbl: 'dev.tab.money', cards: ['devPayoutCard', 'devPairsCard', 'devDrawdownCard', 'devPnlEthCard', 'devPnlBtcCard', 'devVolatilityCard', 'devDayStopCard', 'devStreakCard'] },
  { key: 'block', lbl: 'dev.tab.block', cards: ['devBchCard', 'devBlkCard', 'devBlockedCard'] },
];
const DEV_TAB_STATE = { key: 'now' };

function devTabsApply_() {
  document.querySelectorAll('#devTabs button[data-devtab]').forEach(b =>
    b.classList.toggle('active', b.dataset.devtab === DEV_TAB_STATE.key));
  document.querySelectorAll('#page-stats-l30d-dev .dev-group').forEach(g => {
    g.style.display = g.dataset.grp === DEV_TAB_STATE.key ? '' : 'none';
  });
}

function devBuildTabs_() {
  const host = document.querySelector('#page-stats-l30d-dev .page-content');
  if (!host || document.getElementById('devTabs')) return;

  const bar = document.createElement('div');
  bar.className = 'dev-tabs';
  bar.id = 'devTabs';
  bar.innerHTML = DEV_TABS.map(g =>
    `<button data-devtab="${g.key}">${t(g.lbl)}</button>`).join('');

  // Карточка, не попавшая ни в одну группу (появилась позже этого списка),
  // уходит в последнюю вкладку, а не исчезает с экрана.
  const known = new Set(DEV_TABS.flatMap(g => g.cards));
  const all = [...host.querySelectorAll(':scope > .pnl-chart-card')];
  const place = {};
  DEV_TABS.forEach(g => { place[g.key] = []; });
  all.forEach(el => {
    const g = DEV_TABS.find(x => x.cards.includes(el.id));
    place[(g || DEV_TABS[DEV_TABS.length - 1]).key].push(el);
    if (el.id && !known.has(el.id)) console.log('DEV: карточка вне вкладок:', el.id);
  });

  // Панель вкладок встаёт перед первой карточкой, шапка остаётся выше.
  if (all.length) host.insertBefore(bar, all[0]);
  for (const g of DEV_TABS) {
    const box = document.createElement('div');
    box.className = 'dev-group';
    box.dataset.grp = g.key;
    host.appendChild(box);
    place[g.key].forEach(el => box.appendChild(el));
  }

  bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-devtab]');
    if (!b || b.dataset.devtab === DEV_TAB_STATE.key) return;
    DEV_TAB_STATE.key = b.dataset.devtab;
    if (tg) tg.HapticFeedback?.selectionChanged();
    devTabsApply_();
    document.getElementById('page-stats-l30d-dev').scrollTop = 0;
  });
  devTabsApply_();
}

// ===== ВЫПЛАТЫ ПЛОЩАДОК (лист PAYOUTS_DAILY) =====
// Лист пишет отдельный сборщик выплат (Apps Script, раз в 5 минут): за каждый
// день по Варшаве - средняя, минимальная и максимальная выплата и число
// замеров по комбинации «биржа · сеть · актив · направление · экспирация».
// Колонки: Дата | Биржа | Сеть | Актив | Направление | Экспирация | Средняя % |
// Мин % | Макс % | Замеров.
// Читаем без заголовков (headers=0): у листа шапки может не быть, а строку,
// где в A не дата, просто пропускаем. Одна и та же комбинация за день может
// встретиться дважды (сборщик переписывает сегодняшние строки) - берём
// строку с наибольшим числом замеров, она самая полная.
let payoutDailyRows = null;
const DEV_PAY = { per: 'day', day: null, ex: 'ALL', rows: [] };   // per: 'day' | 7 | 30 | 0 (всё время)

async function fetchPayoutsDaily_() {
  if (payoutDailyRows) return payoutDailyRows;
  const url = `https://docs.google.com/spreadsheets/d/${BB_SHEET_ID}/gviz/tq?tqx=out:csv&headers=0&sheet=PAYOUTS_DAILY`;
  try {
    const res = await fetch(url);
    const text = res.ok ? await res.text() : '';
    payoutDailyRows = /^\s*</.test(text) ? [] : parseCSV(text);
  } catch (e) {
    console.log('PAYOUTS_DAILY fetch error:', e);
    payoutDailyRows = [];
  }
  return payoutDailyRows;
}

// «2026-11-24» (так пишет сборщик) или «24.11.2026» -> «2026-11-24».
function payDayKey_(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return s;
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}
// Экспирация в минутах - для сортировки: «1м», «10м», «1ч», «5m», «30 min».
function payExpMin_(v) {
  const s = String(v || '').trim().toLowerCase();
  const m = s.match(/^(\d+(?:[.,]\d+)?)\s*(ч|h|час|hour)?/);
  if (!m) return 1e9;
  const n = parseFloat(m[1].replace(',', '.'));
  return m[2] ? n * 60 : n;
}

function payParse_(rows) {
  const best = {};
  for (const r of rows || []) {
    const day = payDayKey_(r[0]);
    const dir = String(r[4] || '').trim().toUpperCase();
    const avg = bbNum_(r[6]);
    if (!day || (dir !== 'UP' && dir !== 'DOWN') || avg == null || !(avg > 0)) continue;
    const x = {
      day, ex: String(r[1] || '').trim(), net: String(r[2] || '').trim(), asset: String(r[3] || '').trim().toUpperCase(),
      dir, exp: String(r[5] || '').trim(), avg, min: bbNum_(r[7]), max: bbNum_(r[8]), n: bbNum_(r[9]) || 0,
    };
    if (!x.ex || !x.asset || !x.exp) continue;
    const k = [x.day, x.ex, x.net, x.asset, x.dir, x.exp].join('|');
    if (!best[k] || x.n > best[k].n) best[k] = x;
  }
  return Object.values(best);
}

function payFmt_(v) { return v == null ? '-' : (Math.round(v * 100) / 100).toFixed(2); }
// Цвет выплаты: больше 75% - зелёный, 72-75% - жёлтый, ниже 72% - красный.
// Сравниваем округлённое до сотых - ровно то, что видно в ячейке.
const PAY_GREEN = 75, PAY_YELLOW = 72;
function payCls_(v) {
  const r = Math.round(v * 100) / 100;
  return r > PAY_GREEN ? 'pay-g' : r >= PAY_YELLOW ? 'pay-y' : 'pay-r';
}
// Порядок активов: BTC, ETH, затем остальные по алфавиту.
function payAssetCmp_(a, b) {
  const w = x => (x === 'BTC' ? 0 : x === 'ETH' ? 1 : 2);
  return w(a) - w(b) || a.localeCompare(b);
}
const PAY_DOT = { 'Speed Market': '#66A3FF', 'Toobit': '#F7931A' };
// Цвет точки площадки: ByBit (ByBit Odds, Bybit…) - фирменный бирюзовый ветки ByBit 5m.
function payDot_(ex) { return PAY_DOT[ex] || (/bybit/i.test(ex) ? BB_COLOR : '#9D50FF'); }

// Дата «yyyy-mm-dd» со сдвигом на k дней.
function payDkShift_(dk, k) {
  const [y, m, d] = dk.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + k)).toISOString().slice(0, 10);
}
// Несколько дней одной комбинации -> одна: средняя по всем замерам периода
// (средняя дня с весом числа его замеров), минимум из минимумов, максимум из
// максимумов, замеры и дни - суммой.
function payAggregate_(items) {
  const g = {};
  for (const x of items) {
    const k = [x.ex, x.net, x.asset, x.dir, x.exp].join('|');
    const w = x.n > 0 ? x.n : 1;
    const o = g[k] || (g[k] = { ex: x.ex, net: x.net, asset: x.asset, dir: x.dir, exp: x.exp, sw: 0, w: 0, min: null, max: null, n: 0, days: 0 });
    o.sw += x.avg * w; o.w += w; o.n += x.n; o.days++;
    if (x.min != null) o.min = o.min == null ? x.min : Math.min(o.min, x.min);
    if (x.max != null) o.max = o.max == null ? x.max : Math.max(o.max, x.max);
  }
  return Object.values(g).map(o => Object.assign(o, { avg: o.sw / o.w }));
}

function devPayoutSeg_(id, items, cur, attr) {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML = items.map(([v, lbl]) =>
    `<button data-${attr}="${chanEsc_(v)}"${v === cur ? ' class="active"' : ''}>${chanEsc_(lbl)}</button>`).join('');
}

// Одна компактная таблица на площадку (у Speed Market - на сеть): строки -
// актив и направление, колонки - время отработки ставки, в ячейке - средняя
// выплата за день. Мин/макс и число замеров - во всплывающей подсказке ячейки.
function devPayoutGrid_(items) {
  const exps = [...new Set(items.map(x => x.exp))].sort((a, b) => payExpMin_(a) - payExpMin_(b) || a.localeCompare(b));
  const assets = [...new Set(items.map(x => x.asset))].sort(payAssetCmp_);
  const at = {};
  for (const x of items) at[[x.asset, x.dir, x.exp].join('|')] = x;
  let body = '';
  for (const a of assets) {
    ['UP', 'DOWN'].forEach((d, i) => {
      if (!exps.some(e => at[[a, d, e].join('|')])) return;
      const first = i === 0 || !exps.some(e => at[[a, 'UP', e].join('|')]);
      const cells = exps.map(e => {
        const x = at[[a, d, e].join('|')];
        if (!x) return '<td class="pay-none">–</td>';
        const tip = `${a} ${d} ${e}: средняя ${payFmt_(x.avg)}%` +
          (x.min != null && x.max != null ? `, мин ${payFmt_(x.min)}, макс ${payFmt_(x.max)}` : '') + `, замеров ${x.n}` +
          (x.days > 1 ? `, дней ${x.days}` : '');
        return `<td class="pay-cell ${payCls_(x.avg)}" title="${chanEsc_(tip)}">${payFmt_(x.avg)}</td>`;
      }).join('');
      const arrow = d === 'UP' ? '<span class="wr-green">↑</span>' : '<span class="wr-red">↓</span>';
      body += `<tr class="${first ? 'pay-first' : ''}"><td class="pay-asset">${first ? chanEsc_(a) : ''}</td><td class="pay-dir">${arrow}</td>${cells}</tr>`;
    });
  }
  return '<table class="anal-table pay-table"><thead><tr><th>Актив</th><th></th>' +
    exps.map(e => `<th>${chanEsc_(e)}</th>`).join('') + `</tr></thead><tbody>${body}</tbody></table>`;
}

function devPayoutDraw_() {
  const all = DEV_PAY.rows;
  const today = warsawNow_().dk;
  const dmy = d => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
  document.querySelectorAll('#devPayoutPerSeg button').forEach(b =>
    b.classList.toggle('active', b.dataset.per === String(DEV_PAY.per)));
  const isDay = DEV_PAY.per === 'day';
  document.getElementById('devPayoutDayRow').style.display = isDay ? '' : 'none';

  // День - одна дата из листа; период - все дни окна, свёрнутые в одну строку на комбинацию.
  let picked, span;
  if (isDay) {
    const days = [...new Set(all.map(x => x.day))].sort().reverse().slice(0, 7);
    if (!days.includes(DEV_PAY.day)) DEV_PAY.day = days[0] || null;
    devPayoutSeg_('devPayoutDaySeg', days.map(d => [d, d === today ? 'Сегодня' : dmy(d)]), DEV_PAY.day, 'day');
    picked = all.filter(x => x.day === DEV_PAY.day);
  } else {
    const from = DEV_PAY.per ? payDkShift_(today, -(DEV_PAY.per - 1)) : '';
    const win = all.filter(x => x.day >= from);
    const ds = [...new Set(win.map(x => x.day))].sort();
    span = ds.length ? { from: ds[0], to: ds[ds.length - 1], n: ds.length } : null;
    picked = win;
  }

  const exs = [...new Set(picked.map(x => x.ex))].sort();
  if (DEV_PAY.ex !== 'ALL' && !exs.includes(DEV_PAY.ex)) DEV_PAY.ex = 'ALL';
  devPayoutSeg_('devPayoutExSeg', [['ALL', 'Все'], ...exs.map(e => [e, e])], DEV_PAY.ex, 'ex');

  const ofEx = picked.filter(x => DEV_PAY.ex === 'ALL' || x.ex === DEV_PAY.ex);
  const list = isDay ? ofEx : payAggregate_(ofEx);
  const box = document.getElementById('devPayoutTable');
  if (!box) return;
  if (!list.length) {
    box.innerHTML = `<div class="stats-table-wrap"><div class="dev-urgent-empty">Нет замеров ${isDay ? 'за этот день' : 'за этот период'}.</div></div>`;
    return;
  }
  // Группы: площадка + сеть, по алфавиту.
  const groups = {};
  for (const x of list) (groups[x.ex + '\u0000' + x.net] = groups[x.ex + '\u0000' + x.net] || []).push(x);
  const html = Object.keys(groups).sort().map(k => {
    const [ex, net] = k.split('\u0000');
    const name = net && net !== '-' ? `${ex} · ${net}` : ex;
    return `<div class="dev-branch-sub pay-grp"><span class="dev-branch-dot" style="background:${payDot_(ex)}"></span>${chanEsc_(name)}</div>` +
      `<div class="stats-table-wrap">${devPayoutGrid_(groups[k])}</div>`;
  }).join('');
  const nMeas = list.reduce((a, x) => a + x.n, 0);
  box.innerHTML = html +
    `<div class="pay-legend"><span class="pay-g">больше ${PAY_GREEN}%</span><span class="pay-y">${PAY_YELLOW}–${PAY_GREEN}%</span><span class="pay-r">ниже ${PAY_YELLOW}%</span></div>` +
    `<div class="anal-draw-note">${isDay
      ? `Комбинаций: ${list.length}, замеров за день: ${nMeas}.`
      : `Период: ${dmy(span.from)}–${dmy(span.to)}, дней с замерами: ${span.n}. Комбинаций: ${list.length}, замеров: ${nMeas}.`}</div>`;
}

function devPayoutBind_() {
  const card = document.getElementById('devPayoutCard');
  if (!card || card.dataset.bound) return;
  card.dataset.bound = '1';
  card.addEventListener('click', e => {
    const b = e.target.closest('#devPayoutFilters button');
    if (!b) return;
    if (b.dataset.per != null) DEV_PAY.per = b.dataset.per === 'day' ? 'day' : +b.dataset.per;
    if (b.dataset.day != null) DEV_PAY.day = b.dataset.day;
    if (b.dataset.ex != null) DEV_PAY.ex = b.dataset.ex;
    if (tg) tg.HapticFeedback?.selectionChanged();
    devPayoutDraw_();
  });
}

async function devRenderPayouts_() {
  const card = document.getElementById('devPayoutCard');
  if (!card) return;
  devPayoutBind_();
  DEV_PAY.rows = payParse_(await fetchPayoutsDaily_());
  card.style.display = 'block';
  if (!DEV_PAY.rows.length) {
    document.getElementById('devPayoutFilters').style.display = 'none';
    document.getElementById('devPayoutTable').innerHTML =
      '<div class="stats-table-wrap"><div class="dev-urgent-empty">Нет данных: лист PAYOUTS_DAILY пуст или недоступен.</div></div>';
    return;
  }
  document.getElementById('devPayoutFilters').style.display = '';
  devPayoutDraw_();
}

// ===== ГРАФИК ЗАБЛОКИРОВАННЫХ СИГНАЛОВ =====
// Сводка по фильтрам отвечает «сколько и на сколько», но не показывает, КОГДА
// блокировки случались и как они накапливались. Здесь по дням: столбики - что
// отсеяно (зелёным - выигрышные, которые мы потеряли, красным - проигрышные,
// от которых уберегло), линия - накопленный результат пропущенного.
// Линия выше нуля значит, что блокировки в сумме спасали деньги.
const DEV_BCH = { code: 'ALL', chart: null };

function devBchCodes_(rows, idx, days) {
  const cutoff = days ? cutoffDk(days) : null;
  const by = {};
  for (let i = 1; i < rows.length; i++) {
    const s = devParseSignal(devNormalizeBlockedRow(rows[i]));
    if (!s || (cutoff && s.dk < cutoff)) continue;
    const code = devBlkCode_(String(rows[i][idx] || '')) || '?';
    by[code] = (by[code] || 0) + 1;
  }
  return Object.entries(by).sort((a, b) => b[1] - a[1]).map(([code, n]) => ({ code, n }));
}

function devBchSeries_(rows, idx, days, code) {
  const cutoff = days ? cutoffDk(days) : null;
  const per = {};
  for (let i = 1; i < rows.length; i++) {
    const raw = rows[i];
    const s = devParseSignal(devNormalizeBlockedRow(raw));
    if (!s || (cutoff && s.dk < cutoff)) continue;
    if (code !== 'ALL' && (devBlkCode_(String(raw[idx] || '')) || '?') !== code) continue;
    const d = (per[s.dk] = per[s.dk] || { w: 0, l: 0, pnl: 0 });
    if (s.res === 'WIN') d.w++; else if (s.res === 'LOSE') d.l++;
    d.pnl += devPnlSig(s, 'PRO');
  }
  const keys = Object.keys(per).sort();
  if (!keys.length) return null;

  // Сплошной ряд дат: пропуск дня сдвинул бы столбики по оси.
  const toDate = dk => { const [y, m, d] = dk.split('-').map(Number); return new Date(y, m - 1, d); };
  const days_ = [];
  for (let t = toDate(keys[0]); t <= toDate(keys[keys.length - 1]); t.setDate(t.getDate() + 1)) {
    days_.push(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`);
  }
  const labels = [], wins = [], losses = [], cum = [];
  let acc = 0, totW = 0, totL = 0;
  for (const dk of days_) {
    const d = per[dk] || { w: 0, l: 0, pnl: 0 };
    labels.push(`${dk.slice(8, 10)}.${dk.slice(5, 7)}`);
    wins.push(d.w); losses.push(d.l);
    // Знак как в сводке: «сэкономил» - это минус потерянного блокировками.
    acc += -d.pnl;
    cum.push(Math.round(acc));
    totW += d.w; totL += d.l;
  }
  return { labels, wins, losses, cum, totW, totL, saved: acc };
}

function devRenderBlockedChart(rows, idx, days) {
  const host = document.getElementById('devBchCard');
  if (!host) return false;
  const codes = devBchCodes_(rows, idx, days);
  if (!codes.length) return false;
  if (DEV_BCH.code !== 'ALL' && !codes.some(c => c.code === DEV_BCH.code)) DEV_BCH.code = 'ALL';

  const chips = document.getElementById('devBchChips');
  if (chips) {
    const all = codes.reduce((a, c) => a + c.n, 0);
    chips.innerHTML = [{ code: 'ALL', n: all }].concat(codes).map(c =>
      `<button class="dev-bch-chip${c.code === DEV_BCH.code ? ' active' : ''}" data-bch="${c.code}">${c.code === 'ALL' ? t('bch.all') : c.code}<span class="dev-bch-n">${c.n}</span></button>`).join('');
  }

  const d = devBchSeries_(rows, idx, days, DEV_BCH.code);
  const note = document.getElementById('devBchNote');
  if (!d) { if (note) note.textContent = t('bch.empty'); return true; }
  if (note) {
    const sign = d.saved >= 0 ? '+' : '';
    note.innerHTML = `${t('bch.missed')} <b class="wr-green">${d.totW}</b> · ${t('bch.avoided')} <b class="wr-red">${d.totL}</b> · ` +
      `${t('bch.result')} <b style="color:${d.saved >= 0 ? '#4EFFA0' : '#FF5272'}">${sign}${Math.round(d.saved).toLocaleString('ru-RU')} USDT</b>`;
  }

  if (typeof Chart === 'undefined') return true;
  try { DEV_BCH.chart?.destroy(); } catch (e) { /* уже уничтожен */ }
  const ctx = document.getElementById('devBchChart')?.getContext('2d');
  if (!ctx) return true;

  DEV_BCH.chart = new Chart(ctx, {
    data: {
      labels: d.labels,
      datasets: [
        { type: 'bar', label: t('bch.win'), data: d.wins, backgroundColor: 'rgba(78,255,160,0.55)', stack: 'b', order: 2, yAxisID: 'y' },
        { type: 'bar', label: t('bch.lose'), data: d.losses, backgroundColor: 'rgba(255,82,114,0.55)', stack: 'b', order: 2, yAxisID: 'y' },
        { type: 'line', label: t('bch.cum'), data: d.cum, borderColor: '#FFD166', borderWidth: 2, pointRadius: 0, tension: 0.3, order: 1, yAxisID: 'y1' },
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: true, labels: { color: '#7B84B0', boxWidth: 10, boxHeight: 10, font: { size: 9 } } },
        tooltip: { callbacks: { label: c => c.dataset.type === 'line'
          ? `${c.dataset.label}: ${c.parsed.y >= 0 ? '+' : ''}${c.parsed.y} USDT`
          : `${c.dataset.label}: ${c.parsed.y}` } }
      },
      scales: {
        x: { stacked: true, ticks: { color: '#7B84B0', maxTicksLimit: 8, maxRotation: 0, font: { size: 9 } }, grid: { display: false } },
        y: { stacked: true, beginAtZero: true, ticks: { color: '#7B84B0', font: { size: 10 }, precision: 0 }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y1: { position: 'right', ticks: { color: '#FFD166', font: { size: 9 } }, grid: { display: false } },
      }
    }
  });
  return true;
}

// ===== ЗАМОК НА DEV-РАЗДЕЛ =====
// Владелец входит молча: его Telegram ID уже проверяется isDevAdmin(), пароль
// ему вводить не надо. Пароль - запасной вход для случаев, когда ID недоступен:
// открыли в браузере, с другого аккаунта или устройства.
//
// Честно о границах: это статическая страница, весь её код открыт. Замок прячет
// раздел от посторонних глаз, но не защищает данные от того, кто откроет
// исходник или консоль. Настоящая защита требует сервера, который отдавал бы
// DEV-данные только после проверки подписи Telegram.
//
// В коде лежит не пароль, а его SHA-256: случайный взгляд в исходник пароля не
// выдаёт. Сменить пароль:
//   node -e "console.log(require('crypto').createHash('sha256').update('НОВЫЙ','utf8').digest('hex'))"
// и подставить результат сюда. Старые разблокировки при этом перестают
// действовать - ключ в localStorage сверяется с этим же хешем.
const DEV_GATE_HASH = '60b4056b0ef4c159703068a2a354f0ac3cfa545991216b21710b212714f934f3';
const DEV_GATE_KEY = 'fp_dev_gate';

function devGateUnlocked() {
  if (isDevAdmin()) return true;
  try { return localStorage.getItem(DEV_GATE_KEY) === DEV_GATE_HASH; } catch (e) { return false; }
}

async function devGateHash_(text) {
  // crypto.subtle есть только в защищённом контексте (https и localhost).
  // Если его нет - замок остаётся закрытым, а не открывается «на всякий случай».
  if (!(window.crypto && crypto.subtle)) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Кнопка раздела видна только разблокировавшим: прятать её - и есть смысл замка.
function devGateApply() {
  for (const id of ['devEntryBtn', 'weeklyEntryBtn']) {
    const btn = document.getElementById(id);
    if (btn) btn.style.display = devGateUnlocked() ? '' : 'none';
  }
}

function devGateClose() {
  const ov = document.getElementById('devGateOverlay');
  if (ov) ov.remove();
}

function devGateOpen() {
  if (document.getElementById('devGateOverlay')) return;
  const ov = document.createElement('div');
  ov.className = 'dev-gate-ov';
  ov.id = 'devGateOverlay';
  ov.innerHTML = `
    <div class="dev-gate-box">
      <div class="dev-gate-title">${t('gate.title')}</div>
      <p class="dev-gate-note">${t('gate.note')}</p>
      <input type="password" id="devGateInput" class="dev-gate-input" autocomplete="off" inputmode="text" placeholder="${t('gate.ph')}">
      <div class="dev-gate-err" id="devGateErr"></div>
      <div class="dev-gate-btns">
        <button class="dev-gate-cancel" onclick="devGateClose()">${t('gate.cancel')}</button>
        <button class="dev-gate-ok" onclick="devGateSubmit()">${t('gate.ok')}</button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const inp = document.getElementById('devGateInput');
  inp?.focus();
  inp?.addEventListener('keydown', e => { if (e.key === 'Enter') devGateSubmit(); });
}

async function devGateSubmit() {
  const inp = document.getElementById('devGateInput');
  const err = document.getElementById('devGateErr');
  if (!inp) return;
  const h = await devGateHash_(inp.value || '');
  if (h && h === DEV_GATE_HASH) {
    try { localStorage.setItem(DEV_GATE_KEY, DEV_GATE_HASH); } catch (e) {}
    devGateClose();
    devGateApply();
    if (tg) tg.HapticFeedback?.notificationOccurred?.('success');
    navigate('stats-l30d-dev');
    return;
  }
  if (err) err.textContent = h === null ? t('gate.nocrypto') : t('gate.wrong');
  inp.value = '';
  inp.focus();
  if (tg) tg.HapticFeedback?.notificationOccurred?.('error');
}

// Запасной вход, когда кнопка скрыта: пять быстрых касаний по заголовку
// «Статистика» на одноимённой странице открывают ввод пароля.
function devGateTapHook(el) {
  if (!el || el.dataset.gateWired) return;
  el.dataset.gateWired = '1';
  let taps = 0, last = 0;
  el.addEventListener('click', () => {
    const now = Date.now();
    taps = (now - last < 600) ? taps + 1 : 1;
    last = now;
    if (taps >= 5) { taps = 0; if (!devGateUnlocked()) devGateOpen(); }
  });
}

// ===== ОТМЕТКИ "ИСПРАВЛЕНО" (localStorage этого устройства) =====
const DEV_DISMISS_KEY = 'fp_dev_dismissed';
const DEV_DISMISS_MIN_SAMPLE = 8; // сколько свежих (после отметки) решённых сигналов нужно для вывода о регрессии

function devGetDismissed() {
  try { return JSON.parse(localStorage.getItem(DEV_DISMISS_KEY) || '{}'); } catch (e) { return {}; }
}
function devSetDismissed(map) {
  try { localStorage.setItem(DEV_DISMISS_KEY, JSON.stringify(map)); } catch (e) {}
}
function devTodayDk() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// WR ТОЛЬКО по сигналам после даты отметки — это и есть проверка "а что показывает
// отработка начиная с завтра", без учёта старых (уже исправленных) данных.
function devFreshWrSince(sigs, pair, ind, dir, sinceDk) {
  let w = 0, l = 0;
  for (const s of sigs) {
    if (s.pair !== pair || s.ind !== ind || s.dir !== dir) continue;
    if (s.dk <= sinceDk) continue;
    if (s.res === 'WIN') w++; else if (s.res === 'LOSE') l++;
  }
  return { w, l, decided: w + l, wr: devWrOf(w, l) };
}

let devLastSigs = null, devLastCombinedRaw = null;

function devMarkFixed(pair, ind, dir) {
  if (!isDevAdmin()) return; // защита и на случай прямого вызова из консоли не-админом
  const map = devGetDismissed();
  map[`${pair}|${ind}|${dir}`] = devTodayDk();
  devSetDismissed(map);
  if (tg) tg.HapticFeedback?.notificationOccurred?.('success');
  if (devLastSigs && devLastCombinedRaw) {
    devShowTable('devUrgentBlock', 'devUrgentCard', devBuildUrgentSection(devLastSigs, devLastCombinedRaw));
  }
}

// ===== СПИСОК "ТРЕБУЮТ ПЕРЕСМОТРА ПРЯМО СЕЙЧАС" (под основным графиком PNL DEV) =====
// Индикаторы стареют на новых рыночных уровнях — их нужно периодически пересобирать.
// Список = объединение двух сигналов тревоги (может пересекаться по одному индикатору):
//   🔴 критично — WR уже глубоко ниже безубытка при значимом объёме, действовать сейчас;
//   ⏳ на очереди — абсолютный WR ещё не критичен, но за последние 2 недели заметно просел
//      (та самая ранняя порча индикатора под новые рыночные уровни, до того как это
//      утонет в месячном агрегате).
// Отмеченные "исправлено" (владельцем) молчат, пока свежих сигналов мало; если после
// набора свежих данных WR снова ниже безубытка — пункт возвращается с пометкой "регрессия".
function devBuildUrgentSection(sigs, combinedRaw) {
  devLastSigs = sigs; devLastCombinedRaw = combinedRaw;

  const items = {};
  const getItem = (pair, ind, dir) => {
    const key = `${pair}|${ind}|${dir}`;
    if (!items[key]) items[key] = { pair, ind, dir, critical: false, reasons: [] };
    return items[key];
  };

  const cells = devInsightIndicatorCells(combinedRaw).filter(x => x.decided >= DEV_INSIGHT_MIN_SAMPLE && x.wr != null);
  cells.filter(x => x.wr < DEV_INSIGHT_CRITICAL_WR).forEach(x => {
    const it = getItem(x.pair, x.ind, x.dir);
    it.critical = true;
    it.reasons.push(`WR ${x.wr.toFixed(0)}% на ${x.decided} сигналах - глубоко ниже безубытка.`);
  });

  const TREND_DELTA = 15;
  devTrendCells(sigs).filter(x => x.delta <= -TREND_DELTA).forEach(x => {
    const it = getItem(x.pair, x.ind, x.dir);
    it.reasons.push(`WR упал с ${x.firstWr.toFixed(0)}% до ${x.secondWr.toFixed(0)}% за последние 2 недели - похоже, индикатор устарел под текущие уровни рынка.`);
  });

  const dismissed = devGetDismissed();
  const list = [];
  Object.values(items).forEach(it => {
    const key = `${it.pair}|${it.ind}|${it.dir}`;
    const dismissedAt = dismissed[key];
    if (dismissedAt) {
      const fresh = devFreshWrSince(sigs, it.pair, it.ind, it.dir, dismissedAt);
      if (fresh.decided < DEV_DISMISS_MIN_SAMPLE) return;       // ждём свежих данных после отметки — молчим
      if (fresh.wr == null || fresh.wr >= WR_BREAKEVEN) return; // фикс сработал — молчим
      it.regressed = true;
      it.dismissedAt = dismissedAt;
      it.freshWr = fresh.wr;
      it.freshDecided = fresh.decided;
    }
    list.push(it);
  });

  list.sort((a, b) => (b.critical - a.critical) || (a.pair + a.ind + a.dir).localeCompare(b.pair + b.ind + b.dir));

  if (!list.length) {
    return '<div class="dev-urgent-empty">Явных кандидатов на пересборку нет - все индикаторы либо стабильны, либо выборка ещё мала для вывода.</div>';
  }

  const admin = isDevAdmin();
  return list.map(x => {
    const label = `${x.pair} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'} ${x.ind}`;
    let verdict = x.critical ? 'срочно к пересмотру' : 'на очереди к пересмотру';
    let reasonText = x.reasons.join(' ');
    if (x.regressed) {
      verdict = 'регрессия после правки';
      reasonText = `Отмечено исправленным ${devFmtDk(x.dismissedAt)}, но свежие сигналы снова слабые: WR ${x.freshWr.toFixed(0)}% на ${x.freshDecided} сигналах после фикса.`;
    }
    const icon = x.regressed ? '⚠️' : (x.critical ? '🔴' : '⏳');
    const btn = admin
      ? `<button class="dev-urgent-fix-btn" onclick="devMarkFixed('${x.pair}','${x.ind}','${x.dir}')">✓ Исправлено</button>`
      : '';
    return `<div class="dev-urgent-item ${x.critical || x.regressed ? 'dev-urgent-critical' : ''}">
      <span class="dev-urgent-icon">${icon}</span>
      <div class="dev-urgent-text">
        <div class="dev-urgent-label">${label} - ${verdict}</div>
        <div class="dev-urgent-reason">${reasonText}</div>
        ${btn}
      </div>
    </div>`;
  }).join('');
}

// ===== ОКНА ВРЕМЕНИ: устойчиво проблемные и устойчиво сильные =====
// Срезы по времени на странице уже есть (WinRate по часам, тепловые карты),
// но каждый смотрит только в ОДНО окно истории и потому обманчив: слабый
// когда-то час мог давно выправиться, а свежая просадка - оказаться
// случайной на малой выборке.
//
// Здесь окно проверяется НА ЛЕСТНИЦЕ ГОРИЗОНТОВ (год / полгода / 3 месяца /
// 30 дней) и попадает в список, только если держится по одну сторону от
// безубытка на ВСЕХ горизонтах, где хватило выборки. Это и есть «на
// постоянной основе», а не разовый провал или разовая удача.
// Лестница подрезается под реальную глубину данных: если истории меньше
// года, горизонт 365 дней совпал бы с «всей историей» и был бы пустым
// дублем 180-дневного - такие ступени отбрасываются.
//
// Все горизонты считаются по ОДНОЙ популяции (ALLsignal + BLOCKEDsignal),
// разница только в глубине - иначе «сейчас» и «всегда» считались бы по
// разным наборам сигналов и сравнение было бы нечестным.
const DEV_STOP_HORIZONS = [365, 180, 90, 30];
// Минимум решённых сигналов на горизонт: для часа и для мелких клеток
// (день×час, 15 минут, фаза 4H). Горизонт с меньшей выборкой не считается
// ни за, ни против - он просто «нет данных».
const DEV_STOP_MIN_HOUR = { 365: 60, 180: 45, 90: 30, 30: 15 };
const DEV_STOP_MIN_CELL = { 365: 25, 180: 20, 90: 15, 30: 8 };
const DEV_STOP_MIN_HORIZONS = 3;   // на скольких ступенях нужны данные
// На самом длинном горизонте мало быть просто по нужную сторону безубытка:
// 55% против 55.6% при n=60 - это шум, а не повод останавливать торговлю.
// Требуем заметный отрыв именно на длинной дистанции; короткие горизонты
// проверяются по обычному безубытку.
const DEV_STOP_LONG_MARGIN = 3;    // процентных пунктов

// Пн=0..Вс=6 по ключу даты; null - дату разобрать не удалось.
function devDowIdx_(dk) {
  if (!dk) return null;
  const [y, m, d] = dk.split('-').map(Number);
  const raw = new Date(y, m - 1, d).getDay();  // 0=Вс
  return raw === 0 ? 6 : raw - 1;
}

// Летнее время в Варшаве: с последнего воскресенья марта по последнее
// воскресенье октября (правило ЕС). Нужно, чтобы перевести варшавское время
// таблицы в UTC - см. dev4hPhase_.
function isWarsawDst_(dk) {
  const [y, m, d] = dk.split('-').map(Number);
  // дата последнего воскресенья месяца
  const lastSunday = (year, month1) => {
    const last = new Date(Date.UTC(year, month1, 0));   // последний день месяца
    return last.getUTCDate() - last.getUTCDay();
  };
  if (m < 3 || m > 10) return false;
  if (m > 3 && m < 10) return true;
  return m === 3 ? d >= lastSunday(y, 3) : d < lastSunday(y, 10);
}

// Фаза внутри 4-часовой свечи. Границы 4H выровнены по UTC (00/04/08/12/16/20),
// а время в таблице - варшавское, которое дважды в год сдвигается на час.
// Без пересчёта в UTC один и тот же «час открытия 4H» летом и зимой попадал
// бы в разные клетки и паттерн размазался бы.
function dev4hPhase_(s) {
  if (s.hour == null || s.minute == null || !s.dk) return null;
  const off = isWarsawDst_(s.dk) ? 2 : 1;
  const utcHour = ((s.hour - off) % 24 + 24) % 24;
  const pos = (utcHour % 4) * 60 + s.minute;    // минут от открытия 4H-свечи
  if (pos < 15) return 'open';
  if (pos >= 225) return 'close';
  return null;                                   // середина свечи не интересна
}

// Сводка по ключу: победы, поражения и деньги (по ставкам PRO - как и
// остальные денежные цифры DEV-страницы).
function devStopAgg_(sigs, keyFn) {
  const m = {};
  for (const s of sigs) {
    if (s.res !== 'WIN' && s.res !== 'LOSE') continue;
    const k = keyFn(s);
    if (k == null) continue;
    if (!m[k]) m[k] = { w: 0, l: 0, pnl: 0 };
    if (s.res === 'WIN') m[k].w++; else m[k].l++;
    m[k].pnl += devPnlSig(s, 'PRO');
  }
  return m;
}

function devStopLevels_() {
  const DAY = [t('calc.days.mon'), t('calc.days.tue'), t('calc.days.wed'),
               t('calc.days.thu'), t('calc.days.fri'), t('calc.days.sat'), t('calc.days.sun')];
  const p2 = n => String(n).padStart(2, '0');
  return [
    {
      code: 'hour', kind: 'Час', min: DEV_STOP_MIN_HOUR,
      key: s => s.hour == null ? null : String(s.hour),
      hourOf: k => +k,
      label: k => `${p2(+k)}:00-${p2(+k)}:59`,
      reason: k => devTimeReason_({ hour: +k }),
      when: k => ({ hour: +k }),
    },
    {
      code: 'dowhour', kind: 'День+час', min: DEV_STOP_MIN_CELL,
      key: s => {
        const d = devDowIdx_(s.dk);
        return (d == null || s.hour == null) ? null : `${d}|${s.hour}`;
      },
      hourOf: k => +k.split('|')[1],
      label: k => { const [d, h] = k.split('|'); return `${DAY[+d]} ${p2(+h)}:00`; },
      reason: k => { const [d, h] = k.split('|'); return devTimeReason_({ hour: +h, dow: +d }); },
      when: k => { const [d, h] = k.split('|'); return { dow: +d, hour: +h }; },
    },
    {
      code: 'q15', kind: '15 мин', min: DEV_STOP_MIN_CELL,
      key: s => (s.hour == null || s.minute == null) ? null : `${s.hour}|${Math.floor(s.minute / 15)}`,
      hourOf: k => +k.split('|')[0],
      label: k => {
        const [h, q] = k.split('|'); const m0 = +q * 15;
        return `${p2(+h)}:${p2(m0)}-${p2(+h)}:${p2(m0 + 14)}`;
      },
      reason: k => { const [h, q] = k.split('|'); return devTimeReason_({ hour: +h, quarter: +q }); },
      when: k => { const [h, q] = k.split('|'); return { hour: +h, quarter: +q }; },
    },
    {
      // Фаза 4H считается по UTC, поэтому конкретного «часа» у неё нет -
      // из дедупликации по часам она исключена (hourOf возвращает null).
      code: 'h4', kind: '4H-свеча', min: DEV_STOP_MIN_CELL,
      key: dev4hPhase_,
      hourOf: () => null,
      label: k => k === 'open' ? 'Первые 15 мин 4H-свечи' : 'Последние 15 мин 4H-свечи',
      reason: k => k === 'open'
        ? 'открытие 4-часовой свечи (границы 00/04/08/12/16/20 UTC)'
        : 'закрытие 4-часовой свечи (границы 00/04/08/12/16/20 UTC)',
      when: k => ({ phase: k }),
    },
  ];
}

// Вероятное объяснение для окна - справочник «что происходит на рынке в это
// время по Варшаве». Это ГИПОТЕЗА, а не доказанная причина: совпадение по
// времени ничего не доказывает, но подсказывает, где искать объяснение.
function devTimeReason_({ hour, dow, quarter }) {
  const r = [];
  if (hour === 8)  r.push('предоткрытие Лондона');
  if (hour === 9)  r.push('открытие Лондона (09:00)');
  if (hour === 14) r.push('макро-данные США (14:30 - CPI, NFP)');
  if (hour === 15) r.push('открытие фондовой Америки (15:30)');
  if (hour === 16) r.push('первый час Америки, данные 16:00 (ISM и др.)');
  if (hour === 17) r.push('европейское закрытие');
  if (hour === 22) r.push('закрытие американской сессии (22:00)');
  if (hour === 23 || hour <= 3) r.push('азиатская сессия, тонкая ликвидность');
  if (dow === 0) r.push('начало недели, отработка выходного гэпа');
  if (dow === 4) r.push('конец недели, закрытие позиций');
  if (dow === 5 || dow === 6) r.push('выходные, тонкий рынок');
  if (quarter === 0) r.push('первые минуты часа');
  if (quarter === 3) r.push('закрытие часовой свечи');
  return r.join(' · ');
}

// Проверка «держится по одну сторону безубытка на всех горизонтах».
// mode: 'stop' - устойчиво хуже безубытка, 'good' - устойчиво лучше.
// per отсортирован от самого длинного горизонта к самому короткому.
function devWindowPasses_(mode, per) {
  if (mode === 'stop') {
    return per.every(p => p.wr < WR_BREAKEVEN)
        && per[0].wr <= WR_BREAKEVEN - DEV_STOP_LONG_MARGIN;
  }
  return per.every(p => p.wr >= WR_BREAKEVEN)
      && per[0].wr >= WR_BREAKEVEN + DEV_STOP_LONG_MARGIN;
}

// Считает окна один раз; фильтры потом работают уже по готовому списку,
// не пересчитывая сигналы заново на каждый клик.
function devComputeWindows_(allSigs, mode) {
  const dks = allSigs.map(s => s.dk).filter(Boolean).sort();
  if (!dks.length) return { error: 'Нет данных для анализа.' };
  const spanDays = Math.round((new Date(dks[dks.length - 1]) - new Date(dks[0])) / 86400000) + 1;
  const horizons = DEV_STOP_HORIZONS.filter(h => h === 30 || h < spanDays);
  if (horizons.length < DEV_STOP_MIN_HORIZONS) {
    return { error: `Истории пока мало (${spanDays} дн.) - для вывода об устойчивости нужно минимум ${DEV_STOP_MIN_HORIZONS} горизонта сравнения.` };
  }

  const slices = horizons.map(h => {
    const cutoff = cutoffDk(h);
    return { days: h, sigs: allSigs.filter(s => s.dk >= cutoff) };
  });

  const items = [];
  const markedHours = new Set();

  for (const lvl of devStopLevels_()) {
    const aggs = slices.map(sl => ({ days: sl.days, agg: devStopAgg_(sl.sigs, lvl.key) }));
    const shortest = aggs[aggs.length - 1];   // 30 дней - самый свежий срез

    const hits = [];
    for (const k of Object.keys(shortest.agg)) {
      const per = [];
      for (const { days, agg } of aggs) {
        const g = agg[k];
        const dec = g ? g.w + g.l : 0;
        if (dec < (lvl.min[days] || 0)) continue;      // нет данных на этой ступени
        per.push({ days, wr: g.w / dec * 100, dec, pnl: g.pnl });
      }
      if (per.length < DEV_STOP_MIN_HORIZONS) continue;
      if (!devWindowPasses_(mode, per)) continue;

      const hour = lvl.hourOf(k);
      // Час уже помечен целиком - его же клетки были бы повтором одной
      // и той же рекомендации.
      if (lvl.code !== 'hour' && hour != null && markedHours.has(hour)) continue;

      const recent = per.find(p => p.days === 30) || {};
      hits.push({
        code: lvl.code, kind: lvl.kind, hour,
        label: lvl.label(k), reason: lvl.reason(k),
        // структурированное время нужно календарю «Ближайшие зоны»:
        // по метке вроде «Пн 14:00» его пришлось бы разбирать обратно
        when: lvl.when(k),
        per, pnl30: recent.pnl || 0,
      });
    }

    if (lvl.code === 'hour') hits.forEach(h => markedHours.add(h.hour));
    items.push(...hits);
  }

  // Стоп-окна: сначала самые дорогие (наибольший минус). Сильные окна:
  // сначала самые прибыльные.
  items.sort((a, b) => mode === 'stop' ? a.pnl30 - b.pnl30 : b.pnl30 - a.pnl30);
  return { horizons, spanDays, items };
}

// ===== ФИЛЬТРЫ И ОТРИСОВКА =====
// Список бывает длинным (на боевых данных - два десятка окон), поэтому
// фильтры: уровень разбора, наличие рыночного объяснения и значимость
// по деньгам за 30 дней.
const DEV_WIN_STATE = {
  stop: { level: 'ALL', onlyWhy: false, minPnl: 0 },
  good: { level: 'ALL', onlyWhy: false, minPnl: 0 },
};
const devWinCache = { stop: null, good: null };

const DEV_WIN_UI = {
  stop: {
    blockId: 'devStopBlock', lvlId: 'devStopLvlSeg', whyId: 'devStopWhySeg', pnlId: 'devStopPnlSeg',
    icon: '⛔', cls: 'dev-urgent-critical', wrCls: 'wr-red',
    empty: h => `Устойчиво проблемных окон нет: ни одно окно не держится ниже безубытка на всех горизонтах (${h} дн.) - просадки не подтверждаются на длинной дистанции или выборки пока не хватает.`,
    head: (n, sum, h, span) => `Горизонты: <b>${h}</b> дн. (история - ${span} дн.). Найдено окон: <b>${n}</b>, за последние 30 дней они дали <b class="wr-red">${devFmtUsdt(sum)}</b>.`,
    none: 'Под фильтры ничего не подошло - ослабьте условия выше.',
  },
  good: {
    blockId: 'devGoodBlock', lvlId: 'devGoodLvlSeg', whyId: 'devGoodWhySeg', pnlId: 'devGoodPnlSeg',
    icon: '✅', cls: 'dev-good-item', wrCls: 'wr-green',
    empty: h => `Устойчиво сильных окон нет: ни одно окно не держится выше безубытка с запасом на всех горизонтах (${h} дн.) - либо результат неровный, либо выборки пока не хватает.`,
    head: (n, sum, h, span) => `Горизонты: <b>${h}</b> дн. (история - ${span} дн.). Найдено окон: <b>${n}</b>, за последние 30 дней они дали <b class="wr-green">${devFmtUsdt(sum)}</b>.`,
    none: 'Под фильтры ничего не подошло - ослабьте условия выше.',
  },
};

function devRenderWindows_(mode) {
  const ui = DEV_WIN_UI[mode];
  const el = document.getElementById(ui.blockId);
  const data = devWinCache[mode];
  if (!el || !data) return;

  if (data.error) { el.innerHTML = `<div class="dev-urgent-empty">${data.error}</div>`; return; }
  const hz = data.horizons.join(' / ');
  if (!data.items.length) { el.innerHTML = `<div class="dev-urgent-empty">${ui.empty(hz)}</div>`; return; }

  const f = DEV_WIN_STATE[mode];
  const shown = data.items.filter(x =>
    (f.level === 'ALL' || x.code === f.level) &&
    (!f.onlyWhy || !!x.reason) &&
    (!f.minPnl || Math.abs(x.pnl30) >= f.minPnl));

  const sum = shown.reduce((acc, x) => acc + x.pnl30, 0);
  const head = `<div class="dev-urgent-empty" style="margin-bottom:8px">${ui.head(shown.length, sum, hz, data.spanDays)}</div>`;
  if (!shown.length) {
    el.innerHTML = `<div class="dev-urgent-empty">${ui.none}</div>`;
    return;
  }

  el.innerHTML = head + shown.map(x => {
    const chain = x.per.map(p =>
      `<span class="dev-stop-h">${p.days}д: <b class="${ui.wrCls}">${p.wr.toFixed(0)}%</b> <i>n=${p.dec}</i></span>`).join('');
    const why = x.reason ? `<div class="dev-stop-why">Вероятно: ${x.reason}</div>` : '';
    return `<div class="dev-urgent-item ${ui.cls}">
      <span class="dev-urgent-icon">${ui.icon}</span>
      <div class="dev-urgent-text">
        <div class="dev-urgent-label">${x.label} <span class="dev-stop-scope">${x.kind}</span></div>
        <div class="dev-urgent-reason">${chain}<span class="dev-stop-h">за 30 дней <b class="${x.pnl30 >= 0 ? 'wr-green' : 'wr-red'}">${devFmtUsdt(x.pnl30)}</b></span></div>
        ${why}
      </div>
    </div>`;
  }).join('');
}

// Один обработчик на сегментный переключатель: подсвечивает выбранную
// кнопку и перерисовывает список из кэша, без пересчёта сигналов.
function devWinWireSeg_(mode, id, attr, apply) {
  const seg = document.getElementById(id);
  if (!seg || seg.dataset.wired) return;
  seg.dataset.wired = '1';
  seg.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn || !btn.dataset[attr]) return;
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
    apply(btn.dataset[attr]);
    if (tg) tg.HapticFeedback?.selectionChanged?.();
    devRenderWindows_(mode);
  });
}

function devInitWindowFilters_(mode) {
  const ui = DEV_WIN_UI[mode];
  const st = DEV_WIN_STATE[mode];
  devWinWireSeg_(mode, ui.lvlId, 'level', v => { st.level = v; });
  devWinWireSeg_(mode, ui.whyId, 'why',   v => { st.onlyWhy = v === '1'; });
  devWinWireSeg_(mode, ui.pnlId, 'pnl',   v => { st.minPnl = parseInt(v, 10) || 0; });
}

// Точка входа: считает оба списка и показывает карточки.
function devBuildWindowSections(allSigs) {
  for (const mode of ['stop', 'good']) {
    devWinCache[mode] = devComputeWindows_(allSigs, mode);
    devInitWindowFilters_(mode);
    devRenderWindows_(mode);
    const card = document.getElementById(mode === 'stop' ? 'devStopCard' : 'devGoodCard');
    if (card) card.style.display = 'block';
  }
}


// ===== БЛИЖАЙШИЕ ЗОНЫ: календарь дня по стоп- и рабочим окнам =====
// DEV-раздел отвечает на вопрос «что вообще выключить», но перед входом
// нужен другой ответ - «а сейчас-то можно?». Здесь те же самые окна
// (devComputeWindows_) разложены на сегодняшние сутки: что идёт прямо
// сейчас и что будет дальше.
// Время везде варшавское - в нём же лежат все исходные данные, поэтому
// у трейдера из другого часового пояса подсветка не поедет.
const ZONES = { stop: null, good: null, loaded: false, timer: null };

function zonesPad_(n) { return String(n).padStart(2, '0'); }

// Текущий момент по Варшаве. Правило перехода оценивается по UTC-дате -
// сами переходы EU происходят в 01:00 UTC, так что это точно.
function warsawNow_() {
  const now = new Date();
  const utcDk = `${now.getUTCFullYear()}-${zonesPad_(now.getUTCMonth() + 1)}-${zonesPad_(now.getUTCDate())}`;
  const off = isWarsawDst_(utcDk) ? 2 : 1;
  const w = new Date(now.getTime() + off * 3600000);
  return {
    hour: w.getUTCHours(), minute: w.getUTCMinutes(),
    dow: (w.getUTCDay() + 6) % 7,                 // Пн=0
    minOfDay: w.getUTCHours() * 60 + w.getUTCMinutes(),
    dk: `${w.getUTCFullYear()}-${zonesPad_(w.getUTCMonth() + 1)}-${zonesPad_(w.getUTCDate())}`,
    offset: off,
  };
}

// Сигналы для расчёта - те же два листа, что и в DEV-блоке.
async function zonesFetchSigs_() {
  const [allRows, blockedRows] = await Promise.all([fetchAllSignals(), fetchBlockedSignals()]);
  const blockedNorm = (blockedRows && blockedRows.length > 1)
    ? blockedRows.slice(1).map(devNormalizeBlockedRow) : [];
  const combined = (allRows && allRows.length ? allRows : []).concat(blockedNorm);
  return combined.map(devParseSignal).filter(Boolean);
}

// Раскладывает окно на конкретные отрезки СЕГОДНЯШНИХ суток (минуты от
// полуночи). Часовое окно - весь час; день+час - только если совпал день
// недели; 15 минут - своя четверть; фаза 4H - шесть отрезков по 15 минут,
// посчитанных из UTC-границ с поправкой на летнее время.
function zonesRangesOf_(item, now) {
  const w = item.when || {};
  if (w.phase) {
    const utcHours = w.phase === 'open' ? [0, 4, 8, 12, 16, 20] : [3, 7, 11, 15, 19, 23];
    return utcHours.map(uh => {
      const wh = (uh + now.offset) % 24;
      const start = wh * 60 + (w.phase === 'open' ? 0 : 45);
      return { start, end: start + 15 };
    });
  }
  if (w.dow != null) {
    if (w.dow !== now.dow) return [];
    return [{ start: w.hour * 60, end: w.hour * 60 + 60 }];
  }
  if (w.quarter != null) {
    const start = w.hour * 60 + w.quarter * 15;
    return [{ start, end: start + 15 }];
  }
  if (w.hour != null) return [{ start: w.hour * 60, end: w.hour * 60 + 60 }];
  return [];
}

// Все отрезки сегодняшнего дня из обоих списков, отсортированные по времени.
function zonesBuildDay_(now) {
  const raw = [];
  for (const [mode, items] of [['stop', ZONES.stop], ['good', ZONES.good]]) {
    const list = (items && items.items) || [];
    for (const it of list) {
      for (const r of zonesRangesOf_(it, now)) {
        raw.push({ mode, start: r.start, end: r.end, label: it.label, kind: it.kind, reason: it.reason, pnl30: it.pnl30 });
      }
    }
  }
  return zonesMergeRanges_(raw);
}

// Склеивает соседние и перекрывающиеся отрезки ОДНОГО типа в один.
// Без этого сутки распадались на пачку четвертей подряд («01:30-01:45» и
// «01:45-02:00» отдельными плашками), а совпавшие по времени окна разных
// уровней - например 15-минутное и фаза закрытия 4H на 17:45-18:00 -
// показывались дважды. Заодно чинится и «сейчас ... до»: раньше конец брался
// у первой четверти, хотя зона тянулась дальше.
function zonesMergeRanges_(ranges) {
  const out = [];
  for (const mode of ['stop', 'good']) {
    const list = ranges.filter(r => r.mode === mode)
      .sort((a, b) => a.start - b.start || a.end - b.end);
    let cur = null;
    for (const r of list) {
      if (cur && r.start <= cur.end) {          // касаются или перекрываются
        cur.end = Math.max(cur.end, r.end);
        cur.parts.push(r);
      } else {
        if (cur) out.push(cur);
        cur = { mode, start: r.start, end: r.end, parts: [r] };
      }
    }
    if (cur) out.push(cur);
  }
  // Имя склейки берём у самой широкой части - она и задаёт смысл окна.
  for (const m of out) {
    const widest = m.parts.slice().sort((a, b) => (b.end - b.start) - (a.end - a.start))[0];
    m.kind = widest.kind;
    m.reason = widest.reason;
    m.label = m.parts.length === 1
      ? widest.label
      : `${zonesFmtMin_(m.start)}-${zonesFmtMin_(m.end)}`;
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

function zonesFmtMin_(m) {
  const mm = ((m % 1440) + 1440) % 1440;
  return `${zonesPad_(Math.floor(mm / 60))}:${zonesPad_(mm % 60)}`;
}
function zonesFmtLeft_(mins) {
  if (mins < 60) return `через ${mins} мин`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? `через ${h} ч ${m} мин` : `через ${h} ч`;
}

const ZONE_DAYS = ['понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу', 'воскресенье'];

function zonesRenderStatus_(ranges, now) {
  const el = document.getElementById('zonesStatus');
  if (!el) return;

  const cur = ranges.filter(r => now.minOfDay >= r.start && now.minOfDay < r.end);
  const curStop = cur.find(r => r.mode === 'stop');
  const curGood = cur.find(r => r.mode === 'good');

  let nowCls = 'zone-now-neutral', nowTitle = 'Нейтральное время', nowSub = 'Ни стоп-, ни рабочих окон прямо сейчас нет.';
  if (curStop) {
    nowCls = 'zone-now-stop'; nowTitle = 'Стоп-зона';
    nowSub = `${curStop.label} - до ${zonesFmtMin_(curStop.end)}. Лучше пропустить или снизить объём.`;
  } else if (curGood) {
    nowCls = 'zone-now-good'; nowTitle = 'Рабочая зона';
    nowSub = `${curGood.label} - до ${zonesFmtMin_(curGood.end)}. Окно, которое стабильно вывозит.`;
  }

  // Ближайшие впереди - по одной каждого типа, чтобы было видно и «когда
  // прекратить», и «когда снова можно».
  const ahead = ranges.filter(r => r.start > now.minOfDay);
  const nextStop = ahead.find(r => r.mode === 'stop');
  const nextGood = ahead.find(r => r.mode === 'good');
  const nextHtml = (r, cls, word) => r
    ? `<div class="zone-next ${cls}"><b>${word}</b> ${r.label} · ${zonesFmtMin_(r.start)} <span>${zonesFmtLeft_(r.start - now.minOfDay)}</span></div>`
    : `<div class="zone-next zone-next-none">${word} сегодня больше нет</div>`;

  el.innerHTML = `
    <div class="zone-now-card ${nowCls}">
      <div class="zone-now-time">${zonesPad_(now.hour)}:${zonesPad_(now.minute)}</div>
      <div class="zone-now-body">
        <div class="zone-now-title">${nowTitle}</div>
        <div class="zone-now-sub">${nowSub}</div>
      </div>
    </div>
    ${nextHtml(nextStop, 'zone-next-stop', 'Стоп-зона:')}
    ${nextHtml(nextGood, 'zone-next-good', 'Рабочая зона:')}`;
}

function zonesRenderCalendar_(ranges, now) {
  const el = document.getElementById('zonesCalendar');
  if (!el) return;

  let html = '';
  for (let h = 0; h < 24; h++) {
    const hStart = h * 60, hEnd = hStart + 60;
    const segs = ranges.filter(r => r.end > hStart && r.start < hEnd);
    const isNow = now.hour === h;
    const past = h < now.hour;

    // Широкие отрезки рисуем первыми, узкие поверх: иначе часовое окно
    // закрасило бы 15-минутное внутри себя, и было бы не видно, что
    // четверть часа ведёт себя иначе, чем час целиком.
    const bars = segs.slice()
      .sort((a, b) => (b.end - b.start) - (a.end - a.start))
      .map(r => {
        const a = Math.max(r.start, hStart), b = Math.min(r.end, hEnd);
        const left = (a - hStart) / 60 * 100, width = (b - a) / 60 * 100;
        // Подпись внутри плашки. Ставим её только в том часе, где отрезок
        // начинается, иначе склейка через границу часа подписалась бы дважды.
        // На узкой плашке полный диапазон не помещается - оставляем начало.
        let txt = '';
        if (r.start >= hStart) {
          const full = r.start <= hStart && r.end >= hEnd;
          txt = full ? r.kind
              : width >= 40 ? `${zonesFmtMin_(r.start)}-${zonesFmtMin_(r.end)}`
              : width >= 20 ? zonesFmtMin_(r.start) : '';
        }
        return `<div class="zone-seg zone-seg-${r.mode}" style="left:${left}%;width:${width}%"><span>${txt}</span></div>`;
      }).join('');

    const nowMark = isNow
      ? `<div class="zone-mark" style="left:${now.minute / 60 * 100}%"></div>` : '';

    html += `<div class="zone-row ${isNow ? 'zone-row-now' : ''} ${past ? 'zone-row-past' : ''}">
      <div class="zone-h">${zonesPad_(h)}</div>
      <div class="zone-bar">${bars}${nowMark}</div>
    </div>`;
  }
  el.innerHTML = html;
}

function zonesRender_() {
  const now = warsawNow_();
  const head = document.getElementById('zonesHead');
  if (head) {
    head.textContent = `Сегодня, ${ZONE_DAYS[now.dow]} · время варшавское (UTC+${now.offset})`;
  }
  const ranges = zonesBuildDay_(now);
  zonesRenderStatus_(ranges, now);
  zonesRenderCalendar_(ranges, now);

  const legend = document.getElementById('zonesEmpty');
  if (legend) {
    legend.style.display = ranges.length ? 'none' : 'block';
  }
}

async function renderZones() {
  const status = document.getElementById('zonesStatus');
  if (!ZONES.loaded) {
    if (status) status.innerHTML = '<div class="signals-loading">Загрузка...</div>';
    try {
      const sigs = await zonesFetchSigs_();
      ZONES.stop = devComputeWindows_(sigs, 'stop');
      ZONES.good = devComputeWindows_(sigs, 'good');
      ZONES.loaded = true;
    } catch (e) {
      console.log('Zones error:', e);
      if (status) status.innerHTML = '<div class="signals-empty">Не удалось загрузить данные</div>';
      return;
    }
  }
  zonesRender_();

  // Пока страница открыта, подсветка «сейчас» должна ехать сама.
  if (ZONES.timer) clearInterval(ZONES.timer);
  ZONES.timer = setInterval(() => {
    if (currentPage === 'zones') zonesRender_(); else { clearInterval(ZONES.timer); ZONES.timer = null; }
  }, 30000);
}

// ===== СПИСОК "СТОИТ РАСШИРИТЬ" (под чек-листом "требуют пересмотра") =====
// Обратная сторона урчент-списка: доказанно сильные индикаторы (WR ≥ WR_GREEN на значимой
// выборке), которые сейчас недоиспользуются — двух типов:
//   💡 «пробел» — сильный на одной паре (напр. BTC ↑ UP v.6000), но ни разу за 30 дней
//      не встречался в этом же направлении на второй паре — кандидат на добавление туда;
//   🌙 «замолчал» — доказанно сильный, но последний сигнал был больше DEV_OPP_SILENT_HOURS
//      часов назад — стоит проверить, почему индикатор перестал присылать сигналы.
const DEV_OPP_MIN_SAMPLE = 10;
const DEV_OPP_SILENT_HOURS = 48;

function devLastSignalMoment(sigs, pair, ind, dir) {
  let last = null;
  for (const s of sigs) {
    if (s.pair !== pair || s.ind !== ind || s.dir !== dir) continue;
    const [y, mo, d] = s.dk.split('-').map(Number);
    const t = new Date(y, mo - 1, d, s.hour || 0, s.minute || 0).getTime();
    if (last === null || t > last) last = t;
  }
  return last;
}

// Отметки "Учтено" для возможностей: снуз на DEV_OPP_SNOOZE_DAYS дней.
// Если после снуза возможность всё ещё в данных (пробел не закрыт / индикатор
// так и молчит) - пункт возвращается в список сам.
const DEV_OPP_DISMISS_KEY = 'fp_dev_opp_dismissed';
const DEV_OPP_SNOOZE_DAYS = 7;
function devGetOppDismissed() { try { return JSON.parse(localStorage.getItem(DEV_OPP_DISMISS_KEY) || '{}'); } catch (e) { return {}; } }
function devSetOppDismissed(map) { try { localStorage.setItem(DEV_OPP_DISMISS_KEY, JSON.stringify(map)); } catch (e) {} }

function devMarkOppDone(type, pair, ind, dir) {
  if (!isDevAdmin()) return;
  const map = devGetOppDismissed();
  map[`${type}|${pair}|${ind}|${dir}`] = devTodayDk();
  devSetOppDismissed(map);
  if (tg) tg.HapticFeedback?.notificationOccurred?.('success');
  if (devLastSigs && devLastCombinedRaw) {
    devShowTable('devOpportunityBlock', 'devOpportunityCard', devBuildOpportunitySection(devLastSigs, devLastCombinedRaw));
  }
}

function devBuildOpportunitySection(sigs, combinedRaw) {
  const totalsByPair = {
    ETH: aggregateByIndicator(combinedRaw, COL_INDICATOR, 30, 'ETH'),
    BTC: aggregateByIndicator(combinedRaw, COL_INDICATOR, 30, 'BTC'),
  };
  const strong = devInsightIndicatorCells(combinedRaw)
    .filter(x => x.ind !== '-' && x.decided >= DEV_OPP_MIN_SAMPLE && x.wr != null && x.wr >= WR_GREEN);

  const now = Date.now();
  const items = [];
  strong.forEach(x => {
    const otherPair = x.pair === 'ETH' ? 'BTC' : 'ETH';
    const otherCell = totalsByPair[otherPair].find(c => c.ind === x.ind);
    const otherTotal = otherCell ? (x.dir === 'UP' ? otherCell.upT : otherCell.dnT) : 0;
    if (otherTotal === 0) {
      items.push({ type: 'gap', pair: x.pair, otherPair, ind: x.ind, dir: x.dir, wr: x.wr, decided: x.decided });
    }
    const lastMs = devLastSignalMoment(sigs, x.pair, x.ind, x.dir);
    if (lastMs != null && (now - lastMs) / 3600000 >= DEV_OPP_SILENT_HOURS) {
      items.push({ type: 'silent', pair: x.pair, ind: x.ind, dir: x.dir, wr: x.wr, decided: x.decided, lastMs });
    }
  });

  // отметки "Учтено": прячем на время снуза, после - возвращаем, если не решено
  const dismissed = devGetOppDismissed();
  const todayMs = new Date(devTodayDk()).getTime();
  let snoozed = 0;
  const visible = items.filter(x => {
    const dk = dismissed[`${x.type}|${x.pair}|${x.ind}|${x.dir}`];
    if (!dk) return true;
    const days = (todayMs - new Date(dk).getTime()) / 86400000;
    if (days < DEV_OPP_SNOOZE_DAYS) { snoozed++; return false; }
    return true;
  });

  const snoozedNote = snoozed
    ? `<div class="dev-urgent-empty">Отмечено учтёнными: ${snoozed} - вернутся через ${DEV_OPP_SNOOZE_DAYS} дн., если не решены.</div>`
    : '';

  if (!visible.length) {
    return snoozedNote || '<div class="dev-urgent-empty">Явных возможностей для расширения нет - сильные индикаторы уже используются на обеих парах и приходят регулярно.</div>';
  }

  visible.sort((a, b) => b.wr - a.wr);
  const admin = isDevAdmin();

  return visible.map(x => {
    const label = `${x.pair} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'} ${x.ind}`;
    let title, reason, icon;
    if (x.type === 'gap') {
      icon = '💡';
      const dirLabel = x.dir === 'UP' ? '↑ UP' : '↓ DOWN';
      title = `${label} - стоит добавить на ${x.otherPair}`;
      reason = `WR ${x.wr.toFixed(0)}% на ${x.decided} сигналах на ${x.pair}, но на ${x.otherPair} ${dirLabel} этого индикатора не было ни разу за 30 дней.`;
    } else {
      icon = '🌙';
      const hrsAgo = Math.floor((now - x.lastMs) / 3600000);
      const lastDate = new Date(x.lastMs);
      const dk = `${lastDate.getFullYear()}-${String(lastDate.getMonth() + 1).padStart(2, '0')}-${String(lastDate.getDate()).padStart(2, '0')}`;
      title = `${label} - давно не приходил`;
      reason = `WR ${x.wr.toFixed(0)}% на ${x.decided} сигналах за 30 дней, но последний сигнал был ${devFmtDk(dk)} (${hrsAgo} ч назад) - стоит проверить, почему индикатор замолчал.`;
    }
    const btn = admin
      ? `<button class="dev-urgent-fix-btn" onclick="devMarkOppDone('${x.type}','${x.pair}','${x.ind}','${x.dir}')">✓ Учтено</button>`
      : '';
    return `<div class="dev-urgent-item dev-opportunity-item">
      <span class="dev-urgent-icon">${icon}</span>
      <div class="dev-urgent-text">
        <div class="dev-urgent-label">${title}</div>
        <div class="dev-urgent-reason">${reason}</div>
        ${btn}
      </div>
    </div>`;
  }).join('') + snoozedNote;
}

// ===== 2. BLOCKED vs ИСПОЛНЕННЫЕ: кому отдавать приоритет на вход в лимит 5 окон =====
// Лимит "5 одновременных входов в 10-минутное окно" — ограничение биржи, его не обойти.
// Но какой сигнал из нескольких претендентов займёт свободный слот — решается приоритетом,
// и вот это уже управляемо. Если у индикатора WR среди заблокированных сигналов заметно
// выше, чем у того, что реально пропускается в отработку, — это кандидат на повышение приоритета.
const DEV_BLOCKED_MIN_SAMPLE = 10;

function devBlockedVsExecuted(sigs) {
  const agg = { exec: { w: 0, l: 0 }, blocked: { w: 0, l: 0 } };
  const byCell = {};
  for (const s of sigs) {
    if (s.pair !== 'ETH' && s.pair !== 'BTC') continue;
    if (s.res !== 'WIN' && s.res !== 'LOSE') continue;
    const bucket = s.isBlocked ? 'blocked' : 'exec';
    agg[bucket][s.res === 'WIN' ? 'w' : 'l']++;

    if (s.ind === '-' || devIsDisabledConfig(s.pair, s.ind, s.dir)) continue;
    const key = `${s.pair}|${s.ind}|${s.dir}`;
    if (!byCell[key]) byCell[key] = { pair: s.pair, ind: s.ind, dir: s.dir, exec: { w: 0, l: 0 }, blocked: { w: 0, l: 0 } };
    byCell[key][bucket][s.res === 'WIN' ? 'w' : 'l']++;
  }
  return { agg, byCell };
}

function devBuildBlockedSection(sigs) {
  const { agg, byCell } = devBlockedVsExecuted(sigs);
  const execWr = devWrOf(agg.exec.w, agg.exec.l);
  const blockedWr = devWrOf(agg.blocked.w, agg.blocked.l);
  const execDec = agg.exec.w + agg.exec.l, blockedDec = agg.blocked.w + agg.blocked.l;

  const blocks = [];
  if (execDec > 0 || blockedDec > 0) {
    blocks.push(devInsightBlock('', '📊 Общая картина',
      [`Исполнено: WR <b>${execWr != null ? execWr.toFixed(1) + '%' : '-'}</b> на <b>${execDec}</b> сигналах. Заблокировано (лимит 5 окон и другие фильтры): WR <b>${blockedWr != null ? blockedWr.toFixed(1) + '%' : '-'}</b> на <b>${blockedDec}</b> сигналах.`]));
  }

  const candidates = [];
  for (const key in byCell) {
    const c = byCell[key];
    const bDec = c.blocked.w + c.blocked.l, eDec = c.exec.w + c.exec.l;
    if (bDec < DEV_BLOCKED_MIN_SAMPLE || eDec < DEV_BLOCKED_MIN_SAMPLE) continue;
    const bWr = devWrOf(c.blocked.w, c.blocked.l), eWr = devWrOf(c.exec.w, c.exec.l);
    candidates.push({ ...c, bWr, eWr, bDec, eDec, delta: bWr - eWr });
  }

  const upgrade = candidates.filter(x => x.delta >= 10).sort((a, b) => b.delta - a.delta);
  const downgrade = candidates.filter(x => x.delta <= -10).sort((a, b) => a.delta - b.delta);

  upgrade.slice(0, 4).forEach(x => {
    blocks.push(devInsightBlock('dev-insight-good', `⬆️ Повысить приоритет: ${x.pair} ${x.ind} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'}`,
      [`В заблокированных WR <b>${x.bWr.toFixed(0)}%</b> (n=${x.bDec}) - выше, чем у исполненных <b>${x.eWr.toFixed(0)}%</b> (n=${x.eDec}). Этот индикатор чаще проигрывает борьбу за слот более слабым сигналам - стоит дать ему приоритет при занятости 5 окон.`]));
  });
  downgrade.slice(0, 4).forEach(x => {
    blocks.push(devInsightBlock('', `⬇️ Приоритет оправдан: ${x.pair} ${x.ind} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'}`,
      [`В заблокированных WR <b>${x.bWr.toFixed(0)}%</b> (n=${x.bDec}) - ниже исполненных <b>${x.eWr.toFixed(0)}%</b> (n=${x.eDec}). Здесь фильтр случайно отсекает то, что и так хуже - менять приоритет не нужно.`]));
  });

  if (!upgrade.length && !downgrade.length) {
    blocks.push(devInsightBlock('', 'Явных кандидатов на смену приоритета нет',
      [`Либо выборка заблокированных сигналов слишком мала (нужно ≥ ${DEV_BLOCKED_MIN_SAMPLE} на срез), либо WR блокированных и исполненных сигналов близки друг к другу.`]));
  }
  return blocks.join('');
}

// ===== 3. КАЛИБРОВКА УВЕРЕННОСТИ: соответствует ли заявленный % реальному winrate =====
const DEV_CONF_MIN_SAMPLE = 10;
const DEV_CONF_GAP = 10; // расхождение декларируемой уверенности и реального WR, п.п., чтобы считать разбалансировкой

function devConfidenceBins(sigs) {
  const bins = {};
  for (const s of sigs) {
    if (s.conf == null || (s.res !== 'WIN' && s.res !== 'LOSE')) continue;
    const start = Math.floor(s.conf / 5) * 5;
    const key = `${start}-${start + 4}%`;
    if (!bins[key]) bins[key] = { key, start, w: 0, l: 0, declaredSum: 0, n: 0, pnl: 0 };
    bins[key].declaredSum += s.conf;
    bins[key].n++;
    // бакет смешивает ETH и BTC, поэтому PNL копим посигнально -
    // по агрегату (w, l) его уже не восстановить с разными ставками
    bins[key].pnl += devPnlSig(s, 'PRO');
    if (s.res === 'WIN') bins[key].w++; else bins[key].l++;
  }
  return Object.values(bins)
    .map(b => ({ ...b, decided: b.w + b.l, avgDeclared: b.declaredSum / b.n, realizedWr: devWrOf(b.w, b.l) }))
    .filter(b => b.decided >= DEV_CONF_MIN_SAMPLE)
    .sort((a, b) => a.start - b.start);
}

function devBuildConfidenceSection(sigs) {
  const bins = devConfidenceBins(sigs);
  if (!bins.length) {
    return devInsightBlock('', 'Недостаточно данных',
      [`В заявленных сигналах не нашлось процента уверенности в тексте сообщения (или сигналов на срез меньше ${DEV_CONF_MIN_SAMPLE}) - сравнить заявленное и реальное не получилось.`]);
  }

  const rows = bins.map(b => {
    const gap = b.realizedWr - b.avgDeclared;
    const cls = Math.abs(gap) >= DEV_CONF_GAP ? (gap < 0 ? 'wr-red' : 'wr-green') : '';
    return `<tr><td>${b.key}</td><td>${b.avgDeclared.toFixed(0)}%</td><td class="${cls}">${b.realizedWr.toFixed(0)}%</td><td class="${cls}">${gap >= 0 ? '+' : ''}${gap.toFixed(0)} п.п.</td><td>${b.decided}</td></tr>`;
  }).join('');
  const table = `<div class="stats-table-wrap"><table class="anal-table"><thead><tr><th>Заявлено</th><th>Ср. заявл.</th><th>Реальный WR</th><th>Разрыв</th><th>n</th></tr></thead><tbody>${rows}</tbody></table></div>`;

  const blocks = [devInsightBlock('', '🎯 Заявленная уверенность vs реальный WR по бакетам', [table])];

  const overconfident = bins.filter(b => b.avgDeclared - b.realizedWr >= DEV_CONF_GAP).sort((a, b) => (b.avgDeclared - b.realizedWr) - (a.avgDeclared - a.realizedWr));
  const underconfident = bins.filter(b => b.realizedWr - b.avgDeclared >= DEV_CONF_GAP).sort((a, b) => (b.realizedWr - b.avgDeclared) - (a.realizedWr - a.avgDeclared));

  if (overconfident.length) {
    const worst = overconfident[0];
    blocks.push(devInsightBlock('dev-insight-bad', `⚠️ Модель завышает уверенность в бакете ${worst.key}`,
      [`Заявлено в среднем <b>${worst.avgDeclared.toFixed(0)}%</b>, по факту WR <b>${worst.realizedWr.toFixed(0)}%</b> на ${worst.decided} сигналах - разрыв ${(worst.avgDeclared - worst.realizedWr).toFixed(0)} п.п. Доверять заявленному проценту в этом диапазоне не стоит.`]));
  }
  if (underconfident.length) {
    const best = underconfident[0];
    blocks.push(devInsightBlock('dev-insight-good', `👀 Модель занижает уверенность в бакете ${best.key}`,
      [`Заявлено в среднем <b>${best.avgDeclared.toFixed(0)}%</b>, по факту WR <b>${best.realizedWr.toFixed(0)}%</b> на ${best.decided} сигналах - на деле сигналы этого бакета сильнее, чем написано.`]));
  }
  return blocks.join('');
}

// ===== 5. СЕРИИ ПРОИГРЫШЕЙ: самая длинная просадка подряд по индикатору×направлению =====
const DEV_STREAK_MIN = 4; // от скольки проигрышей подряд считать это заметной серией

// resultType: 'LOSE' для просадок, 'WIN' для победных серий (зеркальная логика)
function devStreaksOfType(sigs, resultType) {
  const groups = {};
  for (const s of sigs) {
    if (s.ind === '-' || (s.pair !== 'ETH' && s.pair !== 'BTC') || (s.res !== 'WIN' && s.res !== 'LOSE')) continue;
    if (devIsDisabledConfig(s.pair, s.ind, s.dir)) continue;
    const key = `${s.pair}|${s.ind}|${s.dir}`;
    if (!groups[key]) groups[key] = { pair: s.pair, ind: s.ind, dir: s.dir, seq: [] };
    groups[key].seq.push(s);
  }

  const out = [];
  for (const key in groups) {
    const g = groups[key];
    g.seq.sort((a, b) => (a.dk + String(a.hour ?? 0).padStart(2, '0') + String(a.minute ?? 0).padStart(2, '0'))
      .localeCompare(b.dk + String(b.hour ?? 0).padStart(2, '0') + String(b.minute ?? 0).padStart(2, '0')));

    let cur = 0, curStart = null, maxStreak = 0, maxStart = null, maxEnd = null;
    for (const s of g.seq) {
      if (s.res === resultType) {
        if (cur === 0) curStart = s.dk;
        cur++;
        if (cur > maxStreak) { maxStreak = cur; maxStart = curStart; maxEnd = s.dk; }
      } else cur = 0;
    }
    if (maxStreak >= DEV_STREAK_MIN) {
      out.push({ pair: g.pair, ind: g.ind, dir: g.dir, maxStreak, total: g.seq.length, maxStart, maxEnd });
    }
  }
  return out.sort((a, b) => b.maxStreak - a.maxStreak);
}

function devFmtDk(dk) { return dk ? `${dk.slice(8, 10)}.${dk.slice(5, 7)}` : '?'; }

// ===== ДНЕВНЫЕ СТОПЫ: TP И SL ДО КОНЦА ДНЯ =====
// Правило: внутри дня сигналы идут по порядку; как только накопленный за день
// результат достиг +TP или -SL, остаток дня пропускается. Проверяем не одну
// пару значений, а сетку: один подобранный порог почти всегда «улучшает»
// прошлое, а таблица сразу показывает, держится улучшение по соседям или это
// подгонка под одну клетку.
const DAYSTOP_LEVELS = [2, 3, 4, 5];        // в ставках
const DAYSTOP_OFF = Infinity;

// Время внутри дня: порядок сигналов определяет, какие из них отсечёт стоп.
function dayStopTime_(s) {
  return (s.hour == null ? 0 : s.hour) * 60 + (s.minute == null ? 0 : s.minute);
}

function dayStopSim_(sigs, pnlFn, tp, sl) {
  const byDay = {};
  for (const s of sigs) (byDay[s.dk] = byDay[s.dk] || []).push(s);
  const days = Object.keys(byDay).sort();

  let total = 0, taken = 0, skipped = 0, w = 0, l = 0, tpDays = 0, slDays = 0;
  let cum = 0, peak = 0, maxDd = 0;
  for (const dk of days) {
    const list = byDay[dk].slice().sort((a, b) => dayStopTime_(a) - dayStopTime_(b));
    let day = 0, stopped = false;
    for (const sig of list) {
      if (stopped) { skipped++; continue; }
      const p = pnlFn(sig);
      day += p; taken++;
      if (sig.res === 'WIN') w++; else if (sig.res === 'LOSE') l++;
      if (day >= tp) { stopped = true; tpDays++; }
      else if (day <= -sl) { stopped = true; slDays++; }
    }
    total += day;
    cum += day;
    if (cum > peak) peak = cum;
    if (peak - cum > maxDd) maxDd = peak - cum;
  }
  const dec = w + l;
  return { total, taken, skipped, wr: dec ? w / dec * 100 : null, tpDays, slDays, maxDd, days: days.length };
}

// unit - размер одной ставки в USDT: пороги задаём в ставках, чтобы таблица
// читалась одинаково на разных страницах с разными суммами.
function dayStopBuildSection_(sigs, pnlFn, unit) {
  if (!sigs || sigs.length < 20 || !unit) return '';
  const base = dayStopSim_(sigs, pnlFn, DAYSTOP_OFF, DAYSTOP_OFF);
  if (!base.days) return '';

  const cols = [DAYSTOP_OFF].concat(DAYSTOP_LEVELS);   // TP
  const rows = [DAYSTOP_OFF].concat(DAYSTOP_LEVELS);   // SL
  const grid = rows.map(slK => cols.map(tpK => dayStopSim_(
    sigs, pnlFn,
    tpK === DAYSTOP_OFF ? DAYSTOP_OFF : tpK * unit,
    slK === DAYSTOP_OFF ? DAYSTOP_OFF : slK * unit,
  )));

  let best = { v: -Infinity, r: 0, c: 0 };
  grid.forEach((line, r) => line.forEach((cell, c) => {
    if (cell.total > best.v) best = { v: cell.total, r, c };
  }));
  const bestCell = grid[best.r][best.c];
  const lbl = k => k === DAYSTOP_OFF ? t('ds.off') : '×' + k;
  const fmt = v => (v >= 0 ? '+' : '') + Math.round(v).toLocaleString('ru-RU');

  let html = `<div class="stats-table-wrap"><table class="anal-table ds-table"><thead><tr>` +
             `<th>SL \\ TP</th>${cols.map(c => `<th>${lbl(c)}</th>`).join('')}</tr></thead><tbody>`;
  grid.forEach((line, r) => {
    html += `<tr><td class="ds-row-lbl">${lbl(rows[r])}</td>`;
    line.forEach((cell, c) => {
      const isBase = rows[r] === DAYSTOP_OFF && cols[c] === DAYSTOP_OFF;
      const isBest = r === best.r && c === best.c;
      const cls = [cell.total >= 0 ? 'wr-green' : 'wr-red', isBest ? 'ds-best' : '', isBase ? 'ds-base' : ''].filter(Boolean).join(' ');
      html += `<td class="${cls}">${fmt(cell.total)}</td>`;
    });
    html += '</tr>';
  });
  html += '</tbody></table></div>';

  // Улучшение без разбора, чем оно куплено, вводит в заблуждение: показываем
  // и цену - сколько сигналов отсечено и как изменилась просадка.
  const diff = bestCell.total - base.total;
  const noGain = best.r === 0 && best.c === 0;
  const verdict = noGain
    ? `<div class="ds-verdict bad">${t('ds.nogain')}</div>`
    : `<div class="ds-verdict good">${t('ds.best')}: SL ${lbl(rows[best.r])} · TP ${lbl(cols[best.c])} → <b>${fmt(bestCell.total)} USDT</b> ` +
      `(${diff >= 0 ? '+' : ''}${Math.round(diff)} ${t('ds.vsbase')}), ${t('ds.skipped')} <b>${bestCell.skipped}</b> ${t('ds.of')} ${base.taken}, ` +
      `${t('ds.dd')} ${Math.round(base.maxDd)} → <b>${Math.round(bestCell.maxDd)}</b> USDT, ` +
      `${t('ds.closed')} ${bestCell.tpDays} ${t('ds.bytp')} / ${bestCell.slDays} ${t('ds.bysl')} ${t('ds.outof')} ${base.days}.</div>`;

  const baseLine = `<div class="ds-base-line">${t('ds.baseline')}: <b>${fmt(base.total)} USDT</b> · ` +
    `${base.taken} ${t('ds.sig')} · WR ${base.wr == null ? '-' : base.wr.toFixed(1) + '%'} · ` +
    `${t('ds.unit')} ${unit} USDT.</div>`;

  return baseLine + html + verdict;
}

function devBuildStreakSection(sigs) {
  const losses = devStreaksOfType(sigs, 'LOSE');
  const wins = devStreaksOfType(sigs, 'WIN');
  const blocks = [];

  losses.slice(0, 4).forEach(x => {
    blocks.push(devInsightBlock('dev-insight-bad', `🔥 ${x.pair} ${x.ind} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'}: серия из ${x.maxStreak} проигрышей подряд`,
      [`${devFmtDk(x.maxStart)}-${devFmtDk(x.maxEnd)}, всего сигналов за месяц: ${x.total}. Такая просадка бьёт по риск-менеджменту сильнее, чем видно по среднему WR.`]));
  });
  wins.slice(0, 4).forEach(x => {
    blocks.push(devInsightBlock('dev-insight-good', `🏆 ${x.pair} ${x.ind} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'}: серия из ${x.maxStreak} побед подряд`,
      [`${devFmtDk(x.maxStart)}-${devFmtDk(x.maxEnd)}, всего сигналов за месяц: ${x.total}. Сейчас это "горячий" сигнал - момент присмотреться к увеличению доли.`]));
  });

  if (!blocks.length) {
    blocks.push(devInsightBlock('', 'Серий не найдено', [`Ни у одной пары индикатор×направление нет ${DEV_STREAK_MIN}+ побед или проигрышей подряд за 30 дней.`]));
  }
  return blocks.join('');
}

// ===== ТЕПЛОВАЯ КАРТА: День недели × Час (4-часовые интервалы) =====
const DEV_HEATMAP_MIN = 5; // минимум решённых сигналов в клетке, чтобы красить по WR

// ===== ТЕПЛОВАЯ КАРТА ЗА ВСЁ ВРЕМЯ (день недели × час) =====
// В DEV карта укрупнена до блоков по 4 часа: за 30 дней сетка 7×24 была бы
// пустой. На всей истории (тысячи сигналов) час уже набирает выборку, и
// разрешение можно не терять.
// Часы - строками, дни - столбцами: 7 столбцов помещаются в телефон, а
// 24 столбца потребовали бы горизонтальной прокрутки.
const ALL_HEATMAP_MIN = 10;   // клетки меньше - серым, без раскраски по WR

function allHeatmapBuild(sigs) {
  const grid = Array.from({ length: 24 }, () => Array.from({ length: 7 }, () => ({ w: 0, l: 0 })));
  for (const s of sigs) {
    if ((s.res !== 'WIN' && s.res !== 'LOSE') || s.hour == null) continue;
    const [y, m, d] = s.dk.split('-').map(Number);
    const raw = new Date(y, m - 1, d).getDay();     // 0=Вс
    const dayIdx = raw === 0 ? 6 : raw - 1;         // Пн=0 … Вс=6
    if (s.res === 'WIN') grid[s.hour][dayIdx].w++; else grid[s.hour][dayIdx].l++;
  }
  return grid;
}

function buildAllHeatmapSection(sigs) {
  const grid = allHeatmapBuild(sigs);
  const dayLabels = [t('calc.days.mon'), t('calc.days.tue'), t('calc.days.wed'),
                     t('calc.days.thu'), t('calc.days.fri'), t('calc.days.sat'), t('calc.days.sun')];

  let html = `<div class="heatmap-wrap"><table class="heatmap-table"><thead><tr><th>${t('hm.hour')}</th>`;
  dayLabels.forEach(d => { html += `<th>${d}</th>`; });
  html += '<th>Σ</th></tr></thead><tbody>';

  let shown = 0;
  for (let h = 0; h < 24; h++) {
    // Раньше строка рисовалась, только если хоть одна клетка дотягивала до
    // порога раскраски, - иначе карта состояла из прочерков. Теперь клетки
    // ниже порога показывают счётчик, а итог Σ порога не имеет и осмыслен
    // сам по себе, поэтому строку даёт любой час, где сигналы вообще были.
    // Благодаря этому карта не исчезает на коротких окнах (3M, 30D), где до
    // 10 сигналов не дотягивает ни одна клетка суток.
    let rowW = 0, rowL = 0;
    for (let d = 0; d < 7; d++) { rowW += grid[h][d].w; rowL += grid[h][d].l; }
    if (!(rowW + rowL)) continue;
    shown++;
    html += `<tr><td class="hm-day">${String(h).padStart(2, '0')}</td>`;
    for (let d = 0; d < 7; d++) {
      const { w, l } = grid[h][d];
      const dec = w + l;
      if (dec < ALL_HEATMAP_MIN) {
        // Клетка ниже порога: WR по трём сигналам - шум, его не показываем,
        // но сам счётчик оставляем. Иначе на коротком окне строка выглядела
        // сломанной: одна клетка n=17 при итоге Σ n=26, а остальные прочерки -
        // и непонятно, откуда взялась разница. Прочерк теперь означает ровно
        // «сигналов не было».
        html += dec
          ? `<td class="hm-low"><span class="hm-n">n=${dec}</span></td>`
          : '<td class="hm-empty">-</td>';
      } else {
        const wr = Math.round(w / dec * 100);
        html += `<td style="background:${wrRgba(wr)}">${wr}%<span class="hm-n">n=${dec}</span></td>`;
      }
    }
    // Итог по часу. Без него строку читают «по клеткам»: три зелёных против
    // трёх красных выглядят как размен, хотя в красных клетках сигналов
    // обычно больше и час в сумме уходит ниже безубытка. Считаем по ВСЕМ
    // клеткам строки, включая слишком мелкие для раскраски: по отдельности
    // им верить рано, а в сумме они часть того же часа.
    const rowDec = rowW + rowL;
    const rowWr = Math.round(rowW / rowDec * 100);
    html += `<td class="hm-sum" style="background:${wrRgba(rowWr)}">${rowWr}%<span class="hm-n">n=${rowDec}</span></td>`;
    html += '</tr>';
  }
  html += '</tbody></table></div>';
  return shown ? html + wrLegendHtml() : '';
}

// ===== WINRATE ПО ЧАСАМ (ALL Periods) =====
// Таблица «By Hour Zone» рядом даёт те же данные с разбивкой UP/DOWN,
// но чтобы увидеть в ней провальные часы, надо прочитать 24 строки.
// График с чертой безубытка отвечает на это одним взглядом.
const hourWrChartInstances = {};

function renderHourWrChart(canvasId, sigs) {
  if (hourWrChartInstances[canvasId]) return;
  const buckets = Array.from({ length: 24 }, () => ({ w: 0, l: 0 }));
  for (const s of sigs) {
    if ((s.res !== 'WIN' && s.res !== 'LOSE') || s.hour == null) continue;
    if (s.res === 'WIN') buckets[s.hour].w++; else buckets[s.hour].l++;
  }

  const labels = [], data = [], counts = [], colors = [];
  for (let h = 0; h < 24; h++) {
    const { w, l } = buckets[h];
    const tot = w + l;
    labels.push(String(h).padStart(2, '0'));
    counts.push(tot);
    const wr = tot ? (w / tot * 100) : 0;
    data.push(tot ? parseFloat(wr.toFixed(1)) : null);
    colors.push(tot < ALL_HEATMAP_MIN ? 'rgba(123,132,176,0.4)' : wrRgba(wr));
  }
  if (!counts.some(c => c > 0)) return;

  const ctx = document.getElementById(canvasId)?.getContext('2d');
  if (!ctx) return;
  const range = wrAxisRange(data.filter(v => v != null), 6, 6);

  hourWrChartInstances[canvasId] = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets: [{ data, backgroundColor: colors, borderRadius: 3, barPercentage: 0.9, categoryPercentage: 0.92 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: c => `WR ${c.parsed.y}% · ${counts[c.dataIndex]}` } }
      },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 12, maxRotation: 0, font: { size: 9 } }, grid: { display: false } },
        y: { min: range.min, max: range.max, ticks: { color: '#7B84B0', font: { size: 10 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    },
    plugins: [breakevenLinePlugin()]
  });
}

// ===== СРАВНЕНИЕ ПЕРИОДОВ =====
// «Стало хуже или лучше» сейчас требует переключения между тремя
// страницами и удержания цифр в голове. Таблица отвечает сама.
// Периоды берём из ЛИСТА ANAL L7D - того же источника, что плитки на
// главной и таблицы по парам. Параллельный подсчёт из сырого ALLsignal
// давал другие числа: набор строк тот же, но у листа своя граница окна
// «последние 7 дней», и на ней расходилось под полсотни сигналов.
// Сводить два определения одного периода на одной странице нельзя -
// пользователь видит два разных «факта».
// Раскладка листа: строка 18 - TOTAL, блоки колонок
//   L7D  - с 1 (B-H), ALL - с 12 (M-S), L30D - с 25 (Z-AF)
// внутри блока: ↑Total, ↑Win, ↑WR%, ↓Total, ↓Win, ↓WR%, Total
const PERIOD_ROWS = [
  { col: 1,  key: 'per.7d' },
  { col: 25, key: 'per.30d' },
  { col: 12, key: 'per.all' },
];

function periodStatsFromAnal(totalRow, col) {
  const num = v => {
    const n = parseFloat(String(v == null ? '' : v).replace('%', '').replace(/\s/g, ''));
    return isNaN(n) ? null : n;
  };
  const upW = num(totalRow[col + 1]), dnW = num(totalRow[col + 4]), tot = num(totalRow[col + 6]);
  if (upW == null || dnW == null || tot == null || !tot) return null;
  const w = upW + dnW;
  return { tot, w, wr: w / tot * 100 };
}

function buildPeriodComparison(analRows) {
  const totalRow = analRows && analRows[18];
  if (!totalRow) return '';

  const rows = [];
  for (const p of PERIOD_ROWS) {
    const st = periodStatsFromAnal(totalRow, p.col);
    if (st) rows.push({ ...p, ...st });
  }
  if (!rows.length) return '';

  const allRow = rows.find(r => r.key === 'per.all');
  const base = allRow ? allRow.wr : null;

  let html = `<table class="anal-table"><thead><tr>
    <th>${t('per.col.period')}</th><th>${t('per.col.signals')}</th><th>WR%</th><th>${t('per.col.delta')}</th>
  </tr></thead><tbody>`;
  for (const r of rows) {
    const isAll = r.key === 'per.all';
    // Дельта считается к общему WR: он и есть «норма» этой системы.
    // У самой строки «всё время» дельты нет - сравнивать не с чем.
    let delta = '—';
    if (!isAll && base != null) {
      const d = r.wr - base;
      const cls = d >= 0 ? 'wr-green' : 'wr-red';
      delta = `<span class="${cls}">${d >= 0 ? '+' : ''}${d.toFixed(1)}</span>`;
    }
    html += `<tr class="${isAll ? 'anal-total' : ''}">
      <td>${t(r.key)}</td>
      <td>${r.tot}</td>
      <td class="${wrClass(r.wr)}">${r.wr.toFixed(1)}%</td>
      <td>${delta}</td>
    </tr>`;
  }
  html += '</tbody></table>';
  return `<div class="stats-table-wrap">${html}</div>` + wrLegendHtml();
}

let periodCmpRendered = false;

async function renderPeriodComparison() {
  if (periodCmpRendered) return;
  try {
    const rows = await fetchAnalL7d();
    if (!rows || !rows.length) return;
    const html = buildPeriodComparison(rows);
    if (!html) return;
    periodCmpRendered = true;
    document.getElementById('periodCmpTable').innerHTML = html;
    document.getElementById('periodCmpCard').style.display = 'block';
  } catch (e) {
    console.log('Period comparison error:', e);
  }
}

// ===== ОБЩИЙ РЕНДЕР СРЕЗА СТАТИСТИКИ =====
// ALL Periods и «Новая система» показывают один и тот же набор разрезов -
// различаются только выборкой строк, денежной моделью и id элементов. Раньше
// ALL Periods читал готовые агрегаты из листа ANAL, но там посчитаны лишь
// фиксированные окна (7 дней / 30 дней / всё время), а переключатель периода
// требует произвольной отсечки по дате. Поэтому обе страницы считаются здесь
// из сырых строк листа - теми же агрегаторами, что и DEV-раздел.
//
// cfg - id элементов страницы, opts - денежная модель:
//   pnlOfRow(строка листа) для графика PNL, pnlFn(сигнал) для просадки.

function statsShowTable_(tableId, cardId, html) {
  const el = document.getElementById(tableId);
  const card = document.getElementById(cardId);
  if (!el || !card) return;
  el.innerHTML = html || '';
  // Пустую карточку прячем, а не оставляем со старым содержимым: при смене
  // периода прошлые числа читались бы как результат нового среза.
  card.style.display = html ? 'block' : 'none';
}

function statsDestroySlice_(cfg) {
  for (const k of [cfg.pnlKey, cfg.ddKey]) {
    if (!k) continue;
    pnlChartInstances[k]?.destroy();
    delete pnlChartInstances[k];
  }
  if (cfg.monthCanvas) { monthlyWrChartInstances[cfg.monthCanvas]?.destroy(); delete monthlyWrChartInstances[cfg.monthCanvas]; }
  if (cfg.hourWrCanvas) { hourWrChartInstances[cfg.hourWrCanvas]?.destroy(); delete hourWrChartInstances[cfg.hourWrCanvas]; }
  if (cfg.dowCanvas) { dowChartInstances[cfg.dowCanvas]?.destroy(); delete dowChartInstances[cfg.dowCanvas]; }
}

function statsRenderSlice_(cfg, rows, sigs, opts) {
  const o = opts || {};
  const log = (what, e) => console.log(`${cfg.tag} ${what} error:`, e);

  // Каждый блок независим: падение Chart.js или ошибка в одном разрезе не
  // должны гасить остальную страницу (так уже случалось на ветке MEXC).
  try { loadPnlAllFromSignals(cfg.pnlCanvas, cfg.pnlKey, false, rows, o.pnlOfRow || null); } catch (e) { log('pnl', e); }

  try {
    // На коротком окне график по месяцам вырождается в один столбец и ничего
    // не показывает - тогда прячем карточку целиком.
    const months = new Set(sigs.map(s => s.dk.slice(0, 7)));
    const card = cfg.monthCard && document.getElementById(cfg.monthCard);
    if (months.size >= 2) {
      renderMonthlyWrChart(cfg.monthCanvas, rows);
      if (card) card.style.display = 'block';
    } else if (card) {
      card.style.display = 'none';
    }
  } catch (e) { log('monthly', e); }

  try {
    renderDrawdownInto({
      sigs, key: cfg.ddKey, pnlFn: o.pnlFn || null, deposit: profileDeposit(), relPeak: !!o.relPeak,
      canvasId: cfg.ddCanvas, noteId: cfg.ddNote, emptyNote: t('dd.none'),
    });
    const card = document.getElementById(cfg.ddCard);
    if (card) card.style.display = 'block';
  } catch (e) { log('drawdown', e); }

  try { renderDowChart(cfg.dowCanvas, null, rows); } catch (e) { log('dow', e); }

  try {
    renderHourWrChart(cfg.hourWrCanvas, sigs);
    const card = document.getElementById(cfg.hourWrCard);
    if (card) card.style.display = 'block';
  } catch (e) { log('hour WR', e); }

  try {
    // Тепловая карта скрывается, если ни в одной клетке не набралось порога -
    // при смене периода её надо гасить, а не оставлять от прошлого среза.
    const heat = buildAllHeatmapSection(sigs);
    const block = document.getElementById(cfg.heatBlock);
    const card = document.getElementById(cfg.heatCard);
    if (block) block.innerHTML = heat || '';
    if (card) card.style.display = heat ? 'block' : 'none';
  } catch (e) { log('heatmap', e); }

  statsShowTable_(cfg.pairsTable, cfg.pairsCard,
    devBuildTable(['ETH', 'BTC'], devAggregate(sigs, s => (s.pair === 'ETH' || s.pair === 'BTC') ? s.pair : null)));

  const tzOrder = ['0-14', '15-29', '30-44', '45-59'];
  statsShowTable_(cfg.tfTable, cfg.tfCard,
    devBuildTable(tzOrder, devAggregate(sigs, s => s.minute == null ? null : tzOrder[Math.floor(s.minute / 15)])));

  const fiveOrder = [];
  for (let f = 0; f < 60; f += 5) fiveOrder.push(`${f}-${f + 4}`);
  statsShowTable_(cfg.fiveTable, cfg.fiveCard,
    devBuildTable(fiveOrder, devAggregate(sigs, s => s.minute == null ? null : fiveOrder[Math.floor(s.minute / 5)])));

  const hourOrder = [];
  for (let h = 0; h < 24; h++) hourOrder.push(`${h}:00`);
  statsShowTable_(cfg.hourTable, cfg.hourCard,
    devBuildTable(hourOrder, devAggregate(sigs, s => s.hour == null ? null : `${s.hour}:00`)));

  statsShowTable_(cfg.crossTable, cfg.crossCard,
    buildIndicatorTable(aggregateByIndicator(rows, COL_INDICATOR, null, null), MIN_SAMPLE));
}

// ===== ALL PERIODS С ПЕРЕКЛЮЧАТЕЛЕМ ПЕРИОДА =====
// «Last 30 Days» и «ALL Periods» были отдельными страницами с одинаковым
// набором разрезов - разница только в окне. Теперь это одна страница, а окно
// выбирается кнопками. Данные - сигналы, поступившие в группу 10m.
// Периоды: null = вся история, остальное - число дней назад от сегодня.
const ALLP_PERIODS = [
  { code: 'ALL',  days: null },
  { code: 'YEAR', days: 365 },
  { code: '6M',   days: 182 },
  { code: '3M',   days: 91 },
  { code: '30D',  days: 30 },
];
const ALLP_STATE = { code: 'ALL' };
let allpRowsCache = null;

const ALLP_SLICE = {
  tag: 'ALLP',
  pnlCanvas: 'pnlChartAll', pnlKey: 'allp',
  monthCanvas: 'monthlyWrChart', monthCard: 'allMonthCard',
  ddCanvas: 'allDrawdownChart', ddNote: 'allDrawdownNote', ddCard: 'allDrawdownCard', ddKey: 'allDrawdown',
  dowCanvas: 'allDowChart',
  hourWrCanvas: 'allHourWrChart', hourWrCard: 'allHourWrCard',
  heatBlock: 'allHeatmapBlock', heatCard: 'allHeatmapCard',
  pairsTable: 'allPairsTable', pairsCard: 'allPairsCard',
  tfTable: 'allTFTable', tfCard: 'allTFCard',
  fiveTable: 'all5minTable', fiveCard: 'all5minCard',
  hourTable: 'allHourTable', hourCard: 'allHourCard',
  crossTable: 'allCrossTable', crossCard: 'allCrossCard',
};

async function allpFetchRows_() {
  if (allpRowsCache) return allpRowsCache;
  const rows = await fetchAllSignals();
  if (!rows || rows.length < 2) return null;
  allpRowsCache = rows;
  return rows;
}

function allpDaysOf_(code) {
  const p = ALLP_PERIODS.find(x => x.code === code);
  return p ? p.days : null;
}

// Строки выбранного окна, с заголовком - агрегаторы читают с индекса 1.
function allpRowsFor_(rows, code) {
  const days = allpDaysOf_(code);
  if (days == null) return rows;
  const cutoff = cutoffDk(days);
  const out = [rows[0]];
  for (let i = 1; i < rows.length; i++) {
    const dk = devDateKey(rows[i][COL_DATE]);
    if (dk && dk >= cutoff) out.push(rows[i]);
  }
  return out;
}

function allpRenderSummary_(sigs, code, pnlFn) {
  const el = document.getElementById('allSummary');
  if (!el) return;
  let w = 0, l = 0, draw = 0, first = null, last = null;
  for (const s of sigs) {
    if (s.res === 'WIN') w++; else if (s.res === 'LOSE') l++; else draw++;
    if (!first || s.dk < first) first = s.dk;
    if (!last || s.dk > last) last = s.dk;
  }
  const dec = w + l;
  const wr = dec ? (w / dec * 100).toFixed(1) : '-';
  // Деньги - по профилю: ставка своя на каждую пару, выплата 0.8, ничья - ноль.
  // При сложном проценте pnlFn - суммы из его расчёта.
  const pnl = Math.round(sigs.reduce((a, x) => a + (pnlFn || proPnlSig)(x), 0));
  const fmt = dk => dk ? `${dk.slice(8, 10)}.${dk.slice(5, 7)}.${dk.slice(0, 4)}` : '?';
  const drawPart = draw ? ` · ${t('era.draws')} ${draw}` : '';
  el.innerHTML =
    `${t('allp.period')}: <b>${code}</b> · ${t('era.range')}: <b>${fmt(first)} — ${fmt(last)}</b><br>` +
    `${t('era.signals')}: <b>${sigs.length}</b><span class="pro-only"> · WIN <b>${w}</b> · LOSE <b>${l}</b>${drawPart}</span> · ` +
    `WR <b class="${wrClass(dec ? w / dec * 100 : 0)}">${wr}%</b> · ` +
    `PNL <b style="color:${pnl >= 0 ? '#4EFFA0' : '#FF5272'}">${pnl >= 0 ? '+' : ''}${pnl} USDT</b>`;
}

function allpShowEmpty_(empty) {
  const el = document.getElementById('allEmpty');
  if (el) el.style.display = empty ? 'block' : 'none';
  const body = document.getElementById('allBody');
  if (body) body.style.display = empty ? 'none' : 'block';
}

async function renderAllPeriods() {
  try {
    const rows = await allpFetchRows_();
    if (!rows) return;
    // Окно периода - по варшавским датам, часы и дни - в поясе пользователя.
    const slice = rowsInUserTz_(allpRowsFor_(rows, ALLP_STATE.code));
    const parsed = slice.slice(1).map(r => [r, devParseSignal(r)]).filter(x => x[1]);
    const sigs = parsed.map(x => x[1]);
    const money = statsMoneyPro_(parsed, proPnlSig, proPnlRow);

    statsDestroySlice_(ALLP_SLICE);
    allpShowEmpty_(!sigs.length);
    if (!sigs.length) {
      const el = document.getElementById('allSummary');
      if (el) el.innerHTML = '';
      return;
    }
    allpRenderSummary_(sigs, ALLP_STATE.code, money.pnlFn);
    // Просадку передаём явно: её умолчание (плоские 125) делит DEV.
    statsRenderSlice_(ALLP_SLICE, slice, sigs, money);
  } catch (e) {
    console.log('ALL Periods error:', e);
  }
}

function initAllPeriodsUI() {
  const seg = document.getElementById('allPeriodSeg');
  if (!seg || seg.dataset.wired) return;
  seg.dataset.wired = '1';
  seg.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const code = btn.dataset.period;
    if (!code || code === ALLP_STATE.code) return;
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
    ALLP_STATE.code = code;
    if (tg) tg.HapticFeedback?.selectionChanged();
    renderAllPeriods();
  });
}

// ===== СРЕЗ «НОВАЯ СИСТЕМА» (с июня 2026) =====
// В июне 2026 алгоритмы подачи сигналов перестроили под новую систему, поэтому
// более ранняя история описывает уже не ту стратегию: в общем ALL Periods она
// размывает картину, а месяцы до июня тянут WR к старым правилам. Здесь те же
// разрезы, что в ALL Periods, но выборка начинается с этой даты.
// Границу держим одной константой - сдвинуть срез = поправить одну строку.
const ERA_SINCE_DK = '2026-06-01';

// Источник строк. Листы называем так, как они называются в жизни:
// 10m    - ALLsignal, сигналы, дошедшие до группы 10m;
// ALT10  - BLOCKEDsignal, отсеянные фильтрами и лимитом окон.
// «Все» - объединение: показывает, каким был бы результат без отсева.
// Ставка на сигнал. По умолчанию 125 на оба актива - это плоская модель
// ALL Periods, с которой срез должен сходиться цифра в цифру. Боевой вариант
// PRO-ветки (ETH 125 / BTC 250) выбирается селекторами: WR от ставки не
// зависит, а PNL и просадка - зависят, и разница между вариантами как раз
// показывает, сколько даёт удвоенная ставка на BTC.
const ERA_PAYOUT = 0.8;
const ERA_STATE = { src: 'ALL' };
// Новичку - только проторгованное (10m): «Все» подмешивает отсеянные сигналы,
// которых в группе не было, а переключатель источника он не видит.
function eraSrc_() { return modeIsBeginner() ? '10m' : ERA_STATE.src; }
let eraRowsCache = null;

// Ставка - из профиля (плашка вверху страницы), не выше боевой по паре.
// Свои селекторы ETH/BTC были здесь до профиля; два источника одной ставки
// только путали бы, какая из них действует.
function eraStakeOf_(pair) {
  return proStake(pair);
}
// Деньги по одному сигналу. Пара приходит либо из разобранного сигнала
// (просадка, сводка), либо из сырой строки листа (график PNL).
function eraPnlSig_(s) {
  const st = eraStakeOf_(s.pair);
  if (s.res === 'WIN') return st * ERA_PAYOUT;
  if (s.res === 'LOSE') return -st;
  return 0;
}
function eraPnlRow_(r) {
  const res = (r[COL_RESULT] || '').trim();
  if (res !== 'WIN' && res !== 'LOSE') return 0;
  const st = eraStakeOf_(sigPairBase(r[1]));
  return res === 'WIN' ? st * ERA_PAYOUT : -st;
}

// Один поход в оба листа на всю жизнь страницы: переключатель источника
// только пересобирает разрезы, заново качать листы незачем.
async function eraFetchRows_() {
  if (eraRowsCache) return eraRowsCache;
  const [allRows, blockedRows] = await Promise.all([
    fetchAllSignals(),
    // Лист заблокированных может быть недоступен - тогда режим ALT10 просто
    // окажется пустым, а «10m» обязан продолжать работать.
    fetchBlockedSignals().catch(() => null),
  ]);
  if (!allRows || !allRows.length) return null;
  const keep = r => { const dk = devDateKey(r[COL_DATE]); return dk && dk >= ERA_SINCE_DK; };
  eraRowsCache = {
    head: allRows[0],
    pro: (allRows.length > 1 ? allRows.slice(1) : []).filter(keep),
    // BLOCKEDsignal кладёт результат/время/дату/индикатор со сдвигом,
    // поэтому строки приводим к раскладке ALLsignal перед фильтром по дате.
    alt: (blockedRows && blockedRows.length > 1
      ? blockedRows.slice(1).map(devNormalizeBlockedRow)
      : []).filter(keep),
  };
  return eraRowsCache;
}

function eraRowsFor_(cache, src) {
  const body = src === '10m' ? cache.pro
             : src === 'ALT10' ? cache.alt
             : cache.pro.concat(cache.alt);
  return [cache.head].concat(body);
}

function eraPnl_(sigs) {
  let pnl = 0;
  for (const s of sigs) pnl += eraPnlSig_(s);
  return pnl;
}

function eraRenderSummary_(sigs, cache, pnlFn) {
  const el = document.getElementById('eraSummary');
  if (!el) return;
  let w = 0, l = 0, draw = 0, first = null, last = null;
  for (const s of sigs) {
    if (s.res === 'WIN') w++; else if (s.res === 'LOSE') l++; else draw++;
    if (!first || s.dk < first) first = s.dk;
    if (!last || s.dk > last) last = s.dk;
  }
  const dec = w + l;
  const wr = dec ? (w / dec * 100).toFixed(1) : '-';
  const pnl = pnlFn ? sigs.reduce((a, x) => a + pnlFn(x), 0) : eraPnl_(sigs);
  const drawPart = draw ? ` · ${t('era.draws')} ${draw}` : '';
  // Срез идёт месяцами, поэтому в диапазоне нужен год - devFmtDk даёт только дд.мм.
  const fmt = dk => dk ? `${dk.slice(8, 10)}.${dk.slice(5, 7)}.${dk.slice(0, 4)}` : '?';
  // Состав строк показываем всегда: по одному итогу не видно, сколько в нём
  // реально проторгованных сигналов, а сколько отсеянных.
  const comp = `10m <b>${cache.pro.length}</b> + ALT10 <b class="era-alt-num">${cache.alt.length}</b>`;
  // PNL без указания ставок читается как факт, хотя это расчёт по выбранной
  // модели - показываем её рядом с числом.
  const st = STATS_CMP.on
    ? `${t('era.stake')} <b>${calcFmtPct_(calcProfilePct_())}</b> ${t('stats.cmp.ofdep')}`
    : `${t('era.stake')} ETH <b>${eraStakeOf_('ETH')}</b> / BTC <b>${eraStakeOf_('BTC')}</b>`;
  // Новичку - диапазон, число сигналов, WR и PNL; остальное в «Про».
  el.innerHTML =
    `${t('era.range')}: <b>${fmt(first)} — ${fmt(last)}</b><span class="pro-only"> · ${t('era.src')}: ${comp}</span><br>` +
    `${t('era.signals')}: <b>${sigs.length}</b><span class="pro-only"> · WIN <b>${w}</b> · LOSE <b>${l}</b>${drawPart}</span> · ` +
    `WR <b class="${wrClass(dec ? w / dec * 100 : 0)}">${wr}%</b> · ` +
    `PNL <b style="color:${pnl >= 0 ? '#4EFFA0' : '#FF5272'}">${pnl >= 0 ? '+' : ''}${Math.round(pnl)} USDT</b><span class="pro-only"> · ${st}</span>`;
}

// id элементов страницы «Новая система» для общего рендера среза.
const ERA_SLICE = {
  tag: 'ERA',
  pnlCanvas: 'pnlChartEra', pnlKey: 'era',
  monthCanvas: 'eraMonthlyWrChart', monthCard: 'eraMonthCard',
  ddCanvas: 'eraDrawdownChart', ddNote: 'eraDrawdownNote', ddCard: 'eraDrawdownCard', ddKey: 'eraDrawdown',
  dowCanvas: 'eraDowChart',
  hourWrCanvas: 'eraHourWrChart', hourWrCard: 'eraHourWrCard',
  heatBlock: 'eraHeatmapBlock', heatCard: 'eraHeatmapCard',
  pairsTable: 'eraPairsTable', pairsCard: 'eraPairsCard',
  tfTable: 'eraTFTable', tfCard: 'eraTFCard',
  fiveTable: 'era5minTable', fiveCard: 'era5minCard',
  hourTable: 'eraHourTable', hourCard: 'eraHourCard',
  crossTable: 'eraCrossTable', crossCard: 'eraCrossCard',
};

function eraShowEmpty_(empty) {
  const el = document.getElementById('eraEmpty');
  if (el) el.style.display = empty ? 'block' : 'none';
  const body = document.getElementById('eraBody');
  if (body) body.style.display = empty ? 'none' : 'block';
}

async function renderEraStats() {
  try {
    const cache = await eraFetchRows_();
    if (!cache) return;
    // Граница «с 1 июня» - по Варшаве (там считается сама система), часы и
    // дни - в поясе пользователя.
    const eraRows = rowsInUserTz_(eraRowsFor_(cache, eraSrc_()));
    const parsed = eraRows.slice(1).map(r => [r, devParseSignal(r)]).filter(x => x[1]);
    const sigs = parsed.map(x => x[1]);
    const money = statsMoneyPro_(parsed, eraPnlSig_, eraPnlRow_);

    // Смена источника или ставки обязана пересобрать графики, а они защищены
    // guard-ами «уже построен» - поэтому старые экземпляры сносим явно.
    statsDestroySlice_(ERA_SLICE);
    eraShowEmpty_(!sigs.length);
    if (!sigs.length) {
      const el = document.getElementById('eraSummary');
      if (el) el.innerHTML = '';
      return;
    }

    eraRenderSummary_(sigs, cache, money.pnlFn);
    statsRenderSlice_(ERA_SLICE, eraRows, sigs, money);
    // Дневные стопы считаются по выбранной на странице ставке ETH - она же
    // задаёт шаг порогов, поэтому таблица меняется вместе с селекторами.
    try {
      statsShowTable_('eraDayStopBlock', 'eraDayStopCard',
        dayStopBuildSection_(sigs, eraPnlSig_, eraStakeOf_('ETH')));
    } catch (e) { console.log('ERA daystop error:', e); }
  } catch (e) {
    console.log('ERA stats error:', e);
  }
}

function initEraUI() {
  const seg = document.getElementById('eraSrcSeg');
  if (!seg || seg.dataset.wired) return;
  seg.dataset.wired = '1';
  seg.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const src = btn.dataset.src;
    if (!src || src === ERA_STATE.src) return;
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
    ERA_STATE.src = src;
    if (tg) tg.HapticFeedback?.selectionChanged();
    renderEraStats();
  });
}

function devHeatmapBuild(sigs) {
  const hourBuckets = [[0, 3], [4, 7], [8, 11], [12, 15], [16, 19], [20, 23]];
  const dayLabels = [t('calc.days.mon'), t('calc.days.tue'), t('calc.days.wed'), t('calc.days.thu'), t('calc.days.fri'), t('calc.days.sat'), t('calc.days.sun')];
  const grid = Array.from({ length: 7 }, () => hourBuckets.map(() => ({ w: 0, l: 0 })));

  for (const s of sigs) {
    if ((s.res !== 'WIN' && s.res !== 'LOSE') || s.hour == null) continue;
    const [y, m, d] = s.dk.split('-').map(Number);
    const raw = new Date(y, m - 1, d).getDay(); // 0=Sun
    const dayIdx = raw === 0 ? 6 : raw - 1; // Mon=0..Sun=6
    const bi = hourBuckets.findIndex(([a, b]) => s.hour >= a && s.hour <= b);
    if (bi < 0) continue;
    if (s.res === 'WIN') grid[dayIdx][bi].w++; else grid[dayIdx][bi].l++;
  }
  return { grid, hourBuckets, dayLabels };
}

function devBuildHeatmapSection(sigs) {
  const { grid, hourBuckets, dayLabels } = devHeatmapBuild(sigs);
  const hourLabels = hourBuckets.map(([a, b]) => `${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`);

  let html = '<div class="dev-heatmap-wrap"><table class="dev-heatmap-table"><thead><tr><th></th>';
  hourLabels.forEach(h => { html += `<th>${h}</th>`; });
  html += '</tr></thead><tbody>';

  for (let d = 0; d < 7; d++) {
    html += `<tr><td class="hm-day">${dayLabels[d]}</td>`;
    for (let h = 0; h < hourBuckets.length; h++) {
      const { w, l } = grid[d][h];
      const dec = w + l;
      if (dec < DEV_HEATMAP_MIN) {
        html += dec
          ? `<td class="hm-low"><span class="hm-n">n=${dec}</span></td>`
          : '<td class="hm-empty">-</td>';
      } else {
        const wr = Math.round(w / dec * 100);
        html += `<td style="background:${wrRgba(wr)}">${wr}%<span class="hm-n">n=${dec}</span></td>`;
      }
    }
    html += '</tr>';
  }
  html += '</tbody></table></div>';
  return html;
}

// ===== ТЕПЛОВАЯ КАРТА Час × 15 минут (свёрнуто по всем дням за 30 дней) =====
// 96 15-минутных клеток суток как сетка 24 строки (часы) × 4 колонки (:00/:15/:30/:45).
// В отличие от День×Час, здесь НЕ делим по дням недели: за 30 дней на одну
// 15-минутную клетку суток набирается в ~7 раз больше сигналов, поэтому WR
// осмыслен даже на такой мелкой сетке. Это отвечает на вопрос "в какие
// конкретно минуты часа стратегия слабее" (напр. 05-14 или 50-54, которые
// закрывают ручные фильтры UP).
const DEV_QHM_MIN = 4; // минимум решённых сигналов в 15-мин клетке для покраски

// Оставляет только сигналы будней (Пн-Пт) по дате dk.
function devWeekdaysOnly(sigs) {
  return sigs.filter(s => {
    if (!s.dk) return false;
    const [y, m, d] = s.dk.split('-').map(Number);
    const raw = new Date(y, m - 1, d).getDay(); // 0=Sun..6=Sat
    return raw >= 1 && raw <= 5;                 // Пн-Пт
  });
}

function devQuarterHeatmapBuild(sigs) {
  const grid = Array.from({ length: 24 }, () => Array.from({ length: 4 }, () => ({ w: 0, l: 0 })));
  for (const s of sigs) {
    if ((s.res !== 'WIN' && s.res !== 'LOSE') || s.hour == null || s.minute == null) continue;
    const q = Math.floor(s.minute / 15); // 0..3
    if (q < 0 || q > 3) continue;
    if (s.res === 'WIN') grid[s.hour][q].w++; else grid[s.hour][q].l++;
  }
  return grid;
}

function devBuildQuarterHeatmapSection(sigs) {
  const grid = devQuarterHeatmapBuild(sigs);
  const quarters = [':00', ':15', ':30', ':45'];

  let html = '<div class="dev-heatmap-wrap"><table class="dev-heatmap-table dev-qhm-table"><thead><tr><th></th>';
  quarters.forEach(q => { html += `<th>${q}</th>`; });
  html += '<th>Σ</th></tr></thead><tbody>';

  for (let h = 0; h < 24; h++) {
    html += `<tr><td class="hm-day">${String(h).padStart(2, '0')}h</td>`;
    let rowW = 0, rowL = 0;
    for (let q = 0; q < 4; q++) {
      const { w, l } = grid[h][q];
      const dec = w + l;
      rowW += w; rowL += l;
      if (dec < DEV_QHM_MIN) {
        html += '<td class="hm-empty">-</td>';
      } else {
        const wr = Math.round(w / dec * 100);
        html += `<td style="background:${wrRgba(wr)}">${wr}%<span class="hm-n">n=${dec}</span></td>`;
      }
    }
    // строчный итог по часу
    const rowDec = rowW + rowL;
    if (rowDec < DEV_QHM_MIN) {
      html += '<td class="hm-empty">-</td>';
    } else {
      const wr = Math.round(rowW / rowDec * 100);
      html += `<td class="hm-sum" style="background:${wrRgba(wr)}">${wr}%<span class="hm-n">n=${rowDec}</span></td>`;
    }
    html += '</tr>';
  }
  html += '</tbody></table></div>';
  return html;
}

// ===== ПРОСАДКА (DRAWDOWN): насколько глубоко проваливалась кривая PNL от локального пика =====
// deposit - от чего считать проценты. DEV зовёт без него и остаётся на
// 5000; пользовательские разделы передают депозит из профиля.
// relPeak: процент от депозита на пике (D + peak), а не от стартового D. Так
// считается просадка при сложном проценте: депозит вырос, и тот же минус в
// USDT - уже меньшая доля.
function devComputeDrawdown(sigs, pnlFn, deposit, relPeak) {
  const pnlOf = pnlFn || pnlSigFlat;
  const D = deposit || 5000;
  const dailyMap = {};
  for (const s of sigs) {
    if (s.res !== 'WIN' && s.res !== 'LOSE') continue;
    if (!dailyMap[s.dk]) dailyMap[s.dk] = { pnl: 0 };
    dailyMap[s.dk].pnl += pnlOf(s);
  }
  const sortedDays = Object.keys(dailyMap).sort();
  if (!sortedDays.length) return null;

  let cum = 0, peak = 0, peakDk = null, maxDd = 0, maxDdPct = 0, maxDdStart = null, maxDdEnd = null;
  const labels = [], ddData = [];
  for (const dk of sortedDays) {
    cum += dailyMap[dk].pnl;
    if (cum > peak) { peak = cum; peakDk = dk; }
    const dd = cum - peak; // <= 0
    const pct = dd / (relPeak ? D + peak : D) * 100;
    if (pct < maxDdPct) { maxDdPct = pct; maxDd = dd; maxDdStart = peakDk; maxDdEnd = dk; }
    labels.push(`${dk.slice(8, 10)}.${dk.slice(5, 7)}`);
    ddData.push(Math.round(pct));
  }
  return { labels, ddData, maxDdUsdt: maxDd, maxDdPct: Math.round(maxDdPct), maxDdStart, maxDdEnd };
}

function devRenderDrawdownChart(sigs) {
  renderDrawdownInto({
    sigs, key: 'l30dDrawdown', pnlFn: (x) => devPnlSig(x, 'PRO'),
    canvasId: 'devDrawdownChart', noteId: 'devDrawdownNote',
    emptyNote: 'Просадок не было - кривая PNL за месяц ни разу не опускалась ниже локального пика.',
  });
}

// Общий рендер просадки: DEV-раздел за 30 дней и пользовательский
// ALL Periods считают одним кодом, различаются только холстом и текстом.
function renderDrawdownInto({ sigs, key, canvasId, noteId, emptyNote, pnlFn, deposit, relPeak }) {
  if (pnlChartInstances[key]) return;
  const dd = devComputeDrawdown(sigs, pnlFn, deposit, relPeak);
  if (!dd) return;

  const noteEl = document.getElementById(noteId);
  if (noteEl) {
    noteEl.innerHTML = dd.maxDdPct < 0
      ? `${t('dd.max')}: <b style="color:#FF5272">${dd.maxDdPct}%</b> ${t(relPeak ? 'dd.ofpeak' : 'dd.ofdep')} ${devFmtDk(dd.maxDdStart)} — ${devFmtDk(dd.maxDdEnd)}.`
      : emptyNote;
  }

  const ctx = document.getElementById(canvasId)?.getContext('2d');
  if (!ctx) return;
  const gradient = ctx.createLinearGradient(0, 0, 0, 140);
  gradient.addColorStop(0, 'rgba(255, 82, 114, 0.05)');
  gradient.addColorStop(1, 'rgba(255, 82, 114, 0.4)');

  pnlChartInstances[key] = new Chart(ctx, {
    type: 'line',
    data: { labels: dd.labels, datasets: [{ data: dd.ddData, borderColor: '#FF5272', backgroundColor: gradient, borderWidth: 1.5, pointRadius: 0, fill: true, tension: 0.25 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${t('dd.tooltip')}: ${c.parsed.y}%` } } },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 8, maxRotation: 0, font: { size: 9 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { max: 0, ticks: { color: '#7B84B0', font: { size: 10 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    }
  });
}

// ===== ДОЛЯ ИНДИКАТОРОВ ПО ОБЪЁМУ: контекст для чтения остальных таблиц =====
function devIndicatorShare(sigs) {
  const g = {};
  let total = 0;
  for (const s of sigs) {
    if (s.ind === '-' || (s.res !== 'WIN' && s.res !== 'LOSE')) continue;
    if (!g[s.ind]) g[s.ind] = { ind: s.ind, w: 0, l: 0 };
    if (s.res === 'WIN') g[s.ind].w++; else g[s.ind].l++;
    total++;
  }
  const rows = Object.values(g)
    .map(o => ({ ...o, decided: o.w + o.l, wr: devWrOf(o.w, o.l) }))
    .sort((a, b) => b.decided - a.decided);
  return { rows, total };
}

function devBuildShareSection(sigs) {
  const { rows, total } = devIndicatorShare(sigs);
  if (!rows.length || !total) {
    return devInsightBlock('', 'Нет данных', ['Не удалось определить коды индикаторов в выборке.']);
  }
  let html = '<div class="stats-table-wrap"><table class="anal-table"><thead><tr><th>Индикатор</th><th>Сигналов</th><th>Доля</th><th>WR%</th></tr></thead><tbody>';
  rows.forEach(r => {
    const share = (r.decided / total * 100);
    const wrCls = r.wr != null ? wrClass(Math.round(r.wr)) : '';
    html += `<tr><td>${r.ind}</td><td>${r.decided}</td><td>${share.toFixed(1)}%</td><td class="${wrCls}">${r.wr != null ? r.wr.toFixed(0) + '%' : '-'}</td></tr>`;
  });
  html += '</tbody></table></div>';
  return html;
}

// ===== ВОЛАТИЛЬНОСТЬ ЦЕНЫ vs WR: спокойные дни против волатильных (медианный сплит) =====
function devDailyVolatility(priceMap, dateKeys) {
  const out = {};
  for (let i = 1; i < dateKeys.length; i++) {
    const prev = priceMap[dateKeys[i - 1]], cur = priceMap[dateKeys[i]];
    if (prev == null || cur == null) continue;
    out[dateKeys[i]] = Math.abs(cur - prev) / prev * 100;
  }
  return out;
}

function devVolatilitySplit(sigs, pair, volMap) {
  const vals = Object.values(volMap);
  if (vals.length < 8) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const lo = { w: 0, l: 0 }, hi = { w: 0, l: 0 };
  for (const s of sigs) {
    if (s.pair !== pair || (s.res !== 'WIN' && s.res !== 'LOSE')) continue;
    const v = volMap[s.dk];
    if (v == null) continue;
    const b = v >= median ? hi : lo;
    if (s.res === 'WIN') b.w++; else b.l++;
  }
  return { median, loWr: devWrOf(lo.w, lo.l), hiWr: devWrOf(hi.w, hi.l), loDec: lo.w + lo.l, hiDec: hi.w + hi.l };
}

function devBuildVolatilitySection(sigs, ethPriceMap, btcPriceMap, dateKeys) {
  const blocks = [];
  [['ETH', ethPriceMap], ['BTC', btcPriceMap]].forEach(([pair, priceMap]) => {
    const volMap = devDailyVolatility(priceMap, dateKeys);
    const s = devVolatilitySplit(sigs, pair, volMap);
    if (!s || s.loWr == null || s.hiWr == null || s.loDec < 10 || s.hiDec < 10) return;
    const delta = s.hiWr - s.loWr;
    const cls = Math.abs(delta) >= 10 ? (delta < 0 ? 'dev-insight-bad' : 'dev-insight-good') : '';
    const deltaTxt = Math.abs(delta) >= 10
      ? ` Разница ${delta >= 0 ? '+' : ''}${delta.toFixed(0)} п.п. - в этом режиме рынка сигналы работают ${delta < 0 ? 'заметно хуже' : 'заметно лучше'}.`
      : '';
    blocks.push(devInsightBlock(cls, `${pair}: спокойные дни vs волатильные (медиана хода ${s.median.toFixed(1)}%)`,
      [`Спокойные: WR <b>${s.loWr.toFixed(0)}%</b> (n=${s.loDec}). Волатильные: WR <b>${s.hiWr.toFixed(0)}%</b> (n=${s.hiDec}).${deltaTxt}`]));
  });
  if (!blocks.length) {
    blocks.push(devInsightBlock('', 'Недостаточно данных', ['Нужно больше дней с успешно загруженной ценой, чтобы сравнить спокойные и волатильные дни.']));
  }
  return blocks.join('');
}

function devFmtUsdt(v) {
  const r = Math.round(v);
  return `${r >= 0 ? '+' : ''}${r} USDT`;
}

const DEV_INSIGHTS_TOP_N = 10;

// Единый рейтинг находок из ВСЕХ блоков (пары/индикаторы, тренд, BLOCKED, калибровка,
// серии, просадка, волатильность), отсортированный по расчётному влиянию на PNL —
// сколько это стоит в USDT за месяц (или период сравнения), без разбивки по категориям.
// Отрицательное влияние = находка в убыток, положительное = находка в плюс/потенциал.
function devBuildInsights(sigs, combinedRaw, ethPriceMap, btcPriceMap, dateKeys) {
  const findings = [];

  // ── Пары×направления и индикаторы×направления ──────────────────────────
  const pairDir = devInsightPairDir(sigs).filter(x => x.decided >= DEV_INSIGHT_MIN_SAMPLE && x.wr != null);
  const pairDirMap = {};
  pairDir.forEach(x => { pairDirMap[`${x.pair}|${x.dir}`] = x; });

  const cells = devInsightIndicatorCells(combinedRaw).filter(x => x.decided >= DEV_INSIGHT_MIN_SAMPLE && x.wr != null);
  const badCells = cells.filter(x => x.wr < WR_BREAKEVEN);

  badCells.forEach(x => {
    const impact = devPnlOf(x.w, x.l, x.pair);
    const label = `${x.pair} ${x.ind} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'}`;
    const parent = pairDirMap[`${x.pair}|${x.dir}`];
    if (parent && parent.wr >= WR_GREEN) {
      const without = devWrWithout(parent, x);
      const afterTxt = without != null ? `, без него WR направления был бы ${without.toFixed(1)}%` : '';
      findings.push({ impact, cls: 'dev-insight-bad',
        title: `🎭 ${label} маскируется внутри сильного ${parent.pair} ${parent.dir === 'UP' ? '↑ UP' : '↓ DOWN'} (${parent.wr.toFixed(1)}%)`,
        body: [`WR <b>${x.wr.toFixed(0)}%</b> на <b>${x.decided}</b> сигналах${afterTxt}. Влияние на PNL: <b>${devFmtUsdt(impact)}</b> за месяц.`] });
    } else {
      const critical = x.wr < DEV_INSIGHT_CRITICAL_WR;
      findings.push({ impact, cls: 'dev-insight-bad',
        title: `${critical ? '🔴' : '⚠️'} ${label}${critical ? ' систематически убыточен' : ' ниже безубытка'}`,
        body: [`WR <b>${x.wr.toFixed(0)}%</b> на <b>${x.decided}</b> сигналах. Влияние на PNL: <b>${devFmtUsdt(impact)}</b> за месяц.`] });
    }
  });

  pairDir.filter(x => x.wr >= WR_GREEN && !badCells.some(c => c.pair === x.pair && c.dir === x.dir)).forEach(s => {
    const impact = devPnlOf(s.w, s.l, s.pair);
    findings.push({ impact, cls: 'dev-insight-good',
      title: `✅ ${s.label} - чистая сильная сторона`,
      body: [`WR <b>${s.wr.toFixed(1)}%</b> на <b>${s.decided}</b> сигналах, без слабых индикаторов внутри. Вклад в PNL: <b>${devFmtUsdt(impact)}</b> за месяц.`] });
  });

  pairDir.filter(x => x.wr < WR_BREAKEVEN).forEach(w => {
    const impact = devPnlOf(w.w, w.l, w.pair);
    findings.push({ impact, cls: 'dev-insight-bad',
      title: `⚠️ ${w.label} - слабое направление целиком`,
      body: [`WR <b>${w.wr.toFixed(1)}%</b> на <b>${w.decided}</b> сигналах - ниже безубытка (${WR_BREAKEVEN}%). Итог направления: <b>${devFmtUsdt(impact)}</b> за месяц.`] });
  });

  // ── Тренд по неделям ─────────────────────────────────────────────────
  const TREND_DELTA = 15;
  devTrendCells(sigs).filter(x => Math.abs(x.delta) >= TREND_DELTA).forEach(x => {
    const impact = x.secondDec * (devEvPerSignal(x.secondWr, x.pair) - devEvPerSignal(x.firstWr, x.pair));
    const worsening = x.delta < 0;
    findings.push({ impact, cls: worsening ? 'dev-insight-bad' : 'dev-insight-good',
      title: `${worsening ? '📉' : '📈'} ${x.pair} ${x.ind} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'} ${worsening ? 'слабеет' : 'набирает силу'}`,
      body: [`Было <b>${x.firstWr.toFixed(0)}%</b> (n=${x.firstDec}) → стало <b>${x.secondWr.toFixed(0)}%</b> (n=${x.secondDec}). Влияние тренда на PNL: <b>${devFmtUsdt(impact)}</b> за вторую половину месяца.`] });
  });

  // ── BLOCKED vs исполненные: только явные кандидаты на повышение приоритета ──
  const { byCell: blockedByCell } = devBlockedVsExecuted(sigs);
  Object.values(blockedByCell).forEach(c => {
    const bDec = c.blocked.w + c.blocked.l, eDec = c.exec.w + c.exec.l;
    if (bDec < DEV_BLOCKED_MIN_SAMPLE || eDec < DEV_BLOCKED_MIN_SAMPLE) return;
    const bWr = devWrOf(c.blocked.w, c.blocked.l), eWr = devWrOf(c.exec.w, c.exec.l);
    if (bWr - eWr < 10) return;
    const impact = bDec * (devEvPerSignal(bWr, c.pair) - devEvPerSignal(eWr, c.pair));
    findings.push({ impact, cls: 'dev-insight-good',
      title: `⬆️ ${c.pair} ${c.ind} ${c.dir === 'UP' ? '↑ UP' : '↓ DOWN'}: повысить приоритет на вход`,
      body: [`В заблокированных WR <b>${bWr.toFixed(0)}%</b> (n=${bDec}) выше, чем у исполненных <b>${eWr.toFixed(0)}%</b> (n=${eDec}). Оценочный потенциал: <b>${devFmtUsdt(impact)}</b> за месяц.`] });
  });

  // ── Калибровка уверенности ───────────────────────────────────────────
  devConfidenceBins(sigs).forEach(b => {
    const gap = b.realizedWr - b.avgDeclared;
    if (Math.abs(gap) < DEV_CONF_GAP) return;
    const impact = b.pnl;
    findings.push({ impact, cls: impact < 0 ? 'dev-insight-bad' : 'dev-insight-good',
      title: `${gap < 0 ? '⚠️' : '👀'} Бакет уверенности ${b.key}: модель ${gap < 0 ? 'завышает' : 'занижает'} уверенность`,
      body: [`Заявлено <b>${b.avgDeclared.toFixed(0)}%</b>, реальный WR <b>${b.realizedWr.toFixed(0)}%</b> на ${b.decided} сигналах. Фактический результат бакета: <b>${devFmtUsdt(impact)}</b> за месяц.`] });
  });

  // ── Серии побед/проигрышей ───────────────────────────────────────────
  devStreaksOfType(sigs, 'LOSE').forEach(x => {
    const impact = -(x.maxStreak * devStake(x.pair));
    findings.push({ impact, cls: 'dev-insight-bad',
      title: `🔥 ${x.pair} ${x.ind} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'}: серия из ${x.maxStreak} проигрышей подряд`,
      body: [`${devFmtDk(x.maxStart)}-${devFmtDk(x.maxEnd)}. Прямой убыток от серии: <b>${devFmtUsdt(impact)}</b>.`] });
  });
  devStreaksOfType(sigs, 'WIN').forEach(x => {
    const impact = x.maxStreak * devStake(x.pair) * DEV_PAYOUT;
    findings.push({ impact, cls: 'dev-insight-good',
      title: `🏆 ${x.pair} ${x.ind} ${x.dir === 'UP' ? '↑ UP' : '↓ DOWN'}: серия из ${x.maxStreak} побед подряд`,
      body: [`${devFmtDk(x.maxStart)}-${devFmtDk(x.maxEnd)}. Прямая прибыль от серии: <b>${devFmtUsdt(impact)}</b>.`] });
  });

  // ── Просадка ──────────────────────────────────────────────────────────
  const dd = devComputeDrawdown(sigs);
  if (dd && dd.maxDdUsdt < 0) {
    findings.push({ impact: dd.maxDdUsdt, cls: 'dev-insight-bad',
      title: '📉 Максимальная просадка за месяц',
      body: [`${devFmtDk(dd.maxDdStart)}-${devFmtDk(dd.maxDdEnd)}. Глубина от локального пика: <b>${devFmtUsdt(dd.maxDdUsdt)}</b>.`] });
  }

  // ── Волатильность цены vs WR ─────────────────────────────────────────
  if (ethPriceMap && btcPriceMap && dateKeys) {
    [['ETH', ethPriceMap], ['BTC', btcPriceMap]].forEach(([pair, priceMap]) => {
      const volMap = devDailyVolatility(priceMap, dateKeys);
      const s = devVolatilitySplit(sigs, pair, volMap);
      if (!s || s.loWr == null || s.hiWr == null || s.loDec < 10 || s.hiDec < 10) return;
      if (Math.abs(s.hiWr - s.loWr) < 10) return;
      const impact = s.hiDec * (devEvPerSignal(s.hiWr, pair) - devEvPerSignal(s.loWr, pair));
      findings.push({ impact, cls: impact < 0 ? 'dev-insight-bad' : 'dev-insight-good',
        title: `〰️ ${pair}: результат заметно ${impact < 0 ? 'хуже' : 'лучше'} на волатильных днях`,
        body: [`Спокойные: WR ${s.loWr.toFixed(0)}% (n=${s.loDec}). Волатильные: WR ${s.hiWr.toFixed(0)}% (n=${s.hiDec}). Влияние: <b>${devFmtUsdt(impact)}</b> за волатильные дни в выборке.`] });
    });
  }

  if (!findings.length) {
    return devInsightBlock('', 'Явных перекосов не найдено',
      [`Все срезы либо в пределах нормы, либо выборка меньше минимума для уверенного вывода.`]);
  }

  findings.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
  return findings.slice(0, DEV_INSIGHTS_TOP_N).map(f => devInsightBlock(f.cls, f.title, f.body)).join('');
}

// ===== ЧЕК-ЛИСТ "КОНФИГУРАЦИИ НА УДАЛЕНИЕ" (вкладка DEV_BADLIST) =====
// Вкладку строит GitHub Actions ежедневно в 02:37 UTC (scripts/actions/dev_badlist.py):
// активные конфигурации, у которых WR за последние 4 дня ниже безубытка 55.6%.
function devEscapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Отметки "Удалена" (владелец): конфиг прячется из списка. Контроль: если после
// отметки (+12ч слака на часовые пояса) конфигурация продолжает слать сигналы -
// значит, реально не удалена, и пункт возвращается с предупреждением.
const DEV_BADLIST_DEL_KEY = 'fp_dev_badlist_deleted';
// Расписание задачи - в UTC (.github/workflows/dev-badlist.yml: 37 2 * * *),
// поэтому по Варшаве это 04:37 летом и 03:37 зимой.
const DEV_BADLIST_CRON_UTC = [2, 37];
function devBadlistRunAt_() {
  const now = new Date();
  const ms = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), DEV_BADLIST_CRON_UTC[0], DEV_BADLIST_CRON_UTC[1]);
  const p = tzParts_(ms, TZ_HOME);
  return `${tzPad_(p.h)}:${tzPad_(p.mi)}`;
}
function devGetBadlistDeleted() { try { return JSON.parse(localStorage.getItem(DEV_BADLIST_DEL_KEY) || '{}'); } catch (e) { return {}; } }
function devSetBadlistDeleted(map) { try { localStorage.setItem(DEV_BADLIST_DEL_KEY, JSON.stringify(map)); } catch (e) {} }

let devBadlistData = [];

// 'dd.MM HH:mm' -> Date текущего года (на стыке лет - прошлого)
function devParseBadlistTime(s) {
  const m = String(s || '').match(/(\d{1,2})\.(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const now = new Date();
  let d = new Date(now.getFullYear(), +m[2] - 1, +m[1], +m[3], +m[4]);
  if (d.getTime() > now.getTime() + 86400000) d = new Date(now.getFullYear() - 1, +m[2] - 1, +m[1], +m[3], +m[4]);
  return d;
}

function devMarkConfigDeleted(idx) {
  if (!isDevAdmin()) return;
  const r = devBadlistData[idx];
  if (!r) return;
  const map = devGetBadlistDeleted();
  map[r[0]] = new Date().toISOString();
  devSetBadlistDeleted(map);
  if (tg) tg.HapticFeedback?.notificationOccurred?.('success');
  devRenderBadlistList();
}

function devRenderBadlistList() {
  const listEl = document.getElementById('devBadlistBlock');
  if (!listEl) return;
  const data = devBadlistData;
  if (data.length === 1 && data[0][0].trim() === 'OK') {
    listEl.innerHTML = '<div class="dev-urgent-empty">Кандидатов на удаление нет - все активные конфигурации держат WR выше безубытка за последние 4 дня.</div>';
    return;
  }
  const deleted = devGetBadlistDeleted();
  const admin = isDevAdmin();
  let hidden = 0;
  const parts = [];
  data.forEach((r, idx) => {
    const markIso = deleted[(r[0] || '').trim()];
    let stillActive = false;
    if (markIso) {
      const lastSig = devParseBadlistTime(r[6]);
      const markMs = new Date(markIso).getTime();
      stillActive = !!(lastSig && lastSig.getTime() > markMs + 12 * 3600 * 1000);
      if (!stillActive) { hidden++; return; }   // удалена и молчит - скрываем
    }
    const pnl = (r[3] || '').trim();
    const metrics = `WR <b>${r[2]}%</b> на ${r[1]} сигналах за 4 дня` +
      (pnl !== '' ? ` · PnL 4д: <b>${pnl}</b>` : '') +
      (r[4] ? ` · 30д: ${r[5]}% (${r[4]})` : '') +
      (r[6] ? ` · посл. сигнал ${r[6]}` : '');
    const warn = stillActive
      ? `<div class="dev-urgent-reason">⚠️ Отмечена удалённой, но после отметки продолжает слать сигналы - проверьте, действительно ли отключена.</div>`
      : '';
    const btn = (admin && !markIso)
      ? `<button class="dev-urgent-fix-btn" onclick="devMarkConfigDeleted(${idx})">✓ Удалена</button>`
      : '';
    parts.push(`<div class="dev-urgent-item dev-urgent-critical">
      <span class="dev-urgent-icon">${stillActive ? '⚠️' : '🗑️'}</span>
      <div class="dev-urgent-text">
        <div class="dev-badlist-config">${devEscapeHtml(r[0])}</div>
        <div class="dev-urgent-reason">${metrics}</div>
        ${warn}
        ${btn}
      </div>
    </div>`);
  });
  if (hidden) {
    parts.push(`<div class="dev-urgent-empty">Отмечено удалёнными: ${hidden} - вернутся с предупреждением, если продолжат слать сигналы.</div>`);
  }
  listEl.innerHTML = parts.join('') || '<div class="dev-urgent-empty">Все кандидаты отмечены удалёнными.</div>';
}

// ===== "КОРМИЛЬЦЫ" - топ прибыльных конфигураций (вкладка DEV_TOPLIST) =====
// Строит тот же утренний dev_badlist.py: активные конфигурации с наибольшим
// положительным PnL за 30 дней (ранжирование по PnL = сработки × EV).
async function devRenderToplist() {
  const card = document.getElementById('devToplistCard');
  const updEl = document.getElementById('devToplistUpdated');
  const listEl = document.getElementById('devToplistBlock');
  if (!card || !listEl) return;
  try {
    const sheetId = '1PCFuUAColEZgV7Be3gXsNhJoFrv34Ni79yR-_3zuJ5o';
    const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=DEV_TOPLIST`;
    const resp = await sigFetch(url, 15000);
    if (!resp.ok) return;
    const rows = parseCSV(await resp.text());
    if (!rows || rows.length < 2) return;                    // вкладки ещё нет / пустая
    const data = rows.slice(1).filter(r => (r[0] || '').trim());
    if (!data.length) return;
    const updated = (data[0][9] || '').trim();
    if (updEl && updated) updEl.textContent = `Обновлено: ${updated} (Варшава) · пересчёт каждое утро ~${devBadlistRunAt_()}`;

    if (data.length === 1 && data[0][0].trim() === 'OK') {
      listEl.innerHTML = '<div class="dev-urgent-empty">Пока нет конфигураций, проходящих порог: 20+ сигналов за 30 дней с WR выше безубытка.</div>';
      card.style.display = 'block';
      return;
    }
    const medals = ['🥇', '🥈', '🥉'];
    const parts = data.map((r, idx) => {
      // r: [конфиг, n30, wr30, pnl30, ev, n4, wr4, pnl4, послСигнал, обновлено]
      const pnl30 = (r[3] || '').trim();
      const form4 = (r[5] && r[6])
        ? ` · форма 4д: ${r[6]}%${(r[7] || '').trim() !== '' ? ` (${(r[7] || '').trim()})` : ''} на ${r[5]}`
        : '';
      const metrics = `PnL 30д: <b class="dev-top-pnl">${pnl30 !== '' ? '+' + pnl30.replace(/^\+/, '') : '—'}</b>` +
        ` · EV <b>${r[4] || '—'}</b>/сигнал` +
        ` · WR <b>${r[2]}%</b> на ${r[1]} сигналах` +
        form4 +
        (r[8] ? ` · посл. сигнал ${r[8]}` : '');
      return `<div class="dev-urgent-item dev-opportunity-item">
        <span class="dev-urgent-icon">${medals[idx] || '💰'}</span>
        <div class="dev-urgent-text">
          <div class="dev-badlist-config">${devEscapeHtml(r[0])}</div>
          <div class="dev-urgent-reason">${metrics}</div>
        </div>
      </div>`;
    });
    listEl.innerHTML = parts.join('');
    card.style.display = 'block';
  } catch (e) { console.log('DEV toplist fetch error:', e); }
}

async function devRenderBadlist() {
  const card = document.getElementById('devBadlistCard');
  const updEl = document.getElementById('devBadlistUpdated');
  if (!card) return;
  try {
    const sheetId = '1PCFuUAColEZgV7Be3gXsNhJoFrv34Ni79yR-_3zuJ5o';
    const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=DEV_BADLIST`;
    const resp = await sigFetch(url, 15000);
    if (!resp.ok) return;
    const rows = parseCSV(await resp.text());
    if (!rows || rows.length < 2) return;                    // вкладки ещё нет / пустая
    const data = rows.slice(1).filter(r => (r[0] || '').trim());
    if (!data.length) return;
    const updated = (data[0][7] || '').trim();
    if (updEl && updated) updEl.textContent = `Обновлено: ${updated} (Варшава) · пересчёт каждое утро ~${devBadlistRunAt_()}`;
    devBadlistData = data;
    devRenderBadlistList();
    card.style.display = 'block';
  } catch (e) { console.log('DEV badlist fetch error:', e); }
}

async function renderDevL30d() {
  if (devL30dRendered) return;
  // Выплаты - свой лист и своя карточка, сигналы им не нужны.
  devRenderPayouts_().catch(e => console.log('DEV payouts error:', e));
  try {
    // Цены грузим параллельно с сигналами — если сеть недоступна, графики PNL/таблицы всё равно отрисуются.
    const [{ sigs, cntAll, cntBlocked, combinedRaw }, ethPriceMap, btcPriceMap] = await Promise.all([
      devFetchSignals30d(),
      devFetchDailyCloses('ETHUSDT', 30).catch(() => ({})),
      devFetchDailyCloses('BTCUSDT', 30).catch(() => ({})),
    ]);
    devL30dRendered = true;

    const sum = document.getElementById('devSrcSummary');
    if (sum) {
      sum.innerHTML = `${t('stats.dev.src')}: ALLsignal <b>${cntAll}</b> + BLOCKEDsignal <b class="dev-blocked-num">${cntBlocked}</b> = <b>${cntAll + cntBlocked}</b>`;
    }
    try { devRenderSummary(); } catch (e) { console.log('DEV summary error:', e); }
    try { devRenderWrDaily(); } catch (e) { console.log('DEV WR daily error:', e); }
    try { devRenderBranchesTables(); } catch (e) { console.log('DEV branches error:', e); }
    try { devRenderBranchPnlChart(); } catch (e) { console.log('DEV branch PNL error:', e); }
    if (!sigs.length) return;

    const dateKeys = devDailyDateRange(30);
    const dateLabels = dateKeys.map(dk => `${dk.slice(8, 10)}.${dk.slice(5, 7)}`);

    // График не должен блокировать таблицы (например, если CDN Chart.js недоступен)
    try { devRenderPnlChart(sigs); } catch (e) { console.log('DEV PNL chart error:', e); }
    try { devShowTable('devUrgentBlock', 'devUrgentCard', devBuildUrgentSection(sigs, combinedRaw)); } catch (e) { console.log('DEV urgent error:', e); }
    // Стоп-окна: лестница горизонтов режется внутри из всей доступной
    // истории - combinedRaw содержит сырые строки ОБОИХ листов целиком,
    // без отсечки по дате.
    try {
      const allSigs = combinedRaw.map(devParseSignal).filter(Boolean);
      devBuildWindowSections(allSigs);
    } catch (e) { console.log('DEV time windows error:', e); }
    try { devRenderBadlist(); } catch (e) { console.log('DEV badlist error:', e); }
    try { devRenderToplist(); } catch (e) { console.log('DEV toplist error:', e); }
    try { devShowTable('devOpportunityBlock', 'devOpportunityCard', devBuildOpportunitySection(sigs, combinedRaw)); } catch (e) { console.log('DEV opportunity error:', e); }
    try {
      devRenderDrawdownChart(sigs);
      const ddCard = document.getElementById('devDrawdownCard');
      if (ddCard) ddCard.style.display = 'block';
    } catch (e) { console.log('DEV drawdown error:', e); }

    // PNL vs Цена — отдельно ETH и BTC, чтобы сопоставить траекторию цены и PNL
    try {
      const sigsEth = sigs.filter(s => s.pair === 'ETH');
      const sigsBtc = sigs.filter(s => s.pair === 'BTC');
      devRenderPnlPriceChart('pnlChartL30dDevEth', 'l30dDevEth', dateLabels,
        devCumulativePnlPct(sigsEth, dateKeys), dateKeys.map(dk => ethPriceMap[dk] ?? null), '#66A3FF');
      devRenderPnlPriceChart('pnlChartL30dDevBtc', 'l30dDevBtc', dateLabels,
        devCumulativePnlPct(sigsBtc, dateKeys), dateKeys.map(dk => btcPriceMap[dk] ?? null), '#F7931A');
      document.getElementById('devPnlEthCard').style.display = 'block';
      document.getElementById('devPnlBtcCard').style.display = 'block';
    } catch (e) { console.log('DEV PNL/Price chart error:', e); }

    try { devShowTable('devVolatilityBlock', 'devVolatilityCard', devBuildVolatilitySection(sigs, ethPriceMap, btcPriceMap, dateKeys)); } catch (e) { console.log('DEV volatility error:', e); }


    // By Trading Pair
    const pairGroups = devAggregate(sigs, s => (s.pair === 'ETH' || s.pair === 'BTC') ? s.pair : null);
    devShowTable('devPairsTable', 'devPairsCard', devBuildTable(['ETH', 'BTC'], pairGroups));

    // WinRate by Day of Week — по объединённым сырым строкам
    renderDowChart('devDowChart', 30, combinedRaw);
    const dowCard = document.getElementById('devDowCard');
    if (dowCard) dowCard.style.display = 'block';

    // By Time Zone (15-минутные зоны внутри часа)
    const tzOrder = ['0-14', '15-29', '30-44', '45-59'];
    const tzGroups = devAggregate(sigs, s => s.minute == null ? null : tzOrder[Math.floor(s.minute / 15)]);
    devShowTable('devTFTable', 'devTFCard', devBuildTable(tzOrder, tzGroups));

    // By 5min Zone
    const fiveOrder = [];
    for (let f = 0; f < 60; f += 5) fiveOrder.push(`${f}-${f + 4}`);
    const fiveGroups = devAggregate(sigs, s => s.minute == null ? null : fiveOrder[Math.floor(s.minute / 5)]);
    devShowTable('dev5minTable', 'dev5minCard', devBuildTable(fiveOrder, fiveGroups));

    // By Hour Zone
    const hourOrder = [];
    for (let h = 0; h < 24; h++) hourOrder.push(`${h}:00`);
    const hourGroups = devAggregate(sigs, s => s.hour == null ? null : `${s.hour}:00`);
    devShowTable('devHourTable', 'devHourCard', devBuildTable(hourOrder, hourGroups));

    // Тепловая карта День × Час и доля индикаторов по объёму — контекст перед таблицами по индикаторам
    try { devShowTable('devHeatmapBlock', 'devHeatmapCard', devBuildHeatmapSection(sigs)); } catch (e) { console.log('DEV heatmap error:', e); }
    try { devShowTable('devQHeatmapBlock', 'devQHeatmapCard', devBuildQuarterHeatmapSection(sigs)); } catch (e) { console.log('DEV qheatmap error:', e); }
    try { devShowTable('devQHeatmapWdBlock', 'devQHeatmapWdCard', devBuildQuarterHeatmapSection(devWeekdaysOnly(sigs))); } catch (e) { console.log('DEV qheatmap wd error:', e); }
    try { devShowTable('devShareBlock', 'devShareCard', devBuildShareSection(sigs)); } catch (e) { console.log('DEV share error:', e); }

    // By Indicator — общая + отдельно ETH и BTC, по объединённым строкам
    devShowTable('devCrossTable', 'devCrossCard', buildIndicatorTable(aggregateByIndicator(combinedRaw, COL_INDICATOR, 30, null), MIN_SAMPLE));
    devShowTable('devCrossEthTable', 'devCrossEthCard', buildIndicatorTable(aggregateByIndicator(combinedRaw, COL_INDICATOR, 30, 'ETH'), MIN_SAMPLE));
    devShowTable('devCrossBtcTable', 'devCrossBtcCard', buildIndicatorTable(aggregateByIndicator(combinedRaw, COL_INDICATOR, 30, 'BTC'), MIN_SAMPLE));

    // Углублённая аналитика — каждый блок независим, ошибка в одном не должна гасить остальные
    try { devShowTable('devTrendBlock', 'devTrendCard', devBuildTrendSection(sigs)); } catch (e) { console.log('DEV trend error:', e); }
    try { devShowTable('devBlockedBlock', 'devBlockedCard', devBuildBlockedSection(sigs)); } catch (e) { console.log('DEV blocked error:', e); }
    try { devShowTable('devConfidenceBlock', 'devConfidenceCard', devBuildConfidenceSection(sigs)); } catch (e) { console.log('DEV confidence error:', e); }
    try { devShowTable('devStreakBlock', 'devStreakCard', devBuildStreakSection(sigs)); } catch (e) { console.log('DEV streak error:', e); }
    // Дневные стопы: ставка ветки PRO - та же, по которой считается PNL раздела.
    try { devShowTable('devDayStopBlock', 'devDayStopCard', dayStopBuildSection_(sigs, x => devPnlSig(x, 'PRO'), DEV_STAKES.PRO.ETH)); } catch (e) { console.log('DEV daystop error:', e); }
    try { devRenderBlockedFilters(); } catch (e) { console.log('DEV blocked filters error:', e); }

    // Итог — автоматические выводы по срезу (в конце страницы)
    try {
      const insightsEl = document.getElementById('devInsights');
      const insightsCard = document.getElementById('devInsightsCard');
      if (insightsEl && insightsCard) {
        insightsEl.innerHTML = devBuildInsights(sigs, combinedRaw, ethPriceMap, btcPriceMap, dateKeys);
        insightsCard.style.display = 'block';
      }
    } catch (e) { console.log('DEV insights error:', e); }

    devLastUpdatedAt = new Date();
    devRenderUpdatedAt();
  } catch (e) {
    console.log('DEV L30D error:', e);
  }
}

function refreshDevL30d() {
  const btn = document.getElementById('devRefreshBtn');
  btn?.classList.add('spinning');
  allSignalRows = null;
  blockedSignalRows = null;
  mexcSignalRows = null;
  // подытог читает ещё MEXC30signal и 5Msignal - их тоже перечитываем
  mexc30SignalRows = null;
  bybitSignalRows = null;
  devL30dRendered = false;
  // разобранные сигналы веток тоже устарели - иначе кнопка обновит
  // сырые листы, а итоги и график останутся на прежних числах
  Object.keys(devBranchSigCache).forEach(k => delete devBranchSigCache[k]);
  devBranchPnlChartInstance?.destroy();
  devBranchPnlChartInstance = null;
  devWrDailyChartInstance?.destroy();
  devWrDailyChartInstance = null;
  ['l30dDev', 'l30dDevEth', 'l30dDevBtc', 'l30dDrawdown'].forEach(k => {
    pnlChartInstances[k]?.destroy();
    delete pnlChartInstances[k];
  });
  dowChartInstances['devDowChart']?.destroy();
  delete dowChartInstances['devDowChart'];
  renderDevL30d().finally(() => btn?.classList.remove('spinning'));
}

// ===== DOW CHART (WinRate by Day of Week) =====
// daysFilter: число дней назад (30 для L30D), null = все периоды
const dowChartInstances = {};

async function renderDowChart(canvasId, daysFilter, rowsOverride) {
  if (dowChartInstances[canvasId]) return;
  try {
    const rows = rowsOverride || await fetchAllSignals();
    if (!rows || rows.length < 2) return;

    // Day names Mon–Sun (index 0=Mon…6=Sun)
    const dayLabels = [
      t('calc.days.mon'), t('calc.days.tue'), t('calc.days.wed'),
      t('calc.days.thu'), t('calc.days.fri'), t('calc.days.sat'), t('calc.days.sun')
    ];

    // Build cutoff if needed
    let cutoffKey = null;
    if (daysFilter) {
      const now = new Date();
      const cd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysFilter);
      cutoffKey = `${cd.getFullYear()}-${String(cd.getMonth()+1).padStart(2,'0')}-${String(cd.getDate()).padStart(2,'0')}`;
    }

    // dow map: 0=Mon … 6=Sun
    const dowMap = [0,1,2,3,4,5,6].map(() => ({ w: 0, l: 0 }));

    for (let i = 1; i < rows.length; i++) {
      const res = rows[i][COL_RESULT];
      if (res !== 'WIN' && res !== 'LOSE') continue;
      const dateStr = (rows[i][COL_DATE] || '').trim();
      const parts = dateStr.split('.');
      if (parts.length < 3) continue;
      const d = parts[0].padStart(2,'0');
      const m = parts[1].padStart(2,'0');
      const y = parts[2].substring(0,4);
      if (y.length < 4) continue;

      if (cutoffKey) {
        const dk = `${y}-${m}-${d}`;
        if (dk < cutoffKey) continue;
      }

      const dt = new Date(+y, +m - 1, +d);
      if (isNaN(dt.getTime())) continue;
      // getDay(): 0=Sun,1=Mon…6=Sat → convert to Mon-based 0-6
      const raw = dt.getDay(); // 0=Sun
      const idx = raw === 0 ? 6 : raw - 1; // Mon=0…Sun=6
      if (res === 'WIN') dowMap[idx].w++;
      else               dowMap[idx].l++;
    }

    const totals = dowMap.map(d => d.w + d.l);
    const winRates = dowMap.map(d => {
      const tot = d.w + d.l;
      return tot > 0 ? parseFloat((d.w / tot * 100).toFixed(1)) : 0;
    });
    const avgWr = (() => {
      const tw = dowMap.reduce((s,d) => s + d.w, 0);
      const tl = dowMap.reduce((s,d) => s + d.l, 0);
      return (tw + tl) > 0 ? parseFloat((tw / (tw + tl) * 100).toFixed(1)) : 0;
    })();

    const barColors = winRates.map(v => wrRgba(v));
    const borderColors = winRates.map(v => wrHex(v));

    const container = document.getElementById(canvasId)?.parentElement;
    if (!document.getElementById(canvasId)) return;
    const ctx = document.getElementById(canvasId).getContext('2d');
    if (!ctx) return;

    const labelsPlugin = {
      id: 'dowBarLabels_' + canvasId,
      afterDatasetsDraw(chart) {
        const meta = chart.getDatasetMeta(0);
        const c = chart.ctx;
        c.save();
        c.textAlign = 'center';
        meta.data.forEach((bar, i) => {
          const wr = winRates[i];
          const col = wrHex(wr);
          c.fillStyle = '#E8EAFF';
          c.font = '600 10px -apple-system, sans-serif';
          c.fillText(`${wr}%`, bar.x, bar.y - 18);
          c.fillStyle = '#7B84B0';
          c.font = '500 9px -apple-system, sans-serif';
          c.fillText(`(${totals[i]})`, bar.x, bar.y - 6);
        });
        c.restore();
      }
    };

    dowChartInstances[canvasId] = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: dayLabels,
        datasets: [
          {
            data: winRates,
            backgroundColor: barColors,
            borderColor: borderColors,
            borderWidth: 1,
            borderRadius: 4,
            barPercentage: 0.65,
            order: 2
          },
          {
            type: 'line',
            data: dayLabels.map(() => avgWr),
            borderColor: 'rgba(232,234,255,0.35)',
            borderWidth: 1.5,
            borderDash: [5, 4],
            pointRadius: 0,
            fill: false,
            order: 1
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 28 } },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: c => c.datasetIndex === 0
                ? `WR: ${c.parsed.y}%`
                : `Avg: ${c.parsed.y}%`,
              afterLabel: c => c.datasetIndex === 0
                ? `Сигналов: ${totals[c.dataIndex]}`
                : ''
            }
          }
        },
        scales: {
          x: {
            ticks: { color: '#7B84B0', font: { size: 11 } },
            grid: { color: 'rgba(255,255,255,0.04)' }
          },
          y: {
            // диапазон обязан включать безубыток, иначе его черта не попадёт
            // в область рисования и график снова нечем будет мерить
            ...wrAxisRange(winRates.filter(v => v > 0), 10, 5),
            ticks: { color: '#7B84B0', font: { size: 10 }, precision: 0, stepSize: 5, callback: v => Math.round(v) + '%' },
            grid: { color: 'rgba(255,255,255,0.04)' }
          }
        }
      },
      plugins: [labelsPlugin, breakevenLinePlugin()]
    });
  } catch(e) {
    console.log('DOW chart error:', e);
  }
}

// ===== MONTHLY WINRATE CHART (ALL Periods) =====
// canvasId/rowsOverride заданы, потому что тот же разрез строится и для среза
// «с июня 2026»: график там свой, а логика ровно эта.
async function renderMonthlyWrChart(canvasId = 'monthlyWrChart', rowsOverride = null) {
  if (monthlyWrChartInstances[canvasId]) return;
  try {
    const rows = rowsOverride || await fetchAllSignals();
    if (!rows || rows.length < 2) return;

    const monthNames = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const monthMap = {};
    let totalWins = 0, totalLosses = 0;

    for (let i = 1; i < rows.length; i++) {
      const result = rows[i][COL_RESULT];
      if (result !== 'WIN' && result !== 'LOSE') continue;
      const dateStr = (rows[i][COL_DATE] || '').trim();
      const parts = dateStr.split('.');
      if (parts.length < 3) continue;
      const m = parseInt(parts[1], 10);
      const y = parseInt(parts[2].substring(0, 4), 10);
      if (isNaN(m) || isNaN(y) || m < 1 || m > 12) continue;
      const mk = `${y}-${String(m).padStart(2, '0')}`;
      if (!monthMap[mk]) monthMap[mk] = { label: [monthNames[m - 1], `'${String(y).slice(2)}`], wins: 0, losses: 0 };
      if (result === 'WIN') { monthMap[mk].wins++; totalWins++; }
      else { monthMap[mk].losses++; totalLosses++; }
    }

    const sortedKeys = Object.keys(monthMap).sort();
    if (!sortedKeys.length) return;

    const labels = [], wrData = [], counts = [], colors = [];
    for (const mk of sortedKeys) {
      const { label, wins, losses } = monthMap[mk];
      const total = wins + losses;
      const wr = total ? (wins / total * 100) : 0;
      labels.push(label);
      wrData.push(parseFloat(wr.toFixed(1)));
      counts.push(total);
      colors.push(wrHex(wr));
    }

    const avgWr = (totalWins + totalLosses) ? parseFloat((totalWins / (totalWins + totalLosses) * 100).toFixed(1)) : 0;
    // Ось раньше была прибита к 50-90%. Реальные месячные WR живут в узкой
    // полосе вокруг безубытка, поэтому верхняя треть шкалы всегда пустовала, а
    // столбцы жались друг к другу и разница между месяцами не читалась.
    // Считаем диапазон по данным, как у графика WR по часам, и всегда держим
    // в кадре черту безубытка - без неё высота столбца ни о чём не говорит.
    const { min: yMin, max: yMax } = wrAxisRange(wrData, 6, 6);

    const ctx = document.getElementById(canvasId)?.getContext('2d');
    if (!ctx) return;

    const barLabelsPlugin = {
      id: 'monthlyWrBarLabels',
      afterDatasetsDraw(chart) {
        const meta = chart.getDatasetMeta(0);
        const c = chart.ctx;
        c.save();
        c.textAlign = 'center';
        meta.data.forEach((bar, i) => {
          c.fillStyle = '#E8EAFF';
          c.font = '600 11px sans-serif';
          c.fillText(`${wrData[i]}%`, bar.x, bar.y - 20);
          c.fillStyle = '#7B84B0';
          c.font = '500 9px sans-serif';
          c.fillText(`(${counts[i]}s)`, bar.x, bar.y - 8);
        });
        c.restore();
      }
    };

    monthlyWrChartInstances[canvasId] = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { data: wrData, backgroundColor: colors, borderRadius: 4, barPercentage: 0.6, order: 2 },
          { type: 'line', data: labels.map(() => avgWr), borderColor: 'rgba(232,234,255,0.35)', borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0, fill: false, order: 1 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        layout: { padding: { top: 30 } },
        plugins: {
          legend: { display: false },
          tooltip: {
            filter: item => item.datasetIndex === 0,
            callbacks: { label: c => `WR ${c.parsed.y}% · ${counts[c.dataIndex]} signals` }
          }
        },
        scales: {
          x: { ticks: { color: '#7B84B0', font: { size: 10 } }, grid: { display: false } },
          y: { min: yMin, max: yMax, ticks: { color: '#7B84B0', font: { size: 11 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } }
        }
      },
      plugins: [barLabelsPlugin, breakevenLinePlugin()]
    });
  } catch(e) {
    console.log('Monthly WR chart error:', e);
  }
}


// ===== TODAY'S SIGNALS =====
let signalTimerInterval = null;

function todayStr() {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function formatTimerAgo(timeStr) {
  // timeStr = "HH:MM:SS" or "HH:MM"
  if (!timeStr) return '-';
  const parts = timeStr.split(':');
  const h = parseInt(parts[0]) || 0;
  const m = parseInt(parts[1]) || 0;
  const s = parseInt(parts[2]) || 0;

  const now = new Date();
  const signal = new Date();
  signal.setHours(h, m, s, 0);

  let diff = Math.floor((now - signal) / 1000);
  if (diff < 0) diff = 0;

  const hours = Math.floor(diff / 3600);
  const mins  = Math.floor((diff % 3600) / 60);
  const secs  = diff % 60;

  if (hours > 0) return `${hours}${t('sig.ago.h')} ${mins}${t('sig.ago.m')} ${t('sig.ago.word')}`;
  if (mins > 0)  return `${mins}${t('sig.ago.m')} ${secs}${t('sig.ago.s')} ${t('sig.ago.word')}`;
  return `${secs}${t('sig.ago.s')} ${t('sig.ago.word')}`;
}

// Сырые строки нужной ветки -> унифицированный сигнал {dk, time, pair, dir, price, res}.
// dk - дата в формате YYYY-MM-DD (как devDateKey/<input type=date>), чтобы
// список и график сигналов могли фильтроваться по одному и тому же ключу
// независимо от того, из какого листа (ALLsignal/MEXCsignal/BLOCKEDsignal)
// пришла строка.
async function fetchBranchSignals_(branch) {
  // Ветка MEXC - это оба листа сразу: MEXCsignal (10м) и MEXC30signal (30м).
  // Раскладка у них одинаковая, поэтому строки разбираются общим кодом, а
  // порядок задаёт уже сортировка по дате и времени сработки в списке -
  // сигналы двух листов идут вперемешку по времени, а не блоками.
  if (branch === 'MEXC') {
    const sheets = await Promise.all([fetchMexcSignals(), fetchMexc30Signals()]);
    return sheets.flatMap(rows => {
      if (!rows || rows.length < 2) return [];
      return rows.slice(1).map(r => {
        const resIdx = mexcResultIdx_(r);
        if (resIdx < 0) return null;
        const [datePart, timePart] = String(r[0] || '').trim().split(' ');
        const dk = devDateKey(datePart);
        if (!dk) return null;
        const dir = String(r[2] || '').trim().toUpperCase();
        // Лента - по варшавскому времени; момент (UTC) - для маркеров графика.
        const ts = rowUtcMs_(r);
        const p = ts != null ? tzParts_(ts, TZ_HOME) : null;
        return {
          dk: p ? tzDk_(p) : dk, time: p ? `${tzPad_(p.h)}:${tzPad_(p.mi)}:${tzPad_(p.s)}` : sigPadTime_(timePart),
          pair: sigPairBase(r[1]), dir: dir === 'UP' ? 'UP' : 'DOWN', price: r[3] || '', res: String(r[resIdx]).trim(), ts,
        };
      }).filter(Boolean);
    });
  }

  // ByBit 5m - лист 5Msignal; в ленту и на график - только с результатом.
  if (branch === 'BYBIT') {
    const sigs = await bybitSignalsAll_();
    return sigs.filter(s => s.res).map(s => ({
      dk: s.dk, time: `${tzPad_(s.hour)}:${tzPad_(s.minute)}:${tzPad_(s.second)}`,
      pair: s.pair, dir: s.dir, price: s.priceRaw, res: s.res, ts: s.ts,
    }));
  }

  let rows;
  if (branch === 'ALT10m') {
    const raw = await fetchBlockedSignals();
    const marked = (raw && raw.length > 1) ? raw.slice(1).filter(r => r.some(c => String(c).trim() === 'ALT10m')) : [];
    rows = marked.map(devNormalizeBlockedRow);
  } else {
    const raw = await fetchAllSignals();
    rows = (raw && raw.length > 1) ? raw.slice(1) : [];
  }
  return rows.map(r => {
    const res = String(r[COL_RESULT] || '').trim();
    if (!DEV_RESOLVED.has(res)) return null;
    const dk = devDateKey(r[COL_DATE]);
    if (!dk) return null;
    const dir = String(r[2] || '').trim().toUpperCase();
    return { dk, time: sigPadTime_(r[COL_TIME]), pair: sigPairBase(r[1]), dir: dir === 'UP' ? 'UP' : 'DOWN', price: r[3] || '', res, ts: rowUtcMs_(r) };
  }).filter(Boolean);
}

// Диапазон дат периода: endKey - выбранная дата, periodDays - сколько дней
// назад включительно (1 = только endKey, 7 = endKey и 6 дней до него).
function sigPeriodRange_(endKey, periodDays) {
  const [y, m, d] = endKey.split('-').map(Number);
  const end = new Date(y, m - 1, d);
  const start = new Date(end.getTime() - (periodDays - 1) * 86400000);
  const fmt = dt => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  return { startKey: fmt(start), endKey };
}
function sigFmtDk_(dk) {
  const [y, m, d] = dk.split('-');
  return `${d}.${m}.${y}`;
}
function sigFmtDkShort_(dk) {
  const [, m, d] = dk.split('-');
  return `${d}.${m}`;
}
// Google Sheets иногда отдаёт время без ведущего нуля у часа ("7:10:02"
// вместо "07:10:02") - из-за этого сортировка/срез строк по времени как
// по обычной строке ломается (лексикографически "18:.." < "7:.."). Приводим
// к единому формату HH:MM:SS сразу при разборе сигналов, дальше время
// везде можно сравнивать и резать как обычную строку.
function sigPadTime_(t) {
  const m = String(t || '').trim().match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/);
  if (!m) return String(t || '').trim();
  return `${m[1].padStart(2, '0')}:${m[2].padStart(2, '0')}:${(m[3] || '00').padStart(2, '0')}`;
}

async function loadSignalsList() {
  try {
    const branch = SIG_CHART.branch;
    const { startKey, endKey } = sigPeriodRange_(SIG_CHART.date, SIG_CHART.periodDays);
    const multiDay = SIG_CHART.periodDays > 1;
    const sigs = await fetchBranchSignals_(branch);
    const dayRows = sigs.filter(s => s.dk >= startKey && s.dk <= endKey)
      .sort((a, b) => a.dk === b.dk ? a.time.localeCompare(b.time) : a.dk.localeCompare(b.dk));

    const list = document.getElementById('signalsList');

    if (dayRows.length === 0) {
      list.innerHTML = `<div class="signals-empty">${t('sig.empty')}</div>`;
      document.getElementById('signalTimer').textContent = '-';
      return;
    }

    // По последнему ЗАКРЫТОМУ сигналу — живой таймер только для одного дня
    // и сегодняшней даты, иначе показываем сам период вместо "N минут назад".
    const lastRow = dayRows[dayRows.length - 1];
    if (signalTimerInterval) clearInterval(signalTimerInterval);
    if (!multiDay && endKey === devDateKey(todayStr())) {
      const updateTimer = () => {
        document.getElementById('signalTimer').textContent = formatTimerAgo(lastRow.time);
      };
      updateTimer();
      signalTimerInterval = setInterval(updateTimer, 1000);
    } else {
      document.getElementById('signalTimer').textContent = multiDay
        ? `${sigFmtDk_(startKey)} - ${sigFmtDk_(endKey)}`
        : sigFmtDk_(endKey);
    }

    // Render list (newest first) — только закрытые сигналы
    const reversed = [...dayRows].reverse();
    list.innerHTML = reversed.map(s => {
      const pair   = s.pair || '-';
      const dir    = s.dir  || '-';
      const price  = s.price || '';
      const result = s.res  || '';
      const time   = multiDay
        ? `${sigFmtDkShort_(s.dk)} ${s.time.substring(0, 5) || '-'}`   // DD.MM HH:MM
        : (s.time.substring(0, 8) || '-');                             // HH:MM:SS

      const isUp    = dir === 'UP';
      const isWin   = result === 'WIN';
      const isLose  = result === 'LOSE';
      const isHalf  = result === 'WIN & LOSE';
      const dirClass  = isUp ? 'sig-up' : 'sig-down';
      const resClass  = isWin ? 'sig-win' : isLose ? 'sig-lose' : 'sig-pending';
      const dirLabel  = isUp ? '↑ UP' : '↓ DOWN';
      const pairShort = pair;

      const WIN_ICON  = `<svg width="22" height="20" viewBox="0 0 22 20" fill="none" style="vertical-align:-4px">
        <path d="M2 10.5L8 16.5L20 3.5" stroke="#4EFFA0" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.15"/>
        <path d="M2.5 10.9L8.1 16.9L20.3 3.9" stroke="#4EFFA0" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.65"/>
        <path d="M1.7 10L7.7 16L19.7 3" stroke="#4EFFA0" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.9"/>
        <path d="M3 11.3L8.3 16.2L20.6 4.1" stroke="#4EFFA0" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.5"/>
        <path d="M2.2 9.6L7.5 15.5L19.3 2.6" stroke="#4EFFA0" stroke-width="0.8" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.4"/>
      </svg>`;
      const LOSE_ICON = `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" style="vertical-align:-4px">
        <path d="M3 3L17 17M17 3L3 17" stroke="#FF3B6B" stroke-width="5.5" stroke-linecap="round" stroke-opacity="0.15"/>
        <path d="M3.4 2.6L17.4 16.6M16.6 2.6L2.6 16.6" stroke="#FF3B6B" stroke-width="3" stroke-linecap="round" stroke-opacity="0.65"/>
        <path d="M2.6 3.4L16.6 17.4M17.4 3.4L3.4 17.4" stroke="#FF3B6B" stroke-width="2" stroke-linecap="round" stroke-opacity="0.9"/>
        <path d="M3.8 3L17.8 17M17.8 3L3 16.8" stroke="#FF3B6B" stroke-width="1.1" stroke-linecap="round" stroke-opacity="0.5"/>
        <path d="M2.5 3.8L16.2 17.5M17.5 3.8L3.2 17.2" stroke="#FF3B6B" stroke-width="0.8" stroke-linecap="round" stroke-opacity="0.4"/>
      </svg>`;
      const resIcon   = isWin ? WIN_ICON : isLose ? LOSE_ICON : '';
      const resText   = isWin ? 'WIN' : isLose ? 'LOSE' : isHalf ? '50/50' : '-';

      return `<div class="signal-row">
        <span class="sig-time">${time}</span>
        <span class="sig-pair">${pairShort}</span>
        <span class="sig-dir ${dirClass}">${dirLabel}</span>
        <span class="sig-price">${price}</span>
        <span class="sig-res ${resClass}">${resIcon}${resText}</span>
      </div>`;
    }).join('');

    // Summary line (WIN & LOSE excluded from WR calculation)
    const wins   = dayRows.filter(s => s.res === 'WIN').length;
    const losses = dayRows.filter(s => s.res === 'LOSE').length;
    const wr     = (wins + losses) > 0 ? Math.round(wins / (wins + losses) * 100) : 0;
    const summary = document.createElement('div');
    summary.className = 'signals-summary' + ((wins + losses) > 0 ? (wr >= 60 ? ' sig-wr-good' : wr < 45 ? ' sig-wr-bad' : '') : '');
    summary.innerHTML = `${t('sig.sum.total')}: <b>${dayRows.length}</b> &nbsp;·&nbsp; WIN: <b class="wr-green">${wins}</b> &nbsp;·&nbsp; LOSE: <b class="wr-red">${losses}</b> &nbsp;·&nbsp; WR: <b>${wr}%</b>`;
    list.prepend(summary);

  } catch(e) {
    console.log('Signals error:', e);
    document.getElementById('signalsList').innerHTML = `<div class="signals-empty">${t('sig.error')}</div>`;
  }
}

// ===== ГРАФИК «СИГНАЛЫ СЕГОДНЯ» (BTC / ETH) =====
// Свечи 15m + маркеры по результату: WIN UP зелёный / WIN DOWN красный / LOSE серый / 50-50 жёлтый.
// Маркеры строятся ТОЛЬКО по закрытым сигналам — живые (без результата) на график не попадают.
const SIG_CHART = { coin: 'ETH', branch: 'PRO', date: devDateKey(todayStr()), periodDays: 1, tf: '5m', rendered: false };
// Сколько дней реально может отдать fetchSigCandles на 5m (5 чанков по 1500 свечей × 5м;
// консервативный лимит держим одинаковым и для 15m, с запасом).
const SIG_MAX_CANDLE_DAYS = 25;
const SIG_CANDLE_CACHE = {};        // { "ETH_2026-07-31": candles[] }
const SIG_MARK_COLOR = { winUp: '#4EFFA0', winDown: '#FF5272', lose: '#7B84B0', half: '#FFD166' };
// Сдвиг времени таблицы относительно UTC, в минутах (прибавляется к времени из таблицы).
//   null  = авто-подбор по цене входа (по умолчанию, обычно угадывает сам)
//   число = зафиксировать вручную, если маркеры смещены:
//           -180 если время в таблице по UTC+3 (Москва), -120 для UTC+2, 0 для UTC
const SIG_TZ_OVERRIDE_MIN = null;

function sigPairBase(p) {
  return String(p || '').toUpperCase().replace('USDT.P', '').replace('USDT', '').replace('.P', '').trim();
}
function sigPrecisionFor(price) {
  if (price >= 100) return { precision: 2, minMove: 0.01 };
  if (price >= 1)   return { precision: 4, minMove: 0.0001 };
  return { precision: 6, minMove: 0.000001 };
}

// Маркеры за выбранный период (startKey..endKey включительно) по монете.
// Таймзону таблицы не угадываем — подбираем сдвиг времени так, чтобы цена
// входа попадала в диапазон свечи (авто-калибровка).
// tfSec — длительность свечи в секундах (5m = 300, 15m = 900).
// sigs — унифицированные сигналы нужной ветки (см. fetchBranchSignals_).
function buildSignalMarkers(allSigs, coin, startKey, endKey, candles, tfSec) {
  tfSec = tfSec || 300;
  const sigs = [];
  for (const s of allSigs) {
    if (s.dk < startKey || s.dk > endKey || s.pair !== coin) continue;
    const [yy, mo, dd] = s.dk.split('-').map(Number);
    const price = parseFloat(String(s.price).replace(',', '.')) || 0;
    const tp = (s.time || '0:0:0').split(':');
    const hh = parseInt(tp[0]) || 0, mm = parseInt(tp[1]) || 0, ss = parseInt(tp[2]) || 0;
    // Момент сигнала известен в UTC - ставим маркер прямо по нему. Иначе
    // время листа читается как UTC и сдвиг подбирается ниже.
    const utc = s.ts != null;
    const baseUnix = utc ? Math.floor(s.ts / 1000) : Math.floor(Date.UTC(yy, mo - 1, dd, hh, mm, ss) / 1000);
    sigs.push({ baseUnix, dir: s.dir, res: s.res, price, utc });
  }
  if (!sigs.length || !candles.length) return [];

  const byTime = new Map(candles.map(c => [c.time, c]));
  const bucketOf = (s, off) => Math.floor((s.baseUnix + off * 60) / tfSec) * tfSec;
  const inCandle = (s, off) => {
    const c = byTime.get(bucketOf(s, off));
    return c && s.price >= c.low && s.price <= c.high;
  };

  // Один сдвиг на весь период ломался на переходе на зимнее время: половина
  // маркеров вставала на час мимо. С моментом в UTC сдвиг не нужен.
  let off;
  if (sigs.every(s => s.utc)) {
    off = 0;
  } else if (SIG_TZ_OVERRIDE_MIN != null) {
    off = SIG_TZ_OVERRIDE_MIN;
  } else {
    // авто-подбор: только целочасовые сдвиги (реальные таймзоны), оценка по попаданию цены в свечу
    let best = { off: 0, hits: -1 };
    for (let h = -12; h <= 14; h++) {
      const o = h * 60;
      let hits = 0;
      for (const s of sigs) if (inCandle(s, o)) hits++;
      if (hits > best.hits || (hits === best.hits && Math.abs(o) < Math.abs(best.off))) best = { off: o, hits };
    }
    off = best.hits > 0 ? best.off : 0;   // нет ни одного совпадения -> ставим как есть (UTC)
  }

  return sigs.map(s => {
    const bucket = bucketOf(s, off);
    const isUp = s.dir === 'UP';
    let color;
    if (s.res === 'WIN') color = isUp ? SIG_MARK_COLOR.winUp : SIG_MARK_COLOR.winDown;
    else if (s.res === 'LOSE') color = SIG_MARK_COLOR.lose;
    else color = SIG_MARK_COLOR.half;
    return {
      time: bucket,
      position: isUp ? 'belowBar' : 'aboveBar',
      color,
      shape: isUp ? 'arrowUp' : 'arrowDown',
      size: 1,
    };
  }).sort((a, b) => a.time - b.time);
}

// Свечи 5m/15m для графика «Сигналы сегодня» (Binance fapi -> Bybit). Отдельно от 15m-движка Лаборатории.
async function sigFetch(u, ms) {
  const ac = (typeof AbortController !== 'undefined') ? new AbortController() : null;
  const t = ac ? setTimeout(() => ac.abort(), ms) : null;
  try { return await fetch(u, ac ? { signal: ac.signal } : {}); }
  finally { if (t) clearTimeout(t); }
}
// tf: '5m' | '15m' — оба значения валидны как есть для Binance interval,
// для Bybit interval передаётся числом минут ('5'/'15').
// Токенизированные "акции" ветки MEXC (SPCX и т.п.) торгуются у MEXC как
// отдельный продукт "event futures" - обычной пары на Binance/Bybit для
// них не существует, поэтому для таких активов нужен третий, собственный
// источник свечей.
// Тикер на бирже НЕ совпадает с коротким ключом сигнала: у MEXC акции
// подписаны иначе (см. config.example.json и README исполнителя -
// "У MEXC символ SPCX называется SPCXSTOCK_USDT", там же для исполнителя
// заведена карта symbols с тем же смыслом). Здесь она нужна для того же -
// собрать правильный символ для публичного kline-эндпоинта.
const SIG_MEXC_CONTRACT_SYMBOLS = { SPCX: 'SPCXSTOCK' };

// Публичный контрактный kline-эндпоинт MEXC, символ через подчёркивание
// ("SPCXUSDT" -> база "SPCX" -> биржевой тикер "SPCXSTOCK" -> "SPCXSTOCK_USDT"),
// время в секундах, ответ - колонки, а не строки.
async function fetchMexcContractCandles(sym, days, tf) {
  const base = sym.replace(/USDT$/, '');
  const mexcBase = SIG_MEXC_CONTRACT_SYMBOLS[base] || base;
  const mexcSym = `${mexcBase}_USDT`;
  const interval = tf === '15m' ? 'Min15' : 'Min5';
  const end = Math.floor(Date.now() / 1000);
  const start = end - days * 86400;
  const u = `https://contract.mexc.com/api/v1/contract/kline/${mexcSym}?interval=${interval}&start=${start}&end=${end}`;
  const r = await sigFetch(u, 9000);
  if (!r.ok) throw new Error('mexc contract ' + r.status);
  const j = await r.json();
  const d = j && j.data;
  if (!d || !Array.isArray(d.time) || !d.time.length) throw new Error('mexc contract empty');
  const out = [];
  for (let i = 0; i < d.time.length; i++) {
    out.push({ time: d.time[i], open: +d.open[i], high: +d.high[i], low: +d.low[i], close: +d.close[i] });
  }
  return out;
}

async function fetchSigCandles(sym, days, tf) {
  tf = tf || '5m';
  const bybitInterval = tf === '15m' ? '15' : '5';
  // Binance USDT-M futures
  try {
    const end = Date.now(); let start = end - days * 864e5; const out = [];
    for (let it = 0; it < 5 && start < end; it++) {
      const u = `https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${tf}&limit=1500&startTime=${start}`;
      const r = await sigFetch(u, 9000); if (!r.ok) throw new Error('fapi ' + r.status);
      const chunk = await r.json(); if (!chunk.length) break;
      out.push(...chunk); start = chunk[chunk.length - 1][0] + 1;
      if (chunk.length < 1500) break;
    }
    if (out.length) return out.map(k => ({ time: Math.floor(k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4] }));
  } catch (e) { /* фолбэк ниже */ }
  // Bybit linear (последние ~1000 свечей)
  try {
    const u = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${sym}&interval=${bybitInterval}&limit=1000`;
    const r = await sigFetch(u, 9000);
    if (r.ok) {
      const j = await r.json(); const list = (j.result && j.result.list) || [];
      if (list.length) return list.slice().reverse().map(k => ({ time: Math.floor(+k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4] }));
    }
  } catch (e) {}
  // MEXC contract (для активов вроде SPCX, недоступных ни на Binance, ни на Bybit)
  try {
    return await fetchMexcContractCandles(sym, days, tf);
  } catch (e) {}
  throw new Error('no klines');
}

// мини-статистика по выбранной монете за сегодня
function sigCoinStat(sigs, coin, startKey, endKey) {
  const day = sigs.filter(s => s.dk >= startKey && s.dk <= endKey && s.pair === coin);
  const wins = day.filter(s => s.res === 'WIN').length;
  const losses = day.filter(s => s.res === 'LOSE').length;
  const resolved = day.length;
  const wr = (wins + losses) > 0 ? Math.round(wins / (wins + losses) * 100) : null;
  return { resolved, wins, losses, wr };
}

async function renderSignalChart(force) {
  const el = document.getElementById('sigChart');
  if (!el) return;
  const coin = SIG_CHART.coin;
  const tf = SIG_CHART.tf || '5m';
  if (!SIG_CHART.date) SIG_CHART.date = devDateKey(todayStr());
  const { startKey, endKey } = sigPeriodRange_(SIG_CHART.date, SIG_CHART.periodDays);
  const statEl = document.getElementById('sigChartStat');

  if (!window.LiveChart || !window.LightweightCharts) {
    el.innerHTML = '<div class="sig-chart-msg">График недоступен</div>';
    return;
  }
  el.innerHTML = '<div class="sig-chart-msg">Загрузка графика...</div>';

  try {
    const todayKey = devDateKey(todayStr());
    const daysBack = Math.max(0, Math.round((new Date(todayKey) - new Date(startKey)) / 86400000));

    const sigs = await fetchBranchSignals_(SIG_CHART.branch);

    if (daysBack > SIG_MAX_CANDLE_DAYS) {
      el.innerHTML = `<div class="sig-chart-msg">Свечи доступны только за последние ~${SIG_MAX_CANDLE_DAYS} дней - список сигналов ниже за выбранный период есть</div>`;
    } else {
      const cacheKey = [coin, tf, startKey, endKey].join('_');
      let candles = SIG_CANDLE_CACHE[cacheKey];
      if (!candles || force) {
        candles = await fetchSigCandles(coin + 'USDT', daysBack + 3, tf);
        SIG_CANDLE_CACHE[cacheKey] = candles;
      }
      if (!candles || !candles.length) {
        el.innerHTML = '<div class="sig-chart-msg">Нет данных по свечам</div>';
      } else {
        // шаг свечи в секундах (5m = 300, 15m = 900) — берём из реального интервала данных
        let tfSec = tf === '15m' ? 900 : 300;
        for (let i = 1; i < candles.length; i++) { const d = candles[i].time - candles[i - 1].time; if (d > 0) { tfSec = d; break; } }

        const markers = buildSignalMarkers(sigs, coin, startKey, endKey, candles, tfSec);
        const prec = sigPrecisionFor(candles[candles.length - 1].close);

        // Фокусируем видимую область на выбранном периоде (с запасом в час с каждой стороны).
        // Для "сегодня, 1 день" оставляем автоскролл к последним барам как раньше.
        const [sy, sm, sd] = startKey.split('-').map(Number);
        const [ey, em, ed] = endKey.split('-').map(Number);
        const rangeStart = Math.floor(Date.UTC(sy, sm - 1, sd, 0, 0, 0) / 1000);
        const rangeEnd = Math.floor(Date.UTC(ey, em - 1, ed, 0, 0, 0) / 1000) + 86400;
        const visibleRange = (endKey === todayKey && SIG_CHART.periodDays === 1)
          ? undefined : { from: rangeStart - 3600, to: rangeEnd + 3600 };

        el.innerHTML = '';
        requestAnimationFrame(() => {
          window.LiveChart.renderInto(el, { candles, markers, precision: prec, viewBars: 150, visibleRange });
        });
      }
    }

    if (statEl) {
      const s = sigCoinStat(sigs, coin, startKey, endKey);
      const wrTxt = s.wr == null ? '-' : s.wr + '%';
      statEl.className = 'sig-chart-stat' + (s.wr == null ? '' : s.wr >= 60 ? ' sig-wr-good' : s.wr < 45 ? ' sig-wr-bad' : '');
      statEl.innerHTML = `${coin}: <b>${s.resolved}</b> &nbsp;·&nbsp; WIN <b class="wr-green">${s.wins}</b> &nbsp;·&nbsp; LOSE <b class="wr-red">${s.losses}</b> &nbsp;·&nbsp; WR <b>${wrTxt}</b>`;
    }
    SIG_CHART.rendered = true;
  } catch (e) {
    console.log('Signal chart error:', e);
    el.innerHTML = '<div class="sig-chart-msg">Не удалось загрузить график</div>';
  }
}

function ensureSignalChart() {
  if (!SIG_CHART.rendered) renderSignalChart(false);
}

// SPCX сигналы приходят только с ветки MEXC (лист MEXCsignal/MEXC30signal),
// поэтому кнопка монеты показывается только там. При уходе с MEXC, если
// SPCX был выбран, откатываем на ETH - иначе график молча пытался бы
// тянуть свечи по паре, которой в других ветках нет.
function sigUpdateSpcxVisibility_(branch) {
  const btn = document.getElementById('sigSpcxBtn');
  if (!btn) return;
  const show = branch === 'MEXC';
  btn.style.display = show ? '' : 'none';
  if (!show && SIG_CHART.coin === 'SPCX') {
    SIG_CHART.coin = 'ETH';
    const seg = document.getElementById('sigAssetSeg');
    if (seg) seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.coin === 'ETH'));
  }
}

function initSignalChartUI() {
  const seg = document.getElementById('sigAssetSeg');
  if (seg) {
    seg.querySelectorAll('button[data-coin]').forEach(btn => {
      btn.addEventListener('click', () => {
        const coin = btn.getAttribute('data-coin');
        if (coin === SIG_CHART.coin) return;
        SIG_CHART.coin = coin;
        seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
        if (tg) tg.HapticFeedback?.selectionChanged?.();
        renderSignalChart(false);
      });
    });
  }

  const branchSeg = document.getElementById('sigBranchSeg');
  if (branchSeg) {
    branchSeg.querySelectorAll('button[data-branch]').forEach(btn => {
      btn.addEventListener('click', () => {
        const branch = btn.getAttribute('data-branch');
        if (branch === SIG_CHART.branch) return;
        SIG_CHART.branch = branch;
        branchSeg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
        sigUpdateSpcxVisibility_(branch);
        if (tg) tg.HapticFeedback?.selectionChanged?.();
        loadSignalsList();
        renderSignalChart(true);
      });
    });
  }
  sigUpdateSpcxVisibility_(SIG_CHART.branch);

  const dateInput = document.getElementById('sigDateInput');
  if (dateInput) {
    const todayKey = devDateKey(todayStr());
    dateInput.value = SIG_CHART.date;
    dateInput.max = todayKey;
    dateInput.addEventListener('change', () => {
      if (!dateInput.value) return;
      SIG_CHART.date = dateInput.value;
      loadSignalsList();
      renderSignalChart(true);
    });
  }

  const periodSeg = document.getElementById('sigPeriodSeg');
  if (periodSeg) {
    periodSeg.querySelectorAll('button[data-days]').forEach(btn => {
      btn.addEventListener('click', () => {
        const days = parseInt(btn.getAttribute('data-days'), 10);
        if (days === SIG_CHART.periodDays) return;
        SIG_CHART.periodDays = days;
        periodSeg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
        if (tg) tg.HapticFeedback?.selectionChanged?.();
        loadSignalsList();
        renderSignalChart(true);
      });
    });
  }

  const tfSeg = document.getElementById('sigTfSeg');
  if (tfSeg) {
    tfSeg.querySelectorAll('button[data-tf]').forEach(btn => {
      btn.addEventListener('click', () => {
        const tf = btn.getAttribute('data-tf');
        if (tf === SIG_CHART.tf) return;
        SIG_CHART.tf = tf;
        tfSeg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
        if (tg) tg.HapticFeedback?.selectionChanged?.();
        renderSignalChart(true);
      });
    });
  }
}

// ===== REFRESH HOME =====
function refreshHome() {
  const btn = document.querySelector('.refresh-btn');
  btn.classList.add('spinning');
  // Reset caches so data reloads
  analL7dRows = null;
  allSignalRows = null;
  blockedSignalRows = null;
  bybitSignalRows = null;
  devL30dRendered = false;
  dowChartInstances['devDowChart']?.destroy();
  delete dowChartInstances['devDowChart'];
  Object.values(pnlChartInstances).forEach(c => c?.destroy());
  Object.keys(pnlChartInstances).forEach(k => delete pnlChartInstances[k]);
  Object.values(monthlyWrChartInstances).forEach(c => c?.destroy());
  Object.keys(monthlyWrChartInstances).forEach(k => delete monthlyWrChartInstances[k]);
  wrDailyChartInstance?.destroy();
  wrDailyChartInstance = null;
  allpRowsCache = null;
  eraRowsCache = null;
  periodCmpRendered = false;
  Object.keys(devBranchSigCache).forEach(k => delete devBranchSigCache[k]);
  Object.values(hourWrChartInstances).forEach(c => c?.destroy());
  Object.keys(hourWrChartInstances).forEach(k => delete hourWrChartInstances[k]);
  // графики DEV-блока охраняются собственными флагами, поэтому общий
  // сброс кэшей обязан гасить и их - иначе останутся старые числа
  devBranchPnlChartInstance?.destroy();
  devBranchPnlChartInstance = null;
  devWrDailyChartInstance?.destroy();
  devWrDailyChartInstance = null;
  Object.keys(SIG_CANDLE_CACHE).forEach(k => delete SIG_CANDLE_CACHE[k]);
  SIG_CHART.rendered = false;
  Promise.all([loadStatsPreview(), loadSignalsList(), loadHomePnl_()]).finally(() => {
    btn.classList.remove('spinning');
    if (currentPage === 'futures-prediction') renderSignalChart(true);
  });
}

// ===== CALCULATOR =====
function initCalculator() {
  const ethSel = document.getElementById('calcEthBet');
  const btcSel = document.getElementById('calcBtcBet');
  if (!ethSel || !btcSel) return;

  for (let v = 5; v <= PRO_STAKE_MAX.ETH; v += 5) {
    const o = document.createElement('option');
    o.value = o.textContent = v;
    ethSel.appendChild(o);
  }
  for (let v = 5; v <= PRO_STAKE_MAX.BTC; v += 5) {
    const o = document.createElement('option');
    o.value = o.textContent = v;
    btcSel.appendChild(o);
  }
  calcSyncProfile_();

  const hoursGrid = document.getElementById('calcHoursGrid');
  let hoursHtml = '';
  for (let h = 0; h < 24; h++) {
    const checked = (h >= 8 && h <= 22) ? 'checked' : '';
    hoursHtml += `<label class="calc-hour-item"><span class="calc-hour-lbl">${String(h).padStart(2,'0')}</span><input type="checkbox" class="calc-cb" id="calcH${h}" ${checked}></label>`;
  }
  hoursGrid.innerHTML = hoursHtml;

  const daysGrid = document.getElementById('calcDaysGrid');
  const dayNames = [t('calc.days.mon'),t('calc.days.tue'),t('calc.days.wed'),t('calc.days.thu'),t('calc.days.fri'),t('calc.days.sat'),t('calc.days.sun')];
  let daysHtml = '';
  for (let d = 0; d < 7; d++) {
    const checked = d < 5 ? 'checked' : '';
    daysHtml += `<label class="calc-hour-item"><span class="calc-hour-lbl">${dayNames[d]}</span><input type="checkbox" class="calc-cb" id="calcD${d+1}" ${checked}></label>`;
  }
  daysGrid.innerHTML = daysHtml;
  daysGrid.querySelectorAll('.calc-cb').forEach(cb => cb.addEventListener('change', calcSyncDayPresets_));
  calcSyncDayPresets_();

  // Период по умолчанию - от перехода на новую систему подачи сигналов.
  // Более ранняя история описывает другую стратегию, и расчёт по ней
  // отвечал бы на вопрос про алгоритмы, которых уже нет.
  calcResetPeriod();

  // Direction toggle buttons — default ALL
  document.querySelectorAll('.calc-dir-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.calc-dir-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // Сводка настроек для новичка: любое изменение направления, часов или
  // дней (вручную, пресетом, «лучшими часами») доходит сюда всплытием.
  const card = document.getElementById('calcCard');
  if (card) {
    card.addEventListener('change', calcAdvSummary_);
    card.addEventListener('click', calcAdvSummary_);
  }
  calcAdvSummary_();
  calcCmpInit_();
  for (const id of ['calcDateFrom', 'calcDateTo']) document.getElementById(id)?.addEventListener('change', calcSyncRange_);
}

// Сброс периода: «С» - начало новой системы (та же константа, что у среза
// «Новая система», чтобы даты не разъехались), «По» - сегодня.
function calcResetPeriod() {
  const dateFrom = document.getElementById('calcDateFrom');
  const dateTo   = document.getElementById('calcDateTo');
  if (!dateFrom || !dateTo) return;
  // Сегодня - по местному времени: toISOString дал бы дату по UTC, и после
  // полуночи по Варшаве «по» отставало бы на день.
  const todayStr = calcLocalDk_(new Date());
  dateFrom.min = dateTo.min = CALC_DATA_SINCE;
  dateFrom.max = todayStr;
  dateTo.max   = todayStr;
  dateFrom.value = ERA_SINCE_DK;
  dateTo.value   = todayStr;
  calcSyncRange_();
}

// ===== ГОТОВЫЕ ПЕРИОДЫ: ALL / 6M / 3M / 1M =====
// Данные в листе начинаются с июля 2025: раньше выбирать нечего, поэтому
// и календарь, и ALL упираются в эту дату.
const CALC_DATA_SINCE = '2025-07-01';
const CALC_RANGES = { ALL: 0, '6M': 6, '3M': 3, '1M': 1 };

function calcLocalDk_(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Начало окна «N месяцев назад»: 31 марта минус месяц - последний день
// февраля, а не 3 марта.
function calcRangeFrom_(code) {
  const n = CALC_RANGES[code];
  if (!n) return CALC_DATA_SINCE;
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - n, 1);
  d.setDate(Math.min(now.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  const dk = calcLocalDk_(d);
  return dk < CALC_DATA_SINCE ? CALC_DATA_SINCE : dk;
}
function calcSetRange(code) {
  const f = document.getElementById('calcDateFrom'), to = document.getElementById('calcDateTo');
  if (!f || !to) return;
  f.value = calcRangeFrom_(code);
  to.value = calcLocalDk_(new Date());
  calcSyncRange_();
}
// Даты раньше начала данных подтягиваем к нему (календарь не везде держит
// min - вручную дату можно вбить любую) и подсвечиваем кнопку, если
// период совпадает с готовым.
function calcSyncRange_() {
  const f = document.getElementById('calcDateFrom'), to = document.getElementById('calcDateTo');
  if (!f || !to) return;
  if (f.value && f.value < CALC_DATA_SINCE) f.value = CALC_DATA_SINCE;
  if (to.value && to.value < CALC_DATA_SINCE) to.value = CALC_DATA_SINCE;
  const today = calcLocalDk_(new Date());
  document.querySelectorAll('#calcRangeSeg button').forEach(b =>
    b.classList.toggle('active', to.value === today && f.value === calcRangeFrom_(b.dataset.range)));
}

// ===== НАСТРОЙКИ КАЛЬКУЛЯТОРА В РЕЖИМЕ НОВИЧКА =====
// Направление, часы и дни новичку не показываем, но расчёт идёт по ним -
// поэтому они свёрнуты в одну строку-сводку, а не убраны. Иначе цифры
// получались бы по фильтрам, которых человек не видит и не может снять.
function calcAdvSummary_() {
  const el = document.getElementById('calcAdvSum');
  if (!el) return;
  const dirBtn = document.querySelector('.calc-dir-btn.active');
  const dir = dirBtn ? dirBtn.dataset.dir : 'ALL';
  const dirTxt = dir === 'UP' ? 'UP ↑' : dir === 'DOWN' ? 'DOWN ↓' : t('calc.adv.all');
  const hours = [], days = [];
  for (let h = 0; h < 24; h++) if (document.getElementById('calcH' + h)?.checked) hours.push(h);
  for (let d = 1; d <= 7; d++) if (document.getElementById('calcD' + d)?.checked) days.push(d);
  const dayNames = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(k => t('calc.days.' + k));
  el.textContent =
    `${t('calc.adv.dir')}: ${dirTxt} · ` +
    `${t('calc.adv.hours')}: ${calcRanges_(hours, 24, h => String(h).padStart(2, '0'))} · ` +
    `${t('calc.adv.days')}: ${calcRanges_(days, 7, d => dayNames[d - 1])}`;
}
// [8,9,10,15] -> «08–10, 15»; все или ни одного - словом.
function calcRanges_(list, total, fmt) {
  if (!list.length) return t('calc.adv.none');
  if (list.length === total) return t('calc.adv.all');
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    out.push(j > i ? fmt(list[i]) + '–' + fmt(list[j]) : fmt(list[i]));
    i = j;
  }
  return out.join(', ');
}
function calcAdvToggle() {
  const adv = document.getElementById('calcAdv');
  const btn = document.getElementById('calcAdvToggle');
  if (!adv) return;
  const open = !adv.classList.contains('open');
  adv.classList.toggle('open', open);
  if (btn) { btn.classList.toggle('open', open); btn.setAttribute('aria-expanded', String(open)); }
}

// ===== РЕКОМЕНДАЦИЯ ПО ЧАСАМ =====
// Калькулятор позволяет отметить любые часы, но какие именно отмечать - из
// него не видно. Считаем винрейт по часам на той же выборке, что стоит в
// периоде по умолчанию (с перехода на новую систему), и делим часы на три
// группы относительно безубытка. Час читаем ровно теми же колонками, что и
// сам калькулятор, - иначе рекомендация советовала бы одно, а расчёт считал
// по другому.
const CALC_REC = {
  key: null, decided: 0,
  hours: { good: [], bad: [], flat: [], min: 0, basis: '' },
  days:  { good: [], bad: [], flat: [], min: 0, basis: '' },
};

// Отмеченные дни (1=Пн … 7=Вс) и часы - в том же виде, в каком их читает расчёт.
function calcActiveDays_() {
  const on = new Set();
  for (let d = 1; d <= 7; d++) if (document.getElementById(`calcD${d}`)?.checked) on.add(d);
  return on;
}
function calcActiveHours_() {
  const on = new Set();
  for (let h = 0; h < 24; h++) if (document.getElementById(`calcH${h}`)?.checked) on.add(h);
  return on;
}

function calcDayNames_() {
  return [t('calc.days.mon'), t('calc.days.tue'), t('calc.days.wed'),
          t('calc.days.thu'), t('calc.days.fri'), t('calc.days.sat'), t('calc.days.sun')];
}

// Раскладывает выборку на корзины и делит их на три группы относительно
// безубытка. Порог значимости привязан к объёму: на трёх месяцах и на двух
// годах «достаточно сигналов» - это разные числа.
function calcSplitBuckets_(buckets, decided, cap) {
  const min = Math.min(cap, Math.max(12, Math.round(decided / buckets.length * 0.35)));
  const good = [], bad = [], flat = [];
  buckets.forEach((b, i) => {
    const n = b.w + b.l;
    if (n < min) return;
    const wr = b.w / n * 100;
    const item = { i, wr, n };
    if (wr >= WR_GREEN) good.push(item);
    else if (wr < WR_BREAKEVEN) bad.push(item);
    else flat.push(item);
  });
  good.sort((x, y) => y.wr - x.wr);
  bad.sort((x, y) => x.wr - y.wr);
  return { good, bad, flat, min };
}

async function calcComputeRecommendations_() {
  // Каждая ось считается при текущем выборе другой: часы - по отмеченным дням,
  // дни - по отмеченным часам. Иначе совет расходится с расчётом: час,
  // вытянутый выходными, попадал бы в «лучшие», а считалось бы по будням.
  // Дни в рейтинге перебираются ВСЕ, включая снятые, - иначе снятый день
  // никогда не смог бы вернуться в рекомендацию.
  const days = calcActiveDays_();
  const hours = calcActiveHours_();
  const key = [...days].sort().join(',') + '|' + [...hours].sort((x, y) => x - y).join(',') + '|' + tzUser();
  if (CALC_REC.key === key) return CALC_REC;

  const rows = rowsInUserTz_(await fetchAllSignals());
  if (!rows || rows.length < 2) return CALC_REC;
  const since = new Date(+ERA_SINCE_DK.slice(0, 4), +ERA_SINCE_DK.slice(5, 7) - 1, +ERA_SINCE_DK.slice(8, 10));

  const hourBuckets = Array.from({ length: 24 }, () => ({ w: 0, l: 0 }));
  const dayBuckets  = Array.from({ length: 7 },  () => ({ w: 0, l: 0 }));
  let decided = 0, hourDecided = 0, dayDecided = 0;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const res = row[COL_RESULT] || '';
    if (res !== 'WIN' && res !== 'LOSE') continue;
    const dt = calcParseDate(row[COL_DATE]);
    if (!dt || dt < since) continue;
    const hour = calcExtractHour(row[COL_TIME] || row[19] || row[17]);
    if (isNaN(hour)) continue;
    const raw = dt.getDay();                   // 0=Вс
    const dow = raw === 0 ? 7 : raw;           // 1=Пн … 7=Вс
    const win = res === 'WIN';
    decided++;
    if (!days.size || days.has(dow)) {
      if (win) hourBuckets[hour].w++; else hourBuckets[hour].l++;
      hourDecided++;
    }
    if (!hours.size || hours.has(hour)) {
      if (win) dayBuckets[dow - 1].w++; else dayBuckets[dow - 1].l++;
      dayDecided++;
    }
  }

  const names = calcDayNames_();
  const listDays = set => (set.size === 7 || !set.size) ? t('calc.rec.alldays')
                                                       : [...set].sort().map(d => names[d - 1]).join(', ');
  const listHours = set => (set.size === 24 || !set.size) ? t('calc.rec.allhours')
                                                         : `${set.size} ${t('calc.rec.hoursword')}`;

  const hourSplit = calcSplitBuckets_(hourBuckets, hourDecided, 40);
  const daySplit  = calcSplitBuckets_(dayBuckets,  dayDecided, 200);

  Object.assign(CALC_REC, {
    key, decided,
    hours: { ...hourSplit, basis: listDays(days) },
    days:  { ...daySplit,  basis: listHours(hours) },
  });
  return CALC_REC;
}

function calcRecHtml_(rec) {
  if (!rec.decided) return `<div class="calc-rec-empty">${t('calc.rec.nodata')}</div>`;
  const names = calcDayNames_();
  const hLbl = x => String(x.i).padStart(2, '0');
  const dLbl = x => names[x.i];
  const fmt = lbl => x => `<span class="calc-rec-h">${lbl(x)}</span> ${Math.round(x.wr)}%<span class="calc-rec-n">n=${x.n}</span>`;
  const p = (cls, html) => `<p class="calc-rec-line${cls ? ' ' + cls : ''}">${html}</p>`;

  // Одна секция: заголовок оси, под ним основа расчёта и три группы.
  const section = (title, basisLabel, basisValue, part, lbl, emptyKey) => {
    const out = [p('calc-rec-hdr',
      `${title} <span class="calc-rec-basis">(${basisLabel} ${basisValue} · ${t('calc.rec.min')} ${part.min} ${t('calc.rec.signals')})</span>`)];
    out.push(part.good.length
      ? p('good', `${t('calc.rec.good')}: ${part.good.map(fmt(lbl)).join(' · ')}`)
      : p('', t(emptyKey)));
    if (part.bad.length) out.push(p('bad', `${t('calc.rec.bad')}: ${part.bad.map(fmt(lbl)).join(' · ')}`));
    if (part.flat.length) out.push(p('', `${t('calc.rec.flat')}: ${part.flat.map(lbl).join(', ')}.`));
    return out.join('');
  };

  return [
    p('', `${t('calc.rec.intro')} <b>${rec.decided}</b>.`),
    section(t('calc.rec.hdr.hours'), t('calc.rec.basis.days'), rec.hours.basis, rec.hours, hLbl, 'calc.rec.nogood'),
    section(t('calc.rec.hdr.days'), t('calc.rec.basis.hours'), rec.days.basis, rec.days, dLbl, 'calc.rec.nogoodday'),
    p('calc-rec-warn', t('calc.rec.warn')),
  ].join('');
}

async function calcToggleRec() {
  const box = document.getElementById('calcRecBox');
  const btn = document.getElementById('calcRecToggle');
  if (!box || !btn) return;
  const open = box.style.display !== 'none' && box.style.display !== '';
  if (open) { box.style.display = 'none'; btn.classList.remove('open'); return; }
  box.style.display = 'block';
  btn.classList.add('open');
  box.innerHTML = `<div class="calc-rec-line">${t('calc.loading')}</div>`;
  const rec = await calcComputeRecommendations_();
  box.innerHTML = calcRecHtml_(rec);
  calcSyncDayPresets_();
}

// Отмечает ровно рекомендованные часы и снимает остальные. Часы «около
// безубытка» не включаем: они не портят результат, но и не улучшают его,
// а смысл кнопки - показать, что даёт отбор по успешности.
// Отмечает ровно рекомендованные корзины и снимает остальные. «Около
// безубытка» не включаем: они не портят результат, но и не улучшают его, а
// смысл кнопки - показать, что даёт отбор по успешности.
async function calcApplyBest(axis) {
  const btn = document.getElementById(axis === 'days' ? 'calcApplyDays' : 'calcRecApply');
  if (btn) btn.disabled = true;
  const box = document.getElementById('calcRecBox');
  try {
    const rec = await calcComputeRecommendations_();
    const part = rec[axis];
    if (!part || !part.good.length) {
      // Нечего применять - раскрываем текст, чтобы было видно почему.
      if (box) { box.style.display = 'block'; box.innerHTML = calcRecHtml_(rec); }
      document.getElementById('calcRecToggle')?.classList.add('open');
      return;
    }
    const on = new Set(part.good.map(x => x.i));
    if (axis === 'days') {
      for (let d = 1; d <= 7; d++) {
        const cb = document.getElementById(`calcD${d}`);
        if (cb) cb.checked = on.has(d - 1);
      }
    } else {
      for (let h = 0; h < 24; h++) {
        const cb = document.getElementById(`calcH${h}`);
        if (cb) cb.checked = on.has(h);
      }
    }
    // Выбор одной оси меняет основу расчёта для другой, поэтому список
    // пересобираем заново, а не показываем прежний.
    if (box && box.style.display === 'block') box.innerHTML = calcRecHtml_(await calcComputeRecommendations_());
    calcSyncDayPresets_();
    if (tg) tg.HapticFeedback?.impactOccurred('light');
    document.getElementById(axis === 'days' ? 'calcDaysGrid' : 'calcHoursGrid')
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } finally {
    if (btn) btn.disabled = false;
  }
}

// Какой из наборов совпадает с текущими галочками. Без этого кнопки выглядят
// одинаково при любом выборе, и непонятно, что сейчас включено.
const CALC_DAY_SETS = { all: [1, 2, 3, 4, 5, 6, 7], week: [1, 2, 3, 4, 5], weekend: [6, 7] };

function calcSyncDayPresets_() {
  const host = document.getElementById('calcDayPresets');
  if (!host) return;
  const cur = [...calcActiveDays_()].sort().join(',');
  // «Лучшие» подсвечиваем, только когда рекомендация уже посчитана: иначе
  // сравнивать не с чем и кнопка светилась бы наугад.
  const best = CALC_REC.key && CALC_REC.days.good.length
    ? CALC_REC.days.good.map(x => x.i + 1).sort((a, b) => a - b).join(',')
    : null;
  host.querySelectorAll('button[data-preset]').forEach(b => {
    const p = b.dataset.preset;
    const want = p === 'best' ? best : (CALC_DAY_SETS[p] || []).join(',');
    b.classList.toggle('active', want != null && want === cur);
  });
}

// Готовые наборы дней. «Пропустить день вовсе» - это набор «Лучшие»: он
// снимает дни, которые держатся ниже безубытка.
function calcSetDays(preset) {
  if (preset === 'best') { calcApplyBest('days'); return; }
  const on = new Set(CALC_DAY_SETS[preset] || CALC_DAY_SETS.all);
  for (let d = 1; d <= 7; d++) {
    const cb = document.getElementById(`calcD${d}`);
    if (cb) cb.checked = on.has(d);
  }
  calcSyncDayPresets_();
  if (tg) tg.HapticFeedback?.selectionChanged();
  const box = document.getElementById('calcRecBox');
  if (box && box.style.display === 'block') {
    calcComputeRecommendations_().then(rec => { box.innerHTML = calcRecHtml_(rec); });
  }
}

function calcExtractHour(val) {
  if (val === null || val === undefined || val === '') return NaN;
  const s = String(val).trim();
  if (!s) return NaN;
  // "HH:MM" or "HH:MM:SS" — most common CSV export format
  const hm = s.match(/^(\d{1,2}):/);
  if (hm) {
    const h = parseInt(hm[1]);
    return h === 24 ? 0 : h <= 23 ? h : NaN;
  }
  // Numeric value
  const n = parseFloat(s);
  if (isNaN(n)) return NaN;
  // Plain integer hour (0–23)
  if (Number.isInteger(n) && n >= 0 && n <= 23) return n;
  // Pure time fraction 0–1 (e.g. 0.625 = 15:00)
  if (n >= 0 && n < 1) return Math.floor(n * 24);
  // Datetime serial (e.g. 45678.625) — extract time part via modulo
  return Math.floor((n % 1) * 24);
}

function calcParseDate(str) {
  if (!str) return null;
  const s = String(str).trim();
  // DD.MM.YYYY
  let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  // YYYY-MM-DD (gviz ISO export)
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  return null;
}

async function runCalculator() {
  const btn = document.getElementById('calcRunBtn');
  const results = document.getElementById('calcResults');
  btn.disabled = true;
  btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" class="calc-spin" style="vertical-align:-1px"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0114.36-3.36L23 10M1 14l5.13 4.36A9 9 0 0020.49 15"/></svg> ${t('calc.loading')}`;
  results.innerHTML = '';

  try {
    const ethBet = parseInt(document.getElementById('calcEthBet').value) || proStake('ETH');
    const btcBet = parseInt(document.getElementById('calcBtcBet').value) || proStake('BTC');

    const activeH = {};
    for (let h = 0; h < 24; h++) {
      if (document.getElementById(`calcH${h}`)?.checked) activeH[h] = true;
    }
    const activeD = {};
    for (let d = 1; d <= 7; d++) {
      if (document.getElementById(`calcD${d}`)?.checked) activeD[d] = true;
    }

    // === NEW: Period filter ===
    const dateFromVal = document.getElementById('calcDateFrom')?.value || '';
    const dateToVal   = document.getElementById('calcDateTo')?.value   || '';
    const dateFrom = dateFromVal ? new Date(dateFromVal + 'T00:00:00') : null;
    const dateTo   = dateToVal   ? new Date(dateToVal   + 'T23:59:59') : null;

    // === NEW: Direction filter ===
    const activeDir = document.querySelector('.calc-dir-btn.active')?.dataset?.dir || 'ALL';

    // Часы и дни - в поясе пользователя (выбран в шторке профиля).
    const rows = rowsInUserTz_(await fetchAllSignals());
    if (!rows || rows.length < 2) { results.innerHTML = `<div class="calc-error">${t('calc.no.data')}</div>`; return; }
    // Час берём из COL_TIME - той же колонки, что и все остальные отчёты.
    // Раньше первой пробовалась колонка 19: она осталась от старой раскладки
    // листа, и стоило ей заполниться другим временем (например, UTC вместо
    // варшавского), как калькулятор молча считал бы по другим часам, чем
    // «Активные часы» на экране и чем таблицы разделов. 19 и 17 оставлены
    // запасными на случай, если COL_TIME окажется пустой.

    const ethW = ethBet * 0.8, ethL = -ethBet;
    const btcW = btcBet * 0.8, btcL = -btcBet;
    const st = { EU:{w:0,l:0,p:0}, ED:{w:0,l:0,p:0}, BU:{w:0,l:0,p:0}, BD:{w:0,l:0,p:0} };
    const tradeDays = {};
    // Monthly stats: key = "YYYY-MM", value = {w, l, signals: {date->true}}
    const monthlyStats = {};
    // Hourly stats: key = hour (0-23), value = {w, l}
    const hourlyStats  = {};
    // Сделки по порядку - для сложного процента: там важна очерёдность.
    const trades = [];
    let totalRaw = 0;

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      const instr = (row[1] || '').toUpperCase();
      const dir   = (row[2] || '').toUpperCase();
      const res   = row[COL_RESULT]  || '';
      if (res !== 'WIN' && res !== 'LOSE') continue;

      const hour = calcExtractHour(row[COL_TIME] || row[19] || row[17]);
      if (isNaN(hour)) continue;

      const dt = calcParseDate(row[COL_DATE]);
      if (!dt) continue;

      const isETH = instr.includes('ETH');
      const isBTC = instr.includes('BTC');
      if (!isETH && !isBTC) continue;
      if (dir !== 'UP' && dir !== 'DOWN') continue;

      // === NEW: Date range filter ===
      if (dateFrom && dt < dateFrom) continue;
      if (dateTo   && dt > dateTo)   continue;

      // === NEW: Direction filter ===
      if (activeDir !== 'ALL' && dir !== activeDir) continue;

      totalRaw++;

      if (!activeH[hour]) continue;
      const dow = dt.getDay();
      const dayNum = dow === 0 ? 7 : dow;
      if (!activeD[dayNum]) continue;

      const key = (isETH ? 'E' : 'B') + (dir === 'UP' ? 'U' : 'D');
      const wP = isETH ? ethW : btcW;
      const lP = isETH ? ethL : btcL;
      const win = res === 'WIN';
      st[key].w += win ? 1 : 0;
      st[key].l += win ? 0 : 1;
      st[key].p += win ? wP : lP;
      tradeDays[row[COL_DATE]] = true;
      const tm = String(row[COL_TIME] || '').match(/^\s*\d{1,2}:(\d{2})/);
      const rts = rowUtcMs_(row);
      trades.push({
        ts: rts != null ? rts : dt.getTime() + hour * 36e5 + (tm ? +tm[1] : 0) * 6e4,
        day: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`,
        isETH, win,
      });

      // === NEW: Monthly accumulation ===
      const monthKey = `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}`;
      if (!monthlyStats[monthKey]) monthlyStats[monthKey] = { w:0, l:0 };
      if (win) monthlyStats[monthKey].w++;
      else     monthlyStats[monthKey].l++;

      // === NEW: Hourly accumulation ===
      if (!hourlyStats[hour]) hourlyStats[hour] = { w:0, l:0 };
      if (win) hourlyStats[hour].w++;
      else     hourlyStats[hour].l++;
    }

    const cmp = CALC_CMP.on ? calcCompound_(trades, profileDeposit(), calcCmpPct_()) : null;
    renderCalcResults(st, tradeDays, ethBet, btcBet, Object.keys(activeH).length, totalRaw, monthlyStats, hourlyStats, cmp);

  } catch(e) {
    results.innerHTML = `<div class="calc-error">${t('calc.error')}</div>`;
    console.error('Calculator error:', e);
  } finally {
    btn.disabled = false;
    // Возвращаем и метку перевода: без неё после первого расчёта кнопка
    // переставала переводиться при смене языка.
    btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" style="vertical-align:-1px"><polygon points="5 3 19 12 5 21 5 3"/></svg> <span data-i18n="calc.run">${t('calc.run')}</span>`;
  }
}

// ===== Калькулятор и профиль =====
// Ставки по умолчанию - из профиля, с теми же потолками пар, что и в
// статистике. Поля остаются редактируемыми: калькулятор - для «а что если»,
// профиль от этого не меняется. Сменили профиль - поля возвращаются к его
// ставкам, а уже показанный результат пересчитывается.
function calcSetBet_(sel, v) {
  if (!sel) return;
  v = Math.round(v);
  // Ставки профиля не обязаны быть кратны 5 (свой вариант - например, 17):
  // такую добавляем отдельным пунктом на её место в списке.
  if (![...sel.options].some(o => +o.value === v)) {
    const opt = document.createElement('option');
    opt.value = opt.textContent = v;
    opt.dataset.profile = '1';
    sel.insertBefore(opt, [...sel.options].find(o => +o.value > v) || null);
  }
  sel.value = String(v);
}

function calcSyncProfile_() {
  for (const [id, pair] of [['calcEthBet', 'ETH'], ['calcBtcBet', 'BTC']]) {
    const sel = document.getElementById(id);
    if (!sel || !sel.options.length) continue;
    sel.querySelectorAll('option[data-profile]').forEach(o => o.remove());
    calcSetBet_(sel, proStake(pair));
  }
  // Процент для сложного процента тоже возвращается к профилю.
  CALC_CMP.pct = null;
  calcCmpRender_();
}

// ===== КАЛЬКУЛЯТОР: СЛОЖНЫЙ ПРОЦЕНТ =====
// Ставка - процент от депозита, а не фиксированная сумма: депозит растёт -
// растёт и ставка. Пересчёт раз в день, по балансу на начало дня: сигналы
// идут пачками и перекрываются по времени, так что пересчитывать после каждой
// сделки на деле не выйдет. Ставка не выше лимита пары (ETH 125, BTC 250) -
// упёрлась в лимит, и дальше депозит растёт уже линейно.
// Стартовый депозит и процент по умолчанию - из профиля. Рядом для сравнения
// та же стартовая ставка без реинвестирования.
const CALC_CMP = { on: false, pct: null, chart: null };
const CALC_CMP_PCTS = [1, 2, 3];

// Процент из профиля - по ставке, которую человек ввёл, а не по урезанной
// лимитом ETH: 200 от 3 000 - это 6,7%, и о риске надо предупредить.
// «Макс. ставка» (stake: null) - боевые 125 на ETH.
function calcProfilePct_() {
  const s = profileGet().stake;
  return Math.round((s == null ? PRO_STAKE_MAX.ETH : +s) / profileDeposit() * 1000) / 10;
}
function calcCmpPct_() { return CALC_CMP.pct != null ? CALC_CMP.pct : calcProfilePct_(); }
function calcFmtPct_(p) { return String(p).replace('.', currentLang === 'en' ? '.' : ',') + '%'; }

// Кнопки 1/2/3% и процент из профиля, если он другой (например, 2,5% у
// «5 000+ / макс. ставка»). Под ними - откуда процент и как считаем.
function calcCmpRender_() {
  const card = document.getElementById('calcCard');
  if (card) card.classList.toggle('cmp', CALC_CMP.on);
  document.querySelectorAll('#calcModeSeg button').forEach(b =>
    b.classList.toggle('active', (b.dataset.cmode === 'compound') === CALC_CMP.on));
  const seg = document.getElementById('calcPctSeg');
  if (!seg) return;
  const prof = calcProfilePct_(), cur = calcCmpPct_();
  const list = CALC_CMP_PCTS.includes(prof) ? CALC_CMP_PCTS.slice() : CALC_CMP_PCTS.concat(prof).sort((a, b) => a - b);
  seg.innerHTML = list.map(p =>
    `<button type="button" data-pct="${p}" class="${p === cur ? 'active' : ''}${p === prof ? ' pf' : ''}"` +
    `${p === prof ? ` title="${chanEsc_(t('calc.cmp.fromProfile'))}"` : ''}>${calcFmtPct_(p)}</button>`).join('');
  const note = document.getElementById('calcCmpNote');
  if (note) note.textContent = t('calc.cmp.note')
    .replace('{p}', calcFmtPct_(cur))
    .replace('{dep}', profileFmtNum_(profileDeposit()))
    .replace('{prof}', calcFmtPct_(prof));
  const risk = document.getElementById('calcCmpRisk');
  if (risk) {
    risk.hidden = cur <= PROFILE_RISK_PCT;
    risk.textContent = risk.hidden ? '' : t('calc.cmp.risk').replace('{p}', calcFmtPct_(cur));
  }
}

function calcCmpRerun_() {
  calcCmpRender_();
  if (document.getElementById('calcResults')?.innerHTML.trim()) runCalculator();
}

function calcCmpInit_() {
  const modeSeg = document.getElementById('calcModeSeg');
  if (modeSeg) modeSeg.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const on = b.dataset.cmode === 'compound';
    if (on === CALC_CMP.on) return;
    CALC_CMP.on = on;
    if (tg) tg.HapticFeedback?.selectionChanged();
    calcCmpRerun_();
  });
  const pctSeg = document.getElementById('calcPctSeg');
  if (pctSeg) pctSeg.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const p = parseFloat(b.dataset.pct);
    if (!p || p === calcCmpPct_()) return;
    CALC_CMP.pct = p;
    if (tg) tg.HapticFeedback?.selectionChanged();
    calcCmpRerun_();
  });
  calcCmpRender_();
}

// Ставка при сложном проценте: процент от баланса, целыми USDT, не выше
// лимита пары. Одно правило на калькулятор и ветки.
function cmpStake_(bal, pct, cap) { return Math.min(Math.floor(bal * pct / 100), cap); }

// trades: [{ts, day, isETH, win}] - уже отфильтрованные калькулятором.
function calcCompound_(trades, dep0, pct) {
  const list = trades.slice().sort((a, b) => a.ts - b.ts);
  const cap = isETH => isETH ? PRO_STAKE_MAX.ETH : PRO_STAKE_MAX.BTC;
  const stakeAt = (bal, isETH) => cmpStake_(bal, pct, cap(isETH));
  const pnl = (st, win) => win ? st * 0.8 : -st;
  // Без реинвестирования - стартовая ставка на весь период.
  const fixE = stakeAt(dep0, true), fixB = stakeAt(dep0, false);
  let bal = dep0, flat = dep0, day = null, stE = 0, stB = 0;
  let peak = dep0, maxDd = 0, bust = null;
  const capDay = { ETH: null, BTC: null };
  const days = [], cmpCurve = [], flatCurve = [];
  const close = () => { days.push(day); cmpCurve.push(Math.round(bal)); flatCurve.push(Math.round(flat)); };
  for (const x of list) {
    if (x.day !== day) {
      if (day) close();
      day = x.day;
      stE = stakeAt(bal, true);
      stB = stakeAt(bal, false);
      if (!capDay.ETH && bal * pct / 100 >= PRO_STAKE_MAX.ETH) capDay.ETH = day;
      if (!capDay.BTC && bal * pct / 100 >= PRO_STAKE_MAX.BTC) capDay.BTC = day;
      // Ставка меньше 1 USDT - депозита не осталось, торговать нечем.
      if (!bust && Math.min(stE, stB) < 1) bust = day;
    }
    flat += pnl(x.isETH ? fixE : fixB, x.win);
    if (bust) continue;
    bal += pnl(x.isETH ? stE : stB, x.win);
    if (bal > peak) peak = bal;
    const dd = (peak - bal) / peak * 100;
    if (dd > maxDd) maxDd = dd;
  }
  if (day) close();
  // Средний рост в месяц - геометрический, по календарным дням периода.
  // На отрезке меньше четырёх недель такая цифра - шум, её не показываем.
  let monthly = null;
  if (days.length > 1) {
    const span = (Date.parse(days[days.length - 1]) - Date.parse(days[0])) / 864e5 + 1;
    if (span >= 28 && bal > 0) monthly = (Math.pow(bal / dep0, 30.44 / span) - 1) * 100;
  }
  return {
    dep0, pct, bal, flat, fixE, fixB, maxDd, bust, capDay, monthly,
    endE: stakeAt(bal, true), endB: stakeAt(bal, false),
    days, cmpCurve, flatCurve, n: list.length,
  };
}

function calcFmtDay_(dk) { return dk ? `${dk.slice(8, 10)}.${dk.slice(5, 7)}.${dk.slice(0, 4)}` : ''; }
function calcStakePair_(e, b) { return e === b ? `${profileFmtNum_(e)} USDT` : `ETH ${profileFmtNum_(e)} / BTC ${profileFmtNum_(b)} USDT`; }

// Строки под сеткой: сравнение с фиксированной ставкой и где упёрлись в лимит.
function calcCmpLines_(c) {
  const diff = c.bal - c.flat;
  const vs = t(diff >= 0 ? 'calc.cmp.more' : 'calc.cmp.less')
    .replace('{stake}', calcStakePair_(c.fixE, c.fixB))
    .replace('{flat}', profileFmtNum_(c.flat))
    .replace('{diff}', profileFmtNum_(Math.abs(diff)));
  let cap;
  if (c.bust) cap = t('calc.cmp.bust').replace('{date}', calcFmtDay_(c.bust));
  else if (!c.capDay.ETH && !c.capDay.BTC) cap = t('calc.cmp.nocap').replace('{eth}', PRO_STAKE_MAX.ETH).replace('{btc}', PRO_STAKE_MAX.BTC);
  else {
    const item = (pair, max) => c.capDay[pair]
      ? t('calc.cmp.capItem').replace('{pair}', pair).replace('{max}', max).replace('{date}', calcFmtDay_(c.capDay[pair]))
      : t('calc.cmp.capNot').replace('{pair}', pair).replace('{max}', max);
    cap = t('calc.cmp.cap').replace('{list}', item('ETH', PRO_STAKE_MAX.ETH) + '; ' + item('BTC', PRO_STAKE_MAX.BTC));
  }
  return { vs, cap };
}

function calcCmpChart_(c) {
  try { CALC_CMP.chart?.destroy(); } catch (e) {}
  CALC_CMP.chart = null;
  const ctx = document.getElementById('calcEquityChart')?.getContext('2d');
  if (!ctx || typeof Chart === 'undefined' || c.days.length < 2) return;
  const fmt = v => profileFmtNum_(v) + ' USDT';
  CALC_CMP.chart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: c.days.map(d => `${d.slice(8, 10)}.${d.slice(5, 7)}`),
      datasets: [
        { label: t('calc.cmp.lineCmp'), data: c.cmpCurve, borderColor: '#22E8FF', backgroundColor: 'rgba(34,232,255,0.10)',
          fill: true, borderWidth: 2, pointRadius: 0, tension: 0.25 },
        { label: t('calc.cmp.lineFlat'), data: c.flatCurve, borderColor: '#7B84B0', borderDash: [5, 4],
          fill: false, borderWidth: 1.5, pointRadius: 0, tension: 0.25 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: true, labels: { color: '#B8BEDD', boxWidth: 14, boxHeight: 2, font: { size: 10 } } },
        tooltip: { callbacks: { label: x => `${x.dataset.label}: ${fmt(x.parsed.y)}` } },
      },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 6, maxRotation: 0, font: { size: 9 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { ticks: { color: '#7B84B0', font: { size: 9 }, callback: v => profileFmtNum_(v) }, grid: { color: 'rgba(255,255,255,0.04)' } },
      },
    },
  });
}

// Результат в режиме сложного процента. Новичку - сигналы, WR, депозит
// «было → стало» и рост; остальное - в «Про». Кривая депозита - всем.
function calcCmpHtml_(c, totSig, totalRaw, totWR) {
  const pc = v => v >= 0 ? '#4EFFA0' : '#FF5272';
  const growth = (c.bal / c.dep0 - 1) * 100;
  const sgn = v => (v >= 0 ? '+' : '') + (Math.abs(v) < 10 ? v.toFixed(1) : Math.round(v)) + '%';
  const { vs, cap } = calcCmpLines_(c);
  const item = (lbl, val, cls) => `<div class="calc-res-item${cls ? ' ' + cls : ''}"><span>${lbl}</span><b${val.c ? ` style="color:${val.c}"` : ''}>${val.v}</b></div>`;
  return `
    <div class="calc-res-grid">
      ${item(t('calc.res.signals'), { v: `${totSig} <span style="color:#7B84B0;font-size:11px;font-weight:400">/ ${totalRaw}</span>` })}
      ${item('Win Rate', { v: totWR.toFixed(1) + '%', c: wrHex(totWR) })}
      ${item(t('calc.cmp.dep'), { v: `${profileFmtNum_(c.dep0)} → ${profileFmtNum_(c.bal)}`, c: pc(c.bal - c.dep0) })}
      ${item(t('calc.cmp.growth'), { v: sgn(growth), c: pc(growth) })}
      ${item(t('calc.cmp.month'), { v: c.monthly == null ? '-' : sgn(c.monthly), c: c.monthly == null ? null : pc(c.monthly) }, 'pro-only')}
      ${item(t('calc.cmp.dd'), { v: c.maxDd ? '-' + c.maxDd.toFixed(1) + '%' : '0%', c: '#FF5272' }, 'pro-only')}
      ${item(t('calc.cmp.stakeEnd'), { v: calcStakePair_(c.endE, c.endB) }, 'pro-only')}
      ${item(t('calc.cmp.flat'), { v: profileFmtNum_(c.flat) + ' USDT', c: pc(c.flat - c.dep0) }, 'pro-only')}
    </div>
    <div class="calc-dep-line">${chanEsc_(vs)}</div>
    <p class="calc-cmp-cap">${chanEsc_(cap)}</p>
    ${c.days.length > 1 ? `
    <div class="calc-monthly-chart-block" style="margin-top:12px">
      <div class="pnl-chart-title" style="font-size:12px;padding:10px 12px 6px">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#22E8FF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-right:5px"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>
        ${t('calc.cmp.chart')}
      </div>
      <div class="pnl-chart-wrap" style="height:180px"><canvas id="calcEquityChart"></canvas></div>
    </div>` : ''}
  `;
}

// ===== СЛОЖНЫЙ ПРОЦЕНТ В ВЕТКАХ =====
// MEXC, «Новая система» и ALL Periods - та же модель, что в калькуляторе:
// ставка - процент от депозита на начало дня, не выше лимита пары. Процент
// своего выбора не имеет - он из профиля (плашка вверху): 30 от 1 000 - 3%.
// Меняются кривая PNL, итог и просадка. Таблицы по парам, часам, дням и
// остальные разрезы остаются на фиксированной ставке: сложный процент живёт
// во времени, по корзинам он не делится. Переключатель один на три ветки.
const STATS_CMP = { on: false };

// Деньги каждого сигнала при сложном проценте. items: [{s, keys}] - по
// любому из keys (строка листа, разобранный сигнал) потом берём сумму.
// lossOf - доля ставки, которая теряется при LOSE (по умолчанию вся ставка;
// у ByBit 1.0267 - с комиссией).
function statsCmpMap_(items, capOf, payoutOf, lossOf) {
  const pct = calcProfilePct_();
  const sorted = items.slice().sort((a, b) => mexcSignalTs_(a.s) - mexcSignalTs_(b.s));
  const map = new Map();
  let bal = profileDeposit(), day = null, dayBal = bal;
  for (const { s, keys } of sorted) {
    if (s.dk !== day) { day = s.dk; dayBal = bal; }
    const st = cmpStake_(dayBal, pct, capOf(s));
    const v = st < 1 ? 0 : s.res === 'WIN' ? st * payoutOf(s) : s.res === 'LOSE' ? -st * (lossOf ? lossOf(s) : 1) : 0;
    bal += v;
    for (const k of keys) map.set(k, v);
  }
  return map;
}

// Деньги для разрезов PRO-ветки (ALL Periods, «Новая система»): свои
// фиксированные функции или сложный процент. parsed - [строка листа, сигнал].
function statsMoneyPro_(parsed, fixedSig, fixedRow) {
  if (!STATS_CMP.on) return { pnlFn: fixedSig, pnlOfRow: fixedRow, relPeak: false };
  const map = statsCmpMap_(parsed.map(([r, s]) => ({ s, keys: [r, s] })),
    s => PRO_STAKE_MAX[s.pair] || PRO_STAKE_MAX.ETH, () => 0.8);
  const get = x => map.get(x) || 0;
  return { pnlFn: get, pnlOfRow: get, relPeak: true };
}

function statsCmpSync_() {
  document.querySelectorAll('.stats-cmp-seg button').forEach(b =>
    b.classList.toggle('active', (b.dataset.scmp === 'on') === STATS_CMP.on));
  profileRenderNotes_();
}

function statsCmpSet(on) {
  if (on === STATS_CMP.on) return;
  STATS_CMP.on = on;
  if (tg) tg.HapticFeedback?.selectionChanged();
  statsCmpSync_();
  if (currentPage === 'stats-all') renderAllPeriods();
  if (currentPage === 'stats-era') renderEraStats();
  if (currentPage === 'stats-mexc') renderMexcStats();
  if (currentPage === 'stats-bybit') renderBybitStats();
}

function calcDepLine_(ppm, ppy) {
  const dep = profileDeposit();
  const f = v => { const p = v / dep * 100; return (p >= 0 ? '+' : '') + (Math.abs(p) < 10 ? p.toFixed(1) : Math.round(p)) + '%'; };
  return t('calc.res.dep').replace('{dep}', profileFmtNum_(dep)).replace('{m}', f(ppm)).replace('{y}', f(ppy));
}

function renderCalcResults(st, tradeDays, ethBet, btcBet, activeHCount, totalRaw, monthlyStats, hourlyStats, cmp) {
  let totW = 0, totL = 0, totP = 0;
  ['EU','ED','BU','BD'].forEach(k => { totW += st[k].w; totL += st[k].l; totP += st[k].p; });
  const totSig = totW + totL;
  const totWR  = totSig > 0 ? totW / totSig * 100 : 0;
  const nDays  = Object.keys(tradeDays).length;
  const ppd    = nDays > 0 ? totP / nDays : 0;
  const ppm    = ppd * 30;
  const ppy    = ppd * 365;
  const evSig  = totSig > 0 ? totP / totSig : 0;
  const sigPerDay = nDays > 0 ? (totSig / nDays) : 0;

  const ethSig  = st.EU.w+st.EU.l+st.ED.w+st.ED.l;
  const ethWins = st.EU.w+st.ED.w;
  const ethPnl  = st.EU.p+st.ED.p;
  const ethWR   = ethSig > 0 ? ethWins/ethSig*100 : 0;

  const btcSig  = st.BU.w+st.BU.l+st.BD.w+st.BD.l;
  const btcWins = st.BU.w+st.BD.w;
  const btcPnl  = st.BU.p+st.BD.p;
  const btcWR   = btcSig > 0 ? btcWins/btcSig*100 : 0;

  const wc  = v => wrHex(v);
  const pc  = v => v >= 0 ? '#4EFFA0' : '#FF5272';
  const fmt = v => (v >= 0 ? '+' : '') + Math.round(v);

  // Build monthly chart HTML (only if >1 month)
  const hasMonthly = monthlyStats && Object.keys(monthlyStats).length > 1;
  // Build hourly chart HTML (only if data exists)
  const hourKeys = hourlyStats ? Object.keys(hourlyStats).filter(h => {
    const d = hourlyStats[h]; return (d.w + d.l) >= 3; // min 3 signals per hour
  }) : [];
  const hasHourly = hourKeys.length > 0;

  // Фиксированная ставка: PnL в месяц и в год, разбивка по парам.
  const fixedHtml = `
    <div class="calc-res-grid">
      <div class="calc-res-item"><span>${t('calc.res.signals')}</span><b>${totSig} <span style="color:#7B84B0;font-size:11px;font-weight:400">/ ${totalRaw}</span></b></div>
      <div class="calc-res-item"><span>Win Rate</span><b style="color:${wc(totWR)}">${totWR.toFixed(1)}%</b></div>
      <div class="calc-res-item pro-only"><span>${t('calc.res.ev')}</span><b style="color:${pc(evSig)}">${evSig >= 0 ? '+' : ''}${evSig.toFixed(2)} USDT</b></div>
      <div class="calc-res-item pro-only"><span>${t('calc.res.sig.day')}</span><b>${sigPerDay.toFixed(1)}</b></div>
      <div class="calc-res-item"><span>${t('calc.res.pnl.month')}</span><b style="color:${pc(ppm)}">${fmt(ppm)} USDT</b></div>
      <div class="calc-res-item"><span>${t('calc.res.pnl.year')}</span><b style="color:${pc(ppy)}">${fmt(ppy)} USDT</b></div>
      <div class="calc-res-item pro-only"><span>${t('calc.res.hours')}</span><b>${activeHCount}</b></div>
      <div class="calc-res-item pro-only"><span>Break-even WR</span><b style="color:#FFD166">55.6%</b></div>
    </div>
    <div class="calc-dep-line">${calcDepLine_(ppm, ppy)}</div>
    <div class="calc-pair-row pro-only">
      <div class="calc-pair-card">
        <div class="calc-pair-hdr">ETH <span class="calc-pair-bet">${ethBet} USDT</span></div>
        <div class="calc-pair-stat"><span>Сигналов</span><b>${ethSig}</b></div>
        <div class="calc-pair-stat"><span>WR%</span><b style="color:${wc(ethWR)}">${ethWR.toFixed(1)}%</b></div>
        <div class="calc-pair-stat"><span>PnL</span><b style="color:${pc(ethPnl)}">${fmt(ethPnl)}</b></div>
      </div>
      <div class="calc-pair-card">
        <div class="calc-pair-hdr">BTC <span class="calc-pair-bet">${btcBet} USDT</span></div>
        <div class="calc-pair-stat"><span>Сигналов</span><b>${btcSig}</b></div>
        <div class="calc-pair-stat"><span>WR%</span><b style="color:${wc(btcWR)}">${btcWR.toFixed(1)}%</b></div>
        <div class="calc-pair-stat"><span>PnL</span><b style="color:${pc(btcPnl)}">${fmt(btcPnl)}</b></div>
      </div>
    </div>
  `;

  document.getElementById('calcResults').innerHTML = `
    <div class="calc-divider"></div>
    ${cmp ? calcCmpHtml_(cmp, totSig, totalRaw, totWR) : fixedHtml}
    ${hasMonthly ? `
    <div class="calc-monthly-chart-block pro-only" style="margin-top:12px">
      <div class="pnl-chart-title" style="font-size:12px;padding:10px 12px 6px">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#9D50FF" stroke-width="2" stroke-linecap="round" style="vertical-align:-2px;margin-right:5px"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
        ${t('calc.chart.monthly.wr')}
      </div>
      <div class="pnl-chart-wrap" style="height:160px"><canvas id="calcMonthlyWrChart"></canvas></div>
    </div>` : ''}
    ${hasHourly ? `
    <div class="calc-monthly-chart-block pro-only" style="margin-top:10px">
      <div class="pnl-chart-title" style="font-size:12px;padding:10px 12px 6px">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#66A3FF" stroke-width="2" stroke-linecap="round" style="vertical-align:-2px;margin-right:5px"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
        ${t('calc.chart.hourly.wr')}
      </div>
      <div class="pnl-chart-wrap" style="height:160px"><canvas id="calcHourlyWrChart"></canvas></div>
    </div>` : ''}
  `;

  if (cmp) calcCmpChart_(cmp); else { try { CALC_CMP.chart?.destroy(); } catch (e) {} CALC_CMP.chart = null; }

  // ── Monthly WinRate chart (bars = winrate, data label = signal count) ──
  if (hasMonthly) {
    const sortedMonths = Object.keys(monthlyStats).sort();
    const monthLabels = sortedMonths.map(m => {
      const [y, mo] = m.split('-');
      const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      return names[parseInt(mo)-1] + '\'' + y.slice(2);
    });
    const winRates     = sortedMonths.map(m => {
      const tot = monthlyStats[m].w + monthlyStats[m].l;
      return tot > 0 ? parseFloat((monthlyStats[m].w / tot * 100).toFixed(1)) : 0;
    });
    const signalCounts = sortedMonths.map(m => monthlyStats[m].w + monthlyStats[m].l);
    const wrColors       = winRates.map(v => wrRgba(v));
    const wrBorderColors = winRates.map(v => wrHex(v));
    const sigLabel = t('calc.chart.monthly.sig');

    const ctxW = document.getElementById('calcMonthlyWrChart')?.getContext('2d');
    if (ctxW) {
      new Chart(ctxW, {
        type: 'bar',
        data: {
          labels: monthLabels,
          datasets: [{
            label: 'WinRate %',
            data: winRates,
            backgroundColor: wrColors,
            borderColor: wrBorderColors,
            borderWidth: 1,
            borderRadius: 4,
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: c => `WR: ${c.parsed.y}%`,
                afterLabel: c => `${sigLabel} ${signalCounts[c.dataIndex]}`
              }
            },
            // Inline signal count labels on bars
            datalabels: false,
          },
          scales: {
            x: { ticks: { color: '#7B84B0', maxRotation: 45, font: { size: 9 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
            y: {
              min: 0, max: 100,
              ticks: { color: '#7B84B0', font: { size: 9 }, callback: v => v + '%' },
              grid: { color: 'rgba(255,255,255,0.04)' }
            }
          }
        },
        plugins: [{
          // Custom: draw signal count above each bar
          id: 'sigCountLabels',
          afterDatasetsDraw(chart) {
            const { ctx, data } = chart;
            chart.getDatasetMeta(0).data.forEach((bar, i) => {
              const count = signalCounts[i];
              const wr = winRates[i];
              const color = wrHex(wr);
              ctx.save();
              ctx.fillStyle = color;
              ctx.font = 'bold 9px -apple-system, sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(count, bar.x, bar.y - 2);
              ctx.restore();
            });
          }
        }]
      });
    }
  }

  // ── Hourly WinRate chart ──
  if (hasHourly) {
    const sortedHours = hourKeys.map(Number).sort((a,b) => a-b);
    const hourLabels = sortedHours.map(h => String(h).padStart(2,'0') + ':00');
    const hourWR = sortedHours.map(h => {
      const d = hourlyStats[h];
      const tot = d.w + d.l;
      return tot > 0 ? parseFloat((d.w / tot * 100).toFixed(1)) : 0;
    });
    const hourSig = sortedHours.map(h => hourlyStats[h].w + hourlyStats[h].l);
    const hColors       = hourWR.map(v => wrRgba(v));
    const hBorderColors = hourWR.map(v => wrHex(v));
    const sigLabel = t('calc.chart.monthly.sig');

    const ctxH = document.getElementById('calcHourlyWrChart')?.getContext('2d');
    if (ctxH) {
      new Chart(ctxH, {
        type: 'bar',
        data: {
          labels: hourLabels,
          datasets: [{
            label: 'WinRate %',
            data: hourWR,
            backgroundColor: hColors,
            borderColor: hBorderColors,
            borderWidth: 1,
            borderRadius: 3,
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: c => `WR: ${c.parsed.y}%`,
                afterLabel: c => `${sigLabel} ${hourSig[c.dataIndex]}`
              }
            }
          },
          scales: {
            x: { ticks: { color: '#7B84B0', maxRotation: 45, font: { size: 8 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
            y: {
              min: 0, max: 100,
              ticks: { color: '#7B84B0', font: { size: 9 }, callback: v => v + '%' },
              grid: { color: 'rgba(255,255,255,0.04)' }
            }
          }
        },
        plugins: [{
          id: 'hourSigLabels',
          afterDatasetsDraw(chart) {
            const { ctx } = chart;
            chart.getDatasetMeta(0).data.forEach((bar, i) => {
              const count = hourSig[i];
              const wr = hourWR[i];
              const color = wrHex(wr);
              ctx.save();
              ctx.fillStyle = color;
              ctx.font = 'bold 8px -apple-system, sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(count, bar.x, bar.y - 2);
              ctx.restore();
            });
          }
        }]
      });
    }
  }

  document.getElementById('calcResults').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ===== СТАТИСТИКА ВЕТКИ MEXC (лист MEXCsignal) =====
// Отдельный раздел только по группе MEXC: у ветки свои ставки (ETH 150 /
// BTC 250 против 125/250 у PRO), свой набор пар и свой график работы,
// поэтому в общих сводках она растворяется. DEV-страница сравнивает ветки
// между собой, здесь же MEXC разобран сам по себе и за выбираемый период.
// Лимит слотов включён по умолчанию: на бирже больше 5 ставок одновременно
// не открыть, и без лимита статистика считала бы сделки, которых не было.
const MEXC_STATS = { days: 30, src: 'ALL', slotFilter: true, alt: 'ALL', grpMode: 'pct', charts: {} };
// Фильтры, по которым реально считаем. Новичок их не видит, поэтому у него
// всегда умолчания; выбор, сделанный в «Про», остаётся в MEXC_STATS.
function mexcFilters_() {
  return modeIsBeginner()
    ? { src: 'ALL', alt: 'ALL', slot: true }
    : { src: MEXC_STATS.src, alt: MEXC_STATS.alt, slot: MEXC_STATS.slotFilter };
}

// Источники ветки: 10-минутные сигналы и 30-минутные лежат в разных листах.
// Экспирация у них разная, поэтому по умолчанию показываем их вместе, но
// даём переключиться на любой из них по отдельности.
const MEXC_SOURCES = {
  '10m': { sheet: 'MEXCsignal',   fetch: fetchMexcSignals },
  '30m': { sheet: 'MEXC30signal', fetch: fetchMexc30Signals },
};

// Все решённые сигналы MEXC за последние N дней, ОБА листа сразу (пары не
// фильтруем: на странице ветки нужен её реальный состав, а не только
// ETH/BTC). Каждый сигнал помечается своим источником (10м/30м) - и для
// отображения вклада каждого листа, и потому что лимит слотов ниже должен
// считаться по объединённому потоку: 10- и 30-минутные ставки делят один
// и тот же пул из 5 слотов биржи MEXC, так что фильтрация по одному листу
// должна происходить ПОСЛЕ симуляции лимита, а не до неё.
// Колонка тега ALT в MEXCsignal (заголовок «ALT10»). Ищем по заголовку, а не
// по номеру: колонки этого листа уже переезжали, а фиксированный индекс
// молча начал бы читать соседнюю колонку. На листе 30-минутных такой колонки
// нет - тогда все его сигналы считаются без тега, и это правда: тег ставится
// только десятиминуткам.
function mexcAltIdx_(rows) {
  const head = (rows && rows[0]) || [];
  for (let i = 0; i < head.length; i++) {
    if (/^alt/i.test(String(head[i] || '').trim())) return i;
  }
  return -1;
}

async function mexcStatsSignals(days) {
  const cutoff = cutoffDk(days);
  const parts = await Promise.all(Object.keys(MEXC_SOURCES).map(async k => {
    const rows = await MEXC_SOURCES[k].fetch();
    if (!rows || rows.length < 2) return [];
    const altIdx = mexcAltIdx_(rows);
    return rows.slice(1).map(r => {
      let s = mexcParseSignal(r);
      if (s) {
        s.src = k;
        s.alt = altIdx >= 0 && /^alt/i.test(String(r[altIdx] || '').trim());
        s = sigToUserTz_(s);
      }
      return s;
    }).filter(s => s && s.dk >= cutoff);
  }));

  return parts.flat();
}

// ===== ЛИМИТ СЛОТОВ БИРЖИ (не больше 5 ставок одновременно) =====
// Отражает реальное ограничение исполнителя (исполнитель,
// executor.js: openSlots()/slotUntil()) - биржа MEXC держит не больше 5
// открытых ставок разом, слот занят на время экспирации плюс минутный
// запас (тот же запас, что и в исполнителе - расчёт на бирже происходит
// не мгновенно). 10- и 30-минутные ставки конкурируют за один и тот же
// пул из 5 слотов, поэтому вход в симуляцию - всегда полный список сигналов
// обеих экспираций, а не отфильтрованный по одной из них.
// Приближение: окно считается от начала выбранного периода (сигнал из
// прошлого дня, ещё занимающий слот на границе периода, не учитывается) -
// для статистики за 7/30/90 дней это не имеет значения.
const MEXC_SLOT_MARGIN_MIN = 1;
const MEXC_SLOTS_MAX = 5;

function mexcSignalTs_(s) {
  if (s.ts != null) return s.ts;
  const [y, m, d] = s.dk.split('-').map(Number);
  return new Date(y, m - 1, d, s.hour || 0, s.minute || 0, s.second || 0).getTime();
}

// Возвращает только сигналы, которые реально получили бы слот. Обрабатываем
// в хронологическом порядке; сигнал, пришедший при уже занятых пяти слотах,
// в реальности не исполнился бы - в статистику он не входит.
function mexcApplySlotLimit_(sigs) {
  const sorted = sigs.slice().sort((a, b) => mexcSignalTs_(a) - mexcSignalTs_(b));
  const openUntil = [];
  const kept = [];
  for (const s of sorted) {
    const ts = mexcSignalTs_(s);
    for (let i = openUntil.length - 1; i >= 0; i--) {
      if (openUntil[i] <= ts) openUntil.splice(i, 1);
    }
    if (openUntil.length >= MEXC_SLOTS_MAX) continue;
    const durMin = s.src === '30m' ? 30 : 10;
    openUntil.push(ts + (durMin + MEXC_SLOT_MARGIN_MIN) * 60000);
    kept.push(s);
  }
  return kept;
}

// Пары в порядке убывания объёма — состав ветки заранее не известен и может
// меняться, поэтому строим список из самих данных, а не хардкодим ETH/BTC.
function mexcPairOrder_(sigs) {
  const cnt = {};
  for (const s of sigs) cnt[s.pair] = (cnt[s.pair] || 0) + 1;
  return Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]);
}

// ===== СТАВКА ВЕТКИ =====
// Ставка - из профиля пользователя (плашка вверху страницы), но не выше
// боевой ставки пары на бирже. «Максимальная» в профиле - ровно боевой
// конфиг исполнителя (config.example.json исполнителя: stakes).
// Свои селекторы ставок у страницы были до профиля; два источника одной
// ставки только путали бы, какая действует.
// Ставка зависит от пары, выплата - от экспирации. Состав пар у экспираций
// разный: на 10 минутах торгуются только ETH и BTC, на 30 минутах к ним
// добавляются акции MU, NVDA и SPCX. У BTC ставка 250 на ОБЕИХ экспирациях,
// у остальных пар - 150. Выплата же разная: 0.8 против 0.85. Поэтому деньги
// считаются ПО СИГНАЛУ, с учётом его листа, а не по агрегату пары - в режиме
// «Все» в одной паре лежат сигналы обеих экспираций с разной выплатой.
const MEXC_PAYOUT = { '10m': 0.8, '30m': 0.85 };
// Потолок - предел поля ввода на бирже (config.example.json исполнителя: stakeLimits):
// у BTC 250 на обеих экспирациях, у остальных пар, включая акции, 150.
// Таблица держится по экспирациям, чтобы потолки можно было развести, если
// условия у экспираций разойдутся.
const MEXC_STAKE_MAX = { '10m': { BTC: 250 }, '30m': { BTC: 250 } };
const MEXC_STAKE_MAX_DEFAULT = 150;
function mexcStakeMax_(exp, pair) {
  return (MEXC_STAKE_MAX[exp] || {})[pair] ?? MEXC_STAKE_MAX_DEFAULT;
}
function mexcIs30_(s) { return s.src === '30m'; }
function mexcStakeFor_(exp, pair) {
  return profileStake(mexcStakeMax_(exp, pair));
}
function mexcStakeOf_(s) {
  return mexcStakeFor_(mexcIs30_(s) ? '30m' : '10m', s.pair);
}
function mexcPayoutOf_(s) {
  return mexcIs30_(s) ? MEXC_PAYOUT['30m'] : MEXC_PAYOUT['10m'];
}
// Итог по одному сигналу - замена devPnlSig(s,'MEXC'), которая берёт ставку
// из глобального DEV_STAKES.MEXC, не знает о SPCX и о разной выплате.
function mexcPnlSig_(s) {
  const st = mexcStakeOf_(s);
  if (s.res === 'WIN')  return st * mexcPayoutOf_(s);
  if (s.res === 'LOSE') return -st;
  return 0;
}
// Безубыток зависит от выплаты: 1/(1+p). При 0.8 это 55.6%, при 0.85 - 54.1%.
// Для смешанного набора берём выплату, взвешенную по числу сигналов, иначе
// 30-минутные окрашивались бы по чужому порогу и «54.4%» выглядели бы
// убыточными, хотя при их выплате это плюс.
function mexcBreakeven_(sigs) {
  let n = 0, sum = 0;
  for (const s of sigs) {
    if (s.res !== 'WIN' && s.res !== 'LOSE') continue;
    sum += mexcPayoutOf_(s); n++;
  }
  const p = n ? sum / n : MEXC_PAYOUT['10m'];
  return 100 / (1 + p);
}
// Раскраска WR относительно ПРОИЗВОЛЬНОЙ точки безубытка: у 30-минутных
// сигналов она другая (54.1% против 55.6%), и красить их по общему порогу
// значит показывать прибыльные ячейки красными.
function wrClassAt_(wr, be) {
  if (wr == null) return '';
  return wr >= be + 6 ? 'wr-green' : wr >= be ? 'wr-yellow' : 'wr-red';
}
// Итоговая строка под таблицей по парам - свой вариант devBranchSummaryHtml:
// та берёт ставку из общего DEV_STAKES.MEXC (не знает про SPCX и про
// ставку из профиля пользователя), эта - из mexcStakeFor_
// и перечисляет ставку РЕАЛЬНО присутствующих пар, а не фиксированную пару ETH/BTC.
function mexcBranchSummaryHtml_(sigs) {
  let w = 0, l = 0, pnl = 0;
  for (const s of sigs) {
    if (s.res === 'WIN') w++; else if (s.res === 'LOSE') l++;
    pnl += mexcPnlSig_(s);
  }
  const dec = w + l;
  if (!dec) return '';
  const wr = w / dec * 100;
  const be = mexcBreakeven_(sigs);
  const parts = [];
  for (const exp of ['10m', '30m']) {
    const pairs = [...new Set(sigs.filter(s => (mexcIs30_(s) ? '30m' : '10m') === exp).map(s => s.pair))];
    if (!pairs.length) continue;
    const lbl = exp === '30m' ? '30м' : '10м';
    parts.push(`${lbl} ${pairs.map(p => `${p} ${mexcStakeFor_(exp, p)}`).join('/')} · вып. ${MEXC_PAYOUT[exp]}`);
  }
  const stakeTxt = parts.join(' · ');
  return `<div class="dev-branch-total">
    <span>PNL <b class="${pnl >= 0 ? 'wr-green' : 'wr-red'}">${devFmtUsdt(pnl)}</b></span>
    <span>WR <b class="${wrClassAt_(wr, be)}">${wr.toFixed(1)}%</b></span>
    <span class="dev-branch-stake">${stakeTxt} USDT · б/у ${be.toFixed(1)}%</span>
  </div>`;
}

// ===== РАЗМЕР СТАВКИ ПРОТИВ ДЕПОЗИТА =====
// Вопрос «на какую сумму входить, чтобы депозит пережил просадки» сводится к
// трём числам: сколько теряла стратегия в худшей серии, сколько денег должно
// лежать свободными под 5 одновременных ставок и какой запас закладываем на
// то, что будущая просадка окажется глубже прошлой.
//
// Всё считается на ТЕКУЩЕЙ выборке (период, экспирация, тег ALT, лимит слотов
// уже применены) и по ТЕКУЩИМ ставкам, поэтому масштабируется линейно: удвоил
// ставки - удвоилась и просадка.
// Депозит - из профиля пользователя; здесь выбирается только запас прочности.
const MEXC_RISK = { k: 2 };

// Просадка по сделкам, а не по дням: внутри одного дня серия поражений реально
// продавливает баланс, а дневная агрегация это сглаживает и занижает требование
// к депозиту.
function mexcRiskStats_(sigs) {
  const sorted = sigs.slice().sort((a, b) => mexcSignalTs_(a) - mexcSignalTs_(b));
  let cum = 0, peak = 0, maxDd = 0, streak = 0, worstStreak = 0, worstLoss = 0;
  for (const s of sorted) {
    const p = mexcPnlSig_(s);
    cum += p;
    if (cum > peak) peak = cum;
    const dd = peak - cum;
    if (dd > maxDd) maxDd = dd;
    if (s.res === 'LOSE') {
      streak++;
      if (streak > worstStreak) worstStreak = streak;
      if (-p > worstLoss) worstLoss = -p;
    } else if (s.res === 'WIN') {
      streak = 0;
    }
  }
  // Ставка, которая должна лежать свободной под каждый из 5 слотов - берём
  // самую крупную из реально используемых, иначе слотов не хватит на BTC.
  let maxStake = 0;
  for (const s of sigs) { const st = mexcStakeOf_(s); if (st > maxStake) maxStake = st; }
  return { maxDd, worstStreak, worstLoss, maxStake, total: cum, n: sorted.length };
}

function mexcRenderRisk_(sigs) {
  const out = document.getElementById('mexcRiskOut');
  if (!out) return false;
  const r = mexcRiskStats_(sigs);
  if (!r.n || !r.maxStake) return false;

  const D = Math.max(1, profileDeposit());
  // Запас прочности выбирают только в «Про»; новичку - умолчание ×2.
  const k = modeIsBeginner() ? 2 : (+MEXC_RISK.k || 2);
  // Требуется на текущем масштабе ставок: просадка с запасом + 5 свободных ставок.
  const need = r.maxDd * k + 5 * r.maxStake;
  // Во сколько раз масштабировать ставки, чтобы уложиться в депозит.
  const f = need > 0 ? D / need : 0;

  // Ставка на сигнал в процентах депозита - по самой крупной паре: именно она
  // задаёт риск одной ставки.
  const stakeRec = r.maxStake * f;
  const pctPerBet = stakeRec / D * 100;
  const pctAllSlots = stakeRec * 5 / D * 100;
  const ddAtRec = r.maxDd * f;
  const ddPct = ddAtRec / D * 100;

  const be = mexcBreakeven_(sigs);
  let w = 0, l = 0;
  for (const s of sigs) { if (s.res === 'WIN') w++; else if (s.res === 'LOSE') l++; }
  const wr = (w + l) ? w / (w + l) * 100 : null;
  const edgeBad = wr != null && wr < be;

  const row = (lbl, val, cls) => `<div class="mexc-risk-item"><span>${lbl}</span><b${cls ? ` class="${cls}"` : ''}>${val}</b></div>`;
  const fmt = v => Math.round(v).toLocaleString('ru-RU');

  // Отрицательное матожидание размером ставки не лечится: меньший размер лишь
  // растягивает срок жизни депозита. Об этом надо сказать до всех цифр.
  const warn = edgeBad
    ? `<div class="mexc-risk-warn">${t('mexc.risk.negative')} WR ${wr.toFixed(1)}% ${t('mexc.risk.below')} ${be.toFixed(1)}%.</div>`
    : '';

  // Вердикт по ставке пользователя: ставки уже взяты из профиля, поэтому f
  // прямо отвечает, укладывается ли выбранная ставка в депозит с запасом.
  const fmtStake = v => Math.round(v).toLocaleString('ru-RU');
  const verdict = edgeBad ? '' : (f >= 1
    ? `<div class="mexc-risk-verdict ok">${t('mexc.risk.ok').replace('{stake}', fmtStake(r.maxStake)).replace('{k}', k).replace('{rec}', fmtStake(stakeRec))}</div>`
    : `<div class="mexc-risk-verdict over">${t('mexc.risk.over').replace('{stake}', fmtStake(r.maxStake)).replace('{dep}', fmt(D)).replace('{rec}', fmtStake(stakeRec))}</div>`);

  out.innerHTML = warn + verdict + `<div class="mexc-risk-grid pro-only">
    ${row(t('mexc.risk.maxdd'), fmt(r.maxDd) + ' USDT', 'wr-red')}
    ${row(t('mexc.risk.streak'), r.worstStreak + ' ' + t('mexc.risk.inrow'))}
    ${row(t('mexc.risk.need'), fmt(need) + ' USDT')}
    ${row(t('mexc.risk.stake'), fmt(stakeRec) + ' USDT', 'wr-green')}
    ${row(t('mexc.risk.pct'), pctPerBet.toFixed(1) + '%', 'wr-green')}
    ${row(t('mexc.risk.slots'), pctAllSlots.toFixed(1) + '%')}
    ${row(t('mexc.risk.ddat'), '-' + fmt(ddAtRec) + ' USDT (' + ddPct.toFixed(0) + '%)', 'wr-red')}
  </div>
  <p class="mexc-risk-expl pro-only">${t('mexc.risk.expl')
      .replace('{need}', fmt(need))
      .replace('{dep}', fmt(D))
      .replace('{f}', f >= 1 ? '×' + f.toFixed(2) : '×' + f.toFixed(2))
      .replace('{stake}', fmt(stakeRec))}</p>`;
  return true;
}

function initMexcRiskUI() {
  const seg = document.getElementById('mexcRiskSeg');
  if (seg && !seg.dataset.wired) {
    seg.dataset.wired = '1';
    seg.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const k = parseFloat(btn.dataset.k);
      if (!k || k === MEXC_RISK.k) return;
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      MEXC_RISK.k = k;
      if (tg) tg.HapticFeedback?.selectionChanged();
      renderMexcStats();
    });
  }
}

function mexcRenderDrawdownChart_(sigs, pnlFn, relPeak) {
  if (typeof Chart === 'undefined') return false;
  const dd = devComputeDrawdown(sigs, pnlFn || mexcPnlSig_, profileDeposit(), relPeak);
  if (!dd) return false;

  const noteEl = document.getElementById('mexcDrawdownNote');
  if (noteEl) {
    noteEl.innerHTML = dd.maxDdPct < 0
      ? `Макс. просадка: <b style="color:#FF5272">${dd.maxDdPct}%</b> ${relPeak ? 'от пика депозита' : 'от депозита ' + profileFmtNum_(profileDeposit()) + ' USDT'}, ${devFmtDk(dd.maxDdStart)} — ${devFmtDk(dd.maxDdEnd)}.`
      : 'Просадок не было - кривая PNL ни разу не опускалась ниже локального пика.';
  }

  const ctx = document.getElementById('mexcDrawdownChart')?.getContext('2d');
  if (!ctx) return false;
  const gradient = ctx.createLinearGradient(0, 0, 0, 140);
  gradient.addColorStop(0, 'rgba(255, 82, 114, 0.05)');
  gradient.addColorStop(1, 'rgba(255, 82, 114, 0.4)');

  MEXC_STATS.charts.dd = new Chart(ctx, {
    type: 'line',
    data: { labels: dd.labels, datasets: [{ data: dd.ddData, borderColor: '#FF5272', backgroundColor: gradient, borderWidth: 1.5, pointRadius: 0, fill: true, tension: 0.25 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `Просадка: ${c.parsed.y}%` } } },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 8, maxRotation: 0, font: { size: 9 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { max: 0, ticks: { color: '#7B84B0', font: { size: 10 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    }
  });
  return true;
}

function mexcDestroyCharts_() {
  for (const k of Object.keys(MEXC_STATS.charts)) {
    try { MEXC_STATS.charts[k]?.destroy(); } catch (e) { /* уже уничтожен */ }
    delete MEXC_STATS.charts[k];
  }
}

function mexcShow_(cardId, on) {
  const el = document.getElementById(cardId);
  if (el) el.style.display = on ? 'block' : 'none';
}

// ===== СКОЛЬЗЯЩИЙ PNL: КРИПТА ПРОТИВ АКЦИЙ =====
// Накопленная кривая отвечает на вопрос «сколько заработано всего» и прошлое
// в ней держится вечно: группа, которая полгода назад дала плюс, продолжает
// тянуть линию вверх, даже если последний месяц сливает. Скользящее окно
// показывает текущую форму: сумма PNL группы за последние N дней.
const MEXC_CRYPTO = new Set(['ETH', 'BTC']);
// Окно под выбранный период: на 7 днях длинное окно съело бы весь график,
// на 90 днях короткое превратило бы его в шум.
const MEXC_GRP_WIN = { 7: 3, 30: 7, 90: 14 };

function mexcGroupOf_(s) { return MEXC_CRYPTO.has(s.pair) ? 'crypto' : 'stocks'; }

// Суточные суммы PNL по каждой группе на сплошной шкале дат: дни без сделок
// должны быть нулями, иначе скользящее окно «съедет» по оси.
// Минимум сделок в окне, чтобы показать процент: на двух-трёх сигналах ROI
// скачет от -100% до +85% и рисует не доходность, а случайность. Меньше -
// разрыв в линии, честнее, чем выдуманная точка.
const MEXC_GRP_MIN = 5;

function mexcGroupSeries_(sigs, winDays) {
  const perDay = {};
  for (const s of sigs) {
    const g = mexcGroupOf_(s);
    const d = (perDay[s.dk] = perDay[s.dk] || { cP: 0, sP: 0, cV: 0, sV: 0, nC: 0, nS: 0 });
    const pnl = mexcPnlSig_(s), stake = mexcStakeOf_(s);
    if (g === 'crypto') { d.cP += pnl; d.cV += stake; d.nC++; }
    else                { d.sP += pnl; d.sV += stake; d.nS++; }
  }
  const keys = Object.keys(perDay).sort();
  if (keys.length < 2) return null;

  // Сплошной ряд дат от первой до последней сделки.
  const toDate = dk => { const [y, m, d] = dk.split('-').map(Number); return new Date(y, m - 1, d); };
  const days = [];
  for (let t = toDate(keys[0]); t <= toDate(keys[keys.length - 1]); t.setDate(t.getDate() + 1)) {
    days.push(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`);
  }

  const labels = [];
  const cUsd = [], sUsd = [], cPct = [], sPct = [];
  let totC = 0, totS = 0, volC = 0, volS = 0, nC = 0, nS = 0;
  for (let i = 0; i < days.length; i++) {
    let cp = 0, sp = 0, cv = 0, sv = 0, cn = 0, sn = 0;
    for (let j = Math.max(0, i - winDays + 1); j <= i; j++) {
      const d = perDay[days[j]];
      if (!d) continue;
      cp += d.cP; sp += d.sP; cv += d.cV; sv += d.sV; cn += d.nC; sn += d.nS;
    }
    labels.push(`${days[i].slice(8, 10)}.${days[i].slice(5, 7)}`);
    cUsd.push(Math.round(cp));
    sUsd.push(Math.round(sp));
    // Процент - это отдача на поставленное за окно, а не от депозита: только так
    // группы с разным числом сделок сравнимы между собой.
    cPct.push(cn >= MEXC_GRP_MIN && cv > 0 ? +(cp / cv * 100).toFixed(1) : null);
    sPct.push(sn >= MEXC_GRP_MIN && sv > 0 ? +(sp / sv * 100).toFixed(1) : null);
    const d = perDay[days[i]];
    if (d) { totC += d.cP; totS += d.sP; volC += d.cV; volS += d.sV; nC += d.nC; nS += d.nS; }
  }
  return {
    labels, cUsd, sUsd, cPct, sPct,
    totC, totS, nC, nS, winDays,
    roiC: volC > 0 ? totC / volC * 100 : null,
    roiS: volS > 0 ? totS / volS * 100 : null,
  };
}

function mexcRenderGroupChart_(sigs) {
  const sums = document.getElementById('mexcGroupSums');
  const note = document.getElementById('mexcGroupNote');
  if (typeof Chart === 'undefined') return false;
  const ctx = document.getElementById('mexcGroupChart')?.getContext('2d');
  if (!ctx) return false;

  const win = MEXC_GRP_WIN[MEXC_STATS.days] || 7;
  const d = mexcGroupSeries_(sigs, win);
  if (!d) return false;
  // Если акций в выборке нет (экспирация 10м), сравнивать не с чем.
  if (!d.nS) {
    if (sums) sums.innerHTML = '';
    if (note) note.textContent = t('mexc.grp.nostocks');
    return false;
  }

  const pct = MEXC_STATS.grpMode !== 'usd';
  const cData = pct ? d.cPct : d.cUsd;
  const sData = pct ? d.sPct : d.sUsd;
  const unit = pct ? '%' : ' USDT';

  const fmtU = v => (v >= 0 ? '+' : '') + Math.round(v).toLocaleString('ru-RU') + ' USDT';
  const fmtR = v => v == null ? '-' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  const col = v => (v >= 0 ? '#4EFFA0' : '#FF5272');
  if (sums) {
    // Показываем обе величины сразу: процент сравнивает группы между собой,
    // USDT говорит, сколько это в деньгах при нынешнем объёме сигналов.
    sums.innerHTML = `<div class="mexc-grp-sums">
      <div class="mexc-grp-sum"><span class="mexc-grp-dot" style="background:#66A3FF"></span>${t('mexc.grp.crypto')}
        <b style="color:${col(d.roiC)}">${fmtR(d.roiC)}</b>
        <span class="mexc-grp-n">${fmtU(d.totC)} · ${d.nC} ${t('mexc.grp.sig')}</span></div>
      <div class="mexc-grp-sum"><span class="mexc-grp-dot" style="background:#FFD166"></span>${t('mexc.grp.stocks')}
        <b style="color:${col(d.roiS)}">${fmtR(d.roiS)}</b>
        <span class="mexc-grp-n">${fmtU(d.totS)} · ${d.nS} ${t('mexc.grp.sig')}</span></div>
    </div>`;
  }
  if (note) {
    note.textContent = `${t('mexc.grp.win')} ${win} ${t('mexc.grp.days')}. ` +
      (pct ? `${t('mexc.grp.gap')} ${MEXC_GRP_MIN}.` : '');
  }

  const zeroLine = {
    id: 'mexcGrpZero',
    afterDraw(chart) {
      const { ctx: c, chartArea, scales: { y } } = chart;
      if (!chartArea || y.min > 0 || y.max < 0) return;
      const py = y.getPixelForValue(0);
      c.save();
      c.strokeStyle = 'rgba(232,234,255,0.28)';
      c.lineWidth = 1; c.setLineDash([4, 4]);
      c.beginPath(); c.moveTo(chartArea.left, py); c.lineTo(chartArea.right, py); c.stroke();
      c.restore();
    }
  };

  MEXC_STATS.charts.grp = new Chart(ctx, {
    type: 'line',
    data: {
      labels: d.labels,
      datasets: [
        { label: t('mexc.grp.crypto'), data: cData, borderColor: '#66A3FF', backgroundColor: 'rgba(102,163,255,0.10)', borderWidth: 2, pointRadius: 0, fill: true, tension: 0.3, spanGaps: false },
        { label: t('mexc.grp.stocks'), data: sData, borderColor: '#FFD166', backgroundColor: 'rgba(255,209,102,0.10)', borderWidth: 2, pointRadius: 0, fill: true, tension: 0.3, spanGaps: false },
      ]
    },
    plugins: [zeroLine],
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        // Своя легенда не нужна: ряд итогов над графиком уже называет обе
        // группы их цветами и сразу даёт суммы.
        legend: { display: false },
        tooltip: { callbacks: { label: c => c.parsed.y == null ? `${c.dataset.label}: -` : `${c.dataset.label}: ${c.parsed.y >= 0 ? '+' : ''}${c.parsed.y}${unit}` } }
      },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 7, maxRotation: 0, font: { size: 9 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { ticks: { color: '#7B84B0', font: { size: 10 }, callback: v => pct ? `${v}%` : `${v}` }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    }
  });
  return true;
}

function initMexcGroupUI() {
  const seg = document.getElementById('mexcGrpSeg');
  if (!seg || seg.dataset.wired) return;
  seg.dataset.wired = '1';
  seg.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const mode = btn.dataset.grp;
    if (!mode || mode === MEXC_STATS.grpMode) return;
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
    MEXC_STATS.grpMode = mode;
    if (tg) tg.HapticFeedback?.selectionChanged();
    renderMexcStats();
  });
}

// Накопленный PNL ветки по ставке профиля (mexcPnlSig_ - учитывает и SPCX, и
// потолки пар, в отличие от devPnlSig(s,'MEXC')). Проценты - от депозита профиля.
function mexcRenderPnlChart_(sigs, pnlFn) {
  if (typeof Chart === 'undefined') return false;
  const ctx = document.getElementById('mexcPnlChart')?.getContext('2d');
  if (!ctx) return false;

  const pnlOf = pnlFn || mexcPnlSig_;
  const daily = {};
  for (const s of sigs) daily[s.dk] = (daily[s.dk] || 0) + pnlOf(s);
  const days = Object.keys(daily).sort();
  if (days.length < 2) return false;

  let cum = 0;
  const labels = [], pct = [];
  for (const dk of days) {
    cum += daily[dk];
    labels.push(`${dk.slice(8, 10)}.${dk.slice(5, 7)}`);
    pct.push(Math.round((cum / profileDeposit()) * 100));
  }

  const grad = ctx.createLinearGradient(0, 0, 0, 200);
  grad.addColorStop(0, 'rgba(247, 147, 26, 0.35)');
  grad.addColorStop(1, 'rgba(247, 147, 26, 0.0)');

  MEXC_STATS.charts.pnl = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets: [{ data: pct, borderColor: '#F7931A', backgroundColor: grad, borderWidth: 2, pointRadius: 0, fill: true, tension: 0.35 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => t('mexc.pnl.tip').replace('{p}', c.parsed.y).replace('{dep}', profileFmtNum_(profileDeposit())) } } },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 6, maxRotation: 0, font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { ticks: { color: '#7B84B0', font: { size: 11 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    }
  });
  return true;
}

function mexcSummaryHtml_(sigs, src, slotExcluded, pnlFn) {
  const pnlOf = pnlFn || mexcPnlSig_;
  let w = 0, l = 0, pnl = 0;
  for (const s of sigs) {
    if (s.res === 'WIN') w++; else if (s.res === 'LOSE') l++;
    pnl += pnlOf(s);
  }
  const dec = w + l;
  const wr = dec ? (w / dec * 100) : null;
  const wrTxt = wr == null ? '-' : wr.toFixed(1) + '%';
  // Безубыток зависит от выплаты выбранной экспирации, поэтому и порог
  // окраски, и сама цифра берутся из текущего набора сигналов.
  const be = mexcBreakeven_(sigs);

  // В режиме «Все» показываем, сколько дал каждый лист - иначе не видно,
  // подхватились ли 30-минутные сигналы вообще.
  let srcLine = '';
  if (src === 'ALL' || !src) {
    const n10 = sigs.filter(s => s.src === '10m').length;
    const n30 = sigs.filter(s => s.src === '30m').length;
    const nAlt = sigs.filter(s => s.alt).length;
    srcLine = `<div class="mexc-src-line pro-only">10м: <b>${n10}</b> &nbsp;·&nbsp; 30м: <b>${n30}</b>` +
              ` &nbsp;·&nbsp; с ALT10m: <b>${nAlt}</b></div>`;
  }

  // При включённом лимите слотов показываем, сколько сигналов реально
  // исключено - иначе непонятно, работает фильтр или нет.
  const slotLine = slotExcluded != null
    ? `<div class="mexc-src-line pro-only">Без слота (лимит 5): <b class="wr-red">${slotExcluded}</b></div>`
    : '';

  return {
    // Новичку - число сигналов, WR и PNL; разбивка и безубыток - в «Про».
    html: `Сигналов: <b>${sigs.length}</b><span class="pro-only"> &nbsp;·&nbsp; WIN <b class="wr-green">${w}</b> &nbsp;·&nbsp; LOSE <b class="wr-red">${l}</b></span>` +
          ` &nbsp;·&nbsp; WR <b class="${wrClassAt_(wr, be)}">${wrTxt}</b>` +
          ` &nbsp;·&nbsp; PNL <b class="${pnl >= 0 ? 'wr-green' : 'wr-red'}">${devFmtUsdt(pnl)}</b>` +
          `<span class="pro-only"> &nbsp;·&nbsp; <span class="mexc-be">б/у ${be.toFixed(1)}%</span></span>` +
          srcLine + slotLine,
    wr, be,
  };
}

async function renderMexcStats() {
  const days = MEXC_STATS.days;
  const sumEl = document.getElementById('mexcSummary');
  mexcDestroyCharts_();
  if (sumEl) { sumEl.className = 'sig-chart-stat'; sumEl.innerHTML = 'Загрузка...'; }

  try {
    // Лимит слотов считается по ОБЪЕДИНЁННОМУ потоку 10м+30м, до того как
    // список сузится до выбранного в «Экспирации» листа - иначе 30-минутные
    // ставки перестанут занимать слоты для 10-минутных и наоборот.
    let sigs = await mexcStatsSignals(days);
    const flt = mexcFilters_();
    // Тег ALT отсекаем ДО симуляции слотов: «выключить ALT» - это решение не
    // брать такие сигналы, а значит и слотов они бы не занимали, и на их
    // месте прошли бы другие. Экспирация ниже, наоборот, только вид на
    // отобранное, поэтому она применяется последней.
    if (flt.alt === 'NO')   sigs = sigs.filter(s => !s.alt);
    if (flt.alt === 'ONLY') sigs = sigs.filter(s => s.alt);
    let slotExcluded = null;
    if (flt.slot) {
      const before = sigs.length;
      sigs = mexcApplySlotLimit_(sigs);
      slotExcluded = before - sigs.length;
    }
    if (flt.src && flt.src !== 'ALL') sigs = sigs.filter(s => s.src === flt.src);
    // Сложный процент - по уже отобранным сделкам. Групповой график и карта
    // риска остаются на фиксированной ставке: они про размер ставки.
    let cmpFn = null;
    if (STATS_CMP.on) {
      const map = statsCmpMap_(sigs.map(s => ({ s, keys: [s] })),
        s => mexcStakeMax_(mexcIs30_(s) ? '30m' : '10m', s.pair), mexcPayoutOf_);
      cmpFn = s => map.get(s) || 0;
    }

    if (!sigs.length) {
      for (const c of ['mexcPnlCard', 'mexcGroupCard', 'mexcDrawdownCard', 'mexcWrDailyCard', 'mexcPairsCard', 'mexcDowCard', 'mexcHourCard', 'mexcTFCard']) mexcShow_(c, false);
      if (sumEl) sumEl.innerHTML = 'Нет данных';
      mexcShow_('mexcEmpty', true);
      return;
    }
    mexcShow_('mexcEmpty', false);

    // Итоговая строка ветки + подсветка по WR (как в «Ленте сигналов»)
    if (sumEl) {
      const s = mexcSummaryHtml_(sigs, flt.src, slotExcluded, cmpFn);
      sumEl.className = 'sig-chart-stat' + (s.wr == null ? '' : s.wr >= s.be + 6 ? ' sig-wr-good' : s.wr < s.be ? ' sig-wr-bad' : '');
      sumEl.innerHTML = s.html;
    }

    // Графики не должны ронять таблицы: если Chart.js не загрузился (CDN
    // недоступен) или упал на конкретных данных, остальная страница обязана
    // отрисоваться - таблицы считаются из тех же сигналов и от Chart.js не зависят.
    try {
      mexcShow_('mexcPnlCard', mexcRenderPnlChart_(sigs, cmpFn));
      mexcShow_('mexcGroupCard', mexcRenderGroupChart_(sigs));
    } catch (e) {
      console.log('MEXC pnl chart error:', e);
      mexcShow_('mexcPnlCard', false);
      mexcShow_('mexcGroupCard', false);
    }
    try {
      mexcShow_('mexcDrawdownCard', mexcRenderDrawdownChart_(sigs, cmpFn, !!cmpFn));
      mexcShow_('mexcRiskCard', mexcRenderRisk_(sigs));
    } catch (e) {
      console.log('MEXC drawdown chart error:', e);
      mexcShow_('mexcDrawdownCard', false);
      mexcShow_('mexcRiskCard', false);
    }
    try {
      MEXC_STATS.charts.wr = typeof Chart === 'undefined' ? null : drawDailyWrChart('mexcWrDailyChart', sigs, days);
      mexcShow_('mexcWrDailyCard', !!MEXC_STATS.charts.wr);
    } catch (e) {
      console.log('MEXC wr chart error:', e);
      mexcShow_('mexcWrDailyCard', false);
    }

    // По парам — состав ветки берём из данных, снизу PNL/WR по текущей ставке страницы
    // Порог раскраски WR в таблицах - по выплате выбранной экспирации.
    const beNow = mexcBreakeven_(sigs);
    const pairOrder = mexcPairOrder_(sigs);
    const pairGroups = devAggregate(sigs, s => s.pair);
    const pairTable = devBuildTable(pairOrder, pairGroups, beNow);
    const pairEl = document.getElementById('mexcPairsTable');
    if (pairEl && pairTable) {
      pairEl.innerHTML = pairTable + mexcBranchSummaryHtml_(sigs) + wrLegendHtml();
      mexcShow_('mexcPairsCard', true);
    } else {
      mexcShow_('mexcPairsCard', false);
    }

    // По дням недели
    const dowOrder = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
    const dowGroups = devAggregate(sigs, s => {
      const [y, m, d] = s.dk.split('-').map(Number);
      return dowOrder[(new Date(y, m - 1, d).getDay() + 6) % 7];
    });
    const dowTable = devBuildTable(dowOrder, dowGroups, beNow);
    devShowTable('mexcDowTable', 'mexcDowCard', dowTable);
    mexcShow_('mexcDowCard', !!dowTable);

    // По часам
    const hourOrder = [];
    for (let h = 0; h < 24; h++) hourOrder.push(`${h}:00`);
    const hourGroups = devAggregate(sigs, s => s.hour == null ? null : `${s.hour}:00`);
    const hourTable = devBuildTable(hourOrder, hourGroups, beNow);
    devShowTable('mexcHourTable', 'mexcHourCard', hourTable);
    mexcShow_('mexcHourCard', !!hourTable);

    // По 15-минутным зонам внутри часа
    const tzOrder = ['0-14', '15-29', '30-44', '45-59'];
    const tzGroups = devAggregate(sigs, s => s.minute == null ? null : tzOrder[Math.floor(s.minute / 15)]);
    const tzTable = devBuildTable(tzOrder, tzGroups, beNow);
    devShowTable('mexcTFTable', 'mexcTFCard', tzTable);
    mexcShow_('mexcTFCard', !!tzTable);

  } catch (e) {
    console.log('MEXC stats error:', e);
    if (sumEl) sumEl.innerHTML = 'Ошибка загрузки';
  }
}

function initMexcStatsUI() {
  const seg = document.getElementById('mexcPeriodSeg');
  if (seg && !seg.dataset.wired) {
    seg.dataset.wired = '1';
    seg.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const days = parseInt(btn.dataset.days, 10);
      if (!days || days === MEXC_STATS.days) return;
      seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      MEXC_STATS.days = days;
      if (tg) tg.HapticFeedback?.selectionChanged();
      renderMexcStats();
    });
  }

  const srcSeg = document.getElementById('mexcSrcSeg');
  if (srcSeg && !srcSeg.dataset.wired) {
    srcSeg.dataset.wired = '1';
    srcSeg.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const src = btn.dataset.src;
      if (!src || src === MEXC_STATS.src) return;
      srcSeg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      MEXC_STATS.src = src;
      if (tg) tg.HapticFeedback?.selectionChanged();
      renderMexcStats();
    });
  }

  initMexcGroupUI();
  initMexcRiskUI();

  const altSeg = document.getElementById('mexcAltSeg');
  if (altSeg && !altSeg.dataset.wired) {
    altSeg.dataset.wired = '1';
    altSeg.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const mode = btn.dataset.alt;
      if (!mode || mode === MEXC_STATS.alt) return;
      altSeg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      MEXC_STATS.alt = mode;
      if (tg) tg.HapticFeedback?.selectionChanged();
      renderMexcStats();
    });
  }

  const slotSeg = document.getElementById('mexcSlotSeg');
  if (slotSeg && !slotSeg.dataset.wired) {
    slotSeg.dataset.wired = '1';
    slotSeg.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      const on = btn.dataset.slot === 'on';
      if (on === MEXC_STATS.slotFilter) return;
      slotSeg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      MEXC_STATS.slotFilter = on;
      if (tg) tg.HapticFeedback?.selectionChanged();
      renderMexcStats();
    });
  }

}

// ===== ВЕТКА BYBIT 5m (лист 5Msignal) =====
// Отдельная ветка: индикатор на 5-минутном графике ByBit, экспирация 5 минут.
// Строку пишет хук; позже в неё дописываются цена через 5 минут («Close 5m»)
// и результат - это и есть отработка сигнала, её показывает журнал страницы.
// Служебные колонки листа о том, кто и как исполнял сигнал, приложение не
// читает вовсе: это закрытые данные, показывать их нельзя никому.
// Лист новый и ещё будет меняться, поэтому колонки ищем по заголовкам, а
// номера ниже - только запасной вариант под нынешнюю раскладку.
// Деньги: ставка из профиля, но не выше боевой для пары (ETH 125, BTC 250,
// прочие пары - как ETH). Выплата у ByBit своя: выигрыш +77.33% ставки,
// проигрыш -102.67% ставки (с комиссией), безубыток 102.67 / 180 = 57.04%.
const BB_STATS = { days: 30, shown: 0, journal: [], charts: {} };
const BB_PAYOUT = 0.7733;
const BB_LOSS = 1.0267;
const BB_BE = 100 * BB_LOSS / (BB_PAYOUT + BB_LOSS);
const bbPctTxt_ = v => (Math.round(v * 100) / 100) + '%';   // 57.04%
const BB_PAGE = 30;                 // строк журнала за один показ
// Запасные номера - под ответ на BB_SELECT_DEFAULT (A,B,C,D,G,H,K,M,O,P,S),
// если в нём вдруг не окажется заголовков.
const BB_COLS_DEFAULT = { ticker: 1, dir: 2, price: 3, settings: 4, ver: 5, tg: 6, recv: 7, close: 8, grp: 10 };
const BB_COLOR = '#22D3EE';
const BB_DOW = {
  ru: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'],
  uk: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'],
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
};

function bbCols_(rows) {
  const head = ((rows && rows[0]) || []).map(h => String(h || '').trim().toLowerCase());
  const at = (re, def) => { const i = head.findIndex(h => re.test(h)); return i >= 0 ? i : def; };
  const d = BB_COLS_DEFAULT;
  return {
    ticker: at(/^ticker$/, d.ticker), dir: at(/^direction$/, d.dir), price: at(/^price$/, d.price),
    settings: at(/^settings$/, d.settings), ver: at(/^direction1$/, d.ver), tg: at(/^tg$/, d.tg),
    recv: at(/^receivedat$/, d.recv), close: at(/^close/, d.close),
    res: at(/^result$/, -1),
    grp: bbGrpCol_(head),
  };
}
// Колонка индикатора в ответе: по заголовку «Indicator»/«Code»…, иначе -
// единственная колонка не из BB_WANT (её добавил bbSelectFromHead_), а без
// заголовков - запасной номер. -1 - колонки нет, индикатор выводим из кода.
function bbGrpCol_(head) {
  if (!head.length || head.every(h => !h)) return BB_COLS_DEFAULT.grp;
  const byName = head.findIndex((h, i) => i > 0 && BB_GRP_RE.test(h));
  if (byName > 0) return byName;
  const rest = head.findIndex((h, i) => i > 0 && !BB_WANT.some(re => re.test(h)) && !BB_PRIVATE_RE.test(h));
  return rest > 0 ? rest : -1;
}
// Индикатор одной строкой, как в колонке S: v.5000, v.6000, v.8000, v.7.
// Пустая ячейка - выводим из кода конфигурации по тому же правилу, что и в
// листе: v.5143/1 → v.5000, v.8005/5 → v.8000, v.7/2 → v.7.
function bbGrp_(raw, ver) {
  const s = String(raw == null ? '' : raw).trim();
  if (s) return s;
  const m = String(ver || '').match(/v\.?\s*(\d+)/i);
  if (!m) return '';
  const n = +m[1];
  return 'v.' + (n >= 1000 ? Math.floor(n / 1000) * 1000 : n);
}

// Цена из листа: хук пишет «2449.86», формула - «2452,28», бывает и
// «76 669,2» с пробелами. Разделитель дробной части - последний из двух.
function bbNum_(v) {
  let s = String(v == null ? '' : v).replace(/[\s ]/g, '');
  if (!s) return null;
  s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = parseFloat(s);
  return isFinite(n) ? n : null;
}

// Строка листа -> сигнал. Время - из «ReceivedAt» (UTC), иначе из A. Дата и
// часы - варшавские, как у остальных веток; в пояс пользователя статистика
// переводит сама. res пустой - результата ещё нет.
function bbParseRow_(r, c) {
  if (!r) return null;
  const dir = String(r[c.dir] || '').trim().toUpperCase();
  if (dir !== 'UP' && dir !== 'DOWN') return null;
  let res = c.res >= 0 ? String(r[c.res] || '').trim() : '';
  if (c.res < 0) { const i = mexcResultIdx_(r); res = i >= 0 ? String(r[i]).trim() : ''; }
  if (!DEV_RESOLVED.has(res)) res = '';
  const iso = String(r[c.recv] || '').trim();
  let ts = /^\d{4}-\d{2}-\d{2}T/.test(iso) ? Date.parse(iso) : NaN;
  if (!isFinite(ts)) ts = rowUtcMs_(r);
  if (ts == null || !isFinite(ts)) return null;
  const p = tzParts_(ts, TZ_HOME);
  const price = bbNum_(r[c.price]);
  const close = bbNum_(r[c.close]);
  return {
    res, dir, pair: sigPairBase(r[c.ticker]), ts,
    dk: tzDk_(p), hour: p.h, minute: p.mi, second: p.s,
    price, close, move: price && close != null ? (close - price) / price * 100 : null,
    priceRaw: String(r[c.price] || '').trim(),
    ver: String(r[c.ver] || '').trim() || String(r[c.settings] || '').trim(),
    grp: bbGrp_(c.grp >= 0 ? r[c.grp] : '', r[c.ver]),
    tg: String(r[c.tg] || '').trim(),
  };
}

// Все строки листа, разобранные один раз на загрузку листа.
let bbParsedCache = null;
async function bybitSignalsAll_() {
  const rows = await fetchBybitSignals();
  if (bbParsedCache && bbParsedCache.rows === rows) return bbParsedCache.sigs;
  const c = bbCols_(rows);
  const sigs = (rows && rows.length > 1) ? rows.slice(1).map(r => bbParseRow_(r, c)).filter(Boolean) : [];
  bbParsedCache = { rows, sigs };
  return sigs;
}

function bbStakeMax_(pair) { return PRO_STAKE_MAX[pair] || PRO_STAKE_MAX.ETH; }
function bbPnlSig_(s) {
  const st = profileStake(bbStakeMax_(s.pair));
  return s.res === 'WIN' ? st * BB_PAYOUT : s.res === 'LOSE' ? -st * BB_LOSS : 0;
}

// Сколько дней показывать на графике WR: у «Всё» - от первого сигнала.
function bbSpanDays_(sigs) {
  if (BB_STATS.days) return BB_STATS.days;
  let min = null;
  for (const s of sigs) if (!min || s.dk < min) min = s.dk;
  if (!min) return 30;
  const [y, m, d] = min.split('-').map(Number);
  const n = new Date();
  return Math.max(1, Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(y, m - 1, d)) / 86400000) + 1);
}

function bbShow_(id, on) {
  const el = document.getElementById(id);
  if (el) el.style.display = on ? 'block' : 'none';
}

function bbDestroyCharts_() {
  for (const k of Object.keys(BB_STATS.charts)) {
    try { BB_STATS.charts[k]?.destroy(); } catch (e) { /* уже уничтожен */ }
    delete BB_STATS.charts[k];
  }
  // Просадку рисует общий renderDrawdownInto, он держит график у себя.
  pnlChartInstances.bbDrawdown?.destroy();
  delete pnlChartInstances.bbDrawdown;
}

function bbSummaryHtml_(sigs, pending, pnlFn) {
  const pnlOf = pnlFn || bbPnlSig_;
  let w = 0, l = 0, pnl = 0;
  for (const s of sigs) {
    if (s.res === 'WIN') w++; else if (s.res === 'LOSE') l++;
    pnl += pnlOf(s);
  }
  const wr = w + l ? w / (w + l) * 100 : null;
  const wait = pending
    ? `<div class="bb-sub-line">${t('bb.sum.wait')}: <b>${pending}</b></div>` : '';
  return {
    html: `${t('bb.sum.sig')}: <b>${sigs.length}</b><span class="pro-only"> &nbsp;·&nbsp; WIN <b class="wr-green">${w}</b> &nbsp;·&nbsp; LOSE <b class="wr-red">${l}</b></span>` +
          ` &nbsp;·&nbsp; WR <b class="${wrClassAt_(wr, BB_BE)}">${wr == null ? '-' : wr.toFixed(1) + '%'}</b>` +
          ` &nbsp;·&nbsp; PNL <b class="${pnl >= 0 ? 'wr-green' : 'wr-red'}">${devFmtUsdt(pnl)}</b>` +
          `<span class="pro-only"> &nbsp;·&nbsp; <span class="mexc-be">${t('bb.sum.be')} ${bbPctTxt_(BB_BE)}</span></span>` + wait,
    wr,
  };
}

// Итог под таблицей пар: деньги и WR по ставке профиля с потолками пар.
function bbPairsTotalHtml_(sigs, pairs) {
  let w = 0, l = 0, pnl = 0;
  for (const s of sigs) {
    if (s.res === 'WIN') w++; else if (s.res === 'LOSE') l++;
    pnl += bbPnlSig_(s);
  }
  if (!(w + l)) return '';
  const wr = w / (w + l) * 100;
  const stakes = pairs.map(p => `${chanEsc_(p)} ${profileStake(bbStakeMax_(p))}`).join(' · ');
  return `<div class="dev-branch-total">
    <span>PNL <b class="${pnl >= 0 ? 'wr-green' : 'wr-red'}">${devFmtUsdt(pnl)}</b></span>
    <span>WR <b class="${wrClassAt_(wr, BB_BE)}">${wr.toFixed(1)}%</b></span>
    <span class="dev-branch-stake">${stakes} USDT</span>
  </div>`;
}

function bbRenderPnlChart_(sigs, pnlFn) {
  if (typeof Chart === 'undefined') return false;
  const ctx = document.getElementById('bbPnlChart')?.getContext('2d');
  if (!ctx) return false;
  const pnlOf = pnlFn || bbPnlSig_;
  const daily = {};
  for (const s of sigs) daily[s.dk] = (daily[s.dk] || 0) + pnlOf(s);
  const days = Object.keys(daily).sort();
  if (days.length < 2) return false;

  let cum = 0;
  const labels = [], pct = [];
  for (const dk of days) {
    cum += daily[dk];
    labels.push(`${dk.slice(8, 10)}.${dk.slice(5, 7)}`);
    pct.push(Math.round(cum / profileDeposit() * 1000) / 10);
  }
  const grad = ctx.createLinearGradient(0, 0, 0, 200);
  grad.addColorStop(0, 'rgba(34, 211, 238, 0.35)');
  grad.addColorStop(1, 'rgba(34, 211, 238, 0.0)');
  BB_STATS.charts.pnl = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets: [{ data: pct, borderColor: BB_COLOR, backgroundColor: grad, borderWidth: 2, pointRadius: days.length > 20 ? 0 : 2, pointBackgroundColor: BB_COLOR, fill: true, tension: 0.3 }] },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => t('mexc.pnl.tip').replace('{p}', c.parsed.y).replace('{dep}', profileFmtNum_(profileDeposit())) } } },
      scales: {
        x: { ticks: { color: '#7B84B0', maxTicksLimit: 6, maxRotation: 0, font: { size: 10 } }, grid: { color: 'rgba(255,255,255,0.04)' } },
        y: { ticks: { color: '#7B84B0', font: { size: 11 }, callback: v => `${v}%` }, grid: { color: 'rgba(255,255,255,0.04)' } }
      }
    }
  });
  return true;
}

// ---- Журнал: сигнал и его отработка ----
function bbFmtPrice_(v) {
  return v == null ? '…' : v.toFixed(sigPrecisionFor(v).precision);
}
function bbJournalRowHtml_(s) {
  const up = s.dir === 'UP';
  const time = `${s.dk.slice(8, 10)}.${s.dk.slice(5, 7)} ${tzPad_(s.hour)}:${tzPad_(s.minute)}`;
  const resCls = s.res === 'WIN' ? 'sig-win' : s.res === 'LOSE' ? 'sig-lose' : s.res ? 'bb-half' : 'sig-pending';
  const resTxt = s.res === 'WIN' ? 'WIN' : s.res === 'LOSE' ? 'LOSE' : s.res ? '50/50' : t('bb.pending');
  let move = '';
  if (s.move != null) {
    // Цвет - за направление сигнала: рост хорош для UP, падение - для DOWN.
    const cls = s.move === 0 ? '' : (up ? s.move > 0 : s.move < 0) ? 'wr-green' : 'wr-red';
    move = `<span class="bb-move ${cls}">${s.move > 0 ? '+' : ''}${s.move.toFixed(2)}%</span>`;
  }
  const tags = [];
  if (s.ver) tags.push(`<span class="bb-tag">${chanEsc_(s.ver.slice(0, 24))}</span>`);
  if (s.tg) {
    const ok = /^ok\b/i.test(s.tg);
    tags.push(`<span class="bb-tag ${ok ? 'bb-ok' : 'bb-bad'}">TG ${ok ? '✓' : chanEsc_(s.tg.slice(0, 16))}</span>`);
  }
  return `<div class="bb-row">
    <div class="bb-row-top">
      <span class="sig-time">${time}</span>
      <span class="sig-pair">${chanEsc_(s.pair)}</span>
      <span class="sig-dir ${up ? 'sig-up' : 'sig-down'}">${up ? '↑ UP' : '↓ DOWN'}</span>
      <span class="bb-res ${resCls}">${resTxt}</span>
    </div>
    <div class="bb-row-sub"><span class="bb-prices">${bbFmtPrice_(s.price)} → ${bbFmtPrice_(s.close)}</span>${move}` +
    (tags.length ? `<span class="bb-tags pro-only">${tags.join('')}</span>` : '') + `</div>
  </div>`;
}

function bbRenderJournal_() {
  const el = document.getElementById('bbJournal');
  const more = document.getElementById('bbMoreBtn');
  if (!el) return;
  const list = BB_STATS.journal;
  el.innerHTML = list.length
    ? list.slice(0, BB_STATS.shown).map(bbJournalRowHtml_).join('')
    : `<div class="signals-empty">${t('bb.empty')}</div>`;
  if (more) {
    const rest = list.length - BB_STATS.shown;
    more.hidden = rest <= 0;
    more.textContent = t('bb.more').replace('{n}', Math.min(rest, BB_PAGE));
  }
}
function bbMore() {
  BB_STATS.shown += BB_PAGE;
  if (tg) tg.HapticFeedback?.selectionChanged();
  bbRenderJournal_();
}

const BB_CARDS = ['bbPnlCard', 'bbDrawdownCard', 'bbWrDailyCard', 'bbPairsCard', 'bbVerCard', 'bbDowCard', 'bbHourCard', 'bbTFCard'];

async function renderBybitStats() {
  const sumEl = document.getElementById('bbSummary');
  bbDestroyCharts_();
  if (sumEl) { sumEl.className = 'sig-chart-stat'; sumEl.innerHTML = t('sig.loading'); }

  try {
    const all = (await bybitSignalsAll_()).map(sigToUserTz_);
    const cutoff = BB_STATS.days ? cutoffDk(BB_STATS.days) : '';
    const inPeriod = all.filter(s => s.dk >= cutoff);
    const sigs = inPeriod.filter(s => s.res);
    const pending = inPeriod.length - sigs.length;

    // Журнал - все сигналы периода, и с результатом, и ещё без него.
    BB_STATS.journal = inPeriod.slice().sort((a, b) => b.ts - a.ts);
    BB_STATS.shown = BB_PAGE;
    bbRenderJournal_();
    bbShow_('bbJournalCard', inPeriod.length > 0);

    if (!sigs.length) {
      for (const c of BB_CARDS) bbShow_(c, false);
      if (sumEl) sumEl.innerHTML = pending ? `${t('bb.sum.wait')}: <b>${pending}</b>` : t('bb.nodata');
      bbShow_('bbEmpty', !inPeriod.length);
      return;
    }
    bbShow_('bbEmpty', false);

    // Сложный процент - как на других ветках: меняет кривую, итог и
    // просадку, таблицы остаются на фиксированной ставке.
    let cmpFn = null;
    if (STATS_CMP.on) {
      const map = statsCmpMap_(sigs.map(s => ({ s, keys: [s] })), s => bbStakeMax_(s.pair), () => BB_PAYOUT, () => BB_LOSS);
      cmpFn = s => map.get(s) || 0;
    }

    if (sumEl) {
      const s = bbSummaryHtml_(sigs, pending, cmpFn);
      sumEl.className = 'sig-chart-stat' + (s.wr == null ? '' : s.wr >= BB_BE + 6 ? ' sig-wr-good' : s.wr < BB_BE ? ' sig-wr-bad' : '');
      sumEl.innerHTML = s.html;
    }

    // Графики не должны ронять таблицы и журнал.
    try { bbShow_('bbPnlCard', bbRenderPnlChart_(sigs, cmpFn)); }
    catch (e) { console.log('ByBit pnl chart error:', e); bbShow_('bbPnlCard', false); }
    try {
      renderDrawdownInto({
        sigs, key: 'bbDrawdown', pnlFn: cmpFn || bbPnlSig_, deposit: profileDeposit(), relPeak: !!cmpFn,
        canvasId: 'bbDrawdownChart', noteId: 'bbDrawdownNote', emptyNote: t('dd.none'),
      });
      bbShow_('bbDrawdownCard', !!pnlChartInstances.bbDrawdown);
    } catch (e) { console.log('ByBit drawdown error:', e); bbShow_('bbDrawdownCard', false); }
    try {
      BB_STATS.charts.wr = typeof Chart === 'undefined' ? null : drawDailyWrChart('bbWrDailyChart', sigs, bbSpanDays_(sigs), BB_BE);
      bbShow_('bbWrDailyCard', !!BB_STATS.charts.wr);
    } catch (e) { console.log('ByBit wr chart error:', e); bbShow_('bbWrDailyCard', false); }

    const pairOrder = mexcPairOrder_(sigs);
    const pairTable = devBuildTable(pairOrder, devAggregate(sigs, s => s.pair), BB_BE);
    const pairEl = document.getElementById('bbPairsTable');
    if (pairEl && pairTable) pairEl.innerHTML = pairTable + bbPairsTotalHtml_(sigs, pairOrder) + wrLegendHtml(BB_BE);
    bbShow_('bbPairsCard', !!pairTable);

    // По индикаторам (колонка S листа: v.5000, v.6000, v.8000...) - только
    // когда их больше одного, иначе это та же строка TOTAL, что и в таблице пар.
    const verOrder = mexcPairOrder_(sigs.map(s => ({ pair: s.grp || '-' })));
    const verTable = verOrder.length > 1
      ? devBuildTable(verOrder.map(chanEsc_), devAggregate(sigs, s => chanEsc_(s.grp || '-')), BB_BE) : '';
    statsShowTable_('bbVerTable', 'bbVerCard', verTable);

    const dowOrder = BB_DOW[currentLang] || BB_DOW.ru;
    statsShowTable_('bbDowTable', 'bbDowCard', devBuildTable(dowOrder, devAggregate(sigs, s => {
      const [y, m, d] = s.dk.split('-').map(Number);
      return dowOrder[(new Date(y, m - 1, d).getDay() + 6) % 7];
    }), BB_BE));

    const hourOrder = [];
    for (let h = 0; h < 24; h++) hourOrder.push(`${h}:00`);
    statsShowTable_('bbHourTable', 'bbHourCard',
      devBuildTable(hourOrder, devAggregate(sigs, s => s.hour == null ? null : `${s.hour}:00`), BB_BE));

    const tzOrder = ['0-14', '15-29', '30-44', '45-59'];
    statsShowTable_('bbTFTable', 'bbTFCard',
      devBuildTable(tzOrder, devAggregate(sigs, s => s.minute == null ? null : tzOrder[Math.floor(s.minute / 15)]), BB_BE));
  } catch (e) {
    console.log('ByBit stats error:', e);
    if (sumEl) sumEl.innerHTML = t('sig.error');
  }
}

function initBybitUI() {
  const seg = document.getElementById('bbPeriodSeg');
  if (!seg || seg.dataset.wired) return;
  seg.dataset.wired = '1';
  seg.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const days = parseInt(btn.dataset.days, 10) || 0;
    if (days === BB_STATS.days) return;
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
    BB_STATS.days = days;
    if (tg) tg.HapticFeedback?.selectionChanged();
    renderBybitStats();
  });
}

// ===== НЕДЕЛЬНЫЙ ОТЧЁТ: СЛАЙД 4:5 ДЛЯ TELEGRAM =====
// Раньше итоги недели собирались скриншотами с трёх вкладок и склейкой в
// редакторе. Здесь тот же набор - цифры недели, PNL трёх бирж на одной шкале,
// пары за неделю, WR по месяцам - рисуется одним слайдом 1080×1350 (в файле -
// вдвое крупнее) и уходит PNG, PDF или ботом в личку.
//
// Цифры недели, пары и WR по месяцам - это сигналы группы 10m в Telegram,
// они для Binance; на слайде это написано прямо. На графике PNL рядом с ними
// MEXC и ByBit 5m - у каждой линии подписана биржа.
//
// Неделя - понедельник..воскресенье по Варшаве, считается из самих
// сигналов, а не из листа «Last 7 Days»: тот скользящий, и цифры зависели
// бы от момента скриншота. В статистику идут только WIN и LOSE.
// Деньги - на депозит 5 000 USDT с боевыми ставками, независимо от профиля:
// так недели сравнимы между собой.
const WK = { mon: null, data: null, canvas: null, busy: false };
const WK_DEP = 5000;
const WK_W = 1080, WK_H = 1350, WK_S = 2;
const WK_COLORS = { PRO: '#66A3FF', MEXC: '#F7931A', BYBIT: BB_COLOR };
const WK_SRC = 'группа 10m в Telegram';            // откуда цифры недели
const WK_SUB = 'Группа 10m в Telegram · Binance';  // подпись нижних карточек

function wkAddDays_(dk, n) {
  const [y, m, d] = dk.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${tzPad_(t.getUTCMonth() + 1)}-${tzPad_(t.getUTCDate())}`;
}
// Понедельник недели, в которую попадает дата.
function wkMonday_(dk) {
  const [y, m, d] = dk.split('-').map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return wkAddDays_(dk, -dow);
}
function wkFmt_(dk) { return `${dk.slice(8, 10)}.${dk.slice(5, 7)}`; }
// По умолчанию - последняя закрытая неделя.
function wkDefaultMonday_() { return wkAddDays_(wkMonday_(warsawNow_().dk), -7); }

function wkStat_(sigs) {
  let w = 0, l = 0;
  for (const s of sigs) { if (s.res === 'WIN') w++; else if (s.res === 'LOSE') l++; }
  return { w, l, n: w + l, wr: w + l ? w / (w + l) * 100 : null };
}

async function wkCompute_(mon) {
  const sun = wkAddDays_(mon, 6);
  const prevMon = wkAddDays_(mon, -7), prevSun = wkAddDays_(mon, -1);
  const rows = await fetchAllSignals();
  const all = rows.slice(1).map(devParseSignal).filter(s => s && (s.res === 'WIN' || s.res === 'LOSE') && s.dk <= sun);
  const inWeek = (s, a, b) => s.dk >= a && s.dk <= b;
  const week = all.filter(s => inWeek(s, mon, sun));
  const prev = all.filter(s => inWeek(s, prevMon, prevSun));

  // Пары за неделю: ETH/BTC × UP/DOWN.
  const pairs = ['ETH', 'BTC'].map(p => {
    const up = wkStat_(week.filter(s => s.pair === p && s.dir === 'UP'));
    const dn = wkStat_(week.filter(s => s.pair === p && s.dir === 'DOWN'));
    return { pair: p, up, dn, tot: wkStat_(week.filter(s => s.pair === p)) };
  });
  const tot = { up: wkStat_(week.filter(s => s.dir === 'UP')), dn: wkStat_(week.filter(s => s.dir === 'DOWN')), tot: wkStat_(week) };

  // Новая система: с 1 июня по конец недели, боевые ставки PRO.
  const era = all.filter(s => s.dk >= ERA_SINCE_DK);
  const proPnl = s => { const st = PRO_STAKE_MAX[s.pair] || PRO_STAKE_MAX.ETH; return s.res === 'WIN' ? st * WR_PAYOUT : -st; };

  // MEXC: оба листа, лимит 5 ставок (как в ветке по умолчанию), боевые ставки.
  let mexc = [];
  try {
    const sheets = await Promise.all(Object.keys(MEXC_SOURCES).map(async k => {
      const r = await MEXC_SOURCES[k].fetch();
      if (!r || r.length < 2) return [];
      return r.slice(1).map(x => { const s = mexcParseSignal(x); if (s) s.src = k; return s; }).filter(Boolean);
    }));
    mexc = mexcApplySlotLimit_(sheets.flat().filter(s => s.res === 'WIN' || s.res === 'LOSE'))
      .filter(s => s.dk >= ERA_SINCE_DK && s.dk <= sun);
  } catch (e) { console.log('weekly MEXC error:', e); }
  const mexcPnl = s => {
    const exp = s.src === '30m' ? '30m' : '10m';
    const st = mexcStakeMax_(exp, s.pair);
    return s.res === 'WIN' ? st * MEXC_PAYOUT[exp] : -st;
  };

  // ByBit 5m: лист 5Msignal, только ETH - так линия подписана на слайде;
  // случайная строка другой пары в ней не окажется. Боевая ставка как у PRO
  // (ETH 125), выигрыш +77.33%, проигрыш -102.67% ставки, без лимита ставок.
  let bybit = [];
  try {
    bybit = (await bybitSignalsAll_())
      .filter(s => s.pair === 'ETH' && (s.res === 'WIN' || s.res === 'LOSE') && s.dk >= ERA_SINCE_DK && s.dk <= sun);
  } catch (e) { console.log('weekly ByBit error:', e); }
  const bybitPnl = s => { const st = bbStakeMax_(s.pair); return s.res === 'WIN' ? st * BB_PAYOUT : -st * BB_LOSS; };

  // Общая ось дат с 1 июня по воскресенье; дни без сделок держат уровень.
  const days = [];
  for (let dk = ERA_SINCE_DK; dk <= sun; dk = wkAddDays_(dk, 1)) days.push(dk);
  const curve = (sigs, fn) => {
    const daily = {};
    for (const s of sigs) daily[s.dk] = (daily[s.dk] || 0) + fn(s);
    const first = sigs.reduce((m, s) => (!m || s.dk < m ? s.dk : m), null);
    let cum = 0;
    return days.map(dk => {
      cum += daily[dk] || 0;
      return first && dk >= first ? Math.round(cum / WK_DEP * 1000) / 10 : null;
    });
  };
  const weekPct = (sigs, fn) => sigs.filter(s => inWeek(s, mon, sun)).reduce((a, s) => a + fn(s), 0) / WK_DEP * 100;

  // WR по месяцам новой системы - до конца недели.
  const months = {};
  for (const s of era) {
    const k = s.dk.slice(0, 7);
    const m = (months[k] = months[k] || { w: 0, l: 0 });
    if (s.res === 'WIN') m.w++; else m.l++;
  }

  return {
    mon, sun,
    week: wkStat_(week), prev: wkStat_(prev), total: wkStat_(all),
    pairs, tot,
    days,
    pro: { curve: curve(era, proPnl), weekPct: weekPct(era, proPnl), stat: wkStat_(week) },
    mexc: { curve: curve(mexc, mexcPnl), weekPct: weekPct(mexc, mexcPnl), stat: wkStat_(mexc.filter(s => inWeek(s, mon, sun))), has: mexc.length > 0 },
    bybit: { curve: curve(bybit, bybitPnl), weekPct: weekPct(bybit, bybitPnl), stat: wkStat_(bybit.filter(s => inWeek(s, mon, sun))), has: bybit.length > 0 },
    months: Object.keys(months).sort().map(k => ({ k, n: months[k].w + months[k].l, wr: months[k].w / (months[k].w + months[k].l) * 100 })),
  };
}

// ---- Рисование ----
function wkLoadImg_(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
function wkRound_(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function wkCard_(c, x, y, w, h, r) {
  c.save();
  wkRound_(c, x, y, w, h, r || 22);
  c.fillStyle = 'rgba(11, 14, 30, 0.86)'; c.fill();
  c.strokeStyle = 'rgba(34, 232, 255, 0.20)'; c.lineWidth = 1.5; c.stroke();
  c.restore();
}
function wkText_(c, txt, x, y, font, color, align) {
  c.font = font; c.fillStyle = color; c.textAlign = align || 'left'; c.textBaseline = 'alphabetic';
  c.fillText(txt, x, y);
}
// Разбивка текста на строки по ширине (шрифт - уже выставленный в c).
function wkLines_(c, txt, maxW) {
  const out = [];
  let line = '';
  for (const w of txt.split(' ')) {
    const t = line ? line + ' ' + w : w;
    if (c.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t;
  }
  if (line) out.push(line);
  return out;
}
// Строка из кусков разного цвета и жирности; не влезает в ширину - шрифт
// уменьшается целиком, а не обрезается.
function wkRich_(c, parts, x, y, maxW, px) {
  const width = size => parts.reduce((a, p) => { c.font = wkF_(p.w, size); return a + c.measureText(p.t).width; }, 0);
  let size = px;
  while (size > 12 && width(size) > maxW) size--;
  for (const p of parts) {
    wkText_(c, p.t, x, y, wkF_(p.w, size), p.c);
    x += c.measureText(p.t).width;
  }
}
const WK_FONT = '-apple-system, "Segoe UI", Roboto, Arial, sans-serif';
const wkF_ = (w, px) => `${w} ${px}px ${WK_FONT}`;
const wkO_ = (w, px) => `${w} ${px}px "Orbitron FP", ${WK_FONT}`;

// Chart.js рисуем на отдельном холсте нужного размера и переносим картинкой.
function wkChartImg_(w, h, cfg) {
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${w}px;height:${h}px`;
  const cv = document.createElement('canvas');
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  cv.width = w; cv.height = h;
  host.appendChild(cv);
  document.body.appendChild(host);
  cfg.options = Object.assign({ responsive: false, animation: false, devicePixelRatio: WK_S }, cfg.options);
  const ch = new Chart(cv, cfg);
  return { cv, done: () => { ch.destroy(); host.remove(); } };
}

async function wkDraw_(d) {
  const cv = document.createElement('canvas');
  cv.width = WK_W * WK_S; cv.height = WK_H * WK_S;
  const c = cv.getContext('2d');
  c.scale(WK_S, WK_S);
  try { await document.fonts.load('900 40px "Orbitron FP"'); } catch (e) {}
  const [bg, logo] = await Promise.all([wkLoadImg_('brand/bg-portrait-1170x2532.jpg').catch(() => null), wkLoadImg_('img/logo.webp').catch(() => null)]);

  // Фон: сцена «по ширине», сверху затемнение - чтобы карточки читались.
  c.fillStyle = '#05060E'; c.fillRect(0, 0, WK_W, WK_H);
  if (bg) {
    const k = Math.max(WK_W / bg.width, WK_H / bg.height);
    c.drawImage(bg, (WK_W - bg.width * k) / 2, (WK_H - bg.height * k) / 2, bg.width * k, bg.height * k);
  }
  const ov = c.createLinearGradient(0, 0, 0, WK_H);
  ov.addColorStop(0, 'rgba(5,6,14,0.30)'); ov.addColorStop(1, 'rgba(5,6,14,0.62)');
  c.fillStyle = ov; c.fillRect(0, 0, WK_W, WK_H);

  // Шапка
  const P = 44;
  if (logo) {
    c.save(); c.shadowColor = 'rgba(157,80,255,0.55)'; c.shadowBlur = 30;
    wkRound_(c, P, 52, 100, 100, 24); c.clip(); c.drawImage(logo, P, 52, 100, 100); c.restore();
  }
  c.save();
  if ('letterSpacing' in c) c.letterSpacing = '3px';
  wkText_(c, 'FUTURES', P + 122, 92, wkO_(900, 46), '#82A9F5');
  wkText_(c, 'PREDICTION', P + 122, 144, wkO_(900, 46), '#B26AFF');
  c.shadowColor = 'rgba(34,232,255,0.5)'; c.shadowBlur = 16;
  wkText_(c, 'WEEKLY RESULTS', P + 124, 180, wkO_(700, 19), '#22E8FF');
  c.restore();
  c.save();
  if ('letterSpacing' in c) c.letterSpacing = '2px';
  wkText_(c, `${wkFmt_(d.mon)} – ${wkFmt_(d.sun)}`, WK_W - P, 106, wkO_(800, 36), '#FFFFFF', 'right');
  c.restore();
  wkText_(c, `${d.sun.slice(0, 4)} · неделя Пн–Вс · время Варшавы`, WK_W - P, 140, wkF_(600, 16), '#8A93BF', 'right');

  // Откуда цифры: плашка над ними, на всю ширину, в цвет линии Binance.
  const sy = 198, sh = 46;
  c.save();
  wkRound_(c, P, sy, WK_W - P * 2, sh, 16);
  c.fillStyle = hexA(WK_COLORS.PRO, 0.13); c.fill();
  c.strokeStyle = hexA(WK_COLORS.PRO, 0.55); c.lineWidth = 1.5; c.stroke();
  c.fillStyle = WK_COLORS.PRO; c.shadowColor = WK_COLORS.PRO; c.shadowBlur = 10;
  c.beginPath(); c.arc(P + 26, sy + sh / 2, 6, 0, Math.PI * 2); c.fill();
  c.restore();
  wkRich_(c, [
    { t: 'Ключевые показатели — ', w: 600, c: '#B8C0E8' },
    { t: WK_SRC, w: 800, c: '#FFFFFF' },
    { t: ' · сигналы для биржи ', w: 600, c: '#B8C0E8' },
    { t: 'Binance', w: 800, c: WK_COLORS.PRO },
  ], P + 44, sy + 30, WK_W - P * 2 - 64, 19);

  // Четыре цифры
  const gw = (WK_W - P * 2 - 16) / 2, kh = 104;
  const kpi = (x, y, val, color, label, extra) => {
    wkCard_(c, x, y, gw, kh, 18);
    wkText_(c, val, x + 22, y + 56, wkF_(800, 44), color);
    if (extra) {
      c.font = wkF_(800, 44);
      const vx = x + 22 + c.measureText(val).width + 12;
      wkText_(c, extra.t, vx, y + 50, wkF_(700, 21), extra.c);
    }
    wkText_(c, label, x + 22, y + 86, wkF_(600, 17), '#8A93BF');
  };
  const fmtWr = v => v == null ? '–' : v.toFixed(1) + '%';
  let delta = null;
  if (d.week.wr != null && d.prev.wr != null) {
    const dv = d.week.wr - d.prev.wr;
    delta = { t: `${dv >= 0 ? '▲' : '▼'} ${Math.abs(dv).toFixed(1)} п.п.`, c: dv >= 0 ? '#4EFFA0' : '#FF5272' };
  }
  const ky = sy + sh + 14;
  kpi(P, ky, fmtWr(d.week.wr), wrHex(d.week.wr || 0), 'WinRate за неделю' + (delta ? ' · к прошлой неделе' : ''), delta);
  kpi(P + gw + 16, ky, String(d.week.n), '#B98BFF', 'Сигналов за неделю');
  kpi(P, ky + kh + 12, fmtWr(d.total.wr), wrHex(d.total.wr || 0), 'WinRate за всё время');
  kpi(P + gw + 16, ky + kh + 12, profileFmtNum_(d.total.n), '#B98BFF', 'Сигналов всего');

  // PNL трёх бирж на одной шкале. Легенда - столбиками: биржа и её цвет,
  // под ними - неделя в % и WR.
  // Под названием биржи - какие сигналы в её линии.
  const lines = [{ key: 'PRO', name: 'Binance · 10m', note: 'только 10-минутные сигналы', b: d.pro }];
  if (d.mexc.has) lines.push({ key: 'MEXC', name: 'MEXC', note: '10- и 30-минутные сигналы', b: d.mexc });
  if (d.bybit.has) lines.push({ key: 'BYBIT', name: 'ByBit 5m', note: 'только 5-минутные сигналы по ETH', b: d.bybit });
  const py = ky + kh * 2 + 12 + 16, ph = 456;
  wkCard_(c, P, py, WK_W - P * 2, ph);
  wkText_(c, 'Total PNL — ' + lines.map(l => l.name.replace(' · 10m', '')).join(', ').replace(/, ([^,]*)$/, ' и $1'),
    P + 24, py + 40, wkF_(700, 22), '#FFFFFF');
  const legW = (WK_W - P * 2 - 48) / 3;
  lines.forEach((l, i) => {
    const x = P + 24 + i * legW, y = py + 74, color = WK_COLORS[l.key];
    c.save(); c.fillStyle = color; c.shadowColor = color; c.shadowBlur = 10;
    c.beginPath(); c.arc(x + 7, y - 7, 7, 0, Math.PI * 2); c.fill(); c.restore();
    wkText_(c, l.name, x + 22, y, wkF_(800, 19), color);
    wkRich_(c, [{ t: l.note, w: 600, c: '#B8C0E8' }], x + 22, y + 23, legW - 34, 15);
    const wp = l.b.weekPct, st = l.b.stat;
    const txt = `неделя ${wp >= 0 ? '+' : ''}${wp.toFixed(1)}%` + (st.n ? ` · WR ${st.wr.toFixed(1)}% (${st.n})` : ' · сделок нет');
    wkRich_(c, [{ t: txt, w: 600, c: '#E8EAFF' }], x + 22, y + 48, legW - 34, 16);
  });

  const chTop = py + 134, cw = WK_W - P * 2 - 28, chH = ph - 146;
  const wkFrom = d.days.indexOf(d.mon), wkTo = d.days.length - 1;
  const ds = lines.map(l => ({ label: l.name, data: l.b.curve, color: WK_COLORS[l.key] }));
  const pnlImg = wkChartImg_(cw, chH, {
    type: 'line',
    data: {
      labels: d.days.map(wkFmt_),
      datasets: [
        ...ds.map(x => ({ data: x.data, fillOnly: true, borderWidth: 0, pointRadius: 0, fill: 'origin', tension: 0.25, spanGaps: false,
          backgroundColor: hexA(x.color, ds.length > 2 ? 0.12 : 0.16) })),
        ...ds.map(x => ({ data: x.data, neon: true, borderColor: x.color, borderWidth: 3, pointRadius: 0, fill: false, tension: 0.25, spanGaps: false })),
      ],
    },
    options: {
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      layout: { padding: { top: 6, right: 6 } },
      scales: {
        x: { ticks: { color: '#8A93BF', maxTicksLimit: 6, maxRotation: 0, font: { size: 15 } }, grid: { color: 'rgba(255,255,255,0.05)' } },
        y: { ticks: { color: '#8A93BF', font: { size: 15 }, callback: v => v + '%' }, grid: { color: 'rgba(255,255,255,0.05)' } },
      },
    },
    plugins: [neonGlowPlugin, {
      // Отчётная неделя - светлой полосой: бирюзовой нельзя, это цвет ByBit.
      id: 'wkBand',
      beforeDatasetsDraw(ch) {
        if (wkFrom < 0) return;
        const xs = ch.scales.x, a = ch.chartArea;
        const x0 = xs.getPixelForValue(wkFrom), x1 = xs.getPixelForValue(wkTo);
        const cc = ch.ctx;
        cc.save();
        cc.fillStyle = 'rgba(255,255,255,0.07)'; cc.fillRect(x0, a.top, Math.max(2, x1 - x0), a.bottom - a.top);
        cc.strokeStyle = 'rgba(255,255,255,0.40)'; cc.setLineDash([4, 4]); cc.beginPath(); cc.moveTo(x0, a.top); cc.lineTo(x0, a.bottom); cc.stroke();
        cc.restore();
      },
    }, {
      id: 'wkZero',
      beforeDatasetsDraw(ch) {
        const y = ch.scales.y.getPixelForValue(0), a = ch.chartArea, cc = ch.ctx;
        if (y < a.top || y > a.bottom) return;
        cc.save(); cc.strokeStyle = 'rgba(255,255,255,0.18)'; cc.beginPath(); cc.moveTo(a.left, y); cc.lineTo(a.right, y); cc.stroke(); cc.restore();
      },
    }],
  });
  c.drawImage(pnlImg.cv, P + 14, chTop, cw, chH);
  pnlImg.done();

  // Подпись внизу считаем заранее: её высота задаёт высоту нижних карточек.
  c.font = wkF_(500, 15);
  const footLines = wkLines_(c, 'Учтены только сигналы с оценкой WIN/LOSE, смешанные (win и loss) исключены. PNL - на депозит 5 000 USDT с боевыми ставками: Binance - ETH 125 / BTC 250, выплата 0.8; MEXC - BTC 250, остальные 150, выплата 0.8 / 0.85, не больше 5 ставок одновременно' + (d.bybit.has ? `; ByBit 5m - только ETH, ставка 125, выигрыш +${bbPctTxt_(BB_PAYOUT * 100)}, проигрыш -${bbPctTxt_(BB_LOSS * 100)}.` : '.'), WK_W - P * 2);
  const footLh = 21, footTop = WK_H - 30 - (footLines.length - 1) * footLh;

  // Пары за неделю
  const ry = py + ph + 18, rh = footTop - 30 - ry, rw = (WK_W - P * 2 - 16) / 2;
  wkCard_(c, P, ry, rw, rh);
  c.save(); c.fillStyle = '#22E8FF'; c.shadowColor = '#22E8FF'; c.shadowBlur = 10; c.fillRect(P + 22, ry + 26, 10, 10); c.restore();
  wkText_(c, 'По парам — неделя', P + 42, ry + 38, wkF_(700, 21), '#FFFFFF');
  wkText_(c, WK_SUB, P + 42, ry + 62, wkF_(700, 15), WK_COLORS.PRO);
  const cols = [P + 20, P + 140, P + 204, P + 282, P + 344, P + 402, P + rw - 18];
  const hy = ry + 92;
  ['', '↑ Всего', '↑ WR', '↓ Всего', '↓ WR', 'Всего', 'WR'].forEach((h, i) =>
    wkText_(c, h, cols[i], hy, wkF_(600, 14), '#8A93BF', i ? 'right' : 'left'));
  const wrCell = s => s.n ? s.wr.toFixed(0) + '%' : '–';
  const row = (y, name, r, bold) => {
    const f = wkF_(bold ? 800 : 600, 18);
    wkText_(c, name, cols[0], y, f, '#FFFFFF');
    wkText_(c, String(r.up.n), cols[1], y, f, '#E8EAFF', 'right');
    wkText_(c, wrCell(r.up), cols[2], y, f, r.up.n ? wrHex(r.up.wr) : '#8A93BF', 'right');
    wkText_(c, String(r.dn.n), cols[3], y, f, '#E8EAFF', 'right');
    wkText_(c, wrCell(r.dn), cols[4], y, f, r.dn.n ? wrHex(r.dn.wr) : '#8A93BF', 'right');
    wkText_(c, String(r.tot.n), cols[5], y, f, '#E8EAFF', 'right');
    wkText_(c, r.tot.n ? r.tot.wr.toFixed(1) + '%' : '–', cols[6], y, f, r.tot.n ? wrHex(r.tot.wr) : '#8A93BF', 'right');
    c.save(); c.strokeStyle = 'rgba(255,255,255,0.06)'; c.beginPath(); c.moveTo(P + 18, y - 28); c.lineTo(P + rw - 14, y - 28); c.stroke(); c.restore();
  };
  row(hy + 44, 'ETH', d.pairs[0]);
  row(hy + 88, 'BTC', d.pairs[1]);
  row(hy + 132, 'ИТОГО', d.tot, true);

  // WR по месяцам - сигналы группы 10m (Binance)
  const mx = P + rw + 16;
  wkCard_(c, mx, ry, rw, rh);
  c.save(); c.fillStyle = '#FFD166'; c.shadowColor = '#FFD166'; c.shadowBlur = 10; c.fillRect(mx + 22, ry + 26, 10, 10); c.restore();
  wkText_(c, 'WinRate по месяцам', mx + 42, ry + 38, wkF_(700, 21), '#FFFFFF');
  wkText_(c, WK_SUB, mx + 42, ry + 62, wkF_(700, 15), WK_COLORS.PRO);
  const MN = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
  const mons = d.months.slice(-6);
  // Шкала с шагом 5%: иначе верхняя метка («72%») налезала на соседнюю.
  const lo = Math.min(50, Math.floor((Math.min(...mons.map(m => m.wr), WR_BREAKEVEN) - 2) / 5) * 5);
  const hi = Math.max(65, Math.ceil((Math.max(...mons.map(m => m.wr)) + 4) / 5) * 5);
  const monImg = wkChartImg_(rw - 24, rh - 84, {
    type: 'bar',
    data: { labels: mons.map(m => MN[+m.k.slice(5, 7) - 1]), datasets: [{ data: mons.map(m => +m.wr.toFixed(1)), borderRadius: 8, backgroundColor: mons.map(m => wrRgba(m.wr).replace('0.65', '0.88')) }] },
    options: {
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      layout: { padding: { top: 26 } },
      scales: {
        x: { ticks: { color: '#8A93BF', font: { size: 15 } }, grid: { display: false } },
        y: { min: lo, max: hi, ticks: { color: '#8A93BF', font: { size: 13 }, callback: v => v + '%', stepSize: 5 }, grid: { color: 'rgba(255,255,255,0.05)' } },
      },
    },
    plugins: [{
      id: 'wkLbl',
      afterDatasetsDraw(ch) {
        const cc = ch.ctx;
        ch.getDatasetMeta(0).data.forEach((b, i) => {
          cc.save(); cc.fillStyle = '#FFFFFF'; cc.font = wkF_(700, 15); cc.textAlign = 'center';
          cc.fillText(mons[i].wr.toFixed(1) + '%', b.x, b.y - 8); cc.restore();
        });
        const y = ch.scales.y.getPixelForValue(WR_BREAKEVEN), a = ch.chartArea;
        cc.save(); cc.setLineDash([6, 5]); cc.strokeStyle = '#FFD166'; cc.lineWidth = 2;
        cc.beginPath(); cc.moveTo(a.left, y); cc.lineTo(a.right, y); cc.stroke(); cc.restore();
      },
    }],
  });
  c.drawImage(monImg.cv, mx + 12, ry + 76, rw - 24, rh - 84);
  monImg.done();

  // Подпись: как считали
  footLines.forEach((ln, i) => wkText_(c, ln, P, footTop + i * footLh, wkF_(500, 15), '#8A93BF'));
  return cv;
}

// ---- Файлы ----
function wkBlob_(cv, type, q) { return new Promise(res => cv.toBlob(res, type, q)); }
// PDF на одну страницу с JPEG внутри. Своим кодом: библиотека ради одной
// картинки весила бы больше всего остального раздела.
async function wkPdf_(jpegBlob, w, h) {
  const img = new Uint8Array(await jpegBlob.arrayBuffer());
  const enc = s => new TextEncoder().encode(s);
  const pw = WK_W, ph = WK_H;                          // размер страницы в пунктах
  const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
  const parts = [], offs = [];
  let len = 0;
  const push = b => { parts.push(b); len += b.length; };
  push(enc('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'));
  const obj = (n, body) => { offs[n] = len; push(enc(`${n} 0 obj\n`)); body(); push(enc('\nendobj\n')); };
  obj(1, () => push(enc('<< /Type /Catalog /Pages 2 0 R >>')));
  obj(2, () => push(enc('<< /Type /Pages /Kids [3 0 R] /Count 1 >>')));
  obj(3, () => push(enc(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`)));
  obj(4, () => {
    push(enc(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>\nstream\n`));
    push(img);
    push(enc('\nendstream'));
  });
  obj(5, () => push(enc(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)));
  const xref = len;
  let x = 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  push(enc(x + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return new Blob(parts, { type: 'application/pdf' });
}
function wkFileName_(ext) { return `weekly_${wkFmt_(WK.data.mon).replace('.', '-')}_${wkFmt_(WK.data.sun).replace('.', '-')}_${WK.data.sun.slice(0, 4)}.${ext}`; }
function wkStatus_(msg, cls) {
  const el = document.getElementById('wkStatus');
  if (el) { el.textContent = msg || ''; el.className = 'wk-status' + (cls ? ' ' + cls : ''); }
}
function wkDownload_(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function wkDownloadPng() {
  if (!WK.canvas) return;
  wkDownload_(await wkBlob_(WK.canvas, 'image/png'), wkFileName_('png'));
  wkStatus_('PNG сохранён. Если загрузка не началась (Telegram на телефоне) - отправьте себе в бота.');
}
async function wkDownloadPdf() {
  if (!WK.canvas) return;
  const jpg = await wkBlob_(WK.canvas, 'image/jpeg', 0.92);
  wkDownload_(await wkPdf_(jpg, WK.canvas.width, WK.canvas.height), wkFileName_('pdf'));
  wkStatus_('PDF сохранён. Если загрузка не началась (Telegram на телефоне) - отправьте себе в бота.');
}
function wkB64_(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}
// Картинка и PDF - в личный чат с ботом, через тот же Apps Script, что
// отдаёт каналы. Сервер проверяет подпись initData и что это владелец.
async function wkSendToBot() {
  if (!WK.canvas || WK.busy) return;
  const url = chanApiUrl_();
  const initData = (tg && tg.initData) || '';
  if (!url || !initData) { wkStatus_('Отправка работает только внутри Telegram.', 'err'); return; }
  WK.busy = true;
  const btn = document.getElementById('wkSendBtn');
  if (btn) btn.disabled = true;
  wkStatus_('Отправляю…');
  try {
    const jpg = await wkBlob_(WK.canvas, 'image/jpeg', 0.92);
    const pdf = await wkPdf_(jpg, WK.canvas.width, WK.canvas.height);
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        action: 'sendWeeklyReport', initData,
        week: `${wkFmt_(WK.data.mon)} – ${wkFmt_(WK.data.sun)}.${WK.data.sun.slice(0, 4)}`,
        name: wkFileName_('pdf').replace(/\.pdf$/, ''),
        jpg: await wkB64_(jpg), pdf: await wkB64_(pdf),
      }),
    });
    const j = await res.json().catch(() => null);
    if (j && j.ok) wkStatus_('Отправлено: картинка и PDF - в чате с ботом.', 'ok');
    else wkStatus_('Не отправилось: ' + ((j && j.error) || ('HTTP ' + res.status)), 'err');
  } catch (e) {
    wkStatus_('Не отправилось: ' + (e && e.message || e), 'err');
  } finally {
    WK.busy = false;
    if (btn) btn.disabled = false;
  }
}

// ---- Страница ----
async function wkRender_() {
  const host = document.getElementById('wkPreview');
  const lbl = document.getElementById('wkWeekLbl');
  if (!host) return;
  const mon = WK.mon;
  if (lbl) lbl.textContent = `${wkFmt_(mon)} – ${wkFmt_(wkAddDays_(mon, 6))}.${wkAddDays_(mon, 6).slice(0, 4)}`;
  const curMon = wkMonday_(warsawNow_().dk);
  const next = document.getElementById('wkNext');
  if (next) next.disabled = mon >= curMon;
  const note = document.getElementById('wkWeekNote');
  if (note) note.textContent = mon === curMon ? 'текущая неделя - ещё не закончилась' : '';
  host.classList.add('loading');
  wkStatus_('');
  try {
    const d = await wkCompute_(mon);
    if (WK.mon !== mon) return;                       // пока считали, переключили неделю
    const cv = await wkDraw_(d);
    if (WK.mon !== mon) return;
    WK.data = d; WK.canvas = cv;
    cv.className = 'wk-canvas';
    host.innerHTML = '';
    host.appendChild(cv);
  } catch (e) {
    console.log('weekly report error:', e);
    wkStatus_('Не удалось собрать отчёт: ' + (e && e.message || e), 'err');
  } finally {
    host.classList.remove('loading');
  }
}
function wkShift(n) {
  const curMon = wkMonday_(warsawNow_().dk);
  const m = wkAddDays_(WK.mon, n * 7);
  if (m > curMon) return;
  WK.mon = m;
  if (tg) tg.HapticFeedback?.selectionChanged();
  wkRender_();
}
function wkOpen_() {
  if (!WK.mon) WK.mon = wkDefaultMonday_();
  wkRender_();
}

// ===== ДОСТУП К КАНАЛАМ =====
// Экран показывает персональный список приватных каналов: куда можно вступить,
// где пользователь уже есть и что в его тариф не входит. Список приходит из
// Apps Script и только после проверки подписи initData - иначе любой желающий
// подставил бы чужой user_id и выгреб все инвайт-ссылки разом.
//
// Вступление идёт через join request: ссылка лишь создаёт заявку, а впускает
// бот, сверившись с листом Access. Поэтому утечка самой ссылки доступ не даёт.
//
// Пока эндпоинт не прописан (CHAN_API пустой), экран не ломается и не пугает
// ошибкой: он показывает карточку основного канала - ровно то, что делала
// кнопка на главной до этой правки.
const CHAN_API = 'https://script.google.com/macros/s/AKfycbxzuUnymRVKBRbLkd7OzGaT5CcHn-tZUhK5d-0K0Q4wfBLNqWNqB0x1xqcEzQWJkOwwZg/exec';
const CHAN_MAIN_LINK = 'https://t.me/+Bx9PHt1Dy743ZTgy';  // основной канал - остаётся карточкой в любом режиме
const CHAN_TTL_MS = 60 * 1000;                            // ответ живёт минуту: лишний заход не бьёт по getChatMember
const CHAN_STATE = { data: null, at: 0, loading: false };

function chanApiUrl_() {
  // Переопределение через localStorage нужно только для отладки на стенде.
  try { return localStorage.getItem('fp_chan_api') || CHAN_API; } catch (e) { return CHAN_API; }
}

function chanEsc_(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Ссылку отдаём в href только если она действительно телеграмная: в листе
// Channels может оказаться опечатка или javascript:-мусор.
function chanSafeLink_(v) {
  const u = String(v || '').trim();
  return /^https:\/\/t\.me\//i.test(u) ? u : '';
}

const CHAN_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.562 8.248l-1.97 9.289c-.145.658-.537.818-1.084.508l-3-2.21-1.447 1.394c-.16.16-.295.295-.605.295l.213-3.053 5.56-5.023c.242-.213-.054-.333-.373-.12L7.17 13.678l-2.95-.924c-.64-.203-.654-.64.136-.954l11.521-4.443c.536-.194 1.006.131.685.891z"/></svg>';
const CHAN_LOCK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/></svg>';
const CHAN_CHECK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';

// Запасной список: основной канал. Он публичный, ссылка на него и так есть в
// двух других местах приложения, поэтому показать её без бэкенда не страшно.
function chanFallback_() {
  return {
    channels: [{ key: 'main', title: t('chan.main'), description: t('chan.mainsub'), state: 'open', join_link: CHAN_MAIN_LINK }],
    folder_link: '',
    fallback: true,
  };
}

async function chanLoad_() {
  const url = chanApiUrl_();
  if (!url) return { data: chanFallback_(), note: 'offline' };

  const initData = (tg && tg.initData) || '';
  if (!initData) return { data: chanFallback_(), note: 'notg' };

  // Content-Type намеренно text/plain: на application/json браузер шлёт
  // preflight OPTIONS, а веб-приложения Apps Script его не обрабатывают.
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'getMyChannels', initData, lang: currentLang }),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const j = await res.json();
  if (!j || j.ok !== true) throw new Error((j && j.error) || 'bad response');
  return { data: { channels: j.channels || [], folder_link: j.folder_link || '' }, note: '' };
}

function chanCardHtml_(c) {
  const state = c.state === 'joined' ? 'joined' : (c.state === 'open' ? 'open' : 'locked');
  const link = state === 'open' ? chanSafeLink_(c.join_link) : '';
  const title = chanEsc_(c.title || c.key || '');
  const desc = c.description ? '<div class="chan-desc">' + chanEsc_(c.description) + '</div>' : '';

  let badge = '';
  if (state === 'joined') badge = '<span class="chan-badge chan-badge-ok">' + CHAN_CHECK + chanEsc_(t('chan.joined')) + '</span>';
  if (state === 'locked') badge = '<span class="chan-badge chan-badge-lock">' + CHAN_LOCK + chanEsc_(t('chan.locked')) + '</span>';

  let action = '';
  if (state === 'open' && link) {
    action = '<a class="chan-btn" href="' + chanEsc_(link) + '" target="_blank" rel="noopener">' +
             chanEsc_(t('chan.join')) +
             '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="13 6 19 12 13 18"/></svg></a>';
  } else if (state === 'locked') {
    action = '<div class="chan-lockhint">' + chanEsc_(t('chan.lockhint')) + '</div>';
  }

  return '<div class="chan-card chan-' + state + '">' +
         '<div class="chan-top"><span class="chan-ico">' + CHAN_ICON + '</span>' +
         '<div class="chan-body"><div class="chan-name">' + title + '</div>' + desc + '</div>' +
         badge + '</div>' + action + '</div>';
}

function chanRender_(data, note) {
  const list = document.getElementById('chanList');
  const statusEl = document.getElementById('chanStatus');
  const folderEl = document.getElementById('chanFolder');
  if (!list) return;

  const chans = (data && data.channels) || [];
  if (!chans.length) {
    list.innerHTML = '<div class="signals-empty">' + chanEsc_(t('chan.empty')) + '</div>';
  } else {
    list.innerHTML = chans.map(chanCardHtml_).join('');
  }

  if (statusEl) {
    if (note === 'offline' || note === 'notg') {
      statusEl.className = 'chan-status chan-status-note';
      statusEl.textContent = t(note === 'notg' ? 'chan.notg' : 'chan.offline');
    } else if (note === 'err') {
      statusEl.className = 'chan-status chan-status-err';
      statusEl.innerHTML = chanEsc_(t('chan.err')) +
        (isDevAdmin() && CHAN_STATE.err
          ? '<div class="chan-err-tech">' + chanEsc_(CHAN_STATE.err) + '</div>'
          : '');
    } else {
      const open = chans.filter(c => c.state === 'joined' || c.state === 'open').length;
      statusEl.className = 'chan-status chan-status-count';
      statusEl.textContent = t('chan.count').replace('{a}', open).replace('{b}', chans.length);
    }
  }

  const folder = chanSafeLink_(data && data.folder_link);
  if (folderEl) {
    if (folder) {
      folderEl.style.display = '';
      folderEl.innerHTML = '<a class="chan-folder-btn" href="' + chanEsc_(folder) + '" target="_blank" rel="noopener">' +
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>' +
        chanEsc_(t('chan.folder')) + '</a>';
    } else {
      folderEl.style.display = 'none';
      folderEl.innerHTML = '';
    }
  }
}

async function renderChannels(force) {
  const list = document.getElementById('chanList');
  if (!list) return;

  // Свежий ответ переиспользуем: пользователь часто уходит в Telegram вступать
  // и возвращается обратно, и каждый такой заход бил бы по API ботом.
  if (!force && CHAN_STATE.data && Date.now() - CHAN_STATE.at < CHAN_TTL_MS) {
    chanRender_(CHAN_STATE.data, CHAN_STATE.note);
    return;
  }
  if (CHAN_STATE.loading) return;
  CHAN_STATE.loading = true;
  if (!CHAN_STATE.data) list.innerHTML = '<div class="signals-loading">' + chanEsc_(t('chan.loading')) + '</div>';

  try {
    const r = await chanLoad_();
    CHAN_STATE.data = r.data; CHAN_STATE.note = r.note; CHAN_STATE.at = Date.now();
    chanRender_(r.data, r.note);
  } catch (e) {
    console.warn('channels:', e);
    // Ошибку показываем вместе с основным каналом: пустой экран выглядит как
    // поломка приложения, хотя недоступен только список.
    CHAN_STATE.data = chanFallback_(); CHAN_STATE.note = 'err'; CHAN_STATE.at = 0;
    // Текст ошибки сервера нужен только владельцу: с телефона иначе не понять,
    // упал ли запрос по сети или сервер отверг подпись.
    CHAN_STATE.err = String((e && e.message) || e);
    chanRender_(CHAN_STATE.data, 'err');
  } finally {
    CHAN_STATE.loading = false;
  }
}

function refreshChannels() {
  const btn = document.getElementById('chanRefreshBtn');
  if (btn) btn.classList.add('spinning');
  renderChannels(true).finally(() => { if (btn) btn.classList.remove('spinning'); });
}

// ===== INIT =====
// ===== РЕЖИМ ОДНОЙ СТРАНИЦЫ «БЛИЖАЙШИЕ ЗОНЫ» =====
// Партнёрам нужна ссылка именно на зоны, без остальной кухни. Признак
// берём из трёх мест: start_param мини-приложения (t.me/<бот>/<апп>?startapp=zones),
// хэша и query - чтобы ссылка работала и в Telegram, и просто в браузере.
// Это ОФОРМЛЕНИЕ, а не защита: файлы приложения открыты, и по базовому
// адресу по-прежнему доступно всё. Скрытие навигации лишь убирает соблазн
// бродить по разделам.
const ZONES_ONLY = (() => {
  try {
    const sp = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || '';
    const hash = (location.hash || '').replace(/^#/, '');
    const q = new URLSearchParams(location.search).get('view') || '';
    return [sp, hash, q].includes('zones');
  } catch (e) { return false; }
})();

document.addEventListener('DOMContentLoaded', () => {
  modeSyncClass_();
  applyTranslations();
  devGateApply();
  syncPageAnimations_();

  if (ZONES_ONLY) {
    // Тяжёлую загрузку главной пропускаем: партнёру она не нужна, а зоны
    // тянут свои данные сами - страница открывается заметно быстрее.
    document.body.classList.add('zones-only');
    navigate('zones');
    return;
  }

  updateHeader('home');
  loadStatsPreview();
  loadHomePnl_();
  loadSignalsList();
  initSignalChartUI();
  initCalculator();
});
