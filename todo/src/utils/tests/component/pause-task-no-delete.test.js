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

describe('pauseTask не удаляет старое событие', () => {
    it('пауза запущенной задачи не вызывает deleteEvent', async () => {
        const todo = makeTodo({ start_date: Date.now(), task_finish_date: 0 });
        const { wrapper } = await mountList([todo]);

        // Имитируем существующее событие в календаре
        mocks.listEvents.mockResolvedValue([
            { id: 'ev1', summary: todo.task_title, description: todo.task_uuid, colorId: '1' },
        ]);

        await wrapper.vm.pauseTask(todo);
        await wrapper.vm.$nextTick();

        // Убеждаемся, что deleteEvent не вызывается
        expect(mocks.deleteEvent).not.toHaveBeenCalled();

        // Убеждаемся, что updateEvent вызывается для обновления существующего события
        expect(mocks.updateEvent).toHaveBeenCalledTimes(1);

        // Проверяем, что addEvent не вызывается
        expect(mocks.addEvent).not.toHaveBeenCalled();
    });
});
