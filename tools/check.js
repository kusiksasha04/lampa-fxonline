/*
 * Перевірка плагіна без Lampa:
 *   1) синтаксис — суворо ES5 (щоб працювало на старих Smart TV);
 *   2) розбір реальних (знеособлених) відповідей Filmix із tools/fixtures;
 *   3) підбір збігу картка Lampa ↔ результат пошуку Filmix.
 *
 * Запуск: npm run check
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');
var assert = require('assert');
var acorn = require('acorn');

var root = path.join(__dirname, '..');
var code = fs.readFileSync(path.join(root, 'fxonline.js'), 'utf8');
var fixture = function (name) {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
};

var passed = 0;
function test(name, fn) {
    try {
        fn();
        passed++;
        console.log('  ok  ' + name);
    } catch (e) {
        console.error('  FAIL ' + name + '\n       ' + (e && e.message));
        process.exitCode = 1;
    }
}

/* 1. ES5 */
test('синтаксис ES5', function () {
    acorn.parse(code, { ecmaVersion: 5, sourceType: 'script' });
});

/* 2. Завантажуємо плагін у пісочницю з мінімальною заглушкою Lampa */
var storage = {};
var sandbox = {
    console: console,
    document: { getElementById: function () { return {}; } },
    $: function () { return { length: 0 }; },
    Lampa: {
        Storage: {
            get: function (k, d) { return k in storage ? storage[k] : d; },
            set: function (k, v) { storage[k] = v; }
        },
        Utils: { uid: function () { return 'testdevice'; }, hash: function (s) { return String(s); } },
        Listener: { follow: function () {} }
    }
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox); // appready не виставлено → start() не викликається

var Parser = sandbox.fxonline.parser;

test('плагін експортує парсер', function () {
    assert.ok(Parser && typeof Parser.movie === 'function');
});

/* 3. Фільм */
var movie = fixture('post_movie.json');

test('фільм: визначається як фільм', function () {
    assert.strictEqual(Parser.isSerial(movie), false);
});

test('фільм: список озвучок і якостей', function () {
    var list = Parser.movie(movie);
    assert.ok(list.length >= 5, 'озвучок: ' + list.length);

    var ukr = list.filter(function (v) { return /LeDoyen/.test(v.voice); })[0];
    assert.ok(ukr, 'є LeDoyen');
    assert.deepStrictEqual(Array.from(ukr.qualities), [2160, 1440, 1080, 720, 480]);
    assert.ok(/_1080\.mp4$/.test(ukr.url(1080)), ukr.url(1080));

    var gaps = list.filter(function (v) { return /HDrezka/.test(v.voice); })[0];
    assert.deepStrictEqual(Array.from(gaps.qualities), [1080, 720, 480], 'порожні значення в [,,1080,...] пропущено');
});

test('фільм: ліміт якості', function () {
    var ukr = Parser.movie(movie).filter(function (v) { return /LeDoyen/.test(v.voice); })[0];

    var s = Parser.streams(ukr, 1080);
    assert.strictEqual(s.best, 1080);
    assert.deepStrictEqual(Object.keys(s.quality), ['1080p', '720p', '480p']);

    var only4k = Parser.movie(movie).filter(function (v) { return /HDR10/.test(v.voice); })[0];
    if (only4k) {
        var s2 = Parser.streams(only4k, 1080);
        assert.strictEqual(s2.best, 2160, 'якщо доступна лише 4K — беремо її');
        assert.strictEqual(s2.quality, false);
    }
});

/* 4. Серіал */
var serial = fixture('post_serial.json');

test('серіал: визначається як серіал', function () {
    assert.strictEqual(Parser.isSerial(serial), true);
});

test('серіал: сезони, озвучки, серії', function () {
    var data = Parser.serial(serial);
    assert.strictEqual(data.seasons.length, 7);
    assert.deepStrictEqual(Array.from(data.seasons.map(function (s) { return s.number; })), [1, 2, 3, 4, 5, 6, 7]);

    var s1 = data.seasons[0];
    assert.strictEqual(s1.voices.length, 2);
    var ep = s1.voices[0].episodes[4];
    assert.strictEqual(ep.season, 1);
    assert.strictEqual(ep.episode, 5);
    assert.deepStrictEqual(Array.from(ep.qualities), [720, 480]);
    assert.ok(/s01e05_720\.mp4$/.test(ep.url(720)), ep.url(720));

    var s7 = data.seasons[6];
    var counts = s7.voices.map(function (v) { return v.episodes.length; });
    assert.deepStrictEqual(Array.from(counts.sort()), [12, 13]);
});

test('серіал: Parser.streams для серії', function () {
    var ep = Parser.serial(serial).seasons[0].voices[0].episodes[0];
    var s = Parser.streams(ep, 2160);
    assert.strictEqual(s.best, 720);
    assert.deepStrictEqual(Object.keys(s.quality), ['720p', '480p']);
});

/* 5. Підбір збігу */
var search = fixture('search_serial.json');

test('пошук: «Менталіст» (TMDB) → Filmix 7179', function () {
    var card = { name: 'Менталіст', original_name: 'The Mentalist', first_air_date: '2008-09-23' };
    var m = Parser.pickMatch(card, search);
    assert.ok(m && m.id === 7179);
});

test('пошук: фільм з тією ж назвою іншого року не підбирається', function () {
    var card = { title: 'Менталіст', original_title: 'The Mentalist', release_date: '1995-01-01' };
    assert.strictEqual(Parser.pickMatch(card, search), null);
});

test('пошук: фільм «Серце звіра» за оригінальною назвою', function () {
    var results = [
        { id: 1, title: 'Сердце зверя', original_title: 'Heart of the Beast', year: 2026, serial_stats: null },
        { id: 2, title: 'Сердце зверя', original_title: 'Heart of the Beast', year: 1999, serial_stats: null },
        { id: 3, title: 'Звір', original_title: 'Beast', year: 2026, serial_stats: null }
    ];
    var card = { title: 'Серце звіра', original_title: 'Heart of the Beast', release_date: '2026-09-23' };
    assert.strictEqual(Parser.pickMatch(card, results).id, 1);
});

var potter = [
    { id: 1, title: 'Гарри Поттер и философский камень', original_title: "Harry Potter and the Sorcerer's Stone", year: 2001, serial_stats: null },
    { id: 2, title: 'Мир Гарри Поттера', original_title: 'The Wizarding World', year: 2026, serial_stats: null },
    { id: 188826, title: 'Гарри Поттер', original_title: "Harry Potter and the Philosopher's Stone", year: 2026, last_episode: { season: 1, episode: 2 } }
];
var potterCard = { name: 'Гаррі Поттер', original_name: 'Harry Potter', first_air_date: '2026-12-25' };

test('пошук: «Гаррі Поттер» (укр.) збігається з «Гарри Поттер» на Filmix', function () {
    assert.strictEqual(Parser.pickMatch(potterCard, potter).id, 188826);
});

test('пошук: поки йдуть запити, «єдиний кандидат» не відкривається', function () {
    assert.strictEqual(Parser.pickMatch(potterCard, potter.slice(0, 2), { final: false }), null);
});

test('пошук: фільм замість серіалу не відкривається як єдиний кандидат', function () {
    assert.strictEqual(Parser.pickMatch(potterCard, potter.slice(0, 2)), null);
});

test('пошук: серіал того ж року перший у списку схожих', function () {
    assert.strictEqual(Parser.rank(potterCard, potter)[0].id, 188826);
});

test('пошук: номер або посилання Filmix', function () {
    assert.strictEqual(Parser.postId('#188826'), 188826);
    assert.strictEqual(Parser.postId('https://filmix.gg/seria/drama/188826-v-garri-potter-2026.html'), 188826);
    assert.strictEqual(Parser.postId(' 188826 '), 188826);
    assert.strictEqual(Parser.postId('1917'), 0);
    assert.strictEqual(Parser.postId('Гарри Поттер'), 0);
});

test('пошук сайту: серіал знаходиться і без позначки типу', function () {
    var site = Parser.siteResults({ posts: [
        { id: 188826, title: '<b>Гарри Поттер</b>', original_name: '', alt_name: 'v-garri-potter-2026' },
        { id: 5, title: 'Гарри Поттер', link: 'https://filmix.gg/film/x/5-a-2026.html', year: 2026 }
    ] });
    assert.strictEqual(site[0].year, 2026);
    assert.strictEqual(Parser.pickMatch(potterCard, potter.slice(0, 2).concat(site), { final: false }).id, 188826);
    assert.strictEqual(Parser.siteResults(null).length, 0);
});

test('назва серії: безликі назви TMDB не дублюються, справжні лишаються', function () {
    var t = sandbox.fxonline.episodeTitle;
    ['Серія 1', 'Episode 1', '1 серия', '1-ша серія', '', undefined].forEach(function (n) {
        assert.strictEqual(t(1, n), 'Серія 1', String(n));
    });
    assert.strictEqual(t(1, '11 друзів'), 'Серія 1 — 11 друзів');
    assert.strictEqual(t(2, 'Остання серія'), 'Серія 2 — Остання серія');
});

test('посилання: порожні player_links', function () {
    assert.strictEqual(Parser.hasLinks({ player_links: { movie: [], playlist: [] } }), false);
    assert.strictEqual(Parser.hasLinks(null), false);
    assert.strictEqual(Parser.hasLinks(movie), true);
    assert.strictEqual(Parser.hasLinks(serial), true);
});

/* Запасний http: імітуємо плеєр Lampa, який на помилці викликає work.error(work, retry) */
var Http = sandbox.fxonline.httpFallback;
function playerItem(n, host, playlist) {
    var base = 'https://' + (host || 'new.example') + '/s/X/s01e0' + n;
    var el = { url: base + '_720.mp4', quality: { '720p': base + '_720.mp4', '480p': base + '_480.mp4' } };
    Http.attach(el, playlist);
    return el;
}
// opens(url) — чи «відкриває» плеєр це посилання. Повертає всі спроби.
function tryPlay(el, opens) {
    var tried = [];
    (function open(url) {
        tried.push(url);
        assert.ok(tried.length < 5, 'зациклення');
        if (!opens(url)) el.error(el, open);
    })(el.url);
    return tried;
}
function onlyHttp(url) { return /^http:/.test(url); }

test('https відкрився → http не чіпаємо', function () {
    Http.hosts = {};
    var el = playerItem(1);
    assert.strictEqual(tryPlay(el, function () { return true; }).join(), 'https://new.example/s/X/s01e01_720.mp4');
    assert.ok(/^https:/.test(el.quality['480p']));
});

test('https не відкрився → те саме посилання через http', function () {
    Http.hosts = {};
    assert.strictEqual(tryPlay(playerItem(1), onlyHttp).join(),
        'https://new.example/s/X/s01e01_720.mp4,http://new.example/s/X/s01e01_720.mp4');
});

test('http: наступна серія й інші якості з того ж сервера — без зайвої спроби', function () {
    Http.hosts = {};
    var list = [];
    list.push(playerItem(1, '', list), playerItem(2, '', list), playerItem(3, 'old.example', list));
    var first = playerItem(1, '', list);
    tryPlay(first, onlyHttp);
    assert.strictEqual(first.quality['480p'], 'http://new.example/s/X/s01e01_480.mp4');
    assert.strictEqual(tryPlay(list[1], onlyHttp).length, 1);
    assert.strictEqual(tryPlay(playerItem(4), onlyHttp).length, 1);
    assert.ok(/^https:/.test(list[2].url), 'інший сервер лишається на https');
});

test('http: повідомлення лише для відео, що перейшло на запасний http', function () {
    Http.hosts = {};
    var el = playerItem(1);
    assert.strictEqual(Http.active(el), false);
    tryPlay(el, onlyHttp);
    assert.strictEqual(Http.active(el), true);
    assert.strictEqual(Http.active(playerItem(1, 'old.example')), false);
    assert.strictEqual(Http.active({ url: 'http://torrent.example/a.mp4' }), false);
    assert.strictEqual(Http.active(undefined), false);
});

test('http: зміна якості в плеєрі теж має запасний http', function () {
    Http.hosts = {};
    var el = playerItem(1);
    el.url = 'https://new.example/s/X/s01e01_480.mp4';
    assert.strictEqual(tryPlay(el, onlyHttp).pop(), 'http://new.example/s/X/s01e01_480.mp4');
});

test('не відкрився ні https, ні http → дві спроби, сервер не запам’ятовується', function () {
    Http.hosts = {};
    var list = [];
    list.push(playerItem(1, '', list), playerItem(2, '', list));
    assert.strictEqual(tryPlay(list[0], function () { return false; }).length, 2);
    assert.strictEqual(Object.keys(Http.hosts).length, 0);
    assert.ok(/^https:/.test(list[1].url));
    assert.ok(/^https:/.test(playerItem(3).url));
});

test('елемент плеєра без циклів у JSON (зовнішні плеєри)', function () {
    Http.hosts = {};
    var list = [];
    list.push(playerItem(1, '', list), playerItem(2, '', list));
    var first = playerItem(1, '', list);
    first.playlist = list;
    assert.strictEqual(JSON.parse(JSON.stringify(first)).playlist.length, 2);
});

test('субтитри: формати', function () {
    assert.strictEqual(Parser.subtitles({}).length, 0);
    assert.strictEqual(Parser.subtitles({ subtitles: { ukr: 'http://a/b.vtt' } })[0].label, 'ukr');
    assert.strictEqual(Parser.subtitles({ subs: [{ label: 'EN', url: 'http://a/en.srt' }] })[0].url, 'http://a/en.srt');
});

test('серіал: «сезон» з ключем -1 без sXXeYY → без номера сезону', function () {
    var post = { player_links: { movie: [], playlist: { '-1': { 'LostFilm': {
        '1': { link: 'https://cdn.example/s/X/part1_%s.mp4', qualities: [720, 480] },
        '2': { link: 'https://cdn.example/s/X/part2_%s.mp4', qualities: [720, 480] }
    } } } } };
    var data = Parser.serial(post);
    assert.strictEqual(data.seasons.length, 1);
    assert.strictEqual(data.seasons[0].number, 0);
    assert.strictEqual(data.seasons[0].label, '');
    assert.strictEqual(data.seasons[0].key, '-1');
    assert.strictEqual(data.seasons[0].voices[0].episodes.length, 2);
});

test('серіал: ключ -1, але в посиланнях s02eNN → «Сезон 2»', function () {
    var post = { player_links: { movie: [], playlist: { '-1': { 'LostFilm': {
        '1': { link: 'https://cdn.example/s/X/s02e01_%s.mp4', qualities: [720] }
    } } } } };
    var s = Parser.serial(post).seasons[0];
    assert.strictEqual(s.number, 2);
    assert.strictEqual(s.label, 'Сезон 2');
});

test('серіал: мітки сезонів «Сезон N»', function () {
    var labels = Parser.serial(serial).seasons.map(function (s) { return s.label; });
    assert.strictEqual(labels[0], 'Сезон 1');
    assert.strictEqual(labels[6], 'Сезон 7');
});

console.log('\n' + passed + ' перевірок пройдено' + (process.exitCode ? ', є помилки' : ''));
