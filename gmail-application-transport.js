import {randomUUID} from 'node:crypto';

const api = 'https://gmail.googleapis.com/gmail/v1/users/me/';
const scopes = 'Provide a preauthorized Gmail mailbox with gmail.send and gmail.readonly permissions.';

export function gmailApplicationTransport(env = process.env, request = fetch) {
  if (!env.APPLYPILOT_GMAIL_OWNER_ID) throw Error('Set APPLYPILOT_GMAIL_OWNER_ID for the local mailbox owner.');
  let token = env.APPLYPILOT_GMAIL_ACCESS_TOKEN;
  async function call(path, options = {}) {
    if (!token) {
      const {APPLYPILOT_GMAIL_REFRESH_TOKEN:refresh_token, APPLYPILOT_GMAIL_CLIENT_ID:client_id,
        APPLYPILOT_GMAIL_CLIENT_SECRET:client_secret} = env;
      if (!refresh_token || !client_id || !client_secret) throw Error(scopes);
      const response = await request('https://oauth2.googleapis.com/token', {method:'POST', redirect:'error',
        body:new URLSearchParams({grant_type:'refresh_token',refresh_token,client_id,client_secret}), signal:AbortSignal.timeout(15000)});
      if (!response.ok) throw Error(scopes);
      token = (await response.json()).access_token;
      if (!token) throw Error(scopes);
    }
    const response = await request(api + path, {...options, redirect:'error', signal:AbortSignal.timeout(20000),
      headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json'}});
    if (!response.ok) throw Error('Gmail returned HTTP ' + response.status + '. Check the authorized mailbox and permissions.');
    return response.json();
  }
  return {
    ownerId:env.APPLYPILOT_GMAIL_OWNER_ID,
    mailbox:async () => (await call('profile')).emailAddress,
    send:raw => call('messages/send', {method:'POST',body:JSON.stringify({raw})}),
    async sent(attempt) {
      const q = new URLSearchParams({q:'in:sent rfc822msgid:' + attempt.message_id,labelIds:'SENT'});
      const list = await call('messages?' + q);
      for (const {id} of list.messages || []) {
        const msg = await call('messages/' + encodeURIComponent(id) + '?format=metadata');
        const exactAddress = value => {
          const parts=value.match(/^\s*(?:[^<>,;]*<([^<>,;\s]+)>|([^<>,;\s]+))\s*$/);
          return (parts?.[1] || parts?.[2] || '').toLowerCase();
        };
        if (msg.labelIds?.includes('SENT') && header(msg.payload,'Message-ID') === attempt.message_id
          && !header(msg.payload,'Cc') && !header(msg.payload,'Bcc')
          && exactAddress(header(msg.payload,'From')) === attempt.sender && exactAddress(header(msg.payload,'To')) === attempt.recipient) return msg;
      }
      return null;
    },
    async bounce(attempt, id) {
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw Error('Choose the Gmail message ID of the delivery failure.');
      const msg = await call('messages/' + id + '?format=full');
      if (!matchesBounce(msg, attempt)) throw Error('That message does not establish permanent delivery failure for this exact application.');
      return msg;
    }
  };
}

function header(part,name) {
  return part?.headers?.find(row => row.name?.toLowerCase() === name.toLowerCase())?.value || '';
}
export function matchesBounce(message, attempt) {
  const root = message.payload;
  if (message.labelIds?.includes('SENT') || root?.mimeType?.toLowerCase() !== 'multipart/report'
    || !/report-type\s*=\s*"?delivery-status\b/i.test(header(root,'content-type'))) return false;
  let exactId = false, failedRecipient = false;
  function inspect(part) {
    const mime = part.mimeType?.toLowerCase();
    const body = Buffer.from(part.body?.data || '', 'base64url').toString('utf8');
    if (['message/rfc822','text/rfc822-headers','message/delivery-status'].includes(mime)) {
      const headers = mime === 'message/rfc822' ? body.split(/\r?\n\r?\n/, 1)[0] : body;
      const ids = [...headers.matchAll(/^(?:original-)?message-id:\s*(<[^<>\s]+>)[ \t]*\r?$/gim)].map(m => m[1]);
      if (ids.includes(attempt.message_id) || header(part,'Message-ID') === attempt.message_id
        || mime === 'message/rfc822' && part.parts?.some(p => header(p,'Message-ID') === attempt.message_id)) exactId = true;
    }
    if (mime === 'message/delivery-status') {
      for (const block of body.split(/\r?\n\r?\n/)) {
        const addr = block.match(/^Final-Recipient:[ \t]*rfc822;[ \t]*([^\s<>]+)[ \t]*\r?$/im)?.[1]?.toLowerCase();
        if (addr === attempt.recipient && /^Action:[ \t]*failed[ \t]*\r?$/im.test(block) && /^Status:[ \t]*5\.\d+\.\d+[ \t]*\r?$/im.test(block)) failedRecipient = true;
      }
    }
    for (const child of part.parts || []) inspect(child);
  }
  inspect(root);
  return exactId && failedRecipient;
}

function b64Lines(bytes) {
  return bytes.toString('base64').match(/.{1,76}/g)?.join('\r\n') || '';
}
export function applicationMime(preview, pdf, messageId) {
  const boundary = 'applypilot-' + randomUUID();
  // Fold UTF-8 encoded words without splitting a Unicode code point.
  let chunk = '', size = 0;
  const words = [];
  for (const char of preview.subject) {
    if (size + Buffer.byteLength(char) > 42) {
      words.push(chunk); chunk = ''; size = 0;
    }
    chunk += char; size += Buffer.byteLength(char);
  }
  words.push(chunk);
  const subject = words.map(s => '=?UTF-8?B?' + Buffer.from(s).toString('base64') + '?=').join('\r\n ');
  const lines = ['From: ' + preview.sender,'To: ' + preview.recipient,'Subject: ' + subject,
    'Date: ' + new Date().toUTCString(),'Message-ID: ' + messageId,'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="' + boundary + '"','','--' + boundary,
    'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',b64Lines(Buffer.from(preview.body)),
    '--' + boundary,'Content-Type: application/pdf; name="resume.pdf"','Content-Disposition: attachment; filename="resume.pdf"',
    'Content-Transfer-Encoding: base64','',b64Lines(pdf),'--' + boundary + '--',''];
  return Buffer.from(lines.join('\r\n')).toString('base64url');
}
