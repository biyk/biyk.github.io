import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Конфликт-контроль в makeTaskDone:
//  - перед записью задачи читаем СВЕЖИЙ ряд real_life_tasks из БД;
//  - если за время сессии другой клиент обновил строку
//    (number_of_executions / last_execution расходятся с локальной копией),
//    пересобираем изменение поверх свежих данных, а не затираем чужие правки;
//  - перед начислением монет читаем СВЕЖИЙ hero_money и прибавляем награду к нему,
//    а не к устаревшему значению из локального store.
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

const TASKS_HEADER = ['task_title','task_time','task_description','task_uuid','task_sort','task_color','start_date','task_date','repeat_index','repeat_days_of_week','repeat_mode','date_mode','money_reward','break_multiplier','task_finish_date','number_of_executions','excludes','task_before','task_after','last_execution'];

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

describe('makeTaskDone: не затирает параллельные правки БД', () => {
    it('при конфликте пересобирает запись на свежей строке: чужое поле сохраняется, счётчик растёт от свежего', async () => {
        const now = Date.now();
        mockTables = {
            real_life_tasks: [
                {
                    task_uuid: 'u1', task_title: 'Задача X', task_time: '30',
                    task_sort: '99',                       // изменено другим клиентом
                    number_of_executions: '5',              // свежий счётчик
                    last_execution: String(now + 5000),     // свежая последняя дата
                    date_mode: '1',
                    repeat_mode: '0',
                    repeat_days_of_week: '0',
                    break_multiplier: '0',
                },
            ],
            real_life_hero: [ { code: 'hero_money', value: '500' } ], // свежее, локально только 100
        };

        const dispatch = vi.fn().mockResolvedValue(undefined);
        const store = makeStore({ dispatch, hero: { hero_money: 100 } });
        // локальная копия устарела: у нас task_sort '0', счётчик 0, last_execution = now
        const task = makeTask({ task_sort: '0', number_of_executions: 0, last_execution: now, money_reward: 0 });

        await makeTaskDone(task, store);

        const upd = lastCall(dispatch, 'todos/updateTodo');
        expect(upd.task_sort).toBe('99');              // чужая правка НЕ затёрта
        expect(upd.number_of_executions).toBe(6);      // 5 (свежее) + 1, а не 0 + 1
        expect(typeof upd.last_execution).toBe('number'); // completion ставит «сейчас»

        const hero = lastCall(dispatch, 'hero/updateHero');
        // награда = 30 * avg(1) / 2 * date_mode(1) = 15; база = свежее 500, а не локальное 100
        expect(Math.abs(parseFloat(hero.hero_money) - 515)).toBeLessThan(0.001);
    });

    it('без конфликта оставляет локальные значения и не дублирует правки', async () => {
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
        const task = makeTask({ number_of_executions: 0, last_execution: now });

        await makeTaskDone(task, store);

        const upd = lastCall(dispatch, 'todos/updateTodo');
        expect(upd.task_sort).toBe('0');
        expect(upd.number_of_executions).toBe(1);
        const hero = lastCall(dispatch, 'hero/updateHero');
        expect(Math.abs(parseFloat(hero.hero_money) - 115)).toBeLessThan(0.001);
    });

    it('без spreadsheetId деградирует на локальные данные (старое поведение)', async () => {
        mockTables = {};
        const dispatch = vi.fn().mockResolvedValue(undefined);
        const store = makeStore({ dispatch, settings: [], hero: { hero_money: 100 } });
        const task = makeTask({ number_of_executions: 0 });

        await makeTaskDone(task, store);

        const upd = lastCall(dispatch, 'todos/updateTodo');
        expect(upd.number_of_executions).toBe(1);
        const hero = lastCall(dispatch, 'hero/updateHero');
        // награда = 30 * 1 / 2 = 15; база = локальное 100 (свежее не читается без таблицы)
        expect(Math.abs(parseFloat(hero.hero_money) - 115)).toBeLessThan(0.001);
    });
});

// TASKS_HEADER подчёркивает, что свежие строки в БД имеют ровно этот набор колонок
console.log('TASKS_HEADER check length', TASKS_HEADER.length);
