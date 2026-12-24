'use client';

import type { ChangeEvent, MouseEvent } from 'react';
import { ASSETS, HOLE, MAX_PHOTO_MB, PAGE_H, PAGE_W, PHOTO_UNDERLAP, TRIM, pctX, pctY } from '@/lib/calendar';

type Props = {
  photo: string | null;
  processing: boolean;
  onFile: (file: File | undefined) => void;
  /** When true, clicking the photo area opens `onBlocked` instead of the file picker. */
  locked?: boolean;
  onBlocked?: () => void;
};

/* eslint-disable @next/next/no-img-element */
export default function CalendarArt({ photo, processing, onFile, locked = false, onBlocked }: Props) {
  const guard = (e: MouseEvent<HTMLLabelElement>) => {
    if (!locked) return;
    e.preventDefault(); // don't open the file picker yet
    onBlocked?.();
  };
  const showEmpty = !photo && !processing;

  return (
    <div className="calwrap">
      <div className="cal">
        {/* .cal shows the trim only; the page (with its bleed) is offset so the bleed falls outside and is clipped. */}
        <div
          className="page"
          style={{
            left: `${(-TRIM.x / TRIM.w) * 100}%`,
            top: `${(-TRIM.y / TRIM.h) * 100}%`,
            width: `${(PAGE_W / TRIM.w) * 100}%`,
            height: `${(PAGE_H / TRIM.h) * 100}%`,
          }}
        >
        <div className="hole" style={{ left: pctX(HOLE.x - PHOTO_UNDERLAP), top: pctY(HOLE.y - PHOTO_UNDERLAP), width: pctX(HOLE.w + 2 * PHOTO_UNDERLAP), height: pctY(HOLE.h + 2 * PHOTO_UNDERLAP) }}>
          {showEmpty && (
            <label className="empty" onClick={guard}>
              <span className="up">Upload your photo here</span>
              <span className="note">
                Photo of 4:3 (landscape) aspect ratio is
                <br />
                recommended for best results
                <br />
                JPG, PNG or WebP, up to {MAX_PHOTO_MB} MB
              </span>
              <input
                className="sr-only"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  onFile(f);
                }}
              />
            </label>
          )}
          {photo && (
            <label className="filled" title="Change photo" onClick={guard}>
              <img src={photo} alt="Your uploaded photo" />
              <span className="change-chip">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 7h3l2-3h6l2 3h3v12H4z" />
                  <circle cx="12" cy="13" r="3.5" />
                </svg>
                Change photo
              </span>
              <input
                className="sr-only"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                aria-label="Change photo"
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  onFile(f);
                }}
              />
            </label>
          )}
          {processing && (
            <div className="proc" role="status">
              <div className="spin" />
              <span>Processing.. please wait</span>
            </div>
          )}
        </div>

        <img className="layer" src={ASSETS.preview} fetchPriority="high" decoding="async" alt="Helios Mutual Fund 2027 calendar: Stay Flexible" style={{ inset: 0, width: '100%', height: '100%' }} />
        </div>
      </div>
    </div>
  );
}
