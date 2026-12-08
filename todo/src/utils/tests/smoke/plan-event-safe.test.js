import { beforeAll, afterAll, test, expect } from 'vitest'
import { spawn } from 'node:child_process'
import { fileURLToPath, URL } from 'node:url'
import { chromium } from 'playwright'

// Smoke-тест «ничего не пропадает из календаря».
// Задача «тест» уже стоит в календаре плановым событием — экземпляром ежедневной
// серии (как «глобальные» задачи: зарядка, завтрак, зубы). Прогоняем все способы
// фиксации — пауза ⏸, стоп ⏹, галочка ✅ — и проверяем, что приложение:
//   * НИЧЕГО не удаляет (events.delete = 0),
//   * НЕ делает полную замену ресурса (events.update = 0, только patch),
//   * сохраняет плановое событие с тем же id и его recurrence (серия не рвётся).

const PORT = 4175
const BASE_URL = `http://localhost:${PORT}/`
const srcDir = fileURLToPath(new URL('../../../', import.meta.url))

const SMOKE_INIT = `
    const now = Date.now();
    const today = new Date();
    const at = (h, m) => new Date(today.getFullYear(), today.getMonth(), today.getDate(), h, m, 0, 0).toISOString();

    const TASKS_HEADER = ['task_title','task_time','task_description','task_uuid','task_sort','task_color','start_date','task_date','repeat_index','repeat_days_of_week','repeat_mode','date_mode','money_reward','break_multiplier','task_finish_date','number_of_executions','excludes','task_before','task_after','last_execution'];
    const EXEC_HEADER = ['execution_id','execution_date','execution_time','gained_gold','task_title','task_id','task_date'];

    window.__smoke = {
        sheets: {
            'test-id::real_life_tasks': {
                header: TASKS_HEADER,
                rows: [[
                    'тест',                // task_title
                    '30',                  // task_time
                    'smoke: план не должен пропадать', // task_description
                    'test-uuid-plan',      // task_uuid
                    '98.28',               // task_sort
                    '0',                   // task_color
                    '0',                   // start_date
                    String(now),           // task_date
                    '1',                   // repeat_index
                    '0',                   // repeat_days_of_week
                    '0',                   // repeat_mode
                    '1',                   // date_mode
                    '0',                   // money_reward
                    '0',                   // break_multiplier
                    '0',                   // task_finish_date
                    '0',                   // number_of_executions
                    '', '', '',            // excludes, task_before, task_after
                    String(now)            // last_execution
                ]]
            },
            'test-id::real_life_hero': {
                header: ['code', 'value'],
                rows: [['hero_money', '100']]
            },
            'test-id::task_executions': {
                header: EXEC_HEADER,
                rows: []
            },
        },
        // плановое событие «глобальной» задачи: экземпляр ежедневной серии
        events: [{
            id: 'plan-test_20261208T100000Z',
            summary: 'тест (план)',
            description: 'test-uuid-plan',
            recurringEventId: 'plan-test',
            recurrence: ['RRULE:FREQ=DAILY'],
            status: 'confirmed',
            start: { dateTime: at(10, 0), timeZone: 'Europe/Samara' },
            end: { dateTime: at(10, 30), timeZone: 'Europe/Samara' },
        }],
        counts: { values_get: 0, values_append: 0, values_update: 0, events_list: 0, events_insert: 0, events_update: 0, events_patch: 0, events_delete: 0 },
    };

    const tableValues = (spreadsheetId, list) => {
        const s = window.__smoke.sheets[spreadsheetId + '::' + list];
        return s ? [s.header, ...s.rows] : [];
    };

    window.GoogleSheetDB = new (class {
        async waitGoogle() {}
        expired() { return false; }
        async fetchSheetValues({ spreadsheetId, range }) {
            window.__smoke.counts.values_get++;
            return tableValues(spreadsheetId, String(range).split('!')[0]);
        }
    })();

    window.gapi = {
        client: {
            sheets: {
                spreadsheets: {
                    async get() { return { result: { sheets: [] } }; },
                    async batchUpdate() { return { result: { replies: [] } }; },
                    async create() { return { result: { spreadsheetId: 'test-id' } }; },
                    values: {
                        async get({ spreadsheetId, range }) {
                            window.__smoke.counts.values_get++;
                            const list = String(range).split('!')[0];
                            return { result: { values: tableValues(spreadsheetId, list) } };
                        },
                        async append({ spreadsheetId, range, resource }) {
                            window.__smoke.counts.values_append++;
                            const list = String(range).split('!')[0];
                            const s = window.__smoke.sheets[spreadsheetId + '::' + list];
                            if (s && resource && resource.values) s.rows.push(...resource.values);
                            return { result: { updates: { updatedRows: resource.values.length } } };
                        },
                        async update({ spreadsheetId, range, resource }) {
                            window.__smoke.counts.values_update++;
                            const parts = String(range).split('!');
                            const rowNum = parseInt(parts[1].replace(/\\D+/g, ''), 10);
                            const s = window.__smoke.sheets[spreadsheetId + '::' + parts[0]];
                            if (s && resource && resource.values && resource.values[0]) {
                                s.rows[rowNum - 2] = resource.values[0];
                            }
                            return { result: { updatedRows: 1 } };
                        }
                    }
                }
            },
            calendar: {
                events: {
                    async list() {
                        window.__smoke.counts.events_list++;
                        return { result: { items: window.__smoke.events } };
                    },
                    async insert({ resource }) {
                        window.__smoke.counts.events_insert++;
                        const ev = Object.assign({}, resource, {
                            id: 'smoke-event-' + window.__smoke.counts.events_insert,
                            status: 'confirmed'
                        });
                        window.__smoke.events.push(ev);
                        return { result: ev };
                    },
                    // полная замена ресурса — так делать нельзя, счётчик для проверки
                    async update({ eventId, resource }) {
                        window.__smoke.counts.events_update++;
                        const i = window.__smoke.events.findIndex(e => e.id === eventId);
                        if (i !== -1) window.__smoke.events[i] = Object.assign({}, resource, { id: eventId });
                        return { result: {} };
                    },
                    // частичная правка: не присланные поля остаются как были
                    async patch({ eventId, resource }) {
                        window.__smoke.counts.events_patch++;
                        const i = window.__smoke.events.findIndex(e => e.id === eventId);
                        if (i !== -1) window.__smoke.events[i] = Object.assign({}, window.__smoke.events[i], resource, { id: eventId });
                        return { result: window.__smoke.events[i] || {} };
                    },
                    async delete({ eventId }) {
                        window.__smoke.counts.events_delete++;
                        const i = window.__smoke.events.findIndex(e => e.id === eventId);
                        if (i !== -1) window.__smoke.events.splice(i, 1);
                        return { result: {} };
                    }
                }
            }
        }
    };

    localStorage.setItem('todo-settings', JSON.stringify([
        { code: 'spreadsheetId', value: 'test-id' }
    ]));
`

let server = null
let browser = null

function waitForServer(url, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve, reject) => {
        const tick = async () => {
            try {
                const res = await fetch(url);
                if (res.ok) return resolve();
            } catch { /* сервер ещё не поднялся */ }
            if (Date.now() > deadline) return reject(new Error(`preview server не поднялся за ${timeoutMs}мс: ${url}`));
            setTimeout(tick, 300);
        };
        tick();
    });
}

const snapshot = (page) => page.evaluate(() => {
    const plan = window.__smoke.events.find(e => e.id === 'plan-test_20261208T100000Z');
    return {
        counts: { ...window.__smoke.counts },
        events: window.__smoke.events.map(e => ({ id: e.id, colorId: e.colorId, summary: e.summary, recurrence: e.recurrence })),
        planExists: !!plan,
        planColor: plan ? plan.colorId : null,
        planRecurrence: plan ? plan.recurrence : null,
        executions: window.__smoke.sheets['test-id::task_executions'].rows.length,
    };
});

beforeAll(async () => {
    server = spawn(process.execPath, [
        fileURLToPath(new URL('../../../node_modules/vite/bin/vite.js', import.meta.url)),
        'preview', '--port', String(PORT), '--strictPort'
    ], { cwd: srcDir, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    server.stdout.on('data', (d) => (log += d));
    server.stderr.on('data', (d) => (log += d));
    server.on('exit', (code) => { if (code && code !== 0) console.error('preview exit', code, log); });
    await waitForServer(BASE_URL);
});

afterAll(async () => {
    if (browser) await browser.close();
    if (server) server.kill();
});

test('задача «тест»: пауза, стоп и галочка не удаляют и не перезаписывают план в календаре', async () => {
    browser = await chromium.launch();
    const page = await browser.newPage();

    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.addInitScript(SMOKE_INIT);
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(4000);

    const row = page.locator('.task', { hasText: 'тест' }).first();
    await row.waitFor({ state: 'visible', timeout: 10000 });

    const before = await snapshot(page);
    expect(before.planExists).toBe(true);
    expect(before.events.length).toBe(1);

    // ── Вариант 1: пауза (▶️ → ⏸) ────────────────────────────────────────────
    await row.locator('.start').click();
    await page.waitForTimeout(1200);
    await row.locator('.pause').waitFor({ state: 'visible', timeout: 10000 });
    await row.locator('.pause').click();
    await page.waitForTimeout(5000);

    let snap = await snapshot(page);
    expect(snap.counts.events_delete, 'удаление событий при паузе').toBe(0);
    expect(snap.counts.events_update, 'полная замена ресурса при паузе').toBe(0);
    expect(snap.counts.events_patch, 'правка плана при паузе').toBeGreaterThanOrEqual(1);
    expect(snap.planExists, 'плановое событие после паузы').toBe(true);
    expect(snap.planColor, 'план превратился в галочку').toBe('7');
    expect(snap.planRecurrence, 'правило повторения серии сохранилось').toEqual(['RRULE:FREQ=DAILY']);

    // ── Вариант 2: стоп (▶️ → ⏹) ─────────────────────────────────────────────
    await row.locator('.start').click();
    await page.waitForTimeout(1200);
    await row.locator('.done button').waitFor({ state: 'visible', timeout: 10000 });
    await row.locator('.done button').click();
    await page.waitForTimeout(5000);

    snap = await snapshot(page);
    expect(snap.counts.events_delete, 'удаление событий при стопе').toBe(0);
    expect(snap.counts.events_update, 'полная замена ресурса при стопе').toBe(0);
    expect(snap.planExists, 'плановое событие после стопа').toBe(true);
    expect(snap.planRecurrence, 'серия цела после стопа').toEqual(['RRULE:FREQ=DAILY']);

    // ── Вариант 3: галочка ✅ ────────────────────────────────────────────────
    // после стопа задача уехала на завтра и из вкладки «Календарь» пропала —
    // переключаемся на «Все», чтобы отметить её ещё раз
    await page.locator('.el-radio-group .el-radio-button', { hasText: 'Все' }).click();
    const doneRow = page.locator('.task', { hasText: 'тест' }).first();
    await doneRow.waitFor({ state: 'visible', timeout: 10000 });

    const doneBefore = snap.events.length;
    await doneRow.locator('.done').first().click();
    await page.waitForTimeout(5000);

    snap = await snapshot(page);
    expect(snap.counts.events_delete, 'удаление событий при галочке').toBe(0);
    expect(snap.counts.events_update, 'полная замена ресурса при галочке').toBe(0);
    expect(snap.planExists, 'плановое событие после галочки').toBe(true);
    expect(snap.events.length, 'отрезки добавляются, а не затирают друг друга').toBeGreaterThan(doneBefore);
    expect(snap.executions, 'выполнения записываются').toBeGreaterThan(0);

    expect(pageErrors, `pageerror:\n${pageErrors.join('\n')}`).toEqual([]);
    const jsErrors = consoleErrors.filter((e) => /(?:ReferenceError|TypeError|SyntaxError|is not defined|before initialization)/i.test(e));
    expect(jsErrors, `console errors:\n${jsErrors.join('\n')}`).toEqual([]);
}, 180000);
