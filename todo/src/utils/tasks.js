import {addEvent, getFreeSlots, listEvents, makeEvent} from "@/utils/calendar.js";
import {GoogleSheetDB, Table} from "../../../dnd/static/js/db/google.js";
import {generateUUIDv4} from "@/utils/uuid.js";
import {formatDateTime} from "@/utils/format.js";
import {toNumber} from "@/utils/numbers.js";

// Возвращает Table-обёртку над листом из spreadsheetId-настройки, или null без таблицы.
async function getTableBySetting(store, list) {
    const api = window.GoogleSheetDB || new GoogleSheetDB();
    await api.waitGoogle();
    const settings = store.getters["settings/allSettings"];
    const spreadsheetSetting = settings.find(s => s.code === "spreadsheetId");
    if (!spreadsheetSetting) return null;
    return new Table({ spreadsheetId: spreadsheetSetting.value, list });
}

// СВЕЖАЯ строка задачи из real_life_tasks (без кэша). task_uuid — уникальный ключ.
// Используется как защита от записи по устаревшей копии (concurrent write от другого клиента).
export async function getFreshTaskRow(store, task_uuid) {
    const table = await getTableBySetting(store, "real_life_tasks");
    if (!table) return null;
    const rows = await table.getAll({ caching: 0, formated: true, format: 'orm' });
    if (!Array.isArray(rows)) return null;
    return rows.find(r => r && r.task_uuid === task_uuid) || null;
}

// СВЕЖЕЕ hero_money из real_life_hero (без кэша): награда прибавляется к актуальной
// сумме из БД, а не к устаревшей копии из локального store.
export async function getFreshHeroMoney(store) {
    const table = await getTableBySetting(store, "real_life_hero");
    if (!table) return null;
    const rows = await table.getAll({ caching: 0, formated: true, format: 'orm' });
    if (!Array.isArray(rows)) return null;
    const row = rows.find(r => r && r.code === 'hero_money');
    return row ? row.value : null;
}

export async function logExecuteTask(updatedTask, store) {
    const api = window.GoogleSheetDB || new GoogleSheetDB();
    await api.waitGoogle();

    const settings = store.getters["settings/allSettings"];
    const spreadsheetSetting = settings.find(s => s.code === "spreadsheetId");
    if (!spreadsheetSetting) {
        console.warn("spreadsheetId not found in settings");
        return;
    }

    let table = new Table({
        spreadsheetId: spreadsheetSetting.value,
        list: "task_executions"
    });

    let execution_time = updatedTask.minutesSpent || updatedTask.task_time;
    await table.addRow({
        execution_id: generateUUIDv4(),
        execution_date: new Date().getTime(),
        execution_time: execution_time,
        gained_gold: updatedTask.money_reward,
        task_title: updatedTask.task_title,
        task_id: updatedTask.task_uuid,
        task_date: new Date().toLocaleDateString('ru-RU'),
    })
}

export async function calcExecutions(store){
    const api = window.GoogleSheetDB || new GoogleSheetDB();
    await api.waitGoogle();

    const settings = store.getters["settings/allSettings"];
    const spreadsheetSetting = settings.find(s => s.code === "spreadsheetId");
    if (!spreadsheetSetting) {
        console.warn("spreadsheetId not found in settings");
        return {today: 0, week: 0, month: 0, averageCalc: 0, prevAvg: null, today_points: 0, h24_time: 0};
    }

    let table = new Table({
        spreadsheetId: spreadsheetSetting.value,
        list: "task_executions"
    });

    let list = await table.getAll({formated: true, format: 'orm'});

    let {averageCalc, prevAvg, today_points} = getAverageCalc(list)

    let today_time = 0;
    let week_time = 0;
    let month_time = 0;
    let h24_time = 0;
    let sleep_week_time = 0;

    let now = new Date();
    let startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    let sevenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime(); // 7 дней
    let dayAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime(); // 1 день


    // Окно «месяц»: ровно месяц назад от сегодня
    let daysInPrevMonth = new Date(now.getFullYear(), now.getMonth(), 0).getDate();
    let startOfMonthWindow = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysInPrevMonth).getTime();

    // Уникальные даты с данными для подсчёта рабочих дней
    let weekDaysWithData = new Set();
    let monthDaysWithData = new Set();

    list.forEach((item) => {
        if (!item.execution_date || !item.execution_time) return;

        let execDate = parseInt(item.execution_date);
        let execution_time = parseInt(item.execution_time);
        // Сегодня
        if (execDate >= startOfToday) {
            today_time += execution_time;
        }

        // Последние 7 дней (включая сегодня)
        if (execDate >= sevenDaysAgo) {
            week_time += execution_time;

            // Добавляем только уникальные дни
            let dayKey = new Date(execDate).toDateString();
            weekDaysWithData.add(dayKey);

            const title = (item.task_title || '').toString().toLowerCase();
            if (title.includes('сон') || title.includes('спать') || title.includes('sleep')) {
                sleep_week_time += execution_time;
            }
        }

        // Месяц назад от сегодня
        if (execDate >= startOfMonthWindow) {
            month_time += execution_time;

            // Добавляем только уникальные дни
            let dayKey = new Date(execDate).toDateString();
            monthDaysWithData.add(dayKey);
        }
        if (execDate >= dayAgo){
            h24_time+=execution_time;
        }
    });

    // Расчёт
    let today = today_time;
    let week = weekDaysWithData.size > 0 ? Math.round(week_time*100 / weekDaysWithData.size)/100 : 0;
    let month = monthDaysWithData.size > 0 ? Math.round(month_time*100 / monthDaysWithData.size)/100 : 0;

    let sleep_week_avg = Math.round((sleep_week_time / 7) * 100) / 100;
    // Google Calendar — основной источник для сна: ищем события "СОН/спать/sleep" за 7 дней
    try {
        if (window.gapi && gapi.client && gapi.client.calendar) {
            const now = new Date();
            const weekAgo = new Date(now.getTime() - 7 * 86400000);
            const res = await gapi.client.calendar.events.list({
                calendarId: 'primary',
                timeMin: weekAgo.toISOString(),
                timeMax: now.toISOString(),
                singleEvents: true,
                orderBy: 'startTime',
                maxResults: 2500
            });
            const items = (res && res.result && res.result.items) ? res.result.items : [];
            const sleepMins = items.reduce((sum, ev) => {
                const title = ((ev.summary || '') + '').toLowerCase();
                if (!(title.includes('сон') || title.includes('спать') || title.includes('sleep'))) return sum;
                const st = new Date(ev.start.dateTime || ev.start.date).getTime();
                const en = new Date(ev.end.dateTime || ev.end.date).getTime();
                const mins = (en - st) / 60000;
                return sum + (isFinite(mins) && mins > 0 ? mins : 0);
            }, 0);
            if (items.length > 0) {
                sleep_week_avg = Math.round((sleepMins / 7) * 100) / 100;
                console.log('[sleep_week_avg] calendar total minutes 7d:', sleepMins, 'avg/day:', sleep_week_avg);
            } else {
                console.log('[sleep_week_avg] calendar empty, fallback task_executions total minutes 7d:', sleep_week_time, 'avg/day:', sleep_week_avg);
            }
        } else {
            console.log('[sleep_week_avg] gapi.calendar unavailable, fallback task_executions total minutes 7d:', sleep_week_time, 'avg/day:', sleep_week_avg);
        }
    } catch (e) {
        console.warn('[sleep_week_avg] calendar fetch failed, fallback task_executions', e);
    }
    let calc ={ today, week, month , averageCalc, prevAvg, today_points, h24_time, sleep_week_avg};

    store.dispatch("settings/calcSettings", calc)
    return calc

}

// Суммарное время (в минутах), зафиксированное по задаче за сегодня.
// Источник — журнал task_executions: каждая пауза/стоп дописывает туда свою строку
// с execution_time. Нужна для того, чтобы при финальном «✅ завершено»/«⏹ стоп»
// по задаче, которая была на паузе, в task_time попало всё реально отработанное за день время,
// а не усреднение плана с фактом.
export async function sumExecutedMinutesToday(store, task_uuid) {
    const api = window.GoogleSheetDB || new GoogleSheetDB();
    await api.waitGoogle();

    const settings = store.getters["settings/allSettings"];
    const spreadsheetSetting = settings.find(s => s.code === "spreadsheetId");
    if (!spreadsheetSetting) {
        console.warn("spreadsheetId not found in settings");
        return 0;
    }

    let table = new Table({
        spreadsheetId: spreadsheetSetting.value,
        list: "task_executions"
    });

    let list = await table.getAll({formated: true, format: 'orm'});
    if (!Array.isArray(list)) return 0;

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

    let total = 0;
    list.forEach((item) => {
        if (!item || item.task_id !== task_uuid) return;
        if (!item.execution_date || !item.execution_time) return;
        const execDate = parseInt(item.execution_date);
        const minutes = parseInt(item.execution_time);
        if (!execDate || execDate < startOfToday) return;
        if (!minutes) return;
        total += minutes;
    });
    return total;
}

function getAverageCalc(list) {
    let totalDays = 30;
    let start = 1;
    const oneDayMs = 24 * 60 * 60 * 1000;
    const now = new Date();
    const daysWorkSheet = {};
    let day_points = {};

    function getDateKey(date) {
        return date.toISOString().split('T')[0];
    }

    // Собираем суммарное время по каждому дню
    list.forEach(item => {
        if (!item.execution_date || !parseInt(item.execution_time)) return;
        let date = new Date(parseInt(item.execution_date));
        if (isNaN(date.getTime())) {
            console.log('Invalid Date', item);
            return;
        }
        const dayKey = getDateKey(date);
        daysWorkSheet[dayKey] = (daysWorkSheet[dayKey] || 0) + parseInt(item.execution_time);
        try {
            const gold = toNumber(item.gained_gold);
            day_points[dayKey] = (day_points[dayKey] || 0) + (isNaN(gold) ? 0 : gold);
        } catch (err) {
            console.error('Ошибка разбора gained_gold — строка пропущена из статистики:', err, { item });
        }
    });

    // Генерируем даты за указанный период (по умолчанию 30 дней)
    const dayKeys = [];
    for (let i = totalDays - 1; i >= 0; i--) {
        const day = new Date(now.getTime() - i * oneDayMs);
        const dayKey = getDateKey(day);
        if (!(dayKey in daysWorkSheet)) {
            daysWorkSheet[dayKey] = 0;
        }
        dayKeys.push(dayKey);
    }

    let cumulativeSum = 0;
    let cumulativeCount = 0;
    let prevAvg = null;

    console.groupCollapsed('averageCalc')
    for (let i = 0; i < dayKeys.length; i++) {
        const currentDayKey = dayKeys[i];
        const currentTime = daysWorkSheet[currentDayKey];

        if (i > 0) {
            prevAvg = cumulativeSum / cumulativeCount;

            let lim = 0.6180339887;
            if (currentTime <= prevAvg * lim) {
                start -= 0.01;
            } else if (currentTime > prevAvg) {
                start += 0.01;
            }
            console.log(`Day: ${currentDayKey}, Current: ${currentTime}, PrevAvg: ${prevAvg.toFixed(2)}, Start: ${start.toFixed(2)}`);

        }

        // обновляем накопительное среднее
        cumulativeSum += currentTime;
        cumulativeCount++;
    }
    console.groupEnd();
    let today_points = day_points[new Date().toISOString().split('T')[0]]
    const averageCalc = start;
    return { averageCalc, prevAvg, today_points };
}


export async function makeTaskDone(task, store, options = {}) {

    let {
        repeat_days_of_week,
        repeat_index,
        repeat_mode,
        task_date,
        task_time,
        minutesSpent,
        break_multiplier,
        number_of_executions,
        last_execution,
        date_mode
    } = task;
    minutesSpent = minutesSpent || task_time;
    let {deleted, skipReward, paused} = options;

    // Конфликт-контроль (optimistic): перед записью читаем СВЕЖИЙ ряд задачи из БД.
    // Если за время сессии другой клиент обновил строку (счётчик выполнений / последняя
    // дата расходятся с локальной копией), пересобираем изменение поверх свежих данных,
    // а не затираем чужие правки. Сессионные minutesSpent / task_time остаются своими.
    let freshRow = null;
    try {
        freshRow = await getFreshTaskRow(store, task.task_uuid);
    } catch (e) {
        console.warn('[makeTaskDone] fresh-чтение строки не удалось, работаем с локальной копией', e);
    }
    const conflict = !!freshRow && (
        String(freshRow.number_of_executions) !== String(task.number_of_executions) ||
        String(freshRow.last_execution) !== String(task.last_execution)
    );
    if (conflict) {
        console.log('[makeTaskDone] внешний конфликт — строка задачи обновилась параллельно, пересобираем на свежих данных', {
            task_uuid: task.task_uuid,
            fresh: { number_of_executions: freshRow.number_of_executions, last_execution: freshRow.last_execution, task_sort: freshRow.task_sort },
            stale: { number_of_executions: task.number_of_executions, last_execution: task.last_execution, task_sort: task.task_sort }
        });
    }
    const base = freshRow ? {...freshRow} : {...task};
    // хранимые поля берём из актуального ряда (свежего при конфликте, локального иначе)
    repeat_days_of_week = base.repeat_days_of_week;
    repeat_index = toNumber(base.repeat_index);
    repeat_mode = base.repeat_mode;
    task_date = base.task_date;
    break_multiplier = base.break_multiplier;
    number_of_executions = parseInt(base.number_of_executions) || 0;
    last_execution = base.last_execution;
    date_mode = base.date_mode;

    const _caller = new Error().stack?.split('\n').slice(2, 4).map(s => s.trim()).join(' → ');
    console.log('[makeTaskDone] ВХОД:', {
        task_uuid: task.task_uuid,
        task_title: task.task_title,
        режим: options.deleted ? 'delete (без награды)' : options.paused ? 'пауза (маркер task_finish_date=1)' : options.skipReward ? 'done из паузы (без повторной награды)' : (task.repeat_mode === '5' ? 'repeat_mode=5 (без награды)' : 'выполнение (награда)'),
        start_date_вход: task.start_date,
        task_finish_date_вход: task.task_finish_date,
        number_of_executions_было: number_of_executions,
        minutesSpent_вход: minutesSpent,
        task_time,
        completed_вход: task.completed,
        money_reward_вход: task.money_reward,
    });
    console.log('[makeTaskDone] вызван из:', _caller);

    const now = new Date();
    let task_date4calc = last_execution ? parseInt(last_execution) : parseInt(task_date);
    //разница между запланированной датой и реальной - настоящий индекс выполнения
    let repeat_real = (repeat_index  + (now.getTime() - task_date4calc)/(1000*60*60*24)) * 0.9 / 2;

    if (deleted) {
        repeat_index+=1;
    } else {
        repeat_index = repeat_real;
    }


    switch (repeat_mode) {
        case '0':
            task_date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0).getTime();
            break;
        case '1':
            task_date = new Date(now.getFullYear(), now.getMonth() + 1, now.getDate(), 0, 0, 1, 0).getTime();
            break;
        case '2':
            task_date = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate(), 0, 0, 1, 0).getTime();
            break;
        case '6':
        case '5':
            task_date = new Date().getTime() + Math.round(repeat_index * 24 * 60 * 60 * 1000);
            break;
        case '3':

            // Функция для поиска следующего рабочего дня
            function getNextWorkingDayOffset(repeatDays, currentDay) {
                for (let offset = 1; offset <= 7; offset++) {
                    let dayIndex = (currentDay + offset) % 7;
                    if (repeatDays[dayIndex] === '1') {
                        return offset;
                    }
                }
                return null; // нет рабочих дней
            }

            const currentDay = now.getDay(); // 0 = воскресенье, ..., 6 = суббота
            const repeat_index3 = getNextWorkingDayOffset(repeat_days_of_week, currentDay);
            if (repeat_index3 === null) {
                throw new Error("Нет рабочих дней в расписании");
            }

            // Устанавливаем даты начала и конца задачи
            task_date = new Date(
                now.getFullYear(),
                now.getMonth(),
                now.getDate() + repeat_index3,
                0, 0, 1, 0
            ).getTime();

            break;
        default:
            console.error('Неизвестный repeat_mode — задача не выполнена:', repeat_mode, new Error().stack, { task });
            return;
    }
    if (deleted) {
        task_date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0).getTime();
    } else if (!paused) {
        // пауза — не выполнение, дату последнего выполнения не сдвигаем
        last_execution = now.getTime();
    }

    number_of_executions++;
    let calc =  store.getters["settings/allCalc"];
    const avg = calc?.averageCalc || 1;

    let money_reward = minutesSpent * avg / 2;
    if (!isFinite(money_reward)) {
        console.error('money_reward = NaN (minutesSpent=%s, averageCalc=%s)', minutesSpent, avg, new Error().stack);
        money_reward = 0;
    }
    const date_mode_num = parseFloat(task.date_mode);
    if (Number.isFinite(date_mode_num)) {
        money_reward *= date_mode_num;
    }

    const updatedTask = {
        ...base,
        completed: task.completed,
        minutesSpent,
        task_date: task_date,
        task_time: task_time,
        repeat_index: repeat_index,
        money_reward: money_reward,
        break_multiplier: break_multiplier,
        task_finish_date: paused ? 1 : 0,
        start_date:0,
        number_of_executions: number_of_executions,
        last_execution:last_execution
    };

    console.log('updatedTask', updatedTask)

    await store.dispatch("todos/updateTodo", updatedTask);
    console.log('[makeTaskDone] updateTodo await-завершён (запись в таблицу долетела до initTodos):', {
        task_uuid: task.task_uuid, number_of_executions, last_execution, start_date: updatedTask.start_date,
        task_finish_date: updatedTask.task_finish_date, completed: updatedTask.completed, money_reward
    });

    if (deleted || repeat_mode === '5' || skipReward) {
    console.log('[makeTaskDone] Задача удалена или режим 5 или пропуск награды — награда не начисляется');
    return;
}
console.log('[makeTaskDone] Награда начисляется');

    let hero = {...store.getters["hero/getHero"]}; // создаем копию объекта

    // Прибавляем награду к СВЕЖЕЙ сумме из БД, а не к локальной копии,
    // чтобы не затереть монеты, которые другой клиент начислил за время сессии.
    let freshMoney = null;
    try {
        freshMoney = await getFreshHeroMoney(store);
    } catch (e) {
        console.warn('[makeTaskDone] fresh-чтение hero_money не удалось, работаем с локальным', e);
    }
    hero.hero_money = (parseFloat(freshMoney ?? hero.hero_money) || 0) + parseFloat(money_reward);

    store.dispatch("hero/updateHero", hero);
    console.log('[makeTaskDone] награда начислена в store:', money_reward, '→ hero_money:', hero.hero_money, '| база (fresh ?? local):', freshMoney ?? hero.hero_money);

    await logExecuteTask(updatedTask, store);
    console.log('[makeTaskDone] запись в task_executions добавлена:', task.task_uuid);
}

export function taskSort(task){
    const now = new Date();
    const daysDiff = (timestamp) => {
        const diff = now - new Date(timestamp);
        return Math.floor(diff / (1000 * 60 * 60 * 24));
    };
    return task.task_sort - daysDiff(parseInt(task.task_date)) * task.break_multiplier
}

export async function  setTaskCompleted(){
    this.$store.dispatch("todos/initTodos");
    const now = new Date();
    //получаем список дел на сегодня
    let today_events = await listEvents();
    today_events.forEach((event)=>{
        let task_uuid = event.description;
        let todos = this.$store.getters["todos/getTodos"];
        const task = todos.filter(todo => todo.task_uuid === task_uuid);
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate() , now.getHours(), now.getMinutes(), 0, 0).getTime();

        if (task.length && (task[0].task_date < today) && (new Date(event.start.dateTime)).getTime() < today){
            makeTaskDone(task, this.$store);
        }
    });
}


export async function setTaskToCalendar(task, store) {
    //получаем список задач на сегодня
    if (!store) return;
    await store.dispatch("todos/initTodos");

    //список всех задач
    let all = store.getters["todos/getTodos"].sort((a, b) => a.task_sort - b.task_sort);
    const now = new Date();
    //const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 0, 0).getTime();
    const today = now.getTime();

    //список задач которые можно было бы сделать сегодня
    let today_tasks = all.filter(todo => {
        if (todo.task_title === 'task_title') return false;
        const start = todo.task_date;
        return start < today;
    });

    //получаем список дел на сегодня из календаря
    let today_events = await listEvents();
    today_tasks = today_tasks.sort((a, b) => {
        return taskSort(a) - taskSort(b)
    });

    //записываем в свободные места календаря события
    let freeSlots = getFreeSlots(today_events);

    async function scheduleTasks() {
        console.groupCollapsed('add Events');
        for (const task of today_tasks) {
            let duration = task.task_time;
            if (!duration || duration === '0') continue;
            //поиск свободного слота под задачу
            let slotIndex = freeSlots.findIndex(slot => slot.duration >= duration);
            if (slotIndex === -1) continue; // нет подходящего слота

            let slot = freeSlots[slotIndex];
            let exist = today_events.filter((e) => {
                return e.description?.includes(task.task_uuid)
            });

            if (exist?.length) continue;

            let excluded = today_events.filter((e) => {
                return task.excludes?.includes(e.description)
            });
            if (excluded?.length) {
                console.log('Не сегодня:', task);
                continue;
            }
            //добавление события в календарь
            const endDate = new Date(new Date(slot.start).getTime() + duration * 60 * 1000);
            const event = makeEvent(task, slot, endDate);


            await addEvent(event);
            //добавляем задачу в список today_tasks

            // обновление или удаление слота
            const updatedDuration = slot.duration - duration;
            if (updatedDuration < 15) {
                //удалить слот
                freeSlots.splice(slotIndex, 1);
            } else {
                //обновить слот
                freeSlots[slotIndex].start = endDate.toISOString();
                freeSlots[slotIndex].duration = updatedDuration;
            }
        }
        console.groupEnd();

    }

    await scheduleTasks();
    await listEvents(store);
}

export function taskDate(date){
    date = parseInt(date)
    return formatDateTime(date)
}
