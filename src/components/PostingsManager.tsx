import { Fragment, useEffect, useState } from 'react';
import { todayISO } from '../lib/dates';
import { applyLinkProblem, categoryLabel, JOB_CATEGORIES } from '../lib/jobs';
import { defaultSlideTags } from '../content/data';
import AnnouncePrompt from './admin/AnnouncePrompt';
import Collapsible from './admin/Collapsible';
import JobSweepPanel from './admin/JobSweepPanel';
import MemberJobsPanel from './admin/MemberJobsPanel';
import { sentLine, showingToday, type SendRecord } from '../lib/announce';
import { supabase } from '../lib/supabase';

// Admin CRUD for the brief's posting types: jobs, classes, Q&A entries,
// teaching videos, and the member library. One config-driven panel instead of
// five hand-rolled ones — a new content type is a new entry in SECTIONS.
// Writes are gated server-side by RLS (is_admin()).
//
// Expired rows stay listed here (hide, don't delete): the public site drops
// them automatically on their end date, and a recurring class or job gets
// reposted by editing the dates instead of retyped.

type Row = Record<string, unknown> & { id: string };

type Field = {
  name: string;
  label: string;
  type: 'date' | 'text' | 'textarea' | 'number' | 'tags' | 'checkbox' | 'media' | 'select';
  options?: { value: string; label: string }[]; // select fields
  required?: boolean;
  placeholder?: string;
  accept?: string; // media fields: which files the upload button offers
  hint?: string; // media fields: sizing guidance under the input
  noun?: string; // media fields: what the Upload button calls the file (photo, clip, flyer)
  span?: boolean; // full-width in the two-column form grid
  nullable?: boolean; // clearing the field on edit stores NULL (column allows it)
  newValue?: string; // text fields: what a new row's field starts with
  beside?: boolean; // checkboxes: lines up with the input of the field to its left
  todayIfBlank?: boolean; // dates: a new row left blank gets today's date here, not the database's (UTC) date
};

type Section = {
  table: string;
  title: string;
  addLabel: string;
  emptyNote: string;
  orderBy: { column: string; ascending: boolean };
  expiresKey?: string;
  // A yes/no column the list row switches directly, without opening Edit
  // (spotlights: show_slide, "Show on homepage"). Off dims the row.
  showKey?: { column: string; label: string; offNote: string };
  // Only the rows with this column value are listed, and new rows get it
  // (jobs: source = board; the weekly sweep's jobs have their own panel).
  scope?: { column: string; value: string };
  // A plain-words problem with the row before it is saved, or null.
  validate?: (row: Record<string, unknown>) => string | null;
  fields: Field[];
  summary: (r: Row) => { date: string; primary: string; secondary: string };
};

const s = (r: Row, k: string) => String(r[k] ?? '');

const SECTIONS: Section[] = [
  {
    table: 'spotlights',
    title: 'Homepage spotlights',
    addLabel: '+ Add spotlight',
    emptyNote: 'No spotlights yet — the homepage falls back to its evergreen set. Add award winners, schools, instructors, lab work, or the next meeting.',
    orderBy: { column: 'sort_order', ascending: true },
    expiresKey: 'expires_on',
    showKey: { column: 'show_slide', label: 'Show', offNote: 'hidden from the homepage' },
    fields: [
      { name: 'show_slide', label: 'Show this slide on the homepage', type: 'checkbox', span: true },
      { name: 'kicker', label: 'Kicker (small gold line above the headline)', type: 'text', placeholder: 'Educator of the Year · Next meeting · Program spotlight' },
      { name: 'sort_order', label: 'Order (lower shows first)', type: 'number' },
      { name: 'title', label: 'Headline (keep it under ~60 characters. Press Enter to start a new line)', type: 'textarea', required: true, span: true },
      { name: 'body', label: 'One or two sentences. Press Enter to start a new line (the homepage shows at most six lines). Lines starting with "- " become a checklist; "- Title: text" bolds the title, and ending that line with a web address links the title to it', type: 'textarea', span: true },
      {
        name: 'image_url',
        label: 'Photo (optional — becomes the backdrop, and the still frame behind a video)',
        type: 'media',
        accept: 'image/jpeg,image/png,image/webp',
        placeholder: 'https://… or upload',
        hint: 'Landscape, 1600px wide or more. JPG or WebP under 2 MB.',
        span: true,
      },
      {
        name: 'video_url',
        label: 'Video (optional — plays muted on loop behind the slide)',
        type: 'media',
        accept: 'video/mp4,video/webm,video/quicktime',
        placeholder: 'https://… (MP4, YouTube, or Vimeo) or upload',
        hint: '10–20 seconds, no sound needed, 1080p MP4 under 20 MB. A YouTube or Vimeo link works too.',
        span: true,
      },
      {
        name: 'flyer_url',
        label: 'Flyer (optional — shows in place of the Florida map while this slide is up; tapping it opens the full flyer)',
        type: 'media',
        accept: 'image/jpeg,image/png,image/webp',
        placeholder: 'https://… or upload',
        hint: 'The flyer as a picture (JPG or PNG), about 1,000–1,500 px wide, tall or wide. A PDF won’t show: save the page that matters as a picture, upload that, and put the PDF’s address in Flyer link.',
        noun: 'flyer',
        span: true,
      },
      {
        name: 'flyer_link',
        label: 'Flyer link (optional — where tapping the flyer goes, such as the PDF it came from; blank opens the picture)',
        type: 'text',
        placeholder: 'https://….pdf',
        span: true,
      },
      { name: 'link_url', label: 'Button link (/events, /about, or https://…)', type: 'text' },
      { name: 'link_label', label: 'Button text', type: 'text', placeholder: 'See the calendar' },
      { name: 'show_link', label: 'Show this button on the slide', type: 'checkbox' },
      { name: 'show_join', label: 'Show the "Become a member" button', type: 'checkbox' },
      // The three small tags under the buttons, each with its own switch.
      // The ones switched on share one row and stretch to fill it.
      ...defaultSlideTags.flatMap((word, i): Field[] => [
        { name: `tag_${i + 1}`, label: `Tag ${i + 1} (small pill under the buttons)`, type: 'text', newValue: word },
        { name: `show_tag_${i + 1}`, label: `Show tag ${i + 1}`, type: 'checkbox', beside: true },
      ]),
      // Blank means today in Florida. The column's own default is the
      // database's date (UTC), which is already tomorrow after 7 p.m.
      { name: 'starts_on', label: 'Show from', type: 'date', todayIfBlank: true },
      { name: 'expires_on', label: 'Stop showing after (optional)', type: 'date', nullable: true },
    ],
    summary: (r) => ({
      date: `#${s(r, 'sort_order')}`,
      primary: s(r, 'title'),
      secondary: [r.is_welcome ? 'Welcome slide' : '', s(r, 'kicker'), s(r, 'expires_on') ? `until ${s(r, 'expires_on')}` : 'no end date']
        .filter(Boolean)
        .join(' · '),
    }),
  },
  {
    table: 'jobs',
    title: 'Job board (posted by the board)',
    addLabel: '+ Add job',
    emptyNote: 'No jobs posted by the board yet. Jobs members add and jobs the weekly sweep finds have their own lists below.',
    orderBy: { column: 'posted_on', ascending: false },
    expiresKey: 'expires_on',
    scope: { column: 'source', value: 'board' },
    validate: (row) => applyLinkProblem(String(row.apply_url ?? '')),
    fields: [
      { name: 'title', label: 'Position title', type: 'text', required: true },
      {
        name: 'category',
        label: 'Type',
        type: 'select',
        newValue: 'education',
        options: JOB_CATEGORIES.map((c) => ({ value: c.key, label: c.label })),
      },
      { name: 'employer', label: 'Employer', type: 'text' },
      { name: 'location', label: 'Location', type: 'text', placeholder: 'City, FL' },
      { name: 'expires_on', label: 'Listing comes down after', type: 'date', required: true },
      // A hiring announcement (AJ, 2026-11-10): the card says "Applications
      // open <date>" until then. Leave empty for a job that is open now.
      { name: 'opens_on', label: 'Applications open on (optional: only for an announced opening)', type: 'date', nullable: true },
      { name: 'apply_link_tba', label: 'Application link TBA (the link below is the announcement)', type: 'checkbox' },
      // Every job needs a link to apply (board, 2026-11-06); the database
      // refuses one without it.
      { name: 'apply_url', label: 'Link to apply (required: every job needs one)', type: 'text', required: true, placeholder: 'https://… (the employer\'s posting)' },
      { name: 'posted_on', label: 'Posted on', type: 'date' },
      { name: 'description', label: 'Description', type: 'textarea', span: true },
    ],
    summary: (r) => ({
      date: s(r, 'expires_on'),
      primary: s(r, 'title'),
      secondary: [categoryLabel(r.category), s(r, 'employer'), s(r, 'location')].filter(Boolean).join(' · '),
    }),
  },
  {
    table: 'class_listings',
    title: 'Class board',
    addLabel: '+ Add class',
    emptyNote: 'No classes yet. Until the first one is posted, the class board says nothing is listed.',
    orderBy: { column: 'expires_on', ascending: true },
    expiresKey: 'expires_on',
    fields: [
      { name: 'title', label: 'Class / cohort', type: 'text', required: true },
      { name: 'provider', label: 'School or provider', type: 'text' },
      { name: 'location', label: 'Location', type: 'text', placeholder: 'City, FL' },
      { name: 'starts_on', label: 'Start date (optional)', type: 'date', nullable: true },
      { name: 'expires_on', label: 'Listing comes down after', type: 'date', required: true },
      { name: 'contact', label: 'Contact (email or link)', type: 'text' },
      { name: 'description', label: 'Description', type: 'textarea', span: true },
    ],
    summary: (r) => ({
      date: s(r, 'expires_on'),
      primary: s(r, 'title'),
      secondary: [s(r, 'provider'), s(r, 'location')].filter(Boolean).join(' · '),
    }),
  },
  {
    table: 'qa_entries',
    title: 'Q&A archive',
    addLabel: '+ Add entry',
    emptyNote: 'No entries yet — distill a good listserv thread into a question and one clean answer.',
    orderBy: { column: 'published_on', ascending: false },
    fields: [
      { name: 'topic', label: 'Topic', type: 'text', placeholder: 'Clinical, Teaching, Program Director…' },
      { name: 'published_on', label: 'Published on', type: 'date' },
      { name: 'published', label: 'Published (unchecked = draft, visible to admins only)', type: 'checkbox', span: true },
      { name: 'question', label: 'The question', type: 'textarea', required: true, span: true },
      { name: 'answer', label: 'The distilled answer (members-only)', type: 'textarea', required: true, span: true },
    ],
    summary: (r) => ({
      date: s(r, 'published_on'),
      primary: s(r, 'question'),
      secondary: r.published === false ? `${s(r, 'topic')} · DRAFT — not public yet` : s(r, 'topic'),
    }),
  },
  {
    table: 'teaching_videos',
    title: 'Teaching videos',
    addLabel: '+ Add video',
    emptyNote: 'No videos yet — paste a YouTube or Vimeo link; playback stays members-only.',
    orderBy: { column: 'published_on', ascending: false },
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'presenter', label: 'Presenter', type: 'text' },
      { name: 'topic', label: 'Topic', type: 'text', placeholder: 'Skills lab, Classroom, Clinical…' },
      { name: 'minutes', label: 'Length (minutes)', type: 'number' },
      { name: 'video_url', label: 'YouTube / Vimeo link', type: 'text', required: true, placeholder: 'https://youtu.be/…' },
      { name: 'published_on', label: 'Published on', type: 'date' },
      { name: 'description', label: 'One-line description', type: 'textarea', span: true },
    ],
    summary: (r) => ({
      date: s(r, 'published_on'),
      primary: s(r, 'title'),
      secondary: [s(r, 'presenter'), s(r, 'topic')].filter(Boolean).join(' · '),
    }),
  },
  {
    table: 'library_resources',
    title: 'Member library',
    addLabel: '+ Add resource',
    emptyNote: 'Nothing shelved yet — link documents and references; members see them on their portal page.',
    orderBy: { column: 'published_on', ascending: false },
    fields: [
      { name: 'title', label: 'Title', type: 'text', required: true },
      { name: 'url', label: 'Link (document or page)', type: 'text', required: true, placeholder: 'https://…' },
      { name: 'tags', label: 'Tags (comma-separated)', type: 'tags', placeholder: 'clinical, skills lab, program director' },
      { name: 'published_on', label: 'Added on', type: 'date' },
      { name: 'description', label: 'One-line description', type: 'textarea', span: true },
    ],
    summary: (r) => ({
      date: s(r, 'published_on'),
      primary: s(r, 'title'),
      secondary: Array.isArray(r.tags) ? (r.tags as string[]).join(', ') : '',
    }),
  },
];

const input =
  'mt-1 w-full rounded-lg border border-line px-3 py-2 text-[14px] outline-none focus:border-brand-blue';
const labelCls = 'block text-[11px] font-bold uppercase tracking-wide text-muted';
const MISSING_TABLE = 'PGRST205';

function SetupNotice() {
  return (
    <div className="rounded-2xl border border-brand-gold/40 bg-[#FBF3D9] px-6 py-5 text-[14px] text-brand-goldink">
      <b className="block mb-1">One-time setup needed before these boards can be edited here.</b>
      In the Supabase dashboard for the FAEMSE WEBSITE project, open <b>SQL Editor</b>, paste the
      contents of <code>supabase/migrations/20260901_brief_features.sql</code> from the website
      repository, and press Run. This panel starts working immediately — no site redeploy needed.
    </div>
  );
}

// A link box with an Upload button beside it: the file goes to the public
// `media` bucket (admin-only writes, see the 20260903 migration) and its public
// URL lands in the box, so the board never has to host photos or clips elsewhere.
function MediaInput({ field, initial }: { field: Field; initial: string }) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function upload(file: File) {
    setBusy(true);
    setErr('');
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase();
    const stem = file.name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40) || 'file';
    const path = `spotlights/${Date.now()}-${stem}.${ext}`;
    const { error } = await supabase.storage.from('media').upload(path, file, { cacheControl: '31536000', upsert: false });
    if (error) {
      setErr(error.message.includes('exceeded') ? 'That file is over the 50 MB limit — trim or compress it and try again.' : error.message);
    } else {
      setValue(supabase.storage.from('media').getPublicUrl(path).data.publicUrl);
    }
    setBusy(false);
  }

  const isVideo = field.accept?.startsWith('video');
  const noun = field.noun ?? (isVideo ? 'clip' : 'photo');
  return (
    <div className={field.span ? 'sm:col-span-2' : undefined}>
      <label>
        <span className={labelCls}>{field.label}</span>
        <span className="flex gap-2">
          <input
            name={field.name}
            type="url"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={field.placeholder}
            maxLength={1000}
            className={`${input} flex-1`}
          />
          <span className={`btn-outline !py-2 !px-4 text-[13px] whitespace-nowrap cursor-pointer relative ${busy ? 'opacity-60' : ''}`}>
            {busy ? 'Uploading…' : `Upload ${noun}`}
            <input
              type="file"
              accept={field.accept}
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f);
                e.target.value = '';
              }}
              className="absolute inset-0 opacity-0 cursor-pointer"
              aria-label={`Upload ${field.noun ?? (isVideo ? 'video' : 'photo')}`}
            />
          </span>
          {value && (
            <button type="button" onClick={() => setValue('')} className="text-muted font-semibold text-[13px] hover:text-ink">
              Clear
            </button>
          )}
        </span>
      </label>
      {field.hint && <span className="block text-[12px] text-muted mt-1">{field.hint}</span>}
      {value && !isVideo && (
        <img src={value} alt="" className="mt-2 h-20 rounded-lg object-cover border border-line" onError={(e) => ((e.currentTarget.style.display = 'none'))} />
      )}
      {err && (
        <span className="block text-brand-redink font-semibold text-[13px] mt-1" role="alert">
          {err}
        </span>
      )}
    </div>
  );
}

function RowForm({
  section,
  initial,
  onDone,
  onCancel,
}: {
  section: Section;
  initial?: Row;
  onDone: (newId?: string) => void;
  onCancel: () => void;
}) {
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const row: Record<string, unknown> = {};
    for (const f of section.fields) {
      const raw = String(data.get(f.name) ?? '').trim();
      if (f.type === 'tags') {
        row[f.name] = raw ? raw.split(',').map((t) => t.trim()).filter(Boolean) : [];
      } else if (f.type === 'checkbox') {
        row[f.name] = data.get(f.name) === 'on';
      } else if (f.type === 'number') {
        row[f.name] = raw === '' ? null : Number(raw);
      } else if (f.type === 'date') {
        // Empty dates: leave the column default (insert) or existing value
        // (edit) alone, except explicitly-nullable dates, which clear to NULL.
        if (raw !== '') row[f.name] = raw;
        else if (initial && f.nullable) row[f.name] = null;
        else if (!initial && f.todayIfBlank) row[f.name] = todayISO();
      } else {
        row[f.name] = raw;
      }
    }
    if (!initial && section.scope) row[section.scope.column] = section.scope.value;
    const problem = section.validate?.(row) ?? null;
    if (problem) {
      setErr(problem);
      return;
    }
    setSaving(true);
    setErr('');
    if (initial) {
      const { error } = await supabase.from(section.table).update(row).eq('id', initial.id);
      setSaving(false);
      if (error) setErr(error.message);
      else onDone();
      return;
    }
    // A new homepage slide hands back its id: it is offered as an
    // announcement email right away.
    if (section.table === 'spotlights') {
      const { data: made, error } = await supabase.from(section.table).insert(row).select('id').single();
      setSaving(false);
      if (error) setErr(error.message);
      else onDone(made?.id as string | undefined);
      return;
    }
    const { error } = await supabase.from(section.table).insert(row);
    setSaving(false);
    if (error) setErr(error.message);
    else onDone();
  }

  return (
    <form onSubmit={onSubmit} className="bg-paper rounded-xl p-5 grid sm:grid-cols-2 gap-3">
      {initial?.is_welcome === true && (
        <p className="sm:col-span-2 text-[13.5px] text-muted">
          This is the welcome slide. It keeps its own look: the last line of the headline shows in gold, and the red
          &ldquo;Become a member — $50/yr&rdquo; button comes first and your button second.
        </p>
      )}
      {section.fields.map((f) => {
        const initialVal = initial
          ? f.type === 'tags' && Array.isArray(initial[f.name])
            ? (initial[f.name] as string[]).join(', ')
            : String(initial[f.name] ?? '')
          : f.newValue ?? '';
        if (f.type === 'media') {
          return <MediaInput key={f.name} field={f} initial={initialVal} />;
        }
        if (f.type === 'select') {
          return (
            <label key={f.name} className={f.span ? 'sm:col-span-2' : undefined}>
              <span className={labelCls}>{f.label}</span>
              <select name={f.name} defaultValue={initialVal || f.newValue} className={input}>
                {(f.options ?? []).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          );
        }
        if (f.type === 'checkbox') {
          return (
            <label
              key={f.name}
              className={`flex items-center gap-2.5 text-[14px] font-semibold ${f.span ? 'sm:col-span-2' : ''} ${f.beside ? 'sm:self-end sm:min-h-[42px]' : ''}`}
            >
              <input
                type="checkbox"
                name={f.name}
                defaultChecked={initial ? initial[f.name] !== false : true}
                className="w-4 h-4 accent-brand-blue"
              />
              {f.label}
            </label>
          );
        }
        return (
          <label key={f.name} className={f.span ? 'sm:col-span-2' : undefined}>
            <span className={labelCls}>{f.label}</span>
            {f.type === 'textarea' ? (
              <textarea
                name={f.name}
                rows={f.name === 'answer' ? 5 : f.name === 'title' && section.table === 'spotlights' ? 3 : 2}
                required={f.required}
                maxLength={f.name === 'answer' ? 8000 : 2000}
                placeholder={f.placeholder}
                defaultValue={initialVal}
                className={input}
              />
            ) : (
              <input
                name={f.name}
                type={f.type === 'tags' ? 'text' : f.type}
                required={f.required}
                maxLength={f.type === 'text' || f.type === 'tags' ? 500 : undefined}
                placeholder={f.placeholder}
                defaultValue={initialVal}
                className={input}
              />
            )}
          </label>
        );
      })}
      <div className="sm:col-span-2 flex items-center gap-3">
        <button type="submit" disabled={saving} className="btn-outline !py-2 !px-4 text-[13px] disabled:opacity-60">
          {saving ? 'Saving…' : initial ? 'Save changes' : 'Publish'}
        </button>
        <button type="button" onClick={onCancel} className="text-muted font-semibold text-[13px] hover:text-ink">
          Cancel
        </button>
        {err && (
          <span className="text-brand-redink font-semibold text-[13px]" role="alert">
            {err}
          </span>
        )}
      </div>
    </form>
  );
}

// What the count on each collapsed title calls the rows.
const NOUNS: Record<string, [string, string]> = {
  spotlights: ['slide', 'slides'],
  jobs: ['job', 'jobs'],
  class_listings: ['class', 'classes'],
  qa_entries: ['entry', 'entries'],
  teaching_videos: ['video', 'videos'],
  library_resources: ['resource', 'resources'],
};

function SectionBlock({ section, defaultOpen = false }: { section: Section; defaultOpen?: boolean }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Homepage spotlights only: the slide the "Email this announcement?"
  // prompt is open for, and which slides already went out by email.
  const announces = section.table === 'spotlights';
  const [announce, setAnnounce] = useState<{ id: string; isNew: boolean } | null>(null);
  const [sends, setSends] = useState<Record<string, SendRecord>>({});

  async function loadSends() {
    if (!announces) return;
    const { data } = await supabase
      .from('announcement_sends')
      .select('spotlight_id, status, recipients, created_at, finished_at')
      .eq('kind', 'broadcast')
      .in('status', ['sending', 'sent'])
      .order('created_at', { ascending: true });
    const by: Record<string, SendRecord> = {};
    for (const r of (data ?? []) as (SendRecord & { spotlight_id: string })[]) by[r.spotlight_id] = r;
    setSends(by);
  }

  async function load() {
    let q = supabase.from(section.table).select('*');
    if (section.scope) q = q.eq(section.scope.column, section.scope.value);
    const { data, error } = await q.order(section.orderBy.column, { ascending: section.orderBy.ascending });
    if (error) {
      if (error.code === MISSING_TABLE) setNeedsSetup(true);
      else setLoadError(error.message);
      return;
    }
    setNeedsSetup(false);
    setLoadError('');
    setRows((data ?? []) as Row[]);
    setLoaded(true);
  }

  useEffect(() => {
    load();
    loadSends();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function remove(id: string, name: string) {
    if (
      !window.confirm(
        `Delete "${name}" permanently? If it just needs to come off the public site, set its end date to the past instead — deleted items can't be reposted later.`,
      )
    )
      return;
    const { error } = await supabase.from(section.table).delete().eq('id', id);
    if (error) setLoadError(error.message);
    else load();
  }

  // The row's Show box saves at once. The list updates first so the box
  // answers the click; a failed save puts it back and says why.
  async function setShown(id: string, on: boolean) {
    const col = section.showKey!.column;
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [col]: on } : r)));
    const { error } = await supabase.from(section.table).update({ [col]: on }).eq('id', id);
    if (error) {
      setLoadError(error.message);
      load();
    }
  }

  // Only a newly added slide opens the email prompt; editing one never does.
  function done(newId?: string) {
    if (announces && newId) setAnnounce({ id: newId, isNew: true });
    setAdding(false);
    setEditing(null);
    load();
  }

  const today = todayISO();

  if (needsSetup) return null; // one shared notice is rendered by the parent

  return (
    <Collapsible
      title={section.title}
      count={loaded ? rows.length : null}
      noun={NOUNS[section.table] ?? ['item', 'items']}
      defaultOpen={defaultOpen}
      action={(open) => (
        <button
          onClick={() => {
            open();
            setAdding(!adding);
          }}
          className="btn-outline !py-1.5 !px-3.5 text-[12.5px]"
        >
          {section.addLabel}
        </button>
      )}
    >
      {loadError && (
        <p className="text-brand-redink font-semibold text-[14px] mb-3" role="alert">
          {loadError}
        </p>
      )}
      {adding && (
        <div className="mb-4">
          <RowForm section={section} onDone={done} onCancel={() => setAdding(false)} />
        </div>
      )}
      {announce && (
        <AnnouncePrompt
          key={announce.id}
          spotlightId={announce.id}
          isNew={announce.isNew}
          onClose={() => setAnnounce(null)}
          onSent={loadSends}
        />
      )}
      {rows.length === 0 ? (
        <p className="text-muted text-[14.5px]">{section.emptyNote}</p>
      ) : (
        <div className="border border-line rounded-2xl overflow-hidden">
          {rows.map((r) => {
            const sum = section.summary(r);
            const exp = section.expiresKey ? s(r, section.expiresKey) : '';
            const expired = exp !== '' && exp < today;
            const hidden = !!section.showKey && r[section.showKey.column] === false;
            const dim = expired || hidden;
            const emailed = announces ? sends[r.id] : undefined;
            const canEmail = announces && !emailed && showingToday(r, today);
            return (
              <div key={r.id} className="px-5 py-4 border-b border-line last:border-b-0">
                {editing === r.id ? (
                  <RowForm section={section} initial={r} onDone={done} onCancel={() => setEditing(null)} />
                ) : (
                  <div className="grid md:grid-cols-[110px_1.9fr_auto] gap-3 items-center">
                    <span className={`text-[13.5px] font-bold ${dim ? 'text-muted' : ''}`}>{sum.date}</span>
                    <div className="min-w-0">
                      <b className={`block text-[14.5px] truncate ${dim ? 'text-muted' : ''}`}>{sum.primary}</b>
                      <span className="text-[13px] text-muted truncate block">
                        {sum.secondary}
                        {hidden ? ` · ${section.showKey!.offNote}` : ''}
                        {expired ? ' · expired (hidden from the public site)' : ''}
                        {emailed ? ` · ${sentLine(emailed).replace(/^E/, 'e').replace(/^B/, 'b')}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {section.showKey && (
                        <label className="flex items-center gap-1.5 mr-1 text-[12.5px] font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!hidden}
                            onChange={(e) => setShown(r.id, e.target.checked)}
                            aria-label={`${section.showKey.label} "${sum.primary}"`}
                            className="w-4 h-4 accent-brand-blue"
                          />
                          <span aria-hidden>{section.showKey.label}</span>
                        </label>
                      )}
                      {canEmail && (
                        <button
                          onClick={() => setAnnounce({ id: r.id, isNew: false })}
                          className="btn-outline !py-1.5 !px-3.5 text-[12.5px]"
                          aria-label={`Email "${sum.primary}" to members`}
                        >
                          Email members
                        </button>
                      )}
                      <button onClick={() => setEditing(r.id)} className="btn-outline !py-1.5 !px-3.5 text-[12.5px]">
                        {expired ? 'Repost / edit' : 'Edit'}
                      </button>
                      {/* The welcome slide can't be re-created from this panel,
                          so it has no Delete; its Show box hides it. */}
                      {r.is_welcome !== true && (
                        <button
                          onClick={() => remove(r.id, sum.primary)}
                          className="text-muted font-semibold text-[12.5px] hover:text-brand-redink"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Collapsible>
  );
}

export default function PostingsManager() {
  const [needsSetup, setNeedsSetup] = useState(false);
  const [openSpotlights] = useState(() => typeof window !== 'undefined' && window.location.hash === '#boards');

  useEffect(() => {
    // One probe decides whether the migration has run; each section also
    // handles its own errors, but the setup notice should render only once.
    supabase
      .from('jobs')
      .select('id', { head: true, count: 'exact' })
      .then(({ error }) => {
        if (error?.code === MISSING_TABLE) setNeedsSetup(true);
      });
  }, []);

  // id="boards": the homepage hero links here from edit mode ("this slide is
  // a spotlight").
  return (
    <div id="boards" className="card p-8 mb-10 border-t-[3px] border-t-brand-blue/60 scroll-mt-24">
      <div className="flex items-baseline gap-3 mb-1">
        <h2 className="font-disp font-bold uppercase text-2xl">Boards &amp; library</h2>
        <span className="text-[11px] font-bold tracking-[0.12em] uppercase px-2.5 py-1 rounded-full text-[#1A47B8] bg-[#E7EEFF]">
          Admins only
        </span>
      </div>
      <p className="text-muted text-[14px] mb-6">
        Homepage spotlights, jobs, classes, Q&amp;A entries, teaching videos, and the member
        library. Jobs, classes, and spotlights carry end dates and leave the public site
        automatically when they pass — edit the dates to repost instead of retyping. Q&amp;A
        entries can be saved as drafts and published when the board is happy with them.
      </p>
      {needsSetup ? (
        <SetupNotice />
      ) : (
        SECTIONS.map((sec) => (
          // Arriving from the homepage's "this slide is a spotlight" note
          // (/admin#boards) opens the spotlights; everything else starts closed.
          // Jobs members shared and the weekly sweep's panel sit right under
          // the board's own jobs.
          <Fragment key={sec.table}>
            <SectionBlock section={sec} defaultOpen={sec.table === 'spotlights' && openSpotlights} />
            {sec.table === 'jobs' && (
              <>
                <MemberJobsPanel />
                <JobSweepPanel />
              </>
            )}
          </Fragment>
        ))
      )}
    </div>
  );
}
