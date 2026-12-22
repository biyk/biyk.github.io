import { describe, it, expect } from 'vitest';
import { coefficientColor } from '../../coefficient-color.js';

// Динамический градиент цвета задачи по коэффициенту c:
//  0 ≤ c ≤ 1   → lerp(green→blue):   c=0 зелёный, c=1 синий
//  1 ≤ c ≤ 100 → lerp(blue→red):     c=1 синий,   c=100 красный
//  c ≥ 100     → красный (кламп)
//  c < 0       → зелёный (кламп)
const GREEN = '#30f339';
const BLUE = '#424ee8';
const RED = '#f46d6d';

// Хелпер: hex → [r,g,b]
function rgb(hex) {
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

describe('coefficientColor', () => {
    it('c=1 даёт ровно синий', () => {
        expect(coefficientColor(1).background).toBe(BLUE);
    });

    it('c=0 даёт ровно зелёный', () => {
        expect(coefficientColor(0).background).toBe(GREEN);
    });

    it('c=100 даёт ровно красный', () => {
        expect(coefficientColor(100).background).toBe(RED);
    });

    it('c>100 клампится в красный', () => {
        expect(coefficientColor(150).background).toBe(RED);
        expect(coefficientColor(1000).background).toBe(RED);
    });

    it('c<0 клампится в зелёный', () => {
        expect(coefficientColor(-5).background).toBe(GREEN);
    });

    it('между 0 и 1 плавно идёт зелёный→синий (зелёный канал убывает, синий растёт)', () => {
        const mid = rgb(coefficientColor(0.5).background);
        const g = rgb(GREEN);
        const b = rgb(BLUE);
        // середина по каждому каналу
        expect(mid[0]).toBe(Math.round((g[0] + b[0]) / 2));
        expect(mid[1]).toBe(Math.round((g[1] + b[1]) / 2));
        expect(mid[2]).toBe(Math.round((g[2] + b[2]) / 2));
    });

    it('между 1 и 100 плавно идёт синий→красный (c=50.5 — середина)', () => {
        const mid = rgb(coefficientColor(50.5).background);
        const b = rgb(BLUE);
        const r = rgb(RED);
        expect(mid[0]).toBe(Math.round((b[0] + r[0]) / 2));
        expect(mid[1]).toBe(Math.round((b[1] + r[1]) / 2));
        expect(mid[2]).toBe(Math.round((b[2] + r[2]) / 2));
    });

    it('монотонность: рост c от 1 до 100 уменьшает синий канал', () => {
        const a = rgb(coefficientColor(10).background);
        const c = rgb(coefficientColor(80).background);
        expect(c[2]).toBeLessThan(a[2]); // B убывает к красному
        expect(c[0]).toBeGreaterThan(a[0]); // R растёт к красному
    });

    it('контраст текста: на тёмном фоне белый, на светлом — тёмный', () => {
        expect(coefficientColor(1).color).toBe('white'); // синий — тёмный фон
        expect(coefficientColor(100).color).toBe('#34495e'); // красный — светлый
        expect(coefficientColor(0).color).toBe('#34495e'); // зелёный — светлый
    });

    it('NaN/undefined коэффициента → зелёный фолбэк без throw', () => {
        expect(coefficientColor(undefined).background).toBe(GREEN);
        expect(coefficientColor(NaN).background).toBe(GREEN);
    });
});
