import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import TodoList from '@/components/TodoList.vue';

// Вкладка «Календарь → Все»:
//  1) сортировка по коэффициенту = дней_с_last_execution / max(repeat_index, plan_days «Nd» из описания) (по убыванию);
//  2) разделительная линия: сверху задачи с коэффициентом > 1, снизу — <= 1.
const mocks = vi.hoisted(() => ({
    makeTaskDone: vi.fn(),
    calcExecutions: vi.fn(),
    sumExecutedMinutesToday: vi.fn(),
    listEvents: vi.fn(),
    addEvent: vi.fn(),
    patchEvent: vi.fn(),
    deleteEvent: vi.fn(),
}));

vi.mock('@/utils/tasks.js', () => ({
    makeTaskDone: mocks.makeTaskDone,
    calcExecutions: mocks.calcExecutions,
    sumExecutedMinutesToday: mocks.sumExecutedMinutesToday,
    setTaskCompleted: vi.fn(),
    setTaskToCalendar: vi.fn(),
    taskDate: vi.fn(() => ''),
    taskSort: vi.fn(() => 0),
}));

vi.mock('@/utils/calendar.js', () => ({
    listEvents: mocks.listEvents,
    addEvent: mocks.addEvent,
    patchEvent: mocks.patchEvent,
    deleteEvent: mocks.deleteEvent,
}));

const DAY = 24 * 60 * 60 * 1000;

function makeTodo(uuid, title, repeatIndex, lastDaysAgo, overrides = {}) {
    return {
        task_uuid: uuid,
        task_title: title,
        task_description: '',
        task_time: 30,
        task_date: Date.now(),
        last_execution: lastDaysAgo == null ? 0 : Date.now() - lastDaysAgo * DAY,
        repeat_index: String(repeatIndex),
        task_sort: '0',
        break_multiplier: 0,
        start_date: 0,
        task_finish_date: 0,
        completed: false,
        money_reward: 0,
        ...overrides,
    };
}

function makeStore(todos) {
    return {
        getters: {
            'todos/getTodos': todos,
            'events/getEvents': [],
            'settings/allCalc': {
                today: 0, week: 0, month: 0, averageCalc: 0, prevAvg: 0, today_points: 0, h24_time: 0,
            },
            'settings/allSettings': [],
        },
        dispatch: vi.fn().mockResolvedValue(undefined),
        commit: vi.fn(),
    };
}

async function flushMicrotasks() {
    for (let i = 0; i < 30; i++) {
        await Promise.resolve();
    }
}

async function mountAll(todos) {
    mocks.listEvents.mockResolvedValue([]);
    mocks.calcExecutions.mockResolvedValue({ today: 0, week: 0, month: 0, averageCalc: 0, prevAvg: 0, today_points: 0, h24_time: 0 });
    const store = makeStore(todos);
    const wrapper = mount(TodoList, {
        props: { filter: 'all' },
        global: {
            mocks: { $store: store },
            stubs: { 'el-radio-group': true, 'el-radio-button': true },
        },
    });
    await flushMicrotasks();
    return wrapper;
}

// порядок заголовков задач в DOM (только строки задач; снимаем префикс "(30)", repeat_index и коэффициент)
const titlesOrder = (wrapper) =>
    wrapper.findAll('.task').map(t => {
        const text = (t.find('.task-description').text() || '').trim();
        const m = text.match(/^\(\d+\)\s+(.+?)\s*\(\d+(\.\d+)?\)\[\d+(\.\d+)?\]$/);
        return m ? m[1] : text;
    });

const indexOfTitle = (wrapper, title) =>
    wrapper.findAll('.task').findIndex(t => t.find('.task-description').text().includes(title));

beforeEach(() => {
    vi.useFakeTimers();
    window.GoogleSheetDB = { expired: () => false, waitGoogle: vi.fn().mockResolvedValue(undefined) };
    vi.clearAllMocks();
    mocks.makeTaskDone.mockResolvedValue({});
    mocks.listEvents.mockResolvedValue([]);
    mocks.sumExecutedMinutesToday.mockResolvedValue(0);
});

afterEach(() => {
    vi.useRealTimers();
    delete window.GoogleSheetDB;
    vi.restoreAllMocks();
});

describe('сортировка и разделительная линия во вкладке «Все» (коэффициент = дней_с_last_execution / (plan_days ? plan_days : repeat_index))', () => {
    it('сортирует по коэффициенту по убыванию', async () => {
        // коэф: А = 2.8/3.38 ≈ 0.83, Б = 4/1 = 4, В = 4/6 ≈ 0.67, Г = 1/0.5 = 2
        const todos = [
            makeTodo('a', 'А', 3.38, 2.8),
            makeTodo('b', 'Б', 1, 4),
            makeTodo('c', 'В', 6, 4),
            makeTodo('d', 'Г', 0.5, 1),
        ];
        const wrapper = await mountAll(todos);
        expect(titlesOrder(wrapper)).toEqual(['Б', 'Г', 'А', 'В']);
    });

    it('линия встает перед первой задачей с коэффициентом <= 1 (сверху — > 1)', async () => {
        // коэф: А = 4/2 = 2, Б = 2/4 = 0.5, В = 2/2 = 1, Г = 3/1 = 3
        const todos = [
            makeTodo('a', 'А', 2, 4),
            makeTodo('b', 'Б', 4, 2),
            makeTodo('c', 'В', 2, 2),
            makeTodo('d', 'Г', 1, 3),
        ];
        const wrapper = await mountAll(todos);

        // порядок: Г(3), А(2), В(1), Б(0.5) — линия перед В (первый коэффициент <= 1)
        expect(titlesOrder(wrapper)).toEqual(['Г', 'А', 'В', 'Б']);
        const separators = wrapper.findAll('.task-separator');
        expect(separators.length).toBe(1);
        const lowIndex = indexOfTitle(wrapper, 'В');
        expect(lowIndex).toBeGreaterThan(0);
        expect(separators[0].element.previousElementSibling).toBe(
            wrapper.findAll('.task')[lowIndex - 1].element
        );
    });

    it('коэффициент ровно 1 — нижняя группа (<= 1)', async () => {
        // коэф: А = 1/2 = 0.5 (снизу), Б = 2/2 = 1 (ровно 1 — снизу), В = 2/0.5 = 4 (сверху)
        const todos = [
            makeTodo('a', 'А', 1, 2),
            makeTodo('b', 'Б', 2, 2),
            makeTodo('c', 'В', 2, 0.5),
        ];
        const wrapper = await mountAll(todos);

        expect(titlesOrder(wrapper)).toEqual(['А', 'Б', 'В']);
        const separators = wrapper.findAll('.task-separator');
        expect(separators.length).toBe(1);
        const lowIndex = indexOfTitle(wrapper, 'Б');
        expect(separators[0].element.previousElementSibling).toBe(
            wrapper.findAll('.task')[lowIndex - 1].element
        );
    });

    it('задача без last_execution (0) имеет коэффициент 0 — нижняя группа', async () => {
        const todos = [
            makeTodo('a', 'А', 2, 1),          // коэф 1/2 = 0.5
            makeTodo('b', 'Б', 0, null),       // last_execution = 0 → коэф 0
            makeTodo('c', 'В', 1, 3),          // коэф 3/1 = 3 (> 1)
        ];
        const wrapper = await mountAll(todos);
        expect(titlesOrder(wrapper)).toEqual(['В', 'А', 'Б']);
        expect(wrapper.findAll('.task-separator').length).toBe(1);
        const lowIndex = indexOfTitle(wrapper, 'А');
        expect(wrapper.findAll('.task-separator')[0].element.previousElementSibling).toBe(
            wrapper.findAll('.task')[lowIndex - 1].element
        );
    });

    it('все задачи с коэффициентом > 1: линии нет', async () => {
        const todos = [
            makeTodo('a', 'А', 1, 4),   // коэф 4/1 = 4
            makeTodo('b', 'Б', 2, 4),   // коэф 4/2 = 2
        ];
        const wrapper = await mountAll(todos);
        expect(wrapper.findAll('.task-separator').length).toBe(0);
    });

    it('все задачи с коэффициентом <= 1: линии нет', async () => {
        const todos = [
            makeTodo('a', 'А', 4, 1),    // коэф 1/4 = 0.25
            makeTodo('b', 'Б', 2, 1),    // коэф 1/2 = 0.5
        ];
        const wrapper = await mountAll(todos);
        expect(wrapper.findAll('.task-separator').length).toBe(0);
    });

    it('«Nd» в описании — plan_days становится знаменателем (вместо repeat_index)', async () => {
        const todos = [
            makeTodo('a', 'А', 0.5, 1, { task_description: '15 минут (составить список практик) 5d' }),
            // план 5d → коэф = 1/5 = 0.2 (<= 1, снизу). Без плана было бы 1/0.5 = 2
            makeTodo('b', 'Б', 0.5, 1),
            // план нет → по repeat_index: 1/0.5 = 2 (> 1, сверху)
        ];
        const wrapper = await mountAll(todos);
        // plan_days (5d) поднял А выше линии: по убыванию Б (2) сверху, А (0.2) снизу
        expect(titlesOrder(wrapper)).toEqual(['Б', 'А']);
        expect(wrapper.findAll('.task-separator').length).toBe(1);
    });

    it('plan_days меньше repeat_index — всё равно считается по plan_days (plan_days ? plan_days : repeat_index)', async () => {
        const todos = [
            makeTodo('a', 'А', 4, 1, { task_description: '1d' }),  // plan_days = 1 → коэф 1/1 = 1.0
            makeTodo('b', 'Б', 2, 1),                              // plan_days нет → по repeat_index: 1/2 = 0.5
            makeTodo('c', 'В', 1, 3),                              // plan_days нет: 3/1 = 3 (> 1, сверху)
        ];
        const wrapper = await mountAll(todos);
        // plan_days (1d) взял на себя знаменатель: А = 1/1 = 1.0 (<=1, снизу), стоит выше Б (0.5)
        expect(titlesOrder(wrapper)).toEqual(['В', 'А', 'Б']);
        const separators = wrapper.findAll('.task-separator');
        expect(separators.length).toBe(1);
        const lowIndex = indexOfTitle(wrapper, 'А');
        expect(separators[0].element.previousElementSibling).toBe(
            wrapper.findAll('.task')[lowIndex - 1].element
        );
    });

    it('в сепараторе выводится количество задач с коэффициентом > 1 и сумма их ориентировочного времени в минутах', async () => {
        // коэф: А = 4/1 = 4, Б = 3/1 = 3, В = 2/1 = 2, Г = 1/1 = 1, Д = 0,5/1 = 0,5
        const todos = [
            makeTodo('a', 'А', 1, 4, { task_time: 70 }),
            makeTodo('b', 'Б', 1, 3, { task_time: 20 }),
            makeTodo('c', 'В', 1, 2, { task_time: 10 }),
            makeTodo('d', 'Г', 1, 1, { task_time: 15 }),
            makeTodo('e', 'Д', 1, 0.5, { task_time: 5 }),
        ];
        const wrapper = await mountAll(todos);
        expect(titlesOrder(wrapper)).toEqual(['А', 'Б', 'В', 'Г', 'Д']);
        const separators = wrapper.findAll('.task-separator');
        expect(separators.length).toBe(1);
        // над линией А, Б, В: 70 + 20 + 10 = 100 минут = 1 ч. 40 мин. (Г и Д под линией не считаются)
        expect(separators[0].find('.coefficient-sum').text().trim()).toBe('∑: 3 (1 ч. 40 мин.)');
    });

    it('в скобках — сумма времени только задач над линией, в формате «ч. мин.»', async () => {
        const todos = [
            makeTodo('a', 'А', 3, 4, { task_time: 30 }), // коэф 4/3 = 1,33 > 1 — над линией
            makeTodo('b', 'Б', 1, 2, { task_time: 45 }), // коэф 2/1 = 2 > 1 — над линией
            makeTodo('c', 'В', 2, 1, { task_time: 20 }), // коэф 0,5 — под линией
        ];
        const wrapper = await mountAll(todos);
        expect(titlesOrder(wrapper)).toEqual(['Б', 'А', 'В']);
        // над линией 30 + 45 = 75 минут = 1 ч. 15 мин. (В под линией не считается)
        expect(wrapper.find('.task-separator .coefficient-sum').text().trim()).toBe('∑: 2 (1 ч. 15 мин.)');
    });

    it('меньше часа — только минуты, ровные часы — без «0 мин.»', async () => {
        const shortTodos = [
            makeTodo('a', 'А', 1, 4, { task_time: 20 }),
            makeTodo('b', 'Б', 1, 3, { task_time: 15 }),
            makeTodo('c', 'В', 1, 0.5, { task_time: 10 }),
        ];
        const w1 = await mountAll(shortTodos);
        expect(w1.find('.task-separator .coefficient-sum').text().trim()).toBe('∑: 2 (35 мин.)');

        const hourTodos = [
            makeTodo('a', 'А', 1, 4, { task_time: 40 }),
            makeTodo('b', 'Б', 1, 3, { task_time: 20 }),
            makeTodo('c', 'В', 1, 0.5, { task_time: 10 }),
        ];
        const w2 = await mountAll(hourTodos);
        expect(w2.find('.task-separator .coefficient-sum').text().trim()).toBe('∑: 2 (1 ч.)');
    });

    it('если все задачи с коэффициентом > 1, линия не рисуется', async () => {
        const todos = [
            makeTodo('a', 'А', 3, 4),
            makeTodo('b', 'Б', 1, 3),
        ];
        const wrapper = await mountAll(todos);
        expect(wrapper.findAll('.task-separator').length).toBe(0);
    });

    it('если все задачи с коэффициентом <= 1, линия не рисуется', async () => {
        const todos = [
            makeTodo('a', 'А', 2, 1), // коэф 0,5
            makeTodo('b', 'Б', 4, 1), // коэф 0,25
        ];
        const wrapper = await mountAll(todos);
        expect(wrapper.findAll('.task-separator').length).toBe(0);
    });

    it('в других фильтрах линия не показывается', async () => {
        mocks.calcExecutions.mockResolvedValue({ today: 0, week: 0, month: 0, averageCalc: 0, prevAvg: 0, today_points: 0, h24_time: 0 });
        const todos = [
            makeTodo('a', 'А', 1.5, 1),
            makeTodo('b', 'Б', 0.5, 1),
        ];
        const store = makeStore(todos);
        const wrapper = mount(TodoList, {
            props: { filter: 'today' },
            global: {
                mocks: { $store: store },
                stubs: { 'el-radio-group': true, 'el-radio-button': true },
            },
        });
        await flushMicrotasks();
        expect(wrapper.findAll('.task-separator').length).toBe(0);
    });
});
