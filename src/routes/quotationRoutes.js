const express = require('express');
const router = express.Router();
const quotationController = require('../controllers/quotationController');
const { sendFollowUpReminders } = require('../cron/followUpCron');
const auth = require('../middlewares/auth');
const authOptional = require('../middlewares/authOptional');

router.post('/', authOptional, quotationController.createQuotation);

// Dashboard fast-stats: counts only, no full documents
router.get('/stats', async (req, res) => {
    try {
        const Quotation = require('../models/Quotation');
        const [total, done, rejected] = await Promise.all([
            Quotation.countDocuments(),
            Quotation.countDocuments({ status: 'Done' }),
            Quotation.countDocuments({ status: 'Reject' })
        ]);
        res.json({ success: true, total, done, rejected });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// Customer Portal: Get quotations sent to the logged-in customer (with pagination & 2 tabs: Pending vs Done/Reject)
router.get('/my', auth, quotationController.getMyQuotations);

router.get('/', quotationController.getQuotations);
router.get('/test-followup-cron', async (req, res) => {
    try {
        await sendFollowUpReminders();
        res.json({ msg: 'Follow-up check executed successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
router.put('/:id', quotationController.updateQuotation);
router.delete('/:id', quotationController.deleteQuotation);
router.post('/:id/follow-up', quotationController.addFollowUp);

module.exports = router;
