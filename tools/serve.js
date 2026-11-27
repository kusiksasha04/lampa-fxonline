/*
 * Мінімальний локальний сервер для тестування плагіна в Lampa до публікації.
 * Запуск: npm run serve  →  http://localhost:3999/fxonline.js
 * У Lampa: Налаштування → Розширення → Додати плагін → http://<IP цього ПК>:3999/fxonline.js
 */
'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');

var root = path.join(__dirname, '..');
var port = parseInt(process.env.PORT, 10) || 3999;
var types = { '.js': 'application/javascript; charset=utf-8', '.html': 'text/html; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
var allowed = ['/fxonline.js', '/index.html'];

http.createServer(function (req, res) {
    var url = decodeURIComponent((req.url || '/').split('?')[0]);
    if (url === '/') url = '/index.html';

    if (allowed.indexOf(url) === -1) {
        res.writeHead(404);
        return res.end('not found');
    }

    fs.readFile(path.join(root, url), function (err, data) {
        if (err) {
            res.writeHead(404);
            return res.end('not found');
        }
        res.writeHead(200, {
            'Content-Type': types[path.extname(url)] || 'application/octet-stream',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store'
        });
        res.end(data);
    });
}).listen(port, function () {
    console.log('FX Онлайн: http://localhost:' + port + '/fxonline.js');
});
