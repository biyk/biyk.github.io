# Todo-приложение

Приложение-планировщик задач с героем, деньгами, магазином и интеграцией с Google Sheets + Google Calendar. Часть проекта `biyk.github.io` — собирается из `todo/src` и деплоится в `todo/` (рядом с этим файлом и `index.html`).

## Что умеет

- **Календарь** — список задач на сегодня/сейчас, фильтры, сортировка, таймер выполнения.
- **Задачи** — добавить, старт/пауза/выполнить/удалить, начисление награды `hero_money` по формуле `minutesSpent * averageCalc / 2`, запись исполнений в лист `task_executions`.
- **Магазин** — трата накопленных денег, история в `rewards_history`.
- **Герой** — имя и баланс из листа `real_life_hero`.
- **Статистика** — today/week/month/h24, `averageCalc`/`prevAvg`/`today_points` (кнопка статистики в шапке).
- **Автозаполнение календаря** — задачи расставляются в свободные слоты Google Calendar.
- **Фоновый агент** — синхронизация каждые 60 секунд.
- **Отсчёт авторизации** — в кнопке Sign Out показывается остаток до протухания токена Google, значение берётся из `localStorage['gapi_token_expires']`.
- **Тесты** — встроенный браузерный раннер (кнопка «Тесты» на вкладке «Настройки»).

## Технологии

- Vue 3 + Vue Router (hash history) + Vuex 4
- Element Plus (компоненты автоимпортируются через `unplugin-vue-components`)
- Vite 4 (сборка в `todo/`, см. `src/vite.config.js`)
- Google Sheets как БД: слой `GoogleSheetDB`/`Table`/`ORM` из `dnd/static/js/db/google.js`
- Тесты: Vitest (unit + component + Playwright smoke)

## Структура

```
todo/
├── index.html            # собранный вход (ссылки на хешированные assets)
├── assets/               # собранные бандлы (vite build)
├── restart/
├── src/                  # исходники
│   ├── main.js           # точка входа (Vue, router, store)
│   ├── App.vue           # корневой компонент: вкладки, агент, статистика
│   ├── router.js         # hash-роутер (/#/calendar, /#/new, /#/shop, /#/settings)
│   ├── vite.config.js    # сборка + manualChunks (vue / element-plus) + автоимпорт
│   ├── components/       # TodoList, TodoNew, Shop, Settings
│   ├── store/modules/    # todos, hero, events, settings (Vuex)
│   ├── agents/taskAgent.js
│   ├── utils/
│   │   ├── calendar.js   # listEvents/addEvent/updateEvent/deleteEvent/getFreeSlots/makeEvent
│   │   ├── tasks.js      # makeTaskDone/setTaskToCalendar/setTaskCompleted/calcExecutions/taskSort
│   │   ├── auth.js       # authLeftSeconds/formatAuthLeft — остаток авторизации
│   │   ├── uuid.js       # generateUUIDv4
│   │   └── tests/        # браузерный раннер (*.test.js), unit/ (vitest), smoke/ (Playwright)
│   └── readme.md         # подробное описание (откуда этот файл)
├── TESTING.md            # план тестирования и ручной регресс A–K
├── todo.md               # найденные проблемы и улучшения
└── work.md
```

## Установка

```bash
cd todo/src
npm install
```

## Запуск

| Команда | Назначение |
|---|---|
| `npm run dev` | dev-сервер Vite с HMR |
| `npm run build` | production-сборка в `todo/` (рядом с этим файлом) |
| `npm run preview` | локальный предпросмотр собранной версии |
| `npm run deploy` | публикация на GitHub Pages (`gh-pages -d dist`) |

Все команды выполняются из `todo/src`.

## Тесты

| Команда | Что гоняет |
|---|---|
| `npm test` | всё: unit + component + smoke (последовательно) |
| `npm run test:unit` | unit-тесты Vitest (`utils/tests/unit/*.test.js`) — чистая логика без браузера |
| `npm run test:component` | компонентные тесты на happy-dom (`utils/tests/component/*.test.js`) |
| `npm run test:smoke` | Playwright smoke-тест — headless Chromium грузит собранную версию |
| `npm run test:watch` | unit-тесты в watch-режиме |

Первый запуск smoke: `npx playwright install chromium`.

Помимо этого в приложении есть **браузерный раннер** (кнопка «Тесты» в «Настройках»): гоняет `src/utils/tests/*.test.js` против временной копии Google-таблицы, боевые данные не трогаются. Подробности и ручной регресс — в `TESTING.md`.

## Особенности сборки

- **Автоимпорт Element Plus** (`unplugin-vue-components` + `ElementPlusResolver`) — в бандл попадают только используемые компоненты, CSS компонентов собирается отдельно.
- **manualChunks** в `src/vite.config.js`: `vue`-семейство в один чанк, всё остальное из `node_modules` — в `element-plus`. Точный матчинг по имени пакета, чтобы избежать циклических импортов между чанками.

## Связанные файлы

- `src/readme.md` — подробное описание исходников.
- `TESTING.md` — план тестирования и ручной регресс A–K.
- `todo.md` — найденные проблемы и улучшения (надёжность, оффлайн-очередь, архитектура).

## Функционал

Кнопки действий показываются в зависимости от состояния задачи:

- **не запущена** (`start_date=0`): ▶️ (старт), ✅ (выполнить), ⓧ (удалить — только вкладка «Сейчас»)
- **запущена** (`start_date≠0`): ⏸ (пауза), ⏹ (стоп), ⓧ
- **на паузе** (`task_finish_date≠0`, `start_date=0`): ▶️ (возобновить), ✅ (выполнить), ⓧ

> Во всех кнопках действий повторный клик блокируется busy-локом (`busyUuids`) до завершения операции, поэтому двойной клик не задваивает награду/событие.

### Кнопка старт ▶️
- **не запущена**: задаче проставляется `start_date` = текущее время → задача переходит в «запущена», в списке идёт отсчёт минут. В календарь событие **не** пишется.
- **на паузе**: `start_date` = текущее время − накопленное время с паузы (`task_finish_date`) → возобновление, таймер продолжает с учётом уже отработанных минут. `task_finish_date` при этом обнуляется (маркер паузы снят).

### Кнопка выполнено ✅
- **не запущена**: время не засечено → засчитывается плановое время (`task_time`), награда `hero_money` начисляется по плану, запись в `task_executions`, событие-галочка (`colorId=7`) в календаре, задача скрывается. Первая фиксация за день → штраф: `break_multiplier+1`, `repeat_index−0.1`, `task_sort−0.02`.
- **на паузе**: `minutesSpent` = сумма сегментов за сегодня (`sumExecutedMinutesToday`), `task_time` усредняется как `ceil((сумма + старое_task_time) / 2)`; в календарь пишется событие-галочка (`colorId=7`), `completed=true`, задача скрывается. Новая запись в `task_executions` не создаётся — строки уже лежат от каждой паузы; награда не начисляется повторно (`skipReward`).

### Кнопка удалить ⓧ (только вкладка «Сейчас»)
Удаляет **все** события задачи за сегодня из календаря (если они есть), ставит задаче `completed=true`, сдвигает задачу на завтра (`makeTaskDone` с `deleted=1` → `repeat_index+1`, `task_date = завтра`), деньги **не** начисляются. Штраф за удаление (`break_multiplier−0.1`, `repeat_index+0.1`) применяется **только если за сегодня были события**, иначе задача просто удаляется без штрафных правок.

### Кнопка поставить на паузу ⏸
- **запущена**: фиксируется текущий отрезок (`minutesSpent` = время с `start_date`, награда + запись в `task_executions`), затем `task_finish_date=1`, `start_date=0` → задача переходит в «на паузе», в календарь пишется отрезок той же длины, что и посчитанное время (`setTaskToCalendar`).

### Кнопка стоп ⏹
- **запущена**: завершает задачу (аналог ✅ для запущенной): награда = фактическое время (`minutesSpent` = текущий отрезок `now − start_date`) × `averageCalc / 2`; `start_date=0`, событие-галочка в календаре, при первой фиксации за день — штраф. В задачу (`task_time`) пишется **усреднение**, а не сумма: `ceil( (всё_время_за_сегодня + старое_task_time) / 2 )`, где «всё_время_за_сегодня» = сумма зафиксированных сегментов (`sumExecutedMinutesToday`) + текущий отрезок. Запись в `task_executions` — по текущему отрезку.

### Цвет задачи
Цвет строки задачи — **динамический градиент** от коэффициента задачи (коэффициент считается в `TodoList.vue: coefficient()` как `дней_с_last_execution / (plan_days ? plan_days : repeat_index)`):

| Коэффициент `c` | Цвет строки | Текст | Кнопки |
|---|---|---|---|
| `c ≤ 0` | зелёный `#30f339` | `#34495e` | тот же, что строка |
| `0 < c < 1` | градиент зелёный → синий | `#34495e` / `white` по яркости | `--task-bg` |
| `c = 1` | синий `#424ee8` | `white` | `--task-bg` |
| `1 < c < 100` | градиент синий → красный | `white` (фон тёмный) | `--task-bg` |
| `c ≥ 100` | красный `#f46d6d` | `#34495e` (фон светлый) | `--task-bg` |

- Интерполяция линейная в RGB, формула — `utils/coefficient-color.js` (`hexToRgb`, `lerpRgb`, `luminance`).
- Работает **во всех вкладках**, а не только в «Все».
- Ручной `task_color` из листа и фиксированные CSS-классы `.task.red/.blue/.green/.purple` больше не управляют цветом строки — они остаются как фолбэк для стилей, не связанных с фоном. Inline-стиль `background-color` от `taskStyle()` перекрывает их.
- Цвет текста считается по относительной яркости фона (Rec. 709): светлый фон → `#34495e`, тёмный → `white`.
- Кнопки внутри строки наследуют фон строки через CSS-переменную `--task-bg` (`.task .buttons { background: var(--task-bg, #424ee8) }`).
- Задачи без `last_execution` дают `c = 0` → зелёные.