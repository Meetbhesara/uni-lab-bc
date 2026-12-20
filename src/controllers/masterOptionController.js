const MasterOption = require('../models/MasterOption');
const User = require('../models/User');

const ALLOWED_CATEGORIES = new Set(['designation', 'workType']);

const parseAndValidateInput = (rawCategory, rawValue) => {
    const category = String(rawCategory || '').trim();
    const value = String(rawValue || '').trim();
    if (!ALLOWED_CATEGORIES.has(category)) {
        return { error: 'Invalid category. Allowed: designation, workType' };
    }
    if (!value) {
        return { error: 'Option value is required' };
    }
    if (value.length > 120) {
        return { error: 'Option value must be 120 characters or less' };
    }
    return {
        category,
        value,
        normalizedValue: value.toLowerCase()
    };
};

const getMasterOptions = async (req, res) => {
    try {
        const filter = {};
        if (req.query.category) {
            const cat = String(req.query.category).trim();
            if (!ALLOWED_CATEGORIES.has(cat)) {
                return res.status(400).json({ success: false, message: 'Invalid category' });
            }
            filter.category = cat;
        }

        const docs = await MasterOption.find(filter).sort({ value: 1 }).lean();
        const grouped = {
            designation: { active: [], hidden: [] },
            workType: { active: [], hidden: [] }
        };

        for (const doc of docs) {
            if (!grouped[doc.category]) continue;
            if (doc.isHidden) {
                grouped[doc.category].hidden.push(doc.value);
            } else {
                grouped[doc.category].active.push(doc.value);
            }
        }

        res.json({ success: true, data: grouped });
    } catch (error) {
        console.error('getMasterOptions error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to load master options' });
    }
};

const upsertMasterOption = async (req, res) => {
    try {
        const userId = req.user && (req.user.id || req.user._id);
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized' });
        }
        const dbUser = await User.findById(userId).select('isAdmin isSuperAdmin');
        if (!dbUser || (!dbUser.isAdmin && !dbUser.isSuperAdmin)) {
            return res.status(403).json({ success: false, message: 'Forbidden: Admins only' });
        }

        const parsed = parseAndValidateInput(req.body?.category, req.body?.value);
        if (parsed.error) {
            return res.status(400).json({ success: false, message: parsed.error });
        }

        const doc = await MasterOption.findOneAndUpdate(
            { category: parsed.category, normalizedValue: parsed.normalizedValue },
            {
                $set: {
                    value: parsed.value,
                    isHidden: false,
                    hiddenBy: null,
                    hiddenByName: '',
                    hiddenByEmail: '',
                    hiddenAt: null
                },
                $setOnInsert: {
                    createdBy: dbUser._id
                }
            },
            { new: true, upsert: true, runValidators: true }
        );

        res.json({ success: true, data: doc });
    } catch (error) {
        console.error('upsertMasterOption error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to save master option' });
    }
};

const hideMasterOption = async (req, res) => {
    try {
        const rawCategory = req.body?.category ?? req.query?.category;
        const rawValue = req.body?.value ?? req.query?.value;
        const parsed = parseAndValidateInput(rawCategory, rawValue);
        if (parsed.error) {
            return res.status(400).json({ success: false, message: parsed.error });
        }

        const doc = await MasterOption.findOneAndUpdate(
            { category: parsed.category, normalizedValue: parsed.normalizedValue },
            {
                $set: {
                    value: parsed.value,
                    isHidden: true,
                    hiddenBy: req.superAdminUser._id,
                    hiddenByName: req.superAdminUser.name || '',
                    hiddenByEmail: req.superAdminUser.email || '',
                    hiddenAt: new Date()
                }
            },
            { new: true, upsert: true, runValidators: true }
        );

        console.log(
            `[MasterOption] Super Admin (${req.superAdminUser.email || req.superAdminUser._id}) hid ${parsed.category}: "${parsed.value}"`
        );

        res.json({
            success: true,
            message: `Removed "${parsed.value}" from ${parsed.category === 'workType' ? 'Type of Work' : 'Designation'} list`,
            data: doc
        });
    } catch (error) {
        console.error('hideMasterOption error:', error.message);
        res.status(500).json({ success: false, message: 'Failed to remove master option' });
    }
};

module.exports = {
    getMasterOptions,
    upsertMasterOption,
    hideMasterOption
};
