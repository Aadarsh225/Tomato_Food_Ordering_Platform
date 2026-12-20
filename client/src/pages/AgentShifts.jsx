import { api } from '../api.js';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';

const hourText = (h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
const dayText = (day, i) => (i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(`${day}T00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' }));

/** Lunch, evening and dinner shifts for the next three days. Agents on a booked shift are offered orders first. */
export default function AgentShifts() {
  const { data: days, error, reload } = useLoad('/agent/shifts');
  const action = useAction();
  const change = (day, s, method) => action.run(async () => {
    await api('/agent/shifts', { method, body: { day, shift: s.key } });
    await reload();
  });
  return (
    <>
      <Heading>Shifts</Heading>
      <p>Book a shift to be offered orders first while it lasts. You can cancel until it starts.</p>
      {(error || action.error) && <p className="error" role="alert">{error || action.error}</p>}
      {!days && !error && <p role="status">Loading shifts…</p>}
      {days?.map((d, i) => (
        <section key={d.day} className="shift-day">
          <h2>{dayText(d.day, i)}</h2>
          <ul className="lines">
            {d.shifts.map((s) => (
              <li key={s.key} className={s.mine ? 'mine' : undefined}>
                <span className="grow"><strong>{s.label}</strong>, {hourText(s.from)} to {hourText(s.to)}<br />
                  <small>{s.mine ? 'Booked' : s.ended ? 'Over' : s.places_left > 0 ? `${s.places_left} ${s.places_left === 1 ? 'place' : 'places'} left` : 'Full'}</small></span>
                {s.mine && !s.started && <button className="button secondary" disabled={action.busy} aria-label={`Cancel ${s.label}, ${dayText(d.day, i)}`} onClick={() => change(d.day, s, 'DELETE')}>Cancel</button>}
                {!s.mine && !s.ended && s.places_left > 0 && <button className="button" disabled={action.busy} aria-label={`Book ${s.label}, ${dayText(d.day, i)}`} onClick={() => change(d.day, s, 'POST')}>Book</button>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
