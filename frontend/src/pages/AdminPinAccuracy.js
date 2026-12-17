import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Crosshair, FileText, LocateFixed, MapPin, Save, Trash2 } from "lucide-react";
import useGoBack from "../utils/useGoBack";
import LeafletMap from "../utils/LeafletMap";
import { VERUELA_BOUNDARY_GEOJSON, VERUELA_CENTER } from "../utils/veruelaGeo";
import { haversineDistanceKm } from "../utils/geo";
import { printReport } from "../utils/printReport";
import { API_URL } from "../config";
import "./AdminMapMonitoring.css";
import "../components/FarmersByBarangayReport.css";
import "./AdminPinAccuracy.css";

// How long to listen to the GPS before keeping the best reading, and the
// reading good enough to stop early.
const GPS_LISTEN_MS = 20000;
const GPS_GOOD_ENOUGH_M = 8;

const authHeaders = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });
const meters = (m) => (m == null ? "—" : `${Number(m).toFixed(1)} m`);
const percent = (p) => (p == null ? "—" : `${p}%`);
const dateTime = (value) => (value ? new Date(value).toLocaleString() : "");
const currentUser = () => {
  try {
    return JSON.parse(localStorage.getItem("user") || "null") || {};
  } catch {
    return {};
  }
};

const targetName = (c) =>
  c.target_type === "farm"
    ? `${c.farmer_name || `Farmer #${c.farmer_id}`} (farm${c.farmer_barangay ? `, ${c.farmer_barangay}` : ""})`
    : `${c.barangay} (barangay point)`;

// Pin Accuracy Check: MAO stands at a farm or barangay hall, takes a GPS
// reading with the phone, and the server records how far it is from the
// spot on the map. The results are the field evidence of map accuracy.
function AdminPinAccuracy() {
  const goBack = useGoBack("/admin-map");
  const watchRef = useRef(null);
  const timerRef = useRef(null);

  const [data, setData] = useState(null);
  const [message, setMessage] = useState("");
  const [targetKey, setTargetKey] = useState("");
  const [gps, setGps] = useState(null);
  const [gpsStatus, setGpsStatus] = useState("idle");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/admin/map/accuracy`, { headers: authHeaders() });
      const body = await res.json();
      if (res.ok) setData(body);
      else setMessage(body.message || "Failed to load the pin accuracy checks");
    } catch {
      setMessage("Cannot connect to backend server");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const stopGps = () => {
    if (watchRef.current !== null) navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = null;
    clearTimeout(timerRef.current);
  };
  useEffect(() => stopGps, []);

  const target = useMemo(() => {
    if (!data || !targetKey) return null;
    const [type, id] = targetKey.split(":");
    if (type === "farm") {
      const farm = data.targets.farms.find((f) => String(f.id) === id);
      return farm && { type, farmer_id: farm.id, name: farm.full_name, lat: farm.lat, lng: farm.lng, pinStatus: farm.pinStatus };
    }
    const point = data.targets.barangays.find((b) => b.name === id);
    return point && { type, barangay: point.name, name: point.name, lat: point.lat, lng: point.lng };
  }, [data, targetKey]);

  const readGps = () => {
    setNotice(null);
    if (!("geolocation" in navigator)) return setGpsStatus("unsupported");
    if (!window.isSecureContext) return setGpsStatus("insecure");
    stopGps();
    setGps(null);
    setGpsStatus("reading");
    let best = null;
    const finish = () => {
      stopGps();
      setGpsStatus(best ? "done" : "failed");
    };
    watchRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const reading = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          at: pos.timestamp,
        };
        if (!best || reading.accuracy < best.accuracy) {
          best = reading;
          setGps(reading);
        }
        if (reading.accuracy <= GPS_GOOD_ENOUGH_M) finish();
      },
      (error) => {
        stopGps();
        setGpsStatus(error.code === error.PERMISSION_DENIED ? "denied" : best ? "done" : "failed");
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: GPS_LISTEN_MS }
    );
    timerRef.current = setTimeout(finish, GPS_LISTEN_MS);
  };

  const previewM = target && gps ? haversineDistanceKm(target.lat, target.lng, gps.lat, gps.lng) * 1000 : null;
  const gpsTooWeak = gps && data && gps.accuracy > data.maxGpsAccuracyM;

  const saveCheck = async () => {
    if (!target || !gps) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch(`${API_URL}/api/admin/map/accuracy`, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({
          target_type: target.type,
          farmer_id: target.farmer_id,
          barangay: target.barangay,
          gps_lat: gps.lat,
          gps_lng: gps.lng,
          gps_accuracy: gps.accuracy,
          note,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setNotice({ type: "error", text: body.message || "Could not save the check" });
      } else {
        setNotice({ type: "ok", text: `Saved: the map is ${meters(body.error_m)} from where you stand.` });
        setGps(null);
        setGpsStatus("idle");
        setNote("");
        load();
      }
    } catch {
      setNotice({ type: "error", text: "Cannot connect to backend server" });
    } finally {
      setSaving(false);
    }
  };

  const removeCheck = async (id) => {
    if (!window.confirm("Remove this check? Do this only if it was recorded by mistake.")) return;
    const res = await fetch(`${API_URL}/api/admin/map/accuracy/${id}`, { method: "DELETE", headers: authHeaders() });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) setNotice({ type: "error", text: body.message || "Could not remove the check" });
    load();
  };

  const mapMarkers = useMemo(() => {
    const markers = [];
    if (target) {
      markers.push({ id: "target", lat: target.lat, lng: target.lng, color: "#b8842c", shape: "pin", popupHtml: "Spot on the map" });
    }
    if (gps) {
      markers.push({ id: "gps", lat: gps.lat, lng: gps.lng, color: "#1d6fd8", areaRadius: gps.accuracy, popupHtml: "Your GPS reading" });
    }
    return markers;
  }, [target, gps]);

  if (message) return <h2 style={{ padding: "30px", color: "red" }}>{message}</h2>;
  if (!data) return <h2 style={{ padding: "30px" }}>Loading pin accuracy checks...</h2>;

  const { summary, checks, targets } = data;
  const farmsChecked = new Set(checks.filter((c) => c.target_type === "farm").map((c) => c.farmer_id)).size;
  const me = currentUser();

  const handleExport = () => {
    const columns = [
      { label: "Checked On", value: (c) => dateTime(c.checked_at) },
      { label: "Place", value: targetName },
      { label: "Map Position", value: (c) => `${Number(c.map_lat).toFixed(6)}, ${Number(c.map_lng).toFixed(6)}` },
      { label: "Phone GPS", value: (c) => `${Number(c.gps_lat).toFixed(6)}, ${Number(c.gps_lng).toFixed(6)}` },
      { label: "GPS Accuracy", value: (c) => meters(c.gps_accuracy_m), align: "right" },
      { label: "Distance from Map", value: (c) => meters(c.error_m), align: "right" },
      { label: "Checked By", value: (c) => c.checked_by_name || "" },
      { label: "Note", value: (c) => c.note || "" },
    ];
    const summaryRows = [
      ["Farm pins", summary.farms],
      ["Barangay points", summary.barangays],
    ].map(([label, s]) => ({ label, ...s }));
    printReport(
      "Map Accuracy Field Check",
      [
        {
          title: "Summary",
          note:
            "Distance from Map is the straight-line distance between the spot saved in VOLT and the phone's GPS " +
            "reading taken at the place. Barangay points mark the barangay as a whole (from PhilAtlas), so they are " +
            "expected to be farther off than farm pins.",
          columns: [
            { label: "Kind", value: (r) => r.label },
            { label: "Checks", value: (r) => r.count, align: "right" },
            { label: "Median Distance", value: (r) => meters(r.medianErrorM), align: "right" },
            { label: "Largest Distance", value: (r) => meters(r.maxErrorM), align: "right" },
            { label: "Within 20 m", value: (r) => percent(r.within20Pct), align: "right" },
            { label: "Within 50 m", value: (r) => percent(r.within50Pct), align: "right" },
            { label: "Within 100 m", value: (r) => percent(r.within100Pct), align: "right" },
            { label: "Median GPS Accuracy", value: (r) => meters(r.medianGpsAccuracyM), align: "right" },
          ],
          rows: summaryRows,
        },
        { title: "Field Checks", columns, rows: [...checks].reverse() },
      ],
      {
        subtitle: "Phone GPS at each place compared with the position on the VOLT map",
        highlights: [
          { label: "Farms Checked", value: `${farmsChecked} of ${targets.farms.length}` },
          { label: "Median Distance (Farms)", value: meters(summary.farms.medianErrorM) },
          { label: "Farm Pins Within 50 m", value: percent(summary.farms.within50Pct) },
          { label: "Largest Distance (Farms)", value: meters(summary.farms.maxErrorM) },
        ],
        statement:
          "I certify that the checks listed in this report were taken in person at each place named, using a " +
          "phone's GPS, and that the results are true and correct.",
        notedRole: "Certified correct by:",
      }
    );
  };

  const gpsMessage = {
    reading: "Reading GPS... stay still in the open. This takes up to 20 seconds.",
    failed: "No GPS reading. Go outside, away from roofs and trees, and try again.",
    denied: "Location permission was refused. Allow location for this site in the browser settings.",
    insecure: "The browser only gives GPS to secure (https) pages. Open VOLT through its https address.",
    unsupported: "This device or browser has no GPS.",
  }[gpsStatus];

  return (
    <div className="map-admin-page pin-accuracy-page">
      <header className="map-topbar">
        <div className="map-title-group">
          <button type="button" className="map-back-btn" onClick={goBack} aria-label="Go back">
            <ArrowLeft size={20} />
          </button>
          <div>
            <span className="eyebrow">MAP ACCURACY</span>
            <h1>Pin Accuracy Check</h1>
            <p>
              Stand at a farm or barangay hall, take a GPS reading with your phone, and VOLT records how far the spot
              on the map is from where you are.
            </p>
          </div>
        </div>
        <div className="map-topbar-actions">
          <button type="button" className="barangay-report-export" onClick={handleExport} disabled={!checks.length}>
            <FileText size={16} />
            Export Report
          </button>
        </div>
      </header>

      <section className="pa-figures">
        <div>
          <strong>
            {farmsChecked} <small>of {targets.farms.length}</small>
          </strong>
          <span>Farms checked</span>
          <em>{summary.farms.count} farm check(s) in all</em>
        </div>
        <div>
          <strong>{meters(summary.farms.medianErrorM)}</strong>
          <span>Median distance (farms)</span>
          <em>Largest: {meters(summary.farms.maxErrorM)}</em>
        </div>
        <div>
          <strong>{percent(summary.farms.within50Pct)}</strong>
          <span>Farm pins within 50 m</span>
          <em>Within 20 m: {percent(summary.farms.within20Pct)}</em>
        </div>
        <div>
          <strong>{summary.barangays.count}</strong>
          <span>Barangay points checked</span>
          <em>Median: {meters(summary.barangays.medianErrorM)}</em>
        </div>
      </section>

      <section className="pa-grid">
        <div className="map-card pa-card">
          <h3>
            <Crosshair size={18} /> Record a check
          </h3>

          <label className="pa-label" htmlFor="pa-target">
            Where are you?
          </label>
          <select
            id="pa-target"
            value={targetKey}
            onChange={(e) => {
              setTargetKey(e.target.value);
              setNotice(null);
            }}
          >
            <option value="">Choose the farm or barangay you are at</option>
            <optgroup label="Farms (pinned by the farmer)">
              {targets.farms.map((f) => (
                <option key={f.id} value={`farm:${f.id}`}>
                  {f.full_name} — {[f.purok, f.barangay].filter(Boolean).join(", ") || "no address"}
                  {f.pinStatus === "near" ? " (just beyond the mapped boundary)" : ""}
                </option>
              ))}
            </optgroup>
            <optgroup label="Barangay points (stand at the barangay hall)">
              {targets.barangays.map((b) => (
                <option key={b.name} value={`barangay:${b.name}`}>
                  {b.name}
                </option>
              ))}
            </optgroup>
          </select>

          {target?.pinStatus === "near" && (
            <p className="pa-hint">
              This pin is just beyond Veruela's mapped boundary. A check here confirms where the farm really is.
            </p>
          )}

          <button type="button" className="pa-gps-btn" onClick={readGps} disabled={!target || gpsStatus === "reading"}>
            <LocateFixed size={18} />
            {gpsStatus === "reading" ? "Reading GPS..." : gps ? "Read GPS again" : "Read my GPS position"}
          </button>
          {gpsMessage && <p className={`pa-hint ${gpsStatus === "reading" ? "" : "warn"}`}>{gpsMessage}</p>}

          {gps && target && (
            <div className="pa-reading">
              <div>
                <span>Your position</span>
                <strong>
                  {gps.lat.toFixed(6)}, {gps.lng.toFixed(6)}
                </strong>
                <em className={gpsTooWeak ? "warn" : ""}>accurate to ±{Math.round(gps.accuracy)} m</em>
              </div>
              <div>
                <span>Distance from the map</span>
                <strong>{meters(previewM)}</strong>
                <em>the server measures it again when saved</em>
              </div>
            </div>
          )}
          {gpsTooWeak && (
            <p className="pa-hint warn">
              The reading must be accurate to {data.maxGpsAccuracyM} m or better. Move to the open and read again.
            </p>
          )}

          <label className="pa-label" htmlFor="pa-note">
            Note (optional)
          </label>
          <input
            id="pa-note"
            value={note}
            maxLength={255}
            placeholder="e.g. standing at the gate of the pig pen"
            onChange={(e) => setNote(e.target.value)}
          />

          <button
            type="button"
            className="pa-save-btn"
            onClick={saveCheck}
            disabled={!target || !gps || gpsTooWeak || saving || gpsStatus === "reading"}
          >
            <Save size={18} />
            {saving ? "Saving..." : "Save check"}
          </button>
          {notice && <p className={`pa-notice ${notice.type}`}>{notice.text}</p>}
        </div>

        <div className="map-card pa-card">
          <h3>
            <MapPin size={18} /> Map spot and your GPS
          </h3>
          <LeafletMap
            center={target ? [target.lat, target.lng] : VERUELA_CENTER}
            zoom={target ? 17 : 12}
            height="380px"
            markers={mapMarkers}
            boundary={VERUELA_BOUNDARY_GEOJSON}
            layerToggle
          />
          <p className="pa-hint">Gold pin: the spot saved on the map. Blue circle: your GPS reading and its accuracy.</p>
        </div>
      </section>

      <section className="map-card pa-card">
        <h3>Recorded checks</h3>
        {checks.length === 0 ? (
          <p className="pa-hint">No checks yet. Visit a farm and record the first one.</p>
        ) : (
          <div className="barangay-table-wrap">
            <table className="barangay-table">
              <thead>
                <tr>
                  <th>Checked on</th>
                  <th>Place</th>
                  <th>GPS accuracy</th>
                  <th>Distance from map</th>
                  <th>Checked by</th>
                  <th>Note</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {checks.map((c) => (
                  <tr key={c.id}>
                    <td>{dateTime(c.checked_at)}</td>
                    <td>{targetName(c)}</td>
                    <td>±{meters(c.gps_accuracy_m)}</td>
                    <td>
                      <span className={`barangay-pill ${Number(c.error_m) <= 50 ? "yes" : "no"}`}>{meters(c.error_m)}</span>
                    </td>
                    <td>{c.checked_by_name}</td>
                    <td>{c.note}</td>
                    <td>
                      {(me.role === "admin" || me.id === c.checked_by) && (
                        <button type="button" className="pa-remove" onClick={() => removeCheck(c.id)} aria-label="Remove check">
                          <Trash2 size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default AdminPinAccuracy;
