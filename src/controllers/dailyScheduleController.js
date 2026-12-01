const DailySchedule = require('../models/DailySchedule');
const User = require('../models/User');

const DEFAULT_TIME_SLOTS = [
    '08:00 AM', '08:30 AM',
    '09:00 AM', '09:30 AM',
    '10:00 AM', '10:30 AM',
    '11:00 AM', '11:30 AM',
    '12:00 PM', '12:30 PM',
    '01:00 PM', '01:30 PM',
    '02:00 PM', '02:30 PM',
    '03:00 PM', '03:30 PM',
    '04:00 PM', '04:30 PM',
    '05:00 PM', '05:30 PM',
    '06:00 PM', '06:30 PM',
    '07:00 PM', '07:30 PM',
    '08:00 PM',
];

const buildEmptySlots = () =>
    DEFAULT_TIME_SLOTS.map((time) => ({ time, tasks: '', notes: '' }));

const normalizeSlots = (incomingSlots = [], { clearNotes = false } = {}) => {
    const map = new Map();
    if (Array.isArray(incomingSlots)) {
        incomingSlots.forEach((s) => {
            if (s && s.time) {
                map.set(String(s.time).trim(), {
                    tasks: String(s.tasks || '').trim(),
                    notes: clearNotes ? '' : String(s.notes || '').trim(),
                });
            }
        });
    }
    return DEFAULT_TIME_SLOTS.map((time) => {
        const match = map.get(time) || { tasks: '', notes: '' };
        return { time, tasks: match.tasks, notes: match.notes };
    });
};

const getTodayStr = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

const isValidDateStr = (val) => typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());

const resolveScheduleForUserDate = async (adminUserId, dateStr) => {
    // Run exact & latest-previous queries in parallel for lowest latency
    const [exact, previous] = await Promise.all([
        DailySchedule.findOne({ adminUser: adminUserId, date: dateStr })
            .select('slots updatedAt')
            .lean(),
        DailySchedule.findOne({ adminUser: adminUserId, date: { $lt: dateStr } })
            .sort({ date: -1 })
            .select('date slots updatedAt')
            .lean(),
    ]);

    if (exact) {
        return {
            date: dateStr,
            slots: normalizeSlots(exact.slots),
            isCarriedForward: false,
            carriedFromDate: null,
            updatedAt: exact.updatedAt,
        };
    }

    if (previous) {
        return {
            date: dateStr,
            slots: normalizeSlots(previous.slots, { clearNotes: true }),
            isCarriedForward: true,
            carriedFromDate: previous.date,
            updatedAt: previous.updatedAt,
        };
    }

    return {
        date: dateStr,
        slots: buildEmptySlots(),
        isCarriedForward: false,
        carriedFromDate: null,
        updatedAt: null,
    };
};

// GET /api/daily-schedule?date=YYYY-MM-DD&adminUserId=...
const getDailySchedule = async (req, res) => {
    try {
        const dateStr = isValidDateStr(req.query.date) ? req.query.date.trim() : getTodayStr();
        const currentUser = await User.findById(req.user.id)
            .select('_id name email isAdmin isSuperAdmin')
            .lean();

        if (!currentUser || (!currentUser.isAdmin && !currentUser.isSuperAdmin)) {
            return res.status(403).json({ success: false, message: 'Admin access required' });
        }

        const isSuperAdmin = Boolean(currentUser.isSuperAdmin);

        // Superadmin "All Admin Users" fast batched view (max 2 DB queries total)
        if (isSuperAdmin && req.query.adminUserId === 'all') {
            const adminUsers = await User.find({ isAdmin: true })
                .select('_id name email phone isSuperAdmin')
                .sort({ isSuperAdmin: -1, name: 1 })
                .lean();

            const adminIds = adminUsers.map((a) => a._id);
            const exactDocs = await DailySchedule.find({
                adminUser: { $in: adminIds },
                date: dateStr,
            })
                .select('adminUser slots updatedAt')
                .lean();

            const exactMap = new Map(exactDocs.map((d) => [String(d.adminUser), d]));
            const missingIds = adminIds.filter((id) => !exactMap.has(String(id)));

            const prevMap = new Map();
            if (missingIds.length > 0) {
                const prevAgg = await DailySchedule.aggregate([
                    { $match: { adminUser: { $in: missingIds }, date: { $lt: dateStr } } },
                    { $sort: { date: -1 } },
                    {
                        $group: {
                            _id: '$adminUser',
                            date: { $first: '$date' },
                            slots: { $first: '$slots' },
                            updatedAt: { $first: '$updatedAt' },
                        },
                    },
                ]);
                prevAgg.forEach((doc) => prevMap.set(String(doc._id), doc));
            }

            const allSchedules = adminUsers.map((admin) => {
                const key = String(admin._id);
                const exact = exactMap.get(key);
                if (exact) {
                    return {
                        adminUser: admin,
                        date: dateStr,
                        slots: normalizeSlots(exact.slots),
                        isCarriedForward: false,
                        carriedFromDate: null,
                        updatedAt: exact.updatedAt,
                    };
                }
                const prev = prevMap.get(key);
                if (prev) {
                    return {
                        adminUser: admin,
                        date: dateStr,
                        slots: normalizeSlots(prev.slots, { clearNotes: true }),
                        isCarriedForward: true,
                        carriedFromDate: prev.date,
                        updatedAt: prev.updatedAt,
                    };
                }
                return {
                    adminUser: admin,
                    date: dateStr,
                    slots: buildEmptySlots(),
                    isCarriedForward: false,
                    carriedFromDate: null,
                    updatedAt: null,
                };
            });

            return res.json({
                success: true,
                mode: 'all',
                date: dateStr,
                serverToday: getTodayStr(),
                data: allSchedules,
            });
        }

        const isSelf = !isSuperAdmin || !req.query.adminUserId || String(req.query.adminUserId) === String(currentUser._id);
        const targetUserId = isSelf ? currentUser._id : req.query.adminUserId;

        const [targetAdmin, resolved] = await Promise.all([
            isSelf
                ? Promise.resolve(currentUser)
                : User.findById(targetUserId).select('_id name email phone isSuperAdmin').lean(),
            resolveScheduleForUserDate(targetUserId, dateStr),
        ]);

        if (!targetAdmin) {
            return res.status(404).json({ success: false, message: 'Admin user not found' });
        }

        return res.json({
            success: true,
            mode: 'single',
            adminUser: targetAdmin,
            serverToday: getTodayStr(),
            ...resolved,
        });
    } catch (error) {
        console.error('Error in getDailySchedule:', error);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// GET /api/daily-schedule/admins (Superadmin only)
const getScheduleAdmins = async (req, res) => {
    try {
        const currentUser = await User.findById(req.user.id).select('_id isAdmin isSuperAdmin').lean();
        if (!currentUser || !currentUser.isSuperAdmin) {
            return res.status(403).json({ success: false, message: 'Superadmin access required' });
        }

        const admins = await User.find({ isAdmin: true })
            .select('_id name email phone isSuperAdmin')
            .sort({ isSuperAdmin: -1, name: 1 })
            .lean();

        return res.json({ success: true, data: admins });
    } catch (error) {
        console.error('Error in getScheduleAdmins:', error);
        return res.status(500).json({ success: false, message: error.message });
    }
};

// PUT /api/daily-schedule
const saveDailySchedule = async (req, res) => {
    try {
        const currentUser = await User.findById(req.user.id).select('_id name email isAdmin isSuperAdmin').lean();
        if (!currentUser || (!currentUser.isAdmin && !currentUser.isSuperAdmin)) {
            return res.status(403).json({ success: false, message: 'Admin access required' });
        }

        const todayStr = getTodayStr();
        const dateStr = isValidDateStr(req.body.date) ? req.body.date.trim() : todayStr;
        const isSuperAdmin = Boolean(currentUser.isSuperAdmin);

        let targetUserId = currentUser._id;
        if (isSuperAdmin && req.body.adminUserId && req.body.adminUserId !== 'all') {
            targetUserId = req.body.adminUserId;
        }

        // Notes are only editable for today or past dates (<= today); clear notes for future dates
        const isFutureDate = dateStr > todayStr;
        const cleanSlots = normalizeSlots(req.body.slots, { clearNotes: isFutureDate });

        const saved = await DailySchedule.findOneAndUpdate(
            { adminUser: targetUserId, date: dateStr },
            {
                $set: {
                    slots: cleanSlots,
                    updatedBy: currentUser._id,
                },
            },
            { new: true, upsert: true, setDefaultsOnInsert: true }
        )
            .select('date slots updatedAt')
            .lean();

        return res.json({
            success: true,
            message: `Daily schedule saved for ${dateStr}`,
            date: saved.date,
            serverToday: todayStr,
            slots: normalizeSlots(saved.slots),
            isCarriedForward: false,
            carriedFromDate: null,
            updatedAt: saved.updatedAt,
        });
    } catch (error) {
        console.error('Error in saveDailySchedule:', error);
        return res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    getDailySchedule,
    getScheduleAdmins,
    saveDailySchedule,
};
