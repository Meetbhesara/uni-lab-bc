const mongoose = require('mongoose');

const bankDetailsSchema = new mongoose.Schema({
    accountHolderName: { type: String, trim: true },
    bankName: { type: String, trim: true },
    accountNumber: { type: String, trim: true },
    ifscCode: { type: String, trim: true },
});

const catalogItemSchema = new mongoose.Schema({
    title: { type: String, trim: true, default: 'Catalog / Brochure' },
    url: { type: String, required: true },
    uploadedAt: { type: Date, default: Date.now }
});

const otherDocItemSchema = new mongoose.Schema({
    title: { type: String, trim: true, default: 'Other Document' },
    url: { type: String, required: true },
    uploadedAt: { type: Date, default: Date.now }
});

const companyMasterSchema = new mongoose.Schema({
    companyName: { type: String, required: true, trim: true },
    companyType: { type: String, trim: true, default: 'Unique Lab Instruments' }, // e.g. Unique Lab Instruments, Unique Survey, etc.
    division: { type: String, trim: true, default: 'Unique Lab Instruments' },
    address: { type: String, trim: true },
    state: { type: String, trim: true },
    pincode: { type: String, trim: true },
    udyamNumber: { type: String, trim: true },
    gstin: { type: String, trim: true },
    contactNo: { type: String, trim: true },
    email: { type: String, trim: true },
    bankDetails: { type: bankDetailsSchema, default: () => ({}) },
    panCardNumber: { type: String, trim: true },
    invoicePrefix: { type: String, trim: true }, // e.g. UE, ULI
    logo: { type: String }, // Path to uploaded logo
    udyamDoc: { type: String }, // Path to uploaded Udyam Registration PDF/Photo
    panCardDoc: { type: String }, // Path to uploaded PAN Card PDF/Photo
    gstDoc: { type: String }, // Path to uploaded GST Certificate PDF/Photo
    cancelledChequeDoc: { type: String }, // Path to uploaded Cancelled Cheque PDF/Photo
    paymentQrDoc: { type: String }, // Path to uploaded Payment QR Code image/PDF
    companyStamp: { type: String },
    visitingCard: { type: String }, // Path to uploaded Visiting Card image/PDF
    otherDoc: { type: String },
    otherDocTitle: { type: String, trim: true },
    otherDocs: { type: [otherDocItemSchema], default: [] },
    catalogs: { type: [catalogItemSchema], default: [] }
}, { timestamps: true });

module.exports = mongoose.model('CompanyMaster', companyMasterSchema);
