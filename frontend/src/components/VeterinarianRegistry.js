import { useCallback, useEffect, useState } from "react";
import { Plus, Stethoscope } from "lucide-react";
import { API_URL } from "../config";
import "./FarmerVerificationQueue.css";
import "./VeterinarianRegistry.css";

// MAO's list of licensed veterinarians. The automatic check compares the
// veterinarian and PRC license on each health certificate with it.
function VeterinarianRegistry() {
  const [vets, setVets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fullName, setFullName] = useState("");
  const [prcLicense, setPrcLicense] = useState("");

  const request = useCallback(async (path = "", method = "GET", body) => {
    const res = await fetch(`${API_URL}/api/admin/veterinarians${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")}` },
      body: body && JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message);
    return data;
  }, []);

  const load = useCallback(async () => {
    try {
      setVets((await request()).veterinarians);
      setError("");
    } catch (err) {
      setError(err.message || "Cannot connect to backend server");
    }
    setLoading(false);
  }, [request]);

  useEffect(() => {
    load();
  }, [load]);

  const change = async (path, method, body) => {
    setBusy(true);
    try {
      await request(path, method, body);
      await load();
      return true;
    } catch (err) {
      setError(err.message || "Cannot connect to backend server");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e) => {
    e.preventDefault();
    if (await change("", "POST", { fullName, prcLicense })) {
      setFullName("");
      setPrcLicense("");
    }
  };

  return (
    <section className="farmer-queue">
      <div className="farmer-queue-header">
        <div>
          <h3>
            <Stethoscope size={19} />
            Licensed Veterinarians
          </h3>
          <p>
            The automatic check compares each health certificate's veterinarian and PRC license with this list. Add
            only veterinarians whose license MAO has confirmed.
          </p>
        </div>
        <span className="farmer-queue-count">{vets.filter((v) => v.is_active).length} active</span>
      </div>

      <form className="vet-registry-form" onSubmit={add}>
        <label>
          Full name
          <input value={fullName} maxLength={100} onChange={(e) => setFullName(e.target.value)} required />
        </label>
        <label>
          PRC license number
          <input
            value={prcLicense}
            maxLength={20}
            inputMode="numeric"
            onChange={(e) => setPrcLicense(e.target.value)}
            required
          />
        </label>
        <button type="submit" disabled={busy}>
          <Plus size={16} />
          Add
        </button>
      </form>

      {error && (
        <p className="farmer-queue-empty error" role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <p className="farmer-queue-empty">Loading veterinarians...</p>
      ) : (
        vets.length === 0 &&
        !error && <p className="farmer-queue-empty">No veterinarians yet, so every certificate's veterinarian goes to MAO.</p>
      )}

      <ul className="vet-registry-list">
        {vets.map((vet) => (
          <li key={vet.id} className={vet.is_active ? "" : "inactive"}>
            <div>
              <strong>{vet.full_name}</strong>
              <span>
                PRC {vet.prc_license}
                {vet.is_active ? "" : " · Inactive"}
              </span>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => change(`/${vet.id}`, "PUT", { isActive: !vet.is_active })}
            >
              {vet.is_active ? "Deactivate" : "Activate"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default VeterinarianRegistry;
