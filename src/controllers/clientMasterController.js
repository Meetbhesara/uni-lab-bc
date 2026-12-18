const ClientMaster = require('../models/ClientMaster');
const Counter = require('../models/Counter');
const path = require('path');
const fs = require('fs');
const { broadcast } = require('../utils/sseManager');
const { addToGoogleContacts } = require('../utils/googleContacts');
const {
    buildClientFolderName,
    getClientIdRangeForName,
    formatClientId,
    resolveExistingClientFolder,
    findMatchingClientFoldersForDeletion
} = require('../utils/pathHelper');

const getClientMasterStorageRoots = () => {
    const useNas = process.env.USE_NAS === 'true';
    let nasBase = process.env.NAS_BASE_PATH || '/app/storage';
    if (useNas && !nasBase.startsWith('/')) nasBase = '/' + nasBase;
    const localBase = process.env.LOCAL_BASE_PATH || './uploads';
    const absoluteLocalBase = path.isAbsolute(localBase) ? localBase : path.join(process.cwd(), localBase);

    const localClientRoot = path.join(absoluteLocalBase, 'client_master');
    const nasClientRoot = path.join(nasBase, 'client_master');
    const activeClientRoot = useNas ? nasClientRoot : localClientRoot;

    return { useNas, localClientRoot, nasClientRoot, activeClientRoot };
};

const computeNextClientIdForName = async (clientName) => {
    const { base, max } = getClientIdRangeForName(clientName);
    const existingClients = await ClientMaster.find({}, { clientId: 1 }).lean();
    let maxInBucket = null;

    for (const c of existingClients) {
        if (!c.clientId) continue;
        const parsed = parseInt(String(c.clientId).trim(), 10);
        if (!Number.isNaN(parsed) && parsed >= base && parsed <= max) {
            if (maxInBucket === null || parsed > maxInBucket) {
                maxInBucket = parsed;
            }
        }
    }

    return formatClientId(maxInBucket !== null ? maxInBucket + 1 : base);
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
        fs.renameSync(fileObj.path, destPath);
        try {
            if (fs.existsSync(currentDir) && fs.readdirSync(currentDir).length === 0) {
                fs.rmdirSync(currentDir);
            }
        } catch (e) {}
        return destPath;
    }
    return fileObj.path;
};

const parseContactNumbers = (input) => {
    if (!input) return [];
    try {
        const parsed = JSON.parse(input);
        if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    } catch (e) { }
    if (typeof input === 'string') {
        return input.split(',').map(x => x.trim()).filter(Boolean);
    }
    if (Array.isArray(input)) {
        return input.map(String).filter(Boolean);
    }
    return [];
};

// Parse emails array from request body (same pattern as parseContactNumbers)
const parseEmails = (input) => {
    if (!input) return [];
    try {
        const parsed = JSON.parse(input);
        if (Array.isArray(parsed)) return parsed.map(s => s.trim().toLowerCase()).filter(Boolean);
    } catch (e) { }
    if (typeof input === 'string') {
        return input.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    }
    if (Array.isArray(input)) {
        return input.map(s => s.trim().toLowerCase()).filter(Boolean);
    }
    return [];
};

const parseBankDetailsPayload = (body = {}, existing = {}) => {
    let parsedObj = {};
    if (body.bankDetails !== undefined) {
        if (typeof body.bankDetails === 'string') {
            try {
                parsedObj = JSON.parse(body.bankDetails) || {};
            } catch (e) {
                parsedObj = {};
            }
        } else if (body.bankDetails && typeof body.bankDetails === 'object') {
            parsedObj = body.bankDetails;
        }
    }

    const pick = (flatKey, nestedKey, upper = false) => {
        const raw = body[flatKey] !== undefined ? body[flatKey] : parsedObj[nestedKey];
        if (raw === undefined) return existing?.[nestedKey] || '';
        const cleaned = String(raw || '').trim();
        return upper ? cleaned.toUpperCase() : cleaned;
    };

    return {
        accountHolderName: pick('accountHolderName', 'accountHolderName'),
        accountNumber: pick('accountNumber', 'accountNumber'),
        ifscCode: pick('ifscCode', 'ifscCode', true),
        bankName: pick('bankName', 'bankName'),
        bankAddress: pick('bankAddress', 'bankAddress'),
    };
};

const parseOpeningBalancePayload = (body = {}, existing = {}) => {
    let parsedObj = {};
    if (body.openingBalance !== undefined) {
        if (typeof body.openingBalance === 'string') {
            try {
                parsedObj = JSON.parse(body.openingBalance) || {};
            } catch (e) {
                parsedObj = {};
            }
        } else if (body.openingBalance && typeof body.openingBalance === 'object') {
            parsedObj = body.openingBalance;
        }
    }

    const rawAmount = body.openingBalanceAmount !== undefined ? body.openingBalanceAmount : parsedObj.amount;
    let amount = existing?.amount || 0;
    if (rawAmount !== undefined) {
        if (rawAmount === '' || rawAmount === null) {
            amount = 0;
        } else {
            const num = Number(rawAmount);
            amount = Number.isFinite(num) ? num : 0;
        }
    }

    const rawType = body.openingBalanceType !== undefined ? body.openingBalanceType : parsedObj.type;
    let type = existing?.type || '';
    if (rawType !== undefined) {
        const cleaned = String(rawType).trim();
        if (/^cr$/i.test(cleaned)) type = 'Cr';
        else if (/^dr$/i.test(cleaned)) type = 'Dr';
        else type = cleaned;
    }

    return { amount, type };
};

const storeClientMaster = async (req, res) => {
    try {
        console.log('Incoming Client Master data:', req.body);
        console.log('Incoming Client Master files:', req.files);

        const {
            clientName,
            refNo,
            clientGroup,
            group,
            email,
            emails,
            contactPersonName,
            contactPersonPhone,
            panCard,
            clientAddress,
            gstNo,
            msmeNo,
            pincode,
            district,
            state,
            contactNumbers
        } = req.body;
        const files = req.files;

        if (!clientName || !String(clientName).trim()) {
            return res.status(400).json({ success: false, message: 'Client Name is required' });
        }

        const { activeClientRoot } = getClientMasterStorageRoots();

        // Build emails array: prefer new `emails` field, fall back to legacy `email`
        const parsedEmails = parseEmails(emails);
        const primaryEmail = email ? email.trim().toLowerCase() : '';
        const finalEmails = parsedEmails.length > 0
            ? parsedEmails
            : (primaryEmail ? [primaryEmail] : []);

        let generatedClientId = await computeNextClientIdForName(clientName);
        let folderName = buildClientFolderName(generatedClientId, clientName);
        let targetDir = path.join(activeClientRoot, folderName);

        if (!fs.existsSync(targetDir)) {
            fs.mkdirSync(targetDir, { recursive: true });
        }

        // Move any multer-uploaded files into the canonical "<clientId>-<CAPITAL CLIENT NAME>" folder
        const uploadedEntries = [];
        const collectFile = (file, type) => {
            if (!file) return;
            const f = Array.isArray(file) ? file[0] : file;
            if (!f) return;
            const finalPath = moveFileIntoFolder(f, targetDir);
            uploadedEntries.push({
                name: f.originalname,
                type,
                fileName: path.basename(finalPath),
                path: finalPath
            });
        };
        if (files) {
            collectFile(files.gstCert, 'GST');
            collectFile(files.panCert, 'PAN');
            collectFile(files.msmeCert, 'MSME');
            collectFile(files.bankPhoto, 'BANK');
        }

        const buildDocumentsForFolder = (folder, dirPath) =>
            uploadedEntries.map(entry => ({
                name: entry.name,
                type: entry.type,
                url: `/uploads/client_master/${folder}/${entry.fileName}`,
                path: path.join(dirPath, entry.fileName)
            }));

        let record = null;
        const maxRetries = 5;
        for (let attempt = 0; attempt < maxRetries; attempt++) {
            if (attempt > 0) {
                const nextNum = parseInt(generatedClientId, 10) + 1;
                const nextClientId = formatClientId(nextNum);
                const nextFolder = buildClientFolderName(nextClientId, clientName);
                const nextDir = path.join(activeClientRoot, nextFolder);
                if (fs.existsSync(targetDir) && path.resolve(targetDir) !== path.resolve(nextDir)) {
                    if (!fs.existsSync(nextDir)) fs.mkdirSync(nextDir, { recursive: true });
                    uploadedEntries.forEach(entry => {
                        const oldFile = path.join(targetDir, entry.fileName);
                        const newFile = path.join(nextDir, entry.fileName);
                        if (fs.existsSync(oldFile)) fs.renameSync(oldFile, newFile);
                        entry.path = newFile;
                    });
                    try {
                        if (fs.readdirSync(targetDir).length === 0) fs.rmdirSync(targetDir);
                    } catch (e) {}
                }
                generatedClientId = nextClientId;
                folderName = nextFolder;
                targetDir = nextDir;
            }

            const resolvedGroup = clientGroup !== undefined ? clientGroup : group;

            record = new ClientMaster({
                clientId: generatedClientId,
                clientName: String(clientName).trim(),
                folderName,
                storagePath: `/uploads/client_master/${folderName}`,
                refNo: refNo || generatedClientId,
                clientGroup: resolvedGroup ? String(resolvedGroup).trim() : '',
                email: finalEmails[0] || primaryEmail || '',
                emails: finalEmails,
                contactPerson: {
                    name: contactPersonName || '',
                    phone: contactPersonPhone || ''
                },
                panCard,
                clientAddress,
                pincode,
                district: district ? String(district).trim() : '',
                state,
                contactNumbers: parseContactNumbers(contactNumbers),
                gstNo,
                msmeNo,
                bankDetails: parseBankDetailsPayload(req.body),
                openingBalance: parseOpeningBalancePayload(req.body),
                documents: buildDocumentsForFolder(folderName, targetDir)
            });

            try {
                await record.save();
                break;
            } catch (saveErr) {
                if (saveErr && saveErr.code === 11000 && attempt < maxRetries - 1) {
                    continue;
                }
                throw saveErr;
            }
        }

        broadcast('client-changed', { action: 'created' });

        // Sync to Google Contacts (asynchronous, non-blocking)
        const contactDisplayName = (contactPersonName && contactPersonName.trim()) 
            || (clientName && clientName.trim()) 
            || 'Client';

        const clientPhones = [
            contactPersonPhone,
            ...(Array.isArray(record.contactNumbers) ? record.contactNumbers : [])
        ].filter(Boolean);

        addToGoogleContacts({
            name: contactDisplayName,
            phones: clientPhones,
            emails: finalEmails,
            company: (clientName && clientName.trim()) || '',
            address: {
                street: clientAddress || '',
                pincode: pincode || '',
                state: state || ''
            },
            gstNumber: gstNo || '',
            source: 'Client Master'
        }).catch(err => {
            console.error('[Google Contacts Client Master Sync Error]:', err.message);
        });

        res.status(201).json({ success: true, message: 'Client record stored successfully', data: record });

    } catch (error) {
        console.error('Error in storeClientMaster:', error);
        res.status(500).json({ success: false, message: 'Internal server error', error: error.message });
    }
};

const updateClientMaster = async (req, res) => {
    try {
        const _id = req.params.id;
        const oldRecord = await ClientMaster.findById(_id);
        if (!oldRecord) return res.status(404).json({ success: false, message: 'Client not found' });

        const {
            clientName, refNo, clientGroup, group, email, emails, contactPersonName, contactPersonPhone, panCard, clientAddress, gstNo, msmeNo, pincode, district, state, contactNumbers
        } = req.body;
        const files = req.files;

        const { activeClientRoot } = getClientMasterStorageRoots();
        const effectiveClientName = (clientName !== undefined ? clientName : oldRecord.clientName) || '';
        const newFolderName = buildClientFolderName(oldRecord.clientId, effectiveClientName);
        const existingResolvedDir = resolveExistingClientFolder(
            activeClientRoot,
            oldRecord.clientId,
            oldRecord.folderName || oldRecord.clientId
        );
        const oldFolderName = path.basename(existingResolvedDir);
        const newDir = path.join(activeClientRoot, newFolderName);

        if (oldFolderName && oldFolderName !== newFolderName && fs.existsSync(existingResolvedDir)) {
            if (fs.existsSync(newDir)) {
                fs.readdirSync(existingResolvedDir).forEach(file => {
                    const src = path.join(existingResolvedDir, file);
                    const dest = path.join(newDir, file);
                    if (!fs.existsSync(dest)) fs.renameSync(src, dest);
                });
                fs.rmSync(existingResolvedDir, { recursive: true, force: true });
            } else {
                fs.renameSync(existingResolvedDir, newDir);
            }
        } else if (!fs.existsSync(newDir)) {
            fs.mkdirSync(newDir, { recursive: true });
        }

        const updateUrlPath = (doc) => {
            if (oldFolderName && oldFolderName !== newFolderName) {
                if (doc.url) {
                    doc.url = doc.url.replace(`/client_master/${oldFolderName}/`, `/client_master/${newFolderName}/`);
                }
                if (doc.path) {
                    doc.path = doc.path
                        .replace(`/client_master/${oldFolderName}/`, `/client_master/${newFolderName}/`)
                        .replace(`\\client_master\\${oldFolderName}\\`, `\\client_master\\${newFolderName}\\`);
                }
            }
            return doc;
        };

        if (clientName !== undefined) oldRecord.clientName = String(clientName).trim();
        oldRecord.folderName = newFolderName;
        oldRecord.storagePath = `/uploads/client_master/${newFolderName}`;
        if (refNo !== undefined) oldRecord.refNo = refNo;
        if (clientGroup !== undefined || group !== undefined) {
            const resolvedGroup = clientGroup !== undefined ? clientGroup : group;
            oldRecord.clientGroup = resolvedGroup ? String(resolvedGroup).trim() : '';
        }

        // Update emails - prefer new emails array, fall back to single email field
        if (emails !== undefined) {
            const parsedEmails = parseEmails(emails);
            const primaryEmail = (email !== undefined ? email : oldRecord.email || '').trim().toLowerCase();
            const finalEmails = parsedEmails.length > 0
                ? parsedEmails
                : (primaryEmail ? [primaryEmail] : []);
            oldRecord.emails = finalEmails;
            oldRecord.email = finalEmails[0] || '';
        } else if (email !== undefined) {
            // Legacy: only single email provided
            const primaryEmail = email.trim().toLowerCase();
            oldRecord.email = primaryEmail;
            // Keep existing emails array, just replace first entry
            if (oldRecord.emails && oldRecord.emails.length > 0) {
                oldRecord.emails[0] = primaryEmail;
            } else {
                oldRecord.emails = primaryEmail ? [primaryEmail] : [];
            }
        }

                const previousPhones = [
            oldRecord.contactPerson && oldRecord.contactPerson.phone,
            ...(Array.isArray(oldRecord.contactNumbers) ? oldRecord.contactNumbers : [])
        ].filter(Boolean);

        if (contactPersonName !== undefined || contactPersonPhone !== undefined) {
            oldRecord.contactPerson = {
                name: contactPersonName !== undefined ? contactPersonName : (oldRecord.contactPerson || {}).name,
                phone: contactPersonPhone !== undefined ? contactPersonPhone : (oldRecord.contactPerson || {}).phone
            };
        }
        if (panCard !== undefined) oldRecord.panCard = panCard;
        if (clientAddress !== undefined) oldRecord.clientAddress = clientAddress;
        if (pincode !== undefined) oldRecord.pincode = pincode;
        if (district !== undefined) oldRecord.district = district ? String(district).trim() : '';
        if (state !== undefined) oldRecord.state = state;
        if (contactNumbers !== undefined) oldRecord.contactNumbers = parseContactNumbers(contactNumbers);
        if (gstNo !== undefined) oldRecord.gstNo = gstNo;
        if (msmeNo !== undefined) oldRecord.msmeNo = msmeNo;
        if (
            req.body.bankDetails !== undefined ||
            req.body.accountHolderName !== undefined ||
            req.body.accountNumber !== undefined ||
            req.body.ifscCode !== undefined ||
            req.body.bankName !== undefined ||
            req.body.bankAddress !== undefined
        ) {
            oldRecord.bankDetails = parseBankDetailsPayload(req.body, oldRecord.bankDetails || {});
        }
        if (
            req.body.openingBalance !== undefined ||
            req.body.openingBalanceAmount !== undefined ||
            req.body.openingBalanceType !== undefined
        ) {
            oldRecord.openingBalance = parseOpeningBalancePayload(req.body, oldRecord.openingBalance || {});
        }

        // Existing docs update paths & optional removals from edit form
        let removedTypes = [];
        if (req.body.removedDocTypes) {
            try {
                const parsedRemoved = typeof req.body.removedDocTypes === 'string'
                    ? JSON.parse(req.body.removedDocTypes)
                    : req.body.removedDocTypes;
                if (Array.isArray(parsedRemoved)) {
                    removedTypes = parsedRemoved.map(t => String(t).toUpperCase().trim());
                }
            } catch (e) {}
        }
        if (removedTypes.length > 0) {
            oldRecord.documents = oldRecord.documents.filter(d => !removedTypes.includes(String(d.type || '').toUpperCase()));
        }
        oldRecord.documents = oldRecord.documents.map(doc => updateUrlPath(doc));

        // New files (ensure relocated into canonical newDir if Multer used an earlier name)
        if (files) {
            const processFile = (file, type) => {
                const f = Array.isArray(file) ? file[0] : file;
                const finalPath = moveFileIntoFolder(f, newDir);
                oldRecord.documents = oldRecord.documents.filter(d => d.type !== type);
                oldRecord.documents.push({
                    name: f.originalname,
                    type,
                    url: `/uploads/client_master/${newFolderName}/${path.basename(finalPath)}`,
                    path: finalPath
                });
            };
            if (files.gstCert) processFile(files.gstCert, 'GST');
            if (files.panCert) processFile(files.panCert, 'PAN');
            if (files.msmeCert) processFile(files.msmeCert, 'MSME');
            if (files.bankPhoto) processFile(files.bankPhoto, 'BANK');
        }

        await oldRecord.save();

        // Keep child SiteMaster document URLs/paths aligned if the client folder was renamed
        if (oldFolderName && oldFolderName !== newFolderName) {
            const SiteMaster = require('../models/SiteMaster');
            const sites = await SiteMaster.find({ client: oldRecord._id });
            for (const site of sites) {
                if (Array.isArray(site.documents) && site.documents.length > 0) {
                    let changed = false;
                    site.documents.forEach(doc => {
                        if (doc.url && doc.url.includes(`/client_master/${oldFolderName}/`)) {
                            doc.url = doc.url.replace(`/client_master/${oldFolderName}/`, `/client_master/${newFolderName}/`);
                            changed = true;
                        }
                        if (doc.path) {
                            const updatedPath = doc.path
                                .replace(`/client_master/${oldFolderName}/`, `/client_master/${newFolderName}/`)
                                .replace(`\\client_master\\${oldFolderName}\\`, `\\client_master\\${newFolderName}\\`);
                            if (updatedPath !== doc.path) {
                                doc.path = updatedPath;
                                changed = true;
                            }
                        }
                    });
                    if (changed) await site.save();
                }
            }
        }
        broadcast('client-changed', { action: 'updated' });

        // Sync to Google Contacts on update (asynchronous, non-blocking)
        const updatedDisplayName = (oldRecord.contactPerson && oldRecord.contactPerson.name && oldRecord.contactPerson.name.trim()) 
            || (oldRecord.clientName && oldRecord.clientName.trim()) 
            || 'Client';

        const updatedPhones = [
            oldRecord.contactPerson && oldRecord.contactPerson.phone,
            ...(Array.isArray(oldRecord.contactNumbers) ? oldRecord.contactNumbers : [])
        ].filter(Boolean);

        addToGoogleContacts({
            name: updatedDisplayName,
            phones: updatedPhones,
            oldPhones: previousPhones,
            emails: oldRecord.emails && oldRecord.emails.length > 0 ? oldRecord.emails : (oldRecord.email ? [oldRecord.email] : []),
            company: (oldRecord.clientName && oldRecord.clientName.trim()) || '',
            address: {
                street: oldRecord.clientAddress || '',
                pincode: oldRecord.pincode || '',
                state: oldRecord.state || ''
            },
            gstNumber: oldRecord.gstNo || '',
            source: 'Client Master Update'
        }).catch(err => {
            console.error('[Google Contacts Client Master Update Error]:', err.message);
        });

        res.json({ success: true, message: 'Client updated successfully', data: oldRecord });
    } catch (error) {
        console.error('Error in updateClientMaster:', error);
        res.status(500).json({ success: false, message: error.message });
    }
};

const getClients = async (req, res) => {
    try {
        const clients = await ClientMaster.find().sort({ createdAt: -1 });
        res.json({ success: true, data: clients });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const getNextClientId = async (req, res) => {
    try {
        const clientName = (req.query.clientName || '').trim();
        if (!clientName) {
            return res.json({ success: true, nextId: '', folderName: '' });
        }
        const nextId = await computeNextClientIdForName(clientName);
        const folderName = buildClientFolderName(nextId, clientName);
        res.json({ success: true, nextId, folderName });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

const deleteClientMaster = async (req, res) => {
    try {
        const _id = req.params.id;
        const record = await ClientMaster.findByIdAndDelete(_id);
        if (!record) return res.status(404).json({ success: false, message: 'Client not found' });

        // Delete all sites associated with this client
        const SiteMaster = require('../models/SiteMaster');
        await SiteMaster.deleteMany({ client: _id });

        // Delete physical client folder(s) across active/NAS/local client_master roots
        // Handles "<id>-<name>", "<id> - <name>", "<id> <name>", "<id>_<name>", "<id>", or "<name>"
        const { activeClientRoot, nasClientRoot, localClientRoot } = getClientMasterStorageRoots();
        const storageParent = record.storagePath && path.basename(path.dirname(record.storagePath)).toLowerCase() === 'client_master'
            ? path.dirname(record.storagePath)
            : null;

        const candidateRoots = Array.from(new Set(
            [activeClientRoot, nasClientRoot, localClientRoot, '/volume1/myapp/client_master', storageParent]
                .filter(Boolean)
                .map(r => path.resolve(r))
        )).filter(root => fs.existsSync(root));

        const otherClients = await ClientMaster.find({}, { clientId: 1, folderName: 1, clientName: 1 }).lean();
        const deletedFolders = [];

        for (const rootDir of candidateRoots) {
            const matchedDirs = findMatchingClientFoldersForDeletion(rootDir, record, otherClients);
            for (const dirPath of matchedDirs) {
                try {
                    fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
                    deletedFolders.push(dirPath);
                    console.log(`[ClientMaster Delete] Removed client folder: ${dirPath}`);
                } catch (rmErr) {
                    console.error(`[ClientMaster Delete] Failed to remove folder ${dirPath}:`, rmErr.message);
                }
            }
        }

        res.json({ success: true, message: 'Client deleted successfully', deletedFolders });
        broadcast('client-changed', { action: 'deleted' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

module.exports = {
    storeClientMaster,
    updateClientMaster,
    getClients,
    getNextClientId,
    deleteClientMaster
};
