import { useState } from 'react';
import { useAction } from './hooks.js';

const MAX_BYTES = 5 * 1024 * 1024;

/** Saves a photo and returns its path. */
export async function uploadPhoto(uploadTo, file) {
  if (file.size > MAX_BYTES) throw new Error('Choose a photo smaller than 5 MB.');
  const res = await fetch(`/api${uploadTo}`, { method: 'POST', headers: { 'Content-Type': file.type || 'image/unknown' }, body: file })
    .catch(() => { throw new Error('The photo could not be uploaded. Check your connection and try again.'); });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? 'The photo could not be uploaded.');
  return data.path;
}

/** Uploads as soon as a photo is chosen. The form submits the saved path in a hidden field called "image". */
export default function PhotoInput({ uploadTo, initial, required, onBusy }) {
  const [path, setPath] = useState(initial ?? '');
  const { busy, error, run } = useAction();

  async function upload(event) {
    const file = event.target.files[0];
    if (!file) return;
    onBusy?.(true);
    await run(async () => setPath(await uploadPhoto(uploadTo, file)));
    onBusy?.(false);
  }

  return (
    <div className="photo-input">
      {path && <img src={path} alt="Current" width="640" height="480" />}
      <label className="field">
        <span>Photo{!required && ' (optional)'}</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" required={required && !path} onChange={upload} />
        <small>{busy ? 'Uploading…' : 'JPG, PNG or WebP, up to 5 MB'}</small>
      </label>
      {path && !required && <button type="button" className="link danger" onClick={() => setPath('')}>Remove photo</button>}
      <input type="hidden" name="image" value={path} />
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
