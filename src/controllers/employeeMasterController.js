const EmployeeMaster = require('../models/EmployeeMaster');

const Counter = require('../models/Counter');
const path = require('path');
const fs = require('fs');
const { sendWhatsapp } = require('../utils/whatsappService');
const { broadcast } = require('../utils/sseManager');
const { isAutoWhatsappEnabled } = require('../utils/autoWhatsappSettings');
const {
    buildEmployeeFolderName,
    resolveExistingEmployeeFolder
} = require('../utils/pathHelper');

const getEmployeeMasterStorageRoot = () => {
    const useNas = process.env.USE_NAS === 'true';
    let nasBase = process.env.NAS_BASE_PATH || '/app/storage';
    if (useNas && !nasBase.startsWith('/')) nasBase = '/' + nasBase;
    const localBase = process.env.LOCAL_BASE_PATH || './uploads';
    const absoluteLocalBase = path.isAbsolute(localBase) ? localBase : path.join(process.cwd(), localBase);
    return useNas ? path.join(nasBase, 'employee_master') : path.join(absoluteLocalBase, 'employee_master');
};

const moveFileIntoFolder = (fileObj, targetDir) => {
    if (!fileObj || !fileObj.path) return fileObj?.path || '';
    if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
    }
    const currentDir = path.dirname(fileObj.path);
    const fileName = path.basename(fileObj.path);
    const destPath = path.join(targetDir, fileName);

    if (path.resolve(currentDir) !== path.resolve(targetDir) && fs.existsSync(fileObj.path)) {
        try {
            fs.renameSync(fileObj.path, destPath);
        } catch (err) {
            if (err.code === 'EXDEV') {
                fs.copyFileSync(fileObj.path, destPath);
                fs.unlinkSync(fileObj.path);
            } else {
                throw err;
            }
        }
        try {
            if (fs.existsSync(currentDir) && fs.readdirSync(currentDir).length === 0) {
                fs.rmdirSync(currentDir);
            }
        } catch (e) {}
        return destPath;
    }
    return fileObj.path;
};

const renameEmployeeFolderSafely = (oldDir, newDir) => {
    if (!oldDir || !newDir || !fs.existsSync(oldDir)) return;
    const resolvedOld = path.resolve(oldDir);
    const resolvedNew = path.resolve(newDir);
    if (resolvedOld === resolvedNew) return;

    // Two-step rename for case-only changes on Windows/case-insensitive volumes
    if (resolvedOld.toLowerCase() === resolvedNew.toLowerCase()) {
        const tempDir = `${newDir}__tmp_${Date.now()}`;
        fs.renameSync(oldDir, tempDir);
        fs.renameSync(tempDir, newDir);
        return;
    }

    if (fs.existsSync(newDir)) {
        fs.readdirSync(oldDir).forEach(file => {
            const src = path.join(oldDir, file);
            const dest = path.join(newDir, file);
            if (!fs.existsSync(dest)) {
                try {
                    fs.renameSync(src, dest);
                } catch (err) {
                    if (err.code === 'EXDEV') {
                        fs.copyFileSync(src, dest);
                        fs.unlinkSync(src);
                    } else {
                        throw err;
                    }
                }
            }
        });
        try {
            if (fs.readdirSync(oldDir).length === 0) fs.rmdirSync(oldDir);
        } catch (e) {}
    } else {
        try {
            fs.renameSync(oldDir, newDir);
        } catch (err) {
            if (err.code === 'EXDEV') {
                fs.mkdirSync(newDir, { recursive: true });
                fs.readdirSync(oldDir).forEach(file => {
                    const src = path.join(oldDir, file);
                    const dest = path.join(newDir, file);
                    fs.copyFileSync(src, dest);
                    fs.unlinkSync(src);
                });
                fs.rmSync(oldDir, { recursive: true, force: true });
            } else {
                throw err;
            }
        }
    }
};

const rewriteEmployeeDocUrlPath = (fileObj, newFolderName, newDir) => {
    if (!fileObj) return null;
    if (fileObj.url && fileObj.url.includes('/employee_master/')) {
        fileObj.url = fileObj.url.replace(/\/employee_master\/[^/]+\//, `/employee_master/${newFolderName}/`);
    }
    if (fileObj.path) {
        const baseName = path.basename(fileObj.path);
        if (newDir && fs.existsSync(path.join(newDir, baseName))) {
            fileObj.path = path.join(newDir, baseName);
        } else if (fileObj.path.includes('employee_master')) {
            fileObj.path = fileObj.path
                .replace(/\/employee_master\/[^/]+\//, `/employee_master/${newFolderName}/`)
                .replace(/\\employee_master\\[^\\]+\\/, `\\employee_master\\${newFolderName}\\`);
        }
    }
    return fileObj;
};

const syncEmployeeFolder = (employeeDoc, targetName) => {
    const activeRoot = getEmployeeMasterStorageRoot();
    const folderName = buildEmployeeFolderName(employeeDoc.empId, targetName !== undefined ? targetName : employeeDoc.name);
    const existingResolvedDir = resolveExistingEmployeeFolder(
        activeRoot,
        employeeDoc.empId,
        employeeDoc.folderName || employeeDoc.empId
    );
    const oldFolderName = fs.existsSync(existingResolvedDir)
        ? path.basename(existingResolvedDir)
        : (employeeDoc.folderName || employeeDoc.empId);
    const targetDir = path.join(activeRoot, folderName);

    if (oldFolderName !== folderName && fs.existsSync(existingResolvedDir)) {
        renameEmployeeFolderSafely(existingResolvedDir, targetDir);
    } else if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
    }

    employeeDoc.folderName = folderName;
    employeeDoc.storagePath = `/uploads/employee_master/${folderName}`;
    return { folderName, oldFolderName, targetDir };
};

const rewriteAllEmployeeDocs = (employeeDoc, folderName, targetDir) => {
    const singleFields = ['photo', 'aadharCard', 'panCard', 'voterId', 'drivingLicense', 'resume', 'joiningLetter'];
    for (const key of singleFields) {
        if (employeeDoc[key]) {
            employeeDoc[key] = rewriteEmployeeDocUrlPath(employeeDoc[key], folderName, targetDir);
        }
    }
    const arrayFields = ['resumes', 'joiningLetters', 'salarySlips', 'insuranceDocs', 'mediclaimDocs', 'companyItemDocs'];
    for (const key of arrayFields) {
        if (Array.isArray(employeeDoc[key])) {
            employeeDoc[key] = employeeDoc[key].map(doc => rewriteEmployeeDocUrlPath(doc, folderName, targetDir)).filter(Boolean);
        }
    }
    if (employeeDoc.bankDetails && Array.isArray(employeeDoc.bankDetails.documents)) {
        employeeDoc.bankDetails.documents = employeeDoc.bankDetails.documents
            .map(doc => rewriteEmployeeDocUrlPath(doc, folderName, targetDir))
            .filter(Boolean);
    }
};

const getTodayIST = () => {
    const istDate = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
    return istDate.toISOString().split('T')[0];
};

const applyDueIncrementsOnEmployee = (employee, todayStr = getTodayIST()) => {
    if (!employee || !Array.isArray(employee.salaryHistory) || employee.salaryHistory.length === 0) {
        return false;
    }

    const dueEntries = employee.salaryHistory
        .filter(entry => entry.status === 'Scheduled' && entry.date && entry.date <= todayStr)
        .sort((a, b) => {
            const cmp = a.date.localeCompare(b.date);
            if (cmp !== 0) return cmp;
            return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
        });

    if (dueEntries.length === 0) return false;

    for (const entry of dueEntries) {
        const prevSal = Number(employee.salary) || 0;
        const nextSal = Number(entry.newSalary) || 0;
        const incAmt = nextSal - prevSal;
        const pct = prevSal > 0 ? parseFloat(((incAmt / prevSal) * 100).toFixed(1)) : 0;

        entry.previousSalary = prevSal;
        entry.incrementAmount = incAmt;
        entry.percentage = Number(pct);
        entry.status = 'Applied';
        entry.appliedAt = new Date();

        employee.previousSalary = prevSal;
        employee.salary = nextSal;
        employee.salaryIncrementDate = entry.date;
    }

    return true;
};

const syncDueSalaryIncrements = async () => {
    const todayStr = getTodayIST();
    const candidates = await EmployeeMaster.find({
        salaryHistory: {
            $elemMatch: {
                status: 'Scheduled',
                date: { $lte: todayStr }
            }
        }
    });

    let updatedCount = 0;
    for (const emp of candidates) {
        if (applyDueIncrementsOnEmployee(emp, todayStr)) {
            await emp.save();
            updatedCount++;
        }
    }

    if (updatedCount > 0) {
        broadcast('employee-changed', { action: 'salary-incremented' });
    }
    return updatedCount;
};

const normalizeSalaryDateInput = (val) => {
    if (val === undefined || val === null) return '';
    const s = String(val).trim();
    if (!s) return '';
    const dayMatch = /^(\d{1,2})(?:st|nd|rd|th)?(?:\s+of\s+every\s+month)?$/i.exec(s);
    if (dayMatch) {
        const num = parseInt(dayMatch[1], 10);
        if (num >= 1 && num <= 28) return String(num);
    }
    const isoMatch = /^\d{4}-\d{2}-(\d{2})$/.exec(s);
    if (isoMatch) {
        const num = parseInt(isoMatch[1], 10);
        if (num >= 1 && num <= 28) return String(num);
    }
    return null;
};

const sendEmployeeDetailsNotification = async (employee, isNew = true, adminId = null) => {
    try {
        if (!(await isAutoWhatsappEnabled('employeeMaster'))) {
            console.log('[WhatsApp] Automatic Employee Master notifications disabled in settings. Skipping.');
            return;
        }
        if (!employee.phone) {
            console.log('Employee has no phone number, skipping WhatsApp notification.');
            return;
        }

        const title = isNew ? '*🆕 NEW EMPLOYEE REGISTERED*' : '*🔄 EMPLOYEE DETAILS UPDATED*';
        const bank = employee.bankDetails || {};

        const message = `${title}\n` +
            `---------------------------------------\n` +
            `Hello *${employee.name}*,\n\n` +
            `Your employee profile ${isNew ? 'has been successfully registered' : 'details have been updated'} in our system. Please verify your details below:\n\n` +
            `*👤 Employee ID:* ${employee.empId}\n` +
            (employee.company ? `*🏢 Company:* ${employee.company}\n` : '') +
            (employee.branch ? `*📍 Branch:* ${employee.branch}\n` : '') +
            `*📛 Designation:* ${employee.designation || 'N/A'}\n` +
            `*📞 Mobile No:* ${employee.phone}\n` +
            `*📧 Email:* ${employee.email || 'N/A'}\n` +
            `*💰 Salary:* ₹${parseFloat(employee.salary || 0).toLocaleString()}/month\n` +
            `*🍽️ Food Allowance:* ${employee.foodAllowance || 'Food'}\n\n` +
            `*🏦 BANK DETAILS:*\n` +
            `*   Bank Name:* ${bank.bankName || 'N/A'}\n` +
            `*   Account Name:* ${bank.accountName || 'N/A'}\n` +
            `*   Account Number:* ${bank.accountNumber || 'N/A'}\n` +
            `*   IFSC Code:* ${bank.ifscCode || 'N/A'}\n\n` +
            `---------------------------------------\n` +
            `*⚠️ WARNING:*\n` +
            `Please check your *Bank Account Number* and *IFSC Code* very carefully. If there is any mistake, your salary will be transferred to the wrong account.\n\n` +
            `*📞 ACTION REQUIRED:*\n` +
            `After reading this, please reply to this message or call the senior member to confirm that all your details are 100% correct.`;

        console.log(`[WhatsApp] Preparing to send text to: ${employee.phone}`);
        await sendWhatsapp(employee.phone.toString().trim(), message, adminId, false);
        console.log('[WhatsApp] Message sent successfully.');
    } catch (err) {
        console.error('[WhatsApp] Exception caught sending text:', err);
    }
};

const sendEmployeeDeactivationNotification = async (employee, adminId = null) => {
    try {
        if (!(await isAutoWhatsappEnabled('employeeMaster'))) {
            console.log('[WhatsApp] Automatic Employee Master deactivation notification disabled in settings. Skipping.');
            return;
        }
        if (!employee.phone) {
            console.log('Employee has no phone number, skipping WhatsApp deactivation notification.');
            return;
        }

        const message = `*❌ EMPLOYEE STATUS UPDATED: DEACTIVATED*\n` +
            `---------------------------------------\n` +
            `Hello *${employee.name}*,\n\n` +
            `Your employee profile status has been changed to *DEACTIVE* in our system.\n\n` +
            `If you believe this is a mistake or have any questions, please reply to this message or call the senior member immediately.`;

        console.log(`[WhatsApp] Preparing to send text to: ${employee.phone}`);
        await sendWhatsapp(employee.phone.toString().trim(), message, adminId, false);
        console.log('[WhatsApp] Message sent successfully.');
    } catch (err) {
        console.error('[WhatsApp] Exception caught sending text:', err);
    }
};

const storeEmployeeMaster = async (req, res) => {
    try {
        console.log('Incoming Employee Master data:', req.body);
        console.log('Incoming Employee Master files:', req.files);
        const {
            name,
            email,
            phone,
            addressLine1,
            addressLine2,
            emergencyContact,
            bankDetails,
            salary,
            salaryDate,
            salaryStartDate,
            salaryEndDate,
            salaryIncrementDate,
            previousSalary,
            designation,
            paymentMode,
            paymentStatus,
            foodAllowance,
            status,
            company,
            branch,
            joiningDate,
            dob,
            bloodGroup,
            gender,
            maritalStatus,
            marriageDate,
            reportedTo,
            companyItems,
            aadharNumber,
            panNumber,
            voterIdNumber,
            drivingLicenseNumber
        } = req.body;
        const files = req.files;

        // Parse JSON strings from multipart form data
        const parse = (val) => {
            try { return typeof val === 'string' ? JSON.parse(val) : val; }
            catch (e) { return val; }
        };

        // Autogenerate EMP ID (without separate Counter collection)
        const lastEmployee = await EmployeeMaster.findOne({}, { empId: 1 }).sort({ empId: -1 });
        let nextSeq = 1;
        if (lastEmployee && lastEmployee.empId) {
            nextSeq = parseInt(lastEmployee.empId) + 1;
        }
        const generatedEmpId = String(nextSeq).padStart(4, '0');

        // Canonical folder naming: "0001-CAPITAL EMPLOYEE NAME"
        const activeRoot = getEmployeeMasterStorageRoot();
        const folderName = buildEmployeeFolderName(generatedEmpId, name);
        const targetDir = path.join(activeRoot, folderName);
        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }

        const fileToObj = (file) => {
            if (!file) return null;
            const f = Array.isArray(file) ? file[0] : file;
            if (!f) return null;
            const finalPath = moveFileIntoFolder(f, targetDir);
            return {
                name: f.originalname,
                url: `/uploads/employee_master/${folderName}/${path.basename(finalPath)}`,
                path: finalPath
            };
        };

        const filesToArr = (filesArr) => {
            if (!filesArr) return [];
            const arr = Array.isArray(filesArr) ? filesArr : [filesArr];
            return arr.map(f => {
                const finalPath = moveFileIntoFolder(f, targetDir);
                return {
                    name: f.originalname,
                    url: `/uploads/employee_master/${folderName}/${path.basename(finalPath)}`,
                    path: finalPath
                };
            });
        };

        const parsedBankDetails = parse(bankDetails) || {};
        const parsedCompanyItems = parse(companyItems) || {};
        const normalizedSalaryDate = normalizeSalaryDateInput(salaryDate);
        if (normalizedSalaryDate === null) {
            return res.status(400).json({
                success: false,
                message: 'Salary disbursement day must be between 1st and 28th of every month'
            });
        }

        const record = new EmployeeMaster({
            empId: generatedEmpId,
            name,
            folderName,
            storagePath: `/uploads/employee_master/${folderName}`,
            salary: Number(salary) || 0,
            previousSalary: Number(previousSalary) || 0,
            salaryDate: normalizedSalaryDate,
            salaryStartDate: (salaryStartDate || '').trim(),
            salaryEndDate: (salaryEndDate || '').trim(),
            salaryIncrementDate: (salaryIncrementDate || '').trim(),
            designation,
            email,
            phone,
            company: (company || '').trim(),
            branch: (branch || '').trim(),
            joiningDate: (joiningDate || '').trim(),
            dob: dob || '',
            bloodGroup: bloodGroup || '',
            gender: gender || '',
            maritalStatus: maritalStatus || 'Single',
            marriageDate: marriageDate || '',
            reportedTo: (reportedTo || '').trim(),
            companyItems: {
                insuranceNumber: parsedCompanyItems.insuranceNumber || '',
                insuranceProvider: parsedCompanyItems.insuranceProvider || '',
                insuranceExpiry: parsedCompanyItems.insuranceExpiry || '',
                mediclaimNumber: parsedCompanyItems.mediclaimNumber || '',
                mediclaimProvider: parsedCompanyItems.mediclaimProvider || '',
                mediclaimExpiry: parsedCompanyItems.mediclaimExpiry || '',
                issuedItems: parsedCompanyItems.issuedItems || '',
                remarks: parsedCompanyItems.remarks || '',
            },
            addressLine1: parse(addressLine1),
            addressLine2: parse(addressLine2),
            emergencyContact: parse(emergencyContact),
            bankDetails: {
                bankName: parsedBankDetails.bankName || '',
                accountName: parsedBankDetails.accountName || '',
                accountNumber: parsedBankDetails.accountNumber || '',
                ifscCode: parsedBankDetails.ifscCode || '',
                documents: filesToArr(files?.bankDocuments),
            },
            paymentMode: paymentMode || 'Cash',
            paymentStatus: paymentStatus || 'Pending',
            foodAllowance: foodAllowance || 'Food',
            status: status || 'Active',
            statusHistory: [{ status: status || 'Active', timestamp: new Date() }],
            photo: fileToObj(files?.photo),
            aadharNumber: (aadharNumber || '').trim(),
            aadharCard: fileToObj(files?.aadharCard),
            panNumber: (panNumber || '').trim().toUpperCase(),
            panCard: fileToObj(files?.panCard),
            voterIdNumber: (voterIdNumber || '').trim().toUpperCase(),
            voterId: fileToObj(files?.voterId),
            drivingLicenseNumber: (drivingLicenseNumber || '').trim().toUpperCase(),
            drivingLicense: fileToObj(files?.drivingLicense),
            resume: fileToObj(files?.resume),
            resumes: filesToArr(files?.resume),
            joiningLetter: fileToObj(files?.joiningLetter),
            joiningLetters: filesToArr(files?.joiningLetter),
            salarySlips: filesToArr(files?.salarySlips),
            insuranceDocs: filesToArr(files?.insuranceDocs),
            mediclaimDocs: filesToArr(files?.mediclaimDocs),
            companyItemDocs: filesToArr(files?.companyItemDocs)
        });

        await record.save();
        broadcast('employee-changed', { action: 'created' });
        if (record.status === 'Active') {
            await sendEmployeeDetailsNotification(record, true, req.user?.id);
        } else {
            await sendEmployeeDeactivationNotification(record, req.user?.id);
        }
        res.status(201).json({
            success: true,
            message: 'Employee record stored successfully',
            data: record
        });
    } catch (error) {
        console.error('Error in storeEmployeeMaster:', error);
        res.status(500).json({
            success: false,
            message: 'Internal server error during storage',
            error: error.message
        });
    }
};

const updateEmployeeMaster = async (req, res) => {
    try {
        const _id = req.params.id;
        const oldRecord = await EmployeeMaster.findById(_id);
        if (!oldRecord) return res.status(404).json({ success: false, message: 'Employee not found' });
        const oldStatus = oldRecord.status;

        const {
            name, email, phone, addressLine1, addressLine2, emergencyContact, bankDetails, salary, salaryDate, salaryStartDate, salaryEndDate, salaryIncrementDate, previousSalary, salaryHistory, designation, paymentMode, paymentStatus, foodAllowance, status,
            company, branch, joiningDate, dob, bloodGroup, gender, maritalStatus, marriageDate, reportedTo, companyItems,
            aadharNumber, panNumber, voterIdNumber, drivingLicenseNumber
        } = req.body;
        const files = req.files;

        const parse = (val) => {
            try { return typeof val === 'string' ? JSON.parse(val) : val; }
            catch (e) { return val; }
        };

        const effectiveName = (name !== undefined ? name : oldRecord.name) || '';
        const { folderName: newFolderName, targetDir: newDir } = syncEmployeeFolder(oldRecord, effectiveName);

        const fileToObj = (file) => {
            if (!file) return null;
            const f = Array.isArray(file) ? file[0] : file;
            if (!f) return null;
            const finalPath = moveFileIntoFolder(f, newDir);
            return {
                name: f.originalname,
                url: `/uploads/employee_master/${newFolderName}/${path.basename(finalPath)}`,
                path: finalPath
            };
        };
        const filesToArr = (filesArr) => {
            if (!filesArr) return [];
            const arr = Array.isArray(filesArr) ? filesArr : [filesArr];
            return arr.map(f => {
                const finalPath = moveFileIntoFolder(f, newDir);
                return {
                    name: f.originalname,
                    url: `/uploads/employee_master/${newFolderName}/${path.basename(finalPath)}`,
                    path: finalPath
                };
            });
        };

        const updateUrlPath = (fileObj) => {
            if (!fileObj || !fileObj.url) return null;
            return rewriteEmployeeDocUrlPath(fileObj, newFolderName, newDir);
        };

        const mergeDocArray = (existingKey, oldDocs, newFileList) => {
            const safeOld = Array.isArray(oldDocs) ? oldDocs : [];
            let remaining = [];
            if (req.body[existingKey] !== undefined) {
                remaining = parse(req.body[existingKey]) || [];
                remaining = remaining.map(doc => updateUrlPath(doc)).filter(Boolean);
            } else {
                remaining = safeOld.map(doc => updateUrlPath(doc)).filter(Boolean);
            }
            const newlyAdded = filesToArr(newFileList) || [];
            return [...remaining, ...newlyAdded];
        };

        const finalDocs = mergeDocArray('existingBankDocuments', oldRecord.bankDetails?.documents, files?.bankDocuments);
        const parsedBankDetails = parse(bankDetails) || {};

        if (name !== undefined) oldRecord.name = name;
        if (salary !== undefined) oldRecord.salary = Number(salary) || oldRecord.salary;
        if (designation !== undefined) oldRecord.designation = designation;
        if (email !== undefined) oldRecord.email = email;
        if (phone !== undefined) oldRecord.phone = phone;
        if (addressLine1 !== undefined) oldRecord.addressLine1 = parse(addressLine1);
        if (addressLine2 !== undefined) oldRecord.addressLine2 = parse(addressLine2);
        if (emergencyContact !== undefined) oldRecord.emergencyContact = parse(emergencyContact);
        if (bankDetails !== undefined) {
            const pb = parse(bankDetails);
            oldRecord.bankDetails = {
                bankName: pb.bankName !== undefined ? pb.bankName : oldRecord.bankDetails.bankName,
                accountName: pb.accountName !== undefined ? pb.accountName : oldRecord.bankDetails.accountName,
                accountNumber: pb.accountNumber !== undefined ? pb.accountNumber : oldRecord.bankDetails.accountNumber,
                ifscCode: pb.ifscCode !== undefined ? pb.ifscCode : oldRecord.bankDetails.ifscCode,
                documents: finalDocs
            };
        } else {
            if (!oldRecord.bankDetails) {
                oldRecord.bankDetails = {};
            }
            oldRecord.bankDetails.documents = finalDocs;
        }

        if (paymentMode !== undefined) oldRecord.paymentMode = paymentMode;
        if (paymentStatus !== undefined) oldRecord.paymentStatus = paymentStatus;
        if (foodAllowance !== undefined) oldRecord.foodAllowance = foodAllowance;
        if (status !== undefined) {
            if (oldRecord.status !== status) {
                if (!oldRecord.statusHistory) oldRecord.statusHistory = [];
                oldRecord.statusHistory.push({ status, timestamp: new Date() });
            }
            oldRecord.status = status;
        }
        if (req.body.showInPaymentReport !== undefined) {
            oldRecord.showInPaymentReport = req.body.showInPaymentReport === 'true' || req.body.showInPaymentReport === true;
        }

        const applySingleDocField = (fieldName, existingBodyKey, uploadedFile) => {
            const oldDoc = oldRecord[fieldName];
            if (uploadedFile) {
                oldRecord[fieldName] = fileToObj(uploadedFile);
            } else if (req.body[existingBodyKey] !== undefined) {
                const parsedExisting = parse(req.body[existingBodyKey]);
                oldRecord[fieldName] = parsedExisting ? updateUrlPath(parsedExisting) : null;
            } else if (oldDoc) {
                oldRecord[fieldName] = updateUrlPath(oldDoc);
            }
        };

        applySingleDocField('photo', 'existingPhoto', files?.photo);
        applySingleDocField('aadharCard', 'existingAadharCard', files?.aadharCard);
        applySingleDocField('panCard', 'existingPanCard', files?.panCard);
        applySingleDocField('voterId', 'existingVoterId', files?.voterId);
        applySingleDocField('drivingLicense', 'existingDrivingLicense', files?.drivingLicense);

        applySingleDocField('resume', 'existingResume', files?.resume);
        if (req.body.existingResumes !== undefined || files?.resume) {
            oldRecord.resumes = mergeDocArray('existingResumes', oldRecord.resumes, files?.resume);
        } else if (Array.isArray(oldRecord.resumes)) {
            oldRecord.resumes = oldRecord.resumes.map(doc => updateUrlPath(doc)).filter(Boolean);
        }

        applySingleDocField('joiningLetter', 'existingJoiningLetter', files?.joiningLetter);
        if (req.body.existingJoiningLetters !== undefined || files?.joiningLetter) {
            oldRecord.joiningLetters = mergeDocArray('existingJoiningLetters', oldRecord.joiningLetters, files?.joiningLetter);
        } else if (Array.isArray(oldRecord.joiningLetters)) {
            oldRecord.joiningLetters = oldRecord.joiningLetters.map(doc => updateUrlPath(doc)).filter(Boolean);
        }

        if (req.body.existingSalarySlips !== undefined || files?.salarySlips) {
            oldRecord.salarySlips = mergeDocArray('existingSalarySlips', oldRecord.salarySlips, files?.salarySlips);
        } else if (Array.isArray(oldRecord.salarySlips)) {
            oldRecord.salarySlips = oldRecord.salarySlips.map(doc => updateUrlPath(doc)).filter(Boolean);
        }
        if (req.body.existingInsuranceDocs !== undefined || files?.insuranceDocs) {
            oldRecord.insuranceDocs = mergeDocArray('existingInsuranceDocs', oldRecord.insuranceDocs, files?.insuranceDocs);
        } else if (Array.isArray(oldRecord.insuranceDocs)) {
            oldRecord.insuranceDocs = oldRecord.insuranceDocs.map(doc => updateUrlPath(doc)).filter(Boolean);
        }
        if (req.body.existingMediclaimDocs !== undefined || files?.mediclaimDocs) {
            oldRecord.mediclaimDocs = mergeDocArray('existingMediclaimDocs', oldRecord.mediclaimDocs, files?.mediclaimDocs);
        } else if (Array.isArray(oldRecord.mediclaimDocs)) {
            oldRecord.mediclaimDocs = oldRecord.mediclaimDocs.map(doc => updateUrlPath(doc)).filter(Boolean);
        }
        if (req.body.existingCompanyItemDocs !== undefined || files?.companyItemDocs) {
            oldRecord.companyItemDocs = mergeDocArray('existingCompanyItemDocs', oldRecord.companyItemDocs, files?.companyItemDocs);
        } else if (Array.isArray(oldRecord.companyItemDocs)) {
            oldRecord.companyItemDocs = oldRecord.companyItemDocs.map(doc => updateUrlPath(doc)).filter(Boolean);
        }

        if (company !== undefined) oldRecord.company = (company || '').trim();
        if (branch !== undefined) oldRecord.branch = (branch || '').trim();
        if (joiningDate !== undefined) oldRecord.joiningDate = (joiningDate || '').trim();
        if (dob !== undefined) oldRecord.dob = dob;
        if (bloodGroup !== undefined) oldRecord.bloodGroup = bloodGroup;
        if (gender !== undefined) oldRecord.gender = gender;
        if (maritalStatus !== undefined) oldRecord.maritalStatus = maritalStatus;
        if (marriageDate !== undefined) oldRecord.marriageDate = marriageDate;
        if (reportedTo !== undefined) oldRecord.reportedTo = (reportedTo || '').trim();
        if (companyItems !== undefined) {
            const pci = parse(companyItems) || {};
            oldRecord.companyItems = {
                insuranceNumber: pci.insuranceNumber !== undefined ? pci.insuranceNumber : (oldRecord.companyItems?.insuranceNumber || ''),
                insuranceProvider: pci.insuranceProvider !== undefined ? pci.insuranceProvider : (oldRecord.companyItems?.insuranceProvider || ''),
                insuranceExpiry: pci.insuranceExpiry !== undefined ? pci.insuranceExpiry : (oldRecord.companyItems?.insuranceExpiry || ''),
                mediclaimNumber: pci.mediclaimNumber !== undefined ? pci.mediclaimNumber : (oldRecord.companyItems?.mediclaimNumber || ''),
                mediclaimProvider: pci.mediclaimProvider !== undefined ? pci.mediclaimProvider : (oldRecord.companyItems?.mediclaimProvider || ''),
                mediclaimExpiry: pci.mediclaimExpiry !== undefined ? pci.mediclaimExpiry : (oldRecord.companyItems?.mediclaimExpiry || ''),
                issuedItems: pci.issuedItems !== undefined ? pci.issuedItems : (oldRecord.companyItems?.issuedItems || ''),
                remarks: pci.remarks !== undefined ? pci.remarks : (oldRecord.companyItems?.remarks || '')
            };
        }

        if (aadharNumber !== undefined) oldRecord.aadharNumber = (aadharNumber || '').trim();
        if (panNumber !== undefined) oldRecord.panNumber = (panNumber || '').trim().toUpperCase();
        if (voterIdNumber !== undefined) oldRecord.voterIdNumber = (voterIdNumber || '').trim().toUpperCase();
        if (drivingLicenseNumber !== undefined) oldRecord.drivingLicenseNumber = (drivingLicenseNumber || '').trim().toUpperCase();
        if (salaryDate !== undefined) {
            const normalizedSalaryDate = normalizeSalaryDateInput(salaryDate);
            if (normalizedSalaryDate === null) {
                return res.status(400).json({
                    success: false,
                    message: 'Salary disbursement day must be between 1st and 28th of every month'
                });
            }
            oldRecord.salaryDate = normalizedSalaryDate;
        }
        if (salaryStartDate !== undefined) oldRecord.salaryStartDate = (salaryStartDate || '').trim();
        if (salaryEndDate !== undefined) oldRecord.salaryEndDate = (salaryEndDate || '').trim();
        if (salaryIncrementDate !== undefined) oldRecord.salaryIncrementDate = (salaryIncrementDate || '').trim();
        if (previousSalary !== undefined) oldRecord.previousSalary = Number(previousSalary) || 0;
        if (req.body.salaryHistory !== undefined) {
            oldRecord.salaryHistory = parse(salaryHistory) || oldRecord.salaryHistory;
        }

        await oldRecord.save();
        const isProfileUpdate = (
            name !== undefined ||
            salary !== undefined ||
            designation !== undefined ||
            email !== undefined ||
            phone !== undefined ||
            bankDetails !== undefined
        );

        const isDeactivatedNow = (oldStatus === 'Active' && oldRecord.status === 'Deactive');
        const isActivatedNow = (oldStatus === 'Deactive' && oldRecord.status === 'Active');

        if (isDeactivatedNow) {
            await sendEmployeeDeactivationNotification(oldRecord, req.user?.id);
        } else if (isActivatedNow) {
            await sendEmployeeDetailsNotification(oldRecord, false, req.user?.id);
        } else if (oldRecord.status === 'Active' && isProfileUpdate) {
            await sendEmployeeDetailsNotification(oldRecord, false, req.user?.id);
        } else {
            console.log('Employee remains in Deactive state. Skipping WhatsApp notification.');
        }

        broadcast('employee-changed', { action: 'updated' });
        res.json({ success: true, message: 'Employee updated successfully', data: oldRecord });
    } catch (error) {
        console.error('Error in updateEmployeeMaster:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const getEmployees = async (req, res) => {
    try {
        await syncDueSalaryIncrements();
        const User = require('../models/User');
        const adminUsers = await User.find({ isAdmin: true }).select('email').lean();
        const adminEmailSet = new Set(
            adminUsers
                .map(u => (u.email && typeof u.email === 'string') ? u.email.toLowerCase().trim() : '')
                .filter(Boolean)
        );

        const employees = await EmployeeMaster.find().sort({ createdAt: -1 }).lean();
        const enrichedEmployees = employees.map(emp => {
            const empEmail = (emp.email && typeof emp.email === 'string') ? emp.email.toLowerCase().trim() : '';
            return {
                ...emp,
                isLinkedAdmin: empEmail ? adminEmailSet.has(empEmail) : false
            };
        });

        res.json({ success: true, data: enrichedEmployees });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const getNextEmpId = async (req, res) => {
    try {
        const lastEmployee = await EmployeeMaster.findOne({}, { empId: 1 }).sort({ empId: -1 });
        let nextSeq = 1;
        if (lastEmployee && lastEmployee.empId) {
            nextSeq = parseInt(lastEmployee.empId) + 1;
        }
        const nextEmpId = String(nextSeq).padStart(4, '0');
        res.json({ success: true, nextEmpId });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const deleteEmployeeMaster = async (req, res) => {
    try {
        const _id = req.params.id;
        const record = await EmployeeMaster.findByIdAndDelete(_id);
        if (!record) return res.status(404).json({ success: false, message: 'Employee not found' });

        // Delete physical files folder (supports both "<empId>-<CAPITAL NAME>" and legacy "<empId>" on Local/NAS)
        const activeRoot = getEmployeeMasterStorageRoot();
        const candidateDir = resolveExistingEmployeeFolder(
            activeRoot,
            record.empId,
            record.folderName || record.empId
        );
        if ((record.folderName || record.empId) && fs.existsSync(candidateDir)) {
            fs.rmSync(candidateDir, { recursive: true, force: true });
        }

        res.json({ success: true, message: 'Employee deleted successfully' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const getEmployeeById = async (req, res) => {
    try {
        const _id = req.params.id;
        const employee = await EmployeeMaster.findById(_id);
        if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });
        if (applyDueIncrementsOnEmployee(employee)) {
            await employee.save();
            broadcast('employee-changed', { action: 'salary-incremented' });
        }
        res.json({ success: true, data: employee });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const updateMonthlyPayment = async (req, res) => {
    try {
        const _id = req.params.id;
        const { month, paymentMode, paymentStatus, presentDays, absentDays, upad, incentive } = req.body;
        
        if (!month) return res.status(400).json({ success: false, message: 'Month is required' });

        const employee = await EmployeeMaster.findById(_id);
        if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

        const paymentIndex = employee.monthlyPayments.findIndex(p => p.month === month);
        if (paymentIndex > -1) {
            if (paymentMode !== undefined) employee.monthlyPayments[paymentIndex].paymentMode = paymentMode;
            if (paymentStatus !== undefined) employee.monthlyPayments[paymentIndex].paymentStatus = paymentStatus;
            if (presentDays !== undefined) employee.monthlyPayments[paymentIndex].presentDays = presentDays;
            if (absentDays !== undefined) employee.monthlyPayments[paymentIndex].absentDays = absentDays;
            if (upad !== undefined) employee.monthlyPayments[paymentIndex].upad = upad;
            if (incentive !== undefined) employee.monthlyPayments[paymentIndex].incentive = incentive;
        } else {
            employee.monthlyPayments.push({
                month,
                paymentMode: paymentMode || 'Cash',
                paymentStatus: paymentStatus || 'Pending',
                presentDays: presentDays ?? null,
                absentDays: absentDays ?? null,
                upad: upad ?? 0,
                incentive: incentive ?? 0
            });
        }

        await employee.save();
        broadcast('employee-changed', { action: 'payment-updated' });
        res.json({ success: true, message: 'Monthly payment updated successfully', data: employee });
    } catch (error) {
        console.error('Error in updateMonthlyPayment:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const getAttendanceSummary = async (req, res) => {
    try {
        const { id } = req.params;         // employee _id or empId
        const { month } = req.query;        // YYYY-MM

        if (!month) return res.status(400).json({ success: false, message: 'month query param required (YYYY-MM)' });

        const [year, mon] = month.split('-').map(Number);
        const startDate = new Date(year, mon - 1, 1);
        const endDate   = new Date(year, mon, 1);   // exclusive

        const EmployeeExpense = require('../models/EmployeeExpense');
        const User = require('../models/User');
        const AdminLoginLog = require('../models/AdminLoginLog');

        // Support lookup by _id or by empId string
        let employeeObjectId = null;
        let empRecord = null;
        const mongoose = require('mongoose');
        if (mongoose.Types.ObjectId.isValid(id)) {
            employeeObjectId = new mongoose.Types.ObjectId(id);
            empRecord = await EmployeeMaster.findById(employeeObjectId).lean();
        } else {
            empRecord = await EmployeeMaster.findOne({ empId: id }).lean();
            if (!empRecord) return res.status(404).json({ success: false, message: 'Employee not found' });
            employeeObjectId = empRecord._id;
        }

        const records = await EmployeeExpense.find({
            employeeId: employeeObjectId,
            date: { $gte: startDate, $lt: endDate }
        }).select('date attendance').lean();

        const ScheduleMaster = require('../models/ScheduleMaster');
        const now = new Date();
        const effectiveEnd = endDate > now ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999) : endDate;

        const allSchedules = await ScheduleMaster.find({
            scheduleDate: { $gte: startDate, $lt: effectiveEnd },
            dayStatus: { $nin: ['Rejected', 'Skipped', 'Paused'] }
        }).select('scheduleDate operative helpers').lean();

        // Check matching Admin logs if employee is linked to Admin account (Strict email matching only)
        let matchingUserIds = [];
        let matchedUser = null;
        if (empRecord) {
            if (empRecord.email && typeof empRecord.email === 'string' && empRecord.email.trim().length > 3) {
                matchedUser = await User.findOne({ email: { $regex: new RegExp(`^${empRecord.email.trim()}$`, 'i') }, isAdmin: true }).select('_id createdAt').lean();
            }
            if (matchedUser) {
                matchingUserIds = [matchedUser._id];
            }
        }

        let adminLogs = [];
        if (matchingUserIds.length > 0) {
            adminLogs = await AdminLoginLog.find({
                userId: { $in: matchingUserIds },
                dateStr: { $regex: `^${month}-` }
            }).select('dateStr').lean();
        }

        const getISTComp = (dateObj = new Date()) => {
            const istDate = new Date(dateObj.getTime() + (5.5 * 60 * 60 * 1000));
            return {
                year: istDate.getUTCFullYear(),
                month: istDate.getUTCMonth() + 1,
                day: istDate.getUTCDate()
            };
        };
        const istNow = getISTComp(new Date());
        const todayStr = `${istNow.year}-${String(istNow.month).padStart(2, '0')}-${String(istNow.day).padStart(2, '0')}`;
        const istEmp = empRecord?.createdAt ? getISTComp(new Date(empRecord.createdAt)) : { year: 2000, month: 1, day: 1 };
        const empCreatedDateStr = `${istEmp.year}-${String(istEmp.month).padStart(2, '0')}-${String(istEmp.day).padStart(2, '0')}`;

        const expenseMap = {};
        records.forEach(r => {
            if (r.date) {
                const c = getISTComp(new Date(r.date));
                const dateStr = `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
                expenseMap[dateStr] = r;
            }
        });

        const employeeScheduledDays = new Set();
        allSchedules.forEach(s => {
            if (s.scheduleDate) {
                const c = getISTComp(new Date(s.scheduleDate));
                const dateStr = `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;

                const opId = s.operative?._id || s.operative;
                const isOp = opId && String(opId) === String(employeeObjectId);
                const isHelper = (s.helpers || []).some(h => {
                    const hId = h?._id || h;
                    return hId && String(hId) === String(employeeObjectId);
                });

                if (isOp || isHelper) {
                    employeeScheduledDays.add(dateStr);
                }
            }
        });

        const adminLogDays = new Set();
        adminLogs.forEach(l => {
            if (l.dateStr) {
                adminLogDays.add(l.dateStr);
            } else if (l.loginTime) {
                const c = getISTComp(new Date(l.loginTime));
                const dateStr = `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
                adminLogDays.add(dateStr);
            }
        });

        const parts = month.split('-');
        const yr = parseInt(parts[0], 10);
        const mn = parseInt(parts[1], 10);
        const daysInMonth = new Date(yr, mn, 0).getDate();

        let present = 0, absent = 0, halfDay = 0, pending = 0, totalRecorded = 0;

        // Check all calendar days strictly
        for (let d = 1; d <= daysInMonth; d++) {
            const dateStr = `${yr}-${String(mn).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
            if (dateStr < empCreatedDateStr || dateStr > todayStr) {
                continue;
            }

            let attendance = 'Absent';
            if (expenseMap[dateStr]) {
                attendance = expenseMap[dateStr].attendance || 'Present';
            } else if (adminLogDays.has(dateStr)) {
                attendance = 'Present';
            } else if (employeeScheduledDays.has(dateStr)) {
                attendance = 'Present';
            } else {
                let effectiveStatus = empRecord?.status || 'Active';
                if (empRecord && empRecord.statusHistory && empRecord.statusHistory.length > 0) {
                    const history = [...empRecord.statusHistory].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
                    const endOfDay = new Date(`${dateStr}T23:59:59.999Z`);
                    let latestStatusBeforeDate = history[0].status;
                    for (const record of history) {
                        if (new Date(record.timestamp) <= endOfDay) {
                            latestStatusBeforeDate = record.status;
                        } else {
                            break;
                        }
                    }
                    effectiveStatus = latestStatusBeforeDate;
                } else {
                    // Fallback for older employees: if they are Deactive now and we are checking a date, assume Deactive 
                    // unless we want to be safe and assume Active. We'll use their current status as fallback.
                }
                attendance = (effectiveStatus === 'Deactive') ? 'Deactive' : 'Pending';
            }

            if (attendance === 'Present') present++;
            else if (attendance === 'Absent') absent++;
            else if (attendance === 'Half Day') halfDay++;
            else if (attendance === 'Pending') pending++;
            totalRecorded++;
        }

        res.json({
            success: true,
            data: { present, absent, halfDay, pending, totalRecorded, month }
        });
    } catch (error) {
        console.error('Error in getAttendanceSummary:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const getAttendanceDetail = async (req, res) => {
    try {
        const { id } = req.params;
        const { month } = req.query; // YYYY-MM

        if (!month) return res.status(400).json({ success: false, message: 'month query param required (YYYY-MM)' });

        const [year, mon] = month.split('-').map(Number);
        const startDate = new Date(year, mon - 1, 1);
        const endDate   = new Date(year, mon, 1); // exclusive

        const EmployeeExpense = require('../models/EmployeeExpense');
        const ScheduleMaster = require('../models/ScheduleMaster');
        const User = require('../models/User');
        const AdminLoginLog = require('../models/AdminLoginLog');
        const mongoose = require('mongoose');

        let employeeObjectId = null;
        let empRecord = null;
        if (mongoose.Types.ObjectId.isValid(id)) {
            employeeObjectId = new mongoose.Types.ObjectId(id);
            empRecord = await EmployeeMaster.findById(employeeObjectId).lean();
        } else {
            empRecord = await EmployeeMaster.findOne({ empId: id }).lean();
            if (!empRecord) return res.status(404).json({ success: false, message: 'Employee not found' });
            employeeObjectId = empRecord._id;
        }

        // Fetch expenses for this month and populate site details
        const expenses = await EmployeeExpense.find({
            employeeId: employeeObjectId,
            date: { $gte: startDate, $lt: endDate }
        })
        .populate('clientSites.siteId', 'siteName')
        .lean();

        const getISTCompLocal = (dateObj = new Date()) => {
            const istDate = new Date(dateObj.getTime() + (5.5 * 60 * 60 * 1000));
            return {
                year: istDate.getUTCFullYear(),
                month: istDate.getUTCMonth() + 1,
                day: istDate.getUTCDate()
            };
        };

        // Map expenses by date string (YYYY-MM-DD)
        const expenseMap = {};
        expenses.forEach(exp => {
            if (exp.date) {
                const c = getISTCompLocal(new Date(exp.date));
                const dateStr = `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
                expenseMap[dateStr] = exp;
            }
        });

        // Fetch schedules
        const now = new Date();
        const effectiveEnd = endDate > now ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999) : endDate;

        const schedules = await ScheduleMaster.find({
            scheduleDate: { $gte: startDate, $lt: effectiveEnd },
            dayStatus: { $nin: ['Rejected', 'Skipped', 'Paused'] }
        })
        .populate('site', 'siteName')
        .lean();

        // Filter schedules where this employee is operative or helper, map by date string
        const scheduleMap = {};
        schedules.forEach(s => {
            if (s.scheduleDate) {
                const c = getISTCompLocal(new Date(s.scheduleDate));
                const dateStr = `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
                const opId = s.operative?._id || s.operative;
                const isOp = opId && String(opId) === String(employeeObjectId);
                const isHelper = (s.helpers || []).some(h => {
                    const hId = h?._id || h;
                    return hId && String(hId) === String(employeeObjectId);
                });

                if (isOp || isHelper) {
                    if (!scheduleMap[dateStr]) {
                        scheduleMap[dateStr] = [];
                    }
                    scheduleMap[dateStr].push(s);
                }
            }
        });

        // Check matching Admin logs if employee is linked to Admin account (Strict email matching only)
        let matchingUserIds = [];
        let matchedUser = null;
        if (empRecord) {
            if (empRecord.email && typeof empRecord.email === 'string' && empRecord.email.trim().length > 3) {
                matchedUser = await User.findOne({ email: { $regex: new RegExp(`^${empRecord.email.trim()}$`, 'i') }, isAdmin: true }).select('_id createdAt').lean();
            }
            if (matchedUser) {
                matchingUserIds = [matchedUser._id];
            }
        }

        let adminLogs = [];
        if (matchingUserIds.length > 0) {
            adminLogs = await AdminLoginLog.find({
                userId: { $in: matchingUserIds },
                dateStr: { $regex: `^${month}-` }
            }).sort({ loginAt: 1 }).lean();
        }

        const adminLogMap = {};
        adminLogs.forEach(l => {
            if (l.dateStr) {
                if (!adminLogMap[l.dateStr]) adminLogMap[l.dateStr] = [];
                adminLogMap[l.dateStr].push(l);
            }
        });

        // Generate day-by-day list
        const daysInMonth = new Date(year, mon, 0).getDate();
        const dailyData = [];
        const getISTComp = (dateObj = new Date()) => {
            const istDate = new Date(dateObj.getTime() + (5.5 * 60 * 60 * 1000));
            return {
                year: istDate.getUTCFullYear(),
                month: istDate.getUTCMonth() + 1,
                day: istDate.getUTCDate()
            };
        };
        const istNow = getISTComp(new Date());
        const todayStr = `${istNow.year}-${String(istNow.month).padStart(2, '0')}-${String(istNow.day).padStart(2, '0')}`;
        const istEmp = empRecord?.createdAt ? getISTComp(new Date(empRecord.createdAt)) : { year: 2000, month: 1, day: 1 };
        const empCreatedDateStr = `${istEmp.year}-${String(istEmp.month).padStart(2, '0')}-${String(istEmp.day).padStart(2, '0')}`;

        for (let d = 1; d <= daysInMonth; d++) {
            const currentDate = new Date(year, mon - 1, d);
            const dateStr = `${year}-${String(mon).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

            let attendance = 'Absent';
            let remark = 'No schedule or expense logged';
            let sites = [];

            const exp = expenseMap[dateStr];
            const scheds = scheduleMap[dateStr];
            const aLogs = adminLogMap[dateStr];

            if (dateStr < empCreatedDateStr) {
                attendance = 'Not Joined';
                remark = 'Joined on ' + new Date(empRecord.createdAt).toLocaleDateString('en-GB');
                sites = ['—'];
            } else if (dateStr > todayStr) {
                attendance = (empRecord && empRecord.status === 'Deactive') ? 'Deactive' : 'Pending';
                remark = (empRecord && empRecord.status === 'Deactive') ? 'Employee deactivated' : 'Future date';
                sites = ['—'];
            } else if (exp) {
                attendance = exp.attendance || 'Present';
                remark = exp.attendanceRemark || exp.notes || 'Expense logged';
                if (exp.clientSites && exp.clientSites.length > 0) {
                    sites = exp.clientSites.map(cs => cs.siteId?.siteName || cs.ledger || 'Unknown Site');
                } else if (exp.workLocation) {
                    sites = [exp.workLocation];
                } else {
                    sites = ['—'];
                }
                if (aLogs && aLogs.length > 0) {
                    remark += ` (Plus Admin Login)`;
                }
            } else if (aLogs && aLogs.length > 0) {
                attendance = 'Present';
                const formatT = (dt) => {
                    if (!dt) return '-';
                    return new Date(dt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });
                };
                const firstLog = aLogs[0];
                const latestLog = aLogs[aLogs.length - 1];
                let outStr = latestLog.logoutAt ? formatT(latestLog.logoutAt) : (dateStr === todayStr ? 'Active (Logged In)' : formatT(latestLog.lastActiveAt || latestLog.loginAt));
                remark = `Admin Portal Login (In: ${formatT(firstLog.loginAt)}, Out: ${outStr})`;
                if (scheds && scheds.length > 0) {
                    sites = scheds.map(s => s.site?.siteName || 'Unknown Site');
                } else {
                    sites = ['Admin Dashboard'];
                }
            } else if (scheds && scheds.length > 0) {
                // Scheduled but no expense logged -> show as Present as requested
                attendance = 'Present';
                remark = dateStr === todayStr ? 'Scheduled today (No expense logged yet)' : 'Scheduled duty (No separate expense report)';
                sites = scheds.map(s => s.site?.siteName || 'Unknown Site');
            } else if (dateStr === todayStr) {
                // Today: if not scheduled, not admin logged in, and no expense marked yet
                attendance = (empRecord && empRecord.status === 'Deactive') ? 'Deactive' : 'Pending';
                remark = (empRecord && empRecord.status === 'Deactive') ? 'Employee deactivated' : 'Today (No schedule or expense logged yet)';
                sites = ['—'];
            } else {
                // Past date: no expense and no schedule
                attendance = (empRecord && empRecord.status === 'Deactive') ? 'Deactive' : 'Pending';
                remark = (empRecord && empRecord.status === 'Deactive') ? 'Employee deactivated' : 'No schedule or expense logged yet';
                sites = ['—'];
            }

            dailyData.push({
                date: dateStr,
                dayName: currentDate.toLocaleDateString('en-US', { weekday: 'short' }),
                attendance,
                remark,
                sites: sites.join(', ')
            });
        }

        res.json({
            success: true,
            data: dailyData
        });
    } catch (error) {
        console.error('Error in getAttendanceDetail:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const getBulkAttendanceSummaries = async (req, res) => {
    try {
        const { employeeIds, month } = req.body;
        if (!employeeIds || !Array.isArray(employeeIds) || !month) {
            return res.status(400).json({ success: false, message: 'employeeIds array and month (YYYY-MM) are required' });
        }

        const [year, mon] = month.split('-').map(Number);
        const startDate = new Date(year, mon - 1, 1);
        const endDate   = new Date(year, mon, 1);

        const EmployeeExpense = require('../models/EmployeeExpense');
        const ScheduleMaster = require('../models/ScheduleMaster');
        const User = require('../models/User');
        const AdminLoginLog = require('../models/AdminLoginLog');
        const mongoose = require('mongoose');

        const validObjIds = employeeIds
            .filter(id => mongoose.Types.ObjectId.isValid(id))
            .map(id => new mongoose.Types.ObjectId(id));

        const empRecords = await EmployeeMaster.find({
            $or: [
                { _id: { $in: validObjIds } },
                { empId: { $in: employeeIds } }
            ]
        }).lean();

        const empMap = {};
        empRecords.forEach(emp => {
            empMap[String(emp._id)] = emp;
            if (emp.empId) empMap[emp.empId] = emp;
        });

        const targetObjIds = Object.keys(empMap)
            .filter(id => mongoose.Types.ObjectId.isValid(id))
            .map(id => new mongoose.Types.ObjectId(id));

        const allExpenses = await EmployeeExpense.find({
            employeeId: { $in: targetObjIds },
            date: { $gte: startDate, $lt: endDate }
        }).lean();

        const getISTCompLocal = (dateObj = new Date()) => {
            const istDate = new Date(dateObj.getTime() + (5.5 * 60 * 60 * 1000));
            return {
                year: istDate.getUTCFullYear(),
                month: istDate.getUTCMonth() + 1,
                day: istDate.getUTCDate()
            };
        };

        const empExpensesMap = {};
        allExpenses.forEach(exp => {
            const empIdStr = String(exp.employeeId);
            if (!empExpensesMap[empIdStr]) empExpensesMap[empIdStr] = {};
            if (exp.date) {
                const c = getISTCompLocal(new Date(exp.date));
                const dateStr = `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
                empExpensesMap[empIdStr][dateStr] = exp;
            }
        });

        const now = new Date();
        const effectiveEnd = endDate > now ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999) : endDate;

        const allSchedules = await ScheduleMaster.find({
            scheduleDate: { $gte: startDate, $lt: effectiveEnd },
            dayStatus: { $nin: ['Rejected', 'Skipped', 'Paused'] }
        }).lean();

        const empScheduledDaysMap = {};
        allSchedules.forEach(s => {
            if (s.scheduleDate) {
                const c = getISTCompLocal(new Date(s.scheduleDate));
                const dateStr = `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`;
                
                const opId = s.operative?._id || s.operative;
                if (opId) {
                    const opStr = String(opId);
                    if (!empScheduledDaysMap[opStr]) empScheduledDaysMap[opStr] = new Set();
                    empScheduledDaysMap[opStr].add(dateStr);
                }

                (s.helpers || []).forEach(h => {
                    const hId = h?._id || h;
                    if (hId) {
                        const hStr = String(hId);
                        if (!empScheduledDaysMap[hStr]) empScheduledDaysMap[hStr] = new Set();
                        empScheduledDaysMap[hStr].add(dateStr);
                    }
                });
            }
        });

        const emails = empRecords
            .map(e => e.email)
            .filter(em => em && typeof em === 'string' && em.trim().length > 3);

        const adminUsers = emails.length > 0
            ? await User.find({ email: { $in: emails.map(e => new RegExp(`^${e.trim()}$`, 'i')) }, isAdmin: true }).select('_id email').lean()
            : [];

        const emailToUserIdMap = {};
        adminUsers.forEach(u => {
            if (u.email) emailToUserIdMap[u.email.toLowerCase()] = String(u._id);
        });

        const adminUserIds = adminUsers.map(u => u._id);
        const adminLogs = adminUserIds.length > 0
            ? await AdminLoginLog.find({ userId: { $in: adminUserIds }, dateStr: { $regex: `^${month}-` } }).lean()
            : [];

        const adminUserLogDaysMap = {};
        adminLogs.forEach(l => {
            const uStr = String(l.userId);
            if (!adminUserLogDaysMap[uStr]) adminUserLogDaysMap[uStr] = new Set();
            if (l.dateStr) adminUserLogDaysMap[uStr].add(l.dateStr);
        });

        const daysInMonth = new Date(year, mon, 0).getDate();
        const istNow = getISTCompLocal(new Date());
        const todayStr = `${istNow.year}-${String(istNow.month).padStart(2, '0')}-${String(istNow.day).padStart(2, '0')}`;

        const summaries = {};

        empRecords.forEach(emp => {
            const empIdStr = String(emp._id);
            const expenseMap = empExpensesMap[empIdStr] || {};
            const employeeScheduledDays = empScheduledDaysMap[empIdStr] || new Set();

            let adminLogDays = new Set();
            if (emp.email && emailToUserIdMap[emp.email.toLowerCase()]) {
                const uId = emailToUserIdMap[emp.email.toLowerCase()];
                adminLogDays = adminUserLogDaysMap[uId] || new Set();
            }

            const istEmp = emp.createdAt ? getISTCompLocal(new Date(emp.createdAt)) : { year: 2000, month: 1, day: 1 };
            const empCreatedDateStr = `${istEmp.year}-${String(istEmp.month).padStart(2, '0')}-${String(istEmp.day).padStart(2, '0')}`;

            let present = 0, absent = 0, halfDay = 0, pending = 0, totalRecorded = 0;

            for (let d = 1; d <= daysInMonth; d++) {
                const dateStr = `${year}-${String(mon).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                if (dateStr < empCreatedDateStr || dateStr > todayStr) continue;

                let attendance = 'Absent';
                if (expenseMap[dateStr]) {
                    attendance = expenseMap[dateStr].attendance || 'Present';
                } else if (adminLogDays.has(dateStr) || employeeScheduledDays.has(dateStr)) {
                    attendance = 'Present';
                } else {
                    let effectiveStatus = emp.status || 'Active';
                    if (emp.statusHistory && emp.statusHistory.length > 0) {
                        const history = [...emp.statusHistory].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
                        const endOfDay = new Date(`${dateStr}T23:59:59.999Z`);
                        let latestStatusBeforeDate = history[0].status;
                        for (const record of history) {
                            if (new Date(record.timestamp) <= endOfDay) {
                                latestStatusBeforeDate = record.status;
                            } else {
                                break;
                            }
                        }
                        effectiveStatus = latestStatusBeforeDate;
                    }
                    attendance = (effectiveStatus === 'Deactive') ? 'Deactive' : 'Pending';
                }

                if (attendance === 'Present') present++;
                else if (attendance === 'Absent') absent++;
                else if (attendance === 'Half Day') halfDay++;
                else if (attendance === 'Pending') pending++;
                totalRecorded++;
            }

            summaries[empIdStr] = { present, absent, halfDay, pending, totalRecorded, month };
            if (emp.empId) summaries[emp.empId] = summaries[empIdStr];
        });

        res.json({
            success: true,
            data: summaries
        });
    } catch (error) {
        console.error('Error in getBulkAttendanceSummaries:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const addSalaryIncrement = async (req, res) => {
    try {
        const _id = req.params.id;
        const { incrementDate, newSalary, incrementAmount, remarks } = req.body;
        
        const employee = await EmployeeMaster.findById(_id);
        if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

        const todayStr = getTodayIST();
        // Activate any previously scheduled increments whose effective date has already arrived
        applyDueIncrementsOnEmployee(employee, todayStr);

        const prevSalary = Number(employee.salary) || 0;
        let finalNewSalary = 0;
        let finalIncrementAmount = 0;

        if (newSalary !== undefined && newSalary !== null && newSalary !== '') {
            finalNewSalary = Number(newSalary);
            finalIncrementAmount = finalNewSalary - prevSalary;
        } else if (incrementAmount !== undefined && incrementAmount !== null && incrementAmount !== '') {
            finalIncrementAmount = Number(incrementAmount);
            finalNewSalary = prevSalary + finalIncrementAmount;
        } else {
            return res.status(400).json({ success: false, message: 'New salary or increment amount is required' });
        }

        if (!Number.isFinite(finalNewSalary) || finalNewSalary < 0) {
            return res.status(400).json({ success: false, message: 'Valid non-negative salary amount is required' });
        }

        const dateStr = (incrementDate || todayStr).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
            return res.status(400).json({ success: false, message: 'Invalid increment date format (expected YYYY-MM-DD)' });
        }

        const isFutureIncrement = dateStr > todayStr;
        const percentage = prevSalary > 0 ? parseFloat(((finalIncrementAmount / prevSalary) * 100).toFixed(1)) : 0;

        const historyEntry = {
            date: dateStr,
            previousSalary: prevSalary,
            newSalary: finalNewSalary,
            incrementAmount: finalIncrementAmount,
            percentage: Number(percentage),
            remarks: remarks || (isFutureIncrement ? 'Scheduled Future Revision' : 'Salary Revision'),
            status: isFutureIncrement ? 'Scheduled' : 'Applied',
            ...(isFutureIncrement ? {} : { appliedAt: new Date() }),
            createdAt: new Date()
        };

        if (!Array.isArray(employee.salaryHistory)) {
            employee.salaryHistory = [];
        }
        employee.salaryHistory.unshift(historyEntry);

        if (!isFutureIncrement) {
            employee.previousSalary = prevSalary;
            employee.salary = finalNewSalary;
            employee.salaryIncrementDate = dateStr;
        }

        await employee.save();
        broadcast('employee-changed', { action: isFutureIncrement ? 'salary-increment-scheduled' : 'salary-incremented' });

        res.json({
            success: true,
            isScheduled: isFutureIncrement,
            message: isFutureIncrement
                ? `Future salary increment to ₹${finalNewSalary.toLocaleString()} scheduled for ${dateStr}. Current monthly salary remains ₹${prevSalary.toLocaleString()}.`
                : `Salary incremented to ₹${finalNewSalary.toLocaleString()} (+₹${finalIncrementAmount.toLocaleString()})`,
            data: employee
        });
    } catch (error) {
        console.error('Error in addSalaryIncrement:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const cancelScheduledIncrement = async (req, res) => {
    try {
        const { id, historyId } = req.params;
        const employee = await EmployeeMaster.findById(id);
        if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

        const idx = Array.isArray(employee.salaryHistory)
            ? employee.salaryHistory.findIndex(item => String(item._id) === String(historyId))
            : -1;

        if (idx === -1) {
            return res.status(404).json({ success: false, message: 'Increment record not found' });
        }

        if (employee.salaryHistory[idx].status !== 'Scheduled') {
            return res.status(400).json({ success: false, message: 'Only future scheduled increments can be cancelled' });
        }

        employee.salaryHistory.splice(idx, 1);
        await employee.save();
        broadcast('employee-changed', { action: 'salary-increment-cancelled' });

        res.json({
            success: true,
            message: 'Scheduled future increment cancelled',
            data: employee
        });
    } catch (error) {
        console.error('Error in cancelScheduledIncrement:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const updateSalaryDate = async (req, res) => {
    try {
        const _id = req.params.id;
        const { salaryDate, salaryStartDate, salaryEndDate } = req.body;
        if (salaryDate === undefined && salaryStartDate === undefined && salaryEndDate === undefined) {
            return res.status(400).json({ success: false, message: 'Salary date information is required' });
        }

        const employee = await EmployeeMaster.findById(_id);
        if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

        if (salaryDate !== undefined) {
            const normalizedSalaryDate = normalizeSalaryDateInput(salaryDate);
            if (normalizedSalaryDate === null) {
                return res.status(400).json({
                    success: false,
                    message: 'Salary disbursement day must be between 1st and 28th of every month'
                });
            }
            employee.salaryDate = normalizedSalaryDate;
        }
        if (salaryStartDate !== undefined) employee.salaryStartDate = (salaryStartDate || '').trim();
        if (salaryEndDate !== undefined) employee.salaryEndDate = (salaryEndDate || '').trim();
        await employee.save();

        broadcast('employee-changed', { action: 'salary-date-updated' });
        res.json({
            success: true,
            message: 'Salary dates updated successfully',
            data: employee
        });
    } catch (error) {
        console.error('Error in updateSalaryDate:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const uploadSalarySlips = async (req, res) => {
    try {
        const _id = req.params.id;
        const files = req.files;
        const { title } = req.body;
        if (!files || files.length === 0) {
            return res.status(400).json({ success: false, message: 'No salary slip files uploaded' });
        }

        const employee = await EmployeeMaster.findById(_id);
        if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

        const { folderName, oldFolderName, targetDir } = syncEmployeeFolder(employee);
        if (oldFolderName !== folderName) {
            rewriteAllEmployeeDocs(employee, folderName, targetDir);
        }

        const newSlips = files.map((f, idx) => {
            const finalPath = moveFileIntoFolder(f, targetDir);
            return {
                name: f.originalname,
                url: `/uploads/employee_master/${folderName}/${path.basename(finalPath)}`,
                path: finalPath,
                title: title ? (files.length > 1 ? `${title} (${idx + 1})` : title) : f.originalname
            };
        });

        if (!Array.isArray(employee.salarySlips)) employee.salarySlips = [];
        employee.salarySlips.push(...newSlips);

        await employee.save();
        broadcast('employee-changed', { action: 'salary-slip-uploaded' });

        res.json({
            success: true,
            message: `${newSlips.length} salary slip(s) uploaded successfully`,
            data: employee
        });
    } catch (error) {
        console.error('Error in uploadSalarySlips:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const uploadJoiningLetter = async (req, res) => {
    try {
        const _id = req.params.id;
        const file = req.file;
        if (!file) {
            return res.status(400).json({ success: false, message: 'No joining letter file uploaded' });
        }

        const employee = await EmployeeMaster.findById(_id);
        if (!employee) return res.status(404).json({ success: false, message: 'Employee not found' });

        const { folderName, oldFolderName, targetDir } = syncEmployeeFolder(employee);
        if (oldFolderName !== folderName) {
            rewriteAllEmployeeDocs(employee, folderName, targetDir);
        }

        const finalPath = moveFileIntoFolder(file, targetDir);
        const letterObj = {
            name: file.originalname,
            url: `/uploads/employee_master/${folderName}/${path.basename(finalPath)}`,
            path: finalPath,
            title: req.body.title || 'Official Joining Letter'
        };

        employee.joiningLetter = letterObj;
        if (!Array.isArray(employee.joiningLetters)) employee.joiningLetters = [];
        employee.joiningLetters.unshift(letterObj);

        await employee.save();
        broadcast('employee-changed', { action: 'joining-letter-uploaded' });

        res.json({
            success: true,
            message: 'Joining letter uploaded successfully',
            data: employee
        });
    } catch (error) {
        console.error('Error in uploadJoiningLetter:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    storeEmployeeMaster,
    updateEmployeeMaster,
    getEmployees,
    getEmployeeById,
    getNextEmpId,
    deleteEmployeeMaster,
    updateMonthlyPayment,
    addSalaryIncrement,
    cancelScheduledIncrement,
    syncDueSalaryIncrements,
    updateSalaryDate,
    uploadSalarySlips,
    uploadJoiningLetter,
    getAttendanceSummary,
    getBulkAttendanceSummaries,
    getAttendanceDetail
};
