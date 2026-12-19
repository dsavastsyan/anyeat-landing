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
  // Доступ, бесплатный урок и оплата оформляются в Telegram-боте курса (решение Даши 15.12.2026).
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
    { id: 'maksimum', title: 'Максимум', price: 4900, later: 8900, lead: 'Максимальное погружение в науку о фитнесе для тех, кто стремится к экспертному уровню знаний', prev: 'Полный', materials: ['Базовый и расширенный конспекты', 'Практическое применение полученных знаний', 'Все будущие обновления курса и новые уроки без доплаты'] }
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
  }
  function knownTier() { try { return window.localStorage.getItem(TIER_KEY) || ''; } catch (e) { return ''; } }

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
    if (token) {
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* не страшно */ }
      return api('/api/course/login', { method: 'POST', body: { token: token } }).then(function (r) {
        if (r.status === 200 && r.body.session) { setSession(r.body.session); rememberTier(r.body.tier); return { tier: r.body.tier }; }
        return { error: 'link' };
      });
    }
    if (!getSession()) return Promise.resolve(null);
    return api('/api/course/me').then(function (r) {
      if (r.status === 200) { rememberTier(r.body.tier); return { tier: r.body.tier }; }
      if (r.status === 401) { setSession(''); rememberTier(''); }
      return null;
    });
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
    if (!parts.length) return lesson.duration ? h(tag, { class: cls, text: lesson.duration + (suffix || '') }) : null;
    return h(tag, { class: cls + ' times' }, parts.map(function (part) {
      var text = lesson.time[part[0]] + ' мин';
      return h('span', { class: 'times__item', role: 'img', title: part[2], 'aria-label': part[2] + ': ' + text }, [icon(part[1]), text]);
    }).concat(suffix ? [h('span', { text: suffix.replace(/^ · /, '') })] : []));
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

  function player() {
    return h('div', { class: 'player', role: 'img', 'aria-label': 'Видео появится здесь' }, [
      h('span', { class: 'player__play' }, [(function () { var s = icon('play'); s.setAttribute('fill', 'currentColor'); return s; })()]),
      h('span', { class: 'player__label', text: 'Видео появится здесь' })
    ]);
  }

  function notes() {
    var blocks = [['Коротко', 2], ['Как это работает', 3], ['Источники', 2]];
    return h('section', { class: 'notes', 'aria-labelledby': 'notes-title' }, [
      h('h2', { class: 'notes__title', id: 'notes-title', text: 'Конспект урока' }),
      h('p', { class: 'notes__stub', text: 'Конспект урока появится здесь' })
    ].concat(blocks.map(function (block) {
      var lines = [];
      for (var i = 0; i < block[1]; i++) lines.push(h('span', { class: 'notes__line' + (i === block[1] - 1 ? ' notes__line--short' : ''), 'aria-hidden': 'true' }));
      return h('div', { class: 'notes__block' }, [h('h3', { class: 'notes__heading', text: block[0] })].concat(lines));
    })));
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
      file(content.pdf_url, 'Подробный конспект (PDF)', content.short_pdf_url ? 'btn--line' : 'btn--ink', BADGE_FULL)
    ].filter(Boolean);
    var both = links.length > 1;
    var children = [h('h2', { class: 'notes__title', id: 'notes-title', text: both ? 'Конспекты урока' : 'Конспект урока' })];
    if (links.length) children.push(h('div', { class: 'cta__actions' }, links));
    else if (!paragraphs || !paragraphs.length) children.push(h('p', { class: 'notes__stub', text: 'Конспект урока появится здесь' }));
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
    return player();
  }

  /* В пробном уроке открыто всё, поэтому каждый материал подписан тарифами, в которые он входит. */
  var BADGE_ALL = 'Все тарифы';
  var BADGE_FULL = 'Полный и Максимум';

  function tierBadge(text) {
    return h('span', { class: 'tag tag--line tier-badge', text: text });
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
  function openTariffs(outline, need, title, gift) {
    var owned = gift ? null : TIER_CARDS.filter(function (tier) { return tier.id === TIER; })[0];
    var offers = gift ? TIER_CARDS : TIER_CARDS.filter(function (tier) {
      return (!need || TIER_RANK[tier.id] >= TIER_RANK[need]) && (!owned || TIER_RANK[tier.id] > TIER_RANK[owned.id]);
    });
    if (!offers.length || document.querySelector('.offer')) return;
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
    swap.addEventListener('click', function () {
      dialog.close();
      dialog.remove();
      openTariffs(outline, need, title, !gift);
    });
    dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', function () { dialog.remove(); });
    document.body.appendChild(dialog);
    dialog.showModal();
    dialog.focus(); // без рамки фокуса на крестике при открытии
  }

  /* Закрытый урок: кнопка вместо неактивной строки, открывает окно тарифов. */
  function lockedLesson(outline, tier, cls, children) {
    var button = h('button', { type: 'button', class: cls + ' is-locked' }, children);
    button.addEventListener('click', function () { openTariffs(outline, tier, 'Урок открывается с тарифом «' + TIER_LABEL[tier] + '»'); });
    return button;
  }

  /* Разворачиваемый блок урока с таблицей в стиле конспекта: практические выводы и словарь терминов. */
  function foldTable(title, data, badge) {
    if (!data || !data.rows || !data.rows.length) return null;
    /* Одна колонка: список выводов, без выделенной левой ячейки. */
    var list = data.columns.length === 1;
    return h('details', { class: 'fold' }, [
      h('summary', { class: 'fold__summary' }, [h('h2', { class: 'fold__title' }, [title, badge ? tierBadge(badge) : null]), icon('chev', 'chev')]),
      h('table', { class: list ? 'fold__table fold__table--list' : 'fold__table' }, [
        h('thead', {}, [h('tr', {}, data.columns.map(function (name) { return h('th', { scope: 'col', text: name }); }))]),
        h('tbody', {}, data.rows.map(function (row) {
          return h('tr', {}, list
            ? [h('td', { text: row[0] })]
            : [h('th', { scope: 'row', text: row[0] }), h('td', { text: row[1] })]);
        }))
      ])
    ]);
  }

  /* Бесплатный урок открывается по личной ссылке из Telegram-бота: без неё вместо плеера ссылка на бота. */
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
    [].forEach.call(document.querySelectorAll('[data-bot]'), function (a) { a.setAttribute('href', botLink(a.getAttribute('data-bot'), BASE + 'free/')); });
    if (location.hash) {
      var target = document.getElementById(location.hash.slice(1));
      if (target) target.scrollIntoView();
    }
  }

  function topicTile(outline, topic, freeId) {
    var n = topic.lessons.length;
    var planned = topic.planned || [];
    var d = sumDurations(topic.lessons);
    var meta = h('div', { class: 'topic__meta' }, n > 0
      ? [h('span', { text: lessonsWord(n) }), h('span', { 'aria-hidden': 'true', text: '·' }), h('span', { text: approx(d.mid) }), h('span', { class: 'tag tag--line', text: TIER_LABEL[topic.tier] })]
      : [h('span', { class: 'tag tag--line', text: TIER_LABEL[topic.tier] })]);
    var body = [cover(topic), h('div', { class: 'topic__body' }, [h('h4', { class: 'topic__title', text: topic.title }), meta])];
    if (n === 0 && planned.length === 0) return h('li', { class: 'topic' }, body);
    body[1].appendChild(h('div', { class: 'topic__more' }, [h('span', { text: 'Уроки темы' }), icon('chev', 'chev')]));
    var items = topic.lessons.map(function (lesson) {
      var row = [h('span', { class: 'topic__lesson-id', text: lesson.id }), h('span', { text: lesson.title })];
      if (lesson.id !== freeId) return h('li', {}, [lockedLesson(outline, topic.tier, 'topic__lesson', row)]);
      return h('li', { class: 'topic__lesson' }, row.concat([h('a', { class: 'tag topic__free', href: BASE + 'free/', text: 'бесплатно' })]));
    }).concat(planned.map(function (lesson) {
      return h('li', { class: 'topic__lesson' }, [
        h('span', { class: 'topic__lesson-id', text: lesson.id }),
        h('span', { text: lesson.title })
      ]);
    }));
    return h('li', { class: 'topic' }, [h('details', {}, [h('summary', { class: 'tile-topic__summary' }, body), h('ul', { class: 'topic__lessons' }, items)])]);
  }

  function renderProgram(outline, s, freeId) {
    var root = document.getElementById('program-root');
    if (!root) return;
    outline.parts.forEach(function (part, index) {
      var topics = outline.topics.filter(function (topic) { return topic.part === part.n; });
      var lessons = [];
      topics.forEach(function (topic) { lessons = lessons.concat(topic.lessons); });
      var metaText = topicsWord(topics.length) + (lessons.length ? ' · ' + lessonsWord(lessons.length) + ' готово' : '');
      root.appendChild(h('details', { class: 'part', open: index === 0 }, [
        h('summary', { class: 'part__summary' }, [
          h('span', {}, [h('span', { class: 'part__kicker', text: 'Часть ' + part.n }), h('span', { class: 'part__name', text: part.title }), h('span', { class: 'part__meta', text: metaText })]),
          icon('chev', 'chev')
        ]),
        h('ul', { class: 'topics' }, topics.map(function (topic) { return topicTile(outline, topic, freeId); }))
      ]));
    });
    var plannedTotal = outline.topics.reduce(function (sum, topic) { return sum + (topic.planned ? topic.planned.length : 0); }, 0);
    setText('#program-total', 'Готово ' + lessonsWord(s.lessons) + (plannedTotal ? ', ещё ' + plannedTotal + ' ' + plural(plannedTotal, 'урок', 'урока', 'уроков') + ' в подготовке.' : '.'));
  }

  function renderTariffs(outline, s) {
    var root = document.getElementById('tariffs-root');
    if (!root) return;
    var giftOpen = document.getElementById('gift-open');
    if (giftOpen) {
      giftOpen.hidden = false;
      giftOpen.addEventListener('click', function () { openTariffs(outline, null, 'Выберите тариф', true); });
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
          ]),
          h('span', { class: 'tariff__price-note', text: 'разовая оплата' })
        ]),
        buy,
        stub,
        group('Что внутри', inside),
        group('Материалы', tier.materials),
        group('Доступ', ['Оплата в Telegram-боте, уроки на сайте', 'Разовая оплата', 'В своём темпе, вечный доступ'])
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
      opts.telegram ? telegramBlock() : (opts.content ? videoBlock(opts.content.video_url) : player()),
      /* «Зритель понимает…» это заметки автора из плана урока, посетителю их не показываем. */
      lesson.objective && !/^зритель/i.test(lesson.objective) ? h('p', { class: 'goal' }, [h('span', { class: 'goal__label', text: 'Цель урока' }), cap(lesson.objective)]) : null,
      opts.content ? foldTable('Практические выводы', opts.content.takeaways, opts.badges && BADGE_FULL) : null,
      opts.content ? foldTable('Словарь терминов', opts.content.glossary, opts.badges && BADGE_FULL) : null,
      opts.action || null,
      opts.telegram ? null : (opts.content ? notesFrom(opts.content, opts.badges) : notes())
    ]);
    var passed = readProgress();
    var side = h('aside', { class: 'side sticker', 'aria-label': 'Уроки темы ' + topic.n }, [
      h('p', { class: 'side__title', text: 'Уроки темы ' + topic.n }),
      h('ul', { class: 'side__list' }, opts.items.map(function (item) {
        var title = h('span', { text: item.lesson.id + ' ' + item.lesson.title });
        var isDone = passed.indexOf(item.lesson.id) !== -1;
        if (item.state === 'locked') {
          return h('li', { 'data-lesson': item.lesson.id }, [lockedLesson(opts.outline, topic.tier, 'side__item', [icon(isDone ? 'check' : 'lock'), title, item.hint ? h('span', { class: 'side__hint', text: item.hint }) : null])]);
        }
        return h('li', { 'data-lesson': item.lesson.id }, [h('a', { class: 'side__item' + (item.state === 'current' ? ' is-current' : ''), href: item.href, 'aria-current': item.state === 'current' ? 'page' : false }, [
          icon(isDone ? 'check' : 'play'), title,
          lessonTime(item.lesson, 'span', 'side__hint')
        ])]);
      }))
    ]);
    app.appendChild(h('div', { class: 'page-top' }, [opts.crumb]));
    app.appendChild(h('div', { class: 'lesson' }, [h('div', { class: 'lesson__grid' }, [main, side]), opts.footer || null]));
  }

  function renderFree(outline, app) {
    var found = allLessons(outline).filter(function (item) { return item.lesson.free; })[0];
    if (!found) {
      app.appendChild(h('div', { class: 'notfound' }, [backLink(BASE, 'К курсу'), h('h1', { class: 'lesson__title', text: 'Бесплатный урок скоро появится' })]));
      return;
    }
    var lesson = Object.assign({}, found.lesson, { topic: found.topic });
    var items = found.topic.lessons.map(function (item) {
      return { lesson: item, state: item.id === lesson.id ? 'current' : 'locked', href: BASE + 'free/', hint: 'в курсе' };
    });

    // content есть только у того, кто пришёл по ссылке из бота; остальным показываем кнопку в Telegram.
    function show(content, expired) {
      var cta = h('section', { class: 'cta', 'aria-labelledby': 'cta-title' }, [
        h('div', {}, [h('h2', { class: 'cta__title', id: 'cta-title', text: 'Хотите разобрать остальные темы?' }), h('p', { class: 'cta__text', text: 'Выберите тариф по необходимому уровню: от понимания базовых принципов работы тела до экспертного владения физиологией тренировок.' })]),
        h('div', { class: 'cta__actions' }, [
          h('a', { class: 'btn btn--ink', href: BASE + '#tariffs', text: 'Продолжить курс' }),
          content ? null : h('a', { class: 'btn btn--line', href: botLink('free', BASE + 'free/'), text: 'Получить доступ в Telegram' })
        ])
      ]);
      lessonScreen(app, {
        outline: outline,
        lesson: lesson,
        crumb: backLink(BASE, 'К описанию курса'),
        items: items,
        telegram: !content,
        content: content,
        badges: true,
        action: content ? null : h('p', { class: 'free-note', text: expired ? 'Ссылка устарела. Нажмите «Бесплатный урок» в боте ещё раз.' : 'Доступ к уроку в Telegram-боте: без оплаты и без карты.' }),
        footer: cta
      });
      var video = app.querySelector('video.video');
      if (video) {
        onWatched(video, function () { markPassed(lesson.id); paintSideIcon(lesson.id, 'play'); });
        video.addEventListener('ended', function () { openTariffs(outline, null, 'Урок пройден. Что открыть дальше?'); });
      }
    }

    authenticate().then(function (auth) {
      if (!getSession()) return show(null, Boolean(auth && auth.error));
      return api('/api/course/lesson/' + encodeURIComponent(lesson.id)).then(function (r) {
        var open = r.status === 200 && !r.body.telegram_only;
        show(open ? r.body : null, false);
      });
    }).catch(function () { show(null, false); });
  }

  /* ---------- Кабинет ---------- */

  function loginScreen(app, kind) {
    var copy = {
      login: ['Вход в кабинет', 'Кабинет открывается по ссылке из Telegram-бота курса. Откройте бота, нажмите «Открыть курс на сайте», и вы попадёте сюда уже со своим тарифом.'],
      link: ['Ссылка устарела', 'Ссылка для входа одноразовая и действует 15 минут. Откройте бота и нажмите «Открыть курс на сайте» ещё раз.'],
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
    app.appendChild(h('p', { class: 'notfound', text: 'Не удалось связаться с сервером курса. Обновите страницу или попробуйте позже.' }));
  }

  function logout() {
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
      renderCabinet(outline, app);
    }).catch(function () { serverError(app); });
  }

  function renderCabinet(outline, app) {
    var done = readProgress();
    var available = allLessons(outline).filter(function (item) { return tierIncluded(item.topic.tier, TIER); });
    var doneCount = available.filter(function (item) { return done.indexOf(item.lesson.id) !== -1; }).length;
    var reset = h('button', { type: 'button', class: 'linkbtn', text: 'Сбросить прогресс', disabled: done.length === 0 });
    reset.addEventListener('click', function () { writeProgress([]); location.reload(); });
    var exit = h('button', { type: 'button', class: 'linkbtn', text: 'Выйти' });
    exit.addEventListener('click', logout);

    app.appendChild(h('div', { class: 'page-top' }, [backLink(BASE, 'К описанию курса')]));
    app.appendChild(h('header', { class: 'cabinet', style: 'margin-top:12px' }, [
      h('div', { class: 'cabinet__who' }, [
        h('p', { class: 'eyebrow', text: 'Личный кабинет' }),
        h('h1', { class: 'lesson__title', text: 'Курс «Наука о фитнесе»' }),
        h('p', { class: 'lesson__meta' }, ['Ваш тариф: ', h('strong', { text: TIER_LABEL[TIER] })])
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
        var meta = h('div', { class: 'topic__meta' }, n > 0
          ? [h('span', { text: included ? 'Пройдено ' + doneInTopic + ' из ' + n : lessonsWord(n) }), h('span', { 'aria-hidden': 'true', text: '·' }), h('span', { text: approx(sumDurations(topic.lessons).mid) }), h('span', { class: 'tag tag--line', text: TIER_LABEL[topic.tier] })]
          : [h('span', { class: 'tag tag--line', text: TIER_LABEL[topic.tier] })]);
        var head = h('div', { class: 'topic__body' }, [h('h3', { class: 'topic__title', text: topic.title }), meta]);
        if (!included) head.appendChild(lockedLesson(outline, topic.tier, 'lock-line', [icon('lock'), 'Откроется с тарифом «' + TIER_LABEL[topic.tier] + '»']));
        var children = [cover(topic), head];
        if (n > 0) {
          children.push(h('ul', { class: 'learn-lessons' }, topic.lessons.map(function (lesson) {
            var isDone = done.indexOf(lesson.id) !== -1;
            if (!included) {
              return h('li', {}, [lockedLesson(outline, topic.tier, 'learn-lesson', [icon('lock'), h('span', { text: lesson.id + ' ' + lesson.title }), h('span', { class: 'learn-lesson__hint', text: 'с тарифом «' + TIER_LABEL[topic.tier] + '»' })])]);
            }
            return h('li', {}, [h('a', { class: 'learn-lesson', href: BASE + 'lesson/?id=' + encodeURIComponent(lesson.id) }, [
              icon(isDone ? 'check' : 'play'),
              h('span', { text: lesson.id + ' ' + lesson.title }),
              lessonTime(lesson, 'span', 'learn-lesson__hint', isDone ? ' · пройден' : '')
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
        renderLessonScreen(outline, app, r.body);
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
      refresh();
    });
    paint();

    var items = found.topic.lessons.map(function (item) {
      return { lesson: item, state: item.id === lesson.id ? 'current' : 'open', href: BASE + 'lesson/?id=' + encodeURIComponent(item.id) };
    });
    lessonScreen(app, { outline: outline, lesson: lesson, crumb: crumb, items: items, content: content, action: button, footer: pager });
    var video = app.querySelector('video.video');
    if (video) onWatched(video, function () { markPassed(lesson.id); refresh(); });
  }

  /* ---------- Запуск ---------- */

  function start() {
    var page = document.body.getAttribute('data-page');
    if (getSession() && knownTier() && page !== 'learn') {
      var headBtn = document.querySelector('.ae-top .btn');
      if (headBtn) { headBtn.removeAttribute('data-bot'); headBtn.textContent = 'Мои уроки'; headBtn.setAttribute('href', BASE + 'learn/'); }
    }
    var app = document.getElementById('app');
    var covers = fetch(BASE + 'covers/index.json', { cache: 'no-cache' })
      .then(function (response) { return response.ok ? response.json() : []; })
      .then(function (list) { if (Array.isArray(list)) COVERS = list; })
      .catch(function () { /* обложек нет: остаются плитки-заглушки */ });
    covers
      .then(function () { return fetch(BASE + 'course-outline.json', { cache: 'no-cache' }); })
      .then(function (response) { if (!response.ok) throw new Error('HTTP ' + response.status); return response.json(); })
      .then(function (outline) {
        outline = splitPlanned(outline);
        if (page === 'home') renderHome(outline);
        else if (page === 'free') renderFree(outline, app);
        else if (page === 'learn') renderLearn(outline, app);
        else if (page === 'lesson') renderLesson(outline, app);
      })
      .catch(function () {
        var message = h('p', { class: 'notfound', text: 'Не удалось загрузить программу курса. Обновите страницу или попробуйте позже.' });
        (app || document.querySelector('main')).appendChild(message);
      });
  }

  start();
})();
