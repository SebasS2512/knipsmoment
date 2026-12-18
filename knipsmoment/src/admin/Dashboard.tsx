import { useEffect, useMemo, useState } from "react";
import { signOut } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  writeBatch,
  type Timestamp,
} from "firebase/firestore";
import { deleteObject, getBlob, ref } from "firebase/storage";
import JSZip from "jszip";
import { db, storage } from "../lib/firebase";
import { auth } from "../lib/auth";
import type { PhotoStatus } from "../types/models";
import type { AdminEvent } from "./AdminApp";

type AdminPhoto = {
  id: string;
  url: string;
  storagePath: string;
  status: PhotoStatus;
  guestSessionId: string;
  guestName?: string;
  challenge?: string;
  createdAt: Date | null;
};

type Tab = "all" | PhotoStatus;
type Sort = "newest" | "oldest";

type ZipState = {
  running: boolean;
  done: number;
  total: number;
  failed: number;
};

const TABS: { key: Tab; label: string }[] = [
  { key: "all", label: "Alle" },
  { key: "pending", label: "Wartend" },
  { key: "approved", label: "Freigegeben" },
  { key: "rejected", label: "Abgelehnt" },
];

const BADGE: Record<PhotoStatus, { text: string; cls: string }> = {
  pending: { text: "wartet", cls: "pend" },
  approved: { text: "frei", cls: "appr" },
  rejected: { text: "raus", cls: "rej" },
};

function saveBlob(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function stamp(d: Date | null): string {
  if (!d) return "";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}·${mm}·${String(d.getFullYear() % 100).padStart(2, "0")}`;
}

/** Admin-Dashboard: sichten, freigeben/ablehnen/löschen, herunterladen */
export function Dashboard({
  event,
  onEdit,
  onShowQr,
}: {
  event: AdminEvent;
  onEdit: () => void;
  onShowQr: () => void;
}) {
  const [photos, setPhotos] = useState<AdminPhoto[]>([]);
  const [tab, setTab] = useState<Tab>("all");
  const [sort, setSort] = useState<Sort>("newest");
  const [groupByChallenge, setGroupByChallenge] = useState(false);
  /** Filter auf eine einzelne Aufgabe (null = alle) */
  const [challengeFilter, setChallengeFilter] = useState<string | null>(null);
  const [zip, setZip] = useState<ZipState | null>(null);
  /** Mehrfachauswahl (Foto-IDs) für Sammelaktionen */
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    const q = query(
      collection(db!, "events", event.id, "photos"),
      orderBy("createdAt", "desc"),
    );
    return onSnapshot(q, (snap) => {
      setPhotos(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            url: data.url as string,
            storagePath: data.storagePath as string,
            status: data.status as PhotoStatus,
            guestSessionId: data.guestSessionId as string,
            guestName: data.guestName as string | undefined,
            challenge: data.challenge as string | undefined,
            createdAt: (data.createdAt as Timestamp | null)?.toDate() ?? null,
          };
        }),
      );
    });
  }, [event.id]);

  const counts = useMemo(() => {
    const c = { all: photos.length, pending: 0, approved: 0, rejected: 0 };
    for (const p of photos) c[p.status]++;
    return c;
  }, [photos]);

  // „Gäste aktiv" = Sessions mit Bild in der letzten Stunde
  const activeGuests = useMemo(() => {
    const cutoff = Date.now() - 60 * 60 * 1000;
    return new Set(
      photos
        .filter((p) => p.createdAt && p.createdAt.getTime() > cutoff)
        .map((p) => p.guestSessionId),
    ).size;
  }, [photos]);

  const visible = useMemo(() => {
    const list = photos.filter(
      (p) =>
        (tab === "all" || p.status === tab) &&
        (challengeFilter === null || p.challenge === challengeFilter),
    );
    return sort === "newest" ? list : [...list].reverse();
  }, [photos, tab, sort, challengeFilter]);

  // Erfüllte Foto-Aufgaben mit Anzahl (aus den getaggten Fotos)
  const challengeCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of photos) {
      if (p.challenge) m.set(p.challenge, (m.get(p.challenge) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [photos]);

  // Gruppierung nach Aufgabe: häufigste zuerst, „Ohne Aufgabe" zuletzt.
  // Innerhalb einer Gruppe bleibt die gewählte Sortierung erhalten.
  const groups = useMemo(() => {
    if (!groupByChallenge) return null;
    const m = new Map<string, AdminPhoto[]>();
    const free: AdminPhoto[] = [];
    for (const p of visible) {
      if (!p.challenge) {
        free.push(p);
        continue;
      }
      const list = m.get(p.challenge);
      if (list) list.push(p);
      else m.set(p.challenge, [p]);
    }
    const result = [...m.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([title, list]) => ({ key: title, title, list }));
    if (free.length > 0) {
      result.push({ key: "__none__", title: "Ohne Aufgabe", list: free });
    }
    return result;
  }, [visible, groupByChallenge]);

  // Aufgaben aus den Einstellungen, zu denen noch kein Foto existiert
  const openChallenges = useMemo(() => {
    const done = new Set(challengeCounts.map(([t]) => t));
    return event.challenges.filter((c) => !done.has(c));
  }, [event.challenges, challengeCounts]);

  // Für den ZIP-Export zählen nur freigegebene Bilder — unabhängig vom Tab,
  // ein aktiver Aufgaben-Filter gilt aber mit.
  const approvedForZip = useMemo(() => {
    const list = photos.filter(
      (p) =>
        p.status === "approved" &&
        (challengeFilter === null || p.challenge === challengeFilter),
    );
    return sort === "newest" ? list : [...list].reverse();
  }, [photos, challengeFilter, sort]);

  // Auswahl: nur Fotos, die es (noch) gibt — gelöschte fallen automatisch raus
  const selectedPhotos = useMemo(
    () => photos.filter((p) => selected.has(p.id)),
    [photos, selected],
  );
  const selecting = selectedPhotos.length > 0;
  const selectedApproved = selectedPhotos.filter(
    (p) => p.status === "approved",
  );
  const allVisibleSelected =
    visible.length > 0 && visible.every((p) => selected.has(p.id));

  function toggleSelect(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setSelected((s) => {
      const next = new Set(s);
      if (allVisibleSelected) for (const p of visible) next.delete(p.id);
      else for (const p of visible) next.add(p.id);
      return next;
    });
  }

  function clearSelection() {
    setSelected(new Set());
  }

  function setStatus(p: AdminPhoto, status: PhotoStatus) {
    void updateDoc(doc(db!, "events", event.id, "photos", p.id), { status });
  }

  /** Status für alle ausgewählten Fotos setzen (Batch, max. 500 pro Commit) */
  async function bulkSetStatus(status: PhotoStatus) {
    const list = selectedPhotos.filter((p) => p.status !== status);
    if (list.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    try {
      for (let i = 0; i < list.length; i += 450) {
        const batch = writeBatch(db!);
        for (const p of list.slice(i, i + 450)) {
          batch.update(doc(db!, "events", event.id, "photos", p.id), {
            status,
          });
        }
        await batch.commit();
      }
      clearSelection();
    } finally {
      setBulkBusy(false);
    }
  }

  async function bulkRemove() {
    const list = selectedPhotos;
    if (list.length === 0 || bulkBusy) return;
    if (
      !window.confirm(
        `${list.length} ${list.length === 1 ? "Bild" : "Bilder"} endgültig löschen?`,
      )
    )
      return;
    setBulkBusy(true);
    try {
      for (let i = 0; i < list.length; i += 450) {
        const batch = writeBatch(db!);
        for (const p of list.slice(i, i + 450)) {
          batch.delete(doc(db!, "events", event.id, "photos", p.id));
        }
        await batch.commit();
      }
      // Dateien aufräumen; Fehler hier sind unkritisch (Doc ist weg)
      await Promise.allSettled(
        list.map((p) => deleteObject(ref(storage!, p.storagePath))),
      );
      clearSelection();
    } finally {
      setBulkBusy(false);
    }
  }

  async function remove(p: AdminPhoto) {
    if (!window.confirm("Dieses Bild endgültig löschen?")) return;
    await deleteDoc(doc(db!, "events", event.id, "photos", p.id));
    try {
      await deleteObject(ref(storage!, p.storagePath));
    } catch {
      // Doc ist weg
    }
  }

  // Download über das SDK (getBlob) statt fetch(url): die tokenisierten
  // Download-URLs der neuen *.firebasestorage.app-Buckets senden keine
  // CORS-Header für programmatische GETs; der SDK-Weg ist preflighted + auth'd.
  function photoBlob(p: AdminPhoto): Promise<Blob> {
    return getBlob(ref(storage!, p.storagePath));
  }

  async function download(p: AdminPhoto) {
    const blob = await photoBlob(p);
    saveBlob(
      blob,
      `knipsmoment-${stamp(p.createdAt) || "bild"}-${p.id.slice(0, 6)}.jpg`,
    );
  }

  /**
   * ZIP-Export (Schritt 7): bündelt die Bilder clientseitig.
   * Es landen nur freigegebene Bilder im ZIP.
   */
  async function exportZip(source: AdminPhoto[], suffix: string) {
    const list = source.filter((p) => p.status === "approved");
    if (zip?.running || list.length === 0) return;
    setZip({ running: true, done: 0, total: list.length, failed: 0 });

    const bundle = new JSZip();
    let failed = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      try {
        const name = `knipsmoment-${String(i + 1).padStart(3, "0")}-${
          stamp(p.createdAt).replace(/·/g, "-") || "bild"
        }-${p.id.slice(0, 6)}.jpg`;
        bundle.file(name, await photoBlob(p));
      } catch {
        failed++;
      }
      setZip({ running: true, done: i + 1, total: list.length, failed });
    }

    if (failed < list.length) {
      const blob = await bundle.generateAsync({ type: "blob" });
      saveBlob(blob, `knipsmoment-${event.id}-${suffix}.zip`);
    }
    setZip({ running: false, done: list.length, total: list.length, failed });
    window.setTimeout(() => setZip(null), 5000);
  }

  return (
    <div className={`admin ${selecting ? "selecting" : ""}`}>
      <header className="admin-top">
        <div className="brand">
          <div className="logo" aria-hidden="true">
            ✦
          </div>
          <div>
            <h3>{event.coupleNames}</h3>
            <div className="sub">
              {event.dateLabel} · {event.location.toUpperCase()}
            </div>
          </div>
        </div>
        <div className="top-actions">
          <button type="button" className="signout" onClick={onShowQr}>
            ▦ QR-Code
          </button>
          <button type="button" className="signout" onClick={onEdit}>
            ✎ Bearbeiten
          </button>
          <button
            type="button"
            className="signout"
            onClick={() => signOut(auth!)}
          >
            Abmelden
          </button>
          {zip && !zip.running && (
            <span className="zip-status" role="status">
              {zip.failed === 0
                ? "ZIP fertig ✓"
                : `⚠ ${zip.failed} von ${zip.total} fehlgeschlagen`}
            </span>
          )}
          <button
            type="button"
            className="btn btn-amber"
            disabled={approvedForZip.length === 0 || zip?.running}
            title={
              approvedForZip.length === 0
                ? "Noch keine freigegebenen Bilder"
                : "Lädt nur freigegebene Bilder herunter"
            }
            onClick={() =>
              void exportZip(
                approvedForZip,
                challengeFilter !== null ? "freigegeben-aufgabe" : "freigegeben",
              )
            }
          >
            {zip?.running
              ? `↧ Packe ${zip.done}/${zip.total} …`
              : `⛁ ${approvedForZip.length} Freigegebene herunterladen (ZIP)`}
          </button>
        </div>
      </header>

      {selecting && (
        <div className="bulk-bar" role="toolbar" aria-label="Auswahl">
          <span className="bulk-count">
            {selectedPhotos.length} ausgewählt
          </span>
          <button
            type="button"
            className="bulk-link"
            onClick={toggleSelectAllVisible}
          >
            {allVisibleSelected ? "Sichtbare abwählen" : "Alle sichtbaren wählen"}
          </button>
          <div className="bulk-actions">
            <button
              type="button"
              className="bulk-btn ok"
              disabled={
                bulkBusy || selectedPhotos.every((p) => p.status === "approved")
              }
              onClick={() => void bulkSetStatus("approved")}
            >
              ✓ Freigeben
            </button>
            <button
              type="button"
              className="bulk-btn"
              disabled={
                bulkBusy || selectedPhotos.every((p) => p.status === "rejected")
              }
              onClick={() => void bulkSetStatus("rejected")}
            >
              ✕ Ablehnen
            </button>
            <button
              type="button"
              className="bulk-btn"
              disabled={bulkBusy || selectedApproved.length === 0 || zip?.running}
              title={
                selectedApproved.length === 0
                  ? "In der Auswahl ist kein freigegebenes Bild"
                  : "Nur freigegebene Bilder der Auswahl"
              }
              onClick={() => void exportZip(selectedApproved, "auswahl")}
            >
              ↧ ZIP ({selectedApproved.length} frei)
            </button>
            <button
              type="button"
              className="bulk-btn del"
              disabled={bulkBusy}
              onClick={() => void bulkRemove()}
            >
              Löschen
            </button>
            <button
              type="button"
              className="bulk-link"
              onClick={clearSelection}
            >
              Auswahl aufheben ✕
            </button>
          </div>
        </div>
      )}

      <div className="admin-stats">
        <div className="stat">
          <div className="n">{counts.all}</div>
          <div className="l">Bilder gesamt</div>
        </div>
        <div className="stat">
          <div className="n pend">{counts.pending}</div>
          <div className="l">Wartend</div>
        </div>
        <div className="stat">
          <div className="n">{counts.approved}</div>
          <div className="l">Freigegeben</div>
        </div>
        <div className="stat">
          <div className="n">{activeGuests}</div>
          <div className="l">Gäste aktiv</div>
        </div>
      </div>

      <div className="admin-toolbar">
        <div className="tabs">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`tab ${tab === t.key ? "on" : ""}`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
              <span className="b">{counts[t.key]}</span>
            </button>
          ))}
        </div>
        <div className="tabs">
          {visible.length > 0 && (
            <button
              type="button"
              className={`tab sort ${allVisibleSelected ? "on" : ""}`}
              aria-pressed={allVisibleSelected}
              onClick={toggleSelectAllVisible}
            >
              ☑ {allVisibleSelected ? "Auswahl aufheben" : "Alle auswählen"}
            </button>
          )}
          {challengeCounts.length > 0 && (
            <button
              type="button"
              className={`tab sort ${groupByChallenge ? "on" : ""}`}
              aria-pressed={groupByChallenge}
              onClick={() => setGroupByChallenge((g) => !g)}
            >
              ✦ Nach Aufgabe gruppieren
            </button>
          )}
          <button
            type="button"
            className="tab sort"
            onClick={() => setSort(sort === "newest" ? "oldest" : "newest")}
          >
            ↧ Sortieren: {sort === "newest" ? "Neueste" : "Älteste"}
          </button>
        </div>
      </div>

      {(challengeCounts.length > 0 || openChallenges.length > 0) && (
        <div className="challenge-summary">
          <span className="cs-label">Aufgaben</span>
          {challengeCounts.map(([text, n]) => (
            <button
              key={text}
              type="button"
              className={`cs-chip ${challengeFilter === text ? "on" : ""}`}
              title={
                challengeFilter === text
                  ? "Filter aufheben"
                  : `Nur diese Aufgabe zeigen: ${text}`
              }
              aria-pressed={challengeFilter === text}
              onClick={() =>
                setChallengeFilter((f) => (f === text ? null : text))
              }
            >
              {text.length > 48 ? `${text.slice(0, 48)}…` : text} <b>×{n}</b>
            </button>
          ))}
          {openChallenges.map((text) => (
            <span
              key={text}
              className="cs-chip open"
              title={`Noch offen: ${text}`}
            >
              {text.length > 48 ? `${text.slice(0, 48)}…` : text} <b>×0</b>
            </span>
          ))}
          {challengeFilter !== null && (
            <button
              type="button"
              className="cs-clear"
              onClick={() => setChallengeFilter(null)}
            >
              Filter aufheben ✕
            </button>
          )}
        </div>
      )}

      {visible.length === 0 ? (
        <p className="admin-empty">
          {photos.length === 0
            ? "Noch keine Bilder — sobald Gäste knipsen, tauchen sie hier auf."
            : "In diesem Filter ist nichts."}
        </p>
      ) : groups ? (
        groups.map((g) => (
          <section key={g.key} className="admin-group">
            <h4 className="group-head">
              <span className="group-title">
                {g.key === "__none__" ? g.title : `✦ ${g.title}`}
              </span>
              <span className="group-count">{g.list.length}</span>
            </h4>
            <div className="admin-grid">{g.list.map(renderShot)}</div>
          </section>
        ))
      ) : (
        <div className="admin-grid">{visible.map(renderShot)}</div>
      )}
    </div>
  );

  function renderShot(p: AdminPhoto) {
    const isSel = selected.has(p.id);
    return (
      <div
        key={p.id}
        className={`shot ${isSel ? "sel" : ""}`}
        title={[p.guestName, p.challenge && `Aufgabe: ${p.challenge}`]
          .filter(Boolean)
          .join(" · ")}
      >
        <div
          className="shot-ph"
          // Im Auswahlmodus wählt ein Klick aufs Bild statt Einzelaktionen
          onClick={selecting ? () => toggleSelect(p.id) : undefined}
        >
          <img src={p.url} alt="" loading="lazy" />
          <span className={`badge ${BADGE[p.status].cls}`}>
            {BADGE[p.status].text}
          </span>
          <button
            type="button"
            className="sel-box"
            role="checkbox"
            aria-checked={isSel}
            aria-label={isSel ? "Abwählen" : "Auswählen"}
            onClick={(e) => {
              e.stopPropagation();
              toggleSelect(p.id);
            }}
          />
          <span className="stamp datestamp">{stamp(p.createdAt)}</span>
          <div className="actions">
            {p.status !== "approved" && (
              <button
                type="button"
                className="act ok"
                title="Freigeben"
                onClick={() => setStatus(p, "approved")}
              >
                ✓
              </button>
            )}
            {p.status !== "rejected" && (
              <button
                type="button"
                className="act no"
                title="Ablehnen"
                onClick={() => setStatus(p, "rejected")}
              >
                ✕
              </button>
            )}
            <button
              type="button"
              className="act"
              title="Herunterladen"
              onClick={() => download(p)}
            >
              ↧
            </button>
            <button
              type="button"
              className="act del"
              title="Endgültig löschen"
              onClick={() => remove(p)}
            >
              DEL
            </button>
          </div>
        </div>
        {p.challenge && (
          <div className="shot-cap">
            <span aria-hidden="true">✦ </span>
            {p.challenge}
          </div>
        )}
      </div>
    );
  }
}
