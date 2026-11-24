import { useEffect, useState } from "react";
import { apiUrl } from "./config/api";

export default function PaymentHistory({ onClose }) {
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    const fetchHistory = async () => {
      try {
        let token = localStorage.getItem("token");
        if (!token || token === "null" || token === "undefined") {
          token = "dev-test-token-12345";
        }

        const res = await fetch(apiUrl("/api/payments/history"), {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        const data = await res.json();

        // Strictly guarantee payments is an array
        if (Array.isArray(data)) {
          setPayments(data);
        } else if (Array.isArray(data?.payments)) {
          setPayments(data.payments);
        } else if (Array.isArray(data?.history)) {
          setPayments(data.history);
        } else {
          setPayments([]);
          if (!res.ok) setErrorMsg(data?.message || "Failed to load payment history");
        }
      } catch (err) {
        console.error("Billing fetch error:", err);
        setErrorMsg("Network error loading billing history.");
        setPayments([]);
      } finally {
        setLoading(false);
      }
    };

    fetchHistory();
  }, []);

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && onClose) onClose();
      }}
      tabIndex={-1}
      ref={(el) => el?.focus()}
    >
      <div className="bg-[#151D30] border border-gray-800 rounded-2xl p-6 w-full max-w-3xl">
        <div className="flex justify-between items-center border-b border-gray-800 pb-4">
          <h2 className="text-xl font-black text-white">Billing History</h2>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white text-sm"
          >
            Close
          </button>
        </div>

        <div className="mt-5 space-y-3 max-h-80 overflow-y-auto">
          {loading ? (
            <p className="text-gray-400 text-xs text-center py-6">Loading transactions...</p>
          ) : errorMsg ? (
            <p className="text-red-400 text-xs text-center py-6">{errorMsg}</p>
          ) : payments.length === 0 ? (
            <p className="text-gray-400 text-xs text-center py-6">No payments found.</p>
          ) : (
            payments.map((p, idx) => (
              <div
                key={p._id || p.orderId || idx}
                className="bg-[#0B0F19] border border-gray-800 rounded-xl p-4 flex justify-between items-center"
              >
                <div>
                  <p className="text-white font-bold text-sm">
                    +{p.credits || 0} Credits
                  </p>
                  <p className="text-xs text-gray-400">
                    {p.createdAt ? new Date(p.createdAt).toLocaleString() : "Recent"}
                  </p>
                </div>

                <div className="text-right">
                  <p className="text-white font-bold text-sm">
                    ₹{typeof p.amount === "number" ? (p.amount > 1000 ? p.amount / 100 : p.amount) : 0}
                  </p>
                  <p className="text-green-400 text-xs capitalize">
                    {p.status || "Completed"}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}