const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const ClientMaster = require('../models/ClientMaster');
const SystemSettings = require('../models/SystemSettings');
const AdminLoginLog = require('../models/AdminLoginLog');
const { sendWhatsapp } = require('../utils/whatsappService');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const crypto = require('crypto');
const { addToGoogleContacts, getLast10Digits, isValidRealEmail } = require('../utils/googleContacts');

function getDistanceInMeters(lat1, lon1, lat2, lon2) {
    const R = 6371e3; // Earth's radius in meters
    const phi1 = lat1 * Math.PI / 180;
    const phi2 = lat2 * Math.PI / 180;
    const deltaPhi = (lat2 - lat1) * Math.PI / 180;
    const deltaLambda = (lon2 - lon1) * Math.PI / 180;

    const a = Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
              Math.cos(phi1) * Math.cos(phi2) *
              Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    return R * c; // in meters
}

const recordAdminLogin = async (user, req) => {
    try {
        if (!user || !user.isAdmin) return;
        const now = new Date();
        const istOffset = 5.5 * 60 * 60 * 1000;
        const istDate = new Date(now.getTime() + istOffset);
        const dateStr = istDate.toISOString().split('T')[0];

        // Auto-close any prior unclosed session from today with its lastActiveAt
        const priorOpenSession = await AdminLoginLog.findOne({
            userId: user._id || user.id,
            dateStr: dateStr,
            logoutAt: { $exists: false }
        }).sort({ loginAt: -1 });

        if (priorOpenSession) {
            priorOpenSession.logoutAt = priorOpenSession.lastActiveAt || now;
            await priorOpenSession.save();
        }

        const ip = req ? (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '') : '';

        await AdminLoginLog.create({
            userId: user._id || user.id,
            name: user.name || 'Admin',
            email: user.email || '',
            phone: user.phone || '',
            loginAt: now,
            lastActiveAt: now,
            dateStr: dateStr,
            ipAddress: typeof ip === 'string' ? ip.split(',')[0] : ''
        });
    } catch (err) {
        console.error('Failed to record admin login log:', err.message);
    }
};

const checkUserLocation = async (user, body) => {
    if (user && user.isAdmin && !user.isSuperAdmin) {
        const { latitude, longitude } = body;

        let locationsSetting = await SystemSettings.findOne({ key: 'officeLocations' });
        let locations = [];

        if (!locationsSetting) {
            let latSetting = await SystemSettings.findOne({ key: 'officeLatitude' });
            let lonSetting = await SystemSettings.findOne({ key: 'officeLongitude' });
            let radSetting = await SystemSettings.findOne({ key: 'allowedRadius' });

            const defaultLoc = {
                id: 'default-rajkot',
                name: 'Rajkot Head Office',
                latitude: latSetting ? parseFloat(latSetting.value) : 22.302368784634364,
                longitude: lonSetting ? parseFloat(lonSetting.value) : 70.82868261801187,
                radius: radSetting ? parseFloat(radSetting.value) : 200
            };
            locations = [defaultLoc];

            locationsSetting = new SystemSettings({
                key: 'officeLocations',
                value: JSON.stringify(locations)
            });
            await locationsSetting.save();
        } else {
            try {
                locations = JSON.parse(locationsSetting.value);
            } catch (e) {
                locations = [];
            }
        }

        // If no locations are configured in the system, bypass check entirely
        if (!Array.isArray(locations) || locations.length === 0) {
            return;
        }

        // If locations exist, browser coordinates are strictly required!
        if (!latitude || !longitude) {
            throw new Error('Location access is required for administrative login.');
        }

        const userLat = parseFloat(latitude);
        const userLon = parseFloat(longitude);
        let withinAnyLocation = false;
        let matchedLocationName = '';

        for (const loc of locations) {
            const distance = getDistanceInMeters(userLat, userLon, parseFloat(loc.latitude), parseFloat(loc.longitude));
            if (distance <= parseFloat(loc.radius)) {
                withinAnyLocation = true;
                matchedLocationName = loc.name;
                break;
            }
        }

        if (!withinAnyLocation) {
            const locationNames = locations.map(l => l.name).join(', ');
            throw new Error(`Access Denied: You must be within the allowed boundary of one of the authorized locations: ${locationNames}.`);
        }
    }
};

const getMe = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('-password -twoFactorSecret -backupCodes').lean();
        if (!user) return res.status(404).json({ msg: 'User not found' });

        if (user.isAdmin) {
            const now = new Date();
            const istOffset = 5.5 * 60 * 60 * 1000;
            const istDate = new Date(now.getTime() + istOffset);
            const dateStr = istDate.toISOString().split('T')[0];
            const existingToday = await AdminLoginLog.findOne({ userId: user._id, dateStr }).sort({ loginAt: -1 });
            if (!existingToday) {
                await recordAdminLogin(user, req);
            } else if (!existingToday.logoutAt) {
                existingToday.lastActiveAt = now;
                await existingToday.save();
            }
        }

        res.json({ id: user._id, _id: user._id, name: user.name, email: user.email, phone: user.phone, isAdmin: user.isAdmin, isSuperAdmin: user.isSuperAdmin, permissions: user.permissions, companyName: user.companyName, contactPersonName: user.contactPersonName, gstNumber: user.gstNumber, address: user.address });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const register = async (req, res) => {
    const { name, email, phone, password } = req.body;

    if (!name || !email || !password || !phone) {
        return res.status(400).json({ msg: 'Please enter all fields' });
    }

    if (password.length < 8) {
        return res.status(400).json({ msg: 'Password must be at least 8 characters long' });
    }

    try {
        let user = await User.findByEmail(email);
        if (user) {
            return res.status(400).json({ msg: 'User already exists' });
        }

        user = new User({
            name,
            email,
            phone,
            password
        });

        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(password, salt);

        await user.save();

        const payload = {
            id: user.id,
            isAdmin: user.isAdmin
        };

        jwt.sign(
            payload,
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRE || '1h' },
            (err, token) => {
                if (err) throw err;
                res.json({ token, user: { id: user.id, name: user.name, email: user.email, phone: user.phone, isAdmin: user.isAdmin } });
            }
        );
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const login = async (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ msg: 'Please enter all fields' });
    }

    try {
        const user = await User.findByEmail(email);
        if (!user) {
            return res.status(400).json({ msg: 'Invalid Credentials' });
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ msg: 'Invalid Credentials' });
        }

        // --- Location Check ---
        try {
            await checkUserLocation(user, req.body);
        } catch (locErr) {
            return res.status(403).json({ msg: locErr.message });
        }

        const payload = {
            id: user.id,
            isAdmin: user.isAdmin
        };
        jwt.sign(
            payload,
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRE || '1h' },
            async (err, token) => {
                if (err) throw err;
                if (user.isAdmin) {
                    await recordAdminLogin(user, req);
                }
                res.json({ token, user: { id: user.id, name: user.name, email: user.email, phone: user.phone, isAdmin: user.isAdmin } });
            }
        );
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const phoneLogin = async (req, res) => {
    const { phone, email } = req.body;

    if (!phone) {
        return res.status(400).json({ msg: 'Please enter phone number' });
    }

    try {
        const user = await User.findOne({ phone });
        if (!user) {
            return res.status(404).json({ msg: 'User not found' });
        }

        const payload = {
            id: user.id,
            isAdmin: user.isAdmin
        };
        jwt.sign(
            payload,
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRE || '365d' },
            (err, token) => {
                if (err) throw err;
                res.json({ token, user: { id: user.id, name: user.name, email: user.email, phone: user.phone, isAdmin: user.isAdmin, companyName: user.companyName, contactPersonName: user.contactPersonName, gstNumber: user.gstNumber, address: user.address } });
            }
        );
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const phoneRegister = async (req, res) => {
    const { phone, email, name, companyName, contactPersonName, gstNumber, address, clientAddress, password } = req.body;

    if (!phone) {
        return res.status(400).json({ msg: 'Please enter phone number' });
    }

    try {
        let user = await User.findOne({ phone });
        if (user) {
            if (user.isAdmin) {
                return res.status(403).json({ msg: 'Administrative account' });
            }
            return res.status(400).json({ msg: 'User with this phone number already exists' });
        }

        // --- NEW: Restrict Admin and Existing Emails ---
        if (email) {
            if (!isValidRealEmail(email)) {
                return res.status(400).json({ msg: 'Please enter a valid email address' });
            }
            const existingEmailUser = await User.findByEmail(email);
            if (existingEmailUser) {
                if (existingEmailUser.isAdmin) {
                    return res.status(400).json({ msg: 'Admin emails cannot be used for client accounts' });
                }
                return res.status(400).json({ msg: 'This email is already associated with another phone number' });
            }
        }

        let hashedPassword = undefined;
        if (password && password.trim().length >= 4) {
            const salt = await bcrypt.genSalt(10);
            hashedPassword = await bcrypt.hash(password.trim(), salt);
        }

        const finalAddress = address || clientAddress || '';

        user = new User({
            phone,
            email: email ? email.toLowerCase() : `${phone}@noemail.com`,
            name: name || contactPersonName || companyName || 'Client',
            companyName: companyName || '',
            contactPersonName: contactPersonName || '',
            gstNumber: gstNumber || '',
            address: finalAddress,
            password: hashedPassword
        });

        await user.save();

        // Silently sync new user to central Google Contacts (non-blocking)
        addToGoogleContacts({
            name: user.name,
            phone: user.phone,
            email: user.email,
            company: user.companyName || '',
            address: user.address || '',
            gstNumber: user.gstNumber || '',
            source: 'Registration'
        }).catch(() => {}); // fire and forget — never block registration

        const payload = {
            id: user.id,
            isAdmin: user.isAdmin
        };

        jwt.sign(
            payload,
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRE || '365d' },
            (err, token) => {
                if (err) throw err;
                res.json({
                    success: true,
                    token,
                    user: {
                        id: user.id,
                        _id: user._id,
                        name: user.name,
                        email: user.email,
                        phone: user.phone,
                        isAdmin: user.isAdmin,
                        companyName: user.companyName,
                        contactPersonName: user.contactPersonName,
                        gstNumber: user.gstNumber,
                        address: user.address
                    }
                });
            }
        );
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const getUserByPhone = async (req, res) => {
    try {
        const user = await User.findOne({ phone: req.params.phone });
        if (!user) {
            return res.status(404).json({ msg: 'User not found' });
        }
        res.json(user);
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const sendOtp = async (req, res) => {
    const { phone, email } = req.body;
    if (!phone && !email) return res.status(400).json({ msg: 'Please enter phone number or email address' });

    try {
        let user;
        if (phone) {
            user = await User.findOne({ phone: phone.toString() });
        } else if (email) {
            user = await User.findByEmail(email);
        }

        if (!user) return res.status(404).json({ msg: 'User not found. Please register.' });

        // --- NEW: Restrict Admins from Client Login ---
        if (user.isAdmin) {
            return res.status(403).json({ msg: 'Administrative account' });
        }

        const targetPhone = user.phone;
        if (!targetPhone) return res.status(400).json({ msg: 'No phone number associated with this account.' });

        const otp = Math.floor(1000 + Math.random() * 9000).toString();
        user.otp = otp;
        user.otpExpires = Date.now() + 10 * 60 * 1000; // 10 minutes
        await user.save();

        const msg = `Your Unique Lab Instrument verification OTP is: *${otp}*\nValid for 10 minutes.`;
        await sendWhatsapp(targetPhone, msg, null, true);

        res.json({ msg: `OTP sent successfully to your WhatsApp ending in ${targetPhone.slice(-4)}` });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const verifyOtp = async (req, res) => {
    const { phone, email, otp } = req.body;
    if ((!phone && !email) || !otp) return res.status(400).json({ msg: 'Please enter phone/email and OTP' });

    try {
        let user;
        if (phone) {
            user = await User.findOne({ phone: phone.toString() });
        } else if (email) {
            user = await User.findByEmail(email);
        }

        if (!user || user.otp !== otp || user.otpExpires < Date.now()) {
            return res.status(400).json({ msg: 'Invalid or expired OTP' });
        }

        user.otp = undefined;
        user.otpExpires = undefined;
        await user.save();

        const payload = { id: user.id, isAdmin: user.isAdmin, isSuperAdmin: user.isSuperAdmin };
        jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE || '365d' }, (err, token) => {
            if (err) throw err;
            res.json({ token, user: { id: user.id, name: user.name, email: user.email, phone: user.phone, isAdmin: user.isAdmin, isSuperAdmin: user.isSuperAdmin, permissions: user.permissions, companyName: user.companyName, contactPersonName: user.contactPersonName, gstNumber: user.gstNumber } });
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const sendAdminOtp = async (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ msg: 'ADMIN_AUTH_ERROR: Missing email address' });

    try {
        const user = await User.findByEmail(email);
        if (!user) return res.status(404).json({ msg: 'Admin account not found for this email' });
        if (!user.isAdmin) return res.status(401).json({ msg: 'Access Denied: This account is not an administrator' });

        // --- Location Check ---
        try {
            await checkUserLocation(user, req.body);
        } catch (locErr) {
            return res.status(403).json({ msg: locErr.message });
        }

        // If MFA is enabled, we tell the frontend so it can offer that option
        const is2FA = user.isTwoFactorEnabled;

        const targetPhone = user.phone;
        if (!targetPhone) return res.status(400).json({ msg: 'No phone number associated with this admin account.' });

        const otp = Math.floor(1000 + Math.random() * 9000).toString();
        user.otp = otp;
        user.otpExpires = Date.now() + 10 * 60 * 1000; // 10 minutes
        await user.save();

        let whatsappStatus = 'sent';
        try {
            const msg = `Your Unique Engineering *Admin Login OTP* is: *${otp}*\nValid for 10 minutes. Do not share this code.`;
            await sendWhatsapp(targetPhone, msg, null, true);
        } catch (wsErr) {
            console.error('WhatsApp Send Failure:', wsErr.message);
            whatsappStatus = 'failed';
        }

        res.json({ 
            success: true,
            msg: whatsappStatus === 'sent' 
                ? `OTP sent to WhatsApp linked to ${user.phone}`
                : `WhatsApp service is currently offline. You can use Google Authenticator if enabled, or try again later.`,
            is2FAEnabled: user.isTwoFactorEnabled,
            whatsappStatus
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const verifyAdminOtp = async (req, res) => {
    const { email, otp } = req.body;
    if (!email || !otp) return res.status(400).json({ msg: 'ADMIN_AUTH_ERROR: Missing email or OTP code' });

    try {
        const user = await User.findByEmail(email);
        if (!user || !user.isAdmin || user.otp !== otp || user.otpExpires < Date.now()) {
            return res.status(400).json({ msg: 'Invalid or expired Admin OTP. Please try again.' });
        }

        // --- Location Check ---
        try {
            await checkUserLocation(user, req.body);
        } catch (locErr) {
            return res.status(403).json({ msg: locErr.message });
        }

        user.otp = undefined;
        user.otpExpires = undefined;
        await user.save();

        const payload = { id: user.id, isAdmin: user.isAdmin, isSuperAdmin: user.isSuperAdmin };
        jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE || '365d' }, async (err, token) => {
            if (err) throw err;
            await recordAdminLogin(user, req);
            res.json({ token, user: { id: user.id, name: user.name, email: user.email, phone: user.phone, isAdmin: user.isAdmin, isSuperAdmin: user.isSuperAdmin, permissions: user.permissions } });
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const createAdmin = async (req, res) => {
    const { name, email, phone, permissions, isSuperAdmin } = req.body;

    if (!name || !email || !phone) {
        return res.status(400).json({ msg: 'Please enter all fields' });
    }

    try {
        let user = await User.findByEmail(email);
        if (user) {
            return res.status(400).json({ msg: 'User already exists' });
        }

        user = new User({
            name,
            email,
            phone,
            isAdmin: true
        });


        await user.save();

        res.json({ msg: 'Admin created successfully', user: { id: user.id, name: user.name, email: user.email, phone: user.phone, isAdmin: user.isAdmin } });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const setup2FA = async (req, res) => {
    const { email } = req.body;
    try {
        const user = await User.findByEmail(email);
        if (!user || !user.isAdmin) return res.status(404).json({ msg: 'Admin not found' });

        const secret = speakeasy.generateSecret({ name: `UniqueEngineeringAdmin:${user.email}` });
        user.twoFactorSecret = secret.base32;
        await user.save();

        const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url);
        res.json({ secret: secret.base32, qrCode: qrCodeUrl });
    } catch (err) {
        res.status(500).json({ msg: 'Error setting up 2FA' });
    }
};

const verifyAndEnable2FA = async (req, res) => {
    const { email, token } = req.body;
    try {
        const user = await User.findByEmail(email);
        if (!user || !user.twoFactorSecret) return res.status(404).json({ msg: '2FA not initialized' });

        const verified = speakeasy.totp.verify({
            secret: user.twoFactorSecret,
            encoding: 'base32',
            token: token
        });

        if (verified) {
            user.isTwoFactorEnabled = true;
            await user.save();
            res.json({ msg: '2FA enabled successfully' });
        } else {
            res.status(400).json({ msg: 'Invalid TOTP token' });
        }
    } catch (err) {
        res.status(500).json({ msg: 'Error verifying 2FA' });
    }
};

const loginWith2FA = async (req, res) => {
    const { email, token } = req.body;
    try {
        const user = await User.findByEmail(email);
        if (!user || !user.isTwoFactorEnabled) return res.status(401).json({ msg: '2FA not enabled' });

        const verified = speakeasy.totp.verify({
            secret: user.twoFactorSecret,
            encoding: 'base32',
            token: token
        });

        if (verified) {
            // --- Location Check ---
            try {
                await checkUserLocation(user, req.body);
            } catch (locErr) {
                return res.status(403).json({ msg: locErr.message });
            }

            const payload = { id: user.id, isAdmin: user.isAdmin };
            jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE || '365d' }, async (err, token) => {
                if (err) throw err;
                await recordAdminLogin(user, req);
                res.json({ token, user: { id: user.id, name: user.name, email: user.email, phone: user.phone, isAdmin: user.isAdmin, isSuperAdmin: user.isSuperAdmin, permissions: user.permissions } });
            });
        } else {
            res.status(400).json({ msg: 'Invalid TOTP token' });
        }
    } catch (err) {
        res.status(500).json({ msg: 'Server error' });
    }
};

// Reset 2FA using Master Recovery Code (Emergency Fallback)
// POST /auth/reset-with-backup  { email, backupCode }
const resetWithBackupCode = async (req, res) => {
    const { email, backupCode } = req.body;

    if (!email || !backupCode) return res.status(400).json({ msg: 'Email and Master Code are required.' });

    try {
        // Fetch Master Code from Database
        let settings = await SystemSettings.findOne({ key: 'masterRecoveryCode' });
        
        // Auto-seed if not exists (first time use)
        if (!settings) {
            settings = new SystemSettings({ key: 'masterRecoveryCode', value: 'Dskanak@1966' });
            await settings.save();
        }

        const MASTER_CODE = settings.value;

        const user = await User.findByEmail(email);
        if (!user || !user.isAdmin) return res.status(404).json({ msg: 'Admin account not found.' });

        // Verify against DB Master Code
        if (backupCode !== MASTER_CODE) {
            return res.status(400).json({ msg: 'Invalid Master Recovery Code.' });
        }

        // Wipe TOTP secret
        user.twoFactorSecret = undefined;
        user.isTwoFactorEnabled = false;

        await user.save();

        res.json({ success: true, msg: '2FA has been reset using Master Code. Please scan the new QR code.' });
    } catch (err) {
        console.error('resetWithMasterCode error:', err.message);
        res.status(500).json({ msg: 'Server error during emergency reset.' });
    }
};

const getAdmins = async (req, res) => {
    try {
        const admins = await User.find({ $or: [{ isAdmin: true }, { isSuperAdmin: true }] }).select('-password -twoFactorSecret');
        res.json(admins);
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

// GET all regular users (non-admin, non-superadmin)
const getUsers = async (req, res) => {
    try {
        const users = await User.find({ isAdmin: { $ne: true }, isSuperAdmin: { $ne: true } })
            .select('-password -twoFactorSecret -backupCodes -otp -otpExpires')
            .sort({ createdAt: -1 });
        res.json({ users, total: users.length });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};


// UPDATE regular user details (Admin Dashboard)
const updateUser = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, contactPersonName, companyName, email, phone, gstNumber, address } = req.body;

        const user = await User.findById(id);
        if (!user) {
            return res.status(404).json({ success: false, msg: 'User not found' });
        }

        const oldPhone = user.phone;

        // Check and validate email if provided
        if (email !== undefined && email !== null) {
            const trimmedEmail = email.trim().toLowerCase();
            if (trimmedEmail && trimmedEmail !== (user.email || '').toLowerCase()) {
                if (!isValidRealEmail(trimmedEmail)) {
                    return res.status(400).json({ success: false, msg: 'Please enter a valid email address' });
                }
                const existingUser = await User.findOne({
                    email: { $regex: new RegExp('^' + trimmedEmail.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '$', 'i') },
                    _id: { $ne: id }
                });
                if (existingUser) {
                    return res.status(400).json({ success: false, msg: 'Email is already used by another account' });
                }
                user.email = trimmedEmail;
            }
        }

        if (name !== undefined) user.name = name.trim();
        if (contactPersonName !== undefined) {
            user.contactPersonName = contactPersonName.trim();
            if (!user.name || name === undefined) {
                user.name = user.name || contactPersonName.trim();
            }
        }
        if (companyName !== undefined) user.companyName = companyName.trim();
        if (phone !== undefined) {
            const cleanPhone = phone.trim();
            const digitsOnly = cleanPhone.replace(/\D/g, '');
            if (digitsOnly.length < 10) {
                return res.status(400).json({ success: false, msg: 'Please enter a valid 10-digit phone number' });
            }
            user.phone = cleanPhone;
        }
        if (gstNumber !== undefined) user.gstNumber = gstNumber.trim().toUpperCase();
        if (address !== undefined) user.address = address.trim();

        await user.save();

        // Silently sync updated user to central Google Contacts (non-blocking)
        try {
            const displayName = user.contactPersonName || user.name || user.companyName || 'User';
            const phoneChanged = oldPhone && (getLast10Digits(oldPhone) !== getLast10Digits(user.phone) || oldPhone.trim() !== user.phone.trim());
            console.log(`[Google Contacts] 🔄 Syncing updated user "${displayName}" (Phone: ${user.phone}${phoneChanged ? `, Previous Phone: ${oldPhone}` : ''})...`);
            addToGoogleContacts({
                name: displayName,
                phone: user.phone,
                oldPhone: phoneChanged ? oldPhone : undefined,
                email: user.email,
                company: user.companyName,
                address: user.address,
                gstNumber: user.gstNumber,
                source: 'Admin User Update'
            }).catch(e => console.error('[Google Contacts] Background sync error on updateUser:', e.message));
        } catch (contactErr) {
            console.error('[Google Contacts] Error initiating contact sync:', contactErr.message);
        }

        const safeUser = user.toObject();
        delete safeUser.password;
        delete safeUser.twoFactorSecret;
        delete safeUser.backupCodes;
        delete safeUser.otp;
        delete safeUser.otpExpires;

        res.json({
            success: true,
            msg: 'User updated successfully',
            user: safeUser
        });
    } catch (err) {
        console.error('Update user error:', err.message);
        res.status(500).json({ success: false, msg: err.message || 'Server error updating user' });
    }
};

const updateAdmin = async (req, res) => {
    try {
        const { name, email, phone, isSuperAdmin, permissions } = req.body;
        const user = await User.findById(req.params.id);
        if (!user || (!user.isAdmin && !user.isSuperAdmin)) {
            return res.status(404).json({ success: false, msg: 'Admin not found' });
        }

        if (name !== undefined) user.name = name;
        if (email !== undefined) user.email = email;
        if (phone !== undefined) user.phone = phone;
        if (isSuperAdmin !== undefined) {
            user.isSuperAdmin = Boolean(isSuperAdmin);
            if (user.isSuperAdmin) {
                user.isAdmin = true;
            }
        }
        if (permissions !== undefined) {
            user.permissions = permissions;
        }

        await user.save();
        res.json({ success: true, msg: 'Admin updated successfully', user });
    } catch (err) {
        console.error('Update admin error:', err.message);
        res.status(500).json({ success: false, msg: 'Server Error' });
    }
};

const updateAdminPermissions = async (req, res) => {
    try {
        const { permissions } = req.body;
        const user = await User.findById(req.params.id);
        if (!user || !user.isAdmin) return res.status(404).json({ msg: 'Admin not found' });
        
        user.permissions = permissions;
        await user.save();
        res.json({ success: true, user });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const getGeofenceSettings = async (req, res) => {
    try {
        let locationsSetting = await SystemSettings.findOne({ key: 'officeLocations' });
        let locations = [];

        if (!locationsSetting) {
            let latSetting = await SystemSettings.findOne({ key: 'officeLatitude' });
            let lonSetting = await SystemSettings.findOne({ key: 'officeLongitude' });
            let radSetting = await SystemSettings.findOne({ key: 'allowedRadius' });

            const defaultLoc = {
                id: 'default-rajkot',
                name: 'Rajkot Head Office',
                latitude: latSetting ? parseFloat(latSetting.value) : 22.302368784634364,
                longitude: lonSetting ? parseFloat(lonSetting.value) : 70.82868261801187,
                radius: radSetting ? parseFloat(radSetting.value) : 200
            };
            locations = [defaultLoc];

            locationsSetting = new SystemSettings({
                key: 'officeLocations',
                value: JSON.stringify(locations)
            });
            await locationsSetting.save();
        } else {
            try {
                locations = JSON.parse(locationsSetting.value);
            } catch (e) {
                locations = [{
                    id: 'default-rajkot',
                    name: 'Rajkot Head Office',
                    latitude: 22.302368784634364,
                    longitude: 70.82868261801187,
                    radius: 200
                }];
            }
        }

        res.json({ locations });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const updateGeofenceSettings = async (req, res) => {
    try {
        const currentUser = await User.findById(req.user.id);
        if (!currentUser || !currentUser.isSuperAdmin) {
            return res.status(403).json({ msg: 'Access Denied: Only Super Administrators can update Geofencing boundaries.' });
        }

        const { locations } = req.body;
        if (!locations || !Array.isArray(locations)) {
            return res.status(400).json({ msg: 'Please provide an array of locations.' });
        }

        for (const loc of locations) {
            if (!loc.name || loc.latitude === undefined || loc.longitude === undefined || loc.radius === undefined) {
                return res.status(400).json({ msg: 'Each location must have a name, latitude, longitude, and radius.' });
            }
        }

        await SystemSettings.findOneAndUpdate(
            { key: 'officeLocations' },
            { value: JSON.stringify(locations) },
            { upsert: true, new: true }
        );

        res.json({ success: true, msg: 'Geofence locations updated successfully.' });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const getAdminLoginReport = async (req, res) => {
    try {
        const { month } = req.query; // YYYY-MM
        const now = new Date();
        const istOffset = 5.5 * 60 * 60 * 1000;
        const istDate = new Date(now.getTime() + istOffset);

        const targetMonth = month || istDate.toISOString().slice(0, 7);
        const [yearStr, monthStr] = targetMonth.split('-');
        const year = parseInt(yearStr, 10);
        const monthNum = parseInt(monthStr, 10);

        const daysInMonth = new Date(year, monthNum, 0).getDate();

        let evaluateUpToDay = daysInMonth;
        const currentYear = istDate.getUTCFullYear();
        const currentMonth = istDate.getUTCMonth() + 1;
        const currentDay = istDate.getUTCDate();

        if (year === currentYear && monthNum === currentMonth) {
            evaluateUpToDay = currentDay;
        } else if (year > currentYear || (year === currentYear && monthNum > currentMonth)) {
            evaluateUpToDay = 0;
        }

        const includeSuperAdmin = req.query.includeSuperAdmin === 'true';
        const adminQuery = includeSuperAdmin
            ? { $or: [{ isAdmin: true }, { isSuperAdmin: true }] }
            : { isAdmin: true, isSuperAdmin: { $ne: true } };

        const admins = await User.find(adminQuery).select('_id name email phone companyName createdAt isSuperAdmin').sort({ name: 1 }).lean();

        const logs = await AdminLoginLog.find({
            dateStr: { $regex: `^${targetMonth}-` }
        }).sort({ loginAt: 1 }).lean();

        const reportData = admins.map(admin => {
            let presentDays = 0;
            let absentDays = 0;
            const dailyAttendance = [];

            for (let d = 1; d <= daysInMonth; d++) {
                const dayStr = String(d).padStart(2, '0');
                const fullDateStr = `${targetMonth}-${dayStr}`;

                const dayLogs = logs.filter(l => String(l.userId) === String(admin._id) && l.dateStr === fullDateStr);

                let status = 'Upcoming';
                let firstLogin = '-';
                let lastLogin = '-';
                let loginCount = 0;
                let sessions = [];

                if (d <= evaluateUpToDay) {
                    const adminCreatedDateStr = admin.createdAt ? new Date(new Date(admin.createdAt).getTime() + istOffset).toISOString().slice(0, 10) : '2000-01-01';

                    if (fullDateStr < adminCreatedDateStr) {
                        status = 'Not Joined';
                    } else if (dayLogs.length >= 1) {
                        status = 'Present';
                        presentDays++;
                        loginCount = dayLogs.length;

                        const formatT = (dt) => {
                            if (!dt) return '-';
                            const dObj = new Date(dt);
                            return dObj.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });
                        };

                        const firstLog = dayLogs[0];
                        const latestLog = dayLogs[dayLogs.length - 1];

                        firstLogin = formatT(firstLog.loginAt);

                        let logoutTimeStr = '-';
                        if (latestLog.logoutAt) {
                            logoutTimeStr = formatT(latestLog.logoutAt);
                        } else if (fullDateStr === istDate.toISOString().split('T')[0]) {
                            logoutTimeStr = 'Active (Logged In)';
                        } else {
                            logoutTimeStr = formatT(latestLog.lastActiveAt || latestLog.loginAt);
                        }

                        lastLogin = logoutTimeStr;

                        // Detailed session mapping
                        sessions = dayLogs.map((l, idx) => {
                            const hasExplicitLogout = !!l.logoutAt;
                            const isCurrentActive = (!hasExplicitLogout && fullDateStr === istDate.toISOString().split('T')[0] && idx === dayLogs.length - 1);
                            let sessLogout = '-';
                            if (hasExplicitLogout) {
                                sessLogout = formatT(l.logoutAt);
                            } else if (isCurrentActive) {
                                sessLogout = 'Active (Logged In)';
                            } else if (l.lastActiveAt) {
                                sessLogout = formatT(l.lastActiveAt);
                            }

                            let sessDuration = '—';
                            try {
                                const startMs = new Date(l.loginAt).getTime();
                                const endMs = hasExplicitLogout 
                                    ? new Date(l.logoutAt).getTime() 
                                    : (isCurrentActive ? Date.now() : (l.lastActiveAt ? new Date(l.lastActiveAt).getTime() : startMs));
                                if (!isNaN(startMs) && !isNaN(endMs) && endMs >= startMs) {
                                    const diffMin = Math.round((endMs - startMs) / 60000);
                                    const hrs = Math.floor(diffMin / 60);
                                    const mins = diffMin % 60;
                                    sessDuration = hrs > 0 ? (hrs + "h " + mins + "m") : (mins + "m");
                                }
                            } catch (e) {}
                            return {
                                sessionNumber: idx + 1,
                                loginTime: formatT(l.loginAt),
                                logoutTime: sessLogout,
                                rawLoginAt: l.loginAt,
                                rawLogoutAt: l.logoutAt,
                                rawLastActiveAt: l.lastActiveAt,
                                isActive: isCurrentActive,
                                duration: sessDuration,
                                ipAddress: l.ipAddress || ''
                            };
                        });
                    } else {
                        status = 'Absent';
                        absentDays++;
                    }
                }

                dailyAttendance.push({
                    day: d,
                    dateStr: fullDateStr,
                    status,
                    firstLogin,
                    lastLogin,
                    logoutTime: lastLogin,
                    loginCount,
                    sessions
                });
            }

            const totalEvaluated = presentDays + absentDays;
            const attendancePercentage = totalEvaluated > 0 ? Math.round((presentDays / totalEvaluated) * 100) : 0;

            return {
                _id: admin._id,
                name: admin.name || admin.email,
                email: admin.email,
                phone: admin.phone,
                companyName: admin.companyName,
                createdAt: admin.createdAt,
                isSuperAdmin: !!admin.isSuperAdmin,
                presentDays,
                absentDays,
                totalEvaluated,
                attendancePercentage,
                dailyAttendance
            };
        });

        res.json({
            success: true,
            month: targetMonth,
            daysInMonth,
            evaluateUpToDay,
            data: reportData
        });
    } catch (err) {
        console.error('Error in getAdminLoginReport:', err);
        res.status(500).json({ success: false, message: 'Server Error generating admin attendance report' });
    }
};

const logout = async (req, res) => {
    try {
        if (req.user && req.user.isAdmin) {
            const now = new Date();
            const istOffset = 5.5 * 60 * 60 * 1000;
            const istDate = new Date(now.getTime() + istOffset);
            const dateStr = istDate.toISOString().split('T')[0];

            const latestLog = await AdminLoginLog.findOne({ userId: req.user.id, dateStr }).sort({ loginAt: -1 });
            if (latestLog) {
                latestLog.logoutAt = now;
                latestLog.lastActiveAt = now;
                await latestLog.save();
            }
        }
        res.json({ success: true, message: 'Logged out successfully' });
    } catch (err) {
        console.error('Logout error:', err.message);
        res.status(500).json({ success: false, message: 'Server error during logout' });
    }
};

const deleteAccount = async (req, res) => {
    try {
        let callerId = req.user?.id;
        let isSuper = req.user?.isSuperAdmin;

        // If not populated by auth middleware, check header token directly
        if (!callerId) {
            const tokenHeader = req.header('x-auth-token') || req.header('Authorization') || req.query.token;
            if (tokenHeader) {
                let token = tokenHeader;
                if (typeof tokenHeader === 'string' && tokenHeader.startsWith('Bearer ')) {
                    token = tokenHeader.slice(7).trimLeft();
                }
                try {
                    const decoded = jwt.verify(token, process.env.JWT_SECRET);
                    if (decoded && decoded.id) {
                        callerId = decoded.id;
                        isSuper = decoded.isSuperAdmin;
                    }
                } catch {
                    // Token verification issue, will check callerId below or fail
                }
            }
        }

        if (!callerId) {
            return res.status(401).json({ success: false, message: 'Authentication required. Please login again.' });
        }

        // Always verify via DB if isSuper is not explicitly true in token
        if (!isSuper) {
            const callerUser = await User.findById(callerId);
            if (callerUser) {
                isSuper = callerUser.isSuperAdmin;
            }
        }

        if (!isSuper) {
            return res.status(403).json({ success: false, message: 'Access Denied: Only Super Administrators can delete accounts.' });
        }

        const { id } = req.params;
        const targetUser = await User.findById(id);
        if (!targetUser) {
            return res.status(404).json({ success: false, message: 'Account not found.' });
        }
        if (targetUser.isSuperAdmin) {
            return res.status(400).json({ success: false, message: 'Cannot delete a Super Admin account.' });
        }

        await User.findByIdAndDelete(id);
        res.json({ success: true, message: 'Account deleted successfully.' });
    } catch (err) {
        console.error('Delete account error:', err.message);
        res.status(500).json({ success: false, message: 'Server error during account deletion.' });
    }
};


const syncUsersToGoogleContactsHandler = async (req, res) => {
    try {
        const { addToGoogleContacts, getLast10Digits, isValidRealEmail } = require('../utils/googleContacts');
        const users = await User.find({}).lean();
        
        let updatedCount = 0;
        let addedCount = 0;
        let duplicatesCleaned = 0;
        let errorCount = 0;
        const processedPhones = new Set();

        for (const u of users) {
            const rawPhone = (u.phone || '').trim();
            const last10 = getLast10Digits(rawPhone);
            if (!last10 || last10.length < 10 || /^(\d)\1{9}$/.test(last10)) continue;
            if (processedPhones.has(last10)) continue;
            processedPhones.add(last10);

            const displayName = (u.contactPersonName && u.contactPersonName.trim()) 
                || (u.name && u.name.trim()) 
                || (u.companyName && u.companyName.trim()) 
                || 'Client';
            const email = u.email && isValidRealEmail(u.email) ? u.email.trim() : '';
            const company = u.companyName && !['None', 'Guest', 'undefined'].includes(u.companyName.trim()) ? u.companyName.trim() : '';

            try {
                const r = await addToGoogleContacts({
                    name: displayName,
                    phone: rawPhone,
                    email: email || undefined,
                    company,
                    address: (u.address || '').toString().trim(),
                    gstNumber: (u.gstNumber || '').toString().trim(),
                    username: (u.name || u.contactPersonName || u.companyName || last10).trim(),
                    source: 'User API Sync'
                });
                if (r && r.added) addedCount++;
                else if (r && r.updated) {
                    updatedCount++;
                    if (r.deletedDuplicates?.length > 0) duplicatesCleaned += r.deletedDuplicates.length;
                }
            } catch (e) {
                errorCount++;
            }
        }

        res.json({
            success: true,
            msg: `Synced ${users.length} users to Google Contacts successfully!`,
            stats: {
                totalUsers: users.length,
                updatedCount,
                addedCount,
                duplicatesCleaned,
                errorCount
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
};


// ── Unified 10-Digit Mobile Clean & Multi-Branch Auth ────────────────────────
const cleanTenDigitPhone = (raw) => {
    if (!raw) return '';
    const digits = String(raw).replace(/\D/g, '');
    return digits.slice(-10);
};

// 1. Check Phone Status (Step 1)
const checkPhoneStatus = async (req, res) => {
    try {
        const { phone } = req.body;
        const cleanPhone = cleanTenDigitPhone(phone);
        if (!cleanPhone || cleanPhone.length !== 10) {
            return res.status(400).json({ success: false, msg: 'Please enter a valid 10-digit mobile number' });
        }

        const user = await User.findOne({
            $or: [
                { phone: cleanPhone },
                { phone: '+91' + cleanPhone },
                { phone: '91' + cleanPhone },
                { phone: '0' + cleanPhone },
                { phone: { $regex: cleanPhone + '$' } }
            ]
        });

        if (!user) {
            return res.json({
                success: true,
                role: 'user',
                hasAccount: false,
                hasPassword: false,
                isNewUser: true,
                phone: cleanPhone
            });
        }

        const isAdminUser = Boolean(user.isAdmin || user.isSuperAdmin || (user.role && String(user.role).toLowerCase().includes('admin')));

        if (isAdminUser) {
            return res.json({
                success: true,
                role: 'admin',
                isAdmin: true,
                requiresVerification: true,
                hasAccount: true,
                phone: cleanPhone
            });
        }

        const hasPassword = Boolean(user.password && user.password.length > 5);
        return res.json({
            success: true,
            role: 'user',
            hasAccount: true,
            hasPassword: hasPassword,
            name: user.name || user.contactPersonName || '',
            companyName: user.companyName || '',
            address: user.address || '',
            gstNumber: user.gstNumber || '',
            phone: cleanPhone
        });
    } catch (err) {
        console.error('checkPhoneStatus error:', err);
        res.status(500).json({ success: false, msg: 'Server Error checking phone' });
    }
};

// 2. Send Admin Mobile OTP (Requires matching Email)
const sendAdminMobileOtp = async (req, res) => {
    try {
        const { phone, email } = req.body;
        const cleanPhone = cleanTenDigitPhone(phone);
        if (!cleanPhone || cleanPhone.length !== 10) {
            return res.status(400).json({ success: false, msg: 'Please enter a valid 10-digit mobile number' });
        }
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ success: false, msg: 'Please enter a valid email address' });
        }

        const user = await User.findOne({
            $or: [
                { phone: cleanPhone },
                { phone: '+91' + cleanPhone },
                { phone: '91' + cleanPhone },
                { phone: '0' + cleanPhone },
                { phone: { $regex: cleanPhone + '$' } }
            ]
        });

        if (!user) {
            return res.status(403).json({ success: false, msg: 'Access restricted: Verification failed' });
        }

        const isAdminUser = Boolean(user.isAdmin || user.isSuperAdmin || (user.role && String(user.role).toLowerCase().includes('admin')));
        if (!isAdminUser) {
            return res.status(403).json({ success: false, msg: 'Access restricted: Verification failed' });
        }

        // Email validation: must match registered admin email
        const targetEmail = (user.email || '').trim().toLowerCase();
        const inputEmail = email.trim().toLowerCase();
        if (targetEmail !== inputEmail) {
            return res.status(403).json({ success: false, msg: 'Access restricted: Verification failed' });
        }

        // Location Check
        try {
            await checkUserLocation(user, req.body);
        } catch (locErr) {
            return res.status(403).json({ success: false, msg: locErr.message });
        }

        const otp = Math.floor(1000 + Math.random() * 9000).toString();
        user.otp = otp;
        user.otpExpires = Date.now() + 10 * 60 * 1000; // 10 minutes
        await user.save();

        let whatsappStatus = 'sent';
        try {
            const targetPhone = user.phone || cleanPhone;
            const msg = `Your Unique Engineering verification OTP is: *${otp}*\nValid for 10 minutes. Do not share this code.`;
            await sendWhatsapp(targetPhone, msg, null, true);
        } catch (wsErr) {
            console.error('WhatsApp Send Failure for Verification OTP:', wsErr.message);
            whatsappStatus = 'failed';
        }

        res.json({
            success: true,
            msg: whatsappStatus === 'sent'
                ? `OTP sent to WhatsApp linked to ${cleanPhone}`
                : 'WhatsApp service is currently offline. Please try again or use 2FA.',
            whatsappStatus,
            is2FAEnabled: Boolean(user.isTwoFactorEnabled)
        });
    } catch (err) {
        console.error('sendAdminMobileOtp error:', err);
        res.status(500).json({ success: false, msg: 'Server Error sending Verification OTP' });
    }
};

// 3. Verify Admin Mobile OTP
const verifyAdminMobileOtp = async (req, res) => {
    try {
        const { phone, email, otp } = req.body;
        const cleanPhone = cleanTenDigitPhone(phone);
        if (!cleanPhone || !email || !otp) {
            return res.status(400).json({ success: false, msg: 'Missing phone, email, or OTP code' });
        }

        const user = await User.findOne({
            $or: [
                { phone: cleanPhone },
                { phone: '+91' + cleanPhone },
                { phone: '91' + cleanPhone },
                { phone: '0' + cleanPhone },
                { phone: { $regex: cleanPhone + '$' } }
            ]
        });

        if (!user || (!user.isAdmin && !user.isSuperAdmin)) {
            return res.status(403).json({ success: false, msg: 'Access restricted: Verification failed' });
        }

        if ((user.email || '').trim().toLowerCase() !== email.trim().toLowerCase()) {
            return res.status(403).json({ success: false, msg: 'Access restricted: Verification failed' });
        }

        if (!user.otp || user.otp !== String(otp).trim() || user.otpExpires < Date.now()) {
            return res.status(400).json({ success: false, msg: 'Invalid or expired OTP. Please try again.' });
        }

        // Location Check
        try {
            await checkUserLocation(user, req.body);
        } catch (locErr) {
            return res.status(403).json({ success: false, msg: locErr.message });
        }

        user.otp = undefined;
        user.otpExpires = undefined;
        await user.save();

        const payload = { id: user.id, isAdmin: user.isAdmin, isSuperAdmin: user.isSuperAdmin };
        jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE || '365d' }, async (err, token) => {
            if (err) throw err;
            await recordAdminLogin(user, req);
            res.json({
                success: true,
                token,
                user: {
                    id: user.id,
                    _id: user._id,
                    name: user.name,
                    email: user.email,
                    phone: user.phone,
                    isAdmin: user.isAdmin,
                    isSuperAdmin: user.isSuperAdmin,
                    permissions: user.permissions,
                    companyName: user.companyName,
                    contactPersonName: user.contactPersonName,
                    gstNumber: user.gstNumber
                }
            });
        });
    } catch (err) {
        console.error('verifyAdminMobileOtp error:', err);
        res.status(500).json({ success: false, msg: 'Server Error verifying Admin OTP' });
    }
};

// 4. Regular User Password Login
const userPasswordLogin = async (req, res) => {
    try {
        const { phone, password } = req.body;
        const cleanPhone = cleanTenDigitPhone(phone);
        if (!cleanPhone || cleanPhone.length !== 10) {
            return res.status(400).json({ success: false, msg: 'Please enter a valid 10-digit mobile number' });
        }
        if (!password) {
            return res.status(400).json({ success: false, msg: 'Please enter your password' });
        }

        const user = await User.findOne({
            $or: [
                { phone: cleanPhone },
                { phone: '+91' + cleanPhone },
                { phone: '91' + cleanPhone },
                { phone: '0' + cleanPhone },
                { phone: { $regex: cleanPhone + '$' } }
            ]
        });

        if (!user) {
            return res.status(404).json({ success: false, msg: 'User account not found for this mobile number.' });
        }

        if (user.isAdmin || user.isSuperAdmin) {
            return res.status(403).json({ success: false, msg: 'Administrative account. Please use Admin verification.' });
        }

        if (!user.password) {
            return res.status(400).json({
                success: false,
                needsPasswordSetup: true,
                msg: 'No password set for this account yet. Please create a password.'
            });
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ success: false, msg: 'Incorrect password. Please try again.' });
        }

        const payload = { id: user.id, isAdmin: false, isSuperAdmin: false };
        jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE || '365d' }, (err, token) => {
            if (err) throw err;
            res.json({
                success: true,
                token,
                user: {
                    id: user.id,
                    _id: user._id,
                    name: user.name,
                    email: user.email,
                    phone: user.phone,
                    companyName: user.companyName,
                    contactPersonName: user.contactPersonName,
                    gstNumber: user.gstNumber,
                    address: user.address,
                    isAdmin: false,
                    isSuperAdmin: false
                }
            });
        });
    } catch (err) {
        console.error('userPasswordLogin error:', err);
        res.status(500).json({ success: false, msg: 'Server Error during password login' });
    }
};

// 5. Set User Password (First time setup or new user registration)
const setUserPassword = async (req, res) => {
    try {
        const { phone, password, name, companyName, address, gstNumber, email } = req.body;
        const cleanPhone = cleanTenDigitPhone(phone);
        if (!cleanPhone || cleanPhone.length !== 10) {
            return res.status(400).json({ success: false, msg: 'Please enter a valid 10-digit mobile number' });
        }
        if (!password || password.length < 6) {
            return res.status(400).json({ success: false, msg: 'Password must be at least 6 characters long' });
        }

        let user = await User.findOne({
            $or: [
                { phone: cleanPhone },
                { phone: '+91' + cleanPhone },
                { phone: '91' + cleanPhone },
                { phone: '0' + cleanPhone },
                { phone: { $regex: cleanPhone + '$' } }
            ]
        });

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        if (user) {
            if (user.isAdmin || user.isSuperAdmin) {
                return res.status(403).json({ success: false, msg: 'Cannot modify administrative password from here.' });
            }
            user.password = hashedPassword;
            if (name) {
                user.name = name;
                user.contactPersonName = name;
            }
            if (companyName) user.companyName = companyName;
            if (address) user.address = address;
            if (gstNumber) user.gstNumber = gstNumber;
            if (email && email.includes('@')) user.email = email.trim().toLowerCase();
            await user.save();
        } else {
            const userEmail = (email && email.includes('@')) ? email.trim().toLowerCase() : (cleanPhone + '@noemail.com');
            user = new User({
                phone: cleanPhone,
                email: userEmail,
                name: name || companyName || 'Client',
                contactPersonName: name || '',
                companyName: companyName || '',
                address: address || '',
                gstNumber: gstNumber || '',
                password: hashedPassword,
                isAdmin: false,
                isSuperAdmin: false
            });
            await user.save();
        }

        const payload = { id: user.id, isAdmin: false, isSuperAdmin: false };
        jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE || '365d' }, (err, token) => {
            if (err) throw err;
            res.json({
                success: true,
                msg: 'Password saved successfully! Logged in.',
                token,
                user: {
                    id: user.id,
                    _id: user._id,
                    name: user.name,
                    email: user.email,
                    phone: user.phone,
                    companyName: user.companyName,
                    contactPersonName: user.contactPersonName,
                    gstNumber: user.gstNumber,
                    address: user.address,
                    isAdmin: false,
                    isSuperAdmin: false
                }
            });
        });
    } catch (err) {
        console.error('setUserPassword error:', err);
        res.status(500).json({ success: false, msg: 'Server Error setting password' });
    }
};


// ── Customer Portal: Update My Profile ──────────────────────────────────
const updateMyProfile = async (req, res) => {
    try {
        const userId = req.user?.id || req.user?._id;
        if (!userId) {
            return res.status(401).json({ success: false, msg: 'Authentication required' });
        }

        const { name, contactPersonName, companyName, gstNumber, address, email } = req.body;

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ success: false, msg: 'User not found' });
        }

        if (name !== undefined) user.name = name.trim();
        if (contactPersonName !== undefined) user.contactPersonName = contactPersonName.trim();
        if (companyName !== undefined) user.companyName = companyName.trim();
        if (gstNumber !== undefined) user.gstNumber = gstNumber.trim().toUpperCase();
        if (address !== undefined) user.address = address.trim();

        if (email && email.trim() && email.trim().toLowerCase() !== (user.email || '').toLowerCase()) {
            const cleanEmail = email.trim().toLowerCase();
            const existing = await User.findOne({ email: cleanEmail, _id: { $ne: userId } });
            if (existing) {
                return res.status(400).json({ success: false, msg: 'Email is already in use by another account' });
            }
            user.email = cleanEmail;
        }

        await user.save();

        const safeUser = {
            id: user._id,
            _id: user._id,
            name: user.name,
            contactPersonName: user.contactPersonName,
            companyName: user.companyName,
            email: user.email,
            phone: user.phone,
            gstNumber: user.gstNumber,
            address: user.address,
            isAdmin: Boolean(user.isAdmin),
            isSuperAdmin: Boolean(user.isSuperAdmin)
        };

        res.json({ success: true, msg: 'Profile updated successfully!', user: safeUser });
    } catch (err) {
        console.error('[updateMyProfile error]:', err);
        res.status(500).json({ success: false, msg: 'Server error updating profile' });
    }
};

// ── Customer Portal: Change Password ────────────────────────────────────
const changePassword = async (req, res) => {
    try {
        const userId = req.user?.id || req.user?._id;
        if (!userId) {
            return res.status(401).json({ success: false, msg: 'Authentication required' });
        }

        const { currentPassword, newPassword } = req.body;

        if (!newPassword || newPassword.length < 6) {
            return res.status(400).json({ success: false, msg: 'New password must be at least 6 characters long' });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ success: false, msg: 'User not found' });
        }

        // If user already had a password set, verify currentPassword
        if (user.password) {
            if (!currentPassword) {
                return res.status(400).json({ success: false, msg: 'Current password is required to set a new password' });
            }
            const isMatch = await bcrypt.compare(currentPassword, user.password);
            if (!isMatch) {
                return res.status(400).json({ success: false, msg: 'Current password is incorrect' });
            }
        }

        const salt = await bcrypt.genSalt(10);
        user.password = await bcrypt.hash(newPassword, salt);
        await user.save();

        res.json({ success: true, msg: 'Password updated successfully!' });
    } catch (err) {
        console.error('[changePassword error]:', err);
        res.status(500).json({ success: false, msg: 'Server error changing password' });
    }
};

module.exports = {
    updateMyProfile,
    changePassword,
  checkPhoneStatus,
  sendAdminMobileOtp,
  verifyAdminMobileOtp,
  userPasswordLogin,
  setUserPassword,
  syncUsersToGoogleContactsHandler,

  updateAdmin, register, login, phoneLogin, phoneRegister, getUserByPhone, sendOtp, verifyOtp, sendAdminOtp, verifyAdminOtp, createAdmin, setup2FA, verifyAndEnable2FA, loginWith2FA, resetWithBackupCode, getAdmins, updateAdminPermissions, getMe, getUsers, updateUser, getGeofenceSettings, updateGeofenceSettings, getAdminLoginReport, logout, deleteAccount };

