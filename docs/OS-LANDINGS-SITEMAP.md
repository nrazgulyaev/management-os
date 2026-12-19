# Arconique OS: система платформ и лендинги (os.arconique.com)

Черновик для согласования, 2026-12-19. Сайт arconique.com (виллы и инвестиции) этот документ **не затрагивает**.

**Решения основателя:**
- Домен: **os.arconique.com**.
- Главная кнопка: **«Book a demo»**, вторая: **«Start 14-day free trial»**.
- Рынок: **международный**.
- Цифры и кейсы: **пока оставляем текущие**.

---

## 1. Карта системы

```
Arconique OS  (бренд софта, os.arconique.com)
│
├── Management OS ─── для управляющих компаний вилл
│     ├── Owner portal ........ кабинет владельца виллы
│     ├── Field app ........... приложение персонала (уборка, задачи, склад)
│     ├── Guest app (/stay) ... страница гостя: заезд, гид, сервисы
│     └── Direct booking (/book) прямое бронирование без OTA
│
├── Development OS ── для девелоперов и строительных компаний
│     ├── Investor portal ..... доля, ВСЕ затраты на стройку, документы, выплаты
│     ├── Buyer portal ........ покупатель: платежи по графику, стройка, документы
│     └── Vendor portal ....... подрядчик/поставщик: заказы, счета
│
├── Bundle (Management + Development)
│     └── Villa handover ...... готовая вилла одной кнопкой из стройки в управление
│
└── Platform OS ─── внутренняя админка Arconique IT (на сайте НЕ показываем)
```

**Принцип продажи.** Продаём 2 продукта и пакет. Порталы не продаются отдельно, они входят в свой продукт. На сайте у каждого портала своя страница, потому что это сильный аргумент: «ваши владельцы и инвесторы получают свой кабинет».

---

## 2. Структура сайта os.arconique.com

| # | Страница | Адрес | Сейчас в коде |
|---|---|---|---|
| 1 | Главная Arconique OS | `/` | есть (`(public)/page.tsx`), переделать |
| 2 | Management OS | `/products/management-os` | есть (`/products/management-os`), переделать |
| 3 | Development OS | `/products/development-os` | есть (`/products/development-os`), переделать |
| 4 | Investor portal | `/products/development-os/investor-portal` | частично (`/investor-reporting`) |
| 5 | Buyer portal | `/products/development-os/buyer-portal` | нет |
| 6 | Owner portal | `/products/management-os/owner-portal` | есть (`/owner-portal`) |
| 7 | Guest app + Direct booking | `/products/management-os/guest-experience` | есть (`/guest-experience`) |
| 8 | Field app (персонал) | `/products/management-os/field-app` | частично (`/operations`) |
| 9 | Bundle: строим и управляем | `/bundle` | нет |
| 10 | AI в Arconique OS | `/ai` | нет (есть блоки внутри лендингов) |
| 11 | Pricing | `/pricing` | есть, обновить вид |
| 12 | Book a demo | `/demo` | нет (есть `/contact`) |
| 13 | Free trial (регистрация) | `/signup` | есть |
| 14 | Security & data | `/security` | нет |
| 15 | Customers / case studies | `/customers` | есть (`/case-studies`), цифры пока прежние |
| 16 | Contact, Legal | `/contact`, `/legal/*` | есть |

Старые адреса (`/products/...`, `/owner-portal` и т. д.) перенаправляются на новые (301).

---

## 3. Страницы по блокам

Стиль везде одинаковый:
- тёплый светлый фон, один плотный гротеск;
- двухцветные заголовки (серая строка + чёрная);
- **живые экраны наших дашбордов поверх природных фото**;
- цветные карточки [1] [2] [3];
- таблица сравнения;
- спокойный блок контакта.

Тексты на сайте на английском.

### 3.1 Главная (`/`)
1. **Шапка:** логотип Arconique OS, меню (Management OS · Development OS · Portals ▾ · Pricing · Customers), кнопки «Log in» и **«Book a demo»**.
2. **Первый экран:**
   - заголовок «Build villas. Sell them. Run them. / One operating system»;
   - кнопки «Book a demo» и «Start free trial»;
   - большое фото, поверх парят 2 окна: дашборд Management и кабинет продаж Development.
3. **Строка «Built by an operator»:** мы сами строим и управляем виллами на этом софте. Это главный аргумент доверия.
4. **Выбор продукта**, две большие карточки:
   - «I manage villas» → Management OS;
   - «I develop projects» → Development OS.

   В каждой мини-скриншот, 3 пункта и кнопка.
5. **Цикл [1] Build → [2] Sell → [3] Run**: три цветные карточки с виджетами (стройка %, график платежей, загрузка). Внизу подпись «Villa handover in one click».
6. **Порталы для ваших людей**: 6 карточек (owner, investor, buyer, guest, staff, vendor) с мини-экранами телефона и кабинета.
7. **AI**: «Ask anything about your portfolio», пример вопроса и ответа поверх дашборда.
8. **Безопасность**: разделение компаний, роли, шифрование ключей → ссылка на /security.
9. **Отзывы и кейсы** (пока текущие).
10. **Цены коротко**: три колонки «от $79 / $149 / $199» → /pricing.
11. **Финальный блок:** «Book a 30-minute demo», плюс триал.
12. **Подвал:** продукты, порталы, компания, юридические страницы.

### 3.2 Management OS (`/management-os`)
1. **Первый экран:**
   - «Every villa, booking and payout / in one place»;
   - Book a demo и Start trial;
   - дашборд (выручка, загрузка, заезды) поверх фото виллы.
2. **Боль → решение**: «Spreadsheets, WhatsApp and five tools» против «one system». Таблица сравнения с подсвеченной колонкой.
3. **Строка «Today across your villas»**: живая лента (заезд, уборка готова, выписка отправлена, выплата).
4. **Модули**, каждый отдельным блоком «текст + экран»:
   - **Bookings & calendar**: шахматка, прямые брони, правила цен, сезоны;
   - **Channels**: OTA-аккаунты. **Синхронизация Airbnb/Booking помечается «coming soon»**, пока она не настоящая;
   - **Housekeeping & turnovers**: смены, чек-листы, время заезда и выезда, Field app;
   - **Maintenance & tasks**: заявки, подрядчики, закупки, склад;
   - **Guests**: гостевой путь, приложение гостя, консьерж-сервисы, AI для гостей;
   - **Owners**: доли, выписки, выплаты, кабинет владельца;
   - **Finance**: платежи, комиссии, payroll, налоговые отчёты (с локализацией по стране);
   - **Team**: роли (villa manager, housekeeper, security, concierge, booking manager), свой логин у каждого.
5. **Owner portal**, отдельный яркий блок: экран кабинета, «owners see bookings, statements and payouts» → страница портала.
6. **AI-ассистент**: отчёты, дайджесты, вопросы по портфелю.
7. **Внедрение за 4 шага**: компания → виллы → команда → роли (так устроен Guided Setup).
8. **Интеграции**: что работает сейчас, а что «coming soon» (честно).
9. **Цены Management**: 4 тарифа и лимиты по виллам и пользователям.
10. **FAQ.**
11. **Финальный блок: демо.**

### 3.3 Development OS (`/development-os`)
1. **Первый экран:**
   - «From land to handover / every cost, sale and investor in one place»;
   - тёмный кабинет продаж (сумма контрактов, карта юнитов) поверх фото стройки.
2. **Жизненный цикл проекта**, шкала: Land & permits → Design & BOQ → Construction → Sales → Handover.
3. **Модули**, блоки «текст + экран»:
   - **Projects & land**: проекты, разрешения, документы, чертежи;
   - **Budget & BOQ**: смета, фактические затраты, обязательства, cash-flow прогноз;
   - **Construction**: график, отчёты с площадки, QA/QC, безопасность, подрядчики, склад;
   - **Sales CRM**: лиды → брони → контракты; правила цен; карта юнитов;
   - **Payments & collections**: графики платежей (например 30/40/25/5), рассрочки, просрочки;
   - **Investors**: доли, вызовы капитала, распределения, отчёты → страница портала;
   - **Agents & marketing**: агенты, комиссии, WhatsApp-воронка.
4. **Investor portal**, главный блок продаж: «Your investors see every cost until completion», экран таблицы затрат и долей.
5. **Buyer portal**: покупатель видит платежи, стройку и документы.
6. **Handover в Management OS**: связка с пакетом.
7. **Сравнение**: «Excel + accountant + WhatsApp» против Development OS.
8. **Цены Development** и **FAQ**.
9. **Финальный блок: демо.**

### 3.4 Investor portal (`/products/development-os/investor-portal`)
1. **Первый экран:** «Give investors the transparency they ask for», экран портала (стоимость доли, кольцо стройки).
2. **Что видит инвестор**, 6 карточек:
   - вложенный капитал;
   - **все затраты по статьям** (бюджет и факт, документы);
   - ход стройки с фото;
   - вызовы капитала;
   - распределения;
   - документы и отчёты.
3. **Совместное владение**: доли в непроданных юнитах и доля в выручке от продаж.
4. **Вход по ссылке**: инвестор получает приглашение и задаёт пароль, без сложной регистрации.
5. **Что видит девелопер**: управление доступом, запросы инвесторов.
6. **Финальный блок:** «Part of Development OS» → цены, демо.

### 3.5 Owner portal, Guest app, Field app, Buyer portal
Одинаковая схема на 5–6 блоков: первый экран с экраном портала → «что видит пользователь» (карточки) → как приглашаем → что видит компания → «входит в Management/Development OS» → демо.

**Guest app и Field app** показываем на макетах телефонов.

### 3.6 Bundle (`/bundle`)
1. «Build it, sell it, run it — without switching systems».
2. Цикл с передачей виллы (handover): что переносится автоматически.
3. Цена пакета и сравнение с покупкой двух продуктов по отдельности.
4. Демо.

### 3.7 Pricing (`/pricing`)
- Три вкладки: Management / Development / Bundle. Переключатель «месяц / год».
- 4 тарифа, текущие цены из `src/lib/marketing/pricing-tiers.ts`:

  | Продукт | Starter | Pro | Scale | Enterprise |
  |---|---|---|---|---|
  | Management | $79 | $199 | $499 | Custom |
  | Development | $149 | $349 | $799 | Custom |
  | Bundle | $199 | $499 | $1,199 | Custom |

- Таблица сравнения тарифов и FAQ (триал, оплата, отключение после 7 дней без оплаты, перенос данных).

### 3.8 Book a demo (`/demo`)
Короткая форма:
- имя, компания, сколько вилл или проектов, страна;
- выбор продукта;
- выбор времени.

Справа «что покажем за 30 минут». Если хочешь сам — ссылка на триал.

### 3.9 Security (`/security`)
Разделение данных компаний, роли и права, вход с MFA, шифрование ключей интеграций, журнал действий, резервные копии. Писать **только то, что реально есть в коде**.

---

## 4. Правила честности
- **Не обещать то, чего нет:**
  - синхронизация с Airbnb и Booking: сейчас симуляция;
  - онлайн-оплата картой: отложена;
  - электронная подпись и KYC: нет.

  Всё это помечаем «Coming soon».
- Цифры и кейсы пока прежние (решение основателя 2026-12-19). Позже заменим на реальные цифры Arconique Management и Construction.

## 5. Порядок работ (после согласования)
1. Дизайн-концепт на холсте: главная, Management OS, Development OS, Investor portal.
2. Код по шагам, каждый шаг отдельным PR:
   1. новый домен и редиректы, дизайн-система лендингов (токены, карточки, кнопки, экраны-витрины);
   2. главная;
   3. Management OS;
   4. Development OS + Investor portal;
   5. остальные порталы, Bundle, Pricing, Demo, Security.
3. Основатель: DNS os.arconique.com в Vercel, затем проверка.


---

## 6. Что сделано в коде (2026-12-19)

**Адреса.** Страницы продуктов живут под `/products/...`. Короткие адреса `/management-os` и `/development-os` заняты: `/development-os` — это само приложение Development OS.

**Где лежит код.**
- Все страницы сайта: `src/app/(os-site)/`.
- Дизайн-система: `src/app/(os-site)/os-site.css` и `src/components/os-site/`.
- Фото: `public/os/`. Это рендеры и фото проектов Arconique из репозитория arconique.com.

**Заявки «Book a demo» и «Contact»** сохраняются в таблицу `os_demo_requests` (миграция 0205). Их видно в Platform OS → **Demo requests**.

**Шаги для основателя:**
1. До слияния PR: `git pull` и `npm run db:migrate` (миграция 0205).
2. Vercel → Domains: добавить `os.arconique.com`. В Cloudflare или у регистратора — CNAME на Vercel.
3. Когда домен заработает: Vercel → Environment Variables → `NEXT_PUBLIC_OS_HOST=os.arconique.com` → Redeploy.

   Без этой переменной ссылки между доменами ведут на subscription.arconique.com. Сам сайт при этом работает на обоих доменах.
