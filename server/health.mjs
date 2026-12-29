export const HEALTH_PATH = '/health';

export function configureHealth(app) {
    app.get(HEALTH_PATH, (c) => c.text('OK'));
}
