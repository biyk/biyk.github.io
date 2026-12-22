// Динамический градиент цвета задачи по коэффициенту (см. coefficient в TodoList.vue).
//
// Шкала (кусочно-линейная интерполяция в RGB):
//   c ≤ 0       → зелёный (кламп)
//   0 ≤ c ≤ 1   → lerp(green → blue):   c=0 зелёный,     c=1 синий
//   1 ≤ c ≤ 1,6 → lerp(blue  → red):    c=1 синий,       c=1,6 красный
//   1,6 ≤ c ≤ 100 → lerp(red → purple): c=1,6 красный,   c=100 пурпурный
//   c ≥ 100     → пурпурный (кламп)
//
// Эталонные цвета взяты из статичной палитры TodoList.css
// (.task.green / .task.blue / .task.red), чтобы градиент стыковался с базой.

const GREEN = '#30f339';
const BLUE = '#424ee8';
const RED = '#f46d6d';
const PURPLE = '#c71585';

// Граница «сверхпросрочки»: коэффициент >= PURPLE_AT застывает в пурпурном.
const PURPLE_AT = 100;
// Коэффициент, при котором градиент достигает красного (конец синего→красного,
// начало красного→пурпурного).
const RED_AT = 1.6;

function hexToRgb(hex) {
    const h = hex.replace('#', '');
    return [
        parseInt(h.slice(0, 2), 16),
        parseInt(h.slice(2, 4), 16),
        parseInt(h.slice(4, 6), 16),
    ];
}

function channel(v) {
    const n = Math.round(v);
    return Math.max(0, Math.min(255, n));
}

function rgbToHex([r, g, b]) {
    return (
        '#' +
        [r, g, b]
            .map((c) => channel(c).toString(16).padStart(2, '0'))
            .join('')
    );
}

// Линейная интерполяция между двумя hex-цветами по t ∈ [0, 1].
function lerpRgb(from, to, t) {
    const a = hexToRgb(from);
    const b = hexToRgb(to);
    const k = Math.max(0, Math.min(1, t));
    return rgbToHex([
        a[0] + (b[0] - a[0]) * k,
        a[1] + (b[1] - a[1]) * k,
        a[2] + (b[2] - a[2]) * k,
    ]);
}

// Относительная яркость (Rec. 709) — для выбора контрастного цвета текста.
function luminance(hex) {
    const [r, g, b] = hexToRgb(hex);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

// Возвращает { background, color } для given коэффициента c.
export function coefficientColor(c) {
    let coef = Number(c);
    if (!Number.isFinite(coef)) coef = 0; // NaN/undefined → зелёный

    let background;
    if (coef <= 0) {
        background = GREEN;
    } else if (coef <= 1) {
        // зелёный → синий
        background = lerpRgb(GREEN, BLUE, coef);
    } else if (coef >= PURPLE_AT) {
        background = PURPLE;
    } else if (coef >= RED_AT) {
        // красный → пурпурный на участке (RED_AT, PURPLE_AT)
        background = lerpRgb(RED, PURPLE, (coef - RED_AT) / (PURPLE_AT - RED_AT));
    } else {
        // синий → красный на участке (1, RED_AT)
        background = lerpRgb(BLUE, RED, (coef - 1) / (RED_AT - 1));
    }

    const color = luminance(background) < 0.5 ? 'white' : '#34495e';
    return { background, color };
}

export const COEFFICIENT_COLOR_ANCHORS = { GREEN, BLUE, RED, PURPLE, RED_AT, PURPLE_AT };
