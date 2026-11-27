const Quotation = require('../models/Quotation');
const Enquiry = require('../models/Enquiry');
const Counter = require('../models/Counter');

const getNextRefNo = async () => {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1; // 1-indexed (Jan=1, Apr=4)

    let startYear, endYear;
    // Indian Fiscal Year starts April 1st
    if (currentMonth < 4) {
        startYear = currentYear - 1;
        endYear = currentYear;
    } else {
        startYear = currentYear;
        endYear = currentYear + 1;
    }

    const fiscalYearStr = `${startYear}-${String(endYear).slice(-2)}`;
    const counterId = `quotation_${fiscalYearStr}`;

    const counter = await Counter.findByIdAndUpdate(
        counterId,
        { $inc: { seq: 1 } },
        { new: true, upsert: true }
    );

    const seq = String(counter.seq).padStart(4, '0');
    return `${fiscalYearStr} UL${seq}`;
};

const User = require('../models/User'); // Import User model

const resolveSenderAdmin = require('../utils/resolveSenderAdmin');

const createQuotation = async (req, res) => {
    try {
        const { 
            enquiryId, items, status, pdfPath, htmlContent, nextFollowUp, packaging, packagingGst, discount,
            partyName, contactPerson, email, phone, gstNumber, address
        } = req.body;

        if (!enquiryId) {
            return res.status(400).json({ msg: 'Enquiry ID is required' });
        }
        if (!items || !Array.isArray(items)) {
            return res.status(400).json({ msg: 'Items are required' });
        }

        const enquiry = await Enquiry.findById(enquiryId);
        if (!enquiry) {
            return res.status(404).json({ msg: 'Enquiry not found' });
        }

        // Keep original enquiry details untouched — only mark status as Processed
        enquiry.status = 'Processed';
        await enquiry.save();

        // --- Generate Reference Number (Check for Revisions) ---
        let refNo;
        const existingQuotes = await Quotation.find({ enquiry: enquiryId }).sort({ createdAt: 1 });
        
        if (existingQuotes.length > 0) {
            // It's a revision! Use the base ref from the first quotation
            const firstQuote = existingQuotes[0];
            // Split by '(' to get the base ref in case the first one somehow had a suffix
            const baseRef = firstQuote.refNo ? firstQuote.refNo.split('(')[0] : (await getNextRefNo());
            refNo = `${baseRef}(R${existingQuotes.length})`;

            // ── Mark all previous revisions as NOT latest ──────────────────────
            await Quotation.updateMany(
                { enquiry: enquiryId },
                { $set: { isLatest: false } }
            );
        } else {
            // First time quote for this enquiry
            refNo = await getNextRefNo();
        }

        const initialFollowUp = nextFollowUp 
            ? new Date(nextFollowUp) 
            : new Date(Date.now() + (2 * 24 * 60 * 60 * 1000));

        const { adminId: sentById, senderAdminName: sentBy } = await resolveSenderAdmin(req);

        const newQuotation = new Quotation({
            sentBy,
            ...(sentById ? { sentById } : {}),
            enquiry: enquiryId,
            refNo,
            partyName: partyName || '',
            contactPerson: contactPerson || '',
            email: email || '',
            phone: phone || '',
            address: address || '',
            gstNumber: gstNumber || '',
            items,
            status: status || 'Pending',
            pdfPath,
            htmlContent,
            nextFollowUp: initialFollowUp,
            firstFollowUpDate: initialFollowUp,
            followUps: [{
                remark: '-',
                nextFollowUpDate: initialFollowUp,
                addedBy: 'System',
                addedAt: new Date()
            }],
            isLatest: true,
            packaging: packaging || 0,
            packagingGst: packagingGst || 0,
            discount: discount || 0
        });

        const saved = await newQuotation.save();

        res.json(saved);
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const getQuotations = async (req, res) => {
    try {
        const page   = Math.max(1, parseInt(req.query.page)  || 1);
        const limit  = Math.min(100, parseInt(req.query.limit) || 20);
        const skip   = (page - 1) * limit;
        const search = (req.query.search || '').trim();
        // status param: single value e.g. 'Sent'  OR  comma-separated e.g. 'Done,Reject'
        const statusParam = (req.query.status || '').trim();

        // Build MongoDB filter
        const filter = {};
        if (statusParam) {
            const statuses = statusParam.split(',').map(s => s.trim()).filter(Boolean);
            filter.status = statuses.length === 1 ? statuses[0] : { $in: statuses };
        }
        if (search) {
            filter.$or = [
                { partyName: { $regex: search, $options: 'i' } },
                { refNo:     { $regex: search, $options: 'i' } },
                { mobile:    { $regex: search, $options: 'i' } },
                { sentBy:    { $regex: search, $options: 'i' } }
            ];
        }

        const [data, total] = await Promise.all([
            Quotation.find(filter)
                .populate('enquiry')
                .populate('items.product')
                .populate('sentById', 'name contactPersonName email')
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            Quotation.countDocuments(filter)
        ]);

        res.json({ data, total, page, totalPages: Math.ceil(total / limit) });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const updateQuotation = async (req, res) => {
    try {
        const { status, pdfPath, htmlContent, followUp, followUps, nextFollowUp } = req.body;
        const quotation = await Quotation.findById(req.params.id).populate('enquiry');

        if (!quotation) {
            return res.status(404).json({ msg: 'Quotation not found' });
        }

        if (nextFollowUp) quotation.nextFollowUp = nextFollowUp;
        if (status) quotation.status = status;
        if (pdfPath) quotation.pdfPath = pdfPath;
        if (htmlContent) quotation.htmlContent = htmlContent;

        if (followUp) {
            const { date, note } = followUp;
            if (date && note) {
                quotation.followUps.push({ date, note });
            }
        }
        if (followUps && Array.isArray(followUps)) {
            quotation.followUps = followUps;
        }

        const updated = await quotation.save();

        res.json(updated);
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

const deleteQuotation = async (req, res) => {
    try {
        const quotation = await Quotation.findById(req.params.id);
        if (!quotation) {
            return res.status(404).json({ msg: 'Quotation not found' });
        }
        await quotation.deleteOne();
        res.json({ msg: 'Quotation removed' });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
};

// POST /api/quotations/:id/follow-up
// Adds a new follow-up remark + next follow-up date to the quotation
const addFollowUp = async (req, res) => {
    try {
        const { remark, nextFollowUpDate, addedBy, newStatus } = req.body;

        if (!remark || !nextFollowUpDate) {
            return res.status(400).json({ msg: 'Remark and next follow-up date are required' });
        }

        const quotation = await Quotation.findById(req.params.id).populate('enquiry');
        if (!quotation) {
            return res.status(404).json({ msg: 'Quotation not found' });
        }

        // Prevent adding follow-up if already Done/Rejected
        if (quotation.status === 'Done' || quotation.status === 'Reject') {
            return res.status(400).json({ msg: 'Cannot add follow-up to a closed quotation' });
        }

        // Push new follow-up entry
        quotation.followUps.push({
            remark,
            nextFollowUpDate: new Date(nextFollowUpDate),
            addedBy: addedBy || 'Admin',
            addedAt: new Date()
        });

        // Update the nextFollowUp date on the quotation
        quotation.nextFollowUp = new Date(nextFollowUpDate);

        // Optionally update status if provided
        if (newStatus && ['Done', 'Reject', 'Sent', 'Pass'].includes(newStatus)) {
            quotation.status = newStatus;
        }

        const updated = await quotation.save();
        res.json(updated);
    } catch (err) {
        console.error('addFollowUp error:', err.message);
        res.status(500).send('Server Error');
    }
};


// ── My Quotations (Customer Portal Dashboard) ─────────────────────────────
const getMyQuotations = async (req, res) => {
    try {
        const userId = req.user?.id || req.user?._id;
        if (!userId) {
            return res.status(401).json({ success: false, msg: 'Authentication required' });
        }

        const user = await User.findById(userId).lean();
        if (!user) {
            return res.status(404).json({ success: false, msg: 'User not found' });
        }

        const rawPhone = user.phone || '';
        const cleanPhone = rawPhone.replace(/\D/g, '').slice(-10);
        const email = (user.email || '').trim().toLowerCase();

        // 1. Build matching criteria for Enquiry records
        const queryOr = [];
        if (cleanPhone && cleanPhone.length === 10) {
            queryOr.push(
                { phone: cleanPhone },
                { phone: '+91' + cleanPhone },
                { phone: '91' + cleanPhone },
                { phone: '0' + cleanPhone },
                { phone: { $regex: cleanPhone + '$' } }
            );
        }
        if (email && !email.includes('@noemail.com')) {
            queryOr.push({ email: { $regex: new RegExp('^' + email.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&') + '$', 'i') } });
        }

        if (queryOr.length === 0) {
            return res.json({
                success: true,
                data: [],
                total: 0,
                page: 1,
                totalPages: 0,
                pendingCount: 0,
                completedCount: 0
            });
        }

        const matchingEnquiries = await Enquiry.find({ $or: queryOr }).select('_id phone email companyName contactPersonName Name address gstNumber').lean();
        const enquiryIds = matchingEnquiries.map(e => e._id);

        if (enquiryIds.length === 0) {
            return res.json({
                success: true,
                data: [],
                total: 0,
                page: 1,
                totalPages: 0,
                pendingCount: 0,
                completedCount: 0
            });
        }

        const tab = (req.query.tab || 'pending').toLowerCase(); // 'pending' | 'completed'
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 10));
        const skip = (page - 1) * limit;
        const search = (req.query.search || '').trim();

        // Criteria:
        // Tab 1 ('pending'): Active/Pending quotations (NOT Done, NOT Reject)
        // Tab 2 ('completed'): Done or Reject
        const pendingCondition = { status: { $nin: ['Done', 'Reject'] } };
        const completedCondition = { status: { $in: ['Done', 'Reject'] } };

        const activeStatusCondition = tab === 'completed' ? completedCondition : pendingCondition;

        const baseFilter = {
            enquiry: { $in: enquiryIds },
            ...activeStatusCondition
        };

        if (search) {
            baseFilter.$or = [
                { refNo: { $regex: search, $options: 'i' } },
                { status: { $regex: search, $options: 'i' } }
            ];
        }

        const [data, total, pendingCount, completedCount] = await Promise.all([
            Quotation.find(baseFilter)
                .populate('enquiry', 'Name companyName contactPersonName phone email address gstNumber')
                .populate('items.product', 'title name price images model')
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .lean(),
            Quotation.countDocuments(baseFilter),
            Quotation.countDocuments({ enquiry: { $in: enquiryIds }, ...pendingCondition }),
            Quotation.countDocuments({ enquiry: { $in: enquiryIds }, ...completedCondition })
        ]);

        res.json({
            success: true,
            data,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit) || 1,
            pendingCount,
            completedCount
        });
    } catch (err) {
        console.error('[getMyQuotations error]:', err);
        res.status(500).json({ success: false, msg: 'Server error retrieving quotations' });
    }
};

module.exports = { getMyQuotations, createQuotation, getQuotations, updateQuotation, deleteQuotation, addFollowUp };

