import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Маркер паузы в makeTaskDone.
//
// Регрессия (почему «пауза работает как стоп»): pauseTask ставил маркер
// task_finish_date=1 отдельной записью в setTimeout(600), а makeTaskDone
// (таймер 300мс, но из-за getFreshTaskRow запись летит только через 1–3 сек)
// писал СТРОКУ целиком с task_finish_date=0 — и затирал маркер паузы.
// В итоговой строке БД оставалось 0 → задача выглядела как после ⏹.
//
// Лечение: маркер паузы пишется ТОЙ ЖЕ записью makeTaskDone (options.paused),
// порядок записей больше не имеет значения.

let mockTables = {};
vi.mock('../../../../../dnd/static/js/db/google.js', () => ({
    GoogleSheetDB: class { async waitGoogle() {} },
    Table: class {
        constructor(options = {}) { this.list = options.list; this.spreadsheetId = options.spreadsheetId; }
        async getAll() { return mockTables[this.list] || []; }
        async addRow() {}
        async addRows() {}
        async updateRowByCode() {}
        async getColumns() {}
    },
    ORM: class { getFormated(x) { return x; } },
}));

import { makeTaskDone } from '@/utils/tasks.js';

function makeTask(overrides = {}) {
    const now = Date.now();
    return {
        task_uuid: 'u1',
        task_title: 'Задача X',
        task_time: 30,
        minutesSpent: 30,
        repeat_index: '0',
        repeat_mode: '0',
        task_sort: '0',
        break_multiplier: 0,
        task_date: now,
        last_execution: now,
        start_date: 0,
        task_finish_date: 0,
        number_of_executions: 0,
        money_reward: 0,
        completed: true,
        ...overrides,
    };
}

function makeStore({ dispatch, calc = { averageCalc: 1 }, hero = { hero_money: 100 }, settings } ) {
    return {
        getters: {
            'settings/allSettings': settings ?? [{ code: 'spreadsheetId', value: 'sid' }],
            'settings/allCalc': calc,
            'hero/getHero': hero,
        },
        dispatch,
    };
}

const lastCall = (dispatch, name) => dispatch.mock.calls.filter(([n]) => n === name).at(-1)?.[1];

beforeEach(() => {
    mockTables = {};
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('window', { GoogleSheetDB: { waitGoogle: vi.fn().mockResolvedValue(undefined) } });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('makeTaskDone: маркер паузы task_finish_date=1 в той же записи', () => {
    it('options.paused → запись несёт task_finish_date=1 и start_date=0, серия сохраняется (счётчик растёт, награда начислена)', async () => {
        const now = Date.now();
        mockTables = {
            real_life_tasks: [
                {
                    task_uuid: 'u1', task_title: 'Задача X', task_time: '30',
                    task_sort: '0',
                    number_of_executions: '0',
                    last_execution: String(now),
                    date_mode: '1',
                    repeat_mode: '0',
                    repeat_days_of_week: '0',
                    break_multiplier: '0',
                },
            ],
            real_life_hero: [ { code: 'hero_money', value: '100' } ],
        };

        const dispatch = vi.fn().mockResolvedValue(undefined);
        const store = makeStore({ dispatch, hero: { hero_money: 100 } });
        const task = makeTask({ start_date: now - 30 * 60000 });

        await makeTaskDone(task, store, { paused: true });

        const upd = lastCall(dispatch, 'todos/updateTodo');
        expect(upd.task_finish_date).toBe(1);   // маркер паузы, а не 0 (как при стопе)
        expect(upd.start_date).toBe(0);          // таймер остановлен
        expect(upd.last_execution).toBe(String(now)); // пауза НЕ сдвигает дату последнего выполнения
        expect(upd.number_of_executions).toBe(1); // серия не теряется

        const hero = lastCall(dispatch, 'hero/updateHero');
        // награда = 30 * avg(1) / 2 * date_mode(1) = 15; база = свежее 100
        expect(Math.abs(parseFloat(hero.hero_money) - 115)).toBeLessThan(0.001);
    });

    it('без options.paused (стоп / ✅) → маркер не пишется: task_finish_date=0', async () => {
        const now = Date.now();
        mockTables = {
            real_life_tasks: [
                {
                    task_uuid: 'u1', task_title: 'Задача X', task_time: '30',
                    task_sort: '0',
                    number_of_executions: '0',
                    last_execution: String(now),
                    date_mode: '1',
                    repeat_mode: '0',
                    repeat_days_of_week: '0',
                    break_multiplier: '0',
                },
            ],
            real_life_hero: [ { code: 'hero_money', value: '100' } ],
        };

        const dispatch = vi.fn().mockResolvedValue(undefined);
        const store = makeStore({ dispatch, hero: { hero_money: 100 } });
        const task = makeTask({ start_date: now - 30 * 60000 });

        await makeTaskDone(task, store);

        const upd = lastCall(dispatch, 'todos/updateTodo');
        expect(upd.task_finish_date).toBe(0);
        expect(upd.start_date).toBe(0);
        expect(upd.number_of_executions).toBe(1);
    });
});
