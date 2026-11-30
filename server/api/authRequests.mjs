const windowMs = 10 * 60 * 1000;
export const noStore = { 'Cache-Control': 'no-store' };

export function createAuthRateLimiter() {
    const attempts = new Map();
    let resetAt = 0;
    return function retryAfter(key, limit) {
        const now = Date.now();
        if (resetAt <= now) {
            attempts.clear();
            resetAt = now + windowMs;
        }
        const count = attempts.get(key) ?? 0;
        if (count >= limit || (!count && attempts.size >= 10_000)) {
            return Math.ceil((resetAt - now) / 1000);
        }
        attempts.set(key, count + 1);
        return 0;
    };
}

export async function readAuthBody(c) {
    if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type') ?? '')) return null;
    const reader = c.req.raw.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder();
    let body = '';
    let size = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) return JSON.parse(body + decoder.decode());
            size += value.byteLength;
            if (size > 8192) {
                void reader.cancel().catch(() => {});
                return null;
            }
            body += decoder.decode(value, { stream: true });
        }
    } catch {
        return null;
    }
}
