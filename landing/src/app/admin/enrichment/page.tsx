"use client";
import { useCallback, useEffect, useState } from "react";
import AdminGuard from "@/components/admin/AdminGuard";
import { addManualVideo, approveEnrichment, bulkApproveEnrichment, duplicateGroups, enrichmentItems, enrichmentJobs, enrichmentOverview, mergeDuplicate, rejectEnrichment, reviewDuplicate, runEnrichment, updateVideo, type DuplicateGroup, type Enrichment, type EnrichmentPage } from "@/lib/enrichment";

const FIELDS = ["title", "language", "script", "category", "tags", "poet", "reciter", "description", "personalities", "occasions"] as const;
const label = (v: string) => v[0].toUpperCase() + v.slice(1);
const preview = (content?: { lines: string[] }[]) => (content || []).flatMap(s => s.lines || []).slice(0, 3).join(" / ") || "No lyrics preview";

function ReviewEditor({ item, done }: { item: Enrichment; done: () => void }) {
  const [values, setValues] = useState<Record<string, unknown>>({ ...(item.suggestions || {}) }); const [chosen, setChosen] = useState<Record<string, boolean>>({}); const [error, setError] = useState("");
  const update = (key: string, value: string) => setValues(v => ({ ...v, [key]: ["tags", "personalities", "occasions"].includes(key) ? value.split(",").map(x => x.trim()).filter(Boolean) : value }));
  async function save() { try { const fields = Object.fromEntries(FIELDS.filter(f => chosen[f]).map(f => [f, values[f]])); await approveEnrichment(item._id, fields); done(); } catch (e) { setError((e as Error).message); } }
  async function manual() { const url = window.prompt("YouTube URL"); if (url) { try { await addManualVideo(item._id, url); done(); } catch (e) { setError((e as Error).message); } } }
  return <div className="mt-3 rounded-lg bg-surface-container p-3 text-left"><div className="text-xs text-outline mb-2">Original title: {item.kalaam?.title || "—"}</div>{FIELDS.map(f => <label key={f} className="grid grid-cols-[auto_90px_1fr] gap-2 items-center mb-2 text-sm"><input type="checkbox" checked={!!chosen[f]} onChange={e => setChosen(s => ({ ...s, [f]: e.target.checked }))} /><span>{label(f)}</span><input className="rounded hairline px-2 py-1 bg-white" value={Array.isArray(values[f]) ? values[f].join(", ") : String(values[f] ?? "")} onChange={e => update(f, e.target.value)} /></label>)}{error ? <p className="text-red-700 mb-2">{error}</p> : null}<button onClick={save} className="rounded bg-primary text-on-primary px-3 py-1.5 text-sm">Approve selected fields</button><div className="mt-5"><div className="font-medium mb-2">YouTube candidates</div>{(item.videoSuggestions || []).map(video => <div key={video.videoId} className="flex gap-3 items-center border-t border-outline-variant/40 py-2"><img src={video.thumbnail} alt="" className="w-24 h-14 object-cover rounded" /><div className="min-w-0 flex-1"><a href={video.url} target="_blank" rel="noreferrer" className="underline block truncate">{video.title}</a><div className="text-xs text-outline">{video.channelName} · {video.duration || "duration unavailable"} · {video.status}</div></div><button className="text-xs underline" onClick={() => updateVideo(item._id, video.videoId, "verified").then(done)}>Verify</button><button className="text-xs underline text-red-700" onClick={() => updateVideo(item._id, video.videoId, "rejected").then(done)}>Reject</button></div>)}<button onClick={manual} className="text-sm underline mt-2">Attach manual YouTube URL</button></div></div>;
}

function DuplicateManager() {
  const [groups, setGroups] = useState<DuplicateGroup[]>([]); const [error, setError] = useState(""); const load = useCallback(() => duplicateGroups().then(r => setGroups(r.groups)).catch(e => setError(e.message)), []); useEffect(() => { load(); }, [load]);
  async function review(id: string, status: "confirmed" | "rejected") { try { await reviewDuplicate(id, status); await load(); } catch (e) { setError((e as Error).message); } }
  async function merge(group: DuplicateGroup, match: DuplicateGroup["matches"][number]) { const primary = window.prompt("Primary kalaam ID", match.source._id); if (!primary || !window.confirm("Merge explicitly? The duplicate will be hidden and a full backup retained.")) return; const duplicate = primary === match.source._id ? match.target._id : match.source._id; try { await mergeDuplicate(group.groupId, primary, duplicate); await load(); } catch (e) { setError((e as Error).message); } }
  return <section className="mt-10"><h2 className="text-xl font-semibold mb-3">Duplicate manager</h2>{error ? <p className="text-red-700 mb-2">{error}</p> : null}{groups.length === 0 ? <p className="text-outline">No pending duplicate groups.</p> : groups.map(g => <div key={g.groupId} className="rounded-xl hairline bg-white p-4 mb-3"><div className="text-xs text-outline mb-2">Group {g.groupId}</div><div className="text-xs mb-2">{g.records.map(r => <span key={r._id} className="mr-3">{r.title} — {r.language || "unknown"} / {r.script || "unknown"}</span>)}</div>{g.matches.map(m => <div key={m._id} className="border-t border-outline-variant/40 py-3"><div className="font-medium">{m.source.title} ↔ {m.target.title}</div><div className="text-sm text-outline">{Math.round(m.score * 100)}% · {m.classification} · {m.confidence} confidence · {m.reason}</div><div className="text-xs mt-1">{preview(m.source.content)}<br />{preview(m.target.content)}</div><div className="mt-2 space-x-3 text-sm"><button className="underline" onClick={() => review(m._id, "confirmed")}>Confirm</button><button className="underline text-red-700" onClick={() => review(m._id, "rejected")}>Reject</button><button className="underline" onClick={() => merge(g, m)}>Merge with explicit primary</button></div></div>)}</div>)}</section>;
}

function LegacyDashboard() {
  const [data, setData] = useState<EnrichmentPage | null>(null); const [overview, setOverview] = useState<Record<string, unknown> | null>(null); const [status, setStatus] = useState(""); const [selected, setSelected] = useState<string[]>([]); const [open, setOpen] = useState<string | null>(null); const [jobs, setJobs] = useState<Array<{ _id: string; type: string; status: string; currentStage?: string; processed: number; total: number }>>([]); const [error, setError] = useState("");
  const load = useCallback(() => Promise.all([enrichmentItems({ status: status || undefined }), enrichmentOverview(), enrichmentJobs()]).then(([items, stats, jobData]) => { setData(items); setOverview(stats); setJobs(jobData.jobs); }).catch(e => setError(e.message)), [status]); useEffect(() => { load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [load]);
  async function process(stage: string) { try { await runEnrichment(stage); await load(); } catch (e) { setError((e as Error).message); } }
  async function bulk() { try { await bulkApproveEnrichment(selected, {}); setSelected([]); await load(); } catch (e) { setError((e as Error).message); } }
  return <div><div className="flex items-center justify-between mb-5"><h1 className="text-2xl font-bold text-primary">Content enrichment</h1><a href="/admin" className="underline text-sm">Back to kalaams</a></div>{overview ? <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">{[["Total", overview.total], ["Needs review", (overview.statuses as Record<string, number>)?.needs_review || 0], ["Pending", (overview.statuses as Record<string, number>)?.pending || 0], ["Duplicates", overview.duplicateGroups], ["Missing video", overview.missingVideo]].map(([k, v]) => <div key={String(k)} className="rounded-xl hairline bg-white p-3"><div className="text-xs text-outline">{String(k)}</div><div className="text-xl font-semibold">{String(v)}</div></div>)}</div> : null}<div className="flex flex-wrap gap-2 mb-3"><button onClick={() => process("scan")} className="rounded-lg bg-primary text-on-primary px-3 py-2">Scan / detect language</button><button onClick={() => process("detect-duplicates")} className="rounded-lg hairline px-3 py-2">Detect duplicates</button><button onClick={() => process("generate-metadata")} className="rounded-lg hairline px-3 py-2">Generate metadata</button><button onClick={() => process("find-videos")} className="rounded-lg hairline px-3 py-2">Find videos</button><select value={status} onChange={e => setStatus(e.target.value)} className="rounded-lg hairline px-3 py-2"><option value="">All statuses</option>{["pending", "processing", "needs_review", "approved", "rejected", "failed"].map(s => <option key={s} value={s}>{s}</option>)}</select>{selected.length ? <button onClick={bulk} className="rounded-lg hairline px-3 py-2">Bulk approve selected</button> : null}</div>{jobs.filter(j => ["queued", "running"].includes(j.status)).map(j => <div key={j._id} className="text-sm text-outline mb-2">Job {j.type}: {j.status} {j.currentStage || ""} {j.total ? `${j.processed}/${j.total}` : ""}</div>)}{error ? <p className="text-red-700 mb-4">{error}</p> : null}{!data ? <p>Loading…</p> : <div className="overflow-x-auto bg-white rounded-xl hairline"><table className="w-full text-sm"><thead className="text-left text-outline"><tr><th className="p-3" /><th className="p-3">Kalaam</th><th className="p-3">Language / script</th><th className="p-3">Status</th><th className="p-3 text-right">Review</th></tr></thead><tbody>{data.items.map(item => <tr key={item._id} className="border-t border-outline-variant/40 align-top"><td className="p-3"><input type="checkbox" checked={selected.includes(item._id)} onChange={e => setSelected(s => e.target.checked ? [...s, item._id] : s.filter(id => id !== item._id))} /></td><td className="p-3 font-medium">{item.kalaam?.title || "—"}</td><td className="p-3">{item.language || "—"} / {item.script || "—"}</td><td className="p-3">{item.status}</td><td className="p-3 text-right">{item.status === "needs_review" ? <><button className="underline" onClick={() => setOpen(open === item._id ? null : item._id)}>Edit fields</button><button className="ml-3 text-red-700 underline" onClick={() => rejectEnrichment(item._id).then(load)}>Reject</button>{open === item._id ? <ReviewEditor item={item} done={load} /> : null}</> : null}</td></tr>)}</tbody></table></div>}<DuplicateManager /></div>;
}
function Dashboard() {
  const [data, setData] = useState<EnrichmentPage | null>(null);
  const [page, setPage] = useState(1);
  const [overview, setOverview] = useState<Record<string, unknown> | null>(null);
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Array<{ _id: string; type: string; status: string; currentStage?: string; processed: number; total: number }>>([]);
  const [busyStage, setBusyStage] = useState<string | null>(null);
  const [error, setError] = useState("");
  const selectedEnrichmentIds = Object.keys(selected);
  const selectedKalaamIds = Object.values(selected);
  const pageIds = data?.items.map(item => item._id) || [];
  const allPageSelected = pageIds.length > 0 && pageIds.every(id => selected[id]);
  const totalPages = data ? Math.max(1, Math.ceil(data.total / 25)) : 1;
  const firstItem = data?.total ? (page - 1) * 25 + 1 : 0;
  const lastItem = data ? Math.min(page * 25, data.total) : 0;
  const load = useCallback(() => Promise.all([
    enrichmentItems({ page, limit: 25, status: status || undefined }),
    enrichmentOverview(),
    enrichmentJobs(),
  ]).then(([items, stats, jobData]) => { setData(items); setOverview(stats); setJobs(jobData.jobs); }).catch(e => setError(e.message)), [page, status]);

  useEffect(() => { load(); const timer = setInterval(load, 15000); return () => clearInterval(timer); }, [load]);
  useEffect(() => { setPage(1); }, [status]);
  function togglePage() {
    setSelected(current => {
      const next = { ...current };
      if (allPageSelected) pageIds.forEach(id => delete next[id]);
      else data?.items.forEach(item => { if (item.kalaam?._id) next[item._id] = item.kalaam._id; });
      return next;
    });
  }
  async function process(stage: string) {
    if (!selectedKalaamIds.length) return;
    setError(""); setBusyStage(stage);
    try { await runEnrichment(stage, selectedKalaamIds); await load(); } catch (e) { setError((e as Error).message); } finally { setBusyStage(null); }
  }
  async function bulk() {
    try { await bulkApproveEnrichment(selectedEnrichmentIds, {}); setSelected({}); await load(); } catch (e) { setError((e as Error).message); }
  }
  const actionClass = "inline-flex items-center justify-center rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-on-primary shadow-sm transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-45";
  const secondaryActionClass = "inline-flex items-center justify-center rounded-lg bg-secondary-container px-3 py-2 text-sm font-semibold text-on-secondary-container shadow-sm transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-45";
  return <div>
    <div className="flex items-center justify-between mb-5"><h1 className="text-2xl font-bold text-primary">Content enrichment</h1><a href="/admin" className="underline text-sm">Back to kalaams</a></div>
    {overview ? <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">{[["Total", overview.total], ["Needs review", (overview.statuses as Record<string, number>)?.needs_review || 0], ["Pending", (overview.statuses as Record<string, number>)?.pending || 0], ["Duplicates", overview.duplicateGroups], ["Missing video", overview.missingVideo]].map(([k, v]) => <div key={String(k)} className="rounded-xl hairline bg-white p-3"><div className="text-xs text-outline">{String(k)}</div><div className="text-xl font-semibold">{String(v)}</div></div>)}</div> : null}
    <section className="rounded-xl hairline bg-white p-4 mb-5"><div className="flex flex-wrap items-center gap-2">
      <button disabled={!selectedKalaamIds.length || !!busyStage} onClick={() => process("scan")} className={actionClass}>{busyStage === "scan" ? "Scanning…" : "Scan / detect language"}</button>
      <button disabled={!selectedKalaamIds.length || !!busyStage} onClick={() => process("detect-duplicates")} className={secondaryActionClass}>{busyStage === "detect-duplicates" ? "Detecting…" : "Detect duplicates"}</button>
      <button disabled={!selectedKalaamIds.length || !!busyStage} onClick={() => process("generate-metadata")} className={secondaryActionClass}>{busyStage === "generate-metadata" ? "Generating…" : "Generate metadata"}</button>
      <button disabled={!selectedKalaamIds.length || !!busyStage} onClick={() => process("find-videos")} className={secondaryActionClass}>{busyStage === "find-videos" ? "Finding…" : "Find videos"}</button>
      {selectedEnrichmentIds.length ? <button onClick={bulk} className={actionClass}>Approve selected ({selectedEnrichmentIds.length})</button> : null}
    </div><div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-outline"><span>{selectedEnrichmentIds.length ? `${selectedEnrichmentIds.length} selected` : "Select Kalaams below to run a pipeline stage"}</span>{selectedEnrichmentIds.length ? <button onClick={() => setSelected({})} className="underline">Clear selection</button> : null}{busyStage ? <span aria-live="polite">Job queued…</span> : null}</div></section>
    <div className="flex flex-wrap items-center justify-between gap-3 mb-3"><div className="flex items-center gap-2 text-sm"><button onClick={togglePage} className="underline">{allPageSelected ? "Deselect page" : "Select page"}</button><span className="text-outline">({pageIds.length} visible)</span></div><select aria-label="Filter by status" value={status} onChange={e => setStatus(e.target.value)} className="rounded-lg hairline bg-white px-3 py-2 text-sm"><option value="">All statuses</option>{["pending", "processing", "needs_review", "approved", "rejected", "failed"].map(s => <option key={s} value={s}>{s}</option>)}</select></div>
    {jobs.filter(j => ["queued", "running"].includes(j.status)).map(j => <div key={j._id} className="text-sm text-outline mb-2">Job {j.type}: {j.status} {j.currentStage || ""} {j.total ? `${j.processed}/${j.total}` : ""}</div>)}
    {error ? <p className="text-red-700 mb-4" role="alert">{error}</p> : null}
    {!data ? <p>Loading…</p> : <><div className="overflow-x-auto bg-white rounded-xl hairline"><table className="w-full text-sm"><thead className="text-left text-outline"><tr><th className="p-3"><input type="checkbox" aria-label="Select visible Kalaams" checked={allPageSelected} onChange={togglePage} /></th><th className="p-3">Kalaam</th><th className="p-3">Language / script</th><th className="p-3">Status</th><th className="p-3 text-right">Review</th></tr></thead><tbody>{data.items.map(item => <tr key={item._id} className="border-t border-outline-variant/40 align-top"><td className="p-3"><input type="checkbox" aria-label={`Select ${item.kalaam?.title || "Kalaam"}`} checked={!!selected[item._id]} onChange={e => setSelected(current => { const next = { ...current }; if (e.target.checked && item.kalaam?._id) next[item._id] = item.kalaam._id; else delete next[item._id]; return next; })} /></td><td className="p-3 font-medium">{item.kalaam?.title || "—"}</td><td className="p-3">{item.language || "—"} / {item.script || "—"}</td><td className="p-3">{item.status}</td><td className="p-3 text-right">{item.status === "needs_review" ? <><button className="underline" onClick={() => setOpen(open === item._id ? null : item._id)}>Edit fields</button><button className="ml-3 text-red-700 underline" onClick={() => rejectEnrichment(item._id).then(load)}>Reject</button>{open === item._id ? <ReviewEditor item={item} done={load} /> : null}</> : null}</td></tr>)}</tbody></table></div><div className="flex items-center justify-between gap-3 mt-4 text-sm"><span className="text-outline">Showing {firstItem}–{lastItem} of {data.total}</span><div className="flex gap-2"><button disabled={page <= 1} onClick={() => setPage(value => value - 1)} className={secondaryActionClass}>Previous</button><span className="px-2 py-2 text-outline">Page {page} of {totalPages}</span><button disabled={page >= totalPages} onClick={() => setPage(value => value + 1)} className={secondaryActionClass}>Next</button></div></div></>}
    <DuplicateManager />
  </div>;
}

export default function EnrichmentPage() { return <AdminGuard>{() => <Dashboard />}</AdminGuard>; }
