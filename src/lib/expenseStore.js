// The chart of accounts and the bank register, as React state: DB-backed when
// connected, localStorage in demo mode. Kept beside store.js (which composes
// it in) so the receipts-reconciliation surface reads as one piece.
import { useState, useEffect, useCallback, useRef } from 'react';
import {
  isConfigured, listGlAccounts, insertGlAccount, updateGlAccount, importGlAccounts,
  listBankTxns, importBankTxns, updateBankTxn, deleteBankTxn,
} from './backend/supabase.js';
import { DEMO_GL_ACCOUNTS, buildDemoBankTxns } from '../data/expenseDemo.js';

const GL_KEY = 'caliper_gl_v1';
const BTX_KEY = 'caliper_banktxns_v1';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or private */ } };
const localId = (p) => `${p}_${Math.random().toString(36).slice(2, 10)}`;

export function useExpenses({ orgId, isStaff, demoMode }) {
  // 'db' | 'local' | 'unmigrated' (connected, but the 0058 tables are not there yet)
  const [expBackend, setExpBackend] = useState(demoMode ? 'local' : 'db');
  const [glAccounts, setGlAccounts] = useState(() => (demoMode ? load(GL_KEY, DEMO_GL_ACCOUNTS) : []));
  const [bankTxns, setBankTxns] = useState(() => (demoMode ? load(BTX_KEY, null) ?? buildDemoBankTxns() : []));
  const [registerLoading, setRegisterLoading] = useState(false);
  const txnsRef = useRef(bankTxns);
  useEffect(() => { txnsRef.current = bankTxns; }, [bankTxns]);
  useEffect(() => { if (expBackend === 'local') save(GL_KEY, glAccounts); }, [glAccounts, expBackend]);
  useEffect(() => { if (expBackend === 'local') save(BTX_KEY, bankTxns); }, [bankTxns, expBackend]);

  const refreshGl = useCallback(async () => {
    if (!isConfigured() || !orgId) return;
    const rows = await listGlAccounts(orgId).catch(() => null);
    if (rows === null) { setExpBackend('unmigrated'); return; }
    setGlAccounts(rows);
  }, [orgId]);

  const refreshRegister = useCallback(async () => {
    if (!isConfigured() || !orgId || !isStaff) return;
    setRegisterLoading(true);
    try {
      const rows = await listBankTxns(orgId);
      if (rows === null) setExpBackend('unmigrated');
      else setBankTxns(rows);
    } catch { /* leave what we have */ }
    finally { setRegisterLoading(false); }
  }, [orgId, isStaff]);

  useEffect(() => {
    if (!isConfigured() || !orgId) return;
    setGlAccounts([]); setBankTxns([]);
    refreshGl();
    refreshRegister();
  }, [orgId, refreshGl, refreshRegister]);

  const live = expBackend === 'db' && isConfigured() && orgId;

  // ---- chart of accounts ----
  const addGlAccount = useCallback(async (g) => {
    if (!g?.name?.trim()) return null;
    const local = { id: localId('gl'), number: (g.number || '').trim(), name: g.name.trim(), type: g.type || 'Expense', active: true };
    setGlAccounts((l) => [...l, local].sort((a, b) => (a.number || '').localeCompare(b.number || '') || a.name.localeCompare(b.name)));
    if (live) {
      try { const saved = await insertGlAccount(orgId, local); setGlAccounts((l) => l.map((x) => (x.id === local.id ? saved : x))); return saved; }
      catch (e) { setGlAccounts((l) => l.filter((x) => x.id !== local.id)); throw e; }
    }
    return local;
  }, [live, orgId]);

  const setGlActive = useCallback(async (id, active) => {
    setGlAccounts((l) => l.map((x) => (x.id === id ? { ...x, active } : x)));
    if (live && !String(id).startsWith('gl_')) await updateGlAccount(id, { active }).catch(() => {});
  }, [live]);

  // rows: [{ number, name, type }] from a pasted list or an uploaded export
  const importGl = useCallback(async (rows) => {
    if (live) { const n = await importGlAccounts(orgId, rows); await refreshGl(); return n; }
    setGlAccounts((l) => {
      const have = new Set(l.map((g) => (g.number || g.name).toLowerCase()));
      const add = rows.filter((r) => r.name && !have.has(String(r.number || r.name).toLowerCase()))
        .map((r) => ({ id: localId('gl'), number: r.number || '', name: r.name, type: r.type || 'Expense', active: true }));
      return [...l, ...add];
    });
    return rows.length;
  }, [live, orgId, refreshGl]);

  // ---- bank register ----
  // txns as parseBankRegister() returns them. Lines already imported (same
  // fingerprint) are skipped, here and in the database. Returns how many were new.
  const importRegister = useCallback(async (txns) => {
    if (live) { const added = await importBankTxns(orgId, txns); await refreshRegister(); return added; }
    const have = new Set(txnsRef.current.map((t) => `${t.source}:${t.externalId}`));
    const add = txns.filter((t) => !have.has(`import:${t.externalId}`))
      .map((t) => ({ ...t, id: localId('btx'), source: 'import', receiptStatus: 'needed', glAccountId: null, note: '' }));
    setBankTxns((l) => [...add, ...l].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)));
    return add.length;
  }, [live, orgId, refreshRegister]);

  const setTxnField = useCallback(async (id, patch) => {
    const prev = txnsRef.current.find((t) => t.id === id);
    setBankTxns((l) => l.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    if (live && !String(id).startsWith('btx_')) {
      try { await updateBankTxn(id, patch); }
      catch (e) { if (prev) setBankTxns((l) => l.map((t) => (t.id === id ? prev : t))); return { ok: false, error: e.message }; }
    }
    return { ok: true };
  }, [live]);

  const removeTxn = useCallback(async (id) => {
    setBankTxns((l) => l.filter((t) => t.id !== id));
    if (live && !String(id).startsWith('btx_')) await deleteBankTxn(id).catch(() => {});
  }, [live]);

  return {
    expBackend, glAccounts, bankTxns, registerLoading,
    addGlAccount, setGlActive, importGl, refreshGl,
    importRegister, setTxnField, removeTxn, refreshRegister,
  };
}
