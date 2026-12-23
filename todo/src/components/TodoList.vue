<template>
    <el-radio-group v-model="selectedFilter" class="neumorphic-radio-group">
        <el-radio-button value="calendar" class="neumorphic-button">Сейчас</el-radio-button>
        <el-radio-button value="today" class="neumorphic-button">Сегодня</el-radio-button>
        <el-radio-button value="tomorrow" class="neumorphic-button">Завтра</el-radio-button>
        <el-radio-button value="all" class="neumorphic-button">Все</el-radio-button>
    </el-radio-group>
    <hr>
    <button v-if="selectedFilter==='calendar'" @click="setTaskToCalendar">Заполнить календарь</button>
    <button  v-if="selectedFilter==='0'" @click="setTaskCompleted">Отметить завершенные</button>
    <ul class="tasks">
        <li>{{getSortedTodos.length}} ({{getTotalTime}} ч.) <span style="float: right"
        ><span title="Времени сегодня">{{log.today}}</span> /
            <span title="В среднем за неделю">{{log.week}}</span> /
            <span title="В среднем за месяц">{{log.month}}</span>
            (<span title="Уровень дисциплины">{{calc.averageCalc?.toFixed(2)}}</span> /
            <span title="Проверка дисциплины">{{calc.prevAvg?.toFixed(2)}}</span>)
        </span></li>
        <li
            v-for="item in displayItems"
            :key="item.key"
            :class="item.kind === 'separator' ? 'task-separator' : ['task', { completed: item.todo.completed || isCompleting(item.todo.task_uuid), 'task-stale': item.todo.__stale }]"
            :style="item.kind === 'separator' ? null : taskStyle(item.todo)"
        >
            <template v-if="item.kind === 'separator'">
                <!-- Разделительная линия во вкладке «Все»: сверху — задачи с коэффициентом > 1,
                     снизу — <= 1. Порядок списка не меняется, линия встаёт на естественной границе.
                     Рядом с линией — количество задач над ней и сумма их ориентировочного
                     времени вида «∑: 3 (1 ч. 40 мин.)». -->
                <div class="coefficient-sum">{{ formattedHighSum }}</div>
                <hr class="coefficient-line">
            </template>
            <template v-else>
                <span
                    class="task-description"
                    :title="'task_date: ' + taskDate(item.todo.task_date) + ', last_execution: ' + taskDate(item.todo.last_execution)
                     + ', repeat: ' + repeat(item.todo)"
                    @click="!item.todo.completed && !item.todo.__stale && togglePopover(item.todo.task_uuid)"
                >
                    ({{ item.todo.task_time}}) {{ item.todo.task_title }}
                    <span class="task-repeat_index">({{ toNumber(item.todo.repeat_index).toFixed(2) }})[{{ coefficient(item.todo).toFixed(1) }}]</span>

                    <span v-if="parseInt(item.todo.start_date)"> {{ ((currentTime - item.todo.start_date) / (60*1000)).toFixed(2)}}</span>
                    <span v-else-if="parseInt(item.todo.task_finish_date)"> {{ ((item.todo.task_finish_date) / (60*1000)).toFixed(2)}}</span>
                </span>

                <div v-if="visiblePopover === item.todo.task_uuid" class="editable-description">
                    <textarea
                        v-model="item.todo.task_description"
                        rows="3"
                        style="width: 100%; margin-top: 8px;"
                    ></textarea>
                    <button @click="closeEditor(item.todo)" style="margin-top: 4px;">✅ Сохранить</button>
                </div>


                <div v-if="!item.todo.completed && !item.todo.__stale && !isBusy(item.todo.task_uuid) && visiblePopover !== item.todo.task_uuid" class="buttons">
                    <template v-if="ctrlMode">
                        <button
                            v-if="parseInt(item.todo.start_date) != 0"
                            class="reset-btn"
                            @click.stop="restartTask(item.todo)"
                        >Ресет</button>
                    </template>
                    <template v-else>
                        <!-- Кнопки Старт / Стоп -->
                        <span style="margin-right: 8px;">
                            <button class="start" v-if="item.todo.start_date == 0" @click="startTask(item.todo)">▶️</button>
                            <span v-else>
                              <button  class="pause" @click.stop="pauseTask(item.todo)">⏸</button>
                            </span>
                        </span>
                        <span  v-if="item.todo.start_date == 0" class="done" @click.stop="toggleTodo(item.todo, 'done')">✅</span>
                        <span v-else class="done" >
                            <button @click.stop="toggleTodo(item.todo, 'stop')">⏹</button>
                        </span>
                        <span v-if="selectedFilter==='calendar'" class="delete" @click.stop="deleteTodo(item.todo)" title="Нет возможности, нет сил сделать">ⓧ</span>
                    </template>
                </div>
            </template>
        </li>

    </ul>
</template>

<script>
import '../assets/styles/components/TodoList.css';
import {calcExecutions, makeTaskDone, setTaskCompleted, setTaskToCalendar, sumExecutedMinutesToday, taskDate, taskSort} from "@/utils/tasks.js";
import {addEvent, deleteEvent, listEvents, patchEvent} from "@/utils/calendar.js";
import {toNumber} from "@/utils/numbers.js";
import {coefficientColor} from "@/utils/coefficient-color.js";
import throttle from 'lodash/throttle';
import { ensureAuth } from "@/utils/googleAuth.js";

export default {
    data() {
        return {
            visiblePopover: null,
            total: 0,
            timer: 0,
            currentTime: 0,
            log:{},
            selectedFilter: 'calendar',
            busyUuids: new Set(),
            completingUuids: new Set(),
            // Заморозка раскладки: после действия пользователя строки не удаляются
            // и не переставляются freezeMs, чтобы следующий клик не попал в чужую задачу.
            lastInteractionAt: 0,
            frozenRows: [],
            freezeMs: 5000,
            // mousemove приходит десятками в секунду — метку обновляем не чаще этого интервала,
            // иначе каждый кадр пересобирал бы список
            mouseMoveThrottleMs: 250
        };
    },
    computed: {
        todos() {
            return this.$store.getters["todos/getTodos"];
        },
        events() {
            return this.$store.getters["events/getEvents"];
        },
        calc(){
            return  this.$store.getters["settings/allCalc"];
        },
        getSortedTodos(){
            return this.applyRowFreeze(this.computeSortedTodos);
        },
        // Во вкладке «Все» — разделительная линия на границе групп по коэффициенту (repeat_index / дней_с_last_execution):
        // сверху — задачи с коэффициентом > 1, снизу — <= 1. Порядок списка не трогаем.
        separatorIndex() {
            if (this.selectedFilter !== 'all') return null;
            const todos = this.getSortedTodos;
            let seenHigh = false;
            for (let i = 0; i < todos.length; i++) {
                const coef = this.coefficient(todos[i]);
                if (coef > 1) {
                    seenHigh = true;
                } else if (seenHigh) {
                    return i;
                }
            }
            return null;
        },
        // Количество задач над разделительной линией (с коэффициентом > 1) и суммарное
        // ориентировочное время этих задач в формате «12 ч. 46 мин.». Показывается рядом
        // с линией вида «∑: 3 (1 ч. 40 мин.)».
        highCount() {
            if (this.selectedFilter !== 'all') return 0;
            let count = 0;
            for (const todo of this.getSortedTodos) {
                if (this.coefficient(todo) <= 1) break; // дальше только <= 1 (сорт по убыванию)
                count++;
            }
            return count;
        },
        // Суммарное ориентировочное время задач над разделительной линией (коэффициент > 1)
        // в минутах — сумма чисел в скобках в начале этих строк.
        totalTimeMinutes() {
            if (this.selectedFilter !== 'all') return 0;
            let sum = 0;
            for (const todo of this.getSortedTodos) {
                if (this.coefficient(todo) <= 1) break; // дальше только <= 1 (сорт по убыванию)
                sum += Number(todo.task_time) || 0;
            }
            return Math.round(sum * 100) / 100;
        },
        formattedTotalTime() {
            const total = Math.round(this.totalTimeMinutes);
            const hours = Math.floor(total / 60);
            const minutes = total % 60;
            if (hours > 0) {
                return minutes > 0 ? `${hours} ч. ${minutes} мин.` : `${hours} ч.`;
            }
            return `${minutes} мин.`;
        },
        formattedHighSum() {
            return `∑: ${this.highCount} (${this.formattedTotalTime})`;
        },
        // Плоский список для v-for: задачи + отдельный элемент-разделитель в позиции separatorIndex.
        // Один li на элемент (линия — тоже li) — чтобы DOM и ключи оставались простыми.
        displayItems() {
            const todos = this.getSortedTodos;
            const sep = this.separatorIndex;
            const items = [];
            todos.forEach((todo, index) => {
                if (index === sep) {
                    items.push({ kind: 'separator', key: `separator-${index}` });
                }
                items.push({ kind: 'task', key: todo.task_uuid, todo });
            });
            return items;
        },
        // Активна ли «заморозка» раскладки. Зависит от currentTime (тик раз в секунду),
        // иначе computed не пересчитается сам по себе и пауза не закончится.
        rowFreezeActive() {
            const now = Math.max(Date.now(), this.currentTime || 0);
            return !!this.lastInteractionAt && (now - this.lastInteractionAt) < this.freezeMs;
        },
        computeSortedTodos(){
            switch (this.selectedFilter) {
                case 'calendar':
                    // Получаем список отфильтрованных задач
                    const filteredTodos = this.getFilteredTodos();
                    // Создаём пустой массив для результата
                    let sortedTodos = [];

                    sortedTodos = sortedTodos.concat(
                        this.todos.filter(todo => {
                            // Проверка, есть ли уже такой task_uuid в sortedTodos
                            const alreadyIncluded = sortedTodos.some(e => e.task_uuid === todo.task_uuid);

                            // Добавляем только если его ещё нет и поля корректны
                            return !alreadyIncluded &&
                                ((parseInt(todo.task_time) &&
                                    parseInt(todo.task_finish_date)) || parseInt(todo.start_date));
                        })
                    );

                    // Создаём карту задач для быстрого доступа по UUID
                    const todoMap = new Map();
                    filteredTodos.forEach(todo => {
                        todoMap.set(todo.task_uuid, todo);
                    });
                    const existMap = new Map();
                    sortedTodos.forEach(todo => {
                        existMap.set(todo.task_uuid, todo);
                    });

                    // Проходим по событиям и добавляем соответствующие задачи в результат
                    this.events.forEach(event => {
                        const uuids = event.description?.split('\n');
                        let task_done_color = '7';
                        if (event.colorId===task_done_color) return;
                        uuids?.forEach(uuid=>{
                            if (uuid && todoMap.has(uuid) && !existMap.has(uuid)) {
                                sortedTodos.push(todoMap.get(uuid));
                            }
                        });
                    });
                    // Возвращаем отсортированные задачи
                    return sortedTodos;
                case 'all':
                    // Сортировка по коэффициенту (дней с last_execution / repeat_index) по убыванию
                    return this.getFilteredTodos().sort((a, b) => {
                        return this.coefficient(b) - this.coefficient(a)
                    });
                case 'today':
                case 'tomorrow':
                default:
                    return this.getFilteredTodos().sort((a, b) => {
                        return taskSort(a) - taskSort(b)
                    });
            }
        },
        getTotalTime() {
            let summ = 0;
            this.getSortedTodos.forEach((task) => {
                summ += Number(task.task_time) || 0;
            });
            return (summ / 60).toFixed(2);
        }
    },
    props: {
        filter: {
            type: String,
            default: 'all'
        },
        ctrlMode: {
            type: Boolean,
            default: false
        }
    },
    watch: {
        // смена вкладки — это явная смена выборки: ждать паузу не нужно
        selectedFilter() {
            this.clearRowFreeze();
        }
    },
    methods: {
        setTaskCompleted,
        setTaskToCalendar,
        taskDate,
        taskSort,
        toNumber,
        // Любое действие пользователя (клик, клавиша, скролл, движение мыши, авторизация)
        // ставит раскладку на паузу. Пока пауза активна, состав и порядок строк не меняются —
        // можно менять только стили.
        noteUserInteraction() {
            const now = Math.max(Date.now(), this.currentTime || 0);
            const active = !!this.lastInteractionAt && (now - this.lastInteractionAt) < this.freezeMs;
            if (!active) {
                // снимок той раскладки, которую пользователь видит прямо сейчас
                this.frozenRows = this.computeSortedTodos.map(todo => ({
                    task_uuid: todo.task_uuid,
                    todo: { ...todo }
                }));
            }
            // повторное действие продлевает паузу, но НЕ пересобирает снимок
            this.lastInteractionAt = now;
        },
        // Движение мыши: пока курсор едет по списку, строки не должны прыгать под ним,
        // поэтому пауза продлевается. Троттлинг — чтобы не дёргать реактивность на каждый пиксель.
        noteMouseMove() {
            const now = Math.max(Date.now(), this.currentTime || 0);
            if (now - this.lastMouseMoveAt < this.mouseMoveThrottleMs) return;
            this.lastMouseMoveAt = now;
            this.noteUserInteraction();
        },
        clearRowFreeze() {
            this.lastInteractionAt = 0;
            this.frozenRows = [];
        },
        applyRowFreeze(fresh) {
            if (!this.rowFreezeActive) return fresh;

            const freshMap = new Map((fresh || []).map(todo => [todo.task_uuid, todo]));
            // порядок и состав берём из снимка; данные внутри строки — живые (стили обновляются)
            return this.frozenRows.map(entry => {
                const live = freshMap.get(entry.task_uuid);
                if (live) return live;
                // задача пропала из стора — строку держим до конца паузы,
                // но помечаем, чтобы по ней нельзя было нажать
                return { ...entry.todo, __stale: true };
            });
        },
        getFilteredTodos() {
            const task_done_color = '7';
            const now = new Date();
            //const today = new Date().getTime();
            const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 23, 59, 0, 0).getTime();
            const end_today = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 1).getTime();
            return this.todos.filter(todo => {
                if (todo.task_title.includes('task_title')) return false;
                const start = parseInt(todo.task_date);
                switch (this.selectedFilter) {
                    case 'calendar':
                        const calendarEvents = this.events;
                        const matchingEvent = calendarEvents?.find(
                            event => {
                                return event.description?.includes(todo.task_uuid)
                            }
                        );
                        return (start < end_today || matchingEvent?.colorId !== task_done_color);
                    case 'today':
                        return start < end_today;
                    case 'tomorrow':
                        return start > end_today && start < tomorrow;
                    default:
                        return true;
                }
            });
        },
        repeat(todo){
            return ((new Date().getTime() - todo.last_execution)/(24 * 60 * 60 * 1000)).toFixed(2)
        },
        // plan_days из описания задачи: число с «d», отделённое от текста пробелом
        // (например, «15 минут (составить список практик) 3d» → 3). Нет в описании — 0.
        parsePlanDays(todo) {
            if (!todo.task_description) return 0;
            const m = String(todo.task_description).match(/(?:^|\s)(\d+(?:[.,]\d+)?)d(?!\d)/);
            return m ? toNumber(m[1]) : 0;
        },
        // Коэффициент задачи для вкладки «Все»: дней_с_last_execution / (plan_days «Nd» из описания ? plan_days : repeat_index).
        // Если в описании нет «Nd» — знаменатель = repeat_index.
        // Задача без last_execution, с днями <= 0 или с знаменателем <= 0 — 0.
        // Коэффициент > 1 — сверху разделительной линии, <= 1 — снизу.
        // По нему же сортируется вкладка «Все» (по убыванию).
        coefficient(todo) {
            if (!todo.last_execution) return 0;
            const days = Number(this.repeat(todo));
            if (!(days > 0)) return 0;
            const plan = this.parsePlanDays(todo);
            const denominator = plan ? plan : toNumber(todo.repeat_index);
            if (!(denominator > 0)) return 0;
            return days / denominator;
        },
        // Динамический цвет задачи по коэффициенту: зелёный (c=0) → синий (c=1) → красный (c=1,6) → пурпурный (c≥100).
        // Переменная --task-bg нужна, чтобы кнопки наследовали тот же фон, что и строка задачи.
        taskStyle(todo) {
            const { background, color } = coefficientColor(this.coefficient(todo));
            return {
                'background-color': background,
                color,
                '--task-bg': background,
            };
        },
        closeEditor(todo) {
            this.visiblePopover = null;
            this.$store.dispatch("todos/updateTodo", { ...todo }); // принудительное сохранение
        },

        async toggleTodo(todo, reason = 'done') {
            await this.doAuth();
            let task_uuid = todo.task_uuid
            if (this.busyUuids.has(task_uuid)) {
                console.log('[toggleTodo] ПРОПУЩЕНО — busy-лок:', task_uuid, todo.task_title);
                return false;
            }
            console.log('[toggleTodo] ВХОД:', {
                task_uuid, task_title: todo.task_title, start_date: todo.start_date,
                task_finish_date: todo.task_finish_date, completed: todo.completed,
                number_of_executions: todo.number_of_executions, task_time: todo.task_time,
                minutesSpent: todo.minutesSpent, reason
            });
            this.busyUuids.add(task_uuid);
            this.completingUuids.add(task_uuid);
            try {
                const task = { ...todo };
                const start_date = parseInt(task.start_date);
                const finish_date = parseInt(task.task_finish_date);
                task.completed = true;
                // финально закрываем задачу, которая уже была на паузе → не начисляем награду/запись заново
                let skipReward = false;
                // Формула task_time при завершении задачи:
                //   task_time = ceil(((всё время по задаче за сегодня + текущий отрезок) + было_task_time) / 2)
                // где «всё время за сегодня» — сумма execution_time из журнала task_executions за сегодня.
                // Награда/событие/журнал считаются по фактическому времени (minutesSpent),
                // а усреднённое значение пишется в колонку task_time последним.
                const oldTaskTime = Number(task.task_time) || 0;
                if (start_date) {
                    // ⏸ пауза / ⏹ стоп: запущенный таймер → есть текущий (live) отрезок + уже зафиксированные сегодня сегменты
                    const minutesSpent = Math.ceil((Date.now() - start_date) / 60000);
                    const priorToday = await sumExecutedMinutesToday(this.$store, task_uuid);
                    task.minutesSpent = minutesSpent;                 // событие/награда/журнал = только текущий отрезок
                    task.task_time = Math.ceil(((priorToday + minutesSpent) + oldTaskTime) / 2);
                    task.start_date = 0;
                    console.log('[toggleTodo]', reason, ': priorToday:', priorToday, '+ minutesSpent:', minutesSpent, '+ old:', oldTaskTime, '→ task_time:', task.task_time);
                } else if (finish_date) {
                    // ✅ завершено по задаче, которая была на паузе: live-отрезка нет, все сегменты уже в журнале за сегодня
                    const totalToday = await sumExecutedMinutesToday(this.$store, task_uuid);
                    if (totalToday > 0) {
                        task.minutesSpent = totalToday;               // событие = фактическое время за день
                        task.task_time = Math.ceil((totalToday + oldTaskTime) / 2);
                        skipReward = true;                            // награду не начисляем повторно (уже выдана на паузах)
                        console.log('[toggleTodo] done(была на паузе): totalToday:', totalToday, '+ old:', oldTaskTime, '→ task_time:', task.task_time);
                    } else {
                        console.log('[toggleTodo] done(была на паузе), журнал пуст → оставляем план:', task.task_time);
                    }
                } else {
                    // ✅ завершено без запуска: время не засечено → берём текущий план и засчитываем его как выполненный.
                    // task_time остаётся без изменений; награда/событие/журнал считаются по плану.
                    task.minutesSpent = oldTaskTime;                  // событие/награда/журнал = плановое время
                    console.log('[toggleTodo] done(без запуска): засчитываем план как выполненный, task_time остаётся:', task.task_time);
                }
                const endDate = new Date();
                const timeSpent = task.minutesSpent ?? task.task_time;
                const startDate = new Date(endDate.getTime() - timeSpent * 60 * 1000);
                const task_done_color = '7';
                const event = {
                    summary: task.task_title,
                    description: task.task_uuid,
                    colorId: task_done_color,
                    start: {
                        dateTime: startDate.toISOString(),
                        timeZone: 'Europe/Samara',
                    },
                    end: {
                        dateTime: endDate.toISOString(),
                        timeZone: 'Europe/Samara',
                    },
                };

                let list = await listEvents(this.$store);

                let exist = list.filter(event => event.description?.includes(task_uuid));
                const hadEventToday = exist.length > 0;

                // Пауза/стоп/✅ фиксируют ОТРЕЗОК работы отдельным событием в календаре.
                // Уже засчитанные отрезки (colorId=7) НЕ удаляем и НЕ перезаписываем —
                // иначе предыдущий отрезок пропадает из календаря (баг «пауза стирает старое событие»).
                // А вот плановое событие задачи (любой другой цвет / без цвета) — это ещё
                // не факт, а место в расписании: первое закрытие ПРЕВРАЩАЕТ его в галочку,
                // иначе рядом с планом появляется второй блок (дубль).
                //
                // Правка — только частичная (events.patch). Полная замена ресурса (events.update)
                // стирает всё, чего нет в теле: recurrence, attendees, reminders. План «глобальной»
                // (ежедневной) задачи — экземпляр повторяющейся серии, и потерянный recurrence
                // убивал серию: задачи исчезали из календаря на все следующие дни.
                const plan = exist.find(e => e.colorId !== task_done_color);
                if (plan) {
                    console.log('[toggleTodo] плановое событие → patchEvent:', { id: plan.id, colorId: plan.colorId, recurringEventId: plan.recurringEventId, summary: plan.summary });
                    event.summary = plan.summary;   // исходный заголовок плана сохраняем
                    event.id = plan.id;
                    try {
                        await patchEvent(event);
                    } catch (err) {
                        // правку не приняли (например, план — событие чужого типа):
                        // план не трогаем, отрезок пишем отдельным событием
                        console.error('[toggleTodo] patchEvent не удался, пишем отдельное событие:', err);
                        delete event.id;
                        await addEvent(event);
                    }
                } else {
                    console.log('[toggleTodo] пишем новый отрезок отдельным событием (отрезков за сегодня:', exist.length, ')');
                    await addEvent(event);
                }

                if (!hadEventToday) {
                    // первая фиксация за день: задача не уложилась в план → штрафные правки
                    // (на повторных паузах штраф не применяем повторно)
                    task.break_multiplier = parseFloat(task.break_multiplier) + 1;
                    task.repeat_index = toNumber(task.repeat_index) - 0.1;
                    task.task_sort = toNumber(task.task_sort) - 0.02;
                }
                setTimeout(async () => {
                    try {
                        console.log('[toggleTodo] setTimeout(300) → makeTaskDone:', { task_uuid, minutesSpent: task.minutesSpent, start_date: task.start_date, task_time: task.task_time, skipReward, paused: reason === 'pause' });
                        await makeTaskDone(task, this.$store, { skipReward, paused: reason === 'pause' });
                        this.log = await calcExecutions(this.$store);
                    } catch (err) {
                        console.error('Ошибка выполнения задачи:', err);
                    } finally {
                        try {
                            await listEvents(this.$store);
                            await this.$store.dispatch("todos/initTodos");
                        } catch (err) {
                            console.error('Ошибка обновления данных после выполнения:', err);
                        }
                        this.busyUuids.delete(task_uuid);
                        this.completingUuids.delete(task_uuid);
                        const after = this.$store.getters['todos/getTodos']?.find(t => t.task_uuid === task_uuid);
                        console.log('[toggleTodo] ГОТОВО, busy снят:', task_uuid, '| after initTodos:', after ? { start_date: after.start_date, task_finish_date: after.task_finish_date, completed: after.completed, number_of_executions: after.number_of_executions } : 'не найден в списке');
                    }
                }, 300)
                return true;
            } catch (err) {
                console.error('Ошибка выполнения задачи:', err);
                this.busyUuids.delete(task_uuid);
                this.completingUuids.delete(task_uuid);
                return false;
            }
        },
        deleteTodo: throttle(async function (task) {
            await this.doAuth();
            task = { ...task };
            let task_uuid = task.task_uuid;
            if (this.busyUuids.has(task_uuid)) return;
            this.busyUuids.add(task_uuid);
            try {
                let list = await listEvents(this.$store);
                let exist = list.filter(event => event.description?.includes(task_uuid));
                task.completed = true;
                if(exist.length){
                    // событий за сегодня может быть несколько (по одному на отрезок) — удаляем все,
                    // иначе после удаления задачи в календаре останутся «осиротевшие» блоки
                    for (const ev of exist) {
                        await deleteEvent(ev);
                    }
                    task.break_multiplier = parseFloat(task.break_multiplier) - 0.1;
                    task.repeat_index = toNumber(task.repeat_index) + 0.1;
                } else {

                }
                await makeTaskDone(task, this.$store, {deleted: 1});
            } catch (err) {
                console.error('Ошибка удаления задачи:', err);
            } finally {
                try {
                    await listEvents(this.$store);
                    await this.$store.dispatch("todos/initTodos");
                } catch (err) {
                    console.error('Ошибка обновления данных после удаления:', err);
                }
                this.busyUuids.delete(task_uuid);
            }
        }, 1000),
        isBusy(task_uuid) {
            return this.busyUuids.has(task_uuid);
        },
        isCompleting(task_uuid) {
            return this.completingUuids.has(task_uuid);
        },
        togglePopover(uuid) {
            this.visiblePopover = this.visiblePopover === uuid ? null : uuid;
        },
        async startTask(todo) {
            await this.doAuth();
            todo = { ...todo };
            if (todo.task_finish_date){
                todo.start_date = Date.now() - todo.task_finish_date;
            } else  {
                todo.start_date = Date.now(); // текущее время в миллисекундах
            }
            this.$store.dispatch("todos/updateTodo", { ...todo });
        },
        async restartTask(todo) {
            await this.doAuth();
            if (parseInt(todo.start_date) === 0) return;
            const next = { ...todo };
            next.start_date = Date.now();
            next.task_finish_date = 0;
            this.$store.dispatch("todos/updateTodo", { ...next });
        },
        async pauseTask(todo) {
            await this.doAuth();
            if (this.busyUuids.has(todo.task_uuid)) {
                console.log('[pauseTask] ПРОПУЩЕНО — busy-лок:', todo.task_uuid, todo.task_title);
                return;
            }
            console.log('[pauseTask] ВХОД (стоп запущенной):', { task_uuid: todo.task_uuid, task_title: todo.task_title, start_date: todo.start_date });
            const started = await this.toggleTodo(todo, 'pause');
            if (!started) return;
            setTimeout(async () => {
                const todos = this.$store.getters['todos/getTodos'];
                const fresh = todos.find(t => t.task_uuid === todo.task_uuid);
                const next = fresh ? { ...fresh } : { ...todo };
                next.task_finish_date = 1;
                next.start_date = 0;
                this.$store.dispatch("todos/updateTodo", next);
                console.log('[pauseTask] setTimeout(600): task_finish_date=1, start_date=0 → updateTodo:', todo.task_uuid);

                // Add a call to setTaskToCalendar when the task is paused
                await setTaskToCalendar(next, this.$store);
            }, 600)
        },
        async doAuth() {
            // токен может обновляться минутами — после авторизации список перечитается,
            // поэтому сразу ставим раскладку на паузу
            this.noteUserInteraction();
            await ensureAuth();
        }
    },
    created() {
        // единый обработчик активности (стабильная ссылка нужна для removeEventListener)
        this.onUserActivity = () => this.noteUserInteraction();
        this.onMouseMove = () => this.noteMouseMove();
        // не в data: служебная метка троттлинга, реактивность ей не нужна
        this.lastMouseMoveAt = 0;
    },
    async mounted() {
        this.$store.dispatch("todos/initTodos");
        await listEvents(this.$store);
        this.timer = setInterval(() => {
            this.currentTime = new Date().getTime();
        }, 1000);
        this.log = await calcExecutions(this.$store);
        this.selectedFilter = this.filter;

        // Клик/тап, клавиатура, скролл, движение мыши (в т.ч. внутренних контейнеров — capture)
        window.addEventListener('pointerdown', this.onUserActivity, true);
        window.addEventListener('click', this.onUserActivity, true);
        window.addEventListener('keydown', this.onUserActivity, true);
        window.addEventListener('scroll', this.onUserActivity, true);
        window.addEventListener('wheel', this.onUserActivity, { capture: true, passive: true });
        window.addEventListener('mousemove', this.onMouseMove, { capture: true, passive: true });
    },
    beforeUnmount() {
        if (this.timer) clearInterval(this.timer);
        window.removeEventListener('pointerdown', this.onUserActivity, true);
        window.removeEventListener('click', this.onUserActivity, true);
        window.removeEventListener('keydown', this.onUserActivity, true);
        window.removeEventListener('scroll', this.onUserActivity, true);
        window.removeEventListener('wheel', this.onUserActivity, true);
        window.removeEventListener('mousemove', this.onMouseMove, true);
    }
};
</script>

<style scoped>
/* строка, чья задача уже ушла из стора, но держится до конца паузы: видна, но некликабельна */
.task.task-stale {
    opacity: 0.45;
    pointer-events: none;
}

.neumorphic-radio-group {
    display: flex;
    gap: 10px;
    padding: 10px;
    background: #e0e0e0; /* общий фон */
    border-radius: 20px;
}

.neumorphic-button {
    background: #e0e0e0;
    border: none;
    border-radius: 12px;
    padding: 10px 20px;
    font-size: 14px;
    cursor: pointer;
    transition: all 0.2s ease;
    box-shadow: 4px 4px 8px #bebebe,
    -4px -4px 8px #ffffff;
}

/* Активная (впуклая) кнопка */
.el-radio-button__original-radio:checked + .neumorphic-button,
.el-radio-button.is-active.neumorphic-button {
    box-shadow: inset 4px 4px 8px #bebebe,
    inset -4px -4px 8px #ffffff;
}

/* Hover эффект для большей интерактивности */
.neumorphic-button:hover {
    box-shadow: 2px 2px 4px #bebebe,
    -2px -2px 4px #ffffff;
}

</style>
