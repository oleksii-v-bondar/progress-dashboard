import { useState } from 'react';
import { api } from '../../api/client';
import { errorMessage, useAsync } from '../../hooks/useAsync';
import { gymViews, Navigate } from './nav';
import { PHASES } from './phases';

export function GymHistoryView({ onNavigate }: { onNavigate: Navigate }) {
  const { data: sessions, loading, error, reload } = useAsync(() => api.gymSessions(), []);
  const [actionError, setActionError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const remove = async (id: string) => {
    if (!confirm('Delete this session?')) return;
    setActionError(null);
    try {
      await api.gymDeleteSession(id);
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      reload();
    }
  };

  const exportProgress = async () => {
    setExporting(true);
    setActionError(null);
    try {
      const data = await api.gymExportProgress();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `gym-progress-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="gym-page">
      <div className="gym-row gym-row--between gym-wrap">
        <h2 className="gym-title">Workout history</h2>
        <button className="gym-btn gym-btn--secondary" disabled={exporting} onClick={exportProgress}>
          {exporting ? 'Exporting…' : 'Export JSON'}
        </button>
      </div>
      {error && <div className="gym-error">{error}</div>}
      {actionError && <div className="gym-error">{actionError}</div>}
      {loading && !sessions && <div className="gym-muted">Loading…</div>}
      {sessions?.length === 0 && <div className="gym-card"><div className="gym-muted">No finished sessions yet.</div></div>}
      {sessions?.map((s) => (
        <div key={s.id} className="gym-list-row">
          <button style={{ flex: 1, textAlign: 'left' }} onClick={() => onNavigate(gymViews.historyDetail(s.id))}>
            <div style={{ fontWeight: 500 }}>
              {s.day_name}
              {s.phase && <span className="gym-badge" style={{ marginLeft: 8 }}>{PHASES[s.phase].label}</span>}
            </div>
            <div className="gym-muted">{new Date(s.finished_at!).toLocaleString()} · {s.set_count} sets</div>
          </button>
          <button className="gym-btn gym-btn--danger" onClick={() => remove(s.id)}>Delete</button>
        </div>
      ))}
    </div>
  );
}
