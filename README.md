# AnyEat landing

Лендинг anyeat.ru (GitHub Pages): страница с кнопками скачивания и формой обратной связи.

- `beta.js` — ссылки скачивания (`LINKS.appstore`, `LINKS.rustore`), форма обратной связи (→ `/api/feedback`), параллакс героя.
- `art-src/hero-raw.png` — сгенерированный арт героя с экраном-плейсхолдером `#FF00FF`.
- `tools/composite_hero.py` — вставляет скриншот приложения на экран телефона (`assets/hero-cafe.png`), затем `cwebp -q 88 assets/hero-cafe.png -o assets/hero-cafe.webp`. Нужны `opencv-python-headless`, `numpy`.

## Новая версия Android

Сайт и письма ведут в RuStore, поэтому новую версию загружают в консоль RuStore. Копию подписанного файла по-прежнему кладут в `downloads/AnyEat-X.Y.Z.apk`: деплой копирует самую новую в `downloads/AnyEat.apk`, на этот адрес ведут ссылки из уже разосланных писем.
