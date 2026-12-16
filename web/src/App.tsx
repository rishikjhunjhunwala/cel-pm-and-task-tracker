import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { useAuth, welcomeStep } from './lib/auth';
import { Dashboard } from './screens/Dashboard';
import { FirstSignIn } from './screens/FirstSignIn';
import { Login } from './screens/Login';
import { AssignedByMe } from './screens/AssignedByMe';
import { MinutesDetail, MinutesList } from './screens/Minutes';
import { MyTasks } from './screens/MyTasks';
import { NewTask } from './screens/NewTask';
import { ImportUsers } from './screens/ImportUsers';
import { ReviewMeeting } from './screens/ReviewMeeting';
import { Settings } from './screens/Settings';
import { TaskDetail } from './screens/TaskDetail';
import { UpdateTask } from './screens/UpdateTask';

/** Router guard: signed out -> /login; unfinished first sign-in -> its step; else the app. */
function Guard({ manage }: { manage?: boolean }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <div className="boot">Loading…</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  const step = welcomeStep(user);
  if (step) return <Navigate to={`/welcome/${step}`} replace />;
  if (manage && user.role === 'user') return <Navigate to="/my" replace />;
  return <AppShell />;
}

function AdminOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user?.role === 'admin' ? <>{children}</> : <Navigate to="/my" replace />;
}

function Welcome() {
  const { user, loading } = useAuth();
  const n = Number(useParams().n);
  if (loading) return <div className="boot">Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;
  const step = welcomeStep(user);
  if (!step) return <Navigate to="/my" replace />;
  if (step !== n) return <Navigate to={`/welcome/${step}`} replace />;
  return <FirstSignIn step={step} />;
}

export function App() {
  const { user, loading } = useAuth();
  return (
    <Routes>
      <Route
        path="/login"
        element={user && !loading ? <Navigate to="/my" replace /> : <Login />}
      />
      <Route path="/welcome/:n" element={<Welcome />} />
      <Route element={<Guard />}>
        <Route path="/my" element={<MyTasks />} />
        <Route path="/assigned" element={<AssignedByMe />} />
        <Route path="/new" element={<NewTask />} />
        <Route path="/t/:code" element={<TaskDetail />} />
        <Route path="/t/:code/update" element={<UpdateTask />} />
      </Route>
      <Route element={<Guard manage />}>
        <Route path="/review" element={<ReviewMeeting />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/minutes" element={<MinutesList />} />
        <Route path="/minutes/:id" element={<MinutesDetail />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/settings/import" element={<AdminOnly><ImportUsers /></AdminOnly>} />
      </Route>
      <Route path="*" element={<Navigate to="/my" replace />} />
    </Routes>
  );
}
