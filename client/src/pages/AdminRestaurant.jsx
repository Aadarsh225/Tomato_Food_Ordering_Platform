import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import Heading from '../Heading.jsx';
import { useAction, useLoad } from '../hooks.js';
import MenuEditor from '../MenuEditor.jsx';
import RestaurantLogin from '../RestaurantLogin.jsx';
import { RestaurantForm } from './AdminRestaurants.jsx';

export default function AdminRestaurant() {
  const { id } = useParams();
  const { data: r, error, reload } = useLoad(`/restaurants/${encodeURIComponent(id)}`);
  const [editing, setEditing] = useState(false);
  const action = useAction();
  const navigate = useNavigate();

  const back = <Link className="back" to="/admin/restaurants"><ArrowLeft size={17} aria-hidden /> All restaurants</Link>;
  if (!r) return <>{back}{error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading restaurant…</p>}</>;

  const save = async (body) => {
    await api(`/admin/restaurants/${r.id}`, { method: 'PUT', body });
    await reload();
    setEditing(false);
  };
  const removeRestaurant = () => confirm(`Delete ${r.name} and its whole menu? This cannot be undone.`) && action.run(async () => {
    await api(`/admin/restaurants/${r.id}`, { method: 'DELETE' });
    navigate('/admin/restaurants', { replace: true });
  });

  return (
    <>
      {back}
      <Heading>{r.name}</Heading>
      {(action.error || error) && <p className="error" role="alert">{action.error || error}</p>}
      {editing ? <RestaurantForm restaurant={r} submit="Save changes" onSave={save} onClose={() => setEditing(false)} /> : (
        <section>
          <p>{r.cuisines}, {r.area}. {r.eta_minutes} min, ₹{r.cost_for_two} for two. {r.pure_veg && 'Pure veg. '}<span className={r.is_open ? 'status active' : 'status blocked'}>{r.is_open ? 'Open' : 'Closed'}</span></p>
          <div className="row actions">
            <button className="button secondary" onClick={() => setEditing(true)}>Edit details</button>
            <button className="link danger" disabled={action.busy} onClick={removeRestaurant}>Delete restaurant</button>
          </div>
        </section>
      )}
      <RestaurantLogin restaurant={r} />
      <div className="title-row menu-title"><h2>Menu</h2></div>
      <MenuEditor restaurant={r} base="/admin" addTo={`/admin/restaurants/${r.id}/items`} reload={reload} />
    </>
  );
}
