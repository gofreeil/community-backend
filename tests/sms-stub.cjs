// לבדיקות בלבד (push.e2e.cjs): שום SMS לא יוצא. כל שליחה לספק נכתבת לקובץ SMS_STUB
const real = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!/sms-gate\.app|traccar\.org|twilio\.com/.test(String(url))) return real(url, init);
  require('fs').appendFileSync(process.env.SMS_STUB, String(init?.body).replace(/\n/g, ' ') + '\n');
  return new Response('{}', { status: 200 });
};
