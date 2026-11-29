import { useEffect, useMemo, useState, type ReactNode } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from '../../lib/firebase';
import { fetchUsageStatistics, fetchUserUsageStatistics, NotFoundError, type OperationStats, type Period, type TopAccount, type UsageStatistics, type UserUsageStatistics } from '../../lib/adminClient';

const PERIODS: Period[] = [7, 30, 90];
const number = (n: number) => n.toLocaleString('fr-FR');
const percent = (n: number) => `${(n * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
/** Bucket upper bound; null means the call reached the timeout bucket. */
const bound = (ms: number | null) => ms === null ? '—' : ms < 1000 ? `< ${ms} ms` : `≤ ${ms / 1000} s`;
const size = (bytes: number) => bytes < 1024 * 1024 ? `${(bytes / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Ko` : `${(bytes / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`;
const duration = (ms: number) => ms < 60_000 ? `${(ms / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} s` : `${(ms / 60_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} min`;

function Block({ title, children }: { title: string; children: ReactNode }) {
  return <section className="admin-block"><h2>{title}</h2>{children}</section>;
}

function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <p className="admin-empty">{empty}</p>;
  return (
    <div className="admin-scroll">
      <table className="admin-table">
        <thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const accountRows = (list: TopAccount[]) => list.map(a => [a.email ?? <code>{a.uid}</code>, number(a.calls), duration(a.totalMs)]);

/** The five statistics blocks, from an already-loaded response. */
export function StatisticsView({ stats }: { stats: UsageStatistics }) {
  const operationNames = [...new Set(stats.operationsPerDay.flatMap(d => Object.keys(d.operations)))].sort();
  const days = [...stats.operationsPerDay].reverse();
  return (
    <>
      <Block title="Comptes">
        <dl className="admin-figures">
          <div><dt>Comptes</dt><dd>{number(stats.accounts.total)}</dd></div>
          <div><dt>Actifs sur 7 jours</dt><dd>{number(stats.accounts.active7)}</dd></div>
          <div><dt>Actifs sur 30 jours</dt><dd>{number(stats.accounts.active30)}</dd></div>
        </dl>
      </Block>
      <Block title="Opérations par jour">
        <Table empty="Aucune opération sur la période."
          head={['Jour (UTC)', ...operationNames, 'Total']}
          rows={operationNames.length ? days.map(d => [d.day, ...operationNames.map(op => number(d.operations[op] ?? 0)), number(Object.values(d.operations).reduce((a, b) => a + b, 0))]) : []} />
      </Block>
      <Block title="Erreurs et durées">
        <Table empty="Aucune opération sur la période."
          head={['Opération', 'Appels', "Taux d'erreur", 'Refusées', 'Délais dépassés', 'Médiane', '95e centile']}
          rows={stats.operations.map((o: OperationStats) => [<code>{o.operation}</code>, number(o.calls), percent(o.errorRate), number(o.outcomes.refused), number(o.outcomes.timeout), bound(o.p50Ms), bound(o.p95Ms)])} />
        <p className="admin-note">Taux d'erreur = (en échec + délais dépassés) / appels. Médiane et centile sont estimés par tranche de durée.</p>
        <h3>Rejets d'authentification</h3>
        <p>{number(stats.authRejects.reduce((sum, d) => sum + d.count, 0))} sur la période, dont {number(stats.authRejects[stats.authRejects.length - 1]?.count ?? 0)} aujourd'hui.</p>
      </Block>
      <Block title="Dix plus gros comptes">
        <div className="admin-columns">
          <div><h3>En appels</h3><Table empty="Aucun compte actif." head={['Compte', 'Appels', 'Durée cumulée']} rows={accountRows(stats.topAccounts.byCalls)} /></div>
          <div><h3>En durée cumulée</h3><Table empty="Aucun compte actif." head={['Compte', 'Appels', 'Durée cumulée']} rows={accountRows(stats.topAccounts.byDuration)} /></div>
        </div>
      </Block>
      <Block title="Stockage">
        <dl className="admin-figures">
          <div><dt>Projets</dt><dd>{number(stats.storage.projects)}</dd></div>
          <div><dt>Taille des modèles</dt><dd>{size(stats.storage.modelBytes)}</dd></div>
        </dl>
        {stats.storage.unsizedProjects > 0 && <p className="admin-note">{number(stats.storage.unsizedProjects)} projet(s) jamais resauvegardé(s) depuis la mesure ne sont pas comptés dans la taille.</p>}
      </Block>
    </>
  );
}

export function UserStatisticsView({ stats }: { stats: UserUsageStatistics }) {
  const { totals } = stats;
  const names = [...new Set(stats.operationsPerDay.flatMap(day => Object.keys(day.operations)))].sort();
  const recordedCalls = stats.operationsPerDay.reduce((sum, day) =>
    sum + Object.values(day.operations).reduce((daily, count) => daily + count, 0), 0);
  const rows = [...stats.operationsPerDay].reverse().map(day =>
    [day.day, ...names.map(name => number(day.operations[name] ?? 0)), number(day.calls)]);
  return (
    <>
      <Block title={stats.email}>
        <p>Du {stats.period.from} au {stats.period.to} (UTC)</p>
        <dl className="admin-figures">
          <div><dt>Appels</dt><dd>{number(totals.calls)}</dd></div>
          <div><dt>Durée cumulée</dt><dd>{duration(totals.totalMs)}</dd></div>
          <div><dt>Taux d’erreur</dt><dd>{percent(totals.errorRate)}</dd></div>
          <div><dt>Refus</dt><dd>{number(totals.outcomes.refused)}</dd></div>
          <div><dt>Délais dépassés</dt><dd>{number(totals.outcomes.timeout)}</dd></div>
        </dl>
      </Block>
      <Block title="Opérations par jour">
        <Table head={['Jour (UTC)', ...names, 'Total']} rows={totals.calls ? rows : []}
          empty="Aucune opération sur la période." />
        {recordedCalls < totals.calls && <p className="admin-note">Certains appels anciens figurent uniquement dans le total.</p>}
      </Block>
    </>
  );
}

/** /admin: read-only usage statistics. Anyone the server does not confirm as administrator sees "not found". */
export default function AdminPage() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [days, setDays] = useState<Period>(30);
  const [tab, setTab] = useState('global');
  const [email, setEmail] = useState('');
  const [refresh, setRefresh] = useState(0);
  const request = useMemo(() => ({ user, tab, days, email, refresh }), [user, tab, days, email, refresh]);
  const [response, setResponse] = useState<{
    request: typeof request;
    stats?: UsageStatistics | UserUsageStatistics | null;
    error?: Error;
  }>();
  const current = response?.request === request ? response : undefined;

  useEffect(() => onAuthStateChanged(auth, next => {
    setUser(next);
    setEmail('');
    setTab('global');
  }), []);
  useEffect(() => {
    if (!request.user || (request.tab === 'user' && !request.email)) return;
    let active = true;
    const pending = request.tab === 'user'
      ? fetchUserUsageStatistics(request.user, request.days, request.email)
      : fetchUsageStatistics(request.user, request.days);
    pending.then(
      stats => { if (active) setResponse({ request, stats }); },
      error => { if (active) setResponse({ request, error }); },
    );
    return () => { active = false; };
  }, [request]);

  if (user === null || current?.error instanceof NotFoundError) {
    return <main className="admin-page"><h1>Introuvable</h1><p><a href="/">Retour à skAItch</a></p></main>;
  }
  const stats = current?.stats;
  const status = current?.error ? <p role="alert">{current.error.message}</p>
    : !current ? <p role="status">Chargement…</p>
    : stats === null ? <p role="status">Aucun compte trouvé pour cette adresse.</p> : null;

  return (
    <main className="admin-page">
      <header className="admin-header">
        <h1>Administration</h1>
        <div className="admin-actions">
          <div role="group" aria-label="Période" className="admin-periods">
            {PERIODS.map(p => <button key={p} className="btn" aria-pressed={days === p} onClick={() => setDays(p)}>{p} jours</button>)}
          </div>
          <button className="btn" disabled={!user || (tab === 'user' && !email)} onClick={() => setRefresh(n => n + 1)}>Actualiser</button>
          <a className="btn" href="/">Retour</a>
        </div>
      </header>
      <Tabs.Root value={tab} onValueChange={setTab}>
        <Tabs.List aria-label="Statistiques" className="admin-actions admin-tabs">
          <Tabs.Trigger className="btn" value="global">Vue d’ensemble</Tabs.Trigger>
          <Tabs.Trigger className="btn" value="user" disabled={!user}>Utilisateur</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="global">
          {status}
          {stats && !('email' in stats) && <StatisticsView stats={stats} />}
        </Tabs.Content>
        <Tabs.Content value="user">
          <form className="admin-actions admin-tabs" onSubmit={event => {
            event.preventDefault();
            const address = new FormData(event.currentTarget).get('email');
            if (typeof address === 'string') {
              setEmail(address.trim());
              setRefresh(n => n + 1);
            }
          }}>
            <label htmlFor="admin-email">Adresse e-mail</label>
            <input className="admin-email" id="admin-email" name="email" type="email" defaultValue={email} required maxLength={254} />
            <button className="btn" type="submit">Rechercher</button>
          </form>
          {email && status}
          {stats && 'email' in stats && <UserStatisticsView stats={stats} />}
        </Tabs.Content>
      </Tabs.Root>
    </main>
  );
}
