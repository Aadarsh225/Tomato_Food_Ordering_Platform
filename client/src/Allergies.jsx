import { useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import { ALLERGENS, Checkbox } from './Bits.jsx';
import { useAction } from './hooks.js';
import { translate as t } from './lang.jsx';

/** The customer's allergies. Dishes that restaurants tag with them are flagged on menus and at checkout. */
export default function Allergies() {
  const { user, refresh } = useAuth();
  const [chosen, setChosen] = useState(user.allergies ?? []);
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const toggle = (a) => { setSaved(false); setChosen((list) => (list.includes(a) ? list.filter((x) => x !== a) : [...list, a])); };
  const save = (e) => { e.preventDefault(); run(async () => { await api('/auth/allergies', { method: 'PUT', body: { allergies: chosen } }); await refresh(); setSaved(true); }); };
  return (
    <form className="edit-form" onSubmit={save}>
      <h2>{t('Allergies')}</h2>
      <p>{t('We will warn you about dishes that contain these, on menus and before you order. Restaurants mark their dishes themselves, so tell them in your order note too.')}</p>
      <fieldset className="checks">
        <legend className="sr-only">{t('Allergies')}</legend>
        {ALLERGENS.map((a) => <Checkbox key={a} label={t(a[0].toUpperCase() + a.slice(1))} checked={chosen.includes(a)} onChange={() => toggle(a)} />)}
      </fieldset>
      <div className="row"><button className="button secondary" disabled={busy}>{t('Save allergies')}</button></div>
      {saved && <p role="status">{t('Saved.')}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
