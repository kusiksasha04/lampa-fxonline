/*!
 * FX Онлайн — особистий плагін для Lampa (джерело: Filmix).
 *
 * Що робить:
 *   - додає пункт «FX Онлайн» у меню «Дивитись» на картці фільму/серіалу;
 *   - показує список озвучок (фільми) або серій з фільтром озвучки і сезону (серіали);
 *   - додає розділ «FX Онлайн (Filmix)» у налаштування: авторизація кодом, токен, статус, якість.
 *
 * Токен зберігається лише локально (localStorage цього пристрою) і надсилається
 * тільки на адресу API Filmix (або вашого проксі). Запасний пошук іде на сайт Filmix без токена.
 *
 * Синтаксис навмисно ES5 (var, function), щоб плагін працював на старих Smart TV.
 */
(function () {
    'use strict';

    if (window.fxonline_plugin_loaded) return;
    window.fxonline_plugin_loaded = true;

    var VERSION = '1.4.1';
    var COMPONENT = 'fxonline';
    var TITLE = 'FX Онлайн';

    var DEFAULT_API = 'http://filmixapp.cyou/api/v2/';
    // Сайт Filmix: запасний пошук (новинки з'являються тут раніше, ніж у пошуку API).
    var SITE = 'https://filmix.gg/';

    var KEY = {
        token: 'fxo_token',
        device: 'fxo_device_id',
        profile: 'fxo_profile',
        max_quality: 'fxo_max_quality',
        api: 'fxo_api_url',
        choice: 'fxo_choice',
        match: 'fxo_match',
        viewed: 'fxo_viewed',
        last_voice: 'fxo_last_voice'
    };

    /* ------------------------------------------------------------------ */
    /*  Дрібні утиліти                                                    */
    /* ------------------------------------------------------------------ */

    // Обхід масиву або об'єкта: fn(ключ, значення). Для масиву ключ — «1», «2»…
    function each(obj, fn) {
        if (!obj) return;
        if (Object.prototype.toString.call(obj) === '[object Array]') {
            for (var i = 0; i < obj.length; i++) fn(String(i + 1), obj[i]);
        } else if (typeof obj === 'object') {
            for (var k in obj) {
                if (Object.prototype.hasOwnProperty.call(obj, k)) fn(k, obj[k]);
            }
        }
    }

    function isEmpty(obj) {
        var empty = true;
        each(obj, function () { empty = false; });
        return empty;
    }

    function keysSortedNumeric(obj) {
        var keys = [];
        each(obj, function (k) { keys.push(k); });
        keys.sort(function (a, b) {
            var na = parseInt(a, 10), nb = parseInt(b, 10);
            if (isNaN(na) || isNaN(nb)) return 0;
            return na - nb;
        });
        return keys;
    }

    function find(arr, fn) {
        for (var i = 0; i < arr.length; i++) if (fn(arr[i])) return arr[i];
        return undefined;
    }

    // Екранування для вставки у шаблони Lampa (там підстановка через String.replace,
    // тому «$» теж екрануємо, інакше він сприймається як спецсимвол заміни).
    function esc(str) {
        return String(str === undefined || str === null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
            .replace(/\$/g, '&#36;');
    }

    // Рядок «★ 8.1 ● дата ● озвучка» для шаблону.
    function infoLine(parts, rating) {
        var html = parts.map(function (i) { return '<span>' + esc(i) + '</span>'; });
        if (rating) html.unshift('<span class="fxo-rate">★ ' + esc(rating) + '</span>');
        return html.join('<span class="fxo-split">●</span>');
    }

    function normalize(str) {
        return String(str || '')
            .toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/[^a-zа-яіїєґ0-9]+/gi, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    // Ключ для порівняння назв: «Гаррі Поттер» (TMDB укр.) = «Гарри Поттер» (Filmix).
    function titleKey(str) {
        return normalize(str)
            .replace(/[іїі]/g, 'и')
            .replace(/є/g, 'е')
            .replace(/ґ/g, 'г');
    }

    function toJSON(data) {
        if (typeof data === 'string') {
            try { return JSON.parse(data); } catch (e) { return null; }
        }
        return data;
    }

    function noty(text) {
        Lampa.Noty.show(text);
    }

    function hashTimeline(movie, season, episode) {
        if (season) {
            return Lampa.Utils.hash([season, season > 10 ? ':' : '', episode, movie.original_name || movie.original_title].join(''));
        }
        return Lampa.Utils.hash(movie.original_title || movie.original_name || '');
    }

    // «Серія 5 — Назва». Безликі назви TMDB («Серія 5», «Episode 5», «5 серия») не дублюємо.
    function episodeTitle(number, name) {
        name = String(name || '').trim();
        var generic = /^(?:(?:серія|епізод|серия|эпизод|episode)\s*\d+|\d+[\s\-а-яіїє]*\s(?:серія|епізод|серия|эпизод))$/i.test(name);
        return 'Серія ' + number + (name && !generic ? ' — ' + name : '');
    }

    function pad2(number) {
        return number < 10 ? '0' + number : String(number);
    }

    function cardKey(movie) {
        return (movie.source || 'tmdb') + '_' + (movie.name ? 'tv' : 'movie') + '_' + movie.id;
    }

    function cardYear(movie) {
        return parseInt(String(movie.release_date || movie.first_air_date || '0000').slice(0, 4), 10) || 0;
    }

    /* ------------------------------------------------------------------ */
    /*  Налаштування / сховище                                            */
    /* ------------------------------------------------------------------ */

    function getToken() {
        return String(Lampa.Storage.get(KEY.token, '') || '').trim();
    }

    function getDeviceId() {
        var id = Lampa.Storage.get(KEY.device, '');
        if (!id) {
            id = Lampa.Utils.uid(16);
            Lampa.Storage.set(KEY.device, id);
        }
        return id;
    }

    function getApiUrl() {
        var url = String(Lampa.Storage.get(KEY.api, '') || '').trim() || DEFAULT_API;
        if (url.slice(-1) !== '/') url += '/';
        return url;
    }

    function getProfile() {
        var p = Lampa.Storage.get(KEY.profile, '{}');
        return p && typeof p === 'object' ? p : {};
    }

    // Максимальна якість, яку просимо у Filmix.
    // «auto»: PRO+ → 2160, PRO → 1080, без підписки → 720.
    function getMaxQuality() {
        var setting = String(Lampa.Storage.get(KEY.max_quality, 'auto'));
        if (setting !== 'auto') return parseInt(setting, 10) || 2160;

        var p = getProfile();
        if (p.is_pro_plus) return 2160;
        if (p.is_pro) return 1080;
        return 720;
    }

    function profileText() {
        var p = getProfile();
        if (!getToken()) return 'Не авторизовано';
        if (!p.login) return 'Токен задано, статус не перевірено';

        var plan = p.is_pro_plus ? 'PRO+' : p.is_pro ? 'PRO' : 'без підписки';
        var date = p.pro_date ? ' до ' + p.pro_date : '';
        return p.login + ' — ' + plan + (p.is_pro || p.is_pro_plus ? date : '');
    }

    /* ------------------------------------------------------------------ */
    /*  Клієнт API Filmix                                                 */
    /* ------------------------------------------------------------------ */

    function FilmixApi() {
        var network = new Lampa.Reguest();

        function devQuery(token) {
            return 'user_dev_apk=2.0.1' +
                '&user_dev_id=' + encodeURIComponent(getDeviceId()) +
                '&user_dev_name=Xiaomi' +
                '&user_dev_os=11' +
                '&user_dev_vendor=Xiaomi' +
                '&user_dev_token=' + encodeURIComponent(token === undefined ? getToken() : token);
        }

        function get(path, ok, fail, token) {
            var url = getApiUrl() + path + (path.indexOf('?') === -1 ? '?' : '&') + devQuery(token);

            network.timeout(15000);
            // native(): на Android запит іде нативно (без обмежень браузера),
            // на інших платформах — звичайний XHR (Filmix віддає CORS-заголовок «*»).
            network.native(url, function (data) {
                var json = toJSON(data);
                if (json === null || json === undefined) fail && fail('Порожня відповідь від Filmix');
                else ok(json);
            }, function (a, c) {
                fail && fail(network.errorDecode ? network.errorDecode(a, c) : 'Помилка мережі');
            });
        }

        this.search = function (query, ok, fail) {
            get('search?story=' + encodeURIComponent(query), function (json) {
                ok(Object.prototype.toString.call(json) === '[object Array]' ? json : []);
            }, fail);
        };

        // Запасний пошук через сайт. Токен сюди не передається.
        // Помилка (блокування, CORS у браузері) не критична: ok([], true).
        this.siteSearch = function (query, ok) {
            var headers = { 'X-Requested-With': 'XMLHttpRequest' };
            if (Lampa.Platform.is('android')) headers.Referer = SITE;

            network.timeout(8000);
            network.native(SITE + 'api/v2/suggestions?search_word=' + encodeURIComponent(query), function (data) {
                ok(Parser.siteResults(toJSON(data)));
            }, function () {
                ok([], true);
            }, false, { headers: headers });
        };

        this.post = function (id, ok, fail) {
            get('post/' + encodeURIComponent(id), ok, fail);
        };

        this.profile = function (token, ok, fail) {
            get('user_profile', ok, fail, token);
        };

        this.tokenRequest = function (ok, fail) {
            get('token_request', ok, fail, '');
        };

        this.clear = function () {
            network.clear();
        };
    }

    /* ------------------------------------------------------------------ */
    /*  Запасний http для відео                                           */
    /* ------------------------------------------------------------------ */

    // Частина серверів Filmix приймає лише нові версії TLS, і плеєри старих
    // телевізорів (напр. webOS 1.x) не відкривають з них https. Тому спершу пробуємо
    // https, а якщо відео не відкрилося — те саме посилання через http.
    var HttpFallback = {
        // Сервери, яким потрібен http. Діє до перезапуску Lampa.
        hosts: {},

        host: function (url) {
            var m = String(url || '').match(/^https?:\/\/([^\/?#]+)/i);
            return m ? m[1].toLowerCase() : '';
        },

        // Виставити протокол для посилань одного сервера в елементі плеєра.
        setScheme: function (el, host, scheme) {
            function fix(url) {
                return HttpFallback.host(url) === host ? url.replace(/^https?:/i, scheme) : url;
            }
            el.url = fix(el.url);
            if (el.quality) each(el.quality, function (q, url) { el.quality[q] = fix(url); });
        },

        // Підготувати елемент плеєра. playlist — сусідні серії: якщо серверу потрібен
        // http, їхні посилання теж змінюємо, щоб наступна серія йшла без зайвої спроби.
        attach: function (el, playlist) {
            var known = HttpFallback.host(el.url);
            if (HttpFallback.hosts[known]) HttpFallback.setScheme(el, known, 'http:');

            // Lampa викликає error, коли відео не відкрилося; retry(url) — спробувати інше посилання.
            el.error = function (work, retry) {
                var host = HttpFallback.host(work.url);
                var secure = /^https:/i.test(work.url);
                if (!host || (!secure && !HttpFallback.hosts[host])) return;

                // Не відкрився і http — справа не в TLS, тому сервер забуваємо.
                if (secure) HttpFallback.hosts[host] = true;
                else delete HttpFallback.hosts[host];

                [work].concat(playlist || []).forEach(function (item) {
                    HttpFallback.setScheme(item, host, secure ? 'http:' : 'https:');
                });

                if (secure) retry(work.url);
            };
        },

        // Чи йде це відео через запасний http.
        active: function (work) {
            var url = work && work.url;
            return /^http:/i.test(url) && !!HttpFallback.hosts[HttpFallback.host(url)];
        }
    };

    /* ------------------------------------------------------------------ */
    /*  Розбір відповіді Filmix (чисті функції, без UI)                    */
    /* ------------------------------------------------------------------ */

    var Parser = {
        // Фільм: link = ".../Name_[2160,1440,1080,720,480,].mp4"
        movieLink: function (link) {
            var m = String(link || '').match(/\[([\d,\s]*)\]/);
            var qualities = [];
            if (m) {
                m[1].split(',').forEach(function (q) {
                    q = parseInt(q, 10);
                    if (q && qualities.indexOf(q) === -1) qualities.push(q);
                });
            }
            qualities.sort(function (a, b) { return b - a; });

            return {
                qualities: qualities,
                url: function (q) {
                    return m ? link.replace(m[0], q) : link;
                }
            };
        },

        // Серія: link = ".../s01e01_%s.mp4", qualities = [480, 720]
        episodeLink: function (item) {
            var link = String(item.link || '');
            var qualities = [];
            each(item.qualities, function (k, q) {
                q = parseInt(q, 10);
                if (q && qualities.indexOf(q) === -1) qualities.push(q);
            });
            qualities.sort(function (a, b) { return b - a; });

            // Якщо замість %s у посиланні вже стоїть [..]-шаблон, використовуємо логіку фільму.
            if (link.indexOf('%s') === -1 && /\[[\d,\s]*\]/.test(link)) {
                var ml = Parser.movieLink(link);
                return { qualities: qualities.length ? qualities : ml.qualities, url: ml.url };
            }

            return {
                qualities: qualities,
                url: function (q) { return link.replace('%s', q); }
            };
        },

        isSerial: function (post) {
            return !isEmpty(post && post.player_links && post.player_links.playlist);
        },

        hasLinks: function (post) {
            return Parser.isSerial(post) || !isEmpty(post && post.player_links && post.player_links.movie);
        },

        // → [{ voice, qualities, url(q) }]
        movie: function (post) {
            var out = [];
            var list = (post.player_links && post.player_links.movie) || [];

            each(list, function (k, item) {
                if (!item || !item.link) return;
                var parsed = Parser.movieLink(item.link);
                out.push({
                    voice: String(item.translation || 'Без назви'),
                    qualities: parsed.qualities,
                    url: parsed.url,
                    raw: item
                });
            });

            return out;
        },

        // → { seasons: [{ number, voices: [{ voice, episodes: [{episode, season, qualities, url(q)}] }] }] }
        serial: function (post) {
            var seasons = [];
            var playlist = post.player_links.playlist;

            keysSortedNumeric(playlist).forEach(function (seasonKey) {
                var seasonNum = parseInt(seasonKey, 10) || seasons.length + 1;
                var voicesObj = playlist[seasonKey];
                var voices = [];

                each(voicesObj, function (voiceName, episodesObj) {
                    var episodes = [];

                    keysSortedNumeric(episodesObj).forEach(function (epKey) {
                        var item = episodesObj[epKey];
                        if (!item || !item.link) return;

                        var parsed = Parser.episodeLink(item);
                        var epNum = parseInt(epKey, 10);
                        var sNum = seasonNum;

                        // Номер серії/сезону з імені файлу (s01e05_...) надійніший за ключ.
                        var sm = String(item.link).match(/s(\d+)e(\d+)/i);
                        if (sm) {
                            sNum = parseInt(sm[1], 10) || sNum;
                            epNum = parseInt(sm[2], 10) || epNum;
                        }

                        episodes.push({
                            season: sNum,
                            episode: epNum || episodes.length + 1,
                            qualities: parsed.qualities,
                            url: parsed.url,
                            raw: item
                        });
                    });

                    if (episodes.length) voices.push({ voice: String(voiceName), episodes: episodes });
                });

                if (voices.length) seasons.push({ key: String(seasonKey), number: seasonNum, voices: voices });
            });

            // Filmix інколи віддає «сезон» з ключем -1 чи 0 (напр. фільм, викладений як плейлист).
            // Тоді беремо номер сезону з імен файлів (s02e01), а якщо його немає — нумеруємо частини.
            seasons.forEach(function (season, index) {
                if (season.number <= 0) {
                    var fromLinks = 0;
                    var same = true;
                    season.voices.forEach(function (v) {
                        v.episodes.forEach(function (ep) {
                            if (ep.season > 0) {
                                if (!fromLinks) fromLinks = ep.season;
                                else if (fromLinks !== ep.season) same = false;
                            } else same = false;
                        });
                    });
                    season.number = same && fromLinks ? fromLinks : 0;
                }

                if (season.number > 0) season.label = 'Сезон ' + season.number;
                else season.label = seasons.length > 1 ? 'Частина ' + (index + 1) : '';
            });

            return { seasons: seasons };
        },

        // Набір посилань для плеєра з урахуванням ліміту якості.
        streams: function (entry, maxQuality) {
            var allowed = entry.qualities.filter(function (q) { return q <= maxQuality; });
            if (!allowed.length && entry.qualities.length) {
                allowed = [entry.qualities[entry.qualities.length - 1]];
            }

            var quality = {};
            allowed.forEach(function (q) { quality[q + 'p'] = entry.url(q); });

            return {
                best: allowed[0] || 0,
                url: allowed.length ? entry.url(allowed[0]) : entry.url(''),
                quality: allowed.length > 1 ? quality : false
            };
        },

        // Субтитри: у відповідях Filmix, які ми бачили, окремих файлів субтитрів немає.
        // Якщо колись з'являться — підхоплюємо типові формати.
        subtitles: function (raw) {
            var out = [];
            var src = raw && (raw.subtitles || raw.subtitle || raw.subs);
            if (!src) return out;

            if (typeof src === 'string') {
                out.push({ label: 'Субтитри', url: src });
            } else {
                each(src, function (k, v) {
                    if (typeof v === 'string') out.push({ label: isNaN(parseInt(k, 10)) ? k : 'Субтитри ' + k, url: v });
                    else if (v && (v.url || v.link || v.file)) out.push({ label: v.label || v.lang || v.name || k, url: v.url || v.link || v.file });
                });
            }
            return out;
        },

        // Відповідь пошуку сайту → той самий вигляд, що й у пошуку API.
        siteResults: function (json) {
            var out = [];
            function text(v) { return String(v || '').replace(/<[^>]*>/g, '').trim(); }

            each(json && json.posts, function (k, p) {
                var id = p && parseInt(p.id, 10);
                if (!id) return;
                var link = String(p.link || p.url || '');
                var year = parseInt(p.year, 10) || parseInt(String(p.alt_name || '').split('-').pop(), 10) || 0;
                out.push({
                    id: id,
                    title: text(p.title),
                    original_title: text(p.original_title || p.original_name),
                    year: year,
                    last_episode: p.last_episode,
                    serial_stats: p.serial_stats,
                    // null — сайт не сказав, фільм це чи серіал
                    kind: /\/seria/.test(link) ? 'serial' : /\/film/.test(link) ? 'movie' : null,
                    site: true
                });
            });
            return out;
        },

        // Чи є результат пошуку Filmix серіалом (undefined — невідомо).
        resultIsSerial: function (r) {
            if (r.site && !r.serial_stats && !r.last_episode) {
                return r.kind ? r.kind === 'serial' : undefined;
            }
            return !!(r.serial_stats || (r.last_episode && r.last_episode.season));
        },

        // Вибір найкращого збігу між карткою Lampa і результатами пошуку Filmix.
        // options.titles — додаткові назви картки (наприклад, російська з TMDB);
        // options.final === false — пошук ще триває, «єдиного кандидата» не беремо.
        pickMatch: function (movie, results, options) {
            options = options || {};
            var year = cardYear(movie);
            var serial = !!movie.name;
            var orig = titleKey(movie.original_title || movie.original_name);
            var titles = [movie.title || movie.name].concat(options.titles || []).map(titleKey).filter(Boolean);

            var candidates = results.filter(function (r) {
                var y = parseInt(r.year, 10) || 0;
                return !year || !y || Math.abs(y - year) <= 1;
            });

            function typeOk(r) {
                return Parser.resultIsSerial(r) === serial;
            }

            // Тип невідомий — допускаємо, але лише разом із точною назвою і роком.
            function typeMaybe(r) {
                return typeOk(r) || Parser.resultIsSerial(r) === undefined;
            }

            function exactYear(r) {
                return year && parseInt(r.year, 10) === year;
            }

            function sameOrig(r) {
                return orig && titleKey(r.original_title) === orig;
            }

            function sameTitle(r) {
                return titles.indexOf(titleKey(r.title)) !== -1;
            }

            var tests = [
                function (r) { return sameOrig(r) && exactYear(r) && typeOk(r); },
                function (r) { return sameOrig(r) && exactYear(r); },
                function (r) { return sameTitle(r) && exactYear(r) && typeOk(r); },
                function (r) { return sameTitle(r) && exactYear(r) && typeMaybe(r); },
                function (r) { return sameOrig(r); },
                function (r) { return sameTitle(r) && typeOk(r); }
            ];

            for (var i = 0; i < tests.length; i++) {
                var found = candidates.filter(tests[i]);
                if (found.length === 1) return found[0];
                if (found.length > 1 && i < 2) return found[0];
            }

            if (options.final !== false && candidates.length === 1 && typeOk(candidates[0])) return candidates[0];
            return null;
        },

        // Порядок списку «схожих»: спершу той самий тип і рік, що й у картки.
        rank: function (movie, results) {
            var year = cardYear(movie);
            var serial = !!movie.name;

            function score(r) {
                var y = parseInt(r.year, 10) || 0;
                var near = year && y && Math.abs(y - year) <= 1;
                return (near ? 2 : 0) + (Parser.resultIsSerial(r) === serial ? 1 : 0);
            }

            return results.map(function (r, i) { return { r: r, i: i, s: score(r) }; })
                .sort(function (a, b) { return b.s - a.s || a.i - b.i; })
                .map(function (x) { return x.r; });
        },

        // Номер тайтлу з рядка пошуку: «188826», «#188826» або посилання на сторінку Filmix.
        // Без «#» — від 5 цифр, щоб не сплутати з назвами на кшталт «1917».
        postId: function (text) {
            var m = String(text || '').match(/^\s*(?:#\s*(\d+)|(\d{5,}))\s*$/) ||
                String(text || '').match(/\/(\d+)-[^\/]*\.html/);
            return m ? parseInt(m[1] || m[2], 10) : 0;
        }
    };

    /* ------------------------------------------------------------------ */
    /*  Компонент «FX Онлайн» (екран зі списком)                          */
    /* ------------------------------------------------------------------ */

    function Component(object) {
        var self = this;
        var api = new FilmixApi();
        var scroll = new Lampa.Scroll({ mask: true, over: true });
        var files = new Lampa.Explorer(object);
        var filter = new Lampa.Filter(object);

        var movie = object.movie || {};
        var serial = false;
        var post = null;
        var parsed = null;
        var last = false;
        var initialized = false;
        var shown = false;
        var images = [];
        var tmdbEpisodes = {};
        // Номер поточного екрана: змінюється при кожному очищенні, щоб запізніла
        // відповідь TMDB не домалювала серії до вже іншого списку.
        var screenId = 0;

        /* ---------- вибір (збережений per-картка) ---------- */

        function choiceStore() {
            return Lampa.Storage.cache(KEY.choice, 3000, {});
        }

        function getChoice() {
            var saved = choiceStore()[cardKey(movie)] || {};
            return {
                season: saved.season || 0,
                season_key: saved.season_key || '',
                voice: saved.voice || '',
                last_episode: saved.last_episode || {},
                movie_voice: saved.movie_voice || ''
            };
        }

        function saveChoice(choice) {
            var all = choiceStore();
            all[cardKey(movie)] = choice;
            Lampa.Storage.set(KEY.choice, all);
        }

        /* ---------- ініціалізація ---------- */

        this.create = function () {
            return this.render();
        };

        this.initialize = function () {
            filter.onSearch = function (value) {
                Lampa.Activity.replace({ search: value, clarification: true });
            };

            filter.onBack = function () {
                self.start();
            };

            filter.onSelect = function (type, a, b) {
                if (type === 'filter') {
                    if (a.reset) {
                        Lampa.Select.close();
                        var c = getChoice();
                        c.season = 0;
                        c.season_key = '';
                        c.voice = '';
                        saveChoice(c);
                        self.display();
                    } else if (a.stype && b) {
                        var choice = getChoice();
                        if (a.stype === 'season') choice.season_key = b.value;
                        if (a.stype === 'voice') {
                            choice.voice = b.value;
                            Lampa.Storage.set(KEY.last_voice, b.value);
                        }
                        saveChoice(choice);
                        self.display();
                    }
                } else if (type === 'sort') {
                    // Джерело одне — Filmix, тож просто закриваємо меню.
                    Lampa.Select.close();
                    self.start();
                }
            };

            if (filter.addButtonBack) filter.addButtonBack();

            filter.render().find('.filter--sort span').text('Джерело');

            files.appendFiles(scroll.render());
            files.appendHead(filter.render());

            scroll.body().addClass('torrent-list');
            scroll.minus(files.render().find('.explorer__files-head'));

            this.buildFilter();
            this.load();
        };

        /* ---------- пошук і завантаження ---------- */

        this.load = function () {
            this.reset();
            this.activity.loader(true);

            var matches = Lampa.Storage.cache(KEY.match, 3000, {});
            var key = cardKey(movie);

            function merge(list, results) {
                results.forEach(function (r) {
                    if (!find(list, function (c) { return String(c.id) === String(r.id); })) list.push(r);
                });
            }

            // Ручне уточнення пошуку — завжди шукаємо заново і даємо вибрати.
            if (object.clarification) {
                var id = Parser.postId(object.search);
                if (id) return this.openPost(id, true);

                // Додаємо знахідки сайту: там бувають новинки, яких пошук API ще не бачить.
                var addSite = function (all, err) {
                    api.siteSearch(object.search, function (extra) {
                        merge(all, extra);
                        if (all.length === 1) self.openPost(all[0].id, true);
                        else if (all.length) self.similars(all);
                        else if (err) self.fail(err);
                        else self.empty('За запитом «' + object.search + '» нічого не знайдено');
                    });
                };
                api.search(object.search, function (results) {
                    addSite(results);
                }, function (err) {
                    addSite([], err);
                });
                return;
            }

            if (matches[key]) return this.openPost(matches[key], false);

            var queries = [];
            [movie.original_title || movie.original_name, movie.title || movie.name].forEach(function (q) {
                if (q && queries.indexOf(q) === -1) queries.push(q);
            });

            var collected = [];
            var extraTitles = [];
            var askedRussian = false;
            var answered = false;
            var error = null;

            function next(i) {
                if (i >= queries.length) {
                    // Filmix російськомовний: якщо за назвами з картки збігу немає,
                    // пробуємо ще й російську назву з TMDB.
                    if (!askedRussian) {
                        askedRussian = true;
                        return self.getRussianTitle(function (ru) {
                            if (ru) {
                                extraTitles.push(ru);
                                if (queries.indexOf(ru) === -1) queries.push(ru);
                            }
                            next(i);
                        });
                    }

                    return searchSite(queries.length - 1);
                }

                api.search(queries[i], function (results) {
                    answered = true;
                    merge(collected, results);

                    var match = Parser.pickMatch(movie, collected, { titles: extraTitles, final: false });
                    if (match) self.openPost(match.id, true);
                    else next(i + 1);
                }, function (err) {
                    error = err;
                    next(i + 1);
                });
            }

            // Пошук API нічого певного не дав — питаємо сайт (від російської назви до оригінальної).
            function searchSite(i) {
                if (i < 0) return finishSearch();

                api.siteSearch(queries[i], function (results, failed) {
                    if (failed) return finishSearch(); // сайт недоступний — не чекаємо ще раз
                    if (results.length) answered = true;
                    merge(collected, results);

                    var match = Parser.pickMatch(movie, collected, { titles: extraTitles, final: false });
                    if (match) self.openPost(match.id, true);
                    else searchSite(i - 1);
                });
            }

            function finishSearch() {
                if (collected.length) {
                    var match = Parser.pickMatch(movie, collected, { titles: extraTitles });
                    if (match) return self.openPost(match.id, true);
                    return self.similars(collected);
                }
                if (!answered) return self.fail(error);
                return self.empty('На Filmix не знайдено «' + (movie.title || movie.name || '') + '»');
            }

            next(0);
        };

        this.getRussianTitle = function (call) {
            var src = movie.source || 'tmdb';
            if (!movie.id || (src !== 'tmdb' && src !== 'cub')) return call('');

            var screen = screenId;
            function done(title) {
                if (screen === screenId) call(title);
            }

            Lampa.Api.sources.tmdb.get((movie.name ? 'tv/' : 'movie/') + movie.id, { langs: 'ru' }, function (data) {
                done((data && (movie.name ? data.name : data.title)) || '');
            }, function () {
                done('');
            });
        };

        this.openPost = function (id, remember) {
            this.activity.loader(true);

            api.post(id, function (json) {
                if (!json || !json.player_links) return self.empty('Filmix не повернув посилань для цього тайтлу');

                if (remember) {
                    var matches = Lampa.Storage.cache(KEY.match, 3000, {});
                    matches[cardKey(movie)] = id;
                    Lampa.Storage.set(KEY.match, matches);
                }

                post = json;
                serial = Parser.isSerial(json);
                parsed = serial ? Parser.serial(json) : Parser.movie(json);

                // Filmix не віддає посилання на запити з «браузерним» User-Agent.
                // На Android запити нативні, деінде потрібен власний проксі (див. README).
                if (!Parser.hasLinks(json)) {
                    var usesProxy = getApiUrl() !== DEFAULT_API;
                    if (!Lampa.Platform.is('android') && !usesProxy) {
                        return self.empty('Filmix знайшов «' + (json.title || '') + '», але не віддав посилання цьому пристрою. ' +
                            'Filmix блокує запити з браузерів та Smart TV — потрібен ваш власний проксі ' +
                            '(Налаштування → FX Онлайн (Filmix) → Адреса API / ваш проксі, інструкція в README).', 'Немає посилань');
                    }
                    return self.empty('Filmix не повернув посилань для «' + (json.title || '') + '». Перевірте токен і підписку.', 'Немає посилань');
                }

                if (!getToken()) noty('FX Онлайн: токен Filmix не задано — якість буде обмежена');

                self.display();
            }, self.fail);
        };

        /* ---------- фільтр ---------- */

        this.buildFilter = function (filterItems) {
            var select = [];

            if (filterItems) {
                select.push({ title: 'Скинути фільтр', reset: true });

                if (filterItems.voice && filterItems.voice.length) {
                    select.push({
                        title: 'Переклад',
                        subtitle: filterItems.voice_current,
                        stype: 'voice',
                        items: filterItems.voice
                    });
                }

                if (filterItems.season && filterItems.season.length) {
                    select.push({
                        title: 'Сезон',
                        subtitle: filterItems.season_current,
                        stype: 'season',
                        items: filterItems.season
                    });
                }
            }

            filter.set('filter', select.length > 1 ? select : []);
            filter.set('sort', [{ title: 'Filmix', source: 'filmix', selected: true }]);

            var chosen = [];
            if (filterItems && filterItems.season_current) chosen.push(filterItems.season_current);
            if (filterItems && filterItems.voice_current) chosen.push(filterItems.voice_current);

            filter.chosen('filter', chosen);
            filter.chosen('sort', ['Filmix']);

            bindFilterClicks();
        };

        // Lampa вішає обробник кліку мишею лише на елементи, що вже мали клас «selector»
        // у момент появи в DOM (через MutationObserver). Кнопка «Фільтр» отримує цей клас
        // пізніше — тому перевставляємо її, щоб Lampa побачила і прив'язала клік.
        function bindFilterClicks() {
            filter.render().find('.filter--filter, .filter--sort, .filter--search').each(function () {
                if (this.bind_events || !this.classList.contains('selector') || !this.parentNode) return;
                var parent = this.parentNode;
                var next = this.nextSibling;
                parent.removeChild(this);
                parent.insertBefore(this, next);
            });
        }

        /* ---------- відображення ---------- */

        this.display = function () {
            this.reset();

            if (!parsed) return this.empty();

            if (serial) this.displaySerial();
            else this.displayMovie();
        };

        this.displayMovie = function () {
            this.buildFilter(null);

            if (!parsed.length) return this.empty('Немає доступних озвучок');

            var max = getMaxQuality();
            var choice = getChoice();

            parsed.forEach(function (entry) {
                var best = Parser.streams(entry, max).best;
                var item = { title: entry.voice, voice: entry.voice, quality: best ? best + 'p' : '', entry: entry };
                var hash = hashTimeline(movie);
                var info = [];
                if (movie.release_date) info.push(Lampa.Utils.parseTime(movie.release_date).full);
                info.push(item.voice);

                self.drawItem({
                    item: item,
                    hash_viewed: Lampa.Utils.hash(hash + '|' + item.voice),
                    timeline: Lampa.Timeline.view(hash, Lampa.Timeline.link(movie)),
                    time: movie.runtime ? Lampa.Utils.secondsToTime(movie.runtime * 60, true) : (post.duration ? Lampa.Utils.secondsToTime(post.duration * 60, true) : ''),
                    info: info,
                    image: movie.backdrop_path ? Lampa.TMDB.image('t/p/w300' + movie.backdrop_path) : '',
                    focus: choice.movie_voice === item.voice,
                    onMark: function () {
                        var c = getChoice();
                        c.movie_voice = item.voice;
                        saveChoice(c);
                    }
                });
            });

            this.finish();
        };

        this.displaySerial = function () {
            var seasons = parsed.seasons;
            if (!seasons.length) {
                this.buildFilter(null);
                return this.empty('Немає доступних серій');
            }

            var choice = getChoice();

            // Сезон (за ключем Filmix; для старих збережень — за номером)
            var season = find(seasons, function (s) { return s.key === String(choice.season_key); }) ||
                find(seasons, function (s) { return s.number > 0 && s.number === choice.season; }) ||
                seasons[0];
            var multiSeason = seasons.length > 1;

            // Озвучка: збережена для цього серіалу → остання вибрана взагалі → перша
            var preferred = choice.voice || Lampa.Storage.get(KEY.last_voice, '');
            var voice = find(season.voices, function (v) { return v.voice === preferred; }) ||
                find(season.voices, function (v) { return normalize(v.voice) === normalize(preferred); }) ||
                season.voices[0];

            choice.season = season.number;
            choice.season_key = season.key;
            choice.voice = voice.voice;
            saveChoice(choice);

            this.buildFilter({
                // Один сезон — пункт «Сезон» у фільтрі не потрібен.
                season: multiSeason ? seasons.map(function (s) {
                    return { title: s.label, value: s.key, selected: s.key === season.key };
                }) : [],
                season_current: multiSeason ? season.label : '',
                voice: season.voices.map(function (v) {
                    return { title: v.voice, value: v.voice, selected: v.voice === voice.voice };
                }),
                voice_current: voice.voice
            });

            var screen = screenId;
            this.getEpisodes(season.number, function (tmdb) {
                if (screen !== screenId) return;

                var max = getMaxQuality();
                var playlist = [];
                var rows = [];

                voice.episodes.forEach(function (ep) {
                    var meta = find(tmdb, function (e) { return e.episode_number === ep.episode; });
                    var s = Parser.streams(ep, max);
                    var hash = hashTimeline(movie, ep.season, ep.episode);

                    var info = [];
                    if (meta && meta.air_date) info.push(Lampa.Utils.parseTime(meta.air_date).full);
                    info.push(voice.voice);

                    var row = {
                        item: {
                            title: episodeTitle(ep.episode, meta && meta.name),
                            voice: voice.voice,
                            season: ep.season,
                            episode: ep.episode,
                            quality: s.best ? s.best + 'p' : '',
                            entry: ep
                        },
                        hash_viewed: Lampa.Utils.hash(hash + '|' + voice.voice),
                        timeline: Lampa.Timeline.view(hash, Lampa.Timeline.link(movie, ep.season, ep.episode)),
                        time: meta && meta.runtime ? Lampa.Utils.secondsToTime(meta.runtime * 60, true) : '',
                        rating: meta && meta.vote_average ? parseFloat(meta.vote_average).toFixed(1) : '',
                        info: info,
                        image: meta && meta.still_path ? Lampa.TMDB.image('t/p/w300' + meta.still_path) : '',
                        episode_number: ep.episode,
                        focus: choice.last_episode[season.key] === ep.episode,
                        playlist: playlist,
                        onMark: function () {
                            var c = getChoice();
                            c.last_episode[season.key] = ep.episode;
                            saveChoice(c);
                        }
                    };

                    rows.push(row);
                    playlist.push(self.playElement(row, true));
                });

                rows.forEach(function (row) { self.drawItem(row); });

                self.finish();
            });
        };

        // Назви/кадри серій з TMDB (якщо картка з TMDB).
        this.getEpisodes = function (season, call) {
            if (!(season > 0)) return call([]);
            if (tmdbEpisodes[season]) return call(tmdbEpisodes[season]);

            var src = movie.source || 'tmdb';
            if (typeof movie.id !== 'number' || !movie.name || (src !== 'tmdb' && src !== 'cub')) return call([]);

            Lampa.Api.sources.tmdb.get('tv/' + movie.id + '/season/' + season, {}, function (data) {
                tmdbEpisodes[season] = (data && data.episodes) || [];
                call(tmdbEpisodes[season]);
            }, function () {
                call([]);
            });
        };

        // forPlaylist: елемент плейлиста — без картки (зовнішні плеєри на iOS/Android
        // серіалізують плейлист у JSON, тож він має бути легким і без циклічних посилань).
        this.playElement = function (row, forPlaylist) {
            var s = Parser.streams(row.item.entry, getMaxQuality());
            var el = {
                title: serial ? (movie.name || movie.title) + ' — ' + row.item.title : (movie.title || movie.name) + ' (' + row.item.voice + ')',
                url: s.url,
                timeline: row.timeline
            };
            if (!forPlaylist) el.card = movie;
            if (s.quality) el.quality = s.quality;
            HttpFallback.attach(el, row.playlist);

            var subs = Parser.subtitles(row.item.entry.raw);
            if (subs.length) el.subtitles = subs;

            if (serial) {
                el.season = row.item.season;
                el.episode = row.item.episode;
            }
            return el;
        };

        this.drawItem = function (row) {
            var item = row.item;
            var viewedList = Lampa.Storage.cache(KEY.viewed, 5000, []);

            var html = Lampa.Template.get('fxo_item', {
                title: esc(item.title),
                time: esc(row.time || ''),
                quality: esc(item.quality),
                info: infoLine(row.info, row.rating)
            });

            var imgBox = html.find('.fxo-item__img');
            var loader = html.find('.fxo-item__loader');
            // Прибрати лоадер і показати номер серії (для серіалів).
            function imageDone() {
                loader.remove();
                if (row.episode_number) imgBox.append('<div class="fxo-item__episode">' + pad2(row.episode_number) + '</div>');
            }

            if (row.image) {
                var img = html.find('img')[0];
                img.onload = function () {
                    imgBox.css('background-image', 'url("' + String(row.image).replace(/"/g, '%22') + '")');
                    imageDone();
                };
                img.onerror = imageDone;
                img.src = row.image;
                images.push(img);
            } else {
                imageDone();
            }

            html.find('.fxo-item__timeline').append(Lampa.Timeline.render(row.timeline));

            function setViewedIcon(on) {
                html.find('.fxo-item__viewed').remove();
                if (on) imgBox.append('<div class="fxo-item__viewed">' + Lampa.Template.get('icon_viewed', {}, true) + '</div>');
            }

            setViewedIcon(viewedList.indexOf(row.hash_viewed) !== -1);

            row.mark = function () {
                var list = Lampa.Storage.cache(KEY.viewed, 5000, []);
                if (list.indexOf(row.hash_viewed) === -1) {
                    list.push(row.hash_viewed);
                    Lampa.Storage.set(KEY.viewed, list);
                }
                setViewedIcon(true);
                if (row.onMark) row.onMark();
            };

            row.unmark = function () {
                var list = Lampa.Storage.cache(KEY.viewed, 5000, []);
                var i = list.indexOf(row.hash_viewed);
                if (i !== -1) {
                    list.splice(i, 1);
                    Lampa.Storage.set(KEY.viewed, list);
                }
                setViewedIcon(false);
            };

            row.timeclear = function () {
                row.timeline.percent = 0;
                row.timeline.time = 0;
                row.timeline.duration = 0;
                Lampa.Timeline.update(row.timeline);
            };

            html.on('hover:enter', function () {
                self.play(row);
            }).on('hover:focus', function (e) {
                last = e.target;
                scroll.update($(e.target), true);
            }).on('hover:long', function () {
                self.contextMenu(row);
            });

            if (row.focus) last = html[0];

            scroll.append(html);
        };

        this.play = function (row) {
            var first = this.playElement(row);

            if (!first.url) return noty('Не вдалося отримати посилання');

            if (movie.id) Lampa.Favorite.add('history', movie, 100);

            // Плейлист — для ручного перемикання серій у плеєрі. Його елементи — окремі
            // об'єкти, а НЕ сам `first`: інакше first.playlist містить first, і зовнішній
            // плеєр (iOS) падає на JSON.stringify з «cyclic structures».
            var list = row.playlist && row.playlist.length > 1 ? row.playlist.slice() : [this.playElement(row, true)];

            if (list.length > 1) first.playlist = list;

            Lampa.Player.play(first);
            Lampa.Player.playlist(list);

            row.mark();
        };

        this.contextMenu = function (row) {
            var enabled = Lampa.Controller.enabled().name;
            var s = Parser.streams(row.item.entry, getMaxQuality());
            var menu = [];

            if (Lampa.Platform.is('android')) menu.push({ title: 'Запустити — Android плеєр', player: 'android' });
            if (Lampa.Platform.is('webos')) menu.push({ title: 'Запустити — WebOS плеєр', player: 'webos' });
            menu.push({ title: 'Запустити — плеєр Lampa', player: 'lampa' });

            menu.push({ title: 'Відео', separator: true });
            menu.push({ title: 'Позначити переглянутим', mark: true });
            menu.push({ title: 'Зняти позначку', unmark: true });
            menu.push({ title: 'Скинути тайм-код', timeclear: true });
            menu.push({ title: 'Копіювати посилання', copylink: true });

            Lampa.Select.show({
                title: 'Дія',
                items: menu,
                onBack: function () {
                    Lampa.Controller.toggle(enabled);
                },
                onSelect: function (a) {
                    if (a.mark) row.mark();
                    if (a.unmark) row.unmark();
                    if (a.timeclear) row.timeclear();

                    Lampa.Controller.toggle(enabled);

                    if (a.player) {
                        Lampa.Player.runas(a.player);
                        self.play(row);
                    }

                    if (a.copylink) {
                        var links = [];
                        if (s.quality) each(s.quality, function (q, url) { links.push({ title: q, url: url }); });
                        else links.push({ title: s.best ? s.best + 'p' : 'Посилання', url: s.url });

                        Lampa.Select.show({
                            title: 'Посилання',
                            items: links,
                            onBack: function () { Lampa.Controller.toggle(enabled); },
                            onSelect: function (b) {
                                Lampa.Utils.copyTextToClipboard(b.url, function () {
                                    noty('Посилання скопійовано');
                                }, function () {
                                    noty('Помилка копіювання');
                                });
                                Lampa.Controller.toggle(enabled);
                            }
                        });
                    }
                }
            });
        };

        // Кілька схожих результатів — даємо вибрати вручну.
        this.similars = function (results) {
            this.reset();
            this.buildFilter(null);

            Parser.rank(movie, results).forEach(function (r) {
                var info = [];
                if (r.year) info.push(String(r.year));
                if (r.countries && r.countries.length) info.push(r.countries.join(', '));
                if (r.categories && r.categories.length) info.push(r.categories.slice(0, 3).join(', '));
                if (r.quality) info.push(String(r.quality));

                var name = r.title + (r.original_title && r.original_title !== r.title ? ' / ' + r.original_title : '');
                var html = Lampa.Template.get('fxo_folder', {
                    title: esc(name),
                    info: infoLine(info)
                });

                html.on('hover:enter', function () {
                    self.openPost(r.id, true);
                }).on('hover:focus', function (e) {
                    last = e.target;
                    scroll.update($(e.target), true);
                });

                scroll.append(html);
            });

            this.finish();
        };

        // Екран-повідомлення (нічого не знайдено / помилка) з однією кнопкою.
        function message(title, textHtml, buttonText, onButton) {
            self.reset();

            var html = Lampa.Template.get('fxo_empty', { title: esc(title), text: textHtml });

            html.find('.fxo-empty__search').text(buttonText).on('hover:enter', onButton).on('hover:focus', function (e) {
                last = e.target;
            });

            scroll.append(html);
            self.finish();
        }

        this.empty = function (text, title) {
            message(title || 'Нічого не знайдено', esc(text || 'Спробуйте уточнити пошук'), 'Уточнити пошук', function () {
                filter.render().find('.filter--search').trigger('hover:enter');
            });
        };

        this.fail = function (err) {
            message('Filmix не відповідає',
                esc(err || 'Помилка мережі') + '<br>Перевірте інтернет, токен або адресу API у налаштуваннях.',
                'Спробувати ще', function () { self.load(); });
        };

        // Перший показ — передаємо фокус екрану; далі лише оновлюємо колекцію,
        // якщо фокус уже в списку (щоб не закривати відкрите меню фільтра).
        this.finish = function () {
            this.activity.loader(false);

            if (!shown) {
                shown = true;
                this.activity.toggle();
            } else {
                Lampa.Controller.enable('content');
            }
        };

        this.reset = function () {
            screenId++;
            last = false;
            images.forEach(function (img) {
                img.onload = function () {};
                img.onerror = function () {};
                img.src = '';
            });
            images = [];
            scroll.clear();
            scroll.reset && scroll.reset();
        };

        /* ---------- керування пультом ---------- */

        this.start = function () {
            if (Lampa.Activity.active().activity !== this.activity) return;

            if (!initialized) {
                initialized = true;
                this.initialize();
            }

            Lampa.Background.immediately(Lampa.Utils.cardImgBackgroundBlur(movie));

            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(scroll.render(), files.render());
                    Lampa.Controller.collectionFocus(last || false, scroll.render());
                },
                up: function () {
                    if (Navigator.canmove('up')) Navigator.move('up');
                    else Lampa.Controller.toggle('head');
                },
                down: function () {
                    Navigator.move('down');
                },
                right: function () {
                    if (Navigator.canmove('right')) Navigator.move('right');
                    else if (filter.get('filter').length) filter.show('Фільтр', 'filter');
                },
                left: function () {
                    if (Navigator.canmove('left')) Navigator.move('left');
                    else Lampa.Controller.toggle('menu');
                },
                back: this.back
            });

            Lampa.Controller.toggle('content');
        };

        this.render = function () {
            return files.render();
        };

        this.back = function () {
            Lampa.Activity.backward();
        };

        this.pause = function () {};
        this.stop = function () {};

        this.destroy = function () {
            api.clear();
            this.reset();
            files.destroy();
            scroll.destroy();
            filter.destroy && filter.destroy();
            post = null;
            parsed = null;
        };
    }

    /* ------------------------------------------------------------------ */
    /*  Шаблони і стилі                                                   */
    /* ------------------------------------------------------------------ */

    function addTemplates() {
        Lampa.Template.add('fxo_item',
            '<div class="fxo-item selector">' +
                '<div class="fxo-item__img"><img alt=""><div class="fxo-item__loader"></div></div>' +
                '<div class="fxo-item__body">' +
                    '<div class="fxo-item__head">' +
                        '<div class="fxo-item__title">{title}</div>' +
                        '<div class="fxo-item__time">{time}</div>' +
                    '</div>' +
                    '<div class="fxo-item__timeline"></div>' +
                    '<div class="fxo-item__footer">' +
                        '<div class="fxo-item__info">{info}</div>' +
                        '<div class="fxo-item__quality">{quality}</div>' +
                    '</div>' +
                '</div>' +
            '</div>');

        Lampa.Template.add('fxo_folder',
            '<div class="fxo-item fxo-item--folder selector">' +
                '<div class="fxo-item__folder">' +
                    '<svg viewBox="0 0 128 112" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                        '<rect y="20" width="128" height="92" rx="13" fill="white"></rect>' +
                        '<path d="M29.9963 8H98.0037C96.0446 3.3021 91.4079 0 86 0H42C36.5921 0 31.9555 3.3021 29.9963 8Z" fill="white" fill-opacity="0.23"></path>' +
                        '<rect x="11" y="8" width="106" height="76" rx="13" fill="white" fill-opacity="0.51"></rect>' +
                    '</svg>' +
                '</div>' +
                '<div class="fxo-item__body">' +
                    '<div class="fxo-item__title">{title}</div>' +
                    '<div class="fxo-item__footer"><div class="fxo-item__info">{info}</div></div>' +
                '</div>' +
            '</div>');

        Lampa.Template.add('fxo_empty',
            '<div class="fxo-empty">' +
                '<div class="fxo-empty__title">{title}</div>' +
                '<div class="fxo-empty__text">{text}</div>' +
                '<div class="fxo-empty__buttons"><div class="fxo-empty__search selector">Уточнити пошук</div></div>' +
            '</div>');
    }

    // Flex із запасними варіантами для старих рушіїв Smart TV (Tizen/WebOS/Orsay):
    // спершу старий синтаксис -webkit-box (2009), далі -webkit-flex, -ms і стандартний.
    // Так само робить і CSS самої Lampa (autoprefixer).
    var FLEX = 'display:-webkit-box;display:-webkit-flex;display:-ms-flexbox;display:flex;';
    var ALIGN_CENTER = '-webkit-box-align:center;-webkit-align-items:center;-ms-flex-align:center;align-items:center;';
    var PACK_BETWEEN = '-webkit-box-pack:justify;-webkit-justify-content:space-between;-ms-flex-pack:justify;justify-content:space-between;';
    var PACK_CENTER = '-webkit-box-pack:center;-webkit-justify-content:center;-ms-flex-pack:center;justify-content:center;';
    // width:0 + grow — елемент займає весь вільний простір і не розпирає рядок (працює і в -webkit-box).
    var GROW = 'width:0;-webkit-box-flex:1;-webkit-flex-grow:1;-ms-flex-positive:1;flex-grow:1;';
    var NOSHRINK = '-webkit-box-flex:0;-webkit-flex-shrink:0;-ms-flex-negative:0;flex-shrink:0;';
    var RADIUS = function (v) { return '-webkit-border-radius:' + v + ';border-radius:' + v + ';'; };

    var CSS =
        '.fxo-item{position:relative;' + RADIUS('.3em') + 'background-color:rgba(0,0,0,.3);' + FLEX + '}' +
        '.fxo-item+.fxo-item{margin-top:1.5em}' +
        '.fxo-item__img{position:relative;width:13em;' + NOSHRINK + 'min-height:8.2em;' + RADIUS('.3em') +
            'background-color:rgba(255,255,255,.05);background-repeat:no-repeat;background-position:center;' +
            '-webkit-background-size:cover;background-size:cover;overflow:hidden}' +
        // <img> лише вантажить кадр; показуємо його фоном блоку (object-fit старі ТВ не знають).
        '.fxo-item__img>img{position:absolute;top:0;left:0;width:1px;height:1px;opacity:0;visibility:hidden}' +
        '.fxo-item__loader{position:absolute;top:50%;left:50%;width:2em;height:2em;margin:-1em 0 0 -1em;background:url(./img/loader.svg) no-repeat center;-webkit-background-size:contain;background-size:contain}' +
        '.fxo-item__episode{position:absolute;top:0;left:0;right:0;bottom:0;' + FLEX + ALIGN_CENTER + PACK_CENTER + 'font-size:2em;text-shadow:0 0 .4em rgba(0,0,0,.6)}' +
        '.fxo-item__viewed{position:absolute;top:1em;left:1em;background:rgba(0,0,0,.45);' + RADIUS('100%') + 'padding:.25em;font-size:.76em}' +
        '.fxo-item__viewed>svg{width:1.5em!important;height:1.5em!important}' +
        '.fxo-item__body{padding:1.2em;line-height:1.3;position:relative;' + GROW + 'min-width:0}' +
        '.fxo-item__head,.fxo-item__footer{' + FLEX + ALIGN_CENTER + PACK_BETWEEN + '}' +
        '.fxo-item__title{font-size:1.7em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
        '.fxo-item__head .fxo-item__title{' + GROW + '}' +
        '.fxo-item__time{padding-left:2em;white-space:nowrap;' + NOSHRINK + '}' +
        '.fxo-item__timeline{margin:.8em 0}' +
        '.fxo-item__timeline>.time-line{display:block!important}' +
        '.fxo-item__info{' + FLEX + ALIGN_CENTER + 'overflow:hidden;white-space:nowrap;' + GROW + '}' +
        '.fxo-item__info>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
        '.fxo-item__quality{padding-left:1em;white-space:nowrap;' + NOSHRINK + '}' +
        '.fxo-item__folder{padding:1em;' + NOSHRINK + '}' +
        '.fxo-item__folder>svg{width:4.4em!important;height:4.4em!important}' +
        '.fxo-item--folder .fxo-item__footer{margin-top:.8em}' +
        '.fxo-split{font-size:.8em;margin:0 1em;' + NOSHRINK + '}' +
        '.fxo-rate{font-weight:600;' + NOSHRINK + '}' +
        '.fxo-item.focus::after{content:"";position:absolute;top:-.6em;left:-.6em;right:-.6em;bottom:-.6em;' + RADIUS('.7em') + 'border:solid .3em #fff;z-index:-1;pointer-events:none}' +
        '.fxo-empty{line-height:1.4;padding:1em 0}' +
        '.fxo-empty__title{font-size:1.8em;margin-bottom:.3em}' +
        '.fxo-empty__text{font-size:1.2em;font-weight:300;margin-bottom:1.6em}' +
        '.fxo-empty__buttons{' + FLEX + '}' +
        '.fxo-empty__search{background:rgba(0,0,0,.3);font-size:1.2em;padding:.5em 1.2em;' + RADIUS('.2em') + '}' +
        '.fxo-empty__search.focus{background:#fff;color:#000}' +
        '.fxo-code{font-size:3em;text-align:center;letter-spacing:.15em;padding:.4em 0;font-weight:600}' +
        '.fxo-code-text{text-align:center;line-height:1.5}' +
        '@media screen and (max-width:480px){.fxo-item__img{width:7em;min-height:6em}.fxo-item__title{font-size:1.4em}.fxo-item__body{padding:.8em 1.2em}}';

    function addStyles() {
        if (document.getElementById('fxonline-style')) return;
        var style = document.createElement('style');
        style.id = 'fxonline-style';
        style.type = 'text/css';
        style.appendChild(document.createTextNode(CSS));
        document.head.appendChild(style);
    }

    /* ------------------------------------------------------------------ */
    /*  Запуск екрану і кнопка «Дивитись»                                 */
    /* ------------------------------------------------------------------ */

    var ICON = '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<rect x="2" y="2" width="20" height="20" rx="4" stroke="currentColor" stroke-width="2"/>' +
        '<path d="M9 7.5v9l7.5-4.5z" fill="currentColor"/>' +
        '</svg>';

    function openOnline(movie) {
        Lampa.Activity.push({
            url: '',
            title: TITLE,
            component: COMPONENT,
            search: movie.title || movie.name,
            search_one: movie.title || movie.name,
            search_two: movie.original_title || movie.original_name,
            movie: movie,
            page: 1
        });
    }

    function addWatchButton(e) {
        if (e.type !== 'complite') return;

        var render = e.object && e.object.activity && e.object.activity.render ? e.object.activity.render() : e.body;
        if (!render || render.find('.view--fxonline').length) return;

        var btn = $('<div class="full-start__button selector view--fxonline" data-subtitle="Filmix · v' + VERSION + '">' +
            ICON + '<span>' + TITLE + '</span></div>');

        btn.on('hover:enter', function () {
            openOnline(e.data.movie);
        });

        var torrent = render.find('.view--torrent');
        if (torrent.length) torrent.after(btn);
        else render.find('.buttons--container').append(btn);
    }

    /* ------------------------------------------------------------------ */
    /*  Налаштування                                                      */
    /* ------------------------------------------------------------------ */

    var settingsStatusEl = null;
    var authTimer = null;

    function refreshStatus() {
        if (settingsStatusEl) settingsStatusEl.find('.settings-param__descr').text(profileText());
    }

    // probe = true: лише перевірити (під час очікування коду), не чіпаючи збережений статус.
    function checkAuth(token, silent, done, probe) {
        var api = new FilmixApi();
        api.profile(token, function (json) {
            if (json && json.user_data && json.user_data.login) {
                Lampa.Storage.set(KEY.profile, json.user_data);
                refreshStatus();
                if (!silent) noty('Filmix: ' + profileText());
                done && done(true);
            } else {
                if (!probe) {
                    Lampa.Storage.set(KEY.profile, {});
                    refreshStatus();
                }
                if (!silent) noty('Filmix: токен не авторизовано');
                done && done(false);
            }
        }, function (err) {
            if (!silent) noty('Filmix: ' + (err || 'помилка мережі'));
            done && done(false);
        });
    }

    function startCodeAuth() {
        var api = new FilmixApi();
        var code = '';
        var pending = '';
        var enabled = Lampa.Controller.enabled().name;

        var modal = $('<div>' +
            '<div class="fxo-code-text">Відкрийте на сайті Filmix (у своєму акаунті) сторінку <b>/consoles</b> і введіть код:</div>' +
            '<div class="fxo-code selector">…</div>' +
            '<div class="fxo-code-text">Чекаємо підтвердження. Натисніть на код, щоб скопіювати.</div>' +
            '</div>');

        function stop() {
            clearInterval(authTimer);
            authTimer = null;
        }

        Lampa.Modal.open({
            title: 'Авторизація Filmix',
            html: modal,
            size: 'medium',
            onBack: function () {
                stop();
                Lampa.Modal.close();
                Lampa.Controller.toggle(enabled);
            },
            onSelect: function () {
                if (code) {
                    Lampa.Utils.copyTextToClipboard(code, function () {
                        noty('Код скопійовано');
                    }, function () {});
                }
            }
        });

        api.tokenRequest(function (json) {
            if (json && json.code && json.user_code) {
                pending = json.code;
                code = json.user_code;
                modal.find('.fxo-code').text(code);

                stop();
                authTimer = setInterval(function () {
                    if (!modal.closest('body').length) return stop(); // вікно закрили іншим способом
                    checkAuth(pending, true, function (ok) {
                        if (!ok || !authTimer) return;
                        stop();
                        Lampa.Storage.set(KEY.token, pending);
                        Lampa.Modal.close();
                        Lampa.Controller.toggle(enabled);
                        refreshStatus();
                        updateTokenLabel();
                        noty('Filmix підключено: ' + profileText());
                    }, true);
                }, 5000);
            } else {
                modal.find('.fxo-code').text('Помилка');
                noty('Filmix не видав код авторизації');
            }
        }, function (err) {
            modal.find('.fxo-code').text('Помилка');
            noty('Filmix: ' + (err || 'помилка мережі'));
        });
    }

    function enterToken() {
        var enabled = Lampa.Controller.enabled().name;

        Lampa.Input.edit({
            title: 'Токен Filmix',
            value: '',
            free: true,
            nosave: true,
            nomic: true
        }, function (value) {
            value = String(value || '').trim();
            Lampa.Controller.toggle(enabled);
            if (!value) return;

            Lampa.Storage.set(KEY.token, value);
            Lampa.Storage.set(KEY.profile, {});
            refreshStatus();
            updateTokenLabel();
            checkAuth(value, false);
        });
    }

    var tokenLabelEl = null;

    function updateTokenLabel() {
        if (tokenLabelEl) tokenLabelEl.find('.settings-param__name').text('Ввести токен (' + (getToken() ? 'задано' : 'не задано') + ')');
    }

    function addSettings() {
        Lampa.SettingsApi.addComponent({
            component: COMPONENT,
            name: 'FX Онлайн (Filmix)',
            icon: '<svg height="57" viewBox="0 0 58 57" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                '<path d="M20 20.3735V45H26.8281V34.1262H36.724V26.9806H26.8281V24.3916C26.8281 21.5955 28.9062 19.835 31.1823 19.835H39V13H26.8281C23.6615 13 20 15.4854 20 20.3735Z" fill="white"/>' +
                '<rect x="2" y="2" width="54" height="53" rx="5" stroke="white" stroke-width="4"/></svg>'
        });

        Lampa.SettingsApi.addParam({
            component: COMPONENT,
            param: { name: 'fxo_status', type: 'static' },
            field: { name: 'Статус', description: profileText() },
            onRender: function (item) {
                settingsStatusEl = item;
                refreshStatus();
            }
        });

        Lampa.SettingsApi.addParam({
            component: COMPONENT,
            param: { name: 'fxo_auth_code', type: 'button' },
            field: { name: 'Запустити авторизацію (код)', description: 'Отримати код і підтвердити його на сайті Filmix → /consoles' },
            onChange: startCodeAuth
        });

        Lampa.SettingsApi.addParam({
            component: COMPONENT,
            param: { name: 'fxo_token_enter', type: 'button' },
            field: { name: 'Ввести токен', description: 'Вставити вже наявний токен (user_dev_token)' },
            onRender: function (item) {
                tokenLabelEl = item;
                updateTokenLabel();
            },
            onChange: enterToken
        });

        Lampa.SettingsApi.addParam({
            component: COMPONENT,
            param: { name: 'fxo_auth_check', type: 'button' },
            field: { name: 'Перевірити авторизацію' },
            onChange: function () {
                if (!getToken()) return noty('Токен не задано');
                checkAuth(getToken(), false);
            }
        });

        Lampa.SettingsApi.addParam({
            component: COMPONENT,
            param: { name: 'fxo_auth_reset', type: 'button' },
            field: { name: 'Скинути токен', description: 'Видалити токен і статус з цього пристрою' },
            onChange: function () {
                Lampa.Storage.set(KEY.token, '');
                Lampa.Storage.set(KEY.profile, {});
                refreshStatus();
                updateTokenLabel();
                noty('Токен видалено');
            }
        });

        Lampa.SettingsApi.addParam({
            component: COMPONENT,
            param: {
                name: KEY.max_quality,
                type: 'select',
                values: {
                    auto: 'Авто (за підпискою)',
                    '2160': '2160p (4K)',
                    '1440': '1440p',
                    '1080': '1080p',
                    '720': '720p',
                    '480': '480p'
                },
                default: 'auto'
            },
            field: {
                name: 'Максимальна якість',
                description: 'Авто: PRO+ → 4K, PRO → 1080p, без підписки → 720p. Якщо ваша PRO дає 4K — оберіть 2160p.'
            }
        });

        Lampa.SettingsApi.addParam({
            component: COMPONENT,
            param: { name: KEY.api, type: 'input', values: '', default: '', placeholder: DEFAULT_API },
            field: {
                name: 'Адреса API / ваш проксі',
                description: 'Порожньо = напряму до Filmix (працює в Android-застосунку). Для браузера та Smart TV вкажіть адресу свого проксі, напр. https://xxx.workers.dev/СЕКРЕТ/'
            }
        });
    }

    /* ------------------------------------------------------------------ */
    /*  Старт плагіна                                                     */
    /* ------------------------------------------------------------------ */

    function start() {
        addTemplates();
        addStyles();

        Lampa.Component.add(COMPONENT, Component);

        // Пункт у контекстному меню картки (утримання OK) → «Плагіни»
        Lampa.Manifest.plugins = {
            type: 'video',
            version: VERSION,
            name: TITLE,
            description: 'Фільми і серіали з Filmix',
            component: COMPONENT,
            onContextMenu: function () {
                return { name: TITLE, description: 'Filmix' };
            },
            onContextLauch: function (movie) {
                openOnline(movie);
            }
        };

        Lampa.Listener.follow('full', addWatchButton);

        // Відео відкрилося: якщо через запасний http — кажемо про це.
        Lampa.PlayerVideo.listener.follow('loadeddata', function () {
            if (HttpFallback.active(Lampa.Player.playdata())) noty('Відео йде через http');
        });

        addSettings();

        // Тихо оновлюємо статус підписки при старті (визначає «Авто»-якість).
        if (getToken()) checkAuth(getToken(), true);
    }

    // Версія і парсер доступні ззовні — для автоперевірок (tools/check.js).
    window.fxonline = {
        version: VERSION,
        parser: Parser,
        httpFallback: HttpFallback,
        episodeTitle: episodeTitle
    };

    if (window.appready) start();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') start();
        });
    }
})();