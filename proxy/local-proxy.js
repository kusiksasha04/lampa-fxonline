/*
 * Ваш власний локальний проксі для API Filmix (Node.js, без залежностей).
 *
 * Навіщо: API Filmix не віддає посилання, якщо User-Agent запиту схожий на браузер
 * («Mozilla/...»). Браузер (і вбудовані браузери Smart TV) не дозволяє сторінці змінити
 * User-Agent, тому цей скрипт пересилає запити плагіна до Filmix з «застосунковим» User-Agent.
 *
 * Що робить і чого НЕ робить:
 *   - пересилає ТІЛЬКИ GET-запити на http://filmixapp.cyou/api/v2/... (це не відкритий проксі);
 *   - нічого не логує і не зберігає (токен лише проходить транзитом до Filmix);
 *   - доступ лише за секретним ключем у шляху: http://<IP>:<порт>/<KEY>/
 *
 * Запуск:   node proxy/local-proxy.js
 * Параметри (змінні середовища):
 *   PORT  — порт (за замовчуванням 8787)
 *   KEY   — секретний ключ у шляху (за замовчуванням генерується і друкується при старті)
 *   UPSTREAM — адреса API Filmix (за замовчуванням http://filmixapp.cyou/api/v2/)
 *
 * У плагіні: Налаштування → FX Онлайн (Filmix) → «Адреса API / ваш проксі» → http://<IP цього ПК>:8787/<KEY>/
 */
'use strict';

var http = require('http');
var crypto = require('crypto');
var URL = require('url').URL;

var PORT = parseInt(process.env.PORT, 10) || 8787;
var KEY = process.env.KEY || crypto.randomBytes(9).toString('hex');
var UPSTREAM = new URL(process.env.UPSTREAM || 'http://filmixapp.cyou/api/v2/');
var USER_AGENT = 'okhttp/4.12.0';

function cors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');
    // Chrome «Private/Local Network Access»: дозволяє запити з публічного сайту (lampa.mx) у локальну мережу.
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

http.createServer(function (req, res) {
    cors(res);

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
    }

    var prefix = '/' + KEY + '/';
    if (req.method !== 'GET' || req.url.indexOf(prefix) !== 0) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('not found');
    }

    var rest = req.url.slice(prefix.length);           // напр. "post/123?user_dev_..."
    if (!/^[a-z_]+(\/[\w-]+)?(\?|$)/i.test(rest)) {     // лише методи API: search, post/ID, user_profile, token_request
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        return res.end('bad path');
    }

    var target = new URL(rest, UPSTREAM);
    if (target.host !== UPSTREAM.host || target.pathname.indexOf(UPSTREAM.pathname) !== 0) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        return res.end('bad target');
    }

    var upstream = http.get(target, {
        headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' },
        timeout: 20000
    }, function (up) {
        res.writeHead(up.statusCode || 502, {
            'Content-Type': up.headers['content-type'] || 'application/json; charset=utf-8',
            'Cache-Control': 'no-store'
        });
        up.pipe(res);
    });

    upstream.on('timeout', function () { upstream.destroy(new Error('timeout')); });
    upstream.on('error', function () {
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
        res.end('upstream error');
    });
}).listen(PORT, '0.0.0.0', function () {
    var os = require('os');
    var ips = [];
    var nets = os.networkInterfaces();
    Object.keys(nets).forEach(function (name) {
        (nets[name] || []).forEach(function (n) {
            if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
        });
    });

    console.log('FX Онлайн — локальний проксі запущено.');
    console.log('Вставте в налаштування плагіна («Адреса API / ваш проксі») одну з адрес:');
    console.log('  http://localhost:' + PORT + '/' + KEY + '/   (цей самий ПК)');
    ips.forEach(function (ip) { console.log('  http://' + ip + ':' + PORT + '/' + KEY + '/   (інші пристрої в мережі)'); });
    if (!process.env.KEY) console.log('Ключ згенеровано випадково; щоб він не змінювався, запускайте з KEY=ваш_ключ.');
});
