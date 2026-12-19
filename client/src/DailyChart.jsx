export const rupees = (n) => `₹${n.toLocaleString('en-IN')}`;
export const dayLabel = (day) => new Date(`${day}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** A round axis step that splits the range into at most four parts. */
function axisStep(max) {
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((n) => n * power).find((step) => step >= rough);
}

/** Columns of money per day. Hidden from screen readers, so always show the same numbers as a table too. */
export default function DailyChart({ days }) {
  const max = Math.max(...days.map((d) => d.amount));
  const step = axisStep(max);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const best = days.findIndex((d) => d.amount === max);
  const labelEvery = days.length > 7 ? 7 : 1;
  return (
    <div className="chart" aria-hidden>
      {ticks.map((t) => <div key={t} className="gridline" style={{ bottom: `${(t / top) * 100}%` }}><span>{rupees(t)}</span></div>)}
      <div className="columns">
        {days.map((d, i) => (
          <div key={d.day} className="column">
            <div className="bar" style={{ height: `${(d.amount / top) * 100}%` }}>{i === best && <span className="bar-label">{rupees(d.amount)}</span>}</div>
            <div className="chart-tip"><strong>{rupees(d.amount)}</strong><br />{d.note}, {dayLabel(d.day)}</div>
            {/* Counted back from today, so the latest day is always labelled. */}
            {(days.length - 1 - i) % labelEvery === 0 && <span className={`day${(days.length - 1 - i) % 2 ? ' odd' : ''}`}>{dayLabel(d.day)}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
