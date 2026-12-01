const SystemSettings = require('../models/SystemSettings');
const { broadcast } = require('./sseManager');

const SETTINGS_KEY = 'autoWhatsappSettings';

const DEFAULT_AUTO_WHATSAPP_SETTINGS = {
    masterEnabled: true,
    followUpCron: true,
    scheduleMaster: true,
    employeeExpense: true,
    employeeMaster: true,
    employeeTransfer: true
};

let cachedSettings = null;

const normalizeSettings = (raw = {}) => {
    const next = { ...DEFAULT_AUTO_WHATSAPP_SETTINGS };
    for (const key of Object.keys(DEFAULT_AUTO_WHATSAPP_SETTINGS)) {
        if (typeof raw[key] === 'boolean') {
            next[key] = raw[key];
        }
    }
    return next;
};

const getAutoWhatsappSettings = async () => {
    if (cachedSettings) {
        return { ...cachedSettings };
    }
    try {
        const doc = await SystemSettings.findOne({ key: SETTINGS_KEY }).lean();
        if (doc && doc.value) {
            const parsed = JSON.parse(doc.value);
            cachedSettings = normalizeSettings(parsed);
            return { ...cachedSettings };
        }
    } catch (err) {
        console.error('[AutoWhatsappSettings] Failed to load from DB:', err.message);
    }
    cachedSettings = { ...DEFAULT_AUTO_WHATSAPP_SETTINGS };
    return { ...cachedSettings };
};

const updateAutoWhatsappSettings = async (updates = {}) => {
    const current = await getAutoWhatsappSettings();
    const merged = normalizeSettings({ ...current, ...updates });

    await SystemSettings.findOneAndUpdate(
        { key: SETTINGS_KEY },
        { value: JSON.stringify(merged), updatedAt: new Date() },
        { upsert: true, new: true }
    );

    cachedSettings = { ...merged };
    broadcast('auto-whatsapp-settings-changed', { settings: merged });
    return { ...merged };
};

const isAutoWhatsappEnabled = async (categoryKey = null) => {
    const settings = await getAutoWhatsappSettings();
    if (!settings.masterEnabled) return false;
    if (categoryKey && Object.prototype.hasOwnProperty.call(settings, categoryKey)) {
        return Boolean(settings[categoryKey]);
    }
    return true;
};

module.exports = {
    DEFAULT_AUTO_WHATSAPP_SETTINGS,
    getAutoWhatsappSettings,
    updateAutoWhatsappSettings,
    isAutoWhatsappEnabled
};
