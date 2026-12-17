// Google Sheets timecards, as React state (migration 0059, timecard-push).
// Who has a pay log linked, how each person's last pushed days came out, and
// queueTimecard(): called by the store whenever a timer or timesheet entry is
// saved, changed or deleted. Pushes are batched for a moment (stopping a timer
// and fixing its note right after is one push) and sent whole-day, so a retry
// is always safe. Nothing here ever blocks saving the time itself.
import { useState, useEffect, useCallback, useRef } from 'react';
import { isConfigured, listTimecardLinks, listTimecardDays, pushTimecards } from './backend/supabase.js';
import { localISO } from './dates.js';

const WAIT_MS = 2500;

export function useTimecards({ orgId, demoMode }) {
  const [timecardLinks, setLinks] = useState([]);            // [{ operatorId, fileId, fileName }]
  const [timecardDays, setDays] = useState({});              // `${operatorId}|${date}` → { status, message, hours, syncedAt }
  const [timecardBusy, setBusy] = useState(false);
  const pending = useRef(new Map());
  const timer = useRef(null);
  const linksRef = useRef([]);
  useEffect(() => { linksRef.current = timecardLinks; }, [timecardLinks]);

  const live = !demoMode && isConfigured() && !!orgId;

  const refreshTimecards = useCallback(async () => {
    if (!live) return;
    const since = new Date(); since.setDate(since.getDate() - 70);
    const [links, days] = await Promise.all([
      listTimecardLinks(orgId).catch(() => []),
      listTimecardDays(orgId, { since: localISO(since) }).catch(() => []),
    ]);
    setLinks(links);
    const m = {};
    for (const d of days) m[`${d.operatorId}|${d.date}`] = d;
    setDays(m);
  }, [live, orgId]);

  useEffect(() => {
    setLinks([]); setDays({});
    pending.current.clear();
    refreshTimecards();
  }, [refreshTimecards]);

  const record = useCallback((results) => {
    if (!results?.length) return;
    setDays((m) => {
      const next = { ...m };
      for (const r of results) next[`${r.operatorId}|${r.date}`] = { ...r, syncedAt: new Date().toISOString() };
      return next;
    });
  }, []);

  const flush = useCallback(async () => {
    timer.current = null;
    const days = [...pending.current.values()];
    pending.current.clear();
    if (!days.length || !live) return;
    setBusy(true);
    try { const r = await pushTimecards(days); record(r?.results); }
    catch (e) { record(days.map((d) => ({ ...d, status: 'error', message: e.message || 'Could not reach the timecards service' }))); }
    finally { setBusy(false); }
  }, [live, record]);

  // a person's day changed: send it (soon). Only people with a linked pay log.
  const queueTimecard = useCallback((operatorId, date) => {
    if (!live || !operatorId || !date) return;
    if (!linksRef.current.some((l) => l.operatorId === operatorId)) return;
    const day = String(date).slice(0, 10);
    pending.current.set(`${operatorId}|${day}`, { operatorId, date: day });
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, WAIT_MS);
  }, [live, flush]);

  // send these days now (the "retry" on the timesheet)
  const retryTimecards = useCallback(async (days) => {
    if (!live || !days?.length) return null;
    setBusy(true);
    try { const r = await pushTimecards(days); record(r?.results); return r; }
    finally { setBusy(false); }
  }, [live, record]);

  useEffect(() => () => clearTimeout(timer.current), []);

  return { timecardLinks, timecardDays, timecardBusy, queueTimecard, retryTimecards, refreshTimecards };
}
