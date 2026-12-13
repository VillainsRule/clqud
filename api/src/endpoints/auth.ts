import { Elysia, status, t } from 'elysia';
import sessionStore from '../stores/sessionStore';

const auth = new Elysia({ name: 'auth' })
    .get('/api/auth', ({ request }) => {
        const origin = new URL(request.url).origin;
        return Response.redirect(`${process.env.VOAUTH_HOST}/oauth/v1?client_id=${process.env.VOAUTH_CLIENT_ID}&redirect_uri=${encodeURIComponent(`${origin}/api/auth/login/complete`)}`);
    })

    .get('/api/auth/status', ({ cookie: { session } }) => ({ loggedIn: !!session.value && sessionStore.has(session.value) }), { cookie: t.Object({ session: t.Optional(t.String()) }) })

    .get('/api/auth/login/complete', async ({ query: { code }, cookie: { session } }) => {
        try {
            if (!code) return status(400, { error: 'missing code' });

            const userReq = await fetch(`${process.env.VOAUTH_HOST}/api/v1/oauth/validate`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ appId: process.env.VOAUTH_CLIENT_ID, appSecret: process.env.VOAUTH_CLIENT_SECRET, code })
            });

            const userRes = await userReq.json() as { error: string } | { access: 'anyone' | 'list', user: { id: number, username: string } };
            if (!('user' in userRes)) return status(401, { error: userRes.error || 'invalid code' });

            if (userRes.access !== 'list') return status(401, { error: 'the configured voauth app does not have a specific allowlist for users, meaning anyone can log in. as a precaution, logins are disabled until you add the allowlist. to do so, visit your voauth dashboard and go to applications -> your clqud app -> users -> only people i add' });

            const newSession = sessionStore.create(userRes.user.username);

            session.value = newSession;
            session.httpOnly = true;
            session.path = '/';
            session.sameSite = 'lax';
            session.secure = true;

            return new Response(null, { status: 302, headers: { Location: '/' } });
        } catch (error) {
            console.error(error);
            return status(500, {});
        }
    }, { query: t.Object({ code: t.Optional(t.String()) }) })

    .post('/api/auth/logout', async ({ cookie: { session } }) => {
        if (!sessionStore.has(session.value)) return {};

        sessionStore.remove(session.value);

        session.value = '';
        session.httpOnly = true;
        session.path = '/';
        session.sameSite = 'strict';
        session.maxAge = 0;
        session.secure = true;

        return {};
    }, { cookie: t.Cookie({ session: t.String() }) })

export default auth;