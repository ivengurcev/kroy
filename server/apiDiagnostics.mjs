import { logger, setRequestLogContext } from './logger.mjs';

export const apiLog = logger.child({ module: 'api' });

// Keep the API's JSON error contract; framework errors outside handlers are logged by Hono.
export function withApiDiagnostics(handler, route) {
    return async (c) => {
        setRequestLogContext({ operation: handler.name || 'apiHandler' });
        try {
            return await handler(c);
        } catch (error) {
            apiLog.error({ route: `/api${route}`, status: 500, err: error }, 'Unhandled API exception');
            return c.json({ error: 'Internal server error' }, 500);
        }
    };
}
