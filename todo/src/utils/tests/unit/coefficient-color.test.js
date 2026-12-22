import { describe, it, expect } from 'vitest';
import { coefficientColor } from '../../coefficient-color.js';

// Динамический градиент цвета задачи по коэффициенту c:
//  c ≤ 0       → зелёный (кламп)
//  0 ≤ c ≤ 1   → lerp(green→blue):   c=0 зелёный,  c=1 синий
//  1 ≤ c ≤ 1,6 → lerp(blue→red):     c=1 синий,    c=1,6 красный
//  1,6 ≤ c ≤ 100 → lerp(red→purple): c=1,6 красный, c=100 пурпурный
//  c ≥ 100     → пурпурный (кламп)
const GREEN = '#30f339';
const BLUE = '#424ee8';
const RED = '#f46d6d';
const PURPLE = '#c71585';

// Хелпер: hex → [r,g,b]
function rgb(hex) {
    return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

describe('coefficientColor', () => {
    it('c=0 даёт ровно зелёный', () => {
        expect(coefficientColor(0).background).toBe(GREEN);
    });

    it('c=1 даёт ровно синий', () => {
        expect(coefficientColor(1).background).toBe(BLUE);
    });

    it('c=1,6 даёт ровно красный', () => {
        expect(coefficientColor(1.6).background).toBe(RED);
    });

    it('c=100 даёт ровно пурпурный', () => {
        expect(coefficientColor(100).background).toBe(PURPLE);
    });

    it('c>100 клампится в пурпурный', () => {
        expect(coefficientColor(150).background).toBe(PURPLE);
        expect(coefficientColor(1000).background).toBe(PURPLE);
    });

    it('c<0 клампится в зелёный', () => {
        expect(coefficientColor(-5).background).toBe(GREEN);
    });

    it('между 0 и 1 плавно идёт зелёный→синий (c=0,5 — середина)', () => {
        const mid = rgb(coefficientColor(0.5).background);
        const g = rgb(GREEN);
        const b = rgb(BLUE);
        expect(mid[0]).toBe(Math.round((g[0] + b[0]) / 2));
        expect(mid[1]).toBe(Math.round((g[1] + b[1]) / 2));
        expect(mid[2]).toBe(Math.round((g[2] + b[2]) / 2));
    });

    it('между 1 и 1,6 плавно идёт синий→красный (c=1,3 — середина)', () => {
        const mid = rgb(coefficientColor(1.3).background);
        const b = rgb(BLUE);
        const r = rgb(RED);
        expect(mid[0]).toBe(Math.round((b[0] + r[0]) / 2));
        expect(mid[1]).toBe(Math.round((b[1] + r[1]) / 2));
        expect(mid[2]).toBe(Math.round((b[2] + r[2]) / 2));
    });

    it('между 1,6 и 100 плавно идёт красный→пурпурный (c=50,8 — середина)', () => {
        const mid = rgb(coefficientColor(50.8).background);
        const r = rgb(RED);
        const p = rgb(PURPLE);
        expect(mid[0]).toBe(Math.round((r[0] + p[0]) / 2));
        expect(mid[1]).toBe(Math.round((r[1] + p[1]) / 2));
        expect(mid[2]).toBe(Math.round((r[2] + p[2]) / 2));
    });

    it('монотонность: рост c от 1 до 100 уменьшает зелёный и растит синий к пурпурному', () => {
        const a = rgb(coefficientColor(10).background);
        const c = rgb(coefficientColor(80).background);
        expect(c[1]).toBeLessThan(a[1]); // G падает: красный → пурпурный
        expect(c[2]).toBeGreaterThan(a[2]); // B растёт: красный → пурпурный
    });

    it('контраст текста: на тёмном фоне белый, на светлом — тёмный', () => {
        expect(coefficientColor(1).color).toBe('white'); // синий — тёмный
        expect(coefficientColor(1.6).color).toBe('#34495e'); // красный — светлый
        expect(coefficientColor(100).color).toBe('white'); // пурпурный — тёмный
        expect(coefficientColor(0).color).toBe('#34495e'); // зелёный — светлый
    });

    it('NaN/undefined коэффициента → зелёный фолбэк без throw', () => {
        expect(coefficientColor(undefined).background).toBe(GREEN);
        expect(coefficientColor(NaN).background).toBe(GREEN);
    });
});