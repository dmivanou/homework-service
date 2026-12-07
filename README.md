# Proveryay

A PWA for teachers that grades tests and short answers automatically. A teacher creates an assignment and shares a link; students answer without signing up; the server scores each attempt right away, and the teacher follows results and progress.

- Assignments with multiple-choice questions or short answers, 1 or 2 points per question, extra accepted wordings for short answers
- Import of a "task + answer key" PDF pair with review and editing before publishing
- Configurable number of attempts, safe retakes with protection against duplicate network submissions
- Student list, full attempt history and a progress chart
- Invite-only teacher accounts, email and password sign-in
- Installable on phone or desktop as a PWA

Stack: React, TypeScript, Cloudflare Workers and D1, Drizzle ORM. Tests use the Node.js test runner and cover attempt limits, partial work, PDF import regressions, rendered HTML and mobile UI.

Built by Dzmitry Ivanou (QA engineer) with AI coding agents under my design, review and testing. The original Russian README follows.

---

# Проверяй

PWA для автоматической проверки тестов и коротких ответов. Преподаватель создаёт задание и делится уникальной ссылкой; ученики отвечают без регистрации; сервер сразу выставляет итог, а преподаватель только отслеживает результаты.

## Возможности

- первый зарегистрированный преподаватель становится владельцем;
- владелец создаёт одноразовые приглашения для других преподавателей;
- защищённый вход по email и паролю;
- задания с тестами или короткими ответами;
- импорт пары PDF «задание + ключи»: известные шаблоны `ARTICLES`, `A1-A4`, `QUESTIONS`, `PREPOSITIONS DE` и универсальный режим для нумерованных вопросов;
- проверка и редактирование распознанных вопросов перед публикацией;
- вопросы стоимостью 1 или 2 балла;
- памятка перед тестом: текст, PDF и изображения;
- уникальная публичная ссылка на каждое задание;
- настраиваемое число попыток: 1, 2, 3 или без ограничений;
- безопасная пересдача с отдельным номером каждой попытки и защитой от повторной сетевой отправки;
- синхронизация ответов через Cloudflare D1;
- общее рабочее пространство: все преподаватели видят задания и результаты друг друга;
- полностью автоматическая серверная оценка без ручной очереди;
- дополнительные допустимые формулировки для коротких ответов;
- список учеников, карточка с полной историей и график динамики по последним результатам;
- установка на телефон или компьютер как PWA.

## Локальный запуск

Требуется Node.js 22.13 или новее.

```bash
npm install
npm run db:migrate:local
npm run dev
```

Для локальной регистрации добавьте в игнорируемый Git-файл `.dev.vars` строку `AUTH_PEPPER=<случайный секрет длиной не менее 32 символов>`. Приложение откроется на `http://localhost:3000`.

## Проверка

```bash
npm test
```

## Публикация в Cloudflare

После авторизации Wrangler создайте D1 `proveryai-db` и приватный KV namespace для материалов, укажите их ID в `wrangler.jsonc`, создайте секрет `AUTH_PEPPER`, затем выполните:

```bash
openssl rand -hex 32 | npx wrangler secret put AUTH_PEPPER --name proveryai-homework
npm run db:migrate:remote
npm run deploy:cloudflare
```

Секрет нельзя сохранять в Git. Первый аккаунт необходимо создавать уже на опубликованном домене: он становится администратором приложения и может приглашать других преподавателей. Все приглашённые преподаватели работают с общей базой заданий, учеников и результатов; поле автора при этом сохраняется.

Исходные PDF с вопросами и ключами обрабатываются в браузере и на сервер не загружаются. Отдельно прикреплённые памятки хранятся в приватном KV и выдаются только через проверяющие маршруты приложения. PDF без текстового слоя сначала требуют OCR.

Если для задания установлен лимит попыток, ученик обязан вводить один постоянный код. Код объединяет результаты одного ученика между заданиями; без кода история строится по нормализованному имени и может быть менее точной. Публичная ссылка не заменяет авторизацию ученика, поэтому код защищает от случайных повторов, но не от намеренной подмены личности.

## Структура данных

Схема находится в `db/schema.ts`, SQL-миграции — в `drizzle/`. Основные сущности: преподаватели, приглашения, сессии, задания, материалы, вопросы, отправленные работы и ответы. Правила для дальнейшей разработки находятся в `AGENTS.md`, а карта рабочих сценариев — в `SKILLS.md`.
