/*
 * Ваш власний проксі для API Filmix на Cloudflare Workers (безкоштовний тариф).
 *
 * Навіщо: API Filmix не віддає посилання, якщо User-Agent схожий на браузер. Браузери й Smart TV
 * не дозволяють сторінці змінити User-Agent, тож цей Worker пересилає запити плагіна до Filmix
 * з «застосунковим» User-Agent.
 *
 * Безпека:
 *   - пересилає ТІЛЬКИ GET на http://filmixapp.cyou/api/v2/<метод> (не відкритий проксі);
 *   - нічого не зберігає і не логує;
 *   - доступ тільки за секретом у шляху: https://<ваш-worker>.workers.dev/<SECRET>/
 *     SECRET задається як змінна Worker'а (Settings → Variables and Secrets → тип Secret).
 *
 * У плагіні: «Адреса API / ваш проксі» → https://<ваш-worker>.workers.dev/<SECRET>/
 */

const UPSTREAM = 'http://filmixapp.cyou/api/v2/';
const USER_AGENT = 'okhttp/4.12.0';

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': '*'
};

export default {
    async fetch(request, env) {
        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

        const secret = env.SECRET;
        if (!secret) return new Response('SECRET is not configured', { status: 500, headers: CORS });

        const url = new URL(request.url);
        const prefix = '/' + secret + '/';

        if (request.method !== 'GET' || !url.pathname.startsWith(prefix)) {
            return new Response('not found', { status: 404, headers: CORS });
        }

        const method = url.pathname.slice(prefix.length); // search | post/123 | user_profile | token_request
        if (!/^[a-z_]+(\/[\w-]+)?$/i.test(method)) {
            return new Response('bad path', { status: 400, headers: CORS });
        }

        const target = UPSTREAM + method + url.search;

        let upstream;
        try {
            upstream = await fetch(target, {
                headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' }
            });
        } catch (e) {
            return new Response('upstream error', { status: 502, headers: CORS });
        }

        const headers = new Headers(CORS);
        headers.set('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
        headers.set('Cache-Control', 'no-store');

        return new Response(upstream.body, { status: upstream.status, headers });
    }
};
