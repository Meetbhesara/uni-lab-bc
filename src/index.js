const dotenv = require('dotenv').config();
const exprees = require('express');
const app = exprees();
const connectDB = require('./configs/db');
const authRoutes = require('./routes/authRoutes');
const cors = require('cors');

const { apiTracker } = require('./middlewares/apiTracker');
const healthRoutes = require('./routes/healthRoutes');

app.use(cors());
app.use(exprees.json({ limit: '50mb', extended: false }));
app.use(exprees.urlencoded({ limit: '50mb', extended: false }));
app.use(apiTracker);

connectDB().then(() => {
    const { autoGenerateMonthSchedules } = require('./utils/monthScheduleGenerator');
    autoGenerateMonthSchedules();
    const { ensureProductSlugs } = require('./utils/slugify');
    ensureProductSlugs();
    const { syncDueSalaryIncrements } = require('./controllers/employeeMasterController');
    syncDueSalaryIncrements().catch(err => console.error('Initial salary increment sync error:', err.message));
});

const productRoutes = require('./routes/productRoutes');
const cartRoutes = require('./routes/cartRoutes');
const quotationRoutes = require('./routes/quotationRoutes');
const enquiryRoutes = require('./routes/enquiryRoutes');
const uploadRoutes = require('./routes/uploadRoutes');
const vehicleMasterRoutes = require('./routes/vehicleMasterRoutes');
const employeeMasterRoutes = require('./routes/employeeMasterRoutes');
const clientMasterRoutes = require('./routes/clientMasterRoutes');
const siteMasterRoutes = require('./routes/siteMasterRoutes');
const scheduleMasterRoutes = require('./routes/scheduleMasterRoutes');
const instrumentMasterRoutes = require('./routes/instrumentMasterRoutes');
const companyMasterRoutes = require('./routes/companyMasterRoutes');
const employeeAuthRoutes = require('./routes/employeeAuthRoutes');
const employeeExpenseRoutes = require('./routes/employeeExpenseRoutes');
const employeeTransferRoutes = require('./routes/employeeTransferRoutes');
const moneyTransferAccountRoutes = require('./routes/moneyTransferAccountRoutes');
const employeeLedgerRoutes = require('./routes/employeeLedgerRoutes');
const whatsappRoutes = require('./routes/whatsappRoutes');
const draftingWorkRoutes = require('./routes/draftingWorkRoutes');
const sseRoutes = require('./routes/sseRoutes');
const path = require('path');
const fs = require('fs');
const { initializeAll: initializeWhatsapp } = require('./utils/whatsappService');
const { startFollowUpCron } = require('./cron/followUpCron');

app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/quotations', quotationRoutes);
app.use('/api/enquiries', enquiryRoutes);
app.use('/api/invoices', require('./routes/invoiceRoutes'));
app.use('/api/whatsapp', whatsappRoutes);
app.use('/api', uploadRoutes);
app.use('/api/vehicle-master', vehicleMasterRoutes);
app.use('/api/employee-master', employeeMasterRoutes);
app.use('/api/client-master', clientMasterRoutes);
app.use('/api/site-master', siteMasterRoutes);
app.use('/api/master-options', require('./routes/masterOptionRoutes'));
app.use('/api/schedule-master', scheduleMasterRoutes);
app.use('/api/instrument-master', instrumentMasterRoutes);
app.use('/api/company-master', companyMasterRoutes);
app.use('/api/employee-auth', employeeAuthRoutes);
app.use('/api/employee-expense', employeeExpenseRoutes);
app.use('/api/employee-transfer', employeeTransferRoutes);
app.use('/api/money-transfer-account', moneyTransferAccountRoutes);
app.use('/api/employee-ledger', employeeLedgerRoutes);
app.use('/api/drafts', draftingWorkRoutes);
app.use('/api/daily-schedule', require('./routes/dailyScheduleRoutes'));
app.use('/api/events', sseRoutes);
app.use('/api/admin/health', healthRoutes);
app.use('/api/catalogs', require('./routes/catalogRoutes'));
const sitemapRoutes = require('./routes/sitemapRoutes');
app.use('/', sitemapRoutes);
app.use('/api', sitemapRoutes);

// Server-side Bot Pre-Rendering for SEO (Googlebot, Bingbot, Social Crawlers)
const { handleBotSsr } = require('./controllers/seoRenderer');
app.use(handleBotSsr);

// Dynamically serve vehicle-master documents based on USE_NAS flag
const useNasFlag = process.env.USE_NAS;
let nasRoot = process.env.NAS_BASE_PATH || '/app/storage';
// Ensure nasRoot is absolute if using NAS
if (useNasFlag === 'true' && !nasRoot.startsWith('/')) {
    nasRoot = '/' + nasRoot;
}
const localRoot = process.env.LOCAL_BASE_PATH || './uploads';

let vehicleMasterUploadPath, employeeMasterUploadPath, clientMasterUploadPath, siteMasterUploadPath, instrumentMasterUploadPath, companyMasterUploadPath, productsUploadPath, invoiceUploadPath;
if (useNasFlag === 'true') {
    vehicleMasterUploadPath = path.join(nasRoot, 'vehicle_master');
    employeeMasterUploadPath = path.join(nasRoot, 'employee_master');
    clientMasterUploadPath = path.join(nasRoot, 'client_master');
    siteMasterUploadPath = path.join(nasRoot, 'site_master');
    instrumentMasterUploadPath = path.join(nasRoot, 'instrument_master');
    companyMasterUploadPath = path.join(nasRoot, 'company_master');
    productsUploadPath = path.join(nasRoot, 'products');
    invoiceUploadPath = path.join(nasRoot, 'invoice');
} else {
    vehicleMasterUploadPath = path.isAbsolute(localRoot)
        ? path.join(localRoot, 'vehicle_master')
        : path.join(process.cwd(), localRoot, 'vehicle_master');
    employeeMasterUploadPath = path.isAbsolute(localRoot)
        ? path.join(localRoot, 'employee_master')
        : path.join(process.cwd(), localRoot, 'employee_master');
    clientMasterUploadPath = path.isAbsolute(localRoot)
        ? path.join(localRoot, 'client_master')
        : path.join(process.cwd(), localRoot, 'client_master');
    siteMasterUploadPath = path.isAbsolute(localRoot)
        ? path.join(localRoot, 'site_master')
        : path.join(process.cwd(), localRoot, 'site_master');
    instrumentMasterUploadPath = path.isAbsolute(localRoot)
        ? path.join(localRoot, 'instrument_master')
        : path.join(process.cwd(), localRoot, 'instrument_master');
    companyMasterUploadPath = path.isAbsolute(localRoot)
        ? path.join(localRoot, 'company_master')
        : path.join(process.cwd(), localRoot, 'company_master');
    productsUploadPath = path.isAbsolute(localRoot)
        ? path.join(localRoot, 'products')
        : path.join(process.cwd(), localRoot, 'products');
    invoiceUploadPath = path.isAbsolute(localRoot)
        ? path.join(localRoot, 'invoice')
        : path.join(process.cwd(), localRoot, 'invoice');
}

// Initialize and Ensure Directories Exist
const ensureDirectories = () => {
    const dirs = [
        vehicleMasterUploadPath,
        employeeMasterUploadPath,
        clientMasterUploadPath,
        siteMasterUploadPath,
        instrumentMasterUploadPath,
        companyMasterUploadPath,
        productsUploadPath,
        path.join(productsUploadPath, 'images'),
        path.join(productsUploadPath, 'pdfs'),
        path.join(productsUploadPath, 'videos'),
        path.join(process.cwd(), 'uploads'),
        path.join(process.cwd(), 'whatsapp_auth'),
        invoiceUploadPath,
        path.join(invoiceUploadPath, 'perfoma'),
        path.join(invoiceUploadPath, 'proforma'),
        path.join(invoiceUploadPath, 'final')
    ];

    dirs.forEach(dir => {
        if (!fs.existsSync(dir)) {
            try {
                fs.mkdirSync(dir, { recursive: true });
                console.log(`✅ Directory initialized: ${dir}`);
            } catch (err) {
                console.error(`❌ Failed to create directory ${dir}:`, err.message);
            }
        }
    });
};
ensureDirectories();

// Master Module Static Routes (Handles NAS or Local based on USE_NAS)
const serveVehicleUploadsFallback = (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const reqFile = path.basename(req.path);
    const unknownPath = path.join(vehicleMasterUploadPath, 'unknown', reqFile);
    if (fs.existsSync(unknownPath)) {
        return res.sendFile(unknownPath);
    }
    next();
};

app.use('/uploads/vehicle_master', exprees.static(vehicleMasterUploadPath));
app.use('/uploads/vehicle_master', serveVehicleUploadsFallback);
app.use('/api/uploads/vehicle_master', exprees.static(vehicleMasterUploadPath));
app.use('/api/uploads/vehicle_master', serveVehicleUploadsFallback);

app.use('/uploads/employee_master', exprees.static(employeeMasterUploadPath));
app.use('/api/uploads/employee_master', exprees.static(employeeMasterUploadPath));

app.use('/uploads/client_master', exprees.static(clientMasterUploadPath));
app.use('/api/uploads/client_master', exprees.static(clientMasterUploadPath));

app.use('/uploads/site_master', exprees.static(siteMasterUploadPath));
app.use('/api/uploads/site_master', exprees.static(siteMasterUploadPath));

app.use('/uploads/instrument_master', exprees.static(instrumentMasterUploadPath));
app.use('/api/uploads/instrument_master', exprees.static(instrumentMasterUploadPath));

app.use('/uploads/company_master', exprees.static(companyMasterUploadPath));
app.use('/api/uploads/company_master', exprees.static(companyMasterUploadPath));

app.use('/uploads/products', exprees.static(productsUploadPath));
app.use('/api/uploads/products', exprees.static(productsUploadPath));

app.use('/uploads/invoice', exprees.static(invoiceUploadPath));
app.use('/api/uploads/invoice', exprees.static(invoiceUploadPath));


// Universal Case-Insensitive Static File Fallback
const { resolveCaseInsensitiveFile } = require('./utils/pathHelper');
const serveCaseInsensitiveUploads = (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    
    const rootBase = (process.env.USE_NAS === 'true') 
        ? (process.env.NAS_BASE_PATH || '/app/storage') 
        : (process.env.LOCAL_BASE_PATH ? (path.isAbsolute(process.env.LOCAL_BASE_PATH) ? process.env.LOCAL_BASE_PATH : path.join(process.cwd(), process.env.LOCAL_BASE_PATH)) : path.join(process.cwd(), 'uploads'));

    const resolved = resolveCaseInsensitiveFile(rootBase, req.path);
    if (resolved) {
        return res.sendFile(resolved);
    }
    next();
};

app.use('/uploads', serveCaseInsensitiveUploads);
app.use('/api/uploads', serveCaseInsensitiveUploads);

// Generic Fallback for other uploads (like Quotation PDFs in local folder)
app.use('/uploads', exprees.static('uploads'));
app.use('/api/uploads', exprees.static('uploads'));

// Serve local infrastructure images from configured assets root
const ASSETS_ROOT = process.env.ASSETS_ROOT_PATH || 'D:/';
if (fs.existsSync(ASSETS_ROOT)) {
    app.use('/uploads/local', exprees.static(ASSETS_ROOT));
}

// Initialize WhatsApp client
initializeWhatsapp();

// Start daily 9 AM follow-up reminder cron
startFollowUpCron();

// Activate scheduled future salary increments daily at 12:01 AM IST
const cron = require('node-cron');
const { syncDueSalaryIncrements } = require('./controllers/employeeMasterController');
cron.schedule('0 1 0 * * *', () => {
    syncDueSalaryIncrements().catch(err => console.error('[SalaryIncrementCron] Error:', err.message));
}, { timezone: 'Asia/Kolkata' });

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server started on port ${PORT}`));
