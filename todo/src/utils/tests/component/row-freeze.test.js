import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { reactive, nextTick } from 'vue';
import TodoList from '@/components/TodoList.vue';

// Заморозка раскладки: после действия пользователя (клик / скролл / авторизация)
// строки не должны удаляться и переставляться FREEZE_MS, иначе следующий клик
// попадает по чужой задаче. Стили (completed и т.п.) при этом обновляются сразу.

const mocks = vi.hoisted(() => ({
    makeTaskDone: vi.fn(),
    calcExecutions: vi.fn(),
    sumExecutedMinutesToday: vi.fn(),
    listEvents: vi.fn(),
    addEvent: vi.fn(),
    updateEvent: vi.fn(),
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
    // порядок задаём самим полем __order — иначе сортировка зависит от дат
    taskSort: vi.fn((t) => Number(t.__order || 0)),
}));

vi.mock('@/utils/calendar.js', () => ({
    listEvents: mocks.listEvents,
    addEvent: mocks.addEvent,
    updateEvent: mocks.updateEvent,
    patchEvent: mocks.patchEvent,
    deleteEvent: mocks.deleteEvent,
}));

const FREEZE_MS = 5000;

function makeTodo(uuid, order, overrides = {}) {
    return {
        task_uuid: uuid,
        task_title: `Задача ${uuid}`,
        task_description: 'описание',
        task_time: 30,
        task_date: Date.now(),
        last_execution: Date.now(),
        repeat_index: '1',
        task_sort: String(order),
        break_multiplier: 0,
        start_date: 0,
        task_finish_date: 0,
        completed: false,
        money_reward: 10,
        __order: order,
        ...overrides,
    };
}

function makeStore(todos, events = []) {
    return {
        getters: {
            'todos/getTodos': todos,
            'events/getEvents': events,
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

async function mountList(filter = 'today') {
    mocks.listEvents.mockResolvedValue([]);
    mocks.calcExecutions.mockResolvedValue({ today: 0, week: 0, month: 0, averageCalc: 0, prevAvg: 0, today_points: 0, h24_time: 0 });

    const todos = reactive([makeTodo('a', 1), makeTodo('b', 2), makeTodo('c', 3)]);
    const events = reactive([]);
    const store = makeStore(todos, events);

    const wrapper = mount(TodoList, {
        props: { filter },
        global: {
            mocks: { $store: store },
            stubs: { 'el-radio-group': true, 'el-radio-button': true },
        },
    });
    await flushMicrotasks();
    await nextTick();
    return { wrapper, todos, events, store };
}

// порядок строк, который реально уходит в DOM
const rowUuids = (wrapper) => wrapper.vm.getSortedTodos.map(t => t.task_uuid);
const rowCount = (wrapper) => wrapper.findAll('li.task').length;

const userClick = async () => {
    window.dispatchEvent(new Event('pointerdown'));
    await nextTick();
};

// курсор поехал по списку (mousemove приходит десятками в секунду)
const userMouseMove = async () => {
    window.dispatchEvent(new Event('mousemove'));
    await nextTick();
};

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

describe('заморозка раскладки после действий пользователя', () => {
    it('после клика строки не удаляются и не переставляются 5 секунд', async () => {
        const { wrapper, todos } = await mountList();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);

        // пользователь кликнул по строке
        await userClick();

        // стор пересобрался: b выпал, порядок стал c, a
        todos.splice(1, 1);
        todos[0].__order = 9;
        await nextTick();

        // раскладка заморожена — ничего не уехало под курсором
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);
        expect(rowCount(wrapper)).toBe(3);

        // через 5 секунд применяется новый порядок
        vi.advanceTimersByTime(FREEZE_MS);
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['c', 'a']);
        expect(rowCount(wrapper)).toBe(2);
    });

    it('стили внутри строки обновляются сразу, без ожидания паузы', async () => {
        const { wrapper, todos } = await mountList();
        await userClick();

        todos[0].completed = true;
        await nextTick();

        // строка на месте, но стиль «выполнено» уже применён
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);
        expect(wrapper.findAll('li.task')[0].classes()).toContain('completed');
    });

    it('повторный клик во время паузы продлевает её и не переставляет строки', async () => {
        const { wrapper, todos } = await mountList();

        await userClick();
        todos[0].__order = 9;
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);

        // клик на 3-й секунде паузы
        vi.advanceTimersByTime(3000);
        await userClick();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);

        // 5 секунд от последнего клика ещё не прошло
        vi.advanceTimersByTime(FREEZE_MS - 1);
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);

        // пауза истекла — порядок обновился
        vi.advanceTimersByTime(1);
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['b', 'c', 'a']);
    });

    it('скролл тоже ставит раскладку на паузу', async () => {
        const { wrapper, todos } = await mountList();

        window.dispatchEvent(new Event('scroll'));
        await nextTick();

        todos[0].__order = 9;
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);

        vi.advanceTimersByTime(FREEZE_MS);
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['b', 'c', 'a']);
    });

    it('движение мыши тоже ставит раскладку на паузу', async () => {
        const { wrapper, todos } = await mountList();

        await userMouseMove();

        todos[0].__order = 9;
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);

        vi.advanceTimersByTime(FREEZE_MS);
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['b', 'c', 'a']);
    });

    it('движение мыши продлевает паузу — пока курсор едет, строки не прыгают', async () => {
        const { wrapper, todos } = await mountList();

        await userClick();
        todos[0].__order = 9;
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);

        // на 3-й секунде паузы пользователь повёл мышь к следующей строке
        vi.advanceTimersByTime(3000);
        await userMouseMove();

        // 5 секунд от последнего движения ещё не прошло
        vi.advanceTimersByTime(FREEZE_MS - 1);
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);

        // курсор остановился и пауза истекла — применяется новый порядок
        vi.advanceTimersByTime(1);
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['b', 'c', 'a']);
    });

    it('движение мыши не пересобирает снимок — состав строк держится до конца паузы', async () => {
        const { wrapper, todos } = await mountList();

        await userMouseMove();
        todos.splice(1, 1); // b исчезла из стора
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);

        // мышь продолжает двигаться — снимок не должен пересобраться
        vi.advanceTimersByTime(300);
        await userMouseMove();
        vi.advanceTimersByTime(300);
        await userMouseMove();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);
        expect(rowCount(wrapper)).toBe(3);
    });

    it('частое движение мыши не продлевает паузу бесконечно — она кончается через 5 с после остановки', async () => {
        const { wrapper, todos } = await mountList();

        // мышь «дрожит» в пределах троттлинга (меньше 250 мс между событиями)
        await userMouseMove();
        for (let i = 0; i < 5; i++) {
            vi.advanceTimersByTime(100);
            await userMouseMove();
        }
        todos[0].__order = 9;
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['a', 'b', 'c']);

        vi.advanceTimersByTime(FREEZE_MS);
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['b', 'c', 'a']);
    });

    it('смена фильтра не замораживается — вкладки должны работать сразу', async () => {
        const { wrapper, todos } = await mountList();

        await userClick();
        todos.splice(1, 1); // b выпала из выборки
        await nextTick();
        expect(rowCount(wrapper)).toBe(3); // заморожено

        // пользователь переключил вкладку (v-model у radio-group)
        wrapper.vm.selectedFilter = 'all';
        await nextTick();
        expect(rowUuids(wrapper)).toEqual(['a', 'c']);
        expect(rowCount(wrapper)).toBe(2);
    });

    it('строка, удалённая из стора, остаётся в списке до конца паузы без кнопок', async () => {
        const { wrapper, todos } = await mountList();

        await userClick();
        todos.splice(1, 1); // b удалена
        await nextTick();

        const rows = wrapper.findAll('li.task');
        expect(rows.length).toBe(3);
        // у «призрачной» строки кнопки скрыты, чтобы нельзя было нажать по устаревшим данным
        expect(rows[1].find('.buttons').exists()).toBe(false);
    });
});
