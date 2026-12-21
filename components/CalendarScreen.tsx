'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import CalendarArt from './CalendarArt';
import { SuccessModal, SampleModal, ReplaceModal } from './Modals';
import PhotoCropper, { CROP_RATIO } from './PhotoCropper';
import { ASSETS, MAX_PHOTO_MB, YEAR, drawCalendar, loadImage, preloadCalendarAssets, loadSamplePhoto } from '@/lib/calendar';
import { canvasToJpeg, checkStored, photoToJpeg, reportError, saveBlob, storeFinalCalendar, type SaveResult } from '@/lib/export';

type Format = 'jpg';
const FORMATS: { id: Format; title: string; sub: string }[] = [
  { id: 'jpg', title: 'JPEG image', sub: 'High-resolution, 2101 × 2701 px — print quality' },
];

const PROCESSING_MS = 500;
const ASPECT_TOLERANCE = 0.02; // photos within 2% of 4:3 skip the crop step

const NOT_SAVED: Record<Exclude<SaveResult, 'saved'>, string> = {
  'signed-out': 'Your calendar was downloaded, but not saved for printing, because you have been logged out. Please log in and create it again.',
  closed: 'Your calendar was downloaded, but not saved for printing, because the form has closed.',
  offline: 'Your calendar was downloaded, but not saved for printing, because you are offline. Connect to the internet, then press Retry save.',
  failed: 'Your calendar was downloaded, but not saved for printing. Please check your internet connection (Wi-Fi works best), then press Retry save.',
};

export default function CalendarScreen({ userLabel, loginPath = '/' }: { userLabel: string; loginPath?: string }) {
  const router = useRouter();
  const imgRef = useRef<HTMLImageElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [reading, setReading] = useState(false); // opening the picked file; a big photo takes a moment
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false); // downloaded; now uploading to storage
  const [progress, setProgress] = useState(0); // share of that upload done, 0 to 1
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [success, setSuccess] = useState(false);
  const unsaved = useRef<{ jpeg: Blob; photo: Blob } | null>(null); // finished files that downloaded but didn't reach storage yet
  const [retrying, setRetrying] = useState(false);
  const [sampleOpen, setSampleOpen] = useState(false);
  const [sampleImg, setSampleImg] = useState<string | null>(null);
  const [sampleIsUser, setSampleIsUser] = useState(false); // the cached preview image shows the user's own photo
  const [cropSource, setCropSource] = useState<HTMLImageElement | null>(null);
  const [format, setFormat] = useState<Format>('jpg');
  const [menuOpen, setMenuOpen] = useState(false);
  const [stored, setStored] = useState(false); // this ARN/mobile already has a calendar saved
  const [confirmFor, setConfirmFor] = useState<null | 'download' | 'retry'>(null); // the 'replace your saved calendar?' question, and what to do after it
  const [replaceOk, setReplaceOk] = useState(false); // user has agreed to replace the saved calendar
  const [photoSaved, setPhotoSaved] = useState(false); // the calendar on screen is the one in storage
  const needsConfirm = stored && !replaceOk;
  const [checking, setChecking] = useState(false); // asking the server again, just before saving
  const working = busy || retrying || checking; // the photo must not change while its calendar is being made or saved
  const fileInput = useRef<HTMLInputElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void checkStored([1000, 3000, 6000]).then((s) => s && setStored(true));
  }, []);

  useEffect(() => {
    // The page shows a small preview of the artwork (fast first paint). Only once that is on screen do we quietly
    // fetch the big print-quality artwork and the sample portrait, so they never compete with the first paint.
    let cancelled = false;
    void loadImage(ASSETS.preview).then(() => {
      if (cancelled) return;
      const warm = () => { void preloadCalendarAssets(); void loadSamplePhoto(); };
      if ('requestIdleCallback' in window) window.requestIdleCallback(warm, { timeout: 2500 });
      else setTimeout(warm, 800);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'center' }); // on a phone the message can be below the screen
  }, [error]);

  useEffect(() => {
    // A finished calendar that isn't stored yet is lost if the page closes, so the browser asks first.
    const onLeave = (e: BeforeUnloadEvent) => {
      if (unsaved.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, []);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  // Close the file-type menu on outside click / Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (splitRef.current && !splitRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  function pickAnotherPhoto() {
    setSuccess(false);
    fileInput.current?.click();
  }

  function handleFile(f: File | undefined) {
    if (!f || processing || reading || working) return; // a new photo replaces the current one
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return setError('That file type is not supported. Please choose a JPG, PNG or WebP photo.');
    if (f.size > MAX_PHOTO_MB * 1024 * 1024) return setError(`That photo is ${Math.ceil(f.size / 1024 / 1024)} MB. The limit is ${MAX_PHOTO_MB} MB. Please choose a smaller one.`);
    // An object URL points at the file on the device, so a big photo isn't copied into memory as text first.
    const src = URL.createObjectURL(f);
    setError('');
    setReading(true);
    void (async () => {
      const img = await loadImage(src);
      await img?.decode().catch(() => {}); // do the slow part while the spinner shows, not when the crop box opens
      setReading(false);
      if (!img) {
        URL.revokeObjectURL(src);
        return setError('We could not open that photo. It may be damaged, or too large for this device. Please try another one.');
      }
      setError('');
      const ratio = img.naturalWidth / img.naturalHeight;
      if (Math.abs(ratio - CROP_RATIO) / CROP_RATIO > ASPECT_TOLERANCE) {
        setCropSource(img); // not 4:3 -> let the user crop / resize first
      } else {
        commitPhoto(src, img);
      }
    })();
  }

  function commitPhoto(src: string, img: HTMLImageElement) {
    setCropSource(null);
    imgRef.current = img;
    unsaved.current = null; // a new photo means a new calendar; drop any unsaved old one
    setError('');
    setPhotoSaved(false);
    setProcessing(true);
    // TODO: background removal / server-side processing goes here.
    timer.current = setTimeout(() => {
      setProcessing(false);
      setPhoto(src);
    }, PROCESSING_MS);
  }

  function finishSave(result: SaveResult) {
    if (result === 'saved') {
      unsaved.current = null;
      setStored(true);
      setPhotoSaved(true);
      setReplaceOk(false); // the next change asks again
      setSuccess(true);
      return;
    }
    if (result === 'signed-out' || result === 'closed') unsaved.current = null; // sending it again can't work
    setError(NOT_SAVED[result]);
  }

  async function download() {
    if (!imgRef.current || busy) return;
    setMenuOpen(false);
    setBusy(true);
    setError('');
    try {
      const canvas = await drawCalendar(imgRef.current);
      const jpeg = await canvasToJpeg(canvas);
      saveBlob(jpeg, `helios-calendar-${YEAR}.jpg`);
      if (photoSaved) return; // same calendar as the stored one: just another copy for the user
      const photoJpeg = await photoToJpeg(imgRef.current);
      unsaved.current = { jpeg, photo: photoJpeg };
      setProgress(0);
      setSaving(true);
      finishSave(await storeFinalCalendar(jpeg, photoJpeg, setProgress));
    } catch (e) {
      reportError('create-failed', e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error');
      setError('Something went wrong while creating your calendar. Please try again.');
    } finally {
      setSaving(false);
      setBusy(false);
    }
  }

  /** Re-sends the already-made JPEG (no new download) after a failed save. */
  async function retrySave() {
    if (!unsaved.current || retrying) return;
    setProgress(0);
    setRetrying(true);
    setError('');
    try {
      finishSave(await storeFinalCalendar(unsaved.current.jpeg, unsaved.current.photo, setProgress));
    } finally {
      setRetrying(false);
    }
  }

  /** A first calendar saves straight away; a different one asks first, because this is the moment it replaces the saved one. */
  async function requestSave(kind: 'download' | 'retry') {
    if (checking) return;
    if (kind === 'download' && photoSaved) return void download();
    if (needsConfirm) return setConfirmFor(kind);
    if (!replaceOk) {
      // Ask again now: the first check may have failed, or a calendar was saved from another device since.
      setChecking(true);
      const s = await checkStored();
      setChecking(false);
      if (s) {
        setStored(true);
        return setConfirmFor(kind);
      }
      if (s === false) setReplaceOk(true); // nothing to replace, so a retry of this one needn't ask
    }
    void (kind === 'download' ? download() : retrySave());
  }

  async function openSample() {
    setSampleOpen(true);
    const own = !!(photo && imgRef.current);
    const wasOwn = sampleIsUser;
    setSampleIsUser(own);
    // Once the user has placed a photo, preview THEIR calendar; the dummy sample only shows when the canvas is empty.
    if (own && imgRef.current) {
      setSampleImg(null);
      const canvas = await drawCalendar(imgRef.current);
      setSampleImg(canvas.toDataURL('image/jpeg', 0.85));
    } else if (!sampleImg || wasOwn) {
      setSampleImg(null);
      const canvas = await drawCalendar(null, { sample: true });
      setSampleImg(canvas.toDataURL('image/jpeg', 0.85));
    }
  }

  async function logout() {
    await fetch('/api/login', { method: 'DELETE' }).catch(() => {});
    router.replace(loginPath);
    router.refresh();
  }

  return (
    <main className="cp">
      <div className="cp-inner">
        <header className="cp-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Helios Mutual Fund" />
          <div className="cp-user">
            <span>{userLabel}</span>
            <button type="button" className="linkbtn" onClick={logout} disabled={working}>
              Log out
            </button>
          </div>
        </header>

        <div className="cp-title">
          <h1>Calendar</h1>
          <button className="linkbtn" type="button" onClick={openSample}>
            {photo ? 'Preview calendar' : 'Preview sample'}
          </button>
        </div>

        {stored && !working && !error && (
          <p role="status" className="cp-note">
            {!photo
              ? 'Your calendar is already saved for printing. You don’t need to do anything. To change it, upload a new photo.'
              : photoSaved
                ? 'This calendar is saved for printing.'
                : 'This new calendar is not saved yet. Your earlier one will be printed unless you press Download.'}
          </p>
        )}

        <div className="cp-card">
          <CalendarArt photo={photo} processing={processing || reading} onFile={handleFile} locked={working} />
        </div>

        {error && (
          <p role="alert" className="cp-error" ref={errorRef}>
            {error}
          </p>
        )}
        {(saving || retrying) && (
          <div className="cp-saving">
            <p role="status">Saving your calendar for printing. Please keep this page open; on a slow connection this can take a few minutes.</p>
            <div className="cp-bar">
              <progress max={1} value={progress} aria-label="Saving progress" />
              <span aria-hidden="true">{Math.round(progress * 100)}%</span>
            </div>
          </div>
        )}
        {unsaved.current && !saving && (
          <button className="btn" type="button" disabled={retrying || checking} onClick={() => requestSave('retry')} style={{ marginBottom: 12 }}>
            {retrying ? 'Saving…' : 'Retry save'}
          </button>
        )}

        <input
          ref={fileInput}
          className="sr-only"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            handleFile(f);
          }}
        />

        <p style={{ fontSize: 12, opacity: 0.75, margin: '0 0 10px' }}>
          By downloading, you agree that your photo and calendar are shared with our design team to prepare your printed calendar.
        </p>

        <div className="cp-actions">
          {photo && (
            <button className="btn ghost" type="button" onClick={pickAnotherPhoto} disabled={working || processing || reading}>
              Change photo
            </button>
          )}
          <div className="split" ref={splitRef}>
            <button className="btn" type="button" style={FORMATS.length === 1 ? { borderRadius: 10 } : undefined} disabled={!photo || working || processing || reading} onClick={() => requestSave('download')}>
              {saving ? 'Saving…' : busy || checking ? 'Preparing…' : 'Download JPEG'}
            </button>
            {FORMATS.length > 1 && (
            <button
              className="caret"
              type="button"
              aria-label="Choose file type"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              disabled={!photo || working || processing || reading}
              onClick={() => setMenuOpen((o) => !o)}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
            )}
            {FORMATS.length > 1 && menuOpen && (
              <div className="menu" role="menu" aria-label="File type">
                {FORMATS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={format === f.id}
                    onClick={() => {
                      setFormat(f.id);
                      setMenuOpen(false);
                    }}
                  >
                    <span className="tick" aria-hidden="true">
                      {format === f.id && (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 12l5 5 9-10" />
                        </svg>
                      )}
                    </span>
                    <span>
                      <span className="mt">{f.title}</span>
                      <span className="ms">{f.sub}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {success && <SuccessModal format="JPEG" onClose={() => setSuccess(false)} />}
      {confirmFor && (
        <ReplaceModal
          onCancel={() => setConfirmFor(null)}
          onConfirm={() => {
            const next = confirmFor;
            setConfirmFor(null);
            setReplaceOk(true);
            void (next === 'retry' ? retrySave() : download());
          }}
        />
      )}
      {sampleOpen && <SampleModal image={sampleImg} own={sampleIsUser} onClose={() => setSampleOpen(false)} />}
      {cropSource && <PhotoCropper image={cropSource} onCancel={() => setCropSource(null)} onApply={commitPhoto} />}
    </main>
  );
}
