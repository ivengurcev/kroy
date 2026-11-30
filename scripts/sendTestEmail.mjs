import { EmailDeliveryError, sendEmail } from '../server/notifications/email.mjs';

const [to, ...extra] = process.argv.slice(2);
if (!to || extra.length || !/^[^\s@<>,;]+@[^\s@<>,;]+$/.test(to)) {
    console.error('Usage: bun run mail:test <email>');
    process.exitCode = 1;
} else {
    try {
        await sendEmail({
            to,
            subject: 'Oysite SMTP test',
            text: 'This is a test email from Oysite.',
        });
        console.log('SMTP accepted the test email.');
    } catch (error) {
        console.error(error instanceof EmailDeliveryError ? error.message : 'Test email failed');
        process.exitCode = 1;
    }
}
