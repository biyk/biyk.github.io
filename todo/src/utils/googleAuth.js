// Тихое авто-продление Google access token (как в Dora).
// google.js диспатчит `doAuth` на document.body, когда токен истёк.
// Здесь слушаем событие и пробуем requestAccessToken({prompt:''}) без попапа.
// При неудаче (нет живой сессии) — фоллбэк на клик по authorize_button (жест/попап).

let _authPromise = null;
const RENEW_TIMEOUT_MS = 90000;

function getGsdb() {
    const g = window.GoogleSheetDB;
    // google.js ставит window.GoogleSheetDB = this (инстанс) после конструкции
    if (g && g.tokenClient && typeof g.getTime === 'function') return g;
    return null;
}

function persistToken(resp, gsdb) {
    try {
        if (resp.access_token && gapi.client && gapi.client.setToken) {
            const cur = gapi.client.getToken();
            gapi.client.setToken(Object.assign({}, cur || {}, {
                access_token: resp.access_token,
                expires_in: resp.expires_in,
                scope: resp.scope,
                token_type: resp.token_type
            }));
        }
        const t = gapi.client.getToken();
        if (t && t.access_token) localStorage.setItem('gapi_token', JSON.stringify(t));
        localStorage.setItem('gapi_token_expires',
            JSON.stringify(gsdb.getTime() + (resp.expires_in || 3600)));
        if (resp.refresh_token != null) {
            localStorage.setItem('gapi_token_refresh', JSON.stringify(resp.refresh_token));
            localStorage.setItem('gapi_token_refresh_exp',
                JSON.stringify(gsdb.getTime() + (resp.refresh_expires_in != null ? resp.refresh_expires_in : 7 * 86400)));
        }
    } catch (e) { /* ignore */ }
}

export function renewAuth() {
    if (_authPromise) return _authPromise;
    _authPromise = new Promise((resolve) => {
        const gsdb = getGsdb();
        const tc = gsdb && gsdb.tokenClient;
        if (!tc || !window.google || !window.gapi || !gapi.client) {
            _authPromise = null;
            return resolve(false);
        }
        let settled = false;
        const prev = tc.callback;
        function settle(ok) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            tc.callback = prev;
            _authPromise = null;
            resolve(ok);
        }
        const timer = setTimeout(() => settle(false), RENEW_TIMEOUT_MS);
        tc.callback = (resp) => {
            if (!resp || resp.error) return settle(false);
            persistToken(resp, gsdb);
            settle(true);
        };
        tc.requestAccessToken({ prompt: '' });
    });
    return _authPromise;
}

// Вызывается компонентами перед действиями, требующими авторизацию.
// Сначала тихий рефреш; если не вышло — явный клик по authorize_button.
export async function ensureAuth() {
    const gsdb = getGsdb();
    if (!gsdb) return false;
    if (!gsdb.expired()) return true;
    if (gsdb.hasRefreshSession()) {
        const ok = await renewAuth();
        if (ok) return true;
    }
    const btn = document.getElementById('authorize_button');
    if (btn) btn.click();
    return false;
}

export function initGoogleAuth() {
    if (window.__todoGoogleAuthInit) return;
    window.__todoGoogleAuthInit = true;
    document.body.addEventListener('doAuth', () => {
        // Только для реально авторизованного ранее пользователя
        if (!localStorage.getItem('gapi_token')) return;
        const gsdb = getGsdb();
        if (!gsdb) return;
        if (gsdb.hasRefreshSession()) {
            renewAuth();
        } else {
            // Живой сессии нет — показать, что нужен вход (кнопка signout мигает/стандартный флоу)
            const btn = document.getElementById('authorize_button');
            if (btn) btn.click();
        }
    });
}
