# Employer email applications

The local worker can email the applicant’s saved PDF when an employer explicitly asks candidates to apply by email. Each message uses one approved address. The worker checks the connected Gmail account against the saved profile, the posting and its instructions, the approved PDF, other application attempts and the active campaign limit before sending. The vacancy must already exist in ApplyPilot with a publicly sourced employer description checked in the last 24 hours.

## Connect a mailbox

Use Node 24 or later with the same local database, uploads and environment as the worker. Configure the applicant's ApplyPilot **user ID** in `APPLYPILOT_GMAIL_OWNER_ID`. Supply a previously authorized Google OAuth grant for this Gmail account with the `gmail.readonly` and `gmail.send` scopes. Put `APPLYPILOT_GMAIL_CLIENT_ID`, `APPLYPILOT_GMAIL_CLIENT_SECRET` and `APPLYPILOT_GMAIL_REFRESH_TOKEN` in the worker’s private environment or use a current `APPLYPILOT_GMAIL_ACCESS_TOKEN` for a short session. The ChatGPT Gmail connection and ApplyPilot’s optional Resend owner notifications are separate from these local credentials.

## Approve a job

Open the live posting and verify it explicitly accepts résumé applications at the stated address. Save a local JSON file like this, substituting the actual posting URL, exact address and exact quotation. If the posting specifies a subject or asks for particular information, set the optional `subject` and `body` fields to the complete, truthful message.

```json
{
  "sourceUrl": "https://careers.example.org/jobs/platform-engineer",
  "recipient": "careers@example.org",
  "instruction": "Send your resume to careers@example.org to apply."
}
```

Run preview, read the entire message, and verify that the saved PDF matches the displayed SHA-256. Use the full preview digest to authorize the worker. The digest binds the job, source, message, applicant, recipient and PDF.

```sh
node employer-email.js preview OWNER_ID JOB_ID instructions.json
node employer-email.js approve OWNER_ID JOB_ID instructions.json APPROVAL_DIGEST
node employer-email.js status OWNER_ID JOB_ID
node employer-email.js withdraw OWNER_ID JOB_ID
```

The worker checks approved jobs every 30 seconds during an active automatic campaign for that profile. A stopped campaign parks approved messages. An approval expires after 24 hours. A changed PDF, missing consent, mismatched account or stale posting holds the job for review. The status command shows the reason. After correcting it, run preview and approve again. Withdrawal before the worker reserves the message releases that approval.

## Check receipts and delivery failures

The worker commits a single shared campaign slot before contacting Gmail. A timeout, interrupted process, delivery failure or permanently bounced message keeps that slot occupied. Gmail acceptance records **sent, employer acknowledgment pending** and a link to the sent message. To recover a missing provider response, search the original mailbox’s Sent folder using the reserved Message-ID:

```sh
node employer-email.js reconcile OWNER_ID JOB_ID
```

To record a permanent bounce, supply the Gmail message ID of the delivery-status report. Reconciliation requires its failed recipient and the original Message-ID to match the reserved application.

```sh
node employer-email.js reconcile OWNER_ID JOB_ID BOUNCE_GMAIL_MESSAGE_ID
```

An unrecognized bounce format or a missing Sent result leaves the attempt held for review. Neither reconciliation command sends email. When work changes channels, use one shared SQLite database across the worker and helper.
