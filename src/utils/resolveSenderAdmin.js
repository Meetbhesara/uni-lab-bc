const User = require('../models/User');

/**
 * Resolve authenticated admin user (id + display name) for sentBy / sentById audit logging.
 */
const resolveSenderAdmin = async (req) => {
    const adminId = req.user?.id || req.user?._id || req.body?.adminId || null;
    let senderName = (req.body?.sentByName || '').trim();
    if (adminId) {
        try {
            const adminUser = await User.findById(adminId).select('name contactPersonName email').lean();
            if (adminUser) {
                const dbName = (adminUser.name || adminUser.contactPersonName || adminUser.email || '').trim();
                if (dbName) senderName = dbName;
            }
        } catch (_) {}
    }
    if (!senderName && req.user) {
        senderName = (req.user.name || req.user.contactPersonName || req.user.email || '').trim();
    }
    return {
        adminId,
        senderAdminName: senderName || 'Admin'
    };
};

module.exports = resolveSenderAdmin;
