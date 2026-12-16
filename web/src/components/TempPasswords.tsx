import { useState } from 'react';
import type { Created } from '../lib/adminData';

/**
 * One-time view of temporary passwords for the admin to hand over. The caller keeps them in
 * component state only (never localStorage); closing the panel drops them.
 */
export function TempPasswords({ items, onClose }: { items: Created[]; onClose: () => void }) {
  const [copied, setCopied] = useState('');
  async function copy(c: Created) {
    try {
      await navigator.clipboard.writeText(c.tempPassword);
      setCopied(c.id);
    } catch {
      setCopied('');
    }
  }
  return (
    <div className="panel temp-passwords" role="region" aria-label="Temporary passwords">
      <h2>Temporary passwords</h2>
      <p className="small">
        Hand each password to the user. It works for 72 hours, and they choose their own at first sign-in. It is shown only now and cannot be looked up later;
        use Reset password if it is lost.
      </p>
      <table className="ttable">
        <thead>
          <tr><th>Username</th><th>Temporary password</th><th /></tr>
        </thead>
        <tbody>
          {items.map((c) => (
            <tr key={c.id}>
              <td>{c.username}</td>
              <td><code data-testid={`temp-${c.username}`}>{c.tempPassword}</code></td>
              <td>
                <button type="button" className="sm" aria-label={`Copy password for ${c.username}`} onClick={() => void copy(c)}>
                  {copied === c.id ? 'Copied' : 'Copy'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={onClose}>Done, hide passwords</button>
    </div>
  );
}
