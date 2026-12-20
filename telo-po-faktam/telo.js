/* «Тело по фактам»: данные курса из course-outline.json, прогресс в localStorage. Без сборки и зависимостей. */
(function () {
  'use strict';

  var BASE = '/telo-po-faktam/';
  // Тариф пользователя ('osnovy' | 'polny' | 'maksimum' | null) приходит с сервера после входа по ссылке из бота.
  var TIER = null;
  // API бота курса: проверяет вход и тариф и отдаёт конспекты. Платные тексты в статический сайт не попадают.
  var API_URL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://127.0.0.1:8787' : 'https://pd.restaurantsecret.ru';
  var SESSION_KEY = 'telo_course_session_v1';
  // Тариф, увиденный при последнем входе: по нему шапка решает, показывать ли «Мои уроки».
  var TIER_KEY = 'telo_course_tier_v1';
  // Доступ и оплата оформляются в Telegram-боте курса (решение Даши 15.12.2026), бесплатный урок открыт на сайте.
  // TODO: подставить ссылку на бота (например 'https://t.me/имя_бота'), когда бот будет создан в BotFather.
  // Пока ссылки пусты: кнопка бесплатного урока ведёт на страницу урока, кнопки тарифов показывают пояснение.
  var BOT_URL = 'https://t.me/telopofactam_bot';
  function botLink(param, fallback) { return BOT_URL ? BOT_URL + '?start=' + encodeURIComponent(param) : fallback; }
  var STORAGE_KEY = 'telo_course_progress_v1';
  var COVERS = [];
  var TIER_RANK = { osnovy: 0, polny: 1, maksimum: 2 };
  var TIER_LABEL = { osnovy: 'Основы', polny: 'Полный', maksimum: 'Максимум' };

  // Описания тарифов те же, что в боте курса (course-bot, texts.py). Число тем считается из структуры курса.
  var TIER_CARDS = [
    { id: 'osnovy', title: 'Основы', price: 990, later: 1990, lead: 'Фундаментальные знания для осознанных тренировок', materials: ['Базовый конспект с ключевыми выводами'] },
    { id: 'polny', title: 'Полный', price: 2490, later: 4900, lead: 'Углублённое понимание физиологии и тренировочных процессов', recommended: true, prev: 'Основы', materials: ['Базовый и расширенный конспекты', 'Практическое применение полученных знаний'] },
    { id: 'maksimum', title: 'Максимум', price: 4900, later: 8900, lead: 'Максимальное погружение в науку о фитнесе для тех, кто стремится к экспертному уровню знаний', prev: 'Полный', materials: ['«Мой словарь»: сохраняйте термины и выводы и учите термины карточками', 'Базовый и расширенный конспекты', 'Практическое применение полученных знаний', 'Все будущие обновления курса и новые уроки без доплаты'] }
  ];

  /* ---------- Вспомогательное ---------- */

  function h(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var value = attrs[key];
      if (value === false || value === null || value === undefined) return;
      if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value === true ? '' : value);
    });
    [].concat(children || []).forEach(function (child) {
      if (child === null || child === undefined || child === false) return;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  function icon(name, extra) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (extra) svg.setAttribute('class', extra);
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  }

  function plural(n, one, few, many) {
    var m10 = n % 10;
    var m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  }

  function rub(value) {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' ₽';
  }

  function getSession() { try { return window.localStorage.getItem(SESSION_KEY) || ''; } catch (e) { return ''; } }
  function setSession(value) {
    try { if (value) window.localStorage.setItem(SESSION_KEY, value); else window.localStorage.removeItem(SESSION_KEY); } catch (e) { /* хранилище недоступно */ }
  }

  function rememberTier(tier) {
    try { if (tier) window.localStorage.setItem(TIER_KEY, tier); else window.localStorage.removeItem(TIER_KEY); } catch (e) { /* хранилище недоступно */ }
    showAccess();
  }
  function knownTier() { try { return window.localStorage.getItem(TIER_KEY) || ''; } catch (e) { return ''; } }

  /* У кого тариф уже открыт, бесплатный урок не предлагаем: в шапке вместо него «Мои уроки». */
  function showAccess() {
    var paid = Boolean(getSession() && knownTier());
    var head = document.querySelector('.ae-top .btn');
    if (head) {
      var inCabinet = document.body.getAttribute('data-page') === 'learn';
      head.hidden = paid && inCabinet;
      if (paid && !inCabinet) { head.removeAttribute('data-bot'); head.textContent = 'Мои уроки'; head.setAttribute('href', BASE + 'learn/'); }
    }
    [].forEach.call(document.querySelectorAll('#hero-actions [data-bot="free"], section[aria-labelledby="free-title"]'), function (el) { el.hidden = paid; });
  }

  /* Запрос к API бота: {status, body}. Сетевая ошибка отклоняет промис. */
  function api(path, options) {
    options = options || {};
    var headers = {};
    var session = getSession();
    if (session) headers.Authorization = 'Bearer ' + session;
    if (options.body) headers['Content-Type'] = 'application/json';
    return fetch(API_URL + path, { method: options.method || 'GET', headers: headers, body: options.body ? JSON.stringify(options.body) : undefined })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (body) { return { status: response.status, body: body }; });
      });
  }

  /* Вход: одноразовая ссылка из бота (?t=...) меняется на сессию; иначе проверяем сохранённую сессию.
     Результат: {tier} | {error: 'link'} | null (не вошли). */
  function authenticate() {
    var token = new URLSearchParams(location.search).get('t');
    if (!token) return checkSession();
    // Ссылку убираем из адреса только после ответа: пока его нет, кнопка Safari и обновление страницы
    // должны получить тот же адрес.
    return api('/api/course/login', { method: 'POST', body: { token: token } }).then(function (r) {
      release();
      setToken('');
      if (r.status === 200 && r.body.session) { setSession(r.body.session); rememberTier(r.body.tier); carry(r.body.handoff); return { tier: r.body.tier }; }
      // В адресе могла остаться старая ссылка: если в этом браузере уже вошли, это не ошибка.
      return checkSession().then(function (auth) { return auth || { error: 'link' }; });
    }, function (error) { release(); throw error; });
  }

  function checkSession() {
    if (!getSession()) return Promise.resolve(null);
    return api('/api/course/me').then(function (r) {
      if (r.status === 200) { rememberTier(r.body.tier); carry(r.body.handoff); return { tier: r.body.tier }; }
      if (r.status === 401) { setSession(''); rememberTier(''); }
      return null;
    });
  }

  /* Telegram открывает ссылки во встроенном браузере. Его кнопка Safari открывает текущий адрес, а вход
     лежит в памяти встроенного браузера. Поэтому на телефоне в адресе всегда есть свежая одноразовая
     ссылка: она переносит вход в другой браузер и не занимает ещё одно устройство. */
  var PHONE = /iPhone|iPad|iPod|Android/.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

  function setToken(value) {
    var url = new URL(location.href);
    if (value) url.searchParams.set('t', value); else url.searchParams.delete('t');
    try { history.replaceState(history.state, '', url.pathname + url.search + url.hash); } catch (e) { /* не страшно */ }
  }

  function carryLogin() {
    if (!PHONE || document.hidden || !getSession()) return;
    api('/api/course/handoff', { method: 'POST' }).then(function (r) {
      if (r.status === 200 && getSession()) carry(r.body.token);
    }).catch(function () { /* адрес останется без ссылки */ });
  }

  function carry(token) { if (PHONE && token) setToken(token); }

  /* ---------- Обезличенная статистика ----------
     Уходит только «что произошло»: название события и значение из закрытого списка (course-bot,
     analytics.py). Ни номера посетителя, ни cookie. Чтобы считать людей, а не нажатия, браузер сам
     помнит у себя, что он уже отмечал сегодня, и отправляет только признак 0 или 1.
     ?notrack=1 выключает статистику в этом браузере (для своих заходов), ?notrack=0 включает. */
  var STATS_KEY = 'telo_course_stats_v1';
  var NOTRACK_KEY = 'telo_course_notrack';
  var queue = [];
  var flushTimer = null;
  // Пока идёт вход по ссылке из бота, события ждут: по сессии сервер узнаёт тариф и свои заходы.
  var holding = /[?&]t=/.test(location.search);

  var notrack = (function () {
    try {
      var asked = new URLSearchParams(location.search).get('notrack');
      if (asked === '1') window.localStorage.setItem(NOTRACK_KEY, '1');
      if (asked === '0') window.localStorage.removeItem(NOTRACK_KEY);
      return window.localStorage.getItem(NOTRACK_KEY) === '1' || navigator.webdriver === true;
    } catch (e) { return false; }
  })();

  function moscowDay() { return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10); }
  function readTally() {
    var state = null;
    try { state = JSON.parse(window.localStorage.getItem(STATS_KEY)); } catch (e) { /* начнём заново */ }
    if (!state || typeof state !== 'object') state = {};
    var today = moscowDay();
    if (state.day !== today) { state.day = today; state.seen = {}; }
    if (!state.first) state.first = today;
    return state;
  }
  function writeTally(state) {
    try { window.localStorage.setItem(STATS_KEY, JSON.stringify(state)); } catch (e) { /* хранилище недоступно */ }
  }

  function track(name, detail) {
    if (notrack) return;
    detail = detail === undefined ? '' : String(detail);
    var state = readTally();
    var key = name + '|' + detail;
    queue.push({ n: name, d: detail, u: state.seen[key] ? 0 : 1, a: state.seen[name] ? 0 : 1 });
    state.seen[key] = state.seen[name] = 1;
    writeTally(state);
    if (!flushTimer) flushTimer = setTimeout(flush, 800);
  }

  /* text/plain и keepalive: запрос уходит без предварительной проверки CORS и переживает уход со страницы. */
  function flush() {
    clearTimeout(flushTimer);
    flushTimer = null;
    if (holding || !queue.length) return;
    var body = JSON.stringify({ s: getSession(), e: queue.splice(0, 50) });
    try {
      fetch(API_URL + '/api/course/event', { method: 'POST', body: body, keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=UTF-8' } })
        .catch(function () { /* статистика не должна мешать странице */ });
    } catch (e) { /* тоже */ }
    if (queue.length) flushTimer = setTimeout(flush, 800);
  }
  function release() { holding = false; flush(); }

  function pageName() { return document.body.getAttribute('data-page') || ''; }

  /* Заход: откуда пришли и когда были в прошлый раз. Один раз на вкладку. */
  function trackVisit() {
    try {
      if (window.sessionStorage.getItem(STATS_KEY)) return;
      window.sessionStorage.setItem(STATS_KEY, '1');
    } catch (e) { return; }
    var state = readTally();
    var days = state.last ? Math.round((Date.parse(state.day) - Date.parse(state.last)) / 86400000) : null;
    state.last = state.day;
    writeTally(state);
    track('visit', days === null ? 'new' : days <= 0 ? 'same_day' : days === 1 ? 'after_1d' : days <= 7 ? 'after_2_7d' : 'after_8d');
    var host = '';
    try { host = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) { /* не адрес */ }
    // Ссылки из профилей несут метку ?from=: по адресу перехода TikTok и Rutube не отличить.
    var from = new URLSearchParams(location.search).get('from') || '';
    track('referrer', /^(instagram|instagram_dm|youtube|tiktok|vk|rutube)$/.test(from) ? from : !host ? 'direct' : /(^|\.)anyeat\.ru$/.test(host) ? 'site'
      : /instagram/.test(host) ? 'instagram' : /(^|\.)t\.me$|telegram/.test(host) ? 'telegram'
      : /youtube|youtu\.be/.test(host) ? 'youtube' : /(^|\.)vk\.(com|ru)$/.test(host) ? 'vk'
      : /google|yandex|ya\.ru|bing|duckduckgo/.test(host) ? 'search' : 'other');
  }

  /* Сколько пробыли: считаем только время, пока вкладка на экране. lesson: id урока на его странице. */
  var lessonOnScreen = '';
  function trackTime(page) {
    var seconds = 0;
    var marks = { 10: '10s', 30: '30s', 60: '1m', 180: '3m', 600: '10m' };
    var timer = setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      seconds += 5;
      if (marks[seconds]) {
        track('time', page + ':' + marks[seconds]);
        if (lessonOnScreen) track('lesson_time', lessonOnScreen + ':' + marks[seconds]);
      }
      if (seconds >= 600) clearInterval(timer);
    }, 5000);
  }

  function trackScroll(page) {
    var reached = 0;
    window.addEventListener('scroll', function () {
      var full = document.documentElement.scrollHeight;
      if (full <= window.innerHeight) return;
      var share = (window.scrollY + window.innerHeight) / full * 100;
      [25, 50, 75, 100].forEach(function (mark) {
        if (mark > reached && share >= mark - 1) { reached = mark; track('scroll', page + ':' + mark); }
      });
    }, { passive: true });
  }

  /* До каких блоков главной дошли. */
  function trackSections() {
    if (typeof IntersectionObserver === 'undefined') return;
    var names = { 'hero-title': 'hero', 'free-title': 'free', 'program-title': 'program', 'tariffs-title': 'tariffs', 'audience-title': 'audience', 'faq-title': 'faq' };
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        track('section', names[entry.target.getAttribute('aria-labelledby')]);
      });
    }, { rootMargin: '0px 0px -30% 0px' });
    [].forEach.call(document.querySelectorAll('section[aria-labelledby]'), function (node) {
      if (names[node.getAttribute('aria-labelledby')]) observer.observe(node);
    });
  }

  /* Нажатия на кнопки тарифов ведут в бота: вместе с ними считаем, видел ли посетитель пробное видео
     и первый ли это его день на сайте (отдельными счётчиками, друг с другом они не связаны). */
  function trackBuy(place, tier) {
    var state = readTally();
    track('buy_click', place + ':' + tier);
    track('buy_click_video', !state.free ? 'none' : state.free >= 90 ? 'full' : 'part');
    track('buy_click_visit', state.first === state.day ? 'first' : 'return');
  }

  function linkName(link) {
    var href = link.getAttribute('href') || '';
    if (link.closest('.notes__p')) return 'source';
    if (href.indexOf('/oferta/') !== -1) return 'oferta';
    if (href.indexOf('#feedback') !== -1) return 'feedback';
    if (href.indexOf('restaurantsecret.ru/support') !== -1) return 'support';
    if (href.indexOf('/privacy') !== -1) return 'privacy';
    if (href.indexOf('#program') !== -1) return 'program';
    if (href === 'https://restaurantsecret.ru') return 'rs';
    if (link.classList.contains('app-promo')) return 'app_lesson';
    if (link.classList.contains('ae-wordmark')) return 'app';
    return '';
  }

  /* Ссылки и раскрывающиеся блоки ловим в одном месте. */
  function onClick(event) {
    var target = event.target.closest ? event.target.closest('a[href], summary') : null;
    if (!target) return;
    if (target.tagName === 'SUMMARY') {
      var box = target.parentNode;
      if (box.open) return; // это закрытие
      if (box.classList.contains('faq__item')) track('faq', box.getAttribute('data-faq'));
      else if (box.classList.contains('part')) track('part_open', box.getAttribute('data-part'));
      else if (box.classList.contains('fold')) track('fold', box.getAttribute('data-lesson') + ':' + box.getAttribute('data-kind'));
      else if (box.hasAttribute('data-topic')) track('topic_open', box.getAttribute('data-topic'));
      return;
    }
    var href = target.getAttribute('href');
    var bot = BOT_URL && href.indexOf(BOT_URL) === 0 ? (href.split('?start=')[1] || '') : '';
    var file = /\/api\/course\/media\/([0-9.]+)\/(short|pdf)/.exec(href);
    var freePlace = target.closest('.ae-top') ? 'header' : target.closest('#hero-actions') ? 'hero'
      : target.closest('.free__text') ? 'block' : target.classList.contains('player') ? 'player'
      : target.classList.contains('topic__free') ? 'program' : pageName() === 'free' && bot === 'free' ? 'player' : '';
    if (TIER_RANK[bot] !== undefined) trackBuy(target.closest('.offer') ? 'offer' : target.closest('.sheet') ? 'dictionary' : 'card', bot);
    else if (bot.indexOf('gift_') === 0) track('gift_click', bot.slice(5));
    else if (freePlace && (bot === 'free' || /\/free\/$/.test(href))) track('free_click', freePlace);
    else if (file) track('pdf', file[1] + ':' + (file[2] === 'short' ? 'short' : 'full'));
    else if (target.closest('.cta') && /#tariffs$/.test(href)) track('tariffs_anchor', 'lesson_end');
    else if (href === '#tariffs' && (target.id === 'sticky' || target.closest('#hero-actions'))) track('tariffs_anchor', target.id === 'sticky' ? 'sticky' : 'hero');
    else if (target.classList.contains('pager__link')) track('pager', target.getAttribute('rel'));
    else if (linkName(target)) track('link', linkName(target));
    flush(); // ссылка может увести со страницы
  }

  /* Досмотр видео по реально проигранным секундам, перемотка не в счёт. */
  function watchVideo(video, lesson, free) {
    var started = false;
    var reached = 0;
    video.addEventListener('play', function () { if (!started) { started = true; track('video_play', lesson); } });
    function check() {
      if (!video.duration || !isFinite(video.duration)) return;
      var seconds = 0;
      for (var i = 0; i < video.played.length; i++) seconds += video.played.end(i) - video.played.start(i);
      var share = seconds / video.duration * 100;
      [25, 50, 75, 90, 100].forEach(function (mark) {
        if (mark <= reached || share < (mark === 100 ? 98 : mark)) return;
        reached = mark;
        track('video', lesson + ':' + mark);
        if (free) { var state = readTally(); if (!(state.free >= mark)) { state.free = mark; writeTally(state); } }
      });
    }
    video.addEventListener('timeupdate', check);
    video.addEventListener('ended', check);
    video.addEventListener('error', function () { track('video_error', lesson); });
    video.addEventListener('ratechange', function () { track('video_speed', video.playbackRate); });
    function full() { track('video_fullscreen', lesson); }
    video.addEventListener('webkitbeginfullscreen', full);
    video.addEventListener('fullscreenchange', function () { if (document.fullscreenElement === video) full(); });
  }

  function startTracking(page) {
    document.addEventListener('click', onClick, true);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
    window.addEventListener('error', function () { track('site_error', page); });
    track('page', page);
    trackVisit();
    trackTime(page);
    trackScroll(page);
  }

  function tierIncluded(topicTier, userTier) {
    return TIER_RANK[topicTier] !== undefined && TIER_RANK[userTier] !== undefined && TIER_RANK[topicTier] <= TIER_RANK[userTier];
  }

  function parseDuration(text) {
    var m = /(\d+)(?:\s*[–-]\s*(\d+))?\s*мин/.exec(String(text || ''));
    if (!m) return null;
    return { min: Number(m[1]), max: m[2] ? Number(m[2]) : Number(m[1]) };
  }

  function sumDurations(lessons) {
    var min = 0;
    var max = 0;
    lessons.forEach(function (lesson) {
      var r = parseDuration(lesson.duration);
      if (r) { min += r.min; max += r.max; }
    });
    return { min: min, max: max, mid: Math.round((min + max) / 2) };
  }

  /* Время темы показываем, только когда оно есть у каждого её урока: иначе сумма занижена или «≈ 0 минут». */
  function topicTime(lessons) {
    var all = lessons.every(function (lesson) { return parseDuration(lesson.duration); });
    return all ? approx(sumDurations(lessons).mid) : '';
  }

  function approx(minutes) {
    if (minutes >= 90) {
      var hours = Math.round((minutes / 60) * 2) / 2;
      return '≈ ' + String(hours).replace('.', ',') + ' ' + plural(hours, 'час', 'часа', 'часов');
    }
    return '≈ ' + minutes + ' ' + plural(minutes, 'минута', 'минуты', 'минут');
  }

  /* Время урока по частям: видео, чтение конспекта, самостоятельное изучение исследований. */
  var TIME_PARTS = [['video', 'video', 'Видео'], ['read', 'book', 'Чтение конспекта'], ['study', 'microscope', 'Самостоятельное изучение']];

  function lessonTime(lesson, tag, cls, suffix) {
    var parts = TIME_PARTS.filter(function (part) { return lesson.time && lesson.time[part[0]]; });
    var done = suffix ? h('span', { class: 'times__done' }, [icon('check'), 'пройден']) : null;
    if (!parts.length) return lesson.duration || done ? h(tag, { class: cls + ' times' }, [lesson.duration ? h('span', { text: lesson.duration }) : null, done]) : null;
    return h(tag, { class: cls + ' times' }, parts.map(function (part) {
      var text = lesson.time[part[0]] + ' мин';
      return h('span', { class: 'times__item', role: 'img', title: part[2], 'aria-label': part[2] + ': ' + text }, [icon(part[1]), text]);
    }).concat(done ? [done] : []));
  }

  function lessonsWord(n) { return n + ' ' + plural(n, 'урок', 'урока', 'уроков'); }
  function topicsWord(n) { return n + ' ' + plural(n, 'тема', 'темы', 'тем'); }
  function cap(text) { return text ? text.charAt(0).toUpperCase() + text.slice(1) : ''; }

  /* Уроки без текста (в плане) убираем из topic.lessons, чтобы счётчики, время и ссылки считали только готовые; сами названия остаются в topic.planned. */
  function splitPlanned(outline) {
    outline.topics.forEach(function (topic) {
      topic.planned = topic.lessons.filter(function (lesson) { return lesson.ready === false; });
      topic.lessons = topic.lessons.filter(function (lesson) { return lesson.ready !== false; });
    });
    return outline;
  }

  function allLessons(outline) {
    var list = [];
    outline.topics.forEach(function (topic) {
      topic.lessons.forEach(function (lesson) { list.push({ lesson: lesson, topic: topic }); });
    });
    return list;
  }

  function stats(outline) {
    var lessons = allLessons(outline).map(function (item) { return item.lesson; });
    var ranges = lessons.map(function (l) { return parseDuration(l.duration); }).filter(Boolean);
    return {
      topics: outline.topics.length,
      lessons: lessons.length,
      durations: sumDurations(lessons),
      bounds: ranges.length ? { min: Math.min.apply(null, ranges.map(function (r) { return r.min; })), max: Math.max.apply(null, ranges.map(function (r) { return r.max; })) } : null
    };
  }

  function topicsForTier(outline, tier) {
    return outline.topics.filter(function (topic) { return tierIncluded(topic.tier, tier); }).length;
  }

  /* Прогресс «пройдено»: массив id уроков в localStorage. Любая ошибка хранилища даёт пустой прогресс. */
  function readProgress() {
    try {
      var parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter(function (id) { return typeof id === 'string'; }) : [];
    } catch (e) { return []; }
  }
  function writeProgress(ids) {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids)); } catch (e) { /* хранилище недоступно */ }
  }
  function markPassed(id) {
    var ids = readProgress();
    if (ids.indexOf(id) === -1) { ids.push(id); writeProgress(ids); }
  }

  /* Урок засчитывается, когда реально проиграно 90% видео: перемотка в конец не считается. */
  var WATCHED_SHARE = 0.9;
  function onWatched(video, callback) {
    var fired = false;
    function check() {
      if (fired || !video.duration || !isFinite(video.duration)) return;
      var seconds = 0;
      for (var i = 0; i < video.played.length; i++) seconds += video.played.end(i) - video.played.start(i);
      if (seconds >= video.duration * WATCHED_SHARE) { fired = true; callback(); }
    }
    video.addEventListener('timeupdate', check);
    video.addEventListener('ended', check);
  }

  /* Значок урока в боковом списке: у пройденного галочка вместо play и замка. */
  function paintSideIcon(id, fallback) {
    var old = document.querySelector('.side__list [data-lesson="' + id + '"] svg');
    if (old) old.replaceWith(icon(readProgress().indexOf(id) !== -1 ? 'check' : fallback));
  }

  function setText(selector, text) {
    var nodes = document.querySelectorAll(selector);
    for (var i = 0; i < nodes.length; i++) nodes[i].textContent = text;
  }

  /* ---------- Общие блоки ---------- */

  function cover(topic) {
    var wrap = h('div', { class: 'cover cover--' + topic.part, 'aria-hidden': 'true' }, [
      h('span', { class: 'cover__num', text: String(topic.n) }),
      icon('part' + topic.part, 'cover__icon')
    ]);
    // Обложка-иллюстрация: если номер темы есть в covers/index.json, файл covers/<номер>.webp ложится поверх плитки
    if (COVERS.indexOf(topic.n) !== -1) {
      var img = h('img', { class: 'cover__img', src: BASE + 'covers/' + topic.n + '.webp', alt: '', loading: 'lazy', decoding: 'async' });
      img.addEventListener('error', function () { img.remove(); });
      wrap.appendChild(img);
    }
    return wrap;
  }

  function segmentNode(seg) {
    var text = String(seg.t || '');
    var node = document.createTextNode(text);
    if (seg.b) { var b = document.createElement('strong'); b.appendChild(node); node = b; }
    if (seg.i) { var i = document.createElement('em'); i.appendChild(node); node = i; }
    if (seg.href && /^https?:\/\//.test(seg.href)) {
      var a = document.createElement('a');
      a.href = seg.href; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.appendChild(node); node = a;
    }
    return node;
  }

  /* Конспекты из ответа API. Сервер отдаёт только то, что входит в тариф: краткий PDF всем,
     подробный (PDF или абзацы из сегментов, только textContent) с тарифа «Полный». */
  function notesFrom(content, badges) {
    var paragraphs = content.notes;
    function file(url, text, cls, badge) {
      if (!url) return null;
      var link = h('a', { class: 'btn ' + cls, href: API_URL + url, target: '_blank', rel: 'noopener', text: text });
      return badges ? h('div', { class: 'notes__file' }, [link, tierBadge(badge)]) : link;
    }
    var links = [
      file(content.short_pdf_url, 'Краткий конспект (PDF)', 'btn--ink', BADGE_ALL),
      file(content.pdf_url, 'Полный конспект (PDF)', content.short_pdf_url ? 'btn--line' : 'btn--ink', BADGE_FULL)
    ].filter(Boolean);
    var both = links.length > 1;
    var children = [h('h2', { class: 'notes__title', id: 'notes-title', text: both ? 'Конспекты урока' : 'Конспект урока' })];
    if (links.length) children.push(h('div', { class: 'cta__actions' }, links));
    else if (!paragraphs || !paragraphs.length) return null;
    (paragraphs || []).forEach(function (segments) {
      var p = h('p', { class: 'notes__p' });
      segments.forEach(function (seg) { p.appendChild(segmentNode(seg)); });
      children.push(p);
    });
    return h('section', { class: 'notes notes--text', 'aria-labelledby': 'notes-title' }, children);
  }

  function videoBlock(url) {
    /* Свой файл курса: относительная подписанная ссылка API. #t=1: первый кадр (название урока) виден до нажатия, в том числе на iPhone. */
    if (url && url.indexOf('/api/course/media/') === 0) {
      return h('video', { class: 'video', controls: 'controls', playsinline: 'playsinline', preload: 'metadata', controlslist: 'nodownload', src: API_URL + url + '#t=1' });
    }
    if (url && /^https?:\/\//.test(url)) {
      return h('a', { class: 'btn btn--ink', href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Смотреть видео' });
    }
    return null;
  }

  /* В пробном уроке открыто всё, поэтому каждый материал подписан тарифами, в которые он входит. */
  var BADGE_ALL = 'Все тарифы';
  var BADGE_FULL = 'Полный и Максимум';

  function tierBadge(text) {
    return h('span', { class: 'tag tag--line tier-badge' + (text === BADGE_FULL ? ' tag--polny' : ''), text: text });
  }

  function giftIcon() {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']].forEach(function (a) { svg.setAttribute(a[0], a[1]); });
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4 11v9h16v-9M2.5 7.5h19V11h-19zM12 7.5V20M12 7.5C10.5 3 6 3 6.5 6c.3 1.5 3 1.5 5.5 1.5zM12 7.5c1.5-4.5 6-4.5 5.5-1.5-.3 1.5-3 1.5-5.5 1.5z');
    svg.appendChild(path);
    return svg;
  }

  /* Окно тарифов: после досмотра пробного урока и по клику на закрытый урок. Оплата только в боте,
     кнопка ведёт туда. need: тариф закрытого урока; купившим показывается доплата.
     gift: то же окно в режиме «Подарить курс другу»: все тарифы по полной цене, кнопки ведут в бот за открыткой. */
  function openTariffs(outline, need, title, gift, from) {
    var owned = gift ? null : TIER_CARDS.filter(function (tier) { return tier.id === TIER; })[0];
    var offers = gift ? TIER_CARDS : TIER_CARDS.filter(function (tier) {
      return (!need || TIER_RANK[tier.id] >= TIER_RANK[need]) && (!owned || TIER_RANK[tier.id] > TIER_RANK[owned.id]);
    });
    if (!offers.length || document.querySelector('.offer')) return;
    var reason = gift ? 'gift' : from || (document.querySelector('.locked') ? 'page' : 'lock');
    var chosen = false;
    track('offer_shown', reason);
    var close = h('button', { type: 'button', class: 'offer__close', 'aria-label': 'Закрыть', text: '×' });
    var swap = h('button', { type: 'button', class: 'offer__gift' }, gift ? ['← Купить для себя'] : [giftIcon(), 'Подарить курс другу']);
    var dialog = h('dialog', { class: 'offer', tabindex: '-1', 'aria-labelledby': 'offer-title' }, [
      close,
      h('h2', { class: 'offer__title', id: 'offer-title', text: gift ? 'Подарить курс другу' : title }),
      swap,
      h('ul', { class: 'offer__list' }, offers.map(function (tier) {
        var topics = topicsForTier(outline, tier.id);
        return h('li', { class: 'offer__card' + (tier.recommended ? ' offer__card--rec' : '') }, [
          h('h3', { class: 'offer__name', text: tier.title }),
          h('p', { class: 'offer__price' }, owned
            ? [h('strong', { text: rub(tier.price - owned.price) }), h('span', { text: 'доплата с «' + owned.title + '»' })]
            : [h('small', { class: 'offer__label', text: 'Цена первых 1000 участников' }), h('strong', { text: rub(tier.price) }), h('s', { 'aria-label': 'Будет стоить ' + rub(tier.later), text: rub(tier.later) })]),
          h('p', { class: 'offer__lead', text: tier.lead }),
          h('ul', { class: 'offer__items' }, [topics + ' ' + plural(topics, 'тема', 'темы', 'тем')].concat(tier.materials).map(function (item) {
            return h('li', {}, [icon('check'), item]);
          })),
          h('a', { class: 'btn btn--wide ' + (tier.recommended ? 'btn--terra' : 'btn--ink'), href: botLink((gift ? 'gift_' : '') + tier.id, BASE + '#tariffs'), text: gift ? 'Подарить «' + tier.title + '»' : 'Оформить «' + tier.title + '» в Telegram' })
        ]);
      }))
    ]);
    close.addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('click', function (event) { if (event.target.closest('a[href]')) chosen = true; });
    swap.addEventListener('click', function () {
      chosen = true; // не отказ, а переход между «себе» и «в подарок»
      if (!gift) track('gift_window', 'offer');
      dialog.close();
      dialog.remove();
      openTariffs(outline, need, title, !gift, from);
    });
    dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', function () { if (!chosen) track('offer_closed', reason); dialog.remove(); });
    document.body.appendChild(dialog);
    dialog.showModal();
    dialog.focus(); // без рамки фокуса на крестике при открытии
  }

  /* Закрытый урок: кнопка вместо неактивной строки, открывает окно тарифов. */
  function lockedLesson(outline, tier, cls, children, what) {
    var button = h('button', { type: 'button', class: cls + ' is-locked' }, children);
    button.addEventListener('click', function () {
      track('locked_click', tier);
      track('locked_item', what);
      openTariffs(outline, tier, 'Урок открывается с тарифом «' + TIER_LABEL[tier] + '»');
    });
    return button;
  }

  /* Карточка словаря: нажатие переворачивает, свайп вправо «знаю», влево «ещё учу». */
  function flashCard(front, back, note, flipped, onFlip, onSwipe) {
    var face = h('span', { class: 'card3d__side' }, [h('span', front), h('small', { text: 'Нажмите, чтобы перевернуть' })]);
    var rear = h('span', { class: 'card3d__side card3d__side--back' }, [h('span', back), h('small', { text: note })]);
    var card = h('button', { type: 'button', class: 'card3d' + (flipped ? ' is-flipped' : ''), 'aria-live': 'polite' }, [h('span', { class: 'card3d__inner' }, [face, rear])]);
    var x0 = null;
    var swiped = false;
    function faces() { face.setAttribute('aria-hidden', String(flipped)); rear.setAttribute('aria-hidden', String(!flipped)); }
    faces();
    card.addEventListener('pointerdown', function (event) { x0 = event.clientX; swiped = false; });
    card.addEventListener('pointerup', function (event) {
      if (x0 === null) return;
      var dx = event.clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 60) { swiped = true; onSwipe(dx > 0); }
    });
    card.addEventListener('click', function () {
      if (swiped) return;
      flipped = !flipped;
      card.classList.toggle('is-flipped', flipped);
      faces();
      onFlip(flipped);
    });
    return card;
  }

  /* ---------- «Мой словарь» ---------- */

  /* Сохранённые строки «Словаря терминов» и «Практических выводов». Режимы: 'server' («Максимум», словарь
     на сервере бота), 'trial' (проба на бесплатном уроке, только этот браузер), 'locked' (платный урок
     без «Максимума»: закладка предлагает тариф), null (словарь недоступен, закладок нет). */
  var DICT_KEY = 'telo_course_dictionary_v1';
  var JUMP_KEY = 'telo_course_dictionary_jump';
  var DICT_KINDS = ['glossary', 'takeaways'];
  var dict = { mode: null, items: [] };
  var dictPainters = [];

  function itemKey(x) { return [x.kind, x.lesson, x.a, x.b].join('\u0001'); }
  function readTrial() {
    try {
      var parsed = JSON.parse(window.localStorage.getItem(DICT_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter(function (x) { return x && DICT_KINDS.indexOf(x.kind) !== -1 && typeof x.a === 'string' && typeof x.b === 'string' && typeof x.lesson === 'string'; }) : [];
    } catch (e) { return []; }
  }
  function writeTrial(items) {
    try { if (items.length) window.localStorage.setItem(DICT_KEY, JSON.stringify(items)); else window.localStorage.removeItem(DICT_KEY); } catch (e) { /* хранилище недоступно */ }
  }
  function dictFind(x) {
    var key = itemKey(x);
    return dict.items.filter(function (item) { return itemKey(item) === key; })[0];
  }

  function dictRequest(body) {
    return api('/api/course/dictionary', body ? { method: 'POST', body: body } : {}).then(function (r) {
      if (r.status !== 200 || !Array.isArray(r.body.items)) throw new Error('HTTP ' + r.status);
      dict.items = r.body.items;
    });
  }

  function dictLoad(mode) {
    dict = { mode: mode, items: [] };
    dictPainters = [];
    if (mode === 'trial') dict.items = readTrial();
    if (mode !== 'server') return Promise.resolve();
    /* Сохранённое во время пробы переезжает в словарь «Максимума». */
    var trial = readTrial();
    return (trial.length ? dictRequest({ add: trial.slice(0, 200) }).then(function () { writeTrial([]); }) : dictRequest())
      .catch(function () { dict.mode = null; });
  }

  function dictChange(add, remove) {
    if (dict.mode === 'trial') {
      var gone = remove.map(itemKey);
      dict.items = dict.items.filter(function (item) { return gone.indexOf(itemKey(item)) === -1; })
        .concat(add.filter(function (item) { return !dictFind(item); }));
      writeTrial(dict.items);
      return Promise.resolve();
    }
    return dictRequest({ add: add, remove: remove.map(function (item) { return item.id; }) });
  }

  function bookmarkIcon() {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    [['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']].forEach(function (a) { svg.setAttribute(a[0], a[1]); });
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M6 3.5h12V21l-6-4.2L6 21z');
    svg.appendChild(path);
    return svg;
  }

  function bookmark(on) {
    var button = h('button', { type: 'button', class: 'bm' }, [bookmarkIcon()]);
    paintBookmark(button, on);
    return button;
  }
  function paintBookmark(button, on) {
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', on ? 'Убрать из словаря' : 'Сохранить в словарь');
  }

  function dictToast(text, withLink) {
    var old = document.querySelector('.toast');
    if (old) old.remove();
    var toast = h('div', { class: 'toast', role: 'status' }, [h('span', { text: text }), withLink ? h('a', { href: BASE + 'dictionary/', text: 'Открыть' }) : null]);
    document.body.appendChild(toast);
    setTimeout(function () { toast.remove(); }, 4000);
  }

  function dictSave(add, remove, done) {
    dictChange(add, remove).then(function () {
      dictPainters.forEach(function (paint) { paint(); });
      dictToast(done, add.length > 0);
    }).catch(function () { dictToast('Не получилось сохранить. Обновите страницу.', false); });
  }

  /* Окно «словарь есть в Максимуме»: купившим показывается доплата. */
  function dictionaryOffer() {
    if (document.querySelector('.sheet')) return;
    var card = TIER_CARDS[2];
    var owned = TIER_CARDS.filter(function (tier) { return tier.id === TIER; })[0];
    var close = h('button', { type: 'button', class: 'btn btn--line btn--wide', text: 'Не сейчас' });
    track('sheet_shown');
    var dialog = h('dialog', { class: 'sheet', tabindex: '-1', 'aria-labelledby': 'sheet-title' }, [
      h('h2', { class: 'sheet__title', id: 'sheet-title', text: 'Свой словарь есть в тарифе «Максимум»' }),
      h('p', { text: 'Сохраняйте термины и выводы из любого урока и учите термины карточками.' }),
      h('a', { class: 'btn btn--terra btn--wide', href: botLink(card.id, BASE + '#tariffs'), text: owned ? 'Доплатить ' + rub(card.price - owned.price) + ' в Telegram' : 'Оформить «' + card.title + '» в Telegram' }),
      close
    ]);
    close.addEventListener('click', function () { dialog.close(); });
    var chosen = false;
    dialog.addEventListener('click', function (event) {
      if (event.target.closest('a[href]')) chosen = true;
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', function () { if (!chosen) track('sheet_closed'); dialog.remove(); });
    document.body.appendChild(dialog);
    dialog.showModal();
    dialog.focus();
  }

  /* Кнопка «Мой словарь» в шапке урока и в кабинете. */
  function dictionaryButton() {
    var locked = dict.mode === 'locked' && !readTrial().length;
    var count = h('b', { class: 'mine__count' });
    var button = locked ? h('button', { type: 'button', class: 'mine' }, ['Мой словарь'])
      : h('a', { class: 'mine', href: BASE + 'dictionary/' }, ['Мой словарь', count]);
    button.addEventListener('click', function () { track('dict_button', locked ? 'locked' : 'open'); flush(); });
    if (locked) button.addEventListener('click', dictionaryOffer);
    function paint() {
      var n = dict.mode === 'locked' ? readTrial().length : dict.items.length;
      count.textContent = n ? String(n) : '';
      count.hidden = !n;
    }
    dictPainters.push(paint);
    paint();
    return button;
  }

  /* Разворачиваемый блок урока с таблицей в стиле конспекта: практические выводы и словарь терминов.
     save: {kind, lesson}, тогда у каждой строки закладка. */
  function foldTable(title, data, badge, save) {
    if (!data || !data.rows || !data.rows.length) return null;
    /* Одна колонка: список выводов, без выделенной левой ячейки. */
    var list = data.columns.length === 1;
    var marks = Boolean(save && dict.mode);
    var items = data.rows.map(function (row) { return { kind: save && save.kind, lesson: save && save.lesson, a: row[0], b: list ? '' : row[1] || '' }; });
    var all = null;
    var rows = data.rows.map(function (row, i) {
      var cells = list
        ? [h('td', { text: row[0] })]
        : [h('th', { scope: 'row', text: row[0] }), h('td', { text: row[1] })];
      var tr = h('tr', {}, cells);
      if (!marks) return tr;
      var button = bookmark(false);
      tr.appendChild(h('td', { class: 'fold__mark' }, [button]));
      tr.setAttribute('data-item', itemKey(items[i]));
      button.addEventListener('click', function () {
        if (dict.mode === 'locked') { track('dict_save_click', 'locked'); return dictionaryOffer(); }
        var saved = dictFind(items[i]);
        track('dict_save_click', saved ? 'remove' : 'one');
        dictSave(saved ? [] : [items[i]], saved ? [saved] : [], saved ? 'Убрано из словаря' : 'Сохранено в «Мой словарь»');
      });
      dictPainters.push(function () { paintBookmark(button, Boolean(dictFind(items[i]))); });
      dictPainters[dictPainters.length - 1]();
      return tr;
    });
    if (marks && save.kind === 'glossary') {
      all = h('button', { type: 'button', class: 'fold__all' });
      all.addEventListener('click', function () {
        if (dict.mode === 'locked') { track('dict_save_click', 'locked'); return dictionaryOffer(); }
        track('dict_save_click', 'all');
        var add = items.filter(function (item) { return !dictFind(item); });
        dictSave(add, [], 'Сохранено терминов: ' + add.length);
      });
      var paintAll = function () {
        var done = items.every(dictFind);
        all.textContent = done ? 'Все термины урока в словаре' : 'Сохранить все термины урока';
        all.disabled = done;
      };
      dictPainters.push(paintAll);
      paintAll();
    }
    return h('details', { class: 'fold', 'data-kind': save ? save.kind : false, 'data-lesson': save ? save.lesson : false }, [
      h('summary', { class: 'fold__summary' }, [h('h2', { class: 'fold__title' }, [title, badge ? tierBadge(badge) : null]), icon('chev', 'chev')]),
      all,
      h('table', { class: (list ? 'fold__table fold__table--list' : 'fold__table') + (marks ? ' fold__table--marks' : '') }, [
        h('thead', {}, [h('tr', {}, data.columns.map(function (name) { return h('th', { scope: 'col', text: name }); }).concat(marks ? [h('th', { scope: 'col', 'aria-label': 'Словарь' })] : []))]),
        h('tbody', {}, rows)
      ])
    ]);
  }

  /* Переход из словаря: открыть нужный блок урока и подсветить строку. */
  function jumpToSaved(app) {
    var key = '';
    try { key = window.sessionStorage.getItem(JUMP_KEY) || ''; window.sessionStorage.removeItem(JUMP_KEY); } catch (e) { /* хранилище недоступно */ }
    if (!key) return;
    var row = [].filter.call(app.querySelectorAll('tr[data-item]'), function (tr) { return tr.getAttribute('data-item') === key; })[0];
    if (!row) return;
    row.closest('details').open = true;
    row.classList.add('is-hit');
    row.scrollIntoView({ block: 'center' });
  }

  /* Сервер бесплатный урок не отдал (не отвечает или старая версия): вместо плеера ссылка на бота. */
  function telegramBlock() {
    return h('a', { class: 'player', href: botLink('free', BASE + 'free/'), 'aria-label': 'Получить доступ к бесплатному уроку в Telegram' }, [
      h('span', { class: 'player__play' }, [(function () { var s = icon('play'); s.setAttribute('fill', 'currentColor'); return s; })()]),
      h('span', { class: 'player__label', text: 'Получить доступ в Telegram' })
    ]);
  }

  function bar(value, max, label) {
    return h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(max), 'aria-valuenow': String(value), 'aria-label': label }, [
      h('span', { class: 'bar__fill', style: 'width:' + (max > 0 ? Math.round(value / max * 100) : 0) + '%' })
    ]);
  }

  function backLink(href, text) {
    return h('a', { class: 'back', href: href }, [h('span', { 'aria-hidden': 'true', text: '←' }), text]);
  }

  /* ---------- Главная ---------- */

  function renderHome(outline) {
    var s = stats(outline);
    setText('[data-stat="topics"]', String(s.topics));
    setText('[data-stat="lessons"]', String(s.lessons));
    setText('[data-stat="lessons-text"]', plural(s.lessons, 'урок', 'урока', 'уроков') + ' с конспектом');

    var free = allLessons(outline).filter(function (item) { return item.lesson.free; })[0];
    if (free) {
      setText('#free-title', free.lesson.title);
      setText('#free-meta', 'Тема ' + free.topic.n + '. ' + free.topic.title);
      var freeMeta = document.getElementById('free-meta');
      var freeTime = lessonTime(free.lesson, 'p', 'free__meta');
      if (freeMeta && freeTime) freeMeta.parentNode.insertBefore(freeTime, freeMeta.nextSibling);
    }

    renderProgram(outline, s, free && free.lesson.id);
    renderTariffs(outline, s);
    setText('#faq-tiers', 'Числом тем. «Основы»: ' + topicsForTier(outline, 'osnovy') + ', «Полный»: ' + topicsForTier(outline, 'polny') + ', «Максимум»: все ' + s.topics + ' и обновления курса.');
    initSticky();
    // «Бесплатный урок» ведёт сразу на страницу урока; остальные кнопки с data-bot идут в бота.
    [].forEach.call(document.querySelectorAll('[data-bot]'), function (a) {
      var param = a.getAttribute('data-bot');
      if (param !== 'free') a.setAttribute('href', botLink(param, BASE + 'free/'));
    });
    if (location.hash) {
      var target = document.getElementById(location.hash.slice(1));
      if (target) target.scrollIntoView();
    }
  }

  function topicTile(outline, topic, freeId) {
    var n = topic.lessons.length;
    var planned = topic.planned || [];
    var time = n > 0 ? topicTime(topic.lessons) : '';
    var meta = h('div', { class: 'topic__meta' }, (n > 0 ? [h('span', { text: lessonsWord(n) })] : [])
      .concat(time ? [h('span', { 'aria-hidden': 'true', text: '·' }), h('span', { text: time })] : [])
      .concat([h('span', { class: 'tag tag--line tag--' + topic.tier, text: TIER_LABEL[topic.tier] })]));
    var body = [cover(topic), h('div', { class: 'topic__body' }, [h('h4', { class: 'topic__title', text: topic.title }), meta])];
    if (n === 0 && planned.length === 0) return h('li', { class: 'topic' }, body);
    body[1].appendChild(h('div', { class: 'topic__more' }, [h('span', { text: 'Уроки темы' }), icon('chev', 'chev')]));
    var items = topic.lessons.map(function (lesson) {
      var row = [h('span', { class: 'topic__lesson-id', text: lesson.id }), h('span', { text: lesson.title })];
      if (lesson.id !== freeId) return h('li', {}, [lockedLesson(outline, topic.tier, 'topic__lesson', row, lesson.id)]);
      return h('li', { class: 'topic__lesson' }, row.concat([h('a', { class: 'tag topic__free', href: BASE + 'free/', text: 'бесплатно' })]));
    }).concat(planned.map(function (lesson) {
      return h('li', { class: 'topic__lesson' }, [
        h('span', { class: 'topic__lesson-id', text: lesson.id }),
        h('span', { text: lesson.title })
      ]);
    }));
    return h('li', { class: 'topic' }, [h('details', { 'data-topic': topic.n }, [h('summary', { class: 'tile-topic__summary' }, body), h('ul', { class: 'topic__lessons' }, items)])]);
  }

  function renderProgram(outline, s, freeId) {
    var root = document.getElementById('program-root');
    if (!root) return;
    outline.parts.forEach(function (part, index) {
      var topics = outline.topics.filter(function (topic) { return topic.part === part.n; });
      var lessons = [];
      topics.forEach(function (topic) { lessons = lessons.concat(topic.lessons); });
      var metaText = topicsWord(topics.length) + (lessons.length ? ' · ' + lessonsWord(lessons.length) : '');
      root.appendChild(h('details', { class: 'part', 'data-part': part.n, open: index === 0 }, [
        h('summary', { class: 'part__summary' }, [
          h('span', {}, [h('span', { class: 'part__kicker', text: 'Часть ' + part.n }), h('span', { class: 'part__name', text: part.title }), h('span', { class: 'part__meta', text: metaText })]),
          icon('chev', 'chev')
        ]),
        h('ul', { class: 'topics' }, topics.map(function (topic) { return topicTile(outline, topic, freeId); }))
      ]));
    });
    setText('#program-total', 'Всего ' + lessonsWord(s.lessons) + '.');
  }

  function renderTariffs(outline, s) {
    var root = document.getElementById('tariffs-root');
    if (!root) return;
    var giftOpen = document.getElementById('gift-open');
    if (giftOpen) {
      giftOpen.hidden = false;
      giftOpen.addEventListener('click', function () { track('gift_window', 'home'); openTariffs(outline, null, 'Выберите тариф', true); });
    }
    TIER_CARDS.forEach(function (tier) {
      var topics = topicsForTier(outline, tier.id);
      var stub = h('p', { class: 'tariff__stub', id: 'stub-' + tier.id, role: 'status' });
      var buy = h('a', { class: 'btn btn--wide ' + (tier.recommended ? 'btn--terra' : 'btn--ink'), href: botLink(tier.id, '#tariffs'), 'aria-describedby': 'stub-' + tier.id, text: 'Оформить «' + tier.title + '» в Telegram' });
      buy.addEventListener('click', function (event) {
        if (BOT_URL) return;
        event.preventDefault();
        [].forEach.call(root.querySelectorAll('.tariff__stub'), function (node) { node.textContent = ''; });
        stub.textContent = 'Доступ и оплата будут в Telegram-боте курса. Ссылку на бота опубликуем перед запуском.';
      });
      function group(title, items) {
        return h('div', { class: 'group' }, [
          h('h4', { class: 'group__title', text: title }),
          h('ul', {}, items.map(function (item) { return h('li', {}, [icon('check'), item]); }))
        ]);
      }
      var inside = [topics + ' ' + plural(topics, 'тема', 'темы', 'тем') + ' из ' + s.topics];
      if (tier.prev) inside.push('Все темы тарифа «' + tier.prev + '»');
      root.appendChild(h('li', { class: 'tariff' + (tier.recommended ? ' tariff--rec' : '') }, [
        tier.recommended ? h('span', { class: 'tariff__badge', text: 'Рекомендуем' }) : null,
        h('h3', { class: 'tariff__title', text: tier.title }),
        h('p', { class: 'tariff__lead', text: tier.lead }),
        h('div', { class: 'tariff__price-box' }, [
          h('span', { class: 'tariff__price-label', text: 'Цена первых 1000 участников' }),
          h('span', { class: 'tariff__prices' }, [
            h('s', { class: 'tariff__old', 'aria-label': 'Будет стоить ' + rub(tier.later), title: 'Будет стоить после первых 1000 участников', text: rub(tier.later) }),
            h('span', { class: 'tariff__price', text: rub(tier.price) })
          ])
        ]),
        buy,
        stub,
        group('Что внутри', inside),
        group('Материалы', tier.materials),
        group('Доступ', ['Оплата в Telegram-боте, уроки на сайте', 'В своём темпе, вечный доступ'])
      ]));
    });
  }

  function renderSource(example) {
    var root = document.getElementById('source-root');
    if (!root) return;
    if (!example) { root.remove(); return; }
    root.appendChild(h('figcaption', { class: 'source__caption', id: 'source-caption', text: 'Как выглядит источник в конспекте' }));
    root.appendChild(h('p', { class: 'source__topic', text: example.topic }));
    root.appendChild(h('p', { class: 'source__q', text: example.question }));
    root.appendChild(h('dl', { class: 'source__rows' }, [
      h('div', { class: 'source__row' }, [h('dt', { text: 'Тип работы' }), h('dd', {}, [h('a', { href: example.workUrl, target: '_blank', rel: 'noopener', text: example.work })])]),
      h('div', { class: 'source__row' }, [h('dt', { text: 'Что показали' }), h('dd', { text: example.found })]),
      h('div', { class: 'source__row source__row--limit' }, [h('dt', { text: 'Граница вывода' }), h('dd', { text: example.limit })])
    ]));
  }

  /* Липкая кнопка «К тарифам»: видна, когда кнопки первого экрана ушли вверх и блок тарифов не на экране. */
  function initSticky() {
    var button = document.getElementById('sticky');
    var hero = document.getElementById('hero-actions');
    var tariffs = document.getElementById('tariffs');
    if (!button || !hero || !tariffs || typeof IntersectionObserver === 'undefined') return;
    var state = { hero: true, tariffs: false };
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.target === hero) state.hero = entry.isIntersecting;
        if (entry.target === tariffs) state.tariffs = entry.isIntersecting;
      });
      var on = !state.hero && !state.tariffs;
      button.classList.toggle('is-on', on);
      button.setAttribute('tabindex', on ? '0' : '-1');
      if (on) button.removeAttribute('aria-hidden'); else button.setAttribute('aria-hidden', 'true');
    }, { threshold: 0.01 });
    observer.observe(hero);
    observer.observe(tariffs);
  }

  /* ---------- Экран урока (бесплатный урок и урок в кабинете) ---------- */

  function lessonScreen(app, opts) {
    var lesson = opts.lesson;
    var topic = lesson.topic;
    var main = h('div', { class: 'lesson__main' }, [
      h('header', { class: 'lesson__head' }, [
        h('p', { class: 'eyebrow', text: 'Тема ' + topic.n + '. ' + topic.title }),
        h('h1', { class: 'lesson__title', text: lesson.title }),
        lessonTime(lesson, 'p', 'lesson__meta')
      ]),
      opts.telegram ? telegramBlock() : (opts.content ? videoBlock(opts.content.video_url) : null),
      /* «Зритель понимает…» это заметки автора из плана урока, посетителю их не показываем. */
      lesson.objective && !/^зритель/i.test(lesson.objective) ? h('p', { class: 'goal' }, [h('span', { class: 'goal__label', text: 'Цель урока' }), cap(lesson.objective)]) : null,
      opts.content ? foldTable('Практические выводы', opts.content.takeaways, opts.badges && BADGE_FULL, { kind: 'takeaways', lesson: lesson.id }) : null,
      opts.content ? foldTable('Словарь терминов', opts.content.glossary, opts.badges && BADGE_FULL, { kind: 'glossary', lesson: lesson.id }) : null,
      opts.action || null,
      opts.telegram ? null : (opts.content ? notesFrom(opts.content, opts.badges) : null)
    ]);
    var passed = readProgress();
    var side = h('aside', { class: 'side sticker', 'aria-label': 'Уроки темы ' + topic.n }, [
      h('p', { class: 'side__title', text: 'Уроки темы ' + topic.n }),
      h('ul', { class: 'side__list' }, opts.items.map(function (item) {
        var title = h('span', { text: item.lesson.id + ' ' + item.lesson.title });
        var isDone = passed.indexOf(item.lesson.id) !== -1;
        if (item.state === 'locked') {
          return h('li', { 'data-lesson': item.lesson.id }, [lockedLesson(opts.outline, topic.tier, 'side__item', [icon(isDone ? 'check' : 'lock'), title, item.hint ? h('span', { class: 'side__hint', text: item.hint }) : null], item.lesson.id)]);
        }
        return h('li', { 'data-lesson': item.lesson.id }, [h('a', { class: 'side__item' + (item.state === 'current' ? ' is-current' : ''), href: item.href, 'aria-current': item.state === 'current' ? 'page' : false }, [
          icon(isDone ? 'check' : 'play'), title,
          lessonTime(item.lesson, 'span', 'side__hint')
        ])]);
      }))
    ]);
    var hasTables = opts.content && (opts.content.takeaways || opts.content.glossary);
    var mine = dict.mode === 'server' || (dict.mode && hasTables) ? dictionaryButton() : null;
    app.appendChild(h('div', { class: 'page-top' }, [mine ? h('div', { class: 'page-top__row' }, [opts.crumb, mine]) : opts.crumb]));
    app.appendChild(h('div', { class: 'lesson' }, [h('div', { class: 'lesson__grid' }, [main, side]), opts.footer || null]));
    var video = main.querySelector('video.video');
    if (video) watchVideo(video, lesson.id, lesson.free);
    if (opts.telegram) track('free_no_link');
    else if (opts.content) lessonOnScreen = lesson.id;
    jumpToSaved(app);
  }

  /* ---------- Показ пробного урока ---------- */

  /* Приветствие, три шага по странице и проба карточек. Показывается один раз в этом браузере,
     только когда урок открыт по ссылке из бота. /free/?tour=1 показывает заново.
     Пропустить или закрыть показ нельзя; пройденным он считается после карточек, до этого начинается заново. */
  var TOUR_KEY = 'telo_course_tour_v1';
  var TOUR_FORCE = /[?&]tour=1\b/.test(location.search);

  function tourSeen() { try { return window.localStorage.getItem(TOUR_KEY) === '1'; } catch (e) { return false; } }
  function markTourSeen() { try { window.localStorage.setItem(TOUR_KEY, '1'); } catch (e) { /* хранилище недоступно */ } }

  function cameFromDictionary() { try { return Boolean(window.sessionStorage.getItem(JUMP_KEY)); } catch (e) { return false; } }

  function tourButton(cls, text, onClick) {
    var button = h('button', { type: 'button', class: cls, text: text });
    button.addEventListener('click', onClick);
    return button;
  }

  /* Окно показа закрывается только своими кнопками. Escape гасим, а если браузер всё равно закрыл окно
     (повторный Escape, кнопка «Назад» на Android), открываем снова. */
  function tourLock(dialog, finished, onDone) {
    dialog.addEventListener('cancel', function (event) { event.preventDefault(); });
    dialog.addEventListener('close', function () {
      if (!finished()) { dialog.showModal(); return; }
      dialog.remove();
      onDone();
    });
  }

  /* Маленькая панель: шаг, подпись тарифа, заголовок, текст и одна кнопка. */
  function tourPanel(panel, opts) {
    var bottom = opts.total || opts.button ? h('div', { class: 'tour-panel__bottom' }, [
      h('span', { class: 'tour-dots', 'aria-hidden': 'true' }, Array.apply(null, Array(opts.total || 0)).map(function (_, i) {
        return h('i', { class: i < opts.step ? 'is-on' : false });
      })),
      opts.button ? tourButton('btn btn--ink btn--small', opts.button, opts.onButton) : null
    ]) : null;
    panel.textContent = '';
    [
      opts.total || opts.tier ? h('div', { class: 'tour-panel__top' }, [
        opts.total ? h('span', { class: 'tour-panel__step', text: 'Шаг ' + opts.step + ' из ' + opts.total }) : null,
        opts.tier ? h('span', { class: 'tag tag--line tag--maksimum', text: 'Максимум' }) : null
      ]) : null,
      h('h2', { class: 'tour-panel__title', id: 'tour-title', text: opts.title }),
      h('p', { text: opts.text }),
      opts.extra || null,
      bottom
    ].forEach(function (node) { if (node) panel.appendChild(node); });
  }

  function tourSteps(app, lesson, content) {
    var steps = [];
    var video = app.querySelector('video.video');
    if (video) {
      var minutes = lesson.time && lesson.time.video;
      steps.push({
        target: video,
        title: 'Ваш прогресс',
        text: (minutes ? 'Видео длится ' + minutes + ' ' + plural(minutes, 'минуту', 'минуты', 'минут') + '. ' : '') + 'Когда вы посмотрите 90% видео, рядом с уроком появится галочка.',
        extra: h('p', { class: 'tour-done' }, [icon('check'), h('span', { text: lesson.id + ' ' + lesson.title })])
      });
    }
    var notes = app.querySelector('.notes');
    if (notes && content.short_pdf_url && content.pdf_url) {
      steps.push({
        target: notes,
        title: 'Какой конспект выбрать?',
        text: 'В кратком собраны главные мысли по теме. Если хотите подробно разобраться, как всё устроено и почему так происходит, выбирайте полный.'
      });
    }
    var glossary = app.querySelector('.fold[data-kind="glossary"]');
    if (glossary) {
      steps.push({
        target: glossary,
        fold: true,
        tier: true,
        title: 'Словарь терминов',
        text: 'Нажмите на закладку рядом с термином, чтобы сохранить его в «Мой словарь» и учить по карточкам.',
        button: 'Открыть словарь'
      });
    }
    return steps;
  }

  /* Проба карточек на терминах урока: ничего не сохраняется. */
  function tourCards(lesson, rows, done) {
    var i = 0;
    var tried = false;
    track('tour', 'cards');
    var flipped = false;
    var defFirst = false;
    var dialog = h('dialog', { class: 'tour-cards', 'aria-label': 'Карточки' });
    var screen = h('div', { class: 'tour-cards__screen' });
    var panel = h('div', { class: 'tour-panel tour-panel--flow' });
    var two = null;
    var card = null;
    var over = false;

    function finish() { over = true; dialog.close(); }
    function next() {
      i += 1;
      flipped = false;
      if (i >= rows.length) finish(); else draw();
    }
    function explain() {
      card.classList.toggle('tour-spot', !flipped);
      two.classList.toggle('tour-spot', flipped);
      tourPanel(panel, flipped ? {
        title: 'Удалось вспомнить?',
        text: '«Знаю» или свайп вправо. «Ещё учу» или свайп влево. После круга можно повторить только то, что ещё учите.',
        button: 'Вернуться к уроку', onButton: finish
      } : {
        tier: true,
        title: 'Вспомните определение',
        text: 'Прочитайте термин и попробуйте вспомнить, что он значит. Нажмите на карточку, чтобы проверить себя.'
      });
    }
    function draw() {
      var term = rows[i][0];
      var meaning = rows[i][1];
      card = flashCard(
        { class: defFirst ? 'card3d__meaning' : 'card3d__term', text: defFirst ? meaning : term },
        { class: defFirst ? 'card3d__term' : 'card3d__meaning', text: defFirst ? term : meaning },
        lesson.title, flipped,
        function (value) { flipped = value; tried = true; explain(); },
        next);
      two = h('div', { class: 'cards__two' }, [tourButton('btn btn--line', '← Ещё учу', next), tourButton('btn btn--ink', 'Знаю →', next)]);
      screen.textContent = '';
      [
        h('div', { class: 'cards__meta' }, [
          h('span', { text: (i + 1) + ' из ' + rows.length }),
          tourButton('linkbtn', 'Сначала: ' + (defFirst ? 'определение' : 'термин'), function () { defFirst = !defFirst; flipped = false; draw(); })
        ]),
        bar(i, rows.length, 'Пройдено карточек'),
        card,
        two
      ].forEach(function (node) { screen.appendChild(node); });
      explain();
    }

    dialog.appendChild(screen);
    dialog.appendChild(panel);
    tourLock(dialog, function () { return over; }, function () { if (tried) track('tour', 'cards_done'); done(); });
    document.body.appendChild(dialog);
    dialog.showModal();
    draw();
  }

  function runTour(steps, lesson, content) {
    var blocker = h('div', { class: 'tour-block' });
    var panel = h('div', { class: 'tour-panel', role: 'dialog', 'aria-labelledby': 'tour-title' });
    var target = null;
    var opened = null;

    function clear() {
      if (target) target.classList.remove('tour-spot');
      if (opened) opened.open = false;
      target = opened = null;
    }
    function end() {
      track('tour', 'done');
      clear();
      blocker.remove();
      panel.remove();
      window.removeEventListener('resize', place);
    }

    /* Подсвеченный блок должен оказаться между шапкой и панелью. */
    function place() {
      if (!target) return;
      var head = document.querySelector('.top');
      var box = target.getBoundingClientRect();
      var card = panel.getBoundingClientRect();
      var min = (head ? head.getBoundingClientRect().bottom : 0) + 12;
      var beside = card.left >= box.right || card.right <= box.left;
      var max = beside ? window.innerHeight - 16 : card.top - 12;
      if (box.top >= min && box.bottom <= max) return;
      /* Прокрутка самая короткая: блок ниже панели поднимаем, высокий встаёт верхом под шапку. */
      var by = box.bottom > max ? Math.min(box.bottom - max, box.top - min) : box.top - min;
      var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollBy({ top: by, behavior: calm ? 'auto' : 'smooth' });
    }

    function show(i) {
      clear();
      var step = steps[i];
      var last = i === steps.length - 1;
      track('tour', 'step' + (i + 1));
      if (step.fold && !step.target.open) { step.target.open = true; opened = step.target; }
      target = step.target;
      target.classList.add('tour-spot');
      tourPanel(panel, {
        step: i + 1, total: steps.length, tier: step.tier, title: step.title, text: step.text, extra: step.extra,
        button: step.button || (last ? 'Готово' : 'Далее'),
        onButton: function () {
          if (step.fold) {
            end();
            tourCards(lesson, content.glossary.rows, function () { markTourSeen(); window.scrollTo(0, 0); });
          } else if (last) { end(); markTourSeen(); } else show(i + 1);
        }
      });
      place();
      var primary = panel.querySelector('.btn');
      if (primary) primary.focus({ preventScroll: true });
    }

    document.body.appendChild(blocker);
    document.body.appendChild(panel);
    window.addEventListener('resize', place);
    show(0);
  }

  function tourWelcome(app, lesson, content) {
    var steps = tourSteps(app, lesson, content);
    if (!steps.length) return;
    var items = [
      [app.querySelector('video.video'), icon('video'), 'Видеоуроки с анимацией'],
      [content.short_pdf_url, icon('doc'), 'Краткий конспект'],
      [content.pdf_url, icon('book'), 'Полный конспект'],
      [content.takeaways, icon('check'), 'Практические выводы'],
      [content.glossary, bookmarkIcon(), 'Словарь']
    ].filter(function (item) { return item[0]; });
    var go = false;
    track('tour', 'shown');
    var dialog = h('dialog', { class: 'tour-welcome', 'aria-labelledby': 'tour-welcome-title' });
    [
      h('h2', { class: 'tour-welcome__title', id: 'tour-welcome-title', text: 'Перед вами настоящий урок курса. Здесь открыто всё' }),
      h('ul', { class: 'tour-welcome__list' }, items.map(function (item) { return h('li', {}, [h('span', {}, [item[1]]), item[2]]); })),
      tourButton('btn btn--ink btn--wide', 'Начать показ', function () { go = true; dialog.close(); })
    ].forEach(function (node) { dialog.appendChild(node); });
    tourLock(dialog, function () { return go; }, function () {
      track('tour', 'start');
      runTour(steps, lesson, content);
    });
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  function appPromo() {
    function store(cls, href, small, name, mark) {
      return h('a', { class: 'btn app-promo ' + cls, href: href, rel: 'noopener' }, [mark, h('span', {}, [h('small', { text: small }), name])]);
    }
    var apple = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    apple.setAttribute('viewBox', '0 0 24 24'); apple.setAttribute('width', '24'); apple.setAttribute('height', '24'); apple.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('fill', 'currentColor'); path.setAttribute('d', 'M16.4 12.7c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9-.7 0-1.9-.8-3.1-.8-1.6 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.2 9.3.8 1.1 1.700 2.400 2.900 2.300 1.200 0 1.600-.7 3-.7s1.800.7 3.100.7c1.300 0 2.100-1.100 2.900-2.300.9-1.300 1.300-2.600 1.300-2.700-.1 0-2.600-1-2.600-3.700zM14.100 5.800c.6-.8 1.100-1.900.9-3-1 0-2.100.6-2.800 1.400-.6.700-1.100 1.800-1 2.900 1.100.100 2.200-.5 2.900-1.300z');
    apple.appendChild(path);
    return h('section', { class: 'cta cta--app', 'aria-labelledby': 'app-title' }, [
      h('div', {}, [h('h2', { class: 'cta__title', id: 'app-title', text: 'Выбирайте еду тоже по фактам' }), h('p', { class: 'cta__text', text: 'Приложение AnyEat показывает реальные КБЖУ меню ресторанов и проверенную базу СНГ продуктов' })]),
      h('div', { class: 'cta__actions' }, [
        store('btn--ink', 'https://apps.apple.com/ru/app/id6799767816', 'Загрузить в', 'App Store', apple),
        store('btn--line', 'https://www.rustore.ru/catalog/app/ru.restaurantsecret.android', 'Скачать из', 'RuStore', h('img', { src: '/assets/rustore.svg', width: '24', height: '24', alt: '' }))
      ])
    ]);
  }

  function renderFree(outline, app) {
    var found = allLessons(outline).filter(function (item) { return item.lesson.free; })[0];
    if (!found) {
      app.appendChild(h('div', { class: 'notfound' }, [backLink(BASE, 'К курсу'), h('h1', { class: 'lesson__title', text: 'Урок не найден' })]));
      return;
    }
    var lesson = Object.assign({}, found.lesson, { topic: found.topic });
    var items = found.topic.lessons.map(function (item) {
      return { lesson: item, state: item.id === lesson.id ? 'current' : 'locked', href: BASE + 'free/', hint: 'в курсе' };
    });

    // content есть у всех, пока отвечает сервер курса; без него показываем кнопку в Telegram.
    function show(content, expired) {
      var cta = h('section', { class: 'cta', 'aria-labelledby': 'cta-title' }, [
        h('div', {}, [h('h2', { class: 'cta__title', id: 'cta-title', text: 'Хотите разобрать остальные темы?' }), h('p', { class: 'cta__text', text: 'Выберите тариф по необходимому уровню: от понимания базовых принципов работы тела до экспертного владения физиологией тренировок.' })]),
        h('div', { class: 'cta__actions' }, [
          h('a', { class: 'btn btn--ink', href: BASE + '#tariffs', text: 'Продолжить курс' }),
          content ? null : h('a', { class: 'btn btn--line', href: botLink('free', BASE + 'free/'), text: 'Получить доступ в Telegram' })
        ])
      ]);
      var jumped = cameFromDictionary();
      lessonScreen(app, {
        outline: outline,
        lesson: lesson,
        crumb: backLink(BASE, 'К описанию курса'),
        items: items,
        telegram: !content,
        content: content,
        badges: true,
        action: content ? null : h('p', { class: 'free-note', text: expired ? 'Ссылка устарела. Нажмите «Бесплатный урок» в боте ещё раз.' : 'Доступ к уроку в Telegram-боте: без оплаты и без карты.' }),
        footer: h('div', {}, [cta, appPromo()])
      });
      var video = app.querySelector('video.video');
      if (video) {
        onWatched(video, function () { markPassed(lesson.id); paintSideIcon(lesson.id, 'play'); });
        video.addEventListener('ended', function () { openTariffs(outline, null, 'Урок пройден. Что открыть дальше?', false, 'video'); });
      }
      if (content && (TOUR_FORCE || (!tourSeen() && !jumped))) tourWelcome(app, lesson, content);
    }

    authenticate().then(function (auth) {
      if (auth && auth.tier) TIER = auth.tier;
      return api('/api/course/lesson/' + encodeURIComponent(lesson.id)).then(function (r) {
        var open = r.status === 200 && !r.body.telegram_only;
        if (!open) return show(null, Boolean(auth && auth.error));
        return dictLoad(TIER === 'maksimum' ? 'server' : 'trial').then(function () { show(r.body, false); });
      });
    }).catch(function () { show(null, false); });
  }

  /* ---------- Кабинет ---------- */

  function loginScreen(app, kind) {
    track('login_screen', kind);
    var copy = {
      login: ['Вход в кабинет', 'Кабинет открывается по ссылке из Telegram-бота курса. Откройте бота, нажмите Start и «Открыть курс на сайте» под новым сообщением: вы попадёте сюда уже со своим тарифом.'],
      link: ['Ссылка устарела', 'Ссылка для входа одноразовая и действует 15 минут. Откройте бота, нажмите Start и «Открыть курс на сайте» под новым сообщением.'],
      none: ['Тариф не оформлен', 'У этого аккаунта пока нет доступа к платным урокам. Оформить тариф можно в Telegram-боте курса.']
    }[kind] || [];
    app.appendChild(h('div', { class: 'page-top' }, [backLink(BASE, 'К описанию курса')]));
    app.appendChild(h('div', { class: 'locked sticker', style: 'margin-top:20px' }, [
      icon('lock'),
      h('h1', { class: 'lesson__title', text: copy[0] }),
      h('p', { text: copy[1] }),
      h('div', { class: 'cta__actions' }, [
        h('a', { class: 'btn btn--ink', href: botLink('site', BASE + '#tariffs'), text: 'Открыть Telegram-бота' }),
        h('a', { class: 'btn btn--line', href: BASE, text: 'К описанию курса' })
      ])
    ]));
  }

  function serverError(app) {
    track('site_error', pageName());
    app.appendChild(h('p', { class: 'notfound', text: 'Не удалось связаться с сервером курса. Обновите страницу или попробуйте позже.' }));
  }

  function logout() {
    track('logout');
    flush();
    api('/api/course/logout', { method: 'POST' }).catch(function () { /* сессия истечёт сама */ }).then(function () {
      setSession('');
      location.href = BASE;
    });
  }

  function renderLearn(outline, app) {
    authenticate().then(function (auth) {
      if (!auth) return loginScreen(app, 'login');
      if (auth.error) return loginScreen(app, 'link');
      if (!auth.tier) return loginScreen(app, 'none');
      TIER = auth.tier;
      return dictLoad(TIER === 'maksimum' ? 'server' : 'trial').then(function () { renderCabinet(outline, app); });
    }).catch(function () { serverError(app); });
  }

  function renderCabinet(outline, app) {
    var done = readProgress();
    var available = allLessons(outline).filter(function (item) { return tierIncluded(item.topic.tier, TIER); });
    var doneCount = available.filter(function (item) { return done.indexOf(item.lesson.id) !== -1; }).length;
    var reset = h('button', { type: 'button', class: 'linkbtn', text: 'Сбросить прогресс', disabled: done.length === 0 });
    reset.addEventListener('click', function () { track('progress_reset'); flush(); writeProgress([]); location.reload(); });
    var exit = h('button', { type: 'button', class: 'linkbtn', text: 'Выйти' });
    exit.addEventListener('click', logout);

    app.appendChild(h('div', { class: 'page-top' }, [backLink(BASE, 'К описанию курса')]));
    app.appendChild(h('header', { class: 'cabinet', style: 'margin-top:12px' }, [
      h('div', { class: 'cabinet__who' }, [
        h('p', { class: 'eyebrow', text: 'Личный кабинет' }),
        h('h1', { class: 'lesson__title', text: 'Курс «Наука о фитнесе»' }),
        h('p', { class: 'lesson__meta' }, ['Ваш тариф: ', h('strong', { text: TIER_LABEL[TIER] })]),
        dict.mode === 'server' || dict.items.length ? dictionaryButton() : null
      ]),
      h('div', { class: 'cabinet__progress', role: 'status' }, [
        h('span', { class: 'cabinet__count', text: 'Пройдено ' + doneCount + ' из ' + available.length + ' ' + plural(available.length, 'урока', 'уроков', 'уроков') }),
        bar(doneCount, available.length, 'Общий прогресс'),
        reset,
        exit
      ])
    ]));

    outline.parts.forEach(function (part) {
      var topics = outline.topics.filter(function (topic) { return topic.part === part.n; });
      var list = h('ul', { class: 'learn-topics' }, topics.map(function (topic) {
        var included = tierIncluded(topic.tier, TIER);
        var n = topic.lessons.length;
        var doneInTopic = topic.lessons.filter(function (lesson) { return done.indexOf(lesson.id) !== -1; }).length;
        var title = h('h3', { class: 'topic__title' }, [topic.title + '\u2002', h('span', { class: 'tag tag--line tag--' + topic.tier, text: TIER_LABEL[topic.tier] })]);
        var head = h('div', { class: 'topic__body' }, [title, n > 0
          ? h('div', { class: 'topic__meta' }, [h('span', { text: included ? 'Пройдено ' + doneInTopic + ' из ' + n : lessonsWord(n) })]
            .concat(topicTime(topic.lessons) ? [h('span', { 'aria-hidden': 'true', text: '·' }), h('span', { text: topicTime(topic.lessons) })] : []))
          : null]);
        if (!included) head.appendChild(lockedLesson(outline, topic.tier, 'lock-line', [icon('lock'), 'Откроется с тарифом «' + TIER_LABEL[topic.tier] + '»'], topic.n));
        var children = [cover(topic), head];
        if (n > 0) {
          children.push(h('ul', { class: 'learn-lessons' }, topic.lessons.map(function (lesson) {
            var isDone = done.indexOf(lesson.id) !== -1;
            if (!included) {
              return h('li', {}, [lockedLesson(outline, topic.tier, 'learn-lesson', [icon('lock'), h('span', { text: lesson.id + ' ' + lesson.title }), h('span', { class: 'learn-lesson__hint', text: 'с тарифом «' + TIER_LABEL[topic.tier] + '»' })], lesson.id)]);
            }
            return h('li', {}, [h('a', { class: 'learn-lesson' + (isDone ? ' is-done' : ''), href: BASE + 'lesson/?id=' + encodeURIComponent(lesson.id) }, [
              icon(isDone ? 'check' : 'play'),
              h('span', { text: lesson.id + ' ' + lesson.title }),
              lessonTime(lesson, 'span', 'learn-lesson__hint', isDone)
            ])]);
          })));
        }
        return h('li', { class: 'topic learn-topic' + (included ? '' : ' is-locked') }, children);
      }));
      app.appendChild(h('section', { class: 'learn-part', 'aria-labelledby': 'part-' + part.n }, [
        h('h2', { class: 'learn-part__title', id: 'part-' + part.n, text: 'Часть ' + part.n + '. ' + part.title }),
        list
      ]));
    });
  }

  /* ---------- Урок в кабинете ---------- */

  function renderLesson(outline, app) {
    authenticate().then(function (auth) {
      if (auth && auth.tier) TIER = auth.tier;
      var id = new URLSearchParams(location.search).get('id') || '';
      var found = allLessons(outline).filter(function (item) { return item.lesson.id === id; })[0];
      // Бесплатный урок без тарифа на сайте не открывается: он в боте.
      if (found && found.lesson.free && !(auth && auth.tier)) return location.replace(BASE + 'free/');
      var open = found && (found.lesson.free || tierIncluded(found.topic.tier, TIER));
      if (found && !open && !auth) return loginScreen(app, 'login');
      if (!found || !open) return renderLessonScreen(outline, app, null);
      return api('/api/course/lesson/' + encodeURIComponent(id)).then(function (r) {
        if (r.status === 401) { setSession(''); return loginScreen(app, 'login'); }
        if (r.status !== 200) throw new Error('HTTP ' + r.status);
        return dictLoad(TIER === 'maksimum' ? 'server' : found.lesson.free ? 'trial' : 'locked')
          .then(function () { renderLessonScreen(outline, app, r.body); });
      });
    }).catch(function () { serverError(app); });
  }

  function renderLessonScreen(outline, app, content) {
    var id = new URLSearchParams(location.search).get('id') || '';
    var all = allLessons(outline);
    var index = -1;
    all.forEach(function (item, i) { if (item.lesson.id === id) index = i; });
    if (index === -1) {
      document.title = 'Урок не найден: курс «Наука о фитнесе»';
      app.appendChild(h('div', { class: 'page-top' }, [backLink(BASE + 'learn/', 'К списку тем')]));
      app.appendChild(h('div', { class: 'notfound' }, [h('h1', { class: 'lesson__title', text: 'Урок не найден' }), h('p', { class: 'lesson__meta', text: 'Проверьте адрес или вернитесь к списку тем.' })]));
      return;
    }
    var found = all[index];
    var lesson = Object.assign({}, found.lesson, { topic: found.topic });
    document.title = lesson.title + ': курс «Наука о фитнесе»';
    var included = lesson.free || tierIncluded(found.topic.tier, TIER);
    var done = readProgress();
    var topicDone = found.topic.lessons.filter(function (item) { return done.indexOf(item.id) !== -1; }).length;
    var prev = index > 0 ? all[index - 1] : null;
    var next = index < all.length - 1 ? all[index + 1] : null;

    var crumb = h('div', { class: 'crumbs' }, [
      backLink(BASE + 'learn/', 'К списку тем'),
      included ? h('div', { class: 'topic-progress' }, [h('span', { text: 'Пройдено в теме: ' + topicDone + ' из ' + found.topic.lessons.length }), bar(topicDone, found.topic.lessons.length, 'Прогресс по теме')]) : null
    ]);

    function pagerLink(item, dir, cls) {
      if (!item) return h('span');
      return h('a', { class: 'pager__link sticker ' + cls, href: BASE + 'lesson/?id=' + encodeURIComponent(item.lesson.id), rel: dir === 'Предыдущий урок' ? 'prev' : 'next' }, [
        h('span', { class: 'pager__dir', text: dir }),
        h('span', { class: 'pager__title', text: item.lesson.id + ' ' + item.lesson.title })
      ]);
    }
    var pager = h('nav', { class: 'pager', 'aria-label': 'Переход между уроками' }, [pagerLink(prev, 'Предыдущий урок', ''), pagerLink(next, 'Следующий урок', 'pager__link--next')]);

    if (!included) {
      app.appendChild(h('div', { class: 'page-top' }, [crumb]));
      var offer = h('button', { type: 'button', class: 'btn btn--ink', text: 'Посмотреть тарифы' });
      var showOffer = function () { openTariffs(outline, found.topic.tier, 'Урок открывается с тарифом «' + TIER_LABEL[found.topic.tier] + '»'); };
      offer.addEventListener('click', showOffer);
      app.appendChild(h('div', { class: 'locked sticker', style: 'margin-top:20px' }, [
        icon('lock'),
        h('h1', { class: 'lesson__title', text: lesson.title }),
        h('p', { text: 'Этот урок откроется с тарифом «' + TIER_LABEL[found.topic.tier] + '».' }),
        offer
      ]));
      showOffer();
      app.appendChild(pager);
      return;
    }

    var button = h('button', { type: 'button', class: 'btn', 'aria-pressed': String(done.indexOf(lesson.id) !== -1) });
    function paint() {
      var isDone = readProgress().indexOf(lesson.id) !== -1;
      button.className = 'btn ' + (isDone ? 'btn--line' : 'btn--ink');
      button.setAttribute('aria-pressed', String(isDone));
      button.textContent = isDone ? 'Урок пройден' : 'Отметить пройденным';
    }
    /* После отметки (кнопкой или просмотром) обновляются кнопка, значок в списке и прогресс темы. */
    function refresh() {
      var ids = readProgress();
      paint();
      paintSideIcon(lesson.id, 'play');
      var count = found.topic.lessons.filter(function (item) { return ids.indexOf(item.id) !== -1; }).length;
      var label = document.querySelector('.topic-progress span');
      if (label) label.textContent = 'Пройдено в теме: ' + count + ' из ' + found.topic.lessons.length;
      var fill = document.querySelector('.topic-progress .bar__fill');
      if (fill) fill.style.width = Math.round(count / found.topic.lessons.length * 100) + '%';
    }
    button.addEventListener('click', function () {
      var ids = readProgress();
      var at = ids.indexOf(lesson.id);
      if (at === -1) ids.push(lesson.id); else ids.splice(at, 1);
      writeProgress(ids);
      track('lesson_mark', at === -1 ? 'done' : 'undone');
      refresh();
    });
    paint();

    var items = found.topic.lessons.map(function (item) {
      return { lesson: item, state: item.id === lesson.id ? 'current' : 'open', href: BASE + 'lesson/?id=' + encodeURIComponent(item.id) };
    });
    lessonScreen(app, { outline: outline, lesson: lesson, crumb: crumb, items: items, content: content, action: button, footer: pager });
    var video = app.querySelector('video.video');
    if (video) onWatched(video, function () { track('lesson_watched', lesson.id); markPassed(lesson.id); refresh(); });
  }

  /* ---------- Страница «Мой словарь» и карточки ---------- */

  function renderDictionary(outline, app) {
    var wasMax = knownTier() === 'maksimum';
    authenticate().then(function (auth) {
      if (auth && auth.tier) TIER = auth.tier;
      /* Словарь «Максимума» лежит на сервере: без входа показывать пустую пробу нельзя. */
      if (wasMax && !(auth && auth.tier)) return loginScreen(app, auth && auth.error ? 'link' : 'login');
      return dictLoad(TIER === 'maksimum' ? 'server' : 'trial').then(function () {
        if (!dict.mode) return serverError(app);
        dictionaryScreen(outline, app);
      });
    }).catch(function () {
      if (wasMax) return serverError(app);
      dictLoad('trial').then(function () { dictionaryScreen(outline, app); });
    });
  }

  function dictionaryScreen(outline, app) {
    var lessons = allLessons(outline).map(function (item) { return item.lesson; });
    var titles = {};
    lessons.forEach(function (lesson) { titles[lesson.id] = lesson.title; });
    var order = lessons.map(function (lesson) { return lesson.id; });
    var trial = dict.mode === 'trial';
    var view = { tab: 'glossary', lesson: 'all', cards: null, defFirst: false };
    track('dict_open', dict.items.length ? 'filled' : 'empty');
    var root = h('div', { class: 'dict' });
    app.appendChild(root);

    function savedIn(kind) {
      return dict.items.filter(function (item) { return item.kind === kind; })
        .sort(function (x, y) { return order.indexOf(x.lesson) - order.indexOf(y.lesson); });
    }
    function inFilter(item) { return view.lesson === 'all' || item.lesson === view.lesson; }
    function button(cls, text, onClick, extra) {
      var node = h('button', Object.assign({ type: 'button', class: cls, text: text }, extra || {}));
      node.addEventListener('click', onClick);
      return node;
    }

    function draw() {
      root.textContent = '';
      [].forEach.call(view.cards ? cardNodes() : listNodes(), function (node) { if (node) root.appendChild(node); });
    }

    function listNodes() {
      var head = [
        backLink(BASE + (trial ? 'free/' : 'learn/'), trial ? 'К уроку' : 'Мои уроки'),
        h('h1', { class: 'lesson__title', text: 'Мой словарь' })
      ];
      if (!dict.items.length) {
        return head.concat([h('div', { class: 'dict__empty sticker' }, [
          h('h2', { text: 'Пока ничего не сохранено' }),
          h('p', { text: 'Нажмите на закладку рядом с термином или выводом в уроке' }),
          h('a', { class: 'btn btn--ink', href: BASE + (trial ? 'free/' : 'learn/'), text: 'Открыть урок' })
        ])]);
      }
      var inTab = savedIn(view.tab);
      var used = order.filter(function (id) { return inTab.some(function (item) { return item.lesson === id; }); });
      if (used.indexOf(view.lesson) === -1) view.lesson = 'all';
      var shown = inTab.filter(inFilter);
      var select = null;
      if (used.length > 1) {
        select = h('select', { class: 'dict__pick', 'aria-label': 'Урок' }, [h('option', { value: 'all', text: 'Все уроки' })].concat(used.map(function (id) {
          return h('option', { value: id, text: titles[id] });
        })));
        select.value = view.lesson;
        select.addEventListener('change', function () { view.lesson = select.value; track('dict_filter'); draw(); });
      }
      return head.concat([
        trial ? h('div', { class: 'dict__trial' }, [
          h('p', { text: 'Пока ваш словарь только в этом браузере. С «Максимумом» он собирается из всех уроков и доступен везде.' }),
          button('btn btn--terra', 'О тарифе «Максимум»', dictionaryOffer)
        ]) : null,
        h('div', { class: 'dict__tabs', role: 'tablist' }, [['glossary', 'Термины'], ['takeaways', 'Выводы']].map(function (tab) {
          return button('dict__tab', tab[1] + ' · ' + savedIn(tab[0]).length, function () { view.tab = tab[0]; view.lesson = 'all'; track('dict_tab', tab[0]); draw(); }, { role: 'tab', 'aria-selected': String(view.tab === tab[0]) });
        })),
        select,
        view.tab === 'glossary' && shown.length ? button('btn btn--ink btn--wide', 'Учить карточками · ' + shown.length, function () { study(shown); }) : null,
        shown.length ? h('ul', { class: 'dict__list' }, shown.map(row)) : h('p', { class: 'dict__none', text: 'Здесь пока пусто' })
      ]);
    }

    function row(item) {
      var mark = bookmark(true);
      mark.addEventListener('click', function () {
        mark.disabled = true;
        dictChange([], [item]).then(draw).catch(function () { mark.disabled = false; dictToast('Не получилось убрать. Обновите страницу.', false); });
      });
      var from = titles[item.lesson] ? h('a', { class: 'dict__from', href: BASE + 'lesson/?id=' + encodeURIComponent(item.lesson), text: titles[item.lesson] + ' →' }) : null;
      if (from) from.addEventListener('click', function () {
        track('dict_jump');
        flush();
        try { window.sessionStorage.setItem(JUMP_KEY, itemKey(item)); } catch (e) { /* без подсветки */ }
      });
      return h('li', { class: 'dict__row' }, [
        h('div', {}, [item.b ? h('h2', { class: 'dict__term', text: item.a }) : null, h('p', { class: 'dict__text', text: item.b || item.a }), from]),
        mark
      ]);
    }

    /* Карточки: перевернуть, «Знаю» или «Ещё учу», на телефоне можно смахнуть. */
    function study(queue) {
      track('cards_start', queue.length <= 5 ? '1-5' : queue.length <= 15 ? '6-15' : '16+');
      view.cards = { queue: queue, i: 0, flip: false, known: 0, again: [] };
      draw();
      window.scrollTo(0, 0);
    }
    function mark(known) {
      var c = view.cards;
      if (!c || c.i >= c.queue.length) return;
      if (known) c.known += 1; else c.again.push(c.queue[c.i]);
      c.i += 1;
      c.flip = false;
      if (c.i >= c.queue.length) {
        var share = c.known / c.queue.length;
        track('cards_done', share >= 1 ? '100' : share >= 0.5 ? '50-99' : '0-49');
      }
      draw();
    }
    function close() {
      if (view.cards && view.cards.i < view.cards.queue.length) track('cards_quit');
      view.cards = null;
      draw();
    }

    function cardNodes() {
      var c = view.cards;
      var n = c.queue.length;
      if (c.i >= n) {
        return [
          button('linkbtn dict__close', '← Мой словарь', close),
          h('div', { class: 'cards__sum sticker', role: 'status' }, [
            h('h1', { class: 'lesson__title', text: 'Круг пройден' }),
            h('div', { class: 'cards__nums' }, [h('p', {}, [h('strong', { text: String(c.known) }), 'знаю']), h('p', {}, [h('strong', { text: String(c.again.length) }), 'ещё учу'])]),
            c.again.length ? button('btn btn--ink btn--wide', 'Повторить то, что ещё учу', function () { track('cards_repeat', 'again'); study(c.again); }) : null,
            button('btn btn--line btn--wide', 'Пройти всё заново', function () { track('cards_repeat', 'all'); study(c.queue); })
          ])
        ];
      }
      var item = c.queue[c.i];
      var term = item.a;
      var meaning = item.b || item.a;
      var card = flashCard(
        { class: view.defFirst ? 'card3d__meaning' : 'card3d__term', text: view.defFirst ? meaning : term },
        { class: view.defFirst ? 'card3d__term' : 'card3d__meaning', text: view.defFirst ? term : meaning },
        titles[item.lesson] || '', c.flip,
        function (flipped) { c.flip = flipped; if (flipped) track('cards_flip'); },
        function (known) { mark(known); });
      return [
        h('div', { class: 'cards__meta' }, [
          button('linkbtn', '✕ Закрыть', close),
          h('span', { text: (c.i + 1) + ' из ' + n }),
          button('linkbtn', 'Сначала: ' + (view.defFirst ? 'определение' : 'термин'), function () { view.defFirst = !view.defFirst; c.flip = false; track('cards_direction'); draw(); })
        ]),
        bar(c.i, n, 'Пройдено карточек'),
        card,
        h('div', { class: 'cards__two' }, [
          button('btn btn--line', '← Ещё учу', function () { mark(false); }),
          button('btn btn--ink', 'Знаю →', function () { mark(true); })
        ])
      ];
    }

    document.addEventListener('keydown', function (event) {
      if (!view.cards || document.querySelector('dialog[open]')) return;
      if (event.key === 'ArrowLeft') mark(false);
      else if (event.key === 'ArrowRight') mark(true);
    });
    draw();
  }

  /* ---------- Запуск ---------- */

  function start() {
    var page = document.body.getAttribute('data-page');
    showAccess();
    var app = document.getElementById('app');
    startTracking(page);
    if (PHONE) {
      // ссылка в адресе живёт 15 минут: обновляем, пока страница открыта, и при возвращении к ней
      document.addEventListener('visibilitychange', carryLogin);
      window.addEventListener('pageshow', function (event) { if (event.persisted) carryLogin(); }); // «назад»
      window.setInterval(carryLogin, 10 * 60 * 1000);
      if (page === 'home') carryLogin(); // остальные страницы делают это после проверки входа
    }
    var covers = fetch(BASE + 'covers/index.json', { cache: 'no-cache' })
      .then(function (response) { return response.ok ? response.json() : []; })
      .then(function (list) { if (Array.isArray(list)) COVERS = list; })
      .catch(function () { /* обложек нет: остаются плитки-заглушки */ });
    covers
      .then(function () { return fetch(BASE + 'course-outline.json', { cache: 'no-cache' }); })
      .then(function (response) { if (!response.ok) throw new Error('HTTP ' + response.status); return response.json(); })
      .then(function (outline) {
        outline = splitPlanned(outline);
        if (page === 'home') { renderHome(outline); trackSections(); }
        else if (page === 'free') renderFree(outline, app);
        else if (page === 'learn') renderLearn(outline, app);
        else if (page === 'lesson') renderLesson(outline, app);
        else if (page === 'dictionary') renderDictionary(outline, app);
      })
      .catch(function () {
        release();
        track('site_error', page);
        var message = h('p', { class: 'notfound', text: 'Не удалось загрузить программу курса. Обновите страницу или попробуйте позже.' });
        (app || document.querySelector('main')).appendChild(message);
      });
  }

  start();
})();
