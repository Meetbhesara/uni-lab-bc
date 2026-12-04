const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const auth = require('../middlewares/auth');
const checkPermission = require('../middlewares/checkPermission');
const { 
    storeEmployeeMaster, 
    updateEmployeeMaster, 
    getEmployees, 
    getNextEmpId, 
    deleteEmployeeMaster, 
    getEmployeeById, 
    updateMonthlyPayment, 
    addSalaryIncrement,
    cancelScheduledIncrement,
    updateSalaryDate,
    uploadSalarySlips,
    uploadJoiningLetter,
    getAttendanceSummary, 
    getBulkAttendanceSummaries, 
    getAttendanceDetail 
} = require('../controllers/employeeMasterController');

const {
    buildEmployeeFolderName,
    resolveExistingEmployeeFolder
} = require('../utils/pathHelper');

const getEmployeeMasterRoot = () => {
    const useNas = process.env.USE_NAS === 'true';
    let nasBase = process.env.NAS_BASE_PATH || '/app/storage';
    if (useNas && !nasBase.startsWith('/')) nasBase = '/' + nasBase;
    const localBase = process.env.LOCAL_BASE_PATH || './uploads';
    const absoluteLocalBase = path.isAbsolute(localBase) ? localBase : path.join(process.cwd(), localBase);
    return useNas
        ? path.join(nasBase, 'employee_master')
        : path.join(absoluteLocalBase, 'employee_master');
};

// Dynamic Storage Configuration
const storage = multer.diskStorage({
    destination: async (req, file, cb) => {
        try {
            const employeeMasterRoot = getEmployeeMasterRoot();
            let empIdVal = (req.body.empId || '').trim();
            let empNameVal = (req.body.name || '').trim();
            let existingFolder = '';

            // Resolve from DB on update / slip / joining-letter routes (handles Multer field ordering too)
            if (req.params && req.params.id && (!empIdVal || !empNameVal)) {
                try {
                    const EmployeeMaster = require('../models/EmployeeMaster');
                    const existing = await EmployeeMaster.findById(req.params.id).lean();
                    if (existing) {
                        if (!empIdVal) empIdVal = existing.empId || '';
                        if (!empNameVal) empNameVal = existing.name || '';
                        if (existing.folderName) existingFolder = existing.folderName;
                    }
                } catch (e) {}
            }

            let targetDir;
            if (empIdVal && empNameVal) {
                const desiredFolder = buildEmployeeFolderName(empIdVal, empNameVal);
                targetDir = resolveExistingEmployeeFolder(employeeMasterRoot, empIdVal, existingFolder || desiredFolder);
            } else if (empIdVal) {
                targetDir = resolveExistingEmployeeFolder(employeeMasterRoot, empIdVal, existingFolder || empIdVal);
            } else {
                targetDir = path.join(employeeMasterRoot, 'unknown');
            }

            if (!fs.existsSync(targetDir)) {
                fs.mkdirSync(targetDir, { recursive: true });
            }
            cb(null, targetDir);
        } catch (err) {
            cb(err);
        }
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
        cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname || ''));
    }
});

const upload = multer({
    storage,
    // Allow any file size & large multipart fields for Employee Master documents
    limits: {
        fileSize: Infinity,
        fieldSize: Infinity
    },
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase();
        const blockedExt = /\.(exe|bat|cmd|sh|msi|dll|php|phtml|jsp|asp|aspx)$/i;
        if (blockedExt.test(ext)) {
            return cb(new Error('Executable files are not allowed'));
        }
        const allowedExt = /\.(jpeg|jpg|png|gif|webp|bmp|heic|heif|tif|tiff|pdf|doc|docx|xls|xlsx|csv|txt)$/i;
        const mime = (file.mimetype || '').toLowerCase();
        if (
            allowedExt.test(ext) ||
            mime.startsWith('image/') ||
            mime === 'application/pdf' ||
            mime.includes('word') ||
            mime.includes('excel') ||
            mime.includes('spreadsheet') ||
            mime === 'text/plain' ||
            mime === 'text/csv' ||
            mime === 'application/octet-stream'
        ) {
            return cb(null, true);
        }
        cb(new Error('Unsupported file format. Please upload images, PDF, or Office documents.'));
    }
});

const withUpload = (middleware) => (req, res, next) => {
    middleware(req, res, (err) => {
        if (err) {
            console.error('[EmployeeMaster Upload Error]:', err);
            return res.status(400).json({
                success: false,
                message: err.message || 'File upload failed'
            });
        }
        next();
    });
};

const employeeDocsFields = upload.fields([
    { name: 'photo', maxCount: 1 },
    { name: 'aadharCard', maxCount: 1 },
    { name: 'panCard', maxCount: 1 },
    { name: 'voterId', maxCount: 1 },
    { name: 'drivingLicense', maxCount: 1 },
    { name: 'bankDocuments', maxCount: 20 },
    { name: 'resume', maxCount: 10 },
    { name: 'joiningLetter', maxCount: 10 },
    { name: 'salarySlips', maxCount: 50 },
    { name: 'insuranceDocs', maxCount: 20 },
    { name: 'mediclaimDocs', maxCount: 20 },
    { name: 'companyItemDocs', maxCount: 20 }
]);

router.get('/next-id', auth, checkPermission('employeeMaster_form', 'read'), getNextEmpId);
router.get('/:id', auth, checkPermission('employeeMaster_view', 'read'), getEmployeeById);

router.post('/', auth, checkPermission('employeeMaster_form', 'write'), withUpload(employeeDocsFields), storeEmployeeMaster);

router.put('/:id', auth, checkPermission('employeeMaster_form', 'write'), withUpload(employeeDocsFields), updateEmployeeMaster);

router.get('/', auth, checkPermission('employeeMaster_view', 'read'), getEmployees);
router.delete('/:id', auth, checkPermission('employeeMaster_view', 'write'), deleteEmployeeMaster);
router.post('/attendance-summaries', auth, checkPermission('employeeMaster_payment', 'read'), getBulkAttendanceSummaries);
router.get('/:id/attendance-summary', auth, checkPermission('employeeMaster_payment', 'read'), getAttendanceSummary);
router.get('/:id/attendance-detail', auth, checkPermission('employeeMaster_payment', 'read'), getAttendanceDetail);
router.put('/:id/monthly-payment', auth, checkPermission('employeeMaster_payment', 'write'), updateMonthlyPayment);
router.put('/:id/salary-increment', auth, checkPermission('employeeMaster_payment', 'write'), addSalaryIncrement);
router.delete('/:id/salary-increment/:historyId', auth, checkPermission('employeeMaster_payment', 'write'), cancelScheduledIncrement);
router.put('/:id/salary-date', auth, checkPermission('employeeMaster_payment', 'write'), updateSalaryDate);
router.post('/:id/salary-slips', auth, checkPermission('employeeMaster_payment', 'write'), withUpload(upload.array('salarySlips', 20)), uploadSalarySlips);
router.post('/:id/joining-letter', auth, checkPermission('employeeMaster_form', 'write'), withUpload(upload.single('joiningLetter')), uploadJoiningLetter);

module.exports = router;
