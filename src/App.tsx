import { useEffect, useState, useCallback } from 'react';
import { DateTime } from 'luxon';
import { sb, visitorId, Game, nextReset, loadStore, saveStore, isDone, setDone } from './lib';

const vid = visitorId();
type Tab = 'my' | 'discover' | 'add' | 'settings';

const LABELS: Record<Tab, string> = {
  my: 'My Games',
  discover: 'Discover',
  add: 'Add Game',
  settings: 'Settings',
};

function Hero() {
  return (
    <svg className="art" viewBox="0 0 120 120" aria-hidden="true">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#60a5fa" />
          <stop offset="1" stopColor="#1d4ed8" />
        </linearGradient>
      </defs>
      <rect width="120" height="120" rx="26" fill="url(#g)" />
      {[0, 1, 2].flatMap((r) =>
        [0, 1, 2].map((c) => (
          <rect
            key={r + '-' + c}
            x={16 + c * 32}
            y={16 + r * 32}
            width="26"
            height="26"
            rx="7"
            fill="#fff"
            opacity={(r + c) % 2 ? 0.95 : 0.35}
          />
        ))
      )}
      <path d="M24 30l6 6 11-12" stroke="#2563eb" strokeWidth="4" fill="none" strokeLinecap="round" />
      <path d="M0 104q30-14 60 0t60 0v16H0z" fill="#fff" opacity=".18" />
    </svg>
  );
}

function AddForm({ onDone, toast }: { onDone: (s: string) => void; toast: (m: string) => void }) {
  const [f, setF] = useState({ name: '', url: '', time: '09:00', tz: 'Asia/Kolkata', desc: '' });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });

  const submit = async () => {
    try {
      new URL(f.url);
    } catch {
      return toast('Enter a valid URL (https://…)');
    }
    if (f.tz && !DateTime.local().setZone(f.tz).isValid) return toast('Invalid timezone');
    const { data, error } = await sb.rpc('submit_game', {
      p_visitor: vid,
      p_name: f.name,
      p_url: f.url,
      p_desc: f.desc || null,
      p_reset: f.time || null,
      p_tz: f.tz || null,
    });
    if (error) toast(error.message);
    else onDone(data.status);
  };

  return (
    <>
      <h2>Add a game</h2>
      Name
      <input value={f.name} onChange={set('name')} />
      Website URL
      <input value={f.url} onChange={set('url')} placeholder="https://" />
      Reset time (optional)
      <input type="time" value={f.time} onChange={set('time')} />
      Timezone (optional, e.g. Europe/London)
      <input value={f.tz} onChange={set('tz')} />
      Description (optional)
      <textarea value={f.desc} onChange={set('desc')} />
      <button className="pri" onClick={submit}>Submit</button>
    </>
  );
}

function Settings({ mine, reload, toast }: { mine: Game[]; reload: () => void; toast: (m: string) => void }) {
  const exp = () => {
    const b = new Blob(
      [JSON.stringify({ version: 1, games: mine.map((g) => g.id), done: loadStore() })],
      { type: 'application/json' }
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = 'daily-games-backup.json';
    a.click();
  };

  const imp = async (e: any) => {
    try {
      const j = JSON.parse(await e.target.files[0].text());
      for (const id of j.games || []) {
        await sb.rpc('set_favourite', { p_visitor: vid, p_game: id, p_on: true });
      }
      if (j.done) saveStore(j.done);
      reload();
      toast('Imported');
    } catch {
      toast('Invalid backup file');
    }
  };

  return (
    <>
      <h2>Settings</h2>
      <p className="mu">
        Favourites are saved in Supabase against an anonymous ID in this browser. If you clear all
        site data, that ID is lost — export a backup to be safe.
      </p>
      <button onClick={exp}>Export JSON</button>{' '}
      <input type="file" accept="application/json" onChange={imp} />
    </>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>('my');
  const [mine, setMine] = useState<Game[]>([]);
  const [all, setAll] = useState<Game[]>([]);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('recent');
  const [store, setStore] = useState(loadStore());
  const [msg, setMsg] = useState('');
  const [, tick] = useState(0);

  const toast = (m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(''), 3000);
  };

  const run = async (p: PromiseLike<{ error: any; data?: any }>, ok?: string) => {
    const r = await p;
    if (r.error) {
      toast(r.error.message);
      return null;
    }
    if (ok) toast(ok);
    return r.data ?? true;
  };

  const loadMine = useCallback(async () => {
    const d = await run(sb.rpc('my_games', { p_visitor: vid }));
    if (d) setMine(d);
  }, []);

  const loadAll = useCallback(async () => {
    const d = await run(sb.rpc('list_games', { p_search: q, p_sort: sort }));
    if (d) setAll(d);
  }, [q, sort]);

  useEffect(() => {
    sb.rpc('track_visit', { p_visitor: vid, p_event: 'session' });
    loadMine();
    const t = setInterval(() => tick((x) => x + 1), 30000);
    const v = () => document.visibilityState === 'visible' && tick((x) => x + 1);
    document.addEventListener('visibilitychange', v);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', v);
    };
  }, []);

  useEffect(() => {
    sb.rpc('track_visit', { p_visitor: vid, p_event: 'page_view' });
  }, [tab]);

  useEffect(() => {
    if (tab === 'discover') loadAll();
  }, [tab, loadAll]);

  const fav = async (id: string, on: boolean) => {
    const ok = await run(
      sb.rpc('set_favourite', { p_visitor: vid, p_game: id, p_on: on }),
      on ? 'Added' : 'Removed'
    );
    if (ok) {
      loadMine();
      if (tab === 'discover') loadAll();
    }
  };

  const toggle = (g: Game) => {
    const s = setDone(store, g.id, !isDone(g, store));
    setStore(s);
    saveStore(s);
  };

  const done = mine.filter((g) => isDone(g, store)).length;
  const pct = mine.length ? Math.round((done / mine.length) * 100) : 0;
  const ids = new Set(mine.map((g) => g.id));

  return (
    <>
      <header className="hero">
        <Hero />
        <div>
          <h1>Daily Games</h1>
          <p>All your daily puzzles in one checklist</p>
        </div>
      </header>

      <nav>
        {(['my', 'discover', 'add', 'settings'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {LABELS[t]}
          </button>
        ))}
      </nav>

      <main>
        {tab === 'my' && (
          <>
            {!mine.length ? (
              <div className="card welcome">
                <Hero />
                <div>
                  <h2>Welcome 👋</h2>
                  <p>
                    Pick the daily puzzles you play. No account needed — we use an anonymous ID
                    stored in your browser.
                  </p>
                  <button className="pri" onClick={() => setTab('discover')}>Discover Games</button>{' '}
                  <button onClick={() => setTab('add')}>Add a Game</button>
                </div>
              </div>
            ) : (
              <>
                <p>
                  {done}/{mine.length} completed · {mine.length - done} pending · {pct}%
                </p>
                <div className="bar">
                  <div style={{ width: pct + '%' }} />
                </div>
                {pct === 100 && <p>🎉 All done for today — nice work!</p>}

                {mine.map((g) => {
                  const n = nextReset(g);
                  const d = isDone(g, store);
                  return (
                    <div className="card" key={g.id}>
                      <span className="av">{g.name[0]}</span>
                      <div>
                        <b>{g.name}</b>{' '}
                        <span className="mu">
                          {d ? 'Completed' : 'Pending'}
                          {g.approval_status === 'pending' ? ' · awaiting approval' : ''}
                        </span>
                        <br />
                        <span className="mu">
                          {g.display_url || 'No URL yet'} ·{' '}
                          {n
                            ? 'Resets in ' + n.diffNow(['hours', 'minutes']).toFormat("h'h' m'm'")
                            : 'Reset time unknown'}
                        </span>
                      </div>
                      <div>
                        <button
                          className={d ? 'on' : ''}
                          onClick={() => toggle(g)}
                          title={d ? 'Click to undo' : 'Mark as completed'}
                        >
                          {d ? '✓ Done' : 'Mark done'}
                        </button>{' '}
                        {g.display_url && (
                          <a href={g.display_url} target="_blank" rel="noopener noreferrer">
                            <button className="pri">Open</button>
                          </a>
                        )}{' '}
                        <button onClick={() => fav(g.id, false)}>Remove</button>
                      </div>
                    </div>
                  );
                })}

                <button
                  onClick={() => {
                    if (confirm("Reset today's progress?")) {
                      const s = { ...store, current: {} };
                      setStore(s);
                      saveStore(s);
                    }
                  }}
                >
                  Reset today's progress
                </button>
              </>
            )}
          </>
        )}

        {tab === 'discover' && (
          <>
            <input placeholder="Search games" value={q} onChange={(e) => setQ(e.target.value)} />
            <button className={sort === 'recent' ? 'on' : ''} onClick={() => setSort('recent')}>Recent</button>{' '}
            <button className={sort === 'popular' ? 'on' : ''} onClick={() => setSort('popular')}>Most favourited</button>

            {all.map((g) => (
              <div className="card" key={g.id}>
                <span className="av">{g.name[0]}</span>
                <div>
                  <b>{g.name}</b>
                  <br />
                  <span className="mu">★ {g.fav_count} · {g.display_url || 'URL not set'}</span>
                </div>
                <div>
                  <button
                    onClick={() => {
                      const r = prompt('What is wrong with this link?');
                      if (r) run(sb.rpc('report_game', { p_visitor: vid, p_game: g.id, p_reason: r }), 'Reported');
                    }}
                  >
                    Report
                  </button>{' '}
                  <button className={ids.has(g.id) ? '' : 'pri'} onClick={() => fav(g.id, !ids.has(g.id))}>
                    {ids.has(g.id) ? 'Remove' : 'Add to My Games'}
                  </button>
                </div>
              </div>
            ))}
            {!all.length && <p className="mu">No games found.</p>}
          </>
        )}

        {tab === 'add' && (
          <AddForm
            toast={toast}
            onDone={(r) => {
              toast(
                r === 'existing'
                  ? 'Already in directory — added to your games'
                  : 'Submitted! Added to your games; public after approval.'
              );
              loadMine();
              setTab('my');
            }}
          />
        )}

        {tab === 'settings' && <Settings mine={mine} reload={loadMine} toast={toast} />}
      </main>

      {msg && <div className="toast">{msg}</div>}
    </>
  );
}