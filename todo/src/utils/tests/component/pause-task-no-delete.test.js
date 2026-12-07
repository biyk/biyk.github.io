import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import TodoList from '@/components/TodoList.vue';

const mocks = vi.hoisted(() => ({
    makeTaskDone: vi.fn(),
    calcExecutions: vi.fn(),
    sumExecutedMinutesToday: vi.fn(),
    listEvents: vi.fn(),
    addEvent: vi.fn(),
    updateEvent: vi.fn(),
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
    updateEvent: mocks.updateEvent,
    deleteEvent: mocks.deleteEvent,
}));

function makeTodo(overrides = {}) {
    return {
        task_uuid: 'uuid-pause-test',
        task_title: 'Тестовая задача',
        task_description: 'описание',
        task_time: 30,
        task_date: Date.now(),
        last_execution: Date.now(),
        repeat_index: '1',
        task_sort: '0',
        break_multiplier: 0,
        start_date: 0,
        task_finish_date: 0,
        completed: false,
        money_reward: 10,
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
    for (let i = 0; i < 30; i++) await Promise.resolve();
}

async function mountList(todos) {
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
    return { wrapper, store };
}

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

describe('пауза не удаляет и не перезаписывает старые события календаря', () => {
    it('плановое событие (без colorId) превращается в галочку, второго блока не появляется', async () => {
        const todo = makeTodo({ start_date: Date.now() - 5 * 60000, task_finish_date: 0 });
        const { wrapper } = await mountList([todo]);

        // В календаре только план задачи — ещё не отмеченное событие (цвета 7 нет)
        mocks.listEvents.mockResolvedValue([
            { id: 'plan1', summary: 'План задачи', description: todo.task_uuid },
        ]);

        await wrapper.vm.pauseTask(todo);
        await wrapper.vm.$nextTick();

        // план переиспользуется: тот же id, заголовок плана сохранён, цвет — галочка
        expect(mocks.updateEvent).toHaveBeenCalledTimes(1);
        const updated = mocks.updateEvent.mock.calls[0][0];
        expect(updated.id).toBe('plan1');
        expect(updated.summary).toBe('План задачи');
        expect(updated.colorId).toBe('7');
        expect(updated.description).toBe(todo.task_uuid);

        // второго события рядом с планом не создаётся и ничего не удаляется
        expect(mocks.addEvent).not.toHaveBeenCalled();
        expect(mocks.deleteEvent).not.toHaveBeenCalled();
    });

    it('план превращается в галочку, а следующий отрезок пишется отдельным событием', async () => {
        const todo = makeTodo({ start_date: Date.now() - 5 * 60000, task_finish_date: 0 });
        const { wrapper } = await mountList([todo]);

        mocks.listEvents.mockResolvedValue([
            { id: 'plan1', summary: 'План задачи', description: todo.task_uuid },
        ]);
        await wrapper.vm.pauseTask(todo);
        vi.advanceTimersByTime(600);
        await flushMicrotasks();

        // первый отрезок уже стал галочкой (colorId=7) → второй пишем отдельно
        mocks.listEvents.mockResolvedValue([
            { id: 'plan1', summary: 'План задачи', description: todo.task_uuid, colorId: '7' },
        ]);
        await wrapper.vm.pauseTask({ ...todo, start_date: Date.now() - 3 * 60000 });
        await wrapper.vm.$nextTick();

        expect(mocks.updateEvent).toHaveBeenCalledTimes(1);
        expect(mocks.addEvent).toHaveBeenCalledTimes(1);
        expect(mocks.deleteEvent).not.toHaveBeenCalled();
    });

    it('пауза при уже существующем событии добавляет новое, а старое оставляет как есть', async () => {
        const todo = makeTodo({ start_date: Date.now() - 5 * 60000, task_finish_date: 0 });
        const { wrapper } = await mountList([todo]);

        // В календаре уже лежит событие предыдущей паузы
        mocks.listEvents.mockResolvedValue([
            { id: 'ev1', summary: todo.task_title, description: todo.task_uuid, colorId: '7' },
        ]);

        await wrapper.vm.pauseTask(todo);
        await wrapper.vm.$nextTick();

        // Старое событие не удаляется и не перезаписывается
        expect(mocks.deleteEvent).not.toHaveBeenCalled();
        expect(mocks.updateEvent).not.toHaveBeenCalled();

        // Новый отрезок пишется отдельным событием
        expect(mocks.addEvent).toHaveBeenCalledTimes(1);
    });

    it('две паузы подряд → два отдельных события, ни одно не удалено', async () => {
        const todo = makeTodo({ start_date: Date.now() - 5 * 60000, task_finish_date: 0 });
        const { wrapper } = await mountList([todo]);

        mocks.listEvents.mockResolvedValue([]);

        await wrapper.vm.pauseTask(todo);
        vi.advanceTimersByTime(600);
        await flushMicrotasks();

        mocks.listEvents.mockResolvedValue([
            { id: 'ev1', summary: todo.task_title, description: todo.task_uuid, colorId: '7' },
        ]);

        await wrapper.vm.pauseTask({ ...todo, start_date: Date.now() - 3 * 60000 });
        await wrapper.vm.$nextTick();

        expect(mocks.addEvent).toHaveBeenCalledTimes(2);
        expect(mocks.deleteEvent).not.toHaveBeenCalled();
        expect(mocks.updateEvent).not.toHaveBeenCalled();
    });

    it('первая фиксация за день штрафует задачу (break_multiplier/repeat_index/task_sort)', async () => {
        const todo = makeTodo({ start_date: Date.now() - 5 * 60000, task_finish_date: 0 });
        const { wrapper } = await mountList([todo]);

        // сегодня событий по задаче ещё нет
        mocks.listEvents.mockResolvedValue([]);

        await wrapper.vm.pauseTask(todo);
        vi.advanceTimersByTime(300);
        await flushMicrotasks();

        expect(mocks.makeTaskDone).toHaveBeenCalledTimes(1);
        const passed = mocks.makeTaskDone.mock.calls[0][0];
        expect(Number(passed.break_multiplier)).toBe(1);
        expect(Number(passed.repeat_index)).toBeCloseTo(0.9, 5);
        expect(Number(passed.task_sort)).toBeCloseTo(-0.02, 5);
    });

    it('повторная пауза (событие уже есть) не штрафует задачу повторно', async () => {
        const todo = makeTodo({ start_date: Date.now() - 5 * 60000, task_finish_date: 0 });
        const { wrapper } = await mountList([todo]);

        mocks.listEvents.mockResolvedValue([
            { id: 'ev1', summary: todo.task_title, description: todo.task_uuid, colorId: '7' },
        ]);

        await wrapper.vm.pauseTask(todo);
        vi.advanceTimersByTime(300);
        await flushMicrotasks();

        expect(mocks.makeTaskDone).toHaveBeenCalledTimes(1);
        const passed = mocks.makeTaskDone.mock.calls[0][0];
        expect(Number(passed.break_multiplier)).toBe(0);
        expect(Number(passed.repeat_index)).toBeCloseTo(1, 5);
        expect(Number(passed.task_sort)).toBeCloseTo(0, 5);
    });
});
