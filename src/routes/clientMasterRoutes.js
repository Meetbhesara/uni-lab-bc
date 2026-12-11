const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { storeClientMaster, updateClientMaster, getClients, getNextClientId, deleteClientMaster } = require('../controllers/clientMasterController');
const { buildClientFolderName, resolveExistingClientFolder } = require('../utils/pathHelper');

// Dynamic Storage Configuration
const storage = multer.diskStorage({
    destination: async (req, file, cb) => {
        const useNas = process.env.USE_NAS;
        let nasBase = process.env.NAS_BASE_PATH || '/app/storage';
        if (useNas === 'true' && !nasBase.startsWith('/')) nasBase = '/' + nasBase;
        const localBase = process.env.LOCAL_BASE_PATH || './uploads';
        const absoluteLocalBase = path.isAbsolute(localBase) ? localBase : path.join(process.cwd(), localBase);
        const clientMasterRoot = useNas === 'true'
            ? path.join(nasBase, 'client_master')
            : path.join(absoluteLocalBase, 'client_master');

        let clientIdVal = (req.body.clientId || '').trim();
        let clientNameVal = (req.body.clientName || '').trim();
        let folderName = '';

        // On update (PUT /:id), look up existing client record if fields aren't parsed yet
        if (req.params && req.params.id && (!clientIdVal || !clientNameVal)) {
            try {
                const ClientMaster = require('../models/ClientMaster');
                const existing = await ClientMaster.findById(req.params.id).lean();
                if (existing) {
                    if (!clientIdVal) clientIdVal = existing.clientId || '';
                    if (!clientNameVal) clientNameVal = existing.clientName || '';
                    if (existing.folderName) folderName = existing.folderName;
                }
            } catch (e) {}
        }

        if (!folderName) {
            folderName = clientIdVal
                ? buildClientFolderName(clientIdVal, clientNameVal)
                : buildClientFolderName('unknown', clientNameVal);
        }

        const targetDir = clientIdVal
            ? resolveExistingClientFolder(clientMasterRoot, clientIdVal, folderName)
            : path.join(clientMasterRoot, folderName);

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

router.get('/next-id', getNextClientId);

router.post('/', upload.fields([
    { name: 'gstCert', maxCount: 1 },
    { name: 'panCert', maxCount: 1 },
    { name: 'msmeCert', maxCount: 1 },
    { name: 'bankPhoto', maxCount: 1 }
]), storeClientMaster);

router.put('/:id', upload.fields([
    { name: 'gstCert', maxCount: 1 },
    { name: 'panCert', maxCount: 1 },
    { name: 'msmeCert', maxCount: 1 },
    { name: 'bankPhoto', maxCount: 1 }
]), updateClientMaster);

router.get('/', getClients);
router.delete('/:id', deleteClientMaster);

module.exports = router;
