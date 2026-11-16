const VehicleMaster = require('../models/VehicleMaster');
const path = require('path');
const fs = require('fs');
const { broadcast } = require('../utils/sseManager');

// ─── Subfolder map (must match routes file) ───────────────────────────────────
const PURCHASE_FIELDS = ['purchaseAadharDoc', 'purchasePanDoc'];
const SOLD_FIELDS     = ['sellAadharDoc', 'sellPanDoc'];

const getSubfolder = (fieldname) => {
    if (PURCHASE_FIELDS.includes(fieldname)) return 'purchase';
    if (SOLD_FIELDS.includes(fieldname))     return 'sold';
    return '';
};

// ─── Build a doc reference object from a multer file ─────────────────────────
// URL reflects the actual subfolder the file was saved to.
// Automatically relocates files if multer saved them into 'unknown'.
const makeDoc = (file, folderName) => {
    if (!file) return null;
    const sub = getSubfolder(file.fieldname);
    
    if (folderName && folderName !== 'unknown' && file.path) {
        const normPath = file.path.replace(/\\/g, '/');
        if (normPath.includes('/unknown/')) {
            const fileName = path.basename(file.path);
            const baseUploadDir = normPath.split('/unknown/')[0];
            const targetDir = sub ? path.join(baseUploadDir, folderName, sub) : path.join(baseUploadDir, folderName);
            try {
                if (!fs.existsSync(targetDir)) {
                    fs.mkdirSync(targetDir, { recursive: true });
                }
                const targetPath = path.join(targetDir, fileName);
                fs.copyFileSync(file.path, targetPath);
                try { fs.unlinkSync(file.path); } catch (_) {}
                file.path = targetPath;
            } catch (err) {
                console.error('Error relocating file from unknown to vehicle folder:', err);
            }
        }
    }

    const urlPath = sub
        ? `/uploads/vehicle_master/${folderName}/${sub}/${path.basename(file.path)}`
        : `/uploads/vehicle_master/${folderName}/${path.basename(file.path)}`;
    return { name: file.originalname, url: urlPath, path: file.path };
};

// ─── Safely parse JSON; return fallback on failure ────────────────────────────
const safeParse = (val, fallback = {}) => {
    if (!val) return fallback;
    if (typeof val === 'object') return val;
    try { return JSON.parse(val); } catch { return fallback; }
};

// ─── Pick first element from multer array or single file ─────────────────────
const first = (f) => (Array.isArray(f) ? f[0] : f);

// ─── Generate unique barcode and vehicle ID ──────────────────────────────────
const generateNextVehicleIdAndBarcode = async (preferredId) => {
    let vehicleId = preferredId;
    if (!vehicleId) {
        const allVehicles = await VehicleMaster.find({}, { vehicleId: 1 });
        let max = 0;
        allVehicles.forEach(v => {
            if (v.vehicleId) {
                const num = parseInt(String(v.vehicleId).replace(/\D/g, ''), 10);
                if (!isNaN(num) && num > max) max = num;
            }
        });
        vehicleId = `V-${String(max + 1).padStart(3, '0')}`;
    }
    
    const vCode = vehicleId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    let barcode = '';
    let isUnique = false;
    let attempts = 0;
    while (!isUnique && attempts < 20) {
        attempts++;
        const randomSuffix = Math.floor(1000 + Math.random() * 9000);
        barcode = `UE-${vCode}-${randomSuffix}`;
        const existing = await VehicleMaster.findOne({ barcode });
        if (!existing) isUnique = true;
    }
    return { vehicleId, barcode };
};

// ─── CREATE ───────────────────────────────────────────────────────────────────
const storeVehicleMaster = async (req, res) => {
    try {
        const {
            vehicleId: reqVehicleId, barcode: reqBarcode, vehicleNumber, vehicleName, vehicleNickName,
            rcBookNumber, rcBookStartDate, rcBookExpiryDate,
            insurancePolicyNumber, insuranceStartDate, insuranceDate,
            pucNumber, pucStartDate, pucDate, serviceDate,
            logInName, primaryPhotoName, primaryType,
            purchaseInfo: rawPurchaseInfo,
            sellInfo:     rawSellInfo,
            isSold
        } = req.body;

        const files      = req.files || {};
        const folderName = (vehicleNumber || 'unknown').trim().replace(/[^a-z0-9]/gi, '_').toLowerCase();

        // ── Vehicle identity docs (go in vehicle root folder) ─────────────────
        const rcBookData         = files.rcBook          ? makeDoc(first(files.rcBook),          folderName) : null;
        const insurancePhotoData = files.insurancePhoto  ? makeDoc(first(files.insurancePhoto),  folderName) : null;
        const pucPhotoData       = files.pucPhoto         ? makeDoc(first(files.pucPhoto),        folderName) : null;

        // ── Purchase owner docs  (go in /purchase/ subfolder) ─────────────────
        const purchaseAadharData = files.purchaseAadharDoc ? makeDoc(first(files.purchaseAadharDoc), folderName) : null;
        const purchasePanData    = files.purchasePanDoc    ? makeDoc(first(files.purchasePanDoc),    folderName) : null;
        const purchaseOldRcData  = files.purchaseOldRc     ? makeDoc(first(files.purchaseOldRc),     folderName) : null;
        const purchaseOldPucData = files.purchaseOldPuc    ? makeDoc(first(files.purchaseOldPuc),    folderName) : null;

        // ── Sell-out buyer docs  (go in /sold/ subfolder) ─────────────────────
        const sellAadharData = files.sellAadharDoc ? makeDoc(first(files.sellAadharDoc), folderName) : null;
        const sellPanData    = files.sellPanDoc    ? makeDoc(first(files.sellPanDoc),    folderName) : null;

        // ── Vehicle photos (go in vehicle root folder) ────────────────────────
        let vehiclePhotos = [];
        if (files.vehiclePhotos) {
            const flist = Array.isArray(files.vehiclePhotos) ? files.vehiclePhotos : [files.vehiclePhotos];
            vehiclePhotos = flist.map(f => makeDoc(f, folderName));
        }
        // Sort chosen primary photo to index 0
        if (primaryPhotoName && vehiclePhotos.length > 1) {
            const pIdx = vehiclePhotos.findIndex(p => p.name === primaryPhotoName);
            if (pIdx > 0) {
                const pItem = vehiclePhotos[pIdx];
                vehiclePhotos = [pItem, ...vehiclePhotos.filter((_, i) => i !== pIdx)];
            }
        }

        // ── Misc documents ────────────────────────────────────────────────────
        const documents = [];
        if (files.documents) {
            const flist = Array.isArray(files.documents) ? files.documents : [files.documents];
            flist.forEach(f => documents.push({ ...makeDoc(f, folderName), type: f.mimetype }));
        }

        const purchaseInfo = safeParse(rawPurchaseInfo, {});
        const sellInfo     = safeParse(rawSellInfo,     {});

        let vehicleId = reqVehicleId;
        let barcode = reqBarcode;
        if (!vehicleId || !barcode) {
            const gen = await generateNextVehicleIdAndBarcode(vehicleId);
            if (!vehicleId) vehicleId = gen.vehicleId;
            if (!barcode) barcode = gen.barcode;
        }

        const initialInsuranceHistory = [];
        if (insurancePhotoData || insuranceDate) {
            initialInsuranceHistory.push({
                policyNumber: insurancePolicyNumber || rcBookNumber || '',
                startDate: insuranceStartDate || null,
                expiryDate: insuranceDate || null,
                document: insurancePhotoData || null,
                uploadedAt: new Date(),
                remarks: 'Initial Registration'
            });
        }

        const initialPucHistory = [];
        if (pucPhotoData || pucDate) {
            initialPucHistory.push({
                certificateNumber: pucNumber || '',
                startDate: pucStartDate || null,
                expiryDate: pucDate || null,
                document: pucPhotoData || null,
                uploadedAt: new Date(),
                remarks: 'Initial Registration'
            });
        }

        const record = new VehicleMaster({
            vehicleId,
            barcode,
            vehicleNumber, vehicleName, vehicleNickName,
            rcBookNumber, rcBookStartDate, rcBookExpiryDate,
            insurancePolicyNumber, insuranceStartDate, insuranceDate,
            pucNumber, pucStartDate, pucDate, serviceDate, logInName,
            isSold:           isSold === 'true' || isSold === true,
            purchaseInfo,
            purchaseAadharDoc: purchaseAadharData,
            purchasePanDoc:    purchasePanData,
            purchaseOldRc:     purchaseOldRcData,
            purchaseOldPuc:    purchaseOldPucData,
            sellInfo,
            sellAadharDoc: sellAadharData,
            sellPanDoc:    sellPanData,
            rcBook:        rcBookData,
            insurancePhoto: insurancePhotoData,
            pucPhoto:      pucPhotoData,
            insuranceHistory: initialInsuranceHistory,
            pucHistory:       initialPucHistory,
            vehiclePhotos,
            documents
        });

        await record.save();
        broadcast('vehicle-changed', { action: 'created' });
        res.status(201).json({ success: true, message: 'Saved successfully', data: record });
    } catch (error) {
        console.error('Error in storeVehicleMaster:', error);
        res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
};

// ─── READ ALL ─────────────────────────────────────────────────────────────────
const getVehicles = async (req, res) => {
    try {
        const vehicles = await VehicleMaster.find().sort({ createdAt: -1 });
        // Ensure all vehicles have a unique vehicleId and barcode
        for (let i = 0; i < vehicles.length; i++) {
            const v = vehicles[i];
            let needSave = false;
            if (!v.vehicleId) {
                v.vehicleId = `V-${String(vehicles.length - i).padStart(3, '0')}`;
                needSave = true;
            }
            if (!v.barcode) {
                const vCode = v.vehicleId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
                v.barcode = `UE-${vCode}-${Math.floor(1000 + Math.random() * 9000)}`;
                needSave = true;
            }
            if (needSave) {
                await v.save();
            }
        }
        res.json({ success: true, data: vehicles });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── UPDATE ───────────────────────────────────────────────────────────────────
const updateVehicleMaster = async (req, res) => {
    try {
        const _id = req.params.id;
        const {
            vehicleId, barcode, vehicleNumber, vehicleName, vehicleNickName,
            rcBookNumber, rcBookStartDate, rcBookExpiryDate,
            insurancePolicyNumber, insuranceStartDate, insuranceDate,
            pucNumber, pucStartDate, pucDate, serviceDate, logInName,
            existingVehiclePhotos, primaryPhotoUrl, primaryPhotoName, primaryType,
            purchaseInfo: rawPurchaseInfo,
            sellInfo:     rawSellInfo,
            isSold,
            deleteRcBook, deleteInsurancePhoto, deletePucPhoto,
            deletePurchaseOldRc, deletePurchaseOldPuc,
            deletePurchaseAadharDoc, deletePurchasePanDoc,
            deleteSellAadharDoc, deleteSellPanDoc
        } = req.body;

        const files  = req.files || {};
        const record = await VehicleMaster.findById(_id);
        if (!record) return res.status(404).json({ success: false, message: 'Vehicle not found' });

        // ── Handle explicit doc deletions ("deter") ───────────────────────────
        if (deleteRcBook === 'true' || deleteRcBook === true) record.rcBook = null;
        if (deleteInsurancePhoto === 'true' || deleteInsurancePhoto === true) record.insurancePhoto = null;
        if (deletePucPhoto === 'true' || deletePucPhoto === true) record.pucPhoto = null;
        if (deletePurchaseOldRc === 'true' || deletePurchaseOldRc === true) record.purchaseOldRc = null;
        if (deletePurchaseOldPuc === 'true' || deletePurchaseOldPuc === true) record.purchaseOldPuc = null;
        if (deletePurchaseAadharDoc === 'true' || deletePurchaseAadharDoc === true) record.purchaseAadharDoc = null;
        if (deletePurchasePanDoc === 'true' || deletePurchasePanDoc === true) record.purchasePanDoc = null;
        if (deleteSellAadharDoc === 'true' || deleteSellAadharDoc === true) record.sellAadharDoc = null;
        if (deleteSellPanDoc === 'true' || deleteSellPanDoc === true) record.sellPanDoc = null;

        // ── Scalar fields ─────────────────────────────────────────────────────
        if (vehicleId !== undefined && vehicleId) record.vehicleId = vehicleId;
        if (barcode !== undefined && barcode) record.barcode = barcode;
        if (!record.barcode) {
            const gen = await generateNextVehicleIdAndBarcode(record.vehicleId);
            record.barcode = gen.barcode;
        }
        if (vehicleNumber      !== undefined) record.vehicleNumber      = vehicleNumber;
        if (vehicleName        !== undefined) record.vehicleName        = vehicleName;
        if (vehicleNickName    !== undefined) record.vehicleNickName    = vehicleNickName;
        if (rcBookNumber       !== undefined) record.rcBookNumber       = rcBookNumber;
        if (rcBookStartDate    !== undefined) record.rcBookStartDate    = rcBookStartDate;
        if (rcBookExpiryDate   !== undefined) record.rcBookExpiryDate   = rcBookExpiryDate;
        if (insurancePolicyNumber !== undefined) record.insurancePolicyNumber = insurancePolicyNumber;
        if (pucNumber          !== undefined) record.pucNumber          = pucNumber;

        // ── Insurance history preservation on change ──────────────────────────
        if (!record.insuranceHistory) record.insuranceHistory = [];
        const isNewInsFile = !!files.insurancePhoto;
        const isInsDateChanged = insuranceDate && record.insuranceDate && new Date(insuranceDate).getTime() !== new Date(record.insuranceDate).getTime();
        if ((isNewInsFile || isInsDateChanged) && (record.insurancePhoto?.url || record.insuranceDate)) {
            const prevUrl = record.insurancePhoto?.url;
            const alreadyArchived = record.insuranceHistory.some(h => prevUrl && h.document?.url === prevUrl);
            if (!alreadyArchived) {
                record.insuranceHistory.push({
                    policyNumber: record.insurancePolicyNumber || record.rcBookNumber || '',
                    startDate: record.insuranceStartDate || null,
                    expiryDate: record.insuranceDate || null,
                    document: (record.insurancePhoto && record.insurancePhoto.url) ? {
                        name: record.insurancePhoto.name || '',
                        url: record.insurancePhoto.url || '',
                        path: record.insurancePhoto.path || ''
                    } : null,
                    uploadedAt: new Date(),
                    remarks: 'Previous Policy'
                });
            }
        }

        // ── PUC history preservation on change ────────────────────────────────
        if (!record.pucHistory) record.pucHistory = [];
        const isNewPucFile = !!files.pucPhoto;
        const isPucDateChanged = pucDate && record.pucDate && new Date(pucDate).getTime() !== new Date(record.pucDate).getTime();
        if ((isNewPucFile || isPucDateChanged) && (record.pucPhoto?.url || record.pucDate)) {
            const prevUrl = record.pucPhoto?.url;
            const alreadyArchived = record.pucHistory.some(h => prevUrl && h.document?.url === prevUrl);
            if (!alreadyArchived) {
                record.pucHistory.push({
                    certificateNumber: record.pucNumber || '',
                    startDate: record.pucStartDate || null,
                    expiryDate: record.pucDate || null,
                    document: (record.pucPhoto && record.pucPhoto.url) ? {
                        name: record.pucPhoto.name || '',
                        url: record.pucPhoto.url || '',
                        path: record.pucPhoto.path || ''
                    } : null,
                    uploadedAt: new Date(),
                    remarks: 'Previous Certificate'
                });
            }
        }

        if (insuranceStartDate !== undefined) record.insuranceStartDate = insuranceStartDate;
        if (insuranceDate      !== undefined) record.insuranceDate      = insuranceDate;
        if (pucStartDate       !== undefined) record.pucStartDate       = pucStartDate;
        if (pucDate            !== undefined) record.pucDate            = pucDate;
        if (serviceDate        !== undefined) record.serviceDate        = serviceDate;
        if (logInName          !== undefined) record.logInName          = logInName;
        if (isSold        !== undefined) record.isSold        = isSold === 'true' || isSold === true;

        // ── Nested info objects ───────────────────────────────────────────────
        if (rawPurchaseInfo !== undefined) record.purchaseInfo = safeParse(rawPurchaseInfo, record.purchaseInfo || {});
        if (rawSellInfo     !== undefined) record.sellInfo     = safeParse(rawSellInfo,     record.sellInfo     || {});

        const folderName = (record.vehicleNumber || 'unknown').trim().replace(/[^a-z0-9]/gi, '_').toLowerCase();

        // ── Replace doc files if newly uploaded ───────────────────────────────
        if (files.rcBook)            record.rcBook            = makeDoc(first(files.rcBook),            folderName);
        if (files.insurancePhoto) {
            const newInsDoc = makeDoc(first(files.insurancePhoto), folderName);
            record.insurancePhoto = newInsDoc;
            record.insuranceHistory.push({
                policyNumber: insurancePolicyNumber || record.insurancePolicyNumber || record.rcBookNumber || '',
                startDate: insuranceStartDate || record.insuranceStartDate || null,
                expiryDate: insuranceDate || record.insuranceDate || null,
                document: newInsDoc,
                uploadedAt: new Date(),
                remarks: 'Active Policy'
            });
        }
        if (files.pucPhoto) {
            const newPucDoc = makeDoc(first(files.pucPhoto), folderName);
            record.pucPhoto = newPucDoc;
            record.pucHistory.push({
                certificateNumber: pucNumber || record.pucNumber || '',
                startDate: pucStartDate || record.pucStartDate || null,
                expiryDate: pucDate || record.pucDate || null,
                document: newPucDoc,
                uploadedAt: new Date(),
                remarks: 'Active Certificate'
            });
        }
        if (files.purchaseAadharDoc) record.purchaseAadharDoc = makeDoc(first(files.purchaseAadharDoc), folderName);
        if (files.purchasePanDoc)    record.purchasePanDoc    = makeDoc(first(files.purchasePanDoc),    folderName);
        if (files.purchaseOldRc)     record.purchaseOldRc     = makeDoc(first(files.purchaseOldRc),     folderName);
        if (files.purchaseOldPuc)    record.purchaseOldPuc    = makeDoc(first(files.purchaseOldPuc),    folderName);
        if (files.sellAadharDoc)     record.sellAadharDoc     = makeDoc(first(files.sellAadharDoc),     folderName);
        if (files.sellPanDoc)        record.sellPanDoc        = makeDoc(first(files.sellPanDoc),        folderName);

        if (files.documents) {
            const flist = Array.isArray(files.documents) ? files.documents : [files.documents];
            flist.forEach(f => record.documents.push({ ...makeDoc(f, folderName), type: f.mimetype }));
        }

        // ── Reconcile existing vehicle photos ─────────────────────────────────
        let parsedExisting = [];
        if (existingVehiclePhotos !== undefined) {
            parsedExisting = safeParse(existingVehiclePhotos, []);
            if (!Array.isArray(parsedExisting)) parsedExisting = [parsedExisting];
        }

        let updatedExistingList = [];
        if (existingVehiclePhotos !== undefined) {
            parsedExisting.forEach(url => {
                const found = (record.vehiclePhotos || []).find(p => p.url === url || (p.url && p.url.endsWith(url)));
                updatedExistingList.push(found || { name: path.basename(url), url });
            });
        } else {
            updatedExistingList = record.vehiclePhotos || [];
        }

        // ── New vehicle photos uploaded ────────────────────────────────────────
        let newUploadedList = [];
        if (files.vehiclePhotos) {
            const flist = Array.isArray(files.vehiclePhotos) ? files.vehiclePhotos : [files.vehiclePhotos];
            newUploadedList = flist.map(f => makeDoc(f, folderName));
        }

        // ── Reorder — primary at index 0 ──────────────────────────────────────
        let finalPhotos = [];
        if (primaryType === 'new' || (primaryPhotoName && newUploadedList.some(p => p.name === primaryPhotoName))) {
            if (primaryPhotoName) {
                const pIdx = newUploadedList.findIndex(p => p.name === primaryPhotoName);
                if (pIdx > 0) {
                    const pItem = newUploadedList[pIdx];
                    newUploadedList = [pItem, ...newUploadedList.filter((_, i) => i !== pIdx)];
                }
            }
            finalPhotos = [...newUploadedList, ...updatedExistingList];
        } else {
            if (primaryPhotoUrl && updatedExistingList.length > 0) {
                const pIdx = updatedExistingList.findIndex(p => p.url === primaryPhotoUrl || (p.url && p.url.endsWith(primaryPhotoUrl)));
                if (pIdx > 0) {
                    const pItem = updatedExistingList[pIdx];
                    updatedExistingList = [pItem, ...updatedExistingList.filter((_, i) => i !== pIdx)];
                }
            }
            finalPhotos = [...updatedExistingList, ...newUploadedList];
        }

        record.vehiclePhotos = finalPhotos;

        await record.save();
        broadcast('vehicle-changed', { action: 'updated' });
        res.json({ success: true, message: 'Updated successfully', data: record });
    } catch (error) {
        console.error('Error in updateVehicleMaster:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── DELETE ───────────────────────────────────────────────────────────────────
const deleteVehicleMaster = async (req, res) => {
    try {
        const record = await VehicleMaster.findByIdAndDelete(req.params.id);
        if (!record) return res.status(404).json({ success: false, message: 'Vehicle not found' });
        broadcast('vehicle-changed', { action: 'deleted' });
        res.json({ success: true, message: 'Vehicle deleted successfully' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── GET VEHICLE BY BARCODE (for scanner comparison & lookup) ─────────────────
const getVehicleByBarcode = async (req, res) => {
    try {
        const { barcode } = req.params;
        if (!barcode) return res.status(400).json({ success: false, message: 'Barcode is required' });
        const cleanBarcode = barcode.trim();
        const vehicle = await VehicleMaster.findOne({
            barcode: { $regex: new RegExp('^' + cleanBarcode + '$', 'i') }
        });
        if (!vehicle) {
            return res.status(404).json({ success: false, message: 'Vehicle with barcode "' + barcode + '" not found' });
        }
        res.json({ success: true, data: vehicle });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── RENEW PUC (Quick renewal with history) ───────────────────────────────────
const renewPuc = async (req, res) => {
    try {
        const _id = req.params.id;
        const { startDate, expiryDate, pucNumber, certificateNumber, remarks } = req.body;
        const files = req.files || {};
        const record = await VehicleMaster.findById(_id);
        if (!record) return res.status(404).json({ success: false, message: 'Vehicle not found' });

        const folderName = (record.vehicleNumber || 'unknown').trim().replace(/[^a-z0-9]/gi, '_').toLowerCase();
        const certNum = (pucNumber || certificateNumber || '').trim();
        if (certNum) record.pucNumber = certNum;

        // Archive previous if exists
        if (!record.pucHistory) record.pucHistory = [];
        if (record.pucPhoto?.url || record.pucDate) {
            const prevUrl = record.pucPhoto?.url;
            const alreadyArchived = record.pucHistory.some(h => prevUrl && h.document?.url === prevUrl);
            if (!alreadyArchived) {
                record.pucHistory.push({
                    certificateNumber: record.pucNumber || '',
                    startDate: record.pucStartDate || null,
                    expiryDate: record.pucDate || null,
                    document: (record.pucPhoto && record.pucPhoto.url) ? {
                        name: record.pucPhoto.name || '',
                        url: record.pucPhoto.url || '',
                        path: record.pucPhoto.path || ''
                    } : null,
                    uploadedAt: new Date(),
                    remarks: 'Previous Certificate'
                });
            }
        }

        // Set new active PUC
        if (startDate) record.pucStartDate = new Date(startDate);
        if (expiryDate) record.pucDate = new Date(expiryDate);
        if (files.pucPhoto) {
            record.pucPhoto = makeDoc(first(files.pucPhoto), folderName);
        }

        // Add new record to history
        record.pucHistory.push({
            certificateNumber: certNum || record.pucNumber || '',
            startDate: record.pucStartDate || null,
            expiryDate: record.pucDate || null,
            document: (record.pucPhoto && record.pucPhoto.url) ? {
                name: record.pucPhoto.name || '',
                url: record.pucPhoto.url || '',
                path: record.pucPhoto.path || ''
            } : null,
            uploadedAt: new Date(),
            remarks: remarks || 'Renewed Certificate'
        });

        await record.save();
        broadcast('vehicle-changed', { action: 'updated' });
        res.json({ success: true, message: 'PUC renewed successfully', data: record });
    } catch (error) {
        console.error('Error in renewPuc:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

// ─── RENEW INSURANCE (Quick renewal with history) ─────────────────────────────
const renewInsurance = async (req, res) => {
    try {
        const _id = req.params.id;
        const { startDate, expiryDate, policyNumber, remarks } = req.body;
        const files = req.files || {};
        const record = await VehicleMaster.findById(_id);
        if (!record) return res.status(404).json({ success: false, message: 'Vehicle not found' });

        const folderName = (record.vehicleNumber || 'unknown').trim().replace(/[^a-z0-9]/gi, '_').toLowerCase();
        if (policyNumber) record.insurancePolicyNumber = policyNumber.trim();

        // Archive previous if exists
        if (!record.insuranceHistory) record.insuranceHistory = [];
        if (record.insurancePhoto?.url || record.insuranceDate) {
            const prevUrl = record.insurancePhoto?.url;
            const alreadyArchived = record.insuranceHistory.some(h => prevUrl && h.document?.url === prevUrl);
            if (!alreadyArchived) {
                record.insuranceHistory.push({
                    policyNumber: record.insurancePolicyNumber || record.rcBookNumber || '',
                    startDate: record.insuranceStartDate || null,
                    expiryDate: record.insuranceDate || null,
                    document: (record.insurancePhoto && record.insurancePhoto.url) ? {
                        name: record.insurancePhoto.name || '',
                        url: record.insurancePhoto.url || '',
                        path: record.insurancePhoto.path || ''
                    } : null,
                    uploadedAt: new Date(),
                    remarks: 'Previous Policy'
                });
            }
        }

        // Set new active Insurance
        if (startDate) record.insuranceStartDate = new Date(startDate);
        if (expiryDate) record.insuranceDate = new Date(expiryDate);
        if (files.insurancePhoto) {
            record.insurancePhoto = makeDoc(first(files.insurancePhoto), folderName);
        }

        // Add new record to history
        record.insuranceHistory.push({
            policyNumber: policyNumber || record.insurancePolicyNumber || record.rcBookNumber || '',
            startDate: record.insuranceStartDate || null,
            expiryDate: record.insuranceDate || null,
            document: (record.insurancePhoto && record.insurancePhoto.url) ? {
                name: record.insurancePhoto.name || '',
                url: record.insurancePhoto.url || '',
                path: record.insurancePhoto.path || ''
            } : null,
            uploadedAt: new Date(),
            remarks: remarks || 'Renewed Policy'
        });

        await record.save();
        broadcast('vehicle-changed', { action: 'updated' });
        res.json({ success: true, message: 'Insurance renewed successfully', data: record });
    } catch (error) {
        console.error('Error in renewInsurance:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    storeVehicleMaster,
    getVehicles,
    updateVehicleMaster,
    deleteVehicleMaster,
    getVehicleByBarcode,
    renewPuc,
    renewInsurance
};

