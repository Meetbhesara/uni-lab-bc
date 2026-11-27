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

// Dynamic Storage Configuration
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const useNas = process.env.USE_NAS;
        let nasBase = process.env.NAS_BASE_PATH || '/app/storage';
        if (useNas === 'true' && !nasBase.startsWith('/')) nasBase = '/' + nasBase;
        const localBase = process.env.LOCAL_BASE_PATH || './uploads';

        const namePart = (req.body.name || 'unknown').trim().replace(/[^a-z0-9]/gi, '_').toLowerCase();
        const idPart = (req.body.empId || 'unknown').trim().replace(/[^a-z0-9]/gi, '_').toLowerCase();
        const folderName = idPart;

        let targetDir;
        if (useNas === 'true') {
            targetDir = path.join(nasBase, 'employee_master', folderName);
            console.log('NAS MODE: targetDir is', targetDir);
        } else {
            const absoluteLocalBase = path.isAbsolute(localBase) ? localBase : path.join(process.cwd(), localBase);
            targetDir = path.join(absoluteLocalBase, 'employee_master', folderName);
            console.log('LOCAL MODE: targetDir is', targetDir);
        }

        if (!fs.existsSync(targetDir)) {
            console.log('Creating directory:', targetDir);
            fs.mkdirSync(targetDir, { recursive: true });
        }
        cb(null, targetDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
        cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
    }
});

const upload = multer({ 
    storage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|pdf/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);
        if (extname && mimetype) return cb(null, true);
        cb(new Error('Only images and PDFs are allowed'));
    }
});

router.get('/next-id', auth, checkPermission('employeeMaster_form', 'read'), getNextEmpId);
router.get('/:id', auth, checkPermission('employeeMaster_view', 'read'), getEmployeeById);

router.post('/', auth, checkPermission('employeeMaster_form', 'write'), upload.fields([
    { name: 'photo', maxCount: 1 },
    { name: 'aadharCard', maxCount: 1 },
    { name: 'panCard', maxCount: 1 },
    { name: 'voterId', maxCount: 1 },
    { name: 'drivingLicense', maxCount: 1 },
    { name: 'bankDocuments', maxCount: 10 },
    { name: 'resume', maxCount: 5 },
    { name: 'joiningLetter', maxCount: 5 },
    { name: 'salarySlips', maxCount: 20 },
    { name: 'insuranceDocs', maxCount: 10 },
    { name: 'mediclaimDocs', maxCount: 10 },
    { name: 'companyItemDocs', maxCount: 10 }
]), storeEmployeeMaster);

router.put('/:id', auth, checkPermission('employeeMaster_form', 'write'), upload.fields([
    { name: 'photo', maxCount: 1 },
    { name: 'aadharCard', maxCount: 1 },
    { name: 'panCard', maxCount: 1 },
    { name: 'voterId', maxCount: 1 },
    { name: 'drivingLicense', maxCount: 1 },
    { name: 'bankDocuments', maxCount: 10 },
    { name: 'resume', maxCount: 5 },
    { name: 'joiningLetter', maxCount: 5 },
    { name: 'salarySlips', maxCount: 20 },
    { name: 'insuranceDocs', maxCount: 10 },
    { name: 'mediclaimDocs', maxCount: 10 },
    { name: 'companyItemDocs', maxCount: 10 }
]), updateEmployeeMaster);

router.get('/', auth, checkPermission('employeeMaster_view', 'read'), getEmployees);
router.delete('/:id', auth, checkPermission('employeeMaster_view', 'write'), deleteEmployeeMaster);
router.post('/attendance-summaries', auth, checkPermission('employeeMaster_payment', 'read'), getBulkAttendanceSummaries);
router.get('/:id/attendance-summary', auth, checkPermission('employeeMaster_payment', 'read'), getAttendanceSummary);
router.get('/:id/attendance-detail', auth, checkPermission('employeeMaster_payment', 'read'), getAttendanceDetail);
router.put('/:id/monthly-payment', auth, checkPermission('employeeMaster_payment', 'write'), updateMonthlyPayment);
router.put('/:id/salary-increment', auth, checkPermission('employeeMaster_payment', 'write'), addSalaryIncrement);
router.delete('/:id/salary-increment/:historyId', auth, checkPermission('employeeMaster_payment', 'write'), cancelScheduledIncrement);
router.put('/:id/salary-date', auth, checkPermission('employeeMaster_payment', 'write'), updateSalaryDate);
router.post('/:id/salary-slips', auth, checkPermission('employeeMaster_payment', 'write'), upload.array('salarySlips', 10), uploadSalarySlips);
router.post('/:id/joining-letter', auth, checkPermission('employeeMaster_form', 'write'), upload.single('joiningLetter'), uploadJoiningLetter);

module.exports = router;
