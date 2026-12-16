import { useId, useState } from 'react';

export const MAX_BYTES = 5 * 1024 * 1024;
export const LONG_EDGE = 1600;
export const TOO_LARGE = 'File too large (max 5 MB)';

/** Images are shrunk to a long edge of 1600 px as JPEG at quality 0.8; other files over 5 MB are refused. */
export async function prepareFile(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) {
    if (file.size > MAX_BYTES) throw new Error(TOO_LARGE);
    return file;
  }
  let out: File = file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, LONG_EDGE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.8));
    if (blob) out = new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    /* cannot decode here: keep the original, size-checked below */
  }
  if (out.size > MAX_BYTES) throw new Error(TOO_LARGE);
  return out;
}

export function AttachmentPicker({ files, onChange, error }: { files: File[]; onChange: (f: File[]) => void; error?: string }) {
  const id = useId();
  const [problem, setProblem] = useState('');

  async function pick(list: FileList | null) {
    if (!list || !list.length) return;
    setProblem('');
    const added: File[] = [];
    for (const f of Array.from(list)) {
      try {
        added.push(await prepareFile(f));
      } catch (e) {
        setProblem((e as Error).message);
      }
    }
    if (added.length) onChange([...files, ...added]);
  }

  return (
    <div className="field">
      <label htmlFor={id}>Evidence</label>
      <input id={id} type="file" multiple accept="image/*,.pdf,.xlsx,.docx" onChange={(e) => { void pick(e.target.files); e.target.value = ''; }} />
      {files.length > 0 && (
        <ul className="files">
          {files.map((f, i) => (
            <li key={i}>
              {f.name}{' '}
              <button type="button" className="linkish" onClick={() => onChange(files.filter((_, j) => j !== i))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {(problem || error) && <p className="error small">{problem || error}</p>}
    </div>
  );
}
