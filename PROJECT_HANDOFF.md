# PROJECT HANDOFF: CryptoSnake Bot

**Проєкт:** Python-бот для автоматизації CryptoSnake на incrypted.com  
**Репозиторій:** github.com/newagno/click  
**Поточна версія:** v3.9.12 (коміт `0b07e23`)  
**Останній результат:** 
- Офіційний рекорд у системі: **79,458 монет** (24 місце в сезоні)
- Історичний пік v3.9.10: **166,245 монет** за 13,733с (~3 год 48 хв, 472 kills, темп 12.11/с)
- Останній марафон v3.9.11: **52,389 монет** за 4295с (темп 12.20/с)
- Останній тестовий запуск v3.9.12: **16,654 монети** за 1438с (темп 11.58/с)  
**Головна мета:** **100% стабільність та виживання (Survivability) протягом 3.5–4.5 годин для гарантованого взяття ТОП-1 СЕЗОНУ (150 000–200 000+ монет)** при безпечному темпі ~12.2 монет/с. Довгостроковий екстремум — 400 000+ монет (локальний марафон на 8.5–9 годин).  
**Головний блокер:** 
- Мережевий блокер (`checkpoint_sequence` desync, що вбив забіг на 166k) успішно виправлено в v3.9.11.
- Поточний критичний блокер: **фізика Hard Evade проти дрібних швидких ботів на масах 1100–1600** (загибель змійки на 40–72 хвилинах від зрізання бічної траєкторії та фліпу ухилення).  
**Потрібно від Claude:** аудит фізики ухилення Hard Evade, усунення зіткнень з дрібними ботами на масах 1100–1600, забезпечення безперервного забігу на 4+ години та оцінка масштабування до 400k.

---

## Структура проєкту

Повна структура файлів проєкту (виключаючи директорії віртуального оточення `.venv`, `venv_new`, `.git`, `__pycache__` та `.pytest_cache`):

| Файл | Розмір (байт) | Дата модифікації | Опис / Призначення |
|---|---|---|---|
| `.github/workflows/daily-claim.yml` | 4,404 | 2026-10-25 12:02:27 | Щоденний збір KEY поінтів у кабінеті Incrypted |
| `.github/workflows/snake.yml` | 4,720 | 2026-10-28 23:02:25 | CI робочий процес для запуску CryptoSnake марафонів |
| `.vscode/settings.json` | 2 | 2026-06-19 08:22:40 | Локальні налаштування редактора VSCode |
| `INTENT.MD` | 18,671 | 2026-10-30 09:47:49 | Архітектурний маніфест, діагностика та дорожня карта |
| `readme.md` | 10,871 | 2026-06-15 11:39:30 | Документація базового Daily Claim бота та обходу Cloudflare |
| `requirements.txt` | 75 | 2026-10-25 09:54:21 | Залежності Python (seleniumbase, requests, dotenv, pytest тощо) |
| `incrypted_cookies.json` | 5,260 | 2026-10-24 16:24:17 | Збережені куки авторизації WordPress / Incrypted |
| `cryptosnake_config.json` | 1,865 | 2026-10-24 16:08:34 | Конфігураційні константи гри |
| `snake_recon_report.json` | 3,161 | 2026-10-24 16:16:08 | Звіт реверс-інжинірингу DOM та API арени |
| `snake_engine_dump.txt` | 248,297 | 2026-10-28 22:51:02 | Дамп клієнтського JS-рушія cryptosnake.min.js |
| `state.json` | 74 | 2026-10-29 15:09:14 | Локальний стан клеймів та черги запуску |
| `docs/superpowers/plans/2026-10-25-snake-hybrid-scoring-plan.md` | 3,879 | 2026-10-25 20:45:33 | План реалізації гібридного набору очок |
| `docs/superpowers/specs/2026-10-25-snake-hybrid-scoring-design.md` | 7,480 | 2026-10-25 20:40:18 | Технічна специфікація радарного скорингу |
| `fix_finish_log.py` | 621 | 2026-10-27 20:13:55 | Допоміжний скрипт нормалізації логів фінішу |
| `fix_ranks.py` | 3,267 | 2026-10-27 09:44:16 | Утиліта парсингу та виправлення лідерборду |
| `src/browser.py` | 16,933 | 2026-10-25 12:59:49 | Модуль ініціалізації браузера UC-mode |
| `src/drag_engine.py` | 4,045 | 2026-06-20 22:49:52 | Емуляція жесту перетягування слайдера |
| `src/main.py` | 10,891 | 2026-10-25 12:01:53 | Головна точка входу для Daily Claim |
| `src/notifier.py` | 656 | 2026-06-14 06:56:23 | Базовий модуль сповіщень у Telegram |
| `src/scheduler.py` | 3,000 | 2026-06-20 22:49:26 | Планувальник запусків за київським часом |
| `src/state_manager.py` | 1,317 | 2026-06-20 22:55:38 | Управління станом сесій та збереження результатів |
| `src/validator.py` | 1,126 | 2026-10-25 12:00:56 | Валідація конфігурації оточення та форматів проксі |
| `src/snake/__init__.py` | 16 | 2026-10-24 15:31:44 | Ініціалізація пакета snake |
| `src/snake/bot.py` | 133,216 | 2026-10-30 10:09:36 | **ГОЛОВНИЙ ФАЙЛ:** JS-радар, Hard Evade, proto перехоплювачі |
| `src/snake/run.py` | 671 | 2026-10-25 11:44:03 | CLI-раннер для запуску бота CryptoSnake |
| `src/snake/notifier.py` | 1,249 | 2026-10-24 16:32:17 | Telegram-сповіщувач для звітів CryptoSnake |
| `src/snake/recon.py` | 22,852 | 2026-10-24 15:53:07 | Інструмент інспектування DOM-структури та гри |
| `src/snake/test_play.py` | 3,173 | 2026-10-24 16:12:37 | Тестовий скрипт верифікації старту гри |
| `src/snake/export_cookies.py` | 1,528 | 2026-10-24 23:28:42 | Експорт сесійних куків з браузера |
| `tests/test_safe_eval.py` | 3,914 | 2026-10-25 19:02:16 | Тести безпечного виконання JS (CDP проти WebDriver) |
| `tests/test_scheduler.py` | 1,548 | 2026-06-20 22:50:46 | Тести логіки планувальника |
| `tests/test_snake_physics.py` | 1,639 | 2026-10-25 21:44:25 | Тести масштабування радіуса та ваг фаз |
| `tests/test_snake_radar.py` | 1,875 | 2026-10-25 22:33:22 | Тести конуса безпеки траєкторії (path_safe) |
| `tests/test_snake_reporting.py` | 5,406 | 2026-10-30 06:24:19 | Тести звітності, дедуплікації та мережевих інваріантів |
| `tests/test_snake_tactics.py` | 3,180 | 2026-10-25 22:42:03 | Тести відштовхування від стін, decay та тригерів boost |
| `tests/test_snake_watchdog.py` | 546 | 2026-10-27 10:00:37 | Тести тайм-ауту сесії (watchdog) |
| `tests/test_state_manager.py` | 1,228 | 2026-06-20 22:55:55 | Тести збереження/завантаження стану |
| `tests/test_validator.py` | 1,792 | 2026-10-25 21:44:58 | Тести валідації пошти та форматування складних проксі |
| `scratch/game_engine/crypto_snake_core.json` | 2,178 | 2026-10-28 22:50:26 | Деобфусковані константи та формули фізики гри |
| `scratch/game_engine/resources.json` | 16,234 | 2026-10-28 22:50:26 | Маніфест графічних та звукових ресурсів рушія |
| `scratch/ai_code.txt` | 4,300 | 2026-10-29 01:12:55 | Витягнутий нативний алгоритм поведінки ботів |
| `scratch/ai_code_formatted.txt` | 3,985 | 2026-10-29 01:13:09 | Відформатований JS-код нативного AI ботів |
| `scratch/analyze_bots.py` | 566 | 2026-10-29 01:13:48 | Скрипт аналізу параметрів ботів |
| `scratch/v393_clean.txt` | 62,382 | 2026-10-29 09:49:02 | Робочий зліпок деобфускованого ядра v3.9.3 |
| `run_local_v3912_record.log` | 306,320 | 2026-10-30 12:46:57 | Лог запуску v3.9.12 (1438с / 16,654 монет) |
| `run_local_v3911_record.log` | 1,074,610 | 2026-10-30 09:25:45 | Лог серії забігів v3.9.11 (3490с / 43.5k; 4295с / 52.4k) |
| `run_local_v3910_marathon.log` | 2,581,276 | 2026-10-30 04:48:45 | **Рекордний марафон v3.9.10:** 13,733с / 166,245 монет |
| `run_local_v398_marathon.log` | 433,466 | 2026-10-29 23:21:24 | Лог марафону v3.9.8 |
| `run_local_v398_record.log` | 854,242 | 2026-10-29 19:32:27 | Лог забігу v3.9.8 (6318с / 75,849 монет) |
| `run_local_v397_record.log` | 842,414 | 2026-10-29 17:24:59 | Лог забігу v3.9.7 (5678с / 70,901 монет) |
| `run_local_14400_v351.log` | 1,100,648 | 2026-10-28 21:59:38 | Лог марафону v3.5.1 (9642с / 95,807 монет) |
| `all_runs.txt` | 2,656,230 | 2026-10-28 09:11:55 | Збірний лог запусків з GitHub Actions |

---

## Ключові файли та кодова база

### 1. `src/snake/bot.py` (2,193 рядки)
Головний мозок та контролер усієї системи.
- **Ініціалізація та обхід детекцій:** Запуск SeleniumBase у режимі `uc=True` (Undetected ChromeDriver) з відключенням фонового тротлінгу таймерів (`--disable-background-timer-throttling`, `--disable-renderer-backgrounding`, `--disable-features=CalculateNativeWinOcclusion`).
- **Стелс-авторизація:** Робота через куки WordPress (запобігає введенню логіна/пароля), динамічне відсікання конфліктних куків `cf_clearance`.
- **Injected JS-Radar (10 FPS / кожні 100мс):**
  - BFS-кластеризація дропів із радіусом 65px (знаходить усю тушу мертвої змії).
  - Raycasting із 4 рівнями глибини та веєрними вусами для завчасного виявлення перешкод.
  - Векторна екстраполяція руху голів ворогів (`appCosRay > -0.30`, випередження 26–54px).
  - Hard Evade (ухилення від зіткнень) із нелінійною вартістю `dangerCost`, штрафами за наближення, анти-фліпом повороту та обмеженням кута розвороту за масою.
  - Turbo Vacuum Boost: активація клавіші `Space` через CDP `Input.dispatchKeyEvent` на багатих кластерах (маса >= 28..110) за умови безпечного коридору (`isPathSafe === true`) та дистанції до ворогів > 225..260px.
- **Мережева імунізація (`CryptoSnakeVerifiedRun`):** Перехоплення `proto.start`, `proto.request`, `proto.send`, `proto.abandon`. Блокування аварійних сигналів `abandon` через `navigator.sendBeacon`, захист від розриву `checkpoint_sequence`, м'який відкат `this.seq = prevSeq` при мережевих лагах, примусове приховування банера `#cs-run-warning`.

### 2. `src/snake/run.py` (23 рядки)
CLI-обгортка для запуску бота з аргументами командного рядка:
- Підтримує передачу кількості забігів (наприклад, `python src/snake/run.py 1`).
- Підтримує прапорець `--headless` (проте для production/Cloudflare суворо використовується GUI).

### 3. `src/snake/notifier.py` (35 рядків)
Сервіс сповіщень у Telegram:
- Завантажує `TG_BOT_TOKEN` та `TG_CHAT_ID` з оточення.
- Відправляє структуровані HTML-звіти про результати раунду, набрані монети, з'їдених змій, ефективність бусту, рейтинг команди NEAR та помилки.

### 4. `.github/workflows/snake.yml` (132 рядки)
GitHub Actions workflow для хмарного виконання:
- Запуск через `workflow_dispatch` (ручний старт з параметрами `runs`, `dry_run`, `max_duration`).
- Тайм-аут джоби: `timeout-minutes: 350` (5.8 годин, близько до стелі GHA в 360 хв).
- Запуск у віртуальному фреймбуфері: `xvfb-run --auto-servernum --server-args="-screen 0 1280x720x16" python src/snake/run.py "$RUNS_COUNT"`.
- Sanity-check резидентських проксі перед запуском.
- Автоматичний комміт оновлених куків `incrypted_cookies.json` у репозиторій після гри.

### 5. `INTENT.MD` (230 рядків)
Детальний документ поточного інженерного стану проєкту:
- Огляд цільового сервісу та рушія `cryptosnake.min.js`.
- Опис вирішеної проблеми мережевої синхронізації (патч v3.9.11).
- Повний розбір фізики загибелі від дрібних змійок на дистанціях 40–72 хв.
- Анатомія 4 ключових дефектів алгоритму Hard Evade.

### 6. `requirements.txt` (7 рядків)
```text
seleniumbase==4.52.4
requests
python-dotenv
pytest
tzdata
pyautogui
```

### 7. Тестовий набір `tests/` (усі 9 файлів, 42 тести — 100% pass)
| Файл тесту | К-сть тестів | Що саме тестує |
|---|---|---|
| `tests/test_safe_eval.py` | 9 | Безпечне виконання JS у CDP та WebDriver режимах (IIFE, stripping return) |
| `tests/test_scheduler.py` | 4 | Логіка добових циклів, кулдаунів та таймзони Києва |
| `tests/test_snake_physics.py` | 3 | Динамічне масштабування avoidRadius та 3-фазні ваги з гістерезисом |
| `tests/test_snake_radar.py` | 6 | Конус безпеки кута перешкоди 30° (`PATH_SAFE_CONE_DEG`) |
| `tests/test_snake_reporting.py` | 7 | Форматування Telegram-звіту, дедуплікація, захист від abandon та інваріанти `bot.py` |
| `tests/test_snake_tactics.py` | 3 | Динамічний відступ від стін арени, формула decay та перевірка guards бусту |
| `tests/test_snake_watchdog.py` | 1 | Пороги watchdog-таймауту для CI (5500с + 60с) та локального запуску (5800с + 60с) |
| `tests/test_state_manager.py` | 3 | Завантаження, створення та збереження JSON стану |
| `tests/test_validator.py` | 6 | Валідація email та парсинг складних форматів проксі з паролями із двокрапками |

---

## Git стан

### Останні 20 комітів
```text
0b07e23 fix(snake): patch v3.9.12 — non-linear dangerCost, eliminate 16deg shallow trap, anti-flip 19.0, and mass-scaled maxTurnRad
9404b43 docs: add comprehensive INTENT.MD for model Argon (architecture, diagnostics & evasion roadmap)
bb4a233 fix(snake): patch v3.9.11 — preserve checkpoint token, rollback seq on timeout, and hide warning via .hidden
fe03d2a fix(snake): patch v3.9.10 — 24s checkpoint timeout and idempotent checkpoint_sequence recovery on retry
51b2baf revert(snake): restore proven v3.9.8 Hard Evade parameters (75849 coins / 6318s)
183a67e fix(snake): patch v3.9.9 — non-linear ray danger cost + eliminate 16deg shallow evade under 140px
4faff5a fix(snake): patch v3.9.8 — cap checkpoint retry window at 33.5s under 60s server TTL
155e3c1 fix(snake): patch v3.9.7 — progressive 18-30s checkpoint timeout + H2 wake-up + soft-timeout immunity
3a6b750 fix(snake): patch v3.9.6 — enemyBearing clearance in evade + cancel prevSign toward enemy + 14x dScore invariant
20f2b1e Update state [skip ci]
6855be2 fix(snake): patch v3.9.5 — 12s checkpoint timeout under 60s server TTL + visibility immunity + CLI args
28fdc38 fix(snake): patch v3.9.4 — block abandon beacons and pagehide triggers causing run_closed
05736f8 fix(snake): patch v3.9.3 — remove harmful 25m nonce interval + guard telemetry from stale death screen DOM
f8b0827 fix(snake): patch v3.9.2 — replace 8s checkpoint timeout with 45s direct post + add NO_PROXY flag
dc9f312 fix(snake): patch v3.9.1 — restore v3.8 full p>=0 radar & repulsion + cap head-hunter at 1350 + safe boost cooldown
47ad3c4 feat(snake): patch v3.9 — head-on immunity p<=2 + bounty hunter + checkpoint retry & nonce refresh
1f92037 fix(snake): patch v3.8 — velocity extrapolation in radar + fix 16deg trap toward blocked target + skin-to-skin repulsion
5731279 fix(snake): patch v3.7 — restore v3.4.1 marathon safety + remove meShielded bug + shallow turn penalty
09a360d Update state [skip ci]
050aba4 fix(snake): patch v3.6.2 — disable background throttling + spawn minK fix + safe tg report on window close
```

### Статус репозиторію (`git status`)
- Поточна гілка: `main` (синхронізована з `origin/main`).
- Незакомічені зміни: лише робоча редакція файлу `INTENT.MD` (уточнення діапазону мети).
- Статистика `git diff HEAD --stat`:
  ```text
  INTENT.MD | 3 ++-
  1 file changed, 2 insertions(+), 1 deletion(-)
  ```

---

## Логи запусків

### Зведена таблиця запусків (Хмара GHA та локальні марафони)

| Джерело / Файл | Версія | Тривалість | Очки (монети) | Kills | Темп (монет/с) | Статус / Обставини фінішу |
|---|---|---|---|---|---|---|
| `run_local_v3912_record.log` | v3.9.12 | 1438с (~24 хв) | 16,654 | 50 | 11.58 | Смерть: `nomatter125` (маса 897, dist ~58px) після фліпу +47° на -47° |
| `run_local_v3912_record.log` (р2) | v3.9.12 | 619с (~10 хв) | 6,262 | 17 | 10.12 | Зупинка: вікно браузера закрито |
| `run_local_v3911_record.log` (р1) | v3.9.11 | 3490с (~58 хв) | 43,506 | 134 | 12.47 | Смерть: `DareMaxtaS` (маса 61, dist ~39px) |
| `run_local_v3911_record.log` (р2) | v3.9.11 | 4295с (~71 хв) | 52,389 | 133 | 12.20 | Смерть: `San_Marino` (маса 83, dist ~45px) |
| `run_local_v3910_marathon.log` | v3.9.10 | **13,733с (~3.8 год)** | **166,245** | **472** | **12.11** | **Анульовано:** `#cs-run-warning` на 13733с через `checkpoint_sequence` |
| `run_local_v398_record.log` | v3.9.8 | 6318с (~1.75 год) | 75,849 | 216 | 12.01 | Смерть від зустрічного бота на масі 1450+ |
| `run_local_v397_record.log` | v3.9.7 | 5678с (~1.57 год) | 70,901 | 207 | 12.49 | Смерть на арені |
| `run_local_14400_v351.log` | v3.5.1 | 9642с (~2.68 год) | 95,807 | 272 | 9.94 | Смерть: `ggwp` (маса 569, dist ~66px) |
| CI Run 40631982343 | v3.4 | 5387с (~90 хв) | 63,443 | 214 | 11.78 | Плановий фініш-маневр у стіну перед лімітом 5400с |

---

### Детальна вибірка з останнього логу (`run_local_v3912_record.log`)

#### 1. Перші 20 рядків (ініціалізація, проходження Cloudflare, авторизація):
```text
[BOT] Проксі не налаштовано — працюємо напряму.
============================================================
[BOT] Запуск інтелектуального бота CryptoSnake
      Цільова команда : NEAR (бонус ×2)
      Режим зору      : Векторний радар рушія + нативне CDP-керування
      Кількість ігор  : 3
      Браузер         : C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe
============================================================
[AUTH] Ініціалізація браузера на домені...
[CF] Очікуємо завантаження сторінки / Turnstile (0s / 40s)...
[CF] Перевірку Cloudflare пройдено (заголовок: 'INCRYPTED - Все о Блокчейн и Криптовалютах')!
[AUTH] Поточний URL: https://incrypted.com/ | Заголовок: 'INCRYPTED - Все о Блокчейн и Криптовалютах'
[AUTH] Інжектуємо куки із файлу incrypted_cookies.json (без cf_clearance)...
[AUTH] Успішно інжектовано 15 куків.
[CF] Перевірку Cloudflare пройдено (заголовок: 'КриптоЗмійка')!
[AUTH] Сесію підтверджено через куки (userId=255654).

[BOT] Сторінка гри https://incrypted.com/cryptosnake/ вже відкрита та верифікована.
[BOT] Стан облікового запису на арені: {'guild': 'near', 'nick': 'newagno', 'userId': 255654}
[BOT] Ін'єкція радарного перехоплювача: OK

========================= РАУНД #1 (Спроба 1/12) =========================
[BOT] Вибираємо команду NEAR...
[BOT] Команду NEAR успішно обрано.
[BOT] Кнопка старту: 'Грати за Полосухіна' (disabled=False). Тиснемо...
```

#### 2. Останні 30 рядків (загибель, телеметрія, закриття сесії):
```text
[BOT] ⚠️ Raycast Evade! Небезпека lv.4 (ворог 72px), різкий маневр вправо на 47° від курсу (маса 1419)
[BOT] ⚠️ Raycast Evade! Небезпека lv.4 (ворог 81px), різкий маневр вправо на 47° від курсу (маса 1440)
[BOT] Арена: 1438с/18000с | Монети: 16654 | З'їдено: 50 | Маса: 1439 | Фаза 3 (avoidR 238) | Boosts: 62 (block B:0/S:2169)
[BOT] ⚠️ Raycast Evade! Небезпека lv.4 (ворог 58px), різкий маневр вліво на 47° від курсу (маса 1438)

[BOT] 💀 СМЕРТЬ ЗМІЙКИ на 1438с/18000с!
      • Фаза: 3 | Маса перед загибеллю: 1438 | Монети: 16654 | Kills: 50
      • Обставини: nomatter125 (маса 897, dist ~58px)
[BOT] Забіг завершено (зіткнення/кінець гри).
[BOT] Забіг #1 тривав 1438 сек.
      Очки: +16654 | З'їдено змій: 50 | Активацій boost: 62 | Raycast ухилень: 558 | isPathSafe блоковано (boost/steering): 0/2170 | coreFx активностей: 246 | Макс. кластер: 1021
      [TELEMETRY] Середня маса: 1457 | Темп: 11.58 монет/с | Kill-монети (миттєві): +3383 | Boost (+/-): 54/8 (net +2774 маси) | Голодувань: 9
[BOT] Очікуємо синхронізацію результату із сервером (6 сек)...
[BOT] Надсилаємо оновлений звіт у Telegram...
[NOTIFIER] Повідомлення в Telegram успішно надіслано!
[BOT] Пауза 5 секунд перед наступним забігом...

========================= РАУНД #2 (Спроба 2/12) =========================
...
[BOT] Забіг #2 тривав 619 сек.
      Очки: +6262 | З'їдено змій: 17 | Активацій boost: 21 | Raycast ухилень: 476 | isPathSafe блоковано (boost/steering): 0/1132 | coreFx активностей: 0 | Макс. кластер: 810
      [TELEMETRY] Середня маса: 1075 | Темп: 10.12 монет/с | Kill-монети (миттєві): +1040 | Boost (+/-): 19/2 (net +996 маси) | Голодувань: 0
[BOT] Очікуємо синхронізацію результату із сервером (6 сек)...
[BOT] ⚠️ Вікно браузера недоступне для зчитування фінальної таблиці (Message: Active window was already closed!). Формуємо звіт із телеметрії раунду.
[BOT] Надсилаємо оновлений звіт у Telegram...
[NOTIFIER] Не вдалося надіслати повідомлення: ... getaddrinfo failed
[BOT] Пауза 5 секунд перед наступним забігом...

========================= РАУНД #3 (Спроба 3/12) =========================
[BOT] Вікно браузера закрите або не відповідає (Message: Active window was already closed!). Зупинка сесії.
[BOT] Усі заплановані забіги сесії успішно виконано!
```

#### 3. Системні критичні маркери:
- **`checkpoint_sequence`:** 0 (повністю усунуто в v3.9.11 / v3.9.12)
- **`#cs-run-warning`:** Не з'являвся (`false`)
- **`bad_checkpoint`:** 0
- **`run_unverified`:** `false`
- **`window.__lastVerifyError`:** `""` (порожній рядок)
- **Помилки сесії:** Лише `Active window was already closed` на раунді #2 через закриття браузера.

#### 4. Частота ухилень `Raycast Evade! Небезпека lv.X` (Розбивка):
- `lv.1` (дальня загроза ~288px): **3**
- `lv.2` (середня загроза ~200px): **465**
- `lv.3` (близька загроза ~120px): **135**
- `lv.4` (критична загроза ~60px): **21**
- **Разом:** **624 активації** на 2,057 сек сумарного часу (~1 активація кожні 3.3 сек).

---

## Поточні параметри

Усі параметри наведено з файлу `src/snake/bot.py` із зазначенням контексту та підсвічуванням констант.

### 1. Watchdog тайм-ауту сесії (`is_session_timeout`)
*Рядки 370–379:*
```python
def is_session_timeout(elapsed: float, is_ci: bool) -> bool:
    """Hard watchdog check for runs (cutoff at limit + 60s buffer for sync/reporting)."""
    # [КОНСТАНТИ]: базовий ліміт CI 5500с (91.6 хв), локально 5800с (96.6 хв)
    base_limit = 5500 if is_ci else 5800
    try:
        env_max = int(os.getenv("MAX_DURATION", "0") or "0")
    except ValueError:
        env_max = 0
    limit = max(base_limit, env_max + 200)
    return elapsed >= (limit + 60)
```

### 2. Радар безпеки променів (`checkRaySafety`)
*Рядки 1436–1507:*
```javascript
var checkRaySafety = function(angle) {
    var maxR = arenaRadius - 1.5 * meR;
    var maxRSq = maxR * maxR;
    // [КОНСТАНТА]: множник швидкості для усунення самоабортів під час Space
    var speedMult = 1.15;
    var rayDists = [
        (meR + 12) * speedMult,
        (2.2 * meR + 25) * speedMult,
        (3.4 * meR + 50) * speedMult,
        (4.6 * meR + 85) * speedMult
    ];
    for (var i = 0; i < rayDists.length; i++) {
        var d = rayDists[i];
        var danger = rayDists.length - i; // 4=впритул, 3=близько, 2=середньо, 1=далеко
        // [КОНСТАНТА]: кутовий розкид (whiskers) на різних дистанціях
        var spread = (i <= 1) ? [-0.42, -0.21, 0, 0.21, 0.42] : ((i === 2) ? [-0.22, 0, 0.22] : [-0.15, 0, 0.15]);
        for (var sIdx = 0; sIdx < spread.length; sIdx++) {
            var a = angle + spread[sIdx];
            var px = hx + Math.cos(a) * d;
            var py = hy + Math.sin(a) * d;
            if (px * px + py * py > maxRSq) return danger;
            // ... сканування тіл змій та екстраполяція голів (leadL 26..54px) ...
        }
    }
    return 0;
};
```

### 3. Мережева імунізація (`CryptoSnakeVerifiedRun` overrides)
*Рядки 734–833:*
```javascript
// 2 спроби по 24с (сумарно 49.5с < 60с TTL сервера) + ідемпотентна обробка checkpoint_sequence на ретраї
proto.request = async function(action, payload) {
    if (action === 'abandon') return { ok: true };
    let lastErr;
    // [КОНСТАНТА]: тайм-аути спроб запиту чекпоінта та фінішу
    const timeouts = (action === 'finish') ? [22000, 28000, 30000] : [24000, 24000];
    for (let attempt = 0; attempt < timeouts.length; attempt++) {
        const controller = new AbortController();
        const tLimit = timeouts[attempt];
        // ... відправка post ...
        // [ІДЕМПОТЕНТНИЙ ЗАХИСТ]:
        if (errCode === 'checkpoint_sequence' && action === 'checkpoint') {
            window.__lastVerifyError = '';
            const committedSeq = Number(payload && payload.seq) || (this.seq + 1);
            const keepCheckpoint = (payload && payload.checkpoint) || this.checkpoint || 'ok';
            return { ok: true, recovered: true, seq: committedSeq, checkpoint: keepCheckpoint };
        }
        window.__lastVerifyError = `${action}#${payload && payload.seq}:${errCode || errStatus || err} (try ${attempt + 1})`;
    }
    throw lastErr;
};

// Захист send: відкат this.seq при подвійному таймауті + приховування #cs-run-warning (.hidden = true)
const origSend = proto.send;
proto.send = async function(action, stats, motion) {
    const prevSeq = this.seq;
    const prevCheckpoint = this.checkpoint;
    try {
        const res = await origSend.call(this, action, stats, motion);
        const warnEl = document.getElementById('cs-run-warning');
        if (warnEl && !warnEl.hidden) { warnEl.hidden = true; warnEl.textContent = ''; }
        return res;
    } catch (err) {
        if (action === 'checkpoint' && !isFatal) {
            // [М'ЯКИЙ ВІДКАТ SEQ]:
            this.seq = prevSeq;
            if (prevCheckpoint) this.checkpoint = prevCheckpoint;
            this.invalid = false;
            const warnEl = document.getElementById('cs-run-warning');
            if (warnEl) { warnEl.hidden = true; warnEl.textContent = ''; }
            return { ok: true, seq: this.seq, checkpoint: this.checkpoint };
        }
        throw err;
    }
};
```

### 4. Умова екстреного зближення (`closeEmergency`) та тригер Hard Evade
*Рядки 1530–1533:*
```javascript
var raycastDanger = Math.max(primaryDanger, headingDanger);
// [КОНСТАНТА]: екстрений стан при ворогах ближче 98px і наявності небезпеки хоча б 1 променя
var closeEmergency = (minEnemyDist < 98 && raycastDanger >= 1);

// Hard Evade v3.9.12: нелінійна шкала dangerCost + елімінація 16° + анти-фліп 19.0
if (primaryDanger >= 2 || headingDanger >= 3 || closeEmergency) {
    // ... активація перебору кандидатних кутів candidateDeltas ...
}
```

### 5. Конфігурація Turbo Vacuum BOOST
*Рядки 1607–1629 та 1776–1815:*
```javascript
// [КОНСТАНТИ ПОРОГІВ BOOST]:
var minMassForBoost = window.__minMassForBoost || 350;
var minClusterForBoost = (meMass >= 1700) ? 110 : ((meMass >= 1100) ? 68 : ((meMass >= 650) ? 42 : 28));
var safeEnemyDistForBoost = Math.max(225, Math.min(260, 185 + meMass * 0.035));
var maxBoostDist = (bestCluster && bestCluster.mass >= 220) ? 180 : 155;
var nearEdgeOk = Boolean(bestCluster && (bestCluster.nearestDist || bestCluster.dist) <= 145);
var clusterAlignCos = bestCluster ? Math.cos(Math.atan2(bestCluster.y - hy, bestCluster.x - hx) - currentHeading) : -1.0;

// Умова активації:
var boostCandidate = Boolean(
    bestCluster &&
    bestCluster.mass >= minClusterForBoost &&
    nearEdgeOk &&
    clusterAlignCos > 0.84 &&
    primaryDanger === 0 && headingDanger === 0 &&
    minEnemyDist > safeEnemyDistForBoost &&
    meMass >= minMassForBoost &&
    bestCluster.dist > 38 && bestCluster.dist <= maxBoostDist &&
    distFromCenter < (safeRadius - 120)
);
var shouldBoost = boostCandidate && isPathSafe;

// [ПАРАМЕТРИ ІМПУЛЬСУ]:
// Максимальна тривалість імпульсу: 0.50 сек
// Кулдаун: 0.75 сек при успішному поглинанні великого кластера, 2.0-3.5 сек у разі збитку
```

### 6. 3-фазний розподіл ваг та компенсація розпаду (Decay)
*Рядки 1395–1420:*
```javascript
// [КОНСТАНТИ ФАЗ З ГІСТЕРЕЗИСОМ]:
var phase = (window.__phase || 1);
if (meMass < 350) phase = 1;
else if (phase === 3 && meMass < 1400) phase = 2;
else if (phase !== 3 && meMass >= 1600) phase = 3;
else if (phase === 1 && meMass >= 400) phase = 2;
window.__phase = phase;

var foodWeight = 1.0;
var clusterWeight = 2.0;
if (phase === 3) {
    // Фаза 3: компенсація розпаду ((mass - 400) * 0.01 mass/s)
    foodWeight = 2.15 + Math.min(0.55, Math.max(0, meMass - 1600) * 0.0007);
    clusterWeight = 3.5;
} else if (phase === 2) {
    foodWeight = 1.30;
    clusterWeight = 2.8;
}

// Двоступеневе гасіння магнітів їжі/кластерів при близьких ворогах:
if (minEnemyDist < 115) {
    foodWeight *= 0.45; clusterWeight *= 0.15;
} else if (minEnemyDist < 170) {
    foodWeight *= 0.72; clusterWeight *= 0.38;
}
```

### 7. Фініш-маневр збереження рекорду
*Рядки 1712–1720:*
```python
# За 15 секунд до кінця марафону скеровуємо змійку в найближчу стіну для гарантованої фіксації рекорду на сервері
if not DRY_RUN and elapsed_run >= (max_duration - 15):
    if not finish_logged_printed:
        print(f"[BOT] 🏁 ФІНІШ МАРАФОНУ ({int(elapsed_run)}с/{max_duration}с): плановий вихід у стіну для збереження рекорду ({score_earned} монет)!")
        finish_logged_printed = True
    # [КОНСТАНТА НАПРЯМКУ]: вектор Math.atan2(y, x) направляє голову строго радіально назовні в периметр арени
    target_angle = safe_eval(sb, """
        var w = window.__activeWorld;
        var me = w && window.__mySnakeId !== undefined ? w.snakes.get(window.__mySnakeId) : null;
        return (me && me.pts) ? Math.atan2(me.pts[1], me.pts[0]) : 0.0;
    """)
```

### 8. Клас `CryptoSnakeVerifiedRun` (хуки прототипу)
*Рядки 714–733:*
```javascript
if (window.CryptoSnakeVerifiedRun && window.CryptoSnakeVerifiedRun.prototype && !window.__verifyHooked) {
    const proto = window.CryptoSnakeVerifiedRun.prototype;
    const origStart = proto.start;
    proto.start = function() {
        window.__activeVerifiedRun = this;
        window.__lastVerifyError = '';
        if (this.onHide) {
            window.removeEventListener('pagehide', this.onHide);
            this.onHide = () => {};
        }
        if (this.options) {
            this.options.onAbandon = () => {};
        }
        return origStart.apply(this, arguments);
    };

    proto.abandon = async function() {
        return { ok: true };
    };
    // ... request і send overrides ...
}
```

---

## Метрики останнього запуску

Порівняльна таблиця метрик за останніми забігами (`run_local_v3912_record.log` проти `run_local_v3911_record.log` та `run_local_v3910_marathon.log`):

| Метрика | Останній забіг (v3.9.12) | Попередній забіг (v3.9.11, Game #2) | Рекордний марафон (v3.9.10) |
|---|---|---|---|
| **Загальна тривалість** | **1,438 сек (23.9 хв)** | 4,295 сек (71.5 хв) | **13,733 сек (228.8 хв / 3.8 год)** |
| **Очки (монети)** | **16,654** | 52,389 | **166,245** |
| **Kills (з'їдено змій)** | **50** | 133 | **472** |
| **Темп набору (монет/сек)** | **11.58 c/s** | 12.20 c/s | **12.11 c/s** |
| **Raycast Evade (lv.1)** | 3 | 6 | 17 |
| **Raycast Evade (lv.2)** | 465 | 1,439 | 3,505 |
| **Raycast Evade (lv.3)** | 135 | 467 | 991 |
| **Raycast Evade (lv.4)** | 21 | 36 | 73 |
| **Всього Raycast ухилень** | **624 (1 кожні 2.3с)** | 1,810 (1 кожні 2.37с) | 5,456 (1 кожні 2.51с) |
| **BOOST ОКУПИВСЯ** | 54 (87.1%) | 153 (94.4%) | 490 (92.1%) |
| **BOOST В МІНУС** | 8 (12.9%) | 9 (5.6%) | 42 (7.9%) |
| **Net приріст маси від Boost** | **+2,774 маси** | +7,941 маси | **+23,314 маси** |
| **Події голодування (Decay loss)** | 9 | 47 | 150 |
| **Смертей змійки** | 1 (`nomatter125`) | 1 (`San_Marino`) | 0 (зупинено варнінгом) |
| **path_safe блокування бусту (Block B)** | 0 | 0 | 0 |
| **path_safe блокування стерінгу (Block S)**| 2,170 тіків | 6,741 тік | 22,072 тіки |
| **Середня маса змійки** | 1,457 | 1,574 | 1,587 |
| **Максимальна зафіксована маса** | 2,268 | 2,819 | 3,123 |
| **Максимальний знайдений кластер** | 1,021 | 1,789 | 2,015 |
| **Значення `window.__lastVerifyError`** | `""` (OK) | `""` (OK) | `checkpoint#1357:checkpoint_sequence` |
| **Банер `#cs-run-warning` активний?** | **false** | **false** | **true (вбив забіг)** |

---

## Історія еволюції

| Версія | Commit | Тривалість | Монети | Tempo | Ключова зміна | Результат |
|---|---|---|---|---|---|---|
| **v3.2** | — | 18с | 42 | 2.3/s | Жорсткий кламп повороту 45° | Регресія: спавн-смерть через нездатність вивернути від стіни/ворога |
| **v3.4** | `CI #4063198` | 5387с | 63,443 | 11.78/s | Додано whiskers radar [-0.15, 0, 0.15] на i=3, стабільний CI run | Офіційний рекорд у CI, плановий фініш-маневр |
| **v3.5.1** | `local` | 9642с | 95,807 | 9.94/s | 3-фазна система ваг, hysteresis, перехід на великі маси | Пройдено 2.6 години, але загинув від несподіваного бота `ggwp` |
| **v3.7** | `5731279` | 1361с | 17,948 | 13.19/s | Виправлено bug `meShielded`, штраф за пологі кути, конус 20° | Високий темп (13.19/s), але зрізаний на 22 хвилині |
| **v3.8** | `1f92037` | ~2500с | ~30,000 | 12.0/s | Векторна екстраполяція голів ворогів, skin-to-skin repulsion | Зниження лобових зіткнень на середніх дистанціях |
| **v3.9.3** | `05736f8` | ~1200с | — | — | Видалено шкідливий фоновий 25-хвилинний `setInterval` для nonce | Стабілізація DOM-телеметрії |
| **v3.9.4** | `28fdc38` | ~2000с | — | — | Блокування маяків `abandon` через `sendBeacon` та подій `pagehide` | Усунено раптові розриви з кодом `run_closed` |
| **v3.9.7** | `155e3c1` | 5678с | 70,901 | 12.49/s | Прогресивний тайм-аут чекпоінтів 18–30с + H2 keepalive wake-up | Успішний забіг на 94 хвилини |
| **v3.9.8** | `4faff5a` | 6318с | 75,849 | 12.01/s | Обмеження сумарного вікна ретраю до 33.5с під 60с TTL сервера | **Офіційний зафіксований рекорд: 75,849 монет (79k з бонусом)** |
| **v3.9.9** | `183a67e` | 52с, 73с | — | — | Нелінійний dangerCost + `maxTurnRad = 1.57` для всіх мас | Регресія: дрібна змійка розверталась на 90° і врізалась у хвіст |
| **v3.9.10** | `fe03d2a` | **13,733с** | **166,245** | **12.11/s** | 2 спроби по 24с + спроба обробки `checkpoint_sequence` | **Топ-1 результат (3.8 год)**, але збитий банером `#cs-run-warning` на 13733с |
| **v3.9.11** | `bb4a233` | 4295с | 52,389 | 12.20/s | М'який відкат `this.seq = prevSeq`, приховування `.hidden = true` | 100% стабільність мережі, але смерть від бота `San_Marino` на 4295с |
| **v3.9.12** | `0b07e23` | 1438с | 16,654 | 11.58/s | Нелінійна `dangerCost` [0, 4.2, 16, 38, 85], anti-flip 19.0, перевірка дуги | Смерть на 1438с від `nomatter125` через різку зміну знаку (+47° на -47°) |

---

## Проблеми та вузькі місця

### 8.1 Відомі блокери (вбивають забіг)

#### Блокер 1: Зіткнення з дрібними швидкими ботами через дефекти Hard Evade
- **Симптом:** Змійка стабільно живе 30–70 хвилин, досягає маси 1200–1600, після чого гине при наближенні дрібного бота (маса 50–150) на дистанції 35–60px.
- **Ймовірна причина у коді (`src/snake/bot.py`, рядки 1530–1598):**
  1. *Асиметрія кінематики:* У рушії `cryptosnake.min.js` дрібні боти рухаються на 40–60% швидше за важку змійку. Бот реагує занадто пізно (`closeEmergency` спрацьовує лише при `minEnemyDist < 98px`).
  2. *Пастка фліпу (Flip Trajectory):* Якщо правий промінь зустрічає перешкоду на дистанції 200px (`dScore = 2`), бот може різко перекинути кермо вліво на 90° (`-1.57 rad`), підставляючи довге тіло прямо під вектор зближення.
  3. *Замок розвороту `__evadeLockUntil`:* При ухиленні виставляється замок на 320–480мс (`window.__evadeLockAngle`). Якщо на першому кадрі було обрано неідеальний кут, змійка летить по ньому майже пів секунди, не реагуючи на зміну траєкторії ворога.
- **Статус:** Не виправлено. Патч v3.9.12 покращив анти-фліп до 19.0 та додав перевірку середини дуги розвороту, проте загинув на 1438с від бота `nomatter125`.
- **Як перевірити:** Локальний запуск на 3+ години. Успіх — стабільне проходження 10,000+ секунд без зіткнень.

#### Блокер 2: `checkpoint_sequence` desync та аварійне припинення сесії
- **Симптом:** У лозі з'являється `🚨 УВАГА: Помічено банер '#cs-run-warning' на 13733с (помилка: checkpoint#1357:checkpoint_sequence (try 1))`, бот перериває сесію, результат не верифікується сервером.
- **Причина у коді (`src/snake/bot.py`, рядки 768–833):** Мережевий таймаут клієнта обриває сокет, але сервер успішно записує чекпоінт у базу. На наступній спробі сервер повертає помилку `checkpoint_sequence` (seq вже використано). Клієнтський код гри сприймав це як збій і робив `this.invalid = true`.
- **Статус:** **ВИПРАВЛЕНО в патчі v3.9.11.** Реалізовано ідемпотентне повернення збереженого токена, м'який відкат `this.seq = prevSeq` та приховування `#cs-run-warning`. У логах v3.9.11 та v3.9.12 помилок верифікації немає.

#### Блокер 3: Аварійні маяки `abandon` та закриття сесії (`run_closed`)
- **Симптом:** Сервер відхиляє подальші чекпоінти з кодом `run_closed`.
- **Причина:** Браузер надсилав сигнал `abandon` при мінімізації або події `pagehide`.
- **Статус:** **ВИПРАВЛЕНО в v3.9.4 / v3.9.11.** `sendBeacon` заблокований, `proto.abandon` повертає `{ ok: true }`, `document.hidden` заморожено у `false`.

---

### 8.2 Відомі вузькі місця (знижують темп, але не вбивають)

#### Вузьке місце 1: Надмірна кількість розворотів Raycast Evade
- **Метрика:** 5,456 ухилень за 13,733с у v3.9.10 (1 розворот кожні 2.51с) та 1,810 ухилень за 4,295с у v3.9.11.
- **Вплив на темп:** Кожне ухилення відхиляє змійку на 30°–65° від курсу до їжі/кластера. Втрачається до 18–22% ефективного часу поступального руху.
- **Поточна стратегія:** Шкала нелінійних штрафів `dangerWeights = [0.0, 4.2, 16.0, 38.0, 85.0]`, щоб далекі перешкоди (dScore=1 на 288px) не викликали паніки.
- **Гіпотези покращення:** Звуження або динамічне відсікання whiskers на далеких дистанціях, врахування відносного вектора швидкості (ігнорувати тих, хто віддаляється).

#### Вузьке місце 2: Масивне голодування на високій масі (Decay penalty)
- **Метрика:** Рушій списує `(mass - 400) * 0.01` маси щосекунди. При масі 2000 змійка втрачає 16 маси/сек. У марафоні v3.9.10 зафіксовано **150 епізодів голодування** (втрата понад 100 маси за 10 секунд).
- **Вплив на темп:** Змійка "всихає" з 2500 до 1400 під час переходу між скупченнями монет, що безпосередньо обмежує середню швидкість збору очок на рівні 12.1–12.5 монет/с.
- **Поточна стратегія:** Фаза 3 збільшує вагу їжі до 2.15–2.70 та кластерів до 3.5.
- **Гіпотези покращення:** Довгострокове планування маршруту (Look-ahead BFS) та агресивніший коридорний буст між кластерами, щоб скоротити час переходу через "пустелі".

#### Вузьке місце 3: Блокування траєкторії до кластера (`path_safe_steering_blocked`)
- **Метрика:** 22,072 тіки блокування стерінгу у v3.9.10 та 11,487 у v3.9.11.
- **Вплив на темп:** Коли на промені до жирного кластера є будь-який ворог на відстані до 360px у конусі ±20°, тяга до кластера повністю вимикається або гаситься у 4 рази. Змійка залишає м'ясо і повертається збирати поодинокі монети.
- **Гіпотези покращення:** Огинання перешкоди по дотичній (Tangent avoidance) замість повної відмови від кластера.

---

### 8.3 Перевірені гіпотези (НЕ ПОВТОРЮВАТИ ПОМИЛОК)

1. **v3.2: Жорсткий кламп кута розвороту 45° (`clampedDiff <= 0.78 rad`)**  
   *Результат:* Регресія. Змійка загинула на 18-й секунді після спавну, оскільки не могла розвернутися від зустрічної змійки на близькій відстані. **Не обмежувати розворот на близьких дистанціях (<50px)!**
2. **Хибний діагноз v3.4.1 (смерть на 5387с):**  
   *Результат:* Загибель на 5387 секунді була викликана штатним фініш-маневром за 15 секунд до ліміту 5400с (`elapsed_run >= max_duration - 15`), який навмисно скеровує змійку в зовнішню стіну для фіксації результату на сервері. Це не баг `checkRaySafety` і не підлягає "виправленню".
3. **v3.9.3: Фоновий `setInterval` для оновлення nonce на 25-й хвилині:**  
   *Результат:* Регресія. Викликав паралельні конкуруючі HTTP-запити в контексті сторінки, що ламало чергу `proto.request` і призводило до помилок чекпоінтів. Видалено.
4. **v3.9.9: Агресивний `maxTurnRad = 1.57` (90°) без урахування маси:**  
   *Результат:* Регресія. Дрібні змійки на старті (`mass < 250`) занадто різко ламали кут і миттєво гинули на 52с і 73с. Поворот зобов'язаний бути пропорційним масі та дистанції.

---

### 8.4 Що НЕ ПЕРЕВІРЕНО (Потребує уваги Claude)

1. **Тривалість сесії Cloudflare / WordPress:** Чи здатні куки та сесійні токени жити понад 4–6 годин без примусового рефрешу сторінки?
2. **Витік пам'яті (Memory Leak) у Chrome / Brave:** Скільки пам'яті споживає WebGL-контекст Canvas і рушій гри при безперервній роботі протягом 6 годин (21 600 секунд)?
3. **Алгоритм кінематики ботів у `crypto_snake_core.json`:** У нативному коді виявлено стани `aggro: Math.random() < 0.35`, `spin`, `cruise`. Чи можна прогнозувати поведінку бота за його поточним станом `ai`?
4. **Огинання перешкод (Tangent Steering / Vector Fields):** Чи замінить плавне обтікання ворогів дискретний масив `candidateDeltas`?

---

## Ціль та обмеження

### Головна мета
- **Пріоритет №1 (Тактична мета):** **150 000 – 200 000+ монет за ОДИН забіг** з 100% серверною верифікацією для гарантованого взяття **АБСОЛЮТНОГО ТОП-1 СЕЗОНУ**.
- **Пріоритет №2 (Стратегічний екстремум):** **400 000+ монет** (безстроковий локальний марафон на домашньому ПК).

### Реальний баланс: Стабільність проти Швидкості
- **Спроба штучно підняти темп до 20+ монет/с — помилковий шлях:** 
  1. На масі > 1600 рушій забирає `(маса - 400) * 0.01` маси щосекунди (при масі 2000 втрата складає 16 mass/s).
  2. Спавнрейт монет та ботів на карті обмежений рушієм гри.
  3. Агресивний буст та форсоване полювання на голови ворогів призводять до різких маневрів та моментальної загибелі об дрібних швидких ботів.
- **Вся історія успіху проєкту доводить:** Результат робиться **не прискоренням, а живучістю (survivability)**.
  - v3.9.10 набрав **166 245 монет** на спокійному темпі **12.11 монет/с** просто тому, що прожив 13 733 секунди (~3.8 години).
  - Поточний рекорд сезону лідерборду становить **~136 162 монети**. Тобто забіг на 166k уже перевершував весь сезон!
- **Висновок:** Ціль полягає не в прискоренні темпу, а в **забезпеченні безперервного виживання на дистанції 3.5–4.5 години** без зіткнень.

### Математика виживання (Survival Math)

При поточному безпечному, вивіреному темпі **12.1 – 12.5 монет/с**:

| Тривалість забігу | Темп | Монети (NEAR ×2) | Досягнення в сезоні | Де виконується |
|---|---|---|---|---|
| **1.5 години (5 400 с)** | 12.2 /s | **~66 000** | Офіційний baseline (Топ-30) | GHA / Local |
| **2.5 години (9 000 с)** | 12.2 /s | **~110 000** | Впевнений Топ-5 сезону | GHA / Local |
| **3.5 години (12 600 с)** | 12.2 /s | **~153 000** | 🏆 **НОВИЙ РЕКОРД СЕЗОНУ (ТОП-1)** | GHA / Local |
| **4.5 години (16 200 с)** | 12.2 /s | **~197 000** | 🏆 **Абсолютний недосяжний рекорд** | GHA / Local |
| **5.5 годин (19 800 с)** | 12.2 /s | **~241 000** | Межа ліміту GitHub Actions (6h) | GHA |
| **8.5–9.0 годин (32 000 с)**| 12.5 /s | **400 000+** | **Гіпотетичний Grand Slam** | Тільки Local PC |

### Обмеження середовища
- **GitHub Actions:** Жорсткий ліміт однієї джоби — **6 годин (360 хв = 21 600 с)**.
  - У межах GHA без форсування темпу реалістично взяти **до 240 000 монет**, чого більш ніж достатньо для першого місця в сезоні.
- **Локальний запуск (Local PC Runner):**
  - Не має обмеження в 6 годин. Єдині обмеження: стабільність WebSocket/сесії, пам'ять Chrome та виживання змійки.

---

## ЗАПИТ ДО CLAUDE

Ти — senior AI/automation engineer. Прочитай весь контекст вище. Дай професійний аудит:

### 1. Діагностика (найважливіше)
- Які **реальні** блокери вбивають забіг? (посилання на рядки коду)
- Чому бот масою 1200–1600 систематично розбивається об дрібних ворогів масою 50–100 на 40–70 хв?
- Чи є приховані проблеми в алгоритмі ухилення Hard Evade, яких автор не бачить?

### 2. Пріоритезований план стабілізації та виживання
- Що робити НЕГАЙНО (усунення дефектів Hard Evade: фліпи на 90°, зрізання дуги розвороту, замок `__evadeLockAngle`)
- Етап 1 (Milestone: 2.5 години / 110k монет — стабільний топ-5)
- Етап 2 (Milestone: 3.5–4.5 години / 150k–200k монет — взяття абсолютного ТОП-1 сезону)
- Етап 3 (Milestone: масштабування до локального марафону на 8+ годин / 400k)

### 3. Ризики та fallback
- Головні системні ризики (CF session lifetime, GHA timeout, memory leak у Canvas/Chrome)
- План B, якщо виникне непереборне обмеження тривалості веб-сесії
- Що перевірити ПЕРШИМ, щоб не витрачати час на хибний шлях

### 4. Код-рев'ю найкритичніших місць
- `checkRaySafety` (правильна геометрія та кути променів?)
- `candidateDeltas` та вартість `cost` у Hard Evade (чому обираються кути, які підставляють бік змійки?)
- `proto.send`/`proto.request` (чи надійна імунізація та м'який відкат `this.seq`?)
- Фініш-маневр (чи завжди фіксує рекорд?)

### 5. Що б ти зробив інакше (якби писав з нуля)
- Архітектурні рішення, які варто змінити (наприклад: Vector Field / Potential Fields замість дискретних кутів)
- Технічні борги, які варто закрити

### 6. Оцінка реальності тривалого марафону
- Наскільки реально тримати змійку живою 4–5 годин на арені?
- Чи реальний локальний марафон на 400k (8.5–9 годин) без примусового форсування швидкості?

Формат відповіді: технічний, з посиланнями на рядки коду, без води. Як код-рев'ю від staff-інженера.

