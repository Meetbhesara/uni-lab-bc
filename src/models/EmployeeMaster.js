const mongoose = require('mongoose');

const EmployeeMasterSchema = new mongoose.Schema({
    empId: {
        type: String,
        unique: true
    },
    name: {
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
    salary: {
        type: Number,
        default: 0
    },
    previousSalary: {
        type: Number,
        default: 0
    },
    salaryDate: {
        type: String,
        trim: true,
        default: ''
    },
    salaryStartDate: {
        type: String,
        trim: true,
        default: ''
    },
    salaryEndDate: {
        type: String,
        trim: true,
        default: ''
    },
    salaryIncrementDate: {
        type: String,
        trim: true,
        default: ''
    },
    salaryHistory: [
        {
            date: { type: String, required: true },
            previousSalary: { type: Number, default: 0 },
            newSalary: { type: Number, default: 0 },
            incrementAmount: { type: Number, default: 0 },
            percentage: { type: Number, default: 0 },
            remarks: { type: String, default: '' },
            status: { type: String, enum: ['Applied', 'Scheduled'], default: 'Applied' },
            appliedAt: { type: Date },
            createdAt: { type: Date, default: Date.now }
        }
    ],
    totalAmount: {
        type: Number,
        default: 0
    },
    designation: {
        type: String,
        trim: true
    },
    joiningDate: {
        type: String,
        trim: true,
        default: ''
    },
    email: {
        type: String,
        lowercase: true,
        trim: true
    },
    phone: {
        type: String,
        trim: true,
        required: true
    },
    addressLine1: {
        street: String,
        city: String,
        pincode: String
    },
    addressLine2: {
        street: String,
        city: String,
        pincode: String
    },
    emergencyContact: {
        name: String,
        phone: String
    },
    bankDetails: {
        bankName: { type: String, trim: true },
        accountName: { type: String, trim: true },
        accountNumber: { type: String, trim: true },
        ifscCode: { type: String, trim: true, uppercase: true },
        documents: [
            {
                name: String,
                url: String,
                path: String
            }
        ]
    },
    status: {
        type: String,
        enum: ['Active', 'Deactive'],
        default: 'Active'
    },
    company: {
        type: String,
        trim: true,
        default: ''
    },
    branch: {
        type: String,
        trim: true,
        default: ''
    },
    dob: {
        type: String,
        trim: true,
        default: ''
    },
    bloodGroup: {
        type: String,
        trim: true,
        default: ''
    },
    gender: {
        type: String,
        enum: ['Male', 'Female', 'Other', ''],
        default: ''
    },
    maritalStatus: {
        type: String,
        enum: ['Single', 'Married', 'Divorced', 'Widowed', ''],
        default: 'Single'
    },
    marriageDate: {
        type: String,
        trim: true,
        default: ''
    },
    reportedTo: {
        type: String,
        trim: true,
        default: ''
    },
    companyItems: {
        insuranceNumber: { type: String, trim: true, default: '' },
        insuranceProvider: { type: String, trim: true, default: '' },
        insuranceExpiry: { type: String, trim: true, default: '' },
        mediclaimNumber: { type: String, trim: true, default: '' },
        mediclaimProvider: { type: String, trim: true, default: '' },
        mediclaimExpiry: { type: String, trim: true, default: '' },
        issuedItems: { type: String, trim: true, default: '' },
        remarks: { type: String, trim: true, default: '' }
    },
    resume: {
        name: String,
        url: String,
        path: String
    },
    resumes: [
        {
            name: String,
            url: String,
            path: String
        }
    ],
    joiningLetter: {
        name: String,
        url: String,
        path: String
    },
    joiningLetters: [
        {
            name: String,
            url: String,
            path: String,
            title: String
        }
    ],
    salarySlips: [
        {
            name: String,
            url: String,
            path: String,
            title: String
        }
    ],
    insuranceDocs: [
        {
            name: String,
            url: String,
            path: String,
            title: String
        }
    ],
    mediclaimDocs: [
        {
            name: String,
            url: String,
            path: String,
            title: String
        }
    ],
    companyItemDocs: [
        {
            name: String,
            url: String,
            path: String,
            title: String
        }
    ],
    showInPaymentReport: {
        type: Boolean,
        default: true
    },
    foodAllowance: {
        type: String,
        enum: ['Food', 'Without Food'],
        default: 'Food'
    },
    paymentMode: {
        type: String,
        enum: ['Cash', 'Cheque', 'UPI'],
        default: 'Cash'
    },
    paymentStatus: {
        type: String,
        enum: ['Pending', 'Done'],
        default: 'Pending'
    },
    photo: {
        name: String,
        url: String,
        path: String
    },
    aadharNumber: { type: String, trim: true, default: '' },
    aadharCard: {
        name: String,
        url: String,
        path: String
    },
    panNumber: { type: String, trim: true, default: '' },
    panCard: {
        name: String,
        url: String,
        path: String
    },
    voterIdNumber: { type: String, trim: true, default: '' },
    voterId: {
        name: String,
        url: String,
        path: String
    },
    drivingLicenseNumber: { type: String, trim: true, default: '' },
    drivingLicense: {
        name: String,
        url: String,
        path: String
    },
    monthlyPayments: [
        {
            month: { type: String, required: true },
            paymentMode: { type: String, enum: ['Cash', 'Cheque', 'UPI'], default: 'Cash' },
            paymentStatus: { type: String, enum: ['Pending', 'Done'], default: 'Pending' },
            presentDays: { type: Number, default: null },
            absentDays: { type: Number, default: null },
            upad: { type: Number, default: 0 },
            incentive: { type: Number, default: 0 }
        }
    ],
    statusHistory: [
        {
            status: { type: String, enum: ['Active', 'Deactive'] },
            timestamp: { type: Date, default: Date.now }
        }
    ],
    createdAt: {
        type: Date,
        default: Date.now
    }
});

// ── Indexes (fixes 46.55% error rate under load) ────────────────────────
// 1. Active employee list (most common admin view)
EmployeeMasterSchema.index({ status: 1, createdAt: -1 });
// 2. Payment report filter
EmployeeMasterSchema.index({ showInPaymentReport: 1, status: 1 });
// 3. Designation-based filtering
EmployeeMasterSchema.index({ designation: 1 });

module.exports = mongoose.model('EmployeeMaster', EmployeeMasterSchema);
