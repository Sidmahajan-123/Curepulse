const { rateLimit } = require("express-rate-limit");

const createAuthRateLimit = ({ limit, windowMs }) => {
    return rateLimit({
        windowMs,
        limit,
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: {
            success: false,
            message: "Too many authentication attempts. Please try again later."
        }
    });
};

module.exports = createAuthRateLimit;
