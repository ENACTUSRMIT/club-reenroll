'use client';

import { useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

// Shrinks the picture in the browser first, so uploads stay small and fast (also on phones).
function shrink(file, maxSide) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const src = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(src);
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not process this image.'))), 'image/webp', 0.85);
    };
    img.onerror = () => reject(new Error('This file is not a picture the browser can open. Try a JPG or PNG.'));
    img.src = src;
  });
}

// value = current image URL, onChange(url) is called after upload or when the link is edited.
export default function ImageField({ value, onChange, folder = 'misc', maxSide = 1200, label, hint, say }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      if (!file.type.startsWith('image/')) throw new Error('Please choose a picture file.');
      const blob = await shrink(file, maxSide);
      const type = blob.type === 'image/webp' ? 'webp' : 'png';
      const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${type}`;
      const { error } = await supabase.storage.from('club-images').upload(path, blob, { contentType: blob.type, cacheControl: '31536000' });
      if (error) throw new Error(error.message);
      const { data } = supabase.storage.from('club-images').getPublicUrl(path);
      onChange(data.publicUrl);
      say?.('Picture uploaded. Press Save to keep it.');
    } catch (err) {
      say?.(err.message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <label>{label} {hint && <span className="hint">{hint}</span>}</label>
      {value ? (
        <div style={{ margin: '4px 0 8px' }}>
          <img src={value} alt="" style={{ maxHeight: 110, maxWidth: '100%', borderRadius: 8, border: '1px solid #e2e6f0', background: '#fff' }} />
        </div>
      ) : null}
      <div className="actions" style={{ marginTop: 0, marginBottom: 6 }}>
        <button type="button" className="ghost small" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? 'Uploading…' : value ? 'Replace picture' : 'Upload picture'}
        </button>
        {value ? <button type="button" className="ghost small" disabled={busy} onClick={() => onChange('')}>Remove</button> : null}
        <input ref={input} type="file" accept="image/*" onChange={pick} style={{ display: 'none' }} />
      </div>
      <input type="url" value={value || ''} placeholder="…or paste an image link" onChange={(e) => onChange(e.target.value)} />
    </>
  );
}
