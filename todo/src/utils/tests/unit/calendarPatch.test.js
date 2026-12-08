import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { patchEvent } from '../../calendar.js';

// Правка события календаря должна идти через events.patch (частичное обновление),
// а НЕ events.update (полная замена ресурса). Update стирает всё, чего нет в теле:
// recurrence, attendees, reminders. Если правится экземпляр повторяющейся серии
// («глобальная задача» = ежедневное событие), пропавший recurrence убивает серию —
// и задача исчезает из календаря на все следующие дни.

describe('patchEvent', () => {
    beforeEach(() => {
        globalThis.gapi = {
            client: {
                calendar: {
                    events: {
                        patch: vi.fn().mockResolvedValue({ result: {} }),
                        update: vi.fn().mockResolvedValue({ result: {} }),
                    },
                },
            },
        };
    });

    afterEach(() => {
        delete globalThis.gapi;
    });

    const makeEvent = () => ({
        id: 'plan1',
        summary: 'тест',
        description: 'uuid-1',
        colorId: '7',
        start: { dateTime: '2026-12-08T19:00:00.000Z', timeZone: 'Europe/Samara' },
        end: { dateTime: '2026-12-08T19:30:00.000Z', timeZone: 'Europe/Samara' },
    });

    it('правит событие через events.patch, а не через events.update', async () => {
        await patchEvent(makeEvent());

        expect(gapi.client.calendar.events.patch).toHaveBeenCalledTimes(1);
        expect(gapi.client.calendar.events.update).not.toHaveBeenCalled();
    });

    it('передаёт id только как eventId — в теле ресурса id нет', async () => {
        await patchEvent(makeEvent());

        const arg = gapi.client.calendar.events.patch.mock.calls[0][0];
        expect(arg.calendarId).toBe('primary');
        expect(arg.eventId).toBe('plan1');
        expect(arg.resource.id).toBeUndefined();
    });

    it('не отправляет recurrence/attendees — их значения в календаре не трогаются', async () => {
        await patchEvent(makeEvent());

        const { resource } = gapi.client.calendar.events.patch.mock.calls[0][0];
        expect(resource.recurrence).toBeUndefined();
        expect(resource.attendees).toBeUndefined();
        expect(resource.colorId).toBe('7');
        expect(resource.summary).toBe('тест');
        expect(resource.start.dateTime).toBe('2026-12-08T19:00:00.000Z');
    });

    it('ошибку API пробрасывает наверх — вызывающий сам решает, что делать', async () => {
        gapi.client.calendar.events.patch.mockRejectedValue(new Error('Bad Request'));

        await expect(patchEvent(makeEvent())).rejects.toThrow('Bad Request');
    });
});
