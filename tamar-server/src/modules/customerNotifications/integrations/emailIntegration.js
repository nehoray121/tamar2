import smtp from './smtpTransport.cjs';

export async function sendEmail(message, delivery) {
    return smtp.sendSmtpEmail(message, delivery);
}
