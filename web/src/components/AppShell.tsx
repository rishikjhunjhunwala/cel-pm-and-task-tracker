import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { dates } from '../lib/format';

const WORK = [
  ['/my', 'My tasks'],
  ['/assigned', 'Assigned by me'],
  ['/new', 'New task'],
] as const;
const MANAGE = [
  ['/review', 'Review meeting'],
  ['/dashboard', 'Team dashboard'],
  ['/minutes', 'Meeting minutes'],
  ['/settings', 'Settings'],
] as const;

export function AppShell() {
  const { user, signOut } = useAuth();
  const nav = useNavigate();
  const [more, setMore] = useState(false);
  const manage = user?.role === 'hod' || user?.role === 'admin';
  const manageLinks = MANAGE.filter(([to]) => to !== '/settings' || user?.role === 'admin');
  const out = () => {
    signOut();
    nav('/login');
  };
  const link = ([to, label]: readonly [string, string]) => (
    <NavLink key={to} to={to} className={({ isActive }) => (isActive ? 'active' : '')}>
      {label}
    </NavLink>
  );

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Main menu">
        <div className="brand">
          CENTURY EXTRUSIONS<small>Task Tracker</small>
        </div>
        <div className="group">My work</div>
        {WORK.map(link)}
        {manage && (
          <>
            <div className="group">Manage</div>
            {manageLinks.map(link)}
          </>
        )}
        <div className="who">
          <span className="muted small">{dates.fmt(dates.todayIST(Date.now()))}</span>
          <strong>{user?.name}</strong>
          <button className="linkish" onClick={out}>
            Sign out
          </button>
        </div>
      </aside>

      <main className="content">
        <Outlet />
      </main>

      <nav className="bottombar" aria-label="Bottom bar">
        <NavLink to="/my">My tasks</NavLink>
        <NavLink to="/new">+ New</NavLink>
        <NavLink to="/assigned">Assigned by me</NavLink>
        <button onClick={() => setMore((m) => !m)} aria-expanded={more}>
          More
        </button>
        {more && (
          <div className="more-sheet" role="menu">
            {manage && manageLinks.map(link)}
            <button role="menuitem" onClick={out}>
              Sign out
            </button>
          </div>
        )}
      </nav>
    </div>
  );
}
