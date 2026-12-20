const mongoose = require('mongoose');

const MasterOptionSchema = new mongoose.Schema({
    category: {
        type: String,
        enum: ['designation', 'workType'],
        required: true,
        index: true
    },
    value: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120
    },
    normalizedValue: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        maxlength: 120
    },
    isHidden: {
        type: Boolean,
        default: false
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    hiddenBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    hiddenByName: {
        type: String,
        trim: true,
        default: ''
    },
    hiddenByEmail: {
        type: String,
        trim: true,
        default: ''
    },
    hiddenAt: {
        type: Date,
        default: null
    }
}, { timestamps: true });

MasterOptionSchema.index({ category: 1, normalizedValue: 1 }, { unique: true });

module.exports = mongoose.model('MasterOption', MasterOptionSchema);
