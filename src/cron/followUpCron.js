/**
 * followUpCron.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Daily cron job — runs every morning at 9:00 AM
 * Finds all active quotations (status != Done/Reject) where nextFollowUp = TODAY
 * Sends a personalized WhatsApp reminder to each user who has enquiry read permission
 * Uses a 5–8 second random delay between each message to prevent WhatsApp ban.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const cron = require('node-cron');
const Quotation = require('../models/Quotation');
const User = require('../models/User');
const { sendWhatsapp } = require('../utils/whatsappService');
const { isAutoWhatsappEnabled } = require('../utils/autoWhatsappSettings');

// Random delay helper: waits between minMs and maxMs milliseconds
const randomDelay = (minMs = 5000, maxMs = 8000) => {
    const ms = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
    return new Promise(resolve => setTimeout(resolve, ms));
};

// Format a date as DD/MM/YYYY
const fmtDate = (d) => {
    if (!d) return 'N/A';
    return new Date(d).toLocaleDateString('en-GB');
};

const sendBulkOverdueReminders = async () => {
    try {
        if (!(await isAutoWhatsappEnabled('followUpCron'))) {
            console.log('[FollowUpCron] ⏸️ Automatic WhatsApp (followUpCron) disabled in settings. Skipping bulk overdue reminders.');
            return;
        }
        console.log('[FollowUpCron] 🕘 Running daily bulk overdue check...');
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);

        // Find overdue enquiries (strictly before today)
        const Enquiry = require('../models/Enquiry');
        const overdueEnquiriesCount = await Enquiry.countDocuments({
            status: { $nin: ['Done', 'Reject', 'done', 'reject'] },
            nextFollowUp: { $lt: todayStart }
        });

        if (overdueEnquiriesCount >= 10) {
            console.log(`[FollowUpCron] 📋 Found ${overdueEnquiriesCount} overdue enquiries. Sending bulk reminder.`);
            
            const allUsers = await User.find({});
            const targetUsers = allUsers.filter(u => {
                if (u.isSuperAdmin) return true;
                const perms = u.permissions || {};
                return (
                    perms?.enquiries?.read === true ||
                    perms?.incomingEnquiries?.read === true ||
                    perms?.outboundQuotations?.read === true ||
                    perms?.processedHistory?.read === true || perms?.invoiceReport?.read === true || perms?.otherServices?.read === true
                );
            }).filter(u => u.phone);

            if (targetUsers.length === 0) {
                console.log('[FollowUpCron] ⚠️ No users found for bulk overdue reminder.');
                return;
            }

            for (const user of targetUsers) {
                const userName = user.name || user.contactPersonName || 'Team';
                const message = `*Action Required: Pending Enquiries Reminder* ⚠️\n\n` +
                                `Hello *${userName}*,\n\n` +
                                `You currently have *${overdueEnquiriesCount}* enquiries that are overdue for a follow-up.\n\n` +
                                `Please log in and update their statuses by doing one of the following:\n` +
                                `📅 Adding a *Next Follow-up Date*\n` +
                                `✅ Marking them as *Successful*\n` +
                                `❌ Marking them as *Rejected*\n\n` +
                                `View your pending enquiries in the dashboard.\n\n` +
                                `Thank you!`;
                try {
                    await sendWhatsapp(user.phone, message);
                    console.log(`[FollowUpCron] ✅ Bulk reminder sent to ${userName} (${user.phone})`);
                } catch (err) {
                    console.error(`[FollowUpCron] ❌ Failed to send bulk reminder to ${userName} (${user.phone}): ${err.message}`);
                }
            }
        } else {
            console.log(`[FollowUpCron] ✅ Overdue enquiries count (${overdueEnquiriesCount}) is less than 10. No bulk reminder sent.`);
        }
    } catch (err) {
        console.error('[FollowUpCron] ❌ Error in bulk overdue cron:', err.message);
    }
};

const sendFollowUpReminders = async () => {
    try {
        console.log('[FollowUpCron] 🕘 Running daily follow-up check...');

        // ─── 0. AUTO-BACKFILL MISSING nextFollowUp IN DATABASE ────────────────
        // For any Quotation missing nextFollowUp, compute createdAt + 2 days and save to DB
        const missingQuoteFollowUps = await Quotation.find({
            $or: [
                { nextFollowUp: { $exists: false } },
                { nextFollowUp: null }
            ],
            status: { $nin: ['Done', 'Reject', 'done', 'reject'] }
        });

        for (const q of missingQuoteFollowUps) {
            const baseDate = q.createdAt ? new Date(q.createdAt) : new Date();
            const computedFollowUp = new Date(baseDate.getTime() + (2 * 24 * 60 * 60 * 1000));
            q.firstFollowUpDate = q.firstFollowUpDate || computedFollowUp;
            q.nextFollowUp = computedFollowUp;
            if (q.isLatest === undefined) q.isLatest = true;
            if (!q.followUps || q.followUps.length === 0) {
                q.followUps = [{
                    remark: '-',
                    nextFollowUpDate: computedFollowUp,
                    addedBy: 'System',
                    addedAt: new Date()
                }];
            }
            await q.save();
        }

        // For any WhatsApp Enquiry missing nextFollowUp, compute createdAt + 2 days and save to DB
        const Enquiry = require('../models/Enquiry');
        const missingEnqFollowUps = await Enquiry.find({
            type: 'whatsapp',
            $or: [
                { nextFollowUp: { $exists: false } },
                { nextFollowUp: null }
            ],
            status: { $nin: ['Done', 'Reject', 'done', 'reject'] }
        });

        for (const e of missingEnqFollowUps) {
            const baseDate = e.createdAt ? new Date(e.createdAt) : new Date();
            const computedFollowUp = new Date(baseDate.getTime() + (2 * 24 * 60 * 60 * 1000));
            e.firstFollowUpDate = e.firstFollowUpDate || computedFollowUp;
            e.nextFollowUp = computedFollowUp;
            if (!e.followUps || e.followUps.length === 0) {
                e.followUps = [{
                    remark: '-',
                    nextFollowUpDate: computedFollowUp,
                    addedBy: 'System',
                    addedAt: new Date()
                }];
            }
            await e.save();
        }

        // ─── PAYMENT REMINDER INVOICES INITIALIZATION (7-day default) ───
        const ScheduleMaster = require('../models/ScheduleMaster');
        const missingInvoiceFollowUps = await ScheduleMaster.find({
            invoiceStatus: { $in: ['Proforma', 'Final'] },
            $or: [
                { nextFollowUp: { $exists: false } },
                { nextFollowUp: null }
            ],
            closedDate: null
        });

        for (const s of missingInvoiceFollowUps) {
            const baseDate = s.invoiceLockedAt || (s.invoiceDetails && s.invoiceDetails.generatedAt) || s.createdAt || new Date();
            const computedFollowUp = new Date(new Date(baseDate).getTime() + (7 * 24 * 60 * 60 * 1000));
            s.firstFollowUpDate = s.firstFollowUpDate || computedFollowUp;
            s.nextFollowUp = computedFollowUp;
            if (!s.followUps || s.followUps.length === 0) {
                s.followUps = [{
                    remark: 'Invoice generated - 7 days follow-up scheduled',
                    nextFollowUpDate: computedFollowUp,
                    addedBy: 'System',
                    addedAt: new Date()
                }];
            }
            await s.save();
        }

        // ─── 1. BUILD DATE BOUNDARY (EXACTLY TODAY) ─────────────────────
        if (!(await isAutoWhatsappEnabled('followUpCron'))) {
            console.log('[FollowUpCron] ⏸️ Automatic WhatsApp (followUpCron) disabled in settings. Skipping daily follow-up reminders.');
            return;
        }
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);

        const todayEnd = new Date();
        todayEnd.setHours(23, 59, 59, 999);

        // Find all open quotations where nextFollowUp is EXACTLY today AND is latest revision
        const dueQuotations = await Quotation.find({
            status: { $nin: ['Done', 'Reject', 'done', 'reject'] },
            isLatest: { $ne: false },  // Include true and documents where isLatest was not explicitly set to false
            nextFollowUp: { $gte: todayStart, $lte: todayEnd }
        }).populate('enquiry');

        // Find all open whatsapp enquiries where nextFollowUp is EXACTLY today
        const dueEnquiries = await Enquiry.find({
            type: 'whatsapp',
            status: { $nin: ['Done', 'Reject', 'done', 'reject'] },
            nextFollowUp: { $gte: todayStart, $lte: todayEnd }
        });

        // Find all open payment reminder invoices where nextFollowUp is EXACTLY today
        const dueInvoiceEntries = await ScheduleMaster.find({
            invoiceStatus: { $in: ['Proforma', 'Final'] },
            closedDate: null,
            nextFollowUp: { $gte: todayStart, $lte: todayEnd }
        }).populate('client site');

        // Group invoice entries by invoiceId
        const invoiceGroupMap = {};
        dueInvoiceEntries.forEach(entry => {
            const invId = entry.finalInvoiceId || entry.proformaInvoiceId || entry.invoiceDetails?.invoiceId || String(entry._id);
            if (!invoiceGroupMap[invId]) {
                invoiceGroupMap[invId] = {
                    invoiceId: invId,
                    isTaxInvoice: Boolean(entry.finalInvoiceId || entry.finalInvoicePdf || entry.invoiceStatus === 'Final'),
                    client: entry.client,
                    invoiceDetails: entry.invoiceDetails,
                    followUps: entry.followUps || [],
                    createdAt: entry.invoiceLockedAt || entry.createdAt,
                    entries: []
                };
            }
            invoiceGroupMap[invId].entries.push(entry);
        });
        const dueInvoices = Object.values(invoiceGroupMap);

        if (dueQuotations.length === 0 && dueEnquiries.length === 0 && dueInvoices.length === 0) {
            console.log('[FollowUpCron] ✅ No follow-ups due today.');
            return;
        }

        console.log(`[FollowUpCron] 📋 Found ${dueQuotations.length} quotation(s) and ${dueEnquiries.length} WhatsApp log(s) due for follow-up today.`);

        // Find all users who have enquiry read permission (or are superAdmin / admin)
        const allUsers = await User.find({});
        const targetUsers = allUsers.filter(u => {
            if (u.isSuperAdmin) return true;
            const perms = u.permissions || {};
            
            // Send ONLY to admins who have at least one of the Enquiry tabs READ permission
            return (
                perms?.enquiries?.read === true ||
                perms?.incomingEnquiries?.read === true ||
                perms?.outboundQuotations?.read === true ||
                perms?.processedHistory?.read === true
            );
        }).filter(u => u.phone); // Only include users with a phone number

        if (targetUsers.length === 0) {
            console.log('[FollowUpCron] ⚠️ No users with enquiry permission and phone found. Skipping.');
            return;
        }

        console.log(`[FollowUpCron] 👥 Will notify ${targetUsers.length} user(s).`);

        const allDueItems = [
            ...dueQuotations.map(q => ({ type: 'Quotation', data: q })),
            ...dueEnquiries.map(e => ({ type: 'WhatsApp Log', data: e })),
            ...dueInvoices.map(inv => ({ type: 'Payment Reminder', data: inv }))
        ];

        // For each due item, send WhatsApp to each target user
        for (const item of allDueItems) {
            const isInvoice = item.type === 'Payment Reminder';
            const isQuote = item.type === 'Quotation';
            const doc = item.data;

            const clientName = isInvoice
                ? (doc.client?.clientName || 'Valued Client')
                : isQuote 
                ? (doc.enquiry?.companyName || doc.enquiry?.Name || 'Unknown Client')
                : (doc.companyName || doc.Name || 'Unknown Client');

            const refNo = isQuote ? (doc.refNo || 'N/A') : `N/A`;
            const grandTotal = isQuote ? (doc.grandTotal ? `₹${Number(doc.grandTotal).toLocaleString('en-IN')}` : 'N/A') : 'N/A';
            const lastFollowUp = doc.followUps?.length > 0
                ? doc.followUps[doc.followUps.length - 1]
                : null;
            const lastRemark = lastFollowUp ? lastFollowUp.remark : '(No previous remark — first follow-up)';
            const followUpCount = doc.followUps?.length || 0;

            console.log(`[FollowUpCron] 📨 Sending reminders for ${item.type} (${clientName})`);

            for (const user of targetUsers) {
                const userName = user.name || user.contactPersonName || 'Team';

                if (isInvoice) {
                    const invNo = doc.invoiceId || 'N/A';
                    const invTypeLabel = doc.isTaxInvoice ? 'Tax Invoice' : 'Proforma Invoice';
                    const totalAmt = doc.entries.reduce((acc, e) => acc + (Number(e.amount) || Number(e.paymentAmount) || 0), 0);
                    const billDate = doc.createdAt ? new Date(doc.createdAt).toLocaleDateString('en-GB') : 'N/A';

                    let message = `📋 *PAYMENT REMINDER FOLLOW-UP DUE*\n` +
                                  `Hi *${userName}*, you have an invoice payment follow-up due today!\n\n` +
                                  `🏢 *Client:* ${clientName}\n` +
                                  `🧾 *Invoice No:* ${invNo} (${invTypeLabel})\n` +
                                  `💰 *Amount Due:* ₹${Number(totalAmt).toLocaleString('en-IN')}\n` +
                                  `📅 *Bill Date:* ${billDate}\n` +
                                  `🔁 *Follow-ups Done:* ${followUpCount}\n` +
                                  `💬 *Last Remark:* ${lastRemark}\n` +
                                  `📅 *Today's Date:* ${fmtDate(new Date())}\n\n` +
                                  `Please open the app → Invoices → Payment Reminder to log your follow-up remark.`;

                    try {
                        await sendWhatsapp(user.phone, message);
                        console.log(`[FollowUpCron] ✅ Sent to ${userName} (${user.phone})`);
                    } catch (err) {
                        console.error(`[FollowUpCron] ❌ Failed to send to ${userName} (${user.phone}): ${err.message}`);
                    }
                    await randomDelay(5000, 8000);
                    continue;
                }

                let message = `📋 *FOLLOW-UP REMINDER*\n` +
                              `Hi *${userName}*, you have a ${item.type} follow-up due today!\n\n` +
                              `🏢 *Client:* ${clientName}\n`;
                
                if (isQuote) {
                    message += `📄 *Ref No:* ${refNo}\n` +
                               `💰 *Quote Value:* ${grandTotal}\n`;
                }

                message += `📊 *Status:* ${doc.status}\n` +
                           `🔁 *Follow-ups Done:* ${followUpCount}\n` +
                           `💬 *Last Remark:* ${lastRemark}\n\n` +
                           `📅 *Today's Date:* ${fmtDate(new Date())}\n\n`;

                if (isQuote) {
                    message += `Please open the app → Enquiries → Outbound Quotations to add your follow-up remark.`;
                } else {
                    message += `Please open the app → Enquiries → WhatsApp Logs to add your follow-up remark.`;
                }

                try {
                    await sendWhatsapp(user.phone, message);
                    console.log(`[FollowUpCron] ✅ Sent to ${userName} (${user.phone})`);
                } catch (err) {
                    console.error(`[FollowUpCron] ❌ Failed to send to ${userName} (${user.phone}): ${err.message}`);
                }

                // ─── ANTI-BAN DELAY: 5–8 seconds between each message ───
                await randomDelay(5000, 8000);
            }

            console.log(`[FollowUpCron] ✔️ Done notifying for ${item.type} (${clientName})`);
        }

        console.log('[FollowUpCron] 🎉 All follow-up reminders sent.');
    } catch (err) {
        console.error('[FollowUpCron] ❌ Error in follow-up cron:', err.message);
    }
};

/**
 * Starts the daily 11:02 PM follow-up cron job.
 * Call this once during server startup.
 */
const startFollowUpCron = () => {
    // Runs every day at 11:02 PM IST (cron: minute=2, hour=12)
    cron.schedule('2 11 * * *', () => {
        console.log('[FollowUpCron] ⏰ Cron triggered at 11:02 PM');
        sendFollowUpReminders();
    }, {
        timezone: 'Asia/Kolkata'
    });

    // Bulk Overdue Reminders every day at 12:00 PM IST (cron: minute=0, hour=12)
    cron.schedule('0 12 * * *', () => {
        console.log('[FollowUpCron] ⏰ Bulk Overdue Cron triggered at 12:00 PM');
        sendBulkOverdueReminders();
    }, {
        timezone: 'Asia/Kolkata'
    });

    console.log('[FollowUpCron] 🟢 Follow-up cron scheduled — daily at 12:02 PM IST');
    console.log('[FollowUpCron] 🟢 Bulk Overdue cron scheduled — daily at 12:00 PM IST');
};

module.exports = { startFollowUpCron, sendFollowUpReminders };
