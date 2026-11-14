/**
 * 15-Minute Window Rate Limiter Middleware
 * Protects login, OTP requests, and phone verification endpoints against brute-force attacks.
 */
const createAuthRateLimiter = (options = {}) => {
    const windowMs = options.windowMs || 15 * 60 * 1000; // 15 minutes window
    const maxRequests = options.max || 10; // Max 10 attempts per 15 min per IP
    const tracker = new Map(); // ip -> { count, resetTime }

    // Periodic cleanup of expired records every 3 minutes
    const cleanupInterval = setInterval(() => {
        const now = Date.now();
        for (const [key, record] of tracker.entries()) {
            if (now > record.resetTime) {
                tracker.delete(key);
            }
        }
    }, 3 * 60 * 1000);
    cleanupInterval.unref();

    return (req, res, next) => {
        // Support proxies, Cloudflare, or direct socket
        const forwarded = req.headers['x-forwarded-for'];
        const ip = (forwarded ? forwarded.split(',')[0].trim() : (req.socket?.remoteAddress || req.ip || '127.0.0.1'));
        const now = Date.now();

        let record = tracker.get(ip);
        if (!record || now > record.resetTime) {
            record = {
                count: 1,
                resetTime: now + windowMs
            };
            tracker.set(ip, record);
        } else {
            record.count += 1;
        }

        const remaining = Math.max(0, maxRequests - record.count);
        const resetSeconds = Math.ceil((record.resetTime - now) / 1000);
        res.setHeader('X-RateLimit-Limit', maxRequests);
        res.setHeader('X-RateLimit-Remaining', remaining);
        res.setHeader('X-RateLimit-Reset', resetSeconds);

        if (record.count > maxRequests) {
            const minutesLeft = Math.ceil(resetSeconds / 60);
            return res.status(429).json({
                success: false,
                msg: `Too many login attempts. For security, please wait ${minutesLeft} minute${minutesLeft > 1 ? 's' : ''} before trying again.`,
                retryAfterMinutes: minutesLeft,
                retryAfterSeconds: resetSeconds
            });
        }

        next();
    };
};

module.exports = {
    createAuthRateLimiter,
    authRateLimiter: createAuthRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 })
};
