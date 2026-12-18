import { useEffect, useState } from 'react';
import { audienceLine, sentLine, type Audience, type SendRecord } from '../../lib/announce';
import { supabase } from '../../lib/supabase';

// "Email this announcement to the members?" (AJ, 2026-12-18). Opens right
// after a new homepage slide is saved, or from a slide's "Email members"
// button while it shows on the homepage and hasn't been emailed. Nothing goes
// out until Send is pressed and confirmed; each slide goes out once. The
// `announce` edge function does the work (Resend Broadcasts: free, and not
// counted against the 100 emails a day).

type Preview = {
  subject: string;
  html: string;
  recipients: Audience;
  problem: string | null;
  sent: SendRecord | null;
  key: 'set' | 'missing';
};

// The function's own words when it refuses, else a general line.
async function functionError(error: unknown, fallback: string): Promise<string> {
  try {
    const ctx = (error as { context?: Response } | null)?.context;
    if (ctx) return String(((await ctx.json()) as { error?: string }).error ?? fallback);
  } catch {
    /* fall through */
  }
  return fallback;
}

export default function AnnouncePrompt({
  spotlightId,
  isNew,
  onClose,
  onSent,
}: {
  spotlightId: string;
  isNew: boolean;
  onClose: () => void;
  onSent: () => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<'test' | 'send' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sent, setSent] = useState<SendRecord | null>(null);

  async function load() {
    setLoadErr(null);
    const { data, error } = await supabase.functions.invoke('announce', { body: { action: 'preview', spotlight_id: spotlightId } });
    if (error || !data) {
      setLoadErr(await functionError(error, "The email preview didn't load. Nothing was sent."));
      return;
    }
    setPreview(data as Preview);
    setSent((data as Preview).sent);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotlightId]);

  async function sendTest() {
    setBusy('test');
    setErr(null);
    setNotice(null);
    const { data, error } = await supabase.functions.invoke('announce', { body: { action: 'test', spotlight_id: spotlightId } });
    setBusy(null);
    if (error || !data) {
      setErr(await functionError(error, "The test didn't go out. Try again in a minute."));
      return;
    }
    setNotice(`Test sent to ${(data as { sent_to: string }).sent_to}. It can take a minute to arrive.`);
  }

  async function send() {
    setBusy('send');
    setErr(null);
    setNotice(null);
    const { data, error } = await supabase.functions.invoke('announce', { body: { action: 'send', spotlight_id: spotlightId } });
    setBusy(null);
    setConfirming(false);
    if (error || !data) {
      setErr(await functionError(error, "The email didn't go out. Nothing was sent; try again in a minute."));
      return;
    }
    const d = data as { sent: SendRecord; unsubscribed: number };
    setSent(d.sent);
    setNotice(d.unsubscribed > 0 ? `${d.unsubscribed} ${d.unsubscribed === 1 ? 'member had' : 'members had'} unsubscribed from announcements earlier and didn't get it.` : null);
    onSent();
  }

  const total = preview?.recipients.total ?? 0;
  const blocked = !!preview?.problem || total === 0;

  return (
    <section
      aria-label="Email this announcement"
      className="mb-4 rounded-2xl border-2 border-brand-gold/60 bg-[#FFFBEF] p-5 grid gap-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <b className="font-disp uppercase text-[19px]">
          {sent ? 'Announcement emailed' : isNew ? 'Saved. Email this announcement to the members?' : 'Email this announcement to the members?'}
        </b>
        <button type="button" onClick={onClose} className="text-muted font-semibold text-[13px] hover:text-ink">
          {sent ? 'Close' : 'Not now'}
        </button>
      </div>

      {loadErr && (
        <p className="text-brand-redink font-semibold text-[14px]" role="alert">
          {loadErr}{' '}
          <button type="button" onClick={load} className="underline">
            Try again
          </button>
        </p>
      )}
      {!preview && !loadErr && <p className="text-muted text-[14px]">Loading the email…</p>}

      {preview && (
        <>
          {sent ? (
            <p className="text-[15px] font-semibold text-[#0E7A4A]" role="status">
              {sentLine(sent)}.
            </p>
          ) : preview.problem ? (
            <p className="text-[14.5px]">{preview.problem} Nothing was sent.</p>
          ) : (
            <p className="text-[14.5px]">{audienceLine(preview.recipients)}</p>
          )}
          <p className="text-[13.5px] text-muted">
            <b className="text-ink">Subject:</b> {preview.subject}
          </p>
          <iframe
            title="The email as members will see it"
            srcDoc={preview.html}
            sandbox=""
            className="w-full h-[460px] rounded-xl border border-line bg-white"
          />
          {!sent && !blocked && (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={sendTest} disabled={busy !== null} className="btn-outline !py-2 !px-4 text-[13px] disabled:opacity-60">
                {busy === 'test' ? 'Sending the test…' : 'Send me a test first'}
              </button>
              {confirming ? (
                <>
                  <span className="text-[14px] font-semibold">Send to {total} members now? This can't be undone.</span>
                  <button type="button" onClick={send} disabled={busy !== null} className="btn-gold !py-2 !px-4 text-[13px] disabled:opacity-60">
                    {busy === 'send' ? 'Sending…' : `Yes, send to ${total}`}
                  </button>
                  <button type="button" onClick={() => setConfirming(false)} disabled={busy !== null} className="text-muted font-semibold text-[13px] hover:text-ink">
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setConfirming(true)} disabled={busy !== null} className="btn-gold !py-2 !px-4 text-[13px] disabled:opacity-60">
                  Send to {total} members
                </button>
              )}
            </div>
          )}
          {busy === 'send' && (
            <p className="text-[13.5px] text-muted" role="status">
              Sending. The first one can take up to a minute while the member list is copied to the email service.
            </p>
          )}
          {notice && (
            <p className="text-[14px]" role="status">
              {notice}
            </p>
          )}
          {err && (
            <p className="text-brand-redink font-semibold text-[14px]" role="alert">
              {err}
            </p>
          )}
        </>
      )}
    </section>
  );
}
