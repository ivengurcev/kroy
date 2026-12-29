import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { logger, withRequestLogContext } from './logger.mjs';
import { HEALTH_PATH } from './health.mjs';

const httpLog = logger.child({ module: 'http' });

export function configureHttpLogging(app, log = httpLog) {
    app.use('*', async (c, next) => {
        const requestId = randomUUID();
        const { method, matchedRoutes } = c.req;
        // Route patterns are registered by the application; raw paths and queries can contain tokens.
        const route = matchedRoutes.find(({ path }) => path !== '*' && path !== '/*')?.path;
        const startedAt = performance.now();
        const outgoing = c.env?.outgoing;
        await withRequestLogContext({ requestId, method, route, operation: 'httpRequest' }, async () => {
            // Vyaz streams SSR directly to the Node response rather than through Hono.
            outgoing?.setHeader('X-Request-ID', requestId);
            await next();
            if (!outgoing?.headersSent) c.header('X-Request-ID', requestId);
            const { status } = c.res;
            if (route === HEALTH_PATH && (method === 'GET' || method === 'HEAD') && c.res.ok) return;
            const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
            log[level]({ status, durationMs: Math.round(performance.now() - startedAt) }, 'HTTP request completed');
        });
    });

    app.onError((error, c) => {
        if ('getResponse' in error) {
            const response = error.getResponse();
            const level = response.status >= 500 ? 'error' : 'warn';
            log[level]({ err: error, status: response.status }, 'HTTP request exception');
            return c.newResponse(response.body, response);
        }
        log.error({ err: error, status: 500 }, 'Unhandled HTTP exception');
        return c.text('Internal Server Error', 500);
    });
}
