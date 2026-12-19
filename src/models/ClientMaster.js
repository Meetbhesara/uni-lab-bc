const mongoose = require('mongoose');

const DocumentSchema = new mongoose.Schema({
    name: { type: String, required: true },
    url: { type: String, required: true },
    type: { type: String }, // 'GST', 'PAN', 'MSME', or 'BANK'
    path: { type: String, required: true }
}, { _id: false });

const ClientMasterSchema = new mongoose.Schema({
    clientId: {
        type: String,
        unique: true
    },
    clientName: {
        type: String,
        trim: true,
        required: true
    },
    folderName: {
        type: String,
        trim: true,
        default: ''
    },
    storagePath: {
        type: String,
        trim: true,
        default: ''
    },
    refNo: {
        type: String,
        trim: true
    },
    clientGroup: {
        type: String,
        trim: true,
        default: ''
    },
    // Legacy single email (kept for backward compatibility)
    email: {
        type: String,
        lowercase: true,
        trim: true
    },
    // New: multiple emails support
    emails: {
        type: [String],
        default: []
    },
    contactPerson: {
        name: String,
        designation: { type: String, trim: true, default: '' },
        phone: String
    },
    panCard: {
        type: String,
        trim: true
    },
    clientAddress: {
        type: String,
        trim: true
    },
    pincode: {
        type: String,
        trim: true
    },
    district: {
        type: String,
        trim: true,
        default: ''
    },
    state: {
        type: String,
        trim: true
    },
    contactNumbers: {
        type: [String],
        default: []
    },
    gstNo: {
        type: String,
        trim: true
    },
    msmeNo: {
        type: String,
        trim: true
    },
    bankDetails: {
        accountHolderName: { type: String, trim: true, default: '' },
        accountNumber: { type: String, trim: true, default: '' },
        ifscCode: { type: String, trim: true, uppercase: true, default: '' },
        bankName: { type: String, trim: true, default: '' },
        bankAddress: { type: String, trim: true, default: '' }
    },
    openingBalance: {
        amount: { type: Number, default: 0 },
        type: { type: String, trim: true, default: '' }
    },
    documents: [DocumentSchema],
    createdAt: {
        type: Date,
        default: Date.now
    }
});

// Indexes
// 1. Client name search
ClientMasterSchema.index({ clientName: 'text' });
// 2. Sort by newest client
ClientMasterSchema.index({ createdAt: -1 });

module.exports = mongoose.model('ClientMaster', ClientMasterSchema);
