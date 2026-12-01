const mongoose = require('mongoose');

const slotSchema = new mongoose.Schema(
    {
        time: { type: String, required: true, trim: true },
        tasks: { type: String, default: '', trim: true },
        notes: { type: String, default: '', trim: true },
    },
    { _id: false }
);

const dailyScheduleSchema = new mongoose.Schema(
    {
        adminUser: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true,
        },
        date: {
            type: String, // YYYY-MM-DD
            required: true,
            trim: true,
        },
        slots: {
            type: [slotSchema],
            default: [],
        },
        updatedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
        },
    },
    { timestamps: true }
);

dailyScheduleSchema.index({ adminUser: 1, date: 1 }, { unique: true });

module.exports = mongoose.model('DailySchedule', dailyScheduleSchema);
