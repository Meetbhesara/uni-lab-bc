const User = require('../models/User');

/**
 * Verifies against MongoDB that the authenticated caller has `isSuperAdmin === true`.
 * Must run after the `auth` JWT middleware.
 */
const verifySuperAdmin = async (req, res, next) => {
    try {
        const userId = req.user && (req.user.id || req.user._id);
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }

        const dbUser = await User.findById(userId).select('isSuperAdmin isAdmin name email');
        if (!dbUser || !dbUser.isSuperAdmin) {
            return res.status(403).json({
                success: false,
                message: 'Forbidden: Only Super Admin can remove dropdown options'
            });
        }

        req.superAdminUser = dbUser;
        next();
    } catch (error) {
        console.error('verifySuperAdmin error:', error.message);
        res.status(500).json({ success: false, message: 'Authorization check failed' });
    }
};

module.exports = verifySuperAdmin;
