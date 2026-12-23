# AnyEat landing

Лендинг anyeat.ru (GitHub Pages): страница с кнопками скачивания и формой обратной связи.

- `beta.js` — ссылки скачивания (`LINKS.appstore`, `LINKS.rustore`), форма обратной связи (→ `/api/feedback`), параллакс героя.
- `art-src/hero-raw.png` — сгенерированный арт героя с экраном-плейсхолдером `#FF00FF`.
- `tools/composite_hero.py` — вставляет скриншот приложения на экран телефона (`assets/hero-cafe.png`), затем `cwebp -q 88 assets/hero-cafe.png -o assets/hero-cafe.webp`. Нужны `opencv-python-headless`, `numpy`.

## Новая версия Android

Пока новая версия не загружена в RuStore, сайт и письма ведут прямо на `downloads/AnyEat.apk`. Подписанный файл кладут в `downloads/AnyEat-X.Y.Z.apk`: деплой копирует самую новую в `downloads/AnyEat.apk`. Когда RuStore догонит, вернуть ссылки магазина здесь, в `restaurantsecret-web` и в `pd-api`.
